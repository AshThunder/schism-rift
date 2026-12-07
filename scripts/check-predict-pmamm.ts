#!/usr/bin/env node
/**
 * SCHISM: RIFT — Devnet PREDICT pm-AMM & Pyth PriceUpdateV2 Health Verifier
 *
 * Queries live Solana Devnet JSON-RPC directly (zero private keys required,
 * zero external npm dependencies; runs natively under Node >= 22.6 / Node 24
 * or `bun` / `npx tsx`):
 *   1. RPC health & current slot
 *   2. PREDICT Spark pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
 *      + sample active market count (dataSize === 443 layout filter)
 *   3. PREDICT Devnet `mUSDC` SPL Token mint (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`)
 *   4. Live Pyth Solana Receiver `PriceUpdateV2` accounts (SOL/USD, BTC/USD, ETH/USD)
 *      with exact Borsh offset decoding & staleness measurement
 *   5. Companion Jupiter Price API v3 spot cross-check (optional, non-fatal)
 *   6. Optional `SCHISM_PROGRAM_ID` env check when provided
 *
 * Usage:
 *   node scripts/check-predict-pmamm.ts
 *   SOLANA_RPC_URL=https://api.devnet.solana.com SCHISM_PROGRAM_ID=<ID> node scripts/check-predict-pmamm.ts
 */

const RPC_URL = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const DEFAULT_SCHISM_PROGRAM_ID = '8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb';
const SCHISM_PROGRAM_ID =
  process.env.SCHISM_PROGRAM_ID === undefined
    ? DEFAULT_SCHISM_PROGRAM_ID
    : process.env.SCHISM_PROGRAM_ID.trim() || null;
const SKIP_MARKET_SCAN = process.env.SKIP_MARKET_SCAN === '1';

const PREDICT_PM_AMM_PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
const PREDICT_MUSDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
const PREDICT_MARKET_DATA_SIZE = 443;
const PYTH_RECEIVER_OWNER = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// Anchor discriminator for Pyth PriceUpdateV2: sha256("account:PriceUpdateV2")[0..8]
const PYTH_PRICE_UPDATE_V2_DISC_HEX = '22f123639d7ef4cd';

interface FeedSpec {
  symbol: string;
  address: string;
  jupMint: string;
}

const PYTH_FEEDS: FeedSpec[] = [
  {
    symbol: 'SOL/USD',
    address: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
    jupMint: 'So11111111111111111111111111111111111111112',
  },
  {
    symbol: 'BTC/USD',
    address: '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo',
    jupMint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
  },
  {
    symbol: 'ETH/USD',
    address: '42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC',
    jupMint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
  },
];

interface RpcAccountValue {
  data: [string, string];
  executable: boolean;
  lamports: number;
  owner: string;
  rentEpoch?: number | string;
  space?: number;
}

interface RpcResponse<T> {
  jsonrpc: string;
  id: number;
  result?: T;
  error?: { code: number; message: string };
}

let nextRpcId = 1;

async function rpcCall<T>(method: string, params: unknown[] = []): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: nextRpcId++,
        method,
        params,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status} on ${method}`);
    }
    const payload = (await res.json()) as RpcResponse<T>;
    if (payload.error) {
      throw new Error(`RPC error ${payload.error.code} on ${method}: ${payload.error.message}`);
    }
    return payload.result as T;
  } finally {
    clearTimeout(timeout);
  }
}

interface DecodedPythPrice {
  symbol: string;
  address: string;
  owner: string;
  ownerOk: boolean;
  discriminatorHex: string;
  discriminatorOk: boolean;
  verificationLevel: string;
  feedIdHex: string;
  priceRaw: string;
  confRaw: string;
  exponent: number;
  priceUsd: number;
  confUsd: number;
  emaPriceUsd: number;
  publishTime: number;
  publishIso: string;
  ageSec: number;
  postedSlot: string;
  dataLen: number;
  messageOffset: number;
  jupiterSpotUsd: number | null;
  basisBpsVsJupiter: number | null;
}

/**
 * Decodes Pyth Solana Receiver `PriceUpdateV2` Borsh account layout:
 *   [0..8]    Anchor discriminator (22f123639d7ef4cd)
 *   [8..40]   write_authority: Pubkey (32 bytes)
 *   [40]      verification_level tag: 0 = Partial { num_signatures: u8 } (2 bytes total), 1 = Full (1 byte total)
 *   [off..]   PriceFeedMessage:
 *               feed_id: [u8; 32]       (+0)
 *               price: i64              (+32)
 *               conf: u64               (+40)
 *               exponent: i32           (+48)
 *               publish_time: i64       (+52)
 *               prev_publish_time: i64  (+60)
 *               ema_price: i64          (+68)
 *               ema_conf: u64           (+76)
 *   [off+84]  posted_slot: u64
 */
function decodePriceUpdateV2(
  spec: FeedSpec,
  acct: RpcAccountValue,
  nowSec: number,
  jupPrice: number | null,
): DecodedPythPrice {
  const buf = Buffer.from(acct.data[0], 'base64');
  if (buf.length < 133) {
    throw new Error(`${spec.symbol}: account too short (${buf.length} bytes)`);
  }

  const discriminatorHex = buf.subarray(0, 8).toString('hex');
  const verTag = buf.readUInt8(40);
  let verificationLevel: string;
  let msgOffset: number;

  if (verTag === 0) {
    const numSigs = buf.readUInt8(41);
    verificationLevel = `Partial(${numSigs})`;
    msgOffset = 42;
  } else if (verTag === 1) {
    verificationLevel = 'Full';
    msgOffset = 41;
  } else {
    throw new Error(`${spec.symbol}: unknown verification_level tag ${verTag}`);
  }

  const feedIdHex = '0x' + buf.subarray(msgOffset, msgOffset + 32).toString('hex');
  const priceRaw = buf.readBigInt64LE(msgOffset + 32);
  const confRaw = buf.readBigUInt64LE(msgOffset + 40);
  const exponent = buf.readInt32LE(msgOffset + 48);
  const publishTime = Number(buf.readBigInt64LE(msgOffset + 52));
  const emaPriceRaw = buf.readBigInt64LE(msgOffset + 68);
  const postedSlot = buf.readBigUInt64LE(msgOffset + 84);

  const scale = 10 ** exponent;
  const priceUsd = Number(priceRaw) * scale;
  const confUsd = Number(confRaw) * scale;
  const emaPriceUsd = Number(emaPriceRaw) * scale;
  const ageSec = nowSec - publishTime;

  const basisBpsVsJupiter =
    jupPrice && jupPrice > 0 ? Number((((priceUsd - jupPrice) / jupPrice) * 10_000).toFixed(2)) : null;

  return {
    symbol: spec.symbol,
    address: spec.address,
    owner: acct.owner,
    ownerOk: acct.owner === PYTH_RECEIVER_OWNER,
    discriminatorHex,
    discriminatorOk: discriminatorHex === PYTH_PRICE_UPDATE_V2_DISC_HEX,
    verificationLevel,
    feedIdHex,
    priceRaw: priceRaw.toString(),
    confRaw: confRaw.toString(),
    exponent,
    priceUsd: Number(priceUsd.toFixed(6)),
    confUsd: Number(confUsd.toFixed(6)),
    emaPriceUsd: Number(emaPriceUsd.toFixed(6)),
    publishTime,
    publishIso: new Date(publishTime * 1000).toISOString(),
    ageSec,
    postedSlot: postedSlot.toString(),
    dataLen: buf.length,
    messageOffset: msgOffset,
    jupiterSpotUsd: jupPrice !== null ? Number(jupPrice.toFixed(6)) : null,
    basisBpsVsJupiter,
  };
}

interface DecodedSplMint {
  address: string;
  owner: string;
  isSplToken: boolean;
  decimals: number;
  supplyRaw: string;
  supplyUi: string;
  isInitialized: boolean;
  hasMintAuthority: boolean;
  hasFreezeAuthority: boolean;
}

function decodeSplMint(address: string, acct: RpcAccountValue): DecodedSplMint {
  const buf = Buffer.from(acct.data[0], 'base64');
  if (buf.length < 82) {
    throw new Error(`SPL Mint ${address}: invalid length ${buf.length}`);
  }
  const hasMintAuthority = buf.readUInt32LE(0) === 1;
  const supplyRaw = buf.readBigUInt64LE(36);
  const decimals = buf.readUInt8(44);
  const isInitialized = buf.readUInt8(45) === 1;
  const hasFreezeAuthority = buf.readUInt32LE(46) === 1;
  const divisor = 10n ** BigInt(decimals);
  const whole = supplyRaw / divisor;
  const frac = (supplyRaw % divisor).toString().padStart(decimals, '0');

  return {
    address,
    owner: acct.owner,
    isSplToken: acct.owner === SPL_TOKEN_PROGRAM_ID,
    decimals,
    supplyRaw: supplyRaw.toString(),
    supplyUi: `${whole}.${frac}`,
    isInitialized,
    hasMintAuthority,
    hasFreezeAuthority,
  };
}

async function fetchJupiterSpot(): Promise<Record<string, number>> {
  const ids = PYTH_FEEDS.map((f) => f.jupMint).join(',');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(`https://lite-api.jup.ag/price/v3?ids=${ids}`, {
      signal: controller.signal,
    });
    if (!res.ok) return {};
    const body = (await res.json()) as Record<string, { usdPrice?: number }>;
    const out: Record<string, number> = {};
    for (const feed of PYTH_FEEDS) {
      const p = body[feed.jupMint]?.usdPrice;
      if (typeof p === 'number' && Number.isFinite(p)) {
        out[feed.symbol] = p;
      }
    }
    return out;
  } catch {
    return {};
  } finally {
    clearTimeout(timeout);
  }
}

async function scanPredictMarkets(): Promise<{ count: number | null; samplePubkeys: string[]; note?: string }> {
  if (SKIP_MARKET_SCAN) {
    return { count: null, samplePubkeys: [], note: 'skipped via SKIP_MARKET_SCAN=1' };
  }
  try {
    const accounts = await rpcCall<Array<{ pubkey: string }>>('getProgramAccounts', [
      PREDICT_PM_AMM_PROGRAM_ID,
      {
        encoding: 'base64',
        dataSlice: { offset: 0, length: 0 },
        filters: [{ dataSize: PREDICT_MARKET_DATA_SIZE }],
      },
    ]);
    return {
      count: accounts.length,
      samplePubkeys: accounts.slice(0, 5).map((a) => a.pubkey),
    };
  } catch (err) {
    return {
      count: null,
      samplePubkeys: [],
      note: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const nowSec = Math.floor(startedAt / 1000);

  const pubkeys = [
    PREDICT_PM_AMM_PROGRAM_ID,
    PREDICT_MUSDC_MINT,
    ...PYTH_FEEDS.map((f) => f.address),
  ];
  if (SCHISM_PROGRAM_ID) {
    pubkeys.push(SCHISM_PROGRAM_ID);
  }

  const [health, slot, version, multi, jupPrices, marketScan] = await Promise.all([
    rpcCall<string>('getHealth').catch((e: unknown) => `error: ${e instanceof Error ? e.message : String(e)}`),
    rpcCall<number>('getSlot', [{ commitment: 'confirmed' }]),
    rpcCall<{ 'solana-core'?: string }>('getVersion'),
    rpcCall<{ context: { slot: number }; value: Array<RpcAccountValue | null> }>('getMultipleAccounts', [
      pubkeys,
      { encoding: 'base64', commitment: 'confirmed' },
    ]),
    fetchJupiterSpot(),
    scanPredictMarkets(),
  ]);

  const predictAcct = multi.value[0];
  const musdcAcct = multi.value[1];

  const pythResults: DecodedPythPrice[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < PYTH_FEEDS.length; i++) {
    const feed = PYTH_FEEDS[i];
    const acct = multi.value[2 + i];
    if (!acct) {
      warnings.push(`Missing Pyth account for ${feed.symbol} (${feed.address})`);
      continue;
    }
    const decoded = decodePriceUpdateV2(feed, acct, nowSec, jupPrices[feed.symbol] ?? null);
    pythResults.push(decoded);
    if (!decoded.ownerOk) warnings.push(`${feed.symbol}: unexpected owner ${decoded.owner}`);
    if (!decoded.discriminatorOk) {
      warnings.push(`${feed.symbol}: unexpected discriminator ${decoded.discriminatorHex}`);
    }
    if (decoded.ageSec > 120) {
      warnings.push(`${feed.symbol}: stale price (${decoded.ageSec}s old)`);
    }
  }

  let schismCheck: Record<string, unknown> | null = null;
  if (SCHISM_PROGRAM_ID) {
    const schismAcct = multi.value[2 + PYTH_FEEDS.length];
    schismCheck = schismAcct
      ? {
          programId: SCHISM_PROGRAM_ID,
          exists: true,
          executable: schismAcct.executable,
          owner: schismAcct.owner,
          lamports: schismAcct.lamports,
          solscanUrl: `https://solscan.io/account/${SCHISM_PROGRAM_ID}?cluster=devnet`,
        }
      : {
          programId: SCHISM_PROGRAM_ID,
          exists: false,
          executable: false,
        };
    if (!schismAcct?.executable) {
      warnings.push(`SCHISM program ${SCHISM_PROGRAM_ID} is not deployed/executable on RPC`);
    }
  }

  const predictOk = Boolean(predictAcct?.executable);
  const musdcDecoded = musdcAcct ? decodeSplMint(PREDICT_MUSDC_MINT, musdcAcct) : null;
  const musdcOk = Boolean(musdcDecoded?.isSplToken && musdcDecoded.isInitialized && musdcDecoded.decimals === 6);
  const pythOk =
    pythResults.length === PYTH_FEEDS.length &&
    pythResults.every((p) => p.ownerOk && p.discriminatorOk && p.priceUsd > 0);

  if (!predictOk) warnings.push('PREDICT pm-AMM program missing or non-executable');
  if (!musdcOk) warnings.push('PREDICT mUSDC mint invalid or missing');

  const ok = health === 'ok' && predictOk && musdcOk && pythOk && (!SCHISM_PROGRAM_ID || Boolean(schismCheck?.executable));

  const report = {
    ok,
    checkedAt: new Date(startedAt).toISOString(),
    latencyMs: Date.now() - startedAt,
    rpc: {
      url: RPC_URL,
      health,
      slot,
      contextSlot: multi.context.slot,
      solanaCore: version['solana-core'] ?? null,
    },
    predictPmAmm: {
      programId: PREDICT_PM_AMM_PROGRAM_ID,
      executable: predictAcct?.executable ?? false,
      owner: predictAcct?.owner ?? null,
      lamports: predictAcct?.lamports ?? 0,
      marketLayoutBytes: PREDICT_MARKET_DATA_SIZE,
      activeMarketsCount: marketScan.count,
      sampleMarkets: marketScan.samplePubkeys,
      ...(marketScan.note ? { scanNote: marketScan.note } : {}),
      faucetEndpoint: 'https://pm-amm-devnet.vercel.app/api/faucet',
      solscanUrl: `https://solscan.io/account/${PREDICT_PM_AMM_PROGRAM_ID}?cluster=devnet`,
    },
    mUsdcMint: musdcDecoded,
    pythPriceUpdateV2: pythResults,
    jupiterCompanionAvailable: Object.keys(jupPrices).length > 0,
    ...(schismCheck ? { schismProgram: schismCheck } : {}),
    warnings,
  };

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = ok ? 0 : 1;
}

main().catch((err: unknown) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
