/**
 * SCHISM: RIFT — 3-Tier Live Oracle & Deterministic TURBO_SIM Price Feed
 *
 * CRITICAL VERIFIED RULES:
 *  - NEVER call hermes.pyth.network (HTTP 401 unauthorized) or CEX REST/WS APIs (DNS fails).
 *  - Tier 1: Direct unauthenticated Devnet Pyth PriceUpdateV2 accounts via
 *            wss://api.devnet.solana.com accountSubscribe + 4.5s getMultipleAccounts RPC fallback.
 *  - Tier 2: Companion Jupiter lite-api.jup.ag/price/v3 (CORS OK, resilient exponential backoff).
 *  - Tier 3: Deterministic seeded TURBO_SIM volatility engine anchored to real live spot,
 *            with 4 handcrafted 45–50s demo scenarios.
 */

import {
  JUPITER_PRICE_V3_URL,
  JUPITER_TOKEN_MINTS,
  PYTH_DEVNET_FEEDS,
  SOLANA_DEVNET_RPC,
  SOLANA_DEVNET_WS,
  type SimScenarioId,
} from '../../types/protocol';

export interface DecodedPythPrice {
  price: number;
  conf: number;
  expo: number;
  publishTime: number;
  feedIdHex: string;
}

export interface LiveOracleUpdate {
  btc?: number;
  sol?: number;
  eth?: number;
  btcConf?: number;
  solConf?: number;
  ethConf?: number;
  slot?: number;
  publishTime?: number;
  source: 'pyth_devnet' | 'jupiter_v3';
  latencyMs?: number;
}

/** Verified live Devnet seed anchor (immediately overridden once first RPC/Jupiter tick lands) */
export const INITIAL_SEED_PRICES = {
  sol: 60.74,
  btc: 48237.46,
  eth: 1473.86,
} as const;

/** Expected 8-byte Anchor discriminator of Pyth PriceUpdateV2 (`22f123639d7ef4cd`) */
const PYTH_V2_DISC = [0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd];

/** Safe browser + Node base64 → Uint8Array decoder */
function decodeBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** Read little-endian signed 64-bit integer from DataView without losing accuracy on Pyth scale */
function readInt64LE(dv: DataView, offset: number): number {
  if (typeof dv.getBigInt64 === 'function') {
    return Number(dv.getBigInt64(offset, true));
  }
  const lo = dv.getUint32(offset, true);
  const hi = dv.getInt32(offset + 4, true);
  return hi * 4294967296 + lo;
}

function readUint64LE(dv: DataView, offset: number): number {
  if (typeof dv.getBigUint64 === 'function') {
    return Number(dv.getBigUint64(offset, true));
  }
  const lo = dv.getUint32(offset, true);
  const hi = dv.getUint32(offset + 4, true);
  return hi * 4294967296 + lo;
}

/**
 * Decode raw Pyth `PriceUpdateV2` account bytes (verified on Devnet `7UVim...`, len=134):
 *   [0..8]   Anchor discriminator `22f123639d7ef4cd`
 *   [8..40]  write_authority Pubkey (32B)
 *   [40]     verification_level enum tag: 1 = Full (1B → msgOff=41), 0 = Partial (2B → msgOff=42)
 *   [msgOff + 0..32]  feed_id (32B)
 *   [msgOff + 32..40] price: i64 LE
 *   [msgOff + 40..48] conf: u64 LE
 *   [msgOff + 48..52] exponent: i32 LE
 *   [msgOff + 52..60] publish_time: i64 LE
 */
export function decodePythPriceUpdateV2(raw: Uint8Array): DecodedPythPrice | null {
  if (raw.length < 102) return null;
  for (let i = 0; i < 8; i++) {
    if (raw[i] !== PYTH_V2_DISC[i]) return null;
  }
  const verTag = raw[40];
  const msgOff = verTag === 1 ? 41 : verTag === 0 ? 42 : -1;
  if (msgOff < 0 || raw.length < msgOff + 60) return null;

  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const priceRaw = readInt64LE(dv, msgOff + 32);
  const confRaw = readUint64LE(dv, msgOff + 40);
  const expo = dv.getInt32(msgOff + 48, true);
  const publishTime = readInt64LE(dv, msgOff + 52);

  if (expo < -18 || expo > 6) return null;
  const scale = Math.pow(10, expo);
  const price = priceRaw * scale;
  const conf = confRaw * scale;
  if (!Number.isFinite(price) || price <= 0) return null;

  let feedIdHex = '';
  for (let i = 0; i < 32; i++) {
    feedIdHex += raw[msgOff + i].toString(16).padStart(2, '0');
  }
  return { price, conf, expo, publishTime, feedIdHex };
}

/**
 * Starts dual live oracle listeners:
 *  - Tier 1: Solana Devnet WS `accountSubscribe` + 5s `getMultipleAccounts` RPC fallback
 *  - Tier 2: Jupiter `lite-api.jup.ag/price/v3` 5s companion spot poller w/ 429 exponential backoff (5s->10s->20s->30s)
 * Returns an idempotent `stop()` cleanup callback.
 */
export function startLiveOracleFeed(
  onUpdate: (update: LiveOracleUpdate) => void,
  onStatus?: (connected: boolean) => void
): () => void {
  let stopped = false;
  let ws: WebSocket | null = null;
  let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let rpcTimer: ReturnType<typeof setTimeout> | null = null;
  let jupTimer: ReturnType<typeof setTimeout> | null = null;

  const JUP_BASE_MS = 5_000;
  const JUP_MAX_MS = 30_000;
  let wsRetryMs = 1500;
  let rpcRetryMs = 4500;
  let jupRetryMs = JUP_BASE_MS;
  let lastWsUpdateMs = 0;

  const subIdToSymbol = new Map<number, 'sol' | 'btc' | 'eth'>();
  const reqIdToSymbol = new Map<number, 'sol' | 'btc' | 'eth'>([
    [101, 'sol'],
    [102, 'btc'],
    [103, 'eth'],
  ]);

  const connectWs = () => {
    if (stopped || typeof WebSocket === 'undefined') return;
    try {
      ws = new WebSocket(SOLANA_DEVNET_WS);
    } catch {
      scheduleWsReconnect();
      return;
    }

    ws.onopen = () => {
      if (stopped || !ws) return;
      wsRetryMs = 1500;
      subIdToSymbol.clear();
      onStatus?.(true);
      const feeds: Array<[number, string]> = [
        [101, PYTH_DEVNET_FEEDS.sol],
        [102, PYTH_DEVNET_FEEDS.btc],
        [103, PYTH_DEVNET_FEEDS.eth],
      ];
      for (const [id, pubkey] of feeds) {
        try {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              method: 'accountSubscribe',
              params: [pubkey, { encoding: 'base64', commitment: 'confirmed' }],
            })
          );
        } catch {
          // ignore send errors during rapid close
        }
      }
    };

    ws.onmessage = (evt) => {
      if (stopped) return;
      try {
        const msg = JSON.parse(String(evt.data));
        if (typeof msg.id === 'number' && typeof msg.result === 'number') {
          const sym = reqIdToSymbol.get(msg.id);
          if (sym) subIdToSymbol.set(msg.result, sym);
          return;
        }
        if (msg.method === 'accountNotification' && msg.params?.result?.value?.data?.[0]) {
          const sym = subIdToSymbol.get(msg.params.subscription);
          if (!sym) return;
          const bytes = decodeBase64(msg.params.result.value.data[0]);
          const decoded = decodePythPriceUpdateV2(bytes);
          if (!decoded) return;
          lastWsUpdateMs = Date.now();
          const slot = Number(msg.params.result.context?.slot ?? 0);
          onStatus?.(true);
          if (sym === 'sol') {
            onUpdate({
              sol: decoded.price,
              solConf: decoded.conf,
              slot,
              publishTime: decoded.publishTime,
              source: 'pyth_devnet',
            });
          } else if (sym === 'btc') {
            onUpdate({
              btc: decoded.price,
              btcConf: decoded.conf,
              slot,
              publishTime: decoded.publishTime,
              source: 'pyth_devnet',
            });
          } else {
            onUpdate({
              eth: decoded.price,
              ethConf: decoded.conf,
              slot,
              publishTime: decoded.publishTime,
              source: 'pyth_devnet',
            });
          }
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };

    ws.onclose = () => {
      ws = null;
      if (!stopped) scheduleWsReconnect();
    };
  };

  const scheduleWsReconnect = () => {
    if (stopped || wsReconnectTimer) return;
    wsReconnectTimer = setTimeout(() => {
      wsReconnectTimer = null;
      wsRetryMs = Math.min(30_000, Math.round(wsRetryMs * 1.6));
      connectWs();
    }, wsRetryMs);
  };

  // Tier 1 HTTP fallback: getMultipleAccounts on Pyth PriceUpdateV2
  const pollPythRpc = async (force = false) => {
    if (stopped) return;
    const wsIsFresh = !force && Date.now() - lastWsUpdateMs < 9_000;
    if (!wsIsFresh) {
      const t0 = performance.now();
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 5500);
      try {
        const res = await fetch(SOLANA_DEVNET_RPC, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getMultipleAccounts',
            params: [
              [PYTH_DEVNET_FEEDS.sol, PYTH_DEVNET_FEEDS.btc, PYTH_DEVNET_FEEDS.eth],
              { encoding: 'base64', commitment: 'confirmed' },
            ],
          }),
        });
        if (res.status === 429) {
          rpcRetryMs = Math.min(24_000, Math.round(rpcRetryMs * 1.8));
        } else if (res.ok) {
          const json = await res.json();
          const vals = json?.result?.value;
          const slot = Number(json?.result?.context?.slot ?? 0);
          if (Array.isArray(vals) && vals.length === 3) {
            const solDec = vals[0]?.data?.[0]
              ? decodePythPriceUpdateV2(decodeBase64(vals[0].data[0]))
              : null;
            const btcDec = vals[1]?.data?.[0]
              ? decodePythPriceUpdateV2(decodeBase64(vals[1].data[0]))
              : null;
            const ethDec = vals[2]?.data?.[0]
              ? decodePythPriceUpdateV2(decodeBase64(vals[2].data[0]))
              : null;
            if (solDec || btcDec || ethDec) {
              rpcRetryMs = 5500;
              onStatus?.(true);
              onUpdate({
                sol: solDec?.price,
                solConf: solDec?.conf,
                btc: btcDec?.price,
                btcConf: btcDec?.conf,
                eth: ethDec?.price,
                ethConf: ethDec?.conf,
                slot,
                publishTime: Math.max(
                  solDec?.publishTime ?? 0,
                  btcDec?.publishTime ?? 0,
                  ethDec?.publishTime ?? 0
                ),
                source: 'pyth_devnet',
                latencyMs: Math.round(performance.now() - t0),
              });
            }
          }
        }
      } catch {
        rpcRetryMs = Math.min(20_000, Math.round(rpcRetryMs * 1.4));
      } finally {
        clearTimeout(timeout);
      }
    }
    if (!stopped) {
      rpcTimer = setTimeout(() => void pollPythRpc(false), rpcRetryMs);
    }
  };

  // Tier 2 companion live spot: Jupiter lite-api price/v3 (5s base, 5s->10s->20s->30s backoff on 429, pauses when tab hidden)
  const pollJupiter = async () => {
    if (stopped) return;
    if (typeof document !== 'undefined' && document.hidden) {
      jupTimer = setTimeout(() => void pollJupiter(), jupRetryMs);
      return;
    }
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 4500);
    try {
      const ids = `${JUPITER_TOKEN_MINTS.sol},${JUPITER_TOKEN_MINTS.wbtc},${JUPITER_TOKEN_MINTS.weth}`;
      const res = await fetch(`${JUPITER_PRICE_V3_URL}?ids=${ids}`, {
        signal: ctrl.signal,
      });
      if (res.status === 429) {
        jupRetryMs = Math.min(JUP_MAX_MS, jupRetryMs * 2);
      } else if (res.ok) {
        jupRetryMs = JUP_BASE_MS;
        const json = await res.json();
        const root = json?.data ?? json;
        const readPrice = (mint: string): number | undefined => {
          const entry = root?.[mint];
          const raw = entry?.usdPrice ?? entry?.price;
          const n = Number(raw);
          return Number.isFinite(n) && n > 0 ? n : undefined;
        };
        const sol = readPrice(JUPITER_TOKEN_MINTS.sol);
        const btc = readPrice(JUPITER_TOKEN_MINTS.wbtc);
        const eth = readPrice(JUPITER_TOKEN_MINTS.weth);
        if (sol || btc || eth) {
          onStatus?.(true);
          onUpdate({
            sol,
            btc,
            eth,
            publishTime: Math.floor(Date.now() / 1000),
            source: 'jupiter_v3',
          });
        }
      }
    } catch {
      jupRetryMs = Math.min(JUP_MAX_MS, Math.round(jupRetryMs * 1.5));
    } finally {
      clearTimeout(timeout);
    }
    if (!stopped) {
      jupTimer = setTimeout(() => void pollJupiter(), jupRetryMs);
    }
  };

  // Boot immediately
  void pollPythRpc(true);
  connectWs();
  jupTimer = setTimeout(() => void pollJupiter(), 900);

  return () => {
    stopped = true;
    if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
    if (rpcTimer) clearTimeout(rpcTimer);
    if (jupTimer) clearTimeout(jupTimer);
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };
}

// ============================================================================
// Tier 3 — Deterministic Handcrafted TURBO_SIM Scenarios (anchored to live spot)
// ============================================================================

interface ScenarioKeyframe {
  /** Normalized progress t ∈ [0, 1] */
  t: number;
  /** % delta from anchor BTC price */
  btcPct: number;
  /** % delta from anchor SOL price */
  solPct: number;
  /** % delta from anchor ETH price */
  ethPct: number;
}

const SCENARIO_KEYFRAMES: Record<SimScenarioId, ScenarioKeyframe[]> = {
  /**
   * Signature 45s demo climax:
   *  - 0.00–0.12 (0–5.4s):  Tension around BTC strike K
   *  - 0.12–0.31 (5.4–14s): BTC rallies +0.64%, SOL surges +3.85% → SHATTERS OMEGA 50×/35×/25× SHORT FLOORS!
   *  - 0.31–0.40 (14–18s):  Brief pause showing "LIQUIDATED IN OMEGA — $0 REAL LOSS!"
   *  - 0.40–0.64 (18–29s):  Violent pullback! SOL drops to -2.72% (cracking ALPHA 25× LONG glass!)
   *                         → User holds ← SIPHON TO α to rescue capsule & push liq floor safely down!
   *  - 0.64–0.91 (29–41s):  Face-melting rally: SOL rips to +6.05%, BTC +1.20% (ALPHA 88%)
   *  - 0.91–1.00 (41–45s):  Climax collapse: SOL +6.55%, BTC +1.32% → ALPHA wins gold!
   */
  BETA_SQUEEZE: [
    { t: 0.0, btcPct: 0.01, solPct: 0.0, ethPct: 0.0 },
    { t: 0.08, btcPct: 0.08, solPct: 0.55, ethPct: 0.25 },
    { t: 0.16, btcPct: 0.18, solPct: 1.55, ethPct: 0.72 },
    { t: 0.23, btcPct: 0.28, solPct: 2.55, ethPct: 1.12 },
    { t: 0.31, btcPct: 0.37, solPct: 3.82, ethPct: 1.58 },
    { t: 0.39, btcPct: 0.29, solPct: 3.12, ethPct: 1.32 },
    { t: 0.49, btcPct: 0.14, solPct: -0.15, ethPct: 0.42 },
    { t: 0.58, btcPct: 0.10, solPct: -2.28, ethPct: -0.45 },
    { t: 0.64, btcPct: 0.12, solPct: -2.68, ethPct: -0.58 },
    { t: 0.71, btcPct: 0.21, solPct: -0.45, ethPct: 0.35 },
    { t: 0.80, btcPct: 0.33, solPct: 2.85, ethPct: 1.48 },
    { t: 0.90, btcPct: 0.44, solPct: 5.95, ethPct: 2.35 },
    { t: 1.0, btcPct: 0.52, solPct: 6.55, ethPct: 2.65 },
  ],

  /**
   * BTC climbs cleanly above K while SOL dumps violently through 50×/35×/25×/15× LONG floors!
   * Rewards DECOUPLE (α 25× SHORT · ω 25× LONG).
   */
  FLASH_DECOUPLE: [
    { t: 0.0, btcPct: 0.02, solPct: 0.0, ethPct: 0.0 },
    { t: 0.12, btcPct: 0.10, solPct: -0.75, ethPct: 0.15 },
    { t: 0.24, btcPct: 0.20, solPct: -1.85, ethPct: 0.32 },
    { t: 0.36, btcPct: 0.29, solPct: -3.65, ethPct: 0.45 },
    { t: 0.48, btcPct: 0.26, solPct: -2.45, ethPct: 0.52 },
    { t: 0.60, btcPct: 0.18, solPct: 1.42, ethPct: 0.70 },
    { t: 0.72, btcPct: 0.30, solPct: -1.95, ethPct: 0.65 },
    { t: 0.86, btcPct: 0.40, solPct: -4.95, ethPct: 0.82 },
    { t: 1.0, btcPct: 0.48, solPct: -6.35, ethPct: 0.95 },
  ],

  /**
   * Violent reversal inside the final 20s across BTC strike K (tests late-window fee surge!).
   */
  WHIPSAW_COLLAPSE: [
    { t: 0.0, btcPct: 0.03, solPct: 0.0, ethPct: 0.0 },
    { t: 0.16, btcPct: 0.18, solPct: 1.75, ethPct: 0.95 },
    { t: 0.34, btcPct: 0.35, solPct: 3.65, ethPct: 1.80 },
    { t: 0.52, btcPct: 0.22, solPct: 2.45, ethPct: 1.45 },
    { t: 0.62, btcPct: 0.02, solPct: -0.35, ethPct: 0.10 },
    { t: 0.74, btcPct: -0.20, solPct: -2.65, ethPct: -1.15 },
    { t: 0.86, btcPct: -0.36, solPct: -4.25, ethPct: -1.95 },
    { t: 1.0, btcPct: -0.46, solPct: -5.10, ethPct: -2.35 },
  ],

  /**
   * SOL vs ETH Relative Race (`SOL 5m% > ETH 5m%`): neck-and-neck photo finish!
   */
  SOL_ETH_SPRINT: [
    { t: 0.0, btcPct: 0.0, solPct: 0.0, ethPct: 0.0 },
    { t: 0.14, btcPct: 0.15, solPct: 1.35, ethPct: 1.65 },
    { t: 0.28, btcPct: 0.25, solPct: 1.85, ethPct: 2.75 },
    { t: 0.42, btcPct: 0.10, solPct: -1.55, ethPct: 0.85 },
    { t: 0.56, btcPct: 0.32, solPct: 1.25, ethPct: 1.60 },
    { t: 0.70, btcPct: 0.55, solPct: 3.45, ethPct: 2.55 },
    { t: 0.85, btcPct: 0.72, solPct: 5.15, ethPct: 2.95 },
    { t: 1.0, btcPct: 0.84, solPct: 6.10, ethPct: 3.15 },
  ],
};

/** Smooth Hermite interpolation (C1 continuous, natural chart swings) */
function smoothstep(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

/** Deterministic layered micro-noise simulating realistic orderflow microstructure */
function microNoise(elapsedSec: number, seed: number, ampPct: number): number {
  const s = seed * 1.37;
  const w1 = Math.sin(elapsedSec * 2.9 + s) * 0.48;
  const w2 = Math.sin(elapsedSec * 7.3 + s * 2.1) * 0.30;
  const w3 = Math.cos(elapsedSec * 14.1 + s * 0.7) * 0.14;
  const w4 = Math.sin(elapsedSec * 23.7 + s * 3.3) * 0.08;
  return (w1 + w2 + w3 + w4) * ampPct;
}

export function sampleTurboSimPrices(params: {
  scenarioId: SimScenarioId;
  elapsedSec: number;
  durationSec: number;
  anchor: { btc: number; sol: number; eth: number };
  seed?: number;
}): { btc: number; sol: number; eth: number; btcPct: number; solPct: number; ethPct: number } {
  const { scenarioId, elapsedSec, durationSec, anchor, seed = 42 } = params;
  const frames = SCENARIO_KEYFRAMES[scenarioId];
  const progress = Math.max(0, Math.min(1, elapsedSec / Math.max(1, durationSec)));

  let a = frames[0];
  let b = frames[frames.length - 1];
  for (let i = 0; i < frames.length - 1; i++) {
    if (progress >= frames[i].t && progress <= frames[i + 1].t) {
      a = frames[i];
      b = frames[i + 1];
      break;
    }
  }
  const span = Math.max(1e-6, b.t - a.t);
  const u = smoothstep((progress - a.t) / span);

  // Dampen noise right at t=0 and t=1 for exact start & dramatic deterministic finish
  const env = Math.sin(Math.min(1, progress * 1.04) * Math.PI);
  const solNoise = microNoise(elapsedSec, seed, 0.16 * (0.25 + 0.75 * env));
  const btcNoise = microNoise(elapsedSec, seed + 17, 0.04 * (0.25 + 0.75 * env));
  const ethNoise = microNoise(elapsedSec, seed + 31, 0.09 * (0.25 + 0.75 * env));

  const btcPct = a.btcPct + (b.btcPct - a.btcPct) * u + btcNoise;
  const solPct = a.solPct + (b.solPct - a.solPct) * u + solNoise;
  const ethPct = a.ethPct + (b.ethPct - a.ethPct) * u + ethNoise;

  return {
    btc: anchor.btc * (1 + btcPct / 100),
    sol: anchor.sol * (1 + solPct / 100),
    eth: anchor.eth * (1 + ethPct / 100),
    btcPct,
    solPct,
    ethPct,
  };
}
