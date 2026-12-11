/**
 * SCHISM: RIFT — Master Protocol & Real-Time Arena React Hook (`useSchismEngine`)
 *
 * Bridges:
 *  - Exact Paradigm dynamic pm-AMM curve math (`pmAmm.ts`)
 *  - Isolated conditional perp & steep skew-funding engine (`perp.ts`)
 *  - 3-tier live oracle feed: Devnet Pyth PriceUpdateV2 WS/RPC + Jupiter v3 + TURBO_SIM (`oracleFeed.ts`)
 *  - 16-trader opposing-skew NPC arena & destructible glass floors (`npcArena.ts`)
 *  - Auto-funded Devnet burner + optional Phantom / Solflare wallet (`walletManager.ts`)
 *  - Live Devnet PREDICT Spark pm-AMM (`GV1FM...`) reader & optional mirror swapper (`predictAdapter.ts`)
 *  - Live Devnet SCHISM Anchor 0.32.1 transaction client (`schismClient.ts`)
 *  - Zero-re-render 60fps ref-pulled `getFrameState()` + `eventQueueRef` for `PrismArenaCanvas`
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import {
  PREDICT_MUSDC_MINT,
  PREDICT_PM_AMM_PROGRAM_ID,
  PRESET_STRATEGIES,
  PYTH_DEVNET_FEEDS,
  SIM_SCENARIOS,
  SOLANA_DEVNET_RPC,
  solscanTxUrl,
  type CanvasEvent,
  type CollapseSummary,
  type CustomDualLaunchParams,
  type DemoGuideState,
  type EventGateKind,
  type FeedMode,
  type FrameSnapshot,
  type KillfeedEvent,
  type OnChainStatus,
  type OracleSnapshot,
  type PerpPosition,
  type PerpSide,
  type PresetStrategy,
  type PricePoint,
  type RiftPoolState,
  type SchismActions,
  type SchismEngineState,
  type SimScenarioId,
  type SiphonDirection,
  type SiphonQuote,
  type TxReceipt,
  type UseSchismEngineReturn,
  type WalletState,
  type WorldId,
  type WorldState,
} from '../../types/protocol';
import { SCHISM_DEPLOYMENT } from '../../idl/schism';
import {
  accruePoolDecay,
  arbPoolTowardProb,
  createRiftPool,
  digitalOptionProb,
  executeTeleportOnPool,
  quoteTeleport,
  raceGateProb,
} from '../math/pmAmm';
import {
  MAINTENANCE_MARGIN_RATIO,
  computeAdlCappedPayout,
  computeCorrelationMetrics,
  computeDistanceToLiqPct,
  computeEntryImbalanceFeeBps,
  computeLiqPrice,
  computeLiquidationSettlement,
  computePositionExtractable,
  computeSolvencyProof,
  computeWorldFundingApr,
  createPerpPosition,
  isPositionBreached,
  markPerpPosition,
  projectTopUpLiqPrice,
  topUpPositionMargin,
} from '../math/perp';
import {
  INITIAL_SEED_PRICES,
  sampleTurboSimPrices,
  startLiveOracleFeed,
} from '../feeds/oracleFeed';
import {
  buildGlassFloors,
  computeNpcOpenInterest,
  createInitialNpcCapsules,
  detectNewlyShatteredFloors,
  maybeSpawnNpcActivity,
  stepNpcCapsules,
} from '../sim/npcArena';
import {
  connectInjectedWallet,
  createBurnerSigner,
  detectBrowserWallets,
  fetchDevnetBalances,
  getDevnetConnection,
  loadOrCreateBurnerKeypair,
  requestPredictFaucetDrip,
  shortenAddress,
  shouldAutoRequestFaucet,
  type WalletSigner,
} from '../solana/walletManager';
import {
  executePredictDevnetMirrorSwap,
  fetchCuratedPredictMarkets,
  selectPredictMarketForGate,
  toPredictMarketSummary,
  type DecodedPredictMarket,
} from '../pmamm/predictAdapter';
import {
  DEVNET_MIN_SOL_FOR_USER_EPOCH,
  fetchEpochState,
  fetchOnChainTraderState,
  isSchismEpochActive,
  probeSchismEpoch,
  sendClaimPayoutTx,
  sendCloseCondPerpTx,
  sendCollapseEpochTx,
  sendInitEpochTx,
  sendMergeSplitTx,
  sendMintSplitTx,
  sendOpenCondPerpTx,
  sendTeleportMarginTx,
  type DiscoveredSchismEpoch,
  type OnChainPerpPosition,
} from '../solana/schismClient';

const LIVE_EPOCH_DURATION_SEC = 300; // matches PREDICT 300s min market duration
const INITIAL_RIFT_L0 = 4200;
const INITIAL_HOUSE_VAULT = 25_000;
const INITIAL_SIM_USDC = 1_000;
const PRESET_DEPLOY_RATIO = 0.7; // keeps 30% free α/ω Rift rescue reserve for instant hold-to-siphon!
const MAX_HISTORY_POINTS = 140;
const MAX_KILLFEED = 40;
const MAX_RECEIPTS = 50;
const MAX_PERSISTED_DEVNET_TXS = 25;
const MAX_TOASTS = 2;
const SIM_BAL_STORAGE_PREFIX = 'schism:sim_bal:';
const LIVE_BAL_STORAGE_PREFIX = 'schism:live_bal:';
const TX_LOG_STORAGE_PREFIX = 'schism:txlog:';
const ACTIVE_EPOCH_STORAGE_PREFIX = 'schism:active_epoch:';
const DEVNET_MIN_SOL_GAS = 0.002;
const COLLAPSE_ANIM_MS = 2200;
const HOLD_SIPHON_INTERVAL_MS = 165;
const TICK_MS = 65;
const UI_COMMIT_MS = 160;

interface PersistedActiveEpoch {
  epochPda: string;
  gateKind: EventGateKind;
  feedMode: FeedMode;
  savedAtMs: number;
}

function loadPersistedActiveEpoch(pubkey: string | null): PersistedActiveEpoch | null {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_EPOCH_STORAGE_PREFIX}${pubkey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedActiveEpoch>;
    if (!parsed || typeof parsed.epochPda !== 'string' || parsed.epochPda.length < 32) {
      return null;
    }
    return {
      epochPda: parsed.epochPda,
      gateKind: parsed.gateKind === 'SOL_ETH_RACE' ? 'SOL_ETH_RACE' : 'BTC_STRIKE',
      feedMode: parsed.feedMode === 'TURBO_SIM' ? 'TURBO_SIM' : 'LIVE',
      savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : Date.now(),
    };
  } catch {
    return null;
  }
}

function savePersistedActiveEpoch(pubkey: string | null, data: PersistedActiveEpoch): void {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${ACTIVE_EPOCH_STORAGE_PREFIX}${pubkey}`, JSON.stringify(data));
  } catch {
    // ignore storage quota / private mode
  }
}

function clearPersistedActiveEpoch(pubkey: string | null): void {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(`${ACTIVE_EPOCH_STORAGE_PREFIX}${pubkey}`);
  } catch {
    // ignore storage quota / private mode
  }
}

interface UserEpochSeedPlan {
  houseUsdc: number;
  poolUsdc: number;
  totalSeedUsdc: number;
  onChainSplitUsdc: number;
}

function computeUserEpochSeedPlan(
  mUsdcBalance: number,
  splitAmountUsdc: number,
  feedMode: FeedMode
): UserEpochSeedPlan | null {
  const split = Math.max(0, splitAmountUsdc);
  if (mUsdcBalance >= split + 50) {
    return { houseUsdc: 25, poolUsdc: 25, totalSeedUsdc: 50, onChainSplitUsdc: split };
  }
  if (mUsdcBalance >= split + 20) {
    return { houseUsdc: 10, poolUsdc: 10, totalSeedUsdc: 20, onChainSplitUsdc: split };
  }
  if (mUsdcBalance >= split + 10) {
    return { houseUsdc: 5, poolUsdc: 5, totalSeedUsdc: 10, onChainSplitUsdc: split };
  }
  // In TURBO_SIM, even if local demo split is $100 and on-chain mUSDC has run down to $15..$109,
  // still run a real user-owned Devnet round scaled to available mUSDC!
  if (feedMode === 'TURBO_SIM' && mUsdcBalance >= 15) {
    const scaledSplit = Math.max(5, Math.min(split || 25, Math.floor(mUsdcBalance - 10)));
    return { houseUsdc: 5, poolUsdc: 5, totalSeedUsdc: 10, onChainSplitUsdc: scaledSplit };
  }
  return null;
}

function isLiveOnChainBalanceActive(
  wallet: Pick<WalletState, 'isDevnetReady' | 'solBalance'>
): boolean {
  return wallet.isDevnetReady || wallet.solBalance >= DEVNET_MIN_SOL_GAS;
}

function computeActiveUsdcBalance(
  wallet: Pick<WalletState, 'isDevnetReady' | 'solBalance' | 'mUsdcBalance' | 'simUsdcBalance'>
): number {
  const raw = isLiveOnChainBalanceActive(wallet)
    ? wallet.mUsdcBalance
    : wallet.simUsdcBalance;
  return Math.max(0, +(Number.isFinite(raw) ? raw : 0).toFixed(2));
}

function loadPersistedLiveBalance(pubkey: string | null): { sol: number; mUsdc: number } | null {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${LIVE_BAL_STORAGE_PREFIX}${pubkey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { sol?: unknown; mUsdc?: unknown };
    if (
      typeof parsed?.sol === 'number' &&
      Number.isFinite(parsed.sol) &&
      parsed.sol >= 0 &&
      typeof parsed?.mUsdc === 'number' &&
      Number.isFinite(parsed.mUsdc) &&
      parsed.mUsdc >= 0
    ) {
      return { sol: parsed.sol, mUsdc: +parsed.mUsdc.toFixed(2) };
    }
    return null;
  } catch {
    return null;
  }
}

function savePersistedLiveBalance(pubkey: string | null, sol: number, mUsdc: number): void {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return;
  if (!Number.isFinite(sol) || sol < 0 || !Number.isFinite(mUsdc) || mUsdc < 0) return;
  try {
    window.localStorage.setItem(
      `${LIVE_BAL_STORAGE_PREFIX}${pubkey}`,
      JSON.stringify({ sol, mUsdc: +mUsdc.toFixed(2) })
    );
  } catch {
    // ignore storage quota / private mode
  }
}

function loadPersistedSimBalance(pubkey: string | null): number {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) {
    return INITIAL_SIM_USDC;
  }
  try {
    const raw = window.localStorage.getItem(`${SIM_BAL_STORAGE_PREFIX}${pubkey}`);
    if (raw == null) return INITIAL_SIM_USDC;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? +parsed.toFixed(2) : INITIAL_SIM_USDC;
  } catch {
    return INITIAL_SIM_USDC;
  }
}

function savePersistedSimBalance(pubkey: string | null, bal: number): void {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return;
  if (!Number.isFinite(bal) || bal < 0) return;
  try {
    window.localStorage.setItem(`${SIM_BAL_STORAGE_PREFIX}${pubkey}`, bal.toFixed(2));
  } catch {
    // ignore storage quota / private mode
  }
}

function loadPersistedDevnetReceipts(pubkey: string | null): TxReceipt[] {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(`${TX_LOG_STORAGE_PREFIX}${pubkey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: TxReceipt[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<TxReceipt>;
      if (
        typeof rec.signature !== 'string' ||
        rec.signature.length < 16 ||
        typeof rec.label !== 'string' ||
        seen.has(rec.signature)
      ) {
        continue;
      }
      seen.add(rec.signature);
      out.push({
        id: typeof rec.id === 'string' && rec.id ? rec.id : `hist-${rec.signature.slice(0, 12)}`,
        label: rec.label,
        detail: typeof rec.detail === 'string' ? rec.detail : '',
        signature: rec.signature,
        mode: 'devnet',
        status: 'confirmed',
        solscanUrl:
          typeof rec.solscanUrl === 'string' && rec.solscanUrl
            ? rec.solscanUrl
            : solscanTxUrl(rec.signature),
        timestamp: typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp)
          ? rec.timestamp
          : Date.now(),
        // Mark historical prior-session receipts with epochNumber: 0 and fromPriorSession: true
        // so CollapseModal never mislabels a prior-session tx as current-round DEVNET SETTLED.
        epochNumber: 0,
        fromPriorSession: true,
        actionKind: rec.actionKind,
        world: rec.world,
        program: rec.program,
      });
      if (out.length >= MAX_PERSISTED_DEVNET_TXS) break;
    }
    return out;
  } catch {
    return [];
  }
}

function savePersistedDevnetReceipts(pubkey: string | null, receipts: TxReceipt[]): void {
  if (!pubkey || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const seen = new Set<string>();
    const confirmed: TxReceipt[] = [];
    for (const r of receipts) {
      if (r.mode !== 'devnet' || r.status !== 'confirmed' || !r.signature) continue;
      if (seen.has(r.signature)) continue;
      seen.add(r.signature);
      confirmed.push({
        id: r.id,
        label: r.label,
        detail: r.detail,
        signature: r.signature,
        mode: 'devnet',
        status: 'confirmed',
        solscanUrl: r.solscanUrl ?? solscanTxUrl(r.signature),
        timestamp: r.timestamp,
        epochNumber: r.epochNumber,
        actionKind: r.actionKind,
        world: r.world,
        program: r.program,
      });
      if (confirmed.length >= MAX_PERSISTED_DEVNET_TXS) break;
    }
    window.localStorage.setItem(`${TX_LOG_STORAGE_PREFIX}${pubkey}`, JSON.stringify(confirmed));
  } catch {
    // ignore storage quota / private mode
  }
}

function hydrateOnChainPerpPosition(
  world: WorldId,
  raw: OnChainPerpPosition | null,
  markPrice: number,
  otherWorldProb: number,
  nowMs: number
): PerpPosition | null {
  if (!raw || !raw.side || raw.marginUsdc <= 0 || raw.entryPriceUsd <= 0) return null;
  if (!raw.active && !raw.liquidated) return null;

  const side = raw.side;
  const entryPrice = raw.entryPriceUsd;
  const margin = raw.marginUsdc;
  const notional =
    raw.sizeNotionalUsdc > 0
      ? raw.sizeNotionalUsdc
      : margin * Math.max(1, raw.leverage || 1);
  const rawLev = raw.leverage > 0 ? raw.leverage : notional / Math.max(0.01, margin);
  const leverage = Math.max(
    1,
    Math.min(
      50,
      Math.abs(rawLev - Math.round(rawLev)) < 0.05 ? Math.round(rawLev) : +rawLev.toFixed(1)
    )
  );
  const sizeSol = notional / Math.max(0.01, entryPrice);
  const maintenanceMargin = Math.min(notional * MAINTENANCE_MARGIN_RATIO, margin * 0.65);
  const liqPrice =
    raw.liqPriceUsd > 0
      ? raw.liqPriceUsd
      : computeLiqPrice(side, entryPrice, margin, sizeSol, 0);
  const safeMark = markPrice > 0 ? markPrice : entryPrice;
  const dir = side === 'LONG' ? 1 : -1;
  const unrealizedPnl = raw.liquidated ? -margin : dir * sizeSol * (safeMark - entryPrice);
  const rawEquity = margin + unrealizedPnl;
  const equity = raw.liquidated ? 0 : Math.max(0, rawEquity);
  const pnlPct = raw.liquidated
    ? -100
    : margin > 0
      ? ((rawEquity - margin) / margin) * 100
      : 0;
  const distanceToLiqPct = raw.liquidated
    ? 0
    : computeDistanceToLiqPct(side, safeMark, liqPrice);

  return {
    id: `onchain-${world.toLowerCase()}-${Math.round(entryPrice * 1e6)}`,
    world,
    side,
    leverage,
    margin,
    notional,
    sizeSol,
    entryPrice,
    markPrice: safeMark,
    liqPrice,
    equity,
    unrealizedPnl,
    pnlPct,
    fundingPaid: 0,
    maintenanceMargin,
    distanceToLiqPct,
    liquidated: raw.liquidated,
    liquidatedAtMs: raw.liquidated ? nowMs : undefined,
    liquidatedPrice: raw.liquidated ? liqPrice : undefined,
    openedAtMs: nowMs,
    isZeroRealLossLikely: raw.liquidated && otherWorldProb >= 0.5,
    rescuedMarginAdded: raw.rescuedMarginUsdc,
  };
}

function inferPresetFromPositions(
  alphaPos: PerpPosition | null,
  omegaPos: PerpPosition | null
): PresetStrategy | null {
  if (!alphaPos || !omegaPos) return null;
  for (const key of Object.keys(PRESET_STRATEGIES) as PresetStrategy[]) {
    const cfg = PRESET_STRATEGIES[key];
    if (
      alphaPos.side === cfg.alpha.side &&
      omegaPos.side === cfg.omega.side &&
      Math.round(alphaPos.leverage) === cfg.alpha.leverage &&
      Math.round(omegaPos.leverage) === cfg.omega.leverage
    ) {
      return key;
    }
  }
  return null;
}

function syncLedgerForUserClaims(
  ledger: SolvencyLedger,
  prevAlpha: WorldState,
  prevOmega: WorldState,
  nextAlphaFree: number,
  nextAlphaPos: PerpPosition | null,
  nextOmegaFree: number,
  nextOmegaPos: PerpPosition | null
): number {
  const prevAlphaClaim =
    prevAlpha.freeMargin +
    (prevAlpha.userPos && !prevAlpha.userPos.liquidated ? prevAlpha.userPos.margin : 0);
  const prevOmegaClaim =
    prevOmega.freeMargin +
    (prevOmega.userPos && !prevOmega.userPos.liquidated ? prevOmega.userPos.margin : 0);
  const prevMax = Math.max(prevAlphaClaim, prevOmegaClaim);

  const nextAlphaClaim =
    nextAlphaFree + (nextAlphaPos && !nextAlphaPos.liquidated ? nextAlphaPos.margin : 0);
  const nextOmegaClaim =
    nextOmegaFree + (nextOmegaPos && !nextOmegaPos.liquidated ? nextOmegaPos.margin : 0);
  const nextMax = Math.max(nextAlphaClaim, nextOmegaClaim);

  ledger.totalSplitUsdc += nextMax - prevMax;
  ledger.extAlpha += (nextMax - nextAlphaClaim) - (prevMax - prevAlphaClaim);
  ledger.extOmega += (nextMax - nextOmegaClaim) - (prevMax - prevOmegaClaim);
  return +nextMax.toFixed(2);
}

let idSeq = 1;
function makeId(prefix: string): string {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq}`;
}

function roundStrike(btcPrice: number): number {
  if (btcPrice <= 0) return 48200;
  // ~1.5 bps below spot so LIVE landing opens balanced around ~52% / 48%
  const raw = btcPrice * 0.99985;
  return Math.round(raw / 10) * 10;
}

function formatConditionLabel(gateKind: EventGateKind, world: WorldId, strikePrice: number): string {
  if (gateKind === 'SOL_ETH_RACE') {
    return world === 'ALPHA' ? 'SOL 5m% > ETH 5m%' : 'SOL 5m% ≤ ETH 5m%';
  }
  const formatted = `$${Math.round(strikePrice).toLocaleString('en-US')}`;
  return world === 'ALPHA' ? `BTC > ${formatted}` : `BTC ≤ ${formatted}`;
}

/** Seed a sleek 42-point initial sparkline ribbon so the canvas looks alive on frame 1 */
function seedHistory(basePrice: number, nowMs: number, volPct: number, seedOffset: number): PricePoint[] {
  const pts: PricePoint[] = [];
  const count = 42;
  for (let i = 0; i < count; i++) {
    const t = nowMs - (count - 1 - i) * 600;
    const progress = i / (count - 1);
    const wave =
      (Math.sin(i * 0.34 + seedOffset) * 0.55 +
        Math.cos(i * 0.79 + seedOffset * 1.4) * 0.3 +
        Math.sin(i * 1.45 + seedOffset * 0.6) * 0.15) *
      volPct *
      (1 - progress * 0.85);
    pts.push({ t, price: basePrice * (1 + wave / 100) });
  }
  pts[pts.length - 1] = { t: nowMs, price: basePrice };
  return pts;
}

function pushHistory(list: PricePoint[], t: number, price: number): PricePoint[] {
  const last = list[list.length - 1];
  if (last && t - last.t < 110) {
    list[list.length - 1] = { t, price };
    return list;
  }
  list.push({ t, price });
  if (list.length > MAX_HISTORY_POINTS) {
    list.splice(0, list.length - MAX_HISTORY_POINTS);
  }
  return list;
}

function recomputeWorldDerived(
  world: WorldState,
  anchorSol: number,
  markSol: number,
  otherWorldProb: number
): WorldState {
  const npcOi = computeNpcOpenInterest(world.npcCapsules);
  const userNotional = world.userPos && !world.userPos.liquidated ? world.userPos.notional : 0;
  const longOi = npcOi.longOi + (world.userPos?.side === 'LONG' ? userNotional : 0);
  const shortOi = npcOi.shortOi + (world.userPos?.side === 'SHORT' ? userNotional : 0);
  const netOi = longOi - shortOi;
  const totalOi = longOi + shortOi;
  const oiLongRatio = totalOi > 0 ? longOi / totalOi : 0.5;
  const funding = computeWorldFundingApr(longOi, shortOi);

  const lockedMargin = world.userPos && !world.userPos.liquidated ? world.userPos.margin : 0;
  const positionExtractable = computePositionExtractable(world.userPos);
  const maxSiphonOut = Math.max(0, world.freeMargin + positionExtractable);

  const floors = buildGlassFloors(
    world.id,
    anchorSol,
    markSol,
    world.npcCapsules,
    world.userPos,
    world.floors
  );

  const userPos = world.userPos
    ? {
        ...world.userPos,
        isZeroRealLossLikely: world.userPos.liquidated && otherWorldProb >= 0.5,
      }
    : null;

  return {
    ...world,
    lockedMargin,
    positionExtractable,
    maxSiphonOut,
    longOi,
    shortOi,
    netOi,
    oiLongRatio,
    fundingRateApr: funding.apr,
    fundingRatePerHourBps: funding.perHourBps,
    userPos,
    floors,
  };
}

function buildInitialWorld(
  id: WorldId,
  gateKind: EventGateKind,
  strikePrice: number,
  anchorSol: number,
  otherWorldProb: number
): WorldState {
  const capsules = createInitialNpcCapsules(anchorSol, id);
  const base: WorldState = {
    id,
    label: id,
    tokenSymbol: id === 'ALPHA' ? 'αUSDC' : 'ωUSDC',
    conditionLabel: formatConditionLabel(gateKind, id, strikePrice),
    freeMargin: 0,
    lockedMargin: 0,
    positionExtractable: 0,
    maxSiphonOut: 0,
    houseVault: INITIAL_HOUSE_VAULT,
    houseVaultInitial: INITIAL_HOUSE_VAULT,
    longOi: 0,
    shortOi: 0,
    netOi: 0,
    oiLongRatio: 0.5,
    fundingRateApr: 0,
    fundingRatePerHourBps: 0,
    userPos: null,
    npcCapsules: capsules,
    floors: [],
    totalLiquidations: 0,
    totalLiquidatedMargin: 0,
  };
  return recomputeWorldDerived(base, anchorSol, anchorSol, otherWorldProb);
}

function computeDemoGuide(
  active: boolean,
  elapsedSec: number,
  durationSec: number,
  omegaLiquidated: boolean,
  rescuedUsd: number
): DemoGuideState {
  if (!active) {
    return {
      active: false,
      elapsedSec: 0,
      durationSec: 45,
      stepIndex: 0,
      headline: '',
      subline: '',
    };
  }
  if (elapsedSec < 5) {
    return {
      active: true,
      elapsedSec,
      durationSec,
      stepIndex: 1,
      headline: 'BETA RIDER DEPLOYED — $100 SPLIT INTO α + ω',
      subline: '$70 live at 25× in each universe · $30 free Rift reserve ready',
      suggestedAction: 'HOLD',
    };
  }
  if (elapsedSec < 17) {
    return omegaLiquidated
      ? {
          active: true,
          elapsedSec,
          durationSec,
          stepIndex: 2,
          headline: 'OMEGA 25× SHORT SHATTERED — $0 REAL LOSS!',
          subline: 'Dead minority timeline absorbs the wick · ALPHA LONG surges green',
          suggestedAction: 'HOLD',
        }
      : {
          active: true,
          elapsedSec,
          durationSec,
          stepIndex: 2,
          headline: 'BTC BREAKING ABOVE STRIKE K — SQUEEZE IGNITING',
          subline: 'Watch OMEGA short liquidation glass fracture upward',
          suggestedAction: 'HOLD',
        };
  }
  if (elapsedSec < 29.5) {
    return rescuedUsd >= 12
      ? {
          active: true,
          elapsedSec,
          durationSec,
          stepIndex: 3,
          headline: `RESCUED +$${rescuedUsd.toFixed(0)} ACROSS THE pm-AMM RIFT!`,
          subline: 'ALPHA liquidation floor pushed safely lower — holding strong',
          suggestedAction: 'HOLD',
        }
      : {
          active: true,
          elapsedSec,
          durationSec,
          stepIndex: 3,
          headline: 'PULLBACK! HOLD ← SIPHON TO α (OR PRESS Q)',
          subline: 'Teleport free ωUSDC through the Gaussian Rift to rescue ALPHA',
          suggestedAction: 'SIPHON_ALPHA',
        };
  }
  if (elapsedSec < durationSec - 4) {
    return {
      active: true,
      elapsedSec,
      durationSec,
      stepIndex: 4,
      headline: 'REVERSAL BREAKOUT — LATE-WINDOW RIFT THINNING',
      subline: 'L_eff = L₀√(T−t) narrows · anti-stale-oracle fee surge protecting LPs',
      suggestedAction: 'HOLD',
    };
  }
  return {
    active: true,
    elapsedSec,
    durationSec,
    stepIndex: 5,
    headline: 'WAVEFUNCTION COLLAPSE IMMINENT',
    subline: 'Losing reality vaporizes · surviving αUSDC pays 1:1',
    suggestedAction: 'COLLAPSE',
  };
}

interface SolvencyLedger {
  totalSplitUsdc: number;
  npcSplitUsdc: number;
  extAlpha: number;
  extOmega: number;
}

function createInitialLedger(
  alpha: WorldState,
  omega: WorldState,
  rift: RiftPoolState
): SolvencyLedger {
  const riftSeedM = Math.max(rift.reserveAlpha, rift.reserveOmega);
  const npcAlpha0 = alpha.npcCapsules.reduce((a, c) => a + c.margin, 0);
  const npcOmega0 = omega.npcCapsules.reduce((a, c) => a + c.margin, 0);
  const npcSeedM = Math.max(npcAlpha0, npcOmega0);
  return {
    totalSplitUsdc: alpha.houseVaultInitial + riftSeedM + npcSeedM,
    npcSplitUsdc: npcSeedM,
    extAlpha: (riftSeedM - rift.reserveAlpha) + (npcSeedM - npcAlpha0),
    extOmega: (riftSeedM - rift.reserveOmega) + (npcSeedM - npcOmega0),
  };
}

interface RoundSettlementTracker {
  epochNumber: number;
  status: 'idle' | 'settling' | 'settled' | 'failed';
  epochPda?: string;
  collapseSig?: string;
  claimSig?: string;
  onChainPayoutUsdc?: number;
  error?: string;
}

interface InternalEngine {
  state: SchismEngineState;
  ledger: SolvencyLedger;
  simAnchor: { btc: number; sol: number; eth: number };
  simSeed: number;
  lastLivePythBtcMs: number;
  pythReanchoredOnce: boolean;
  rehydratedFromChain: boolean;
  traderHydrateSeq: number;
  collapseStartMs: number | null;
  lastTickMs: number;
  lastNpcActionMs: number;
  npcTickCount: number;
  lastAutoSiphonMs: number;
  holdSiphonDir: SiphonDirection | null;
  holdSiphonStartMs: number;
  holdSiphonAccumIn: number;
  holdSiphonTimer: ReturnType<typeof setInterval> | null;
  demoAutoRescueDone: boolean;
  simClaimed: boolean;
  userDeadWorldLiqMargin: number;
  lastPredictMirrorMs: number;
  predictMarkets: DecodedPredictMarket[];
  activePredictDecoded: DecodedPredictMarket | null;
  /** Shared fallback Judging Epoch #1 discovered from Devnet */
  discoveredEpoch: DiscoveredSchismEpoch | null;
  /** Current round's user-owned Devnet EpochState PDA (`authority === connected wallet`) */
  roundEpoch: DiscoveredSchismEpoch | null;
  roundEpochNumber: number;
  roundEpochPromise: Promise<DiscoveredSchismEpoch | null> | null;
  roundHasOnChainTrader: boolean;
  roundSettlement: RoundSettlementTracker;
  walletSigner: WalletSigner | null;
  burnerSigner: WalletSigner | null;
  schismTxQueue: Promise<void>;
  frame: FrameSnapshot;
}

function buildFrameSnapshot(s: SchismEngineState, nowMs: number, collapseStartMs: number | null, holdStartMs: number): FrameSnapshot {
  const btcDeltaUsd = s.oracle.btc - s.strikePrice;
  const btcDeltaPct = s.strikePrice > 0 ? (btcDeltaUsd / s.strikePrice) * 100 : 0;
  const solChangePct = s.oracle.solStart > 0 ? ((s.oracle.sol - s.oracle.solStart) / s.oracle.solStart) * 100 : 0;
  const ethChangePct = s.oracle.ethStart > 0 ? ((s.oracle.eth - s.oracle.ethStart) / s.oracle.ethStart) * 100 : 0;
  const collapseProgress =
    s.phase === 'SETTLED'
      ? 1
      : s.phase === 'COLLAPSING' && collapseStartMs
        ? Math.max(0, Math.min(1, (nowMs - collapseStartMs) / COLLAPSE_ANIM_MS))
        : 0;
  const siphonCharge01 =
    s.activeSiphon && holdStartMs > 0
      ? Math.max(0.28, Math.min(1, (nowMs - holdStartMs) / 900 + 0.28))
      : 0;

  return {
    nowMs,
    epochNumber: s.epochNumber,
    phase: s.phase,
    winnerWorld: s.winnerWorld,
    collapseProgress,
    gateKind: s.gateKind,
    feedMode: s.feedMode,
    strikePrice: s.strikePrice,
    btcPrice: s.oracle.btc,
    btcDeltaUsd,
    btcDeltaPct,
    solPrice: s.oracle.sol,
    solStartPrice: s.oracle.solStart,
    ethPrice: s.oracle.eth,
    ethStartPrice: s.oracle.ethStart,
    solChangePct,
    ethChangePct,
    solEthSpreadPct: solChangePct - ethChangePct,
    solHistory: s.oracle.solHistory,
    pAlpha: s.rift.pAlpha,
    pOmega: s.rift.pOmega,
    l0: s.rift.l0,
    lEff: s.rift.lEff,
    lEffRatio: s.rift.lEffRatio,
    isLateWindow: s.rift.isLateWindow,
    lateFeeBps: s.rift.lateFeeBps,
    timeRemainingSec: s.timeRemainingSec,
    totalDurationSec: s.totalDurationSec,
    alpha: s.alpha,
    omega: s.omega,
    correlation: s.correlation,
    activeSiphon: s.activeSiphon,
    siphonCharge01,
    autoSiphonEnabled: s.autoSiphonEnabled,
    demoActive: s.demoGuide.active,
    lvrSavedUsd: s.rift.lvrSavedUsd,
  };
}

function createInitialEpochState(params: {
  epochNumber: number;
  gateKind: EventGateKind;
  feedMode: FeedMode;
  scenarioId: SimScenarioId;
  anchor: { btc: number; sol: number; eth: number };
  liveAnchor: OracleSnapshot['liveAnchor'];
  liveConnected: boolean;
  wallet: WalletState;
  onChain: OnChainStatus;
  autoSiphonEnabled: boolean;
  showQuickStart: boolean;
  prevReceipts?: TxReceipt[];
  prevToasts?: TxReceipt[];
  nowMs?: number;
}): SchismEngineState {
  const nowMs = params.nowMs ?? Date.now();
  const totalDurationSec =
    params.feedMode === 'TURBO_SIM'
      ? SIM_SCENARIOS[params.scenarioId].durationSec
      : LIVE_EPOCH_DURATION_SEC;
  const strikePrice =
    params.feedMode === 'TURBO_SIM'
      ? Math.round(params.anchor.btc)
      : roundStrike(params.anchor.btc);

  const initialPAlpha =
    params.feedMode === 'TURBO_SIM'
      ? 0.51
      : params.gateKind === 'BTC_STRIKE'
        ? Math.max(0.42, Math.min(0.62, digitalOptionProb(params.anchor.btc, strikePrice, totalDurationSec)))
        : 0.53;

  const rift = createRiftPool(INITIAL_RIFT_L0, initialPAlpha, totalDurationSec);
  if (params.onChain.activePredictMarket) {
    rift.predictMarketPubkey = params.onChain.activePredictMarket.pubkey;
    rift.predictMarketLabel = params.onChain.activePredictMarket.label;
    rift.predictSynced = true;
  }

  const alpha = buildInitialWorld('ALPHA', params.gateKind, strikePrice, params.anchor.sol, rift.pOmega);
  const omega = buildInitialWorld('OMEGA', params.gateKind, strikePrice, params.anchor.sol, rift.pAlpha);
  const correlation = computeCorrelationMetrics(alpha, omega);
  const ledger = createInitialLedger(alpha, omega, rift);

  const solvency = computeSolvencyProof({
    totalSplitUsdc: ledger.totalSplitUsdc,
    userSplitUsdc: 0,
    npcSplitUsdc: ledger.npcSplitUsdc,
    extAlpha: ledger.extAlpha,
    extOmega: ledger.extOmega,
    alpha,
    omega,
    rift,
  });

  const oracle: OracleSnapshot = {
    btc: params.anchor.btc,
    sol: params.anchor.sol,
    eth: params.anchor.eth,
    btcConf: params.anchor.btc * 0.00025,
    solConf: params.anchor.sol * 0.0002,
    ethConf: params.anchor.eth * 0.00025,
    btcStart: params.anchor.btc,
    solStart: params.anchor.sol,
    ethStart: params.anchor.eth,
    slot: 0,
    publishTime: Math.floor(nowMs / 1000),
    source: params.feedMode === 'TURBO_SIM' ? 'turbo_sim' : params.liveAnchor.source === 'seed' ? 'pyth_devnet' : params.liveAnchor.source,
    liveConnected: params.liveConnected,
    freshnessSec: 0,
    btcHistory: seedHistory(params.anchor.btc, nowMs, 0.14, params.epochNumber + 1),
    solHistory: seedHistory(params.anchor.sol, nowMs, 0.42, params.epochNumber + 7),
    ethHistory: seedHistory(params.anchor.eth, nowMs, 0.28, params.epochNumber + 13),
    liveAnchor: params.liveAnchor,
  };

  const initialKillfeed: KillfeedEvent[] = [
    {
      id: makeId('kf'),
      timestamp: nowMs - 4500,
      kind: 'OPEN',
      world: 'ALPHA',
      handle: 'phoenix_mm',
      summary: 'opened 25× LONG $380',
      amountUsd: 380,
      leverage: 25,
    },
    {
      id: makeId('kf'),
      timestamp: nowMs - 2800,
      kind: 'OPEN',
      world: 'OMEGA',
      handle: 'pyth_viper',
      summary: 'opened 25× SHORT $420',
      amountUsd: 420,
      leverage: 25,
    },
    {
      id: makeId('kf'),
      timestamp: nowMs - 1100,
      kind: 'SIPHON',
      world: 'ALPHA',
      handle: 'kaito.sol',
      summary: 'siphoned 45 ω → 36.4 α (0% fee)',
      amountUsd: 45,
    },
  ];

  return {
    epochNumber: params.epochNumber,
    phase: 'LIVE',
    winnerWorld: null,
    gateKind: params.gateKind,
    feedMode: params.feedMode,
    scenarioId: params.scenarioId,
    strikePrice,
    epochStartMs: nowMs,
    epochEndMs: nowMs + totalDurationSec * 1000,
    timeRemainingSec: totalDurationSec,
    totalDurationSec,
    userEpochSplitUsdc: 0,
    userRiftRescuedUsd: 0,
    userRiftSwapCount: 0,
    oracle,
    rift,
    alpha,
    omega,
    correlation,
    solvency,
    killfeed: initialKillfeed,
    txReceipts: params.prevReceipts ?? [],
    activeToasts: params.prevToasts ?? [],
    wallet: params.wallet,
    onChain: params.onChain,
    autoSiphonEnabled: params.autoSiphonEnabled,
    activeSiphon: null,
    siphonChunkUsdc: 6,
    demoGuide: computeDemoGuide(false, 0, totalDurationSec, false, 0),
    collapseSummary: null,
    lastPresetUsed: null,
    showQuickStart: params.showQuickStart,
  };
}

export function useSchismEngine(): UseSchismEngineReturn {
  const eventQueueRef = useRef<CanvasEvent[]>([]);
  const engineRef = useRef<InternalEngine | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  if (!engineRef.current) {
    const nowMs = Date.now();
    const initialWallet: WalletState = {
      kind: 'burner',
      connected: false,
      publicKey: null,
      shortAddress: '…',
      solBalance: 0,
      mUsdcBalance: 0,
      simUsdcBalance: INITIAL_SIM_USDC,
      activeUsdcBalance: INITIAL_SIM_USDC,
      faucetStatus: 'idle',
      availableWallets: detectBrowserWallets(),
      isDevnetReady: false,
      lastBalanceSyncMs: 0,
    };
    const initialOnChain: OnChainStatus = {
      schismProgramId: SCHISM_DEPLOYMENT.programId,
      schismDeployed: false,
      epochPda: null,
      isUserOwnedEpoch: false,
      predictProgramId: PREDICT_PM_AMM_PROGRAM_ID,
      mUsdcMint: PREDICT_MUSDC_MINT,
      activePredictMarket: null,
      predictMarketsCount: 0,
      predictMirrorEnabled: true,
      confirmedDevnetTxCount: 0,
      rpcEndpoint: SOLANA_DEVNET_RPC,
      rpcLatencyMs: null,
      pythFeeds: {
        sol: PYTH_DEVNET_FEEDS.sol,
        btc: PYTH_DEVNET_FEEDS.btc,
        eth: PYTH_DEVNET_FEEDS.eth,
      },
    };
    const anchor = { ...INITIAL_SEED_PRICES };
    const initState = createInitialEpochState({
      epochNumber: 1,
      gateKind: 'BTC_STRIKE',
      feedMode: 'LIVE',
      scenarioId: 'BETA_SQUEEZE',
      anchor,
      liveAnchor: { ...anchor, source: 'seed', updatedAtMs: nowMs },
      liveConnected: false,
      wallet: initialWallet,
      onChain: initialOnChain,
      autoSiphonEnabled: false,
      showQuickStart: true,
      nowMs,
    });

    engineRef.current = {
      state: initState,
      ledger: createInitialLedger(initState.alpha, initState.omega, initState.rift),
      simAnchor: { ...anchor },
      simSeed: 42,
      lastLivePythBtcMs: 0,
      pythReanchoredOnce: false,
      rehydratedFromChain: false,
      traderHydrateSeq: 0,
      collapseStartMs: null,
      lastTickMs: nowMs,
      lastNpcActionMs: nowMs,
      npcTickCount: 0,
      lastAutoSiphonMs: 0,
      holdSiphonDir: null,
      holdSiphonStartMs: 0,
      holdSiphonAccumIn: 0,
      holdSiphonTimer: null,
      demoAutoRescueDone: false,
      simClaimed: false,
      userDeadWorldLiqMargin: 0,
      lastPredictMirrorMs: 0,
      predictMarkets: [],
      activePredictDecoded: null,
      discoveredEpoch: null,
      roundEpoch: null,
      roundEpochNumber: 1,
      roundEpochPromise: null,
      roundHasOnChainTrader: false,
      roundSettlement: { epochNumber: 1, status: 'idle' },
      walletSigner: null,
      burnerSigner: null,
      schismTxQueue: Promise.resolve(),
      frame: buildFrameSnapshot(initState, nowMs, null, 0),
    };
  }

  const [uiState, setUiState] = useState<SchismEngineState>(() => engineRef.current!.state);

  const syncFrame = useCallback((nowMs = Date.now()) => {
    const eng = engineRef.current!;
    eng.frame = buildFrameSnapshot(eng.state, nowMs, eng.collapseStartMs, eng.holdSiphonStartMs);
  }, []);

  const commitUi = useCallback(
    (nowMs = Date.now()) => {
      const eng = engineRef.current!;
      syncFrame(nowMs);
      setUiState({ ...eng.state });
    },
    [syncFrame]
  );

  const pushCanvasEvents = useCallback((...events: CanvasEvent[]) => {
    if (events.length === 0) return;
    const q = eventQueueRef.current;
    for (const ev of events) {
      q.push(ev);
    }
    if (q.length > 90) {
      q.splice(0, q.length - 90);
    }
  }, []);

  const pushKillfeed = useCallback((...items: KillfeedEvent[]) => {
    if (items.length === 0) return;
    const eng = engineRef.current!;
    const merged = [...items.reverse(), ...eng.state.killfeed].slice(0, MAX_KILLFEED);
    eng.state = { ...eng.state, killfeed: merged };
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      const t = toastTimersRef.current.get(id);
      if (t) {
        clearTimeout(t);
        toastTimersRef.current.delete(id);
      }
      const eng = engineRef.current!;
      if (!eng.state.activeToasts.some((x) => x.id === id)) return;
      eng.state = {
        ...eng.state,
        activeToasts: eng.state.activeToasts.filter((x) => x.id !== id),
      };
      commitUi();
    },
    [commitUi]
  );

  const scheduleToastDismiss = useCallback(
    (id: string, ms: number) => {
      const prev = toastTimersRef.current.get(id);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        const eng = engineRef.current;
        if (!eng) return;
        eng.state = {
          ...eng.state,
          activeToasts: eng.state.activeToasts.filter((x) => x.id !== id),
        };
        commitUi();
      }, ms);
      toastTimersRef.current.set(id, timer);
    },
    [commitUi]
  );

  const addReceipt = useCallback(
    (receipt: TxReceipt, showToast = true) => {
      const eng = engineRef.current!;
      const stampedReceipt: TxReceipt =
        receipt.epochNumber !== undefined
          ? receipt
          : { ...receipt, epochNumber: eng.state.epochNumber };
      const txReceipts = [stampedReceipt, ...eng.state.txReceipts].slice(0, MAX_RECEIPTS);
      const confirmedDevnetTxCount =
        stampedReceipt.mode === 'devnet' && stampedReceipt.status === 'confirmed'
          ? eng.state.onChain.confirmedDevnetTxCount + 1
          : eng.state.onChain.confirmedDevnetTxCount;
      const activeToasts = showToast
        ? [stampedReceipt, ...eng.state.activeToasts.filter((t) => t.id !== stampedReceipt.id)].slice(0, MAX_TOASTS)
        : eng.state.activeToasts;

      eng.state = {
        ...eng.state,
        txReceipts,
        activeToasts,
        onChain: {
          ...eng.state.onChain,
          confirmedDevnetTxCount,
        },
      };
      if (stampedReceipt.mode === 'devnet' && stampedReceipt.status === 'confirmed') {
        savePersistedDevnetReceipts(eng.state.wallet.publicKey, txReceipts);
      }
      if (showToast) {
        scheduleToastDismiss(receipt.id, receipt.mode === 'devnet' ? 7500 : 3800);
      }
      commitUi();
    },
    [commitUi, scheduleToastDismiss]
  );

  const updateReceipt = useCallback(
    (id: string, patch: Partial<TxReceipt>) => {
      const eng = engineRef.current!;
      const prev = eng.state.txReceipts.find((r) => r.id === id);
      const becameConfirmedDevnet =
        prev &&
        !(prev.mode === 'devnet' && prev.status === 'confirmed') &&
        (patch.mode ?? prev.mode) === 'devnet' &&
        patch.status === 'confirmed';

      const txReceipts = eng.state.txReceipts.map((r) => (r.id === id ? { ...r, ...patch } : r));
      const activeToasts = eng.state.activeToasts.map((r) => (r.id === id ? { ...r, ...patch } : r));

      eng.state = {
        ...eng.state,
        txReceipts,
        activeToasts,
        onChain: {
          ...eng.state.onChain,
          confirmedDevnetTxCount:
            eng.state.onChain.confirmedDevnetTxCount + (becameConfirmedDevnet ? 1 : 0),
        },
      };
      if (becameConfirmedDevnet) {
        savePersistedDevnetReceipts(eng.state.wallet.publicKey, txReceipts);
        scheduleToastDismiss(id, 8500);
      }
      commitUi();
    },
    [commitUi, scheduleToastDismiss]
  );

  const refreshBalances = useCallback(async () => {
    const eng = engineRef.current!;
    const signer = eng.walletSigner;
    if (!signer) return;
    const targetPk = signer.publicKey.toBase58();
    try {
      const conn = getDevnetConnection();
      const { sol, mUsdc, latencyMs } = await fetchDevnetBalances(conn, signer.publicKey);
      const cur = engineRef.current;
      if (!cur || cur.walletSigner?.publicKey.toBase58() !== targetPk) return;
      const isDevnetReady = sol >= DEVNET_MIN_SOL_GAS;
      savePersistedLiveBalance(targetPk, sol, mUsdc);
      const nextWallet: WalletState = {
        ...cur.state.wallet,
        solBalance: sol,
        mUsdcBalance: mUsdc,
        isDevnetReady,
        activeUsdcBalance: computeActiveUsdcBalance({
          isDevnetReady,
          solBalance: sol,
          mUsdcBalance: mUsdc,
          simUsdcBalance: cur.state.wallet.simUsdcBalance,
        }),
        lastBalanceSyncMs: Date.now(),
      };
      cur.state = {
        ...cur.state,
        wallet: nextWallet,
        onChain: {
          ...cur.state.onChain,
          rpcLatencyMs: latencyMs,
        },
      };
      commitUi();
    } catch {
      // leave last known balance cleanly
    }
  }, [commitUi]);

  const rehydrateOnChainTraderState = useCallback(
    async (opts: { force?: boolean; epochOverride?: DiscoveredSchismEpoch | null } = {}) => {
      const eng = engineRef.current;
      if (!eng) return;
      const signer = eng.walletSigner;
      if (!signer || eng.state.feedMode !== 'LIVE') return;

      const targetPk = signer.publicKey.toBase58();
      const seq = ++eng.traderHydrateSeq;
      const conn = getDevnetConnection();

      // Prefer user's active persisted round epoch PDA over shared Judging Epoch #1
      let epoch: DiscoveredSchismEpoch | null = opts.epochOverride ?? null;
      let isUserOwned = Boolean(epoch && epoch.authority.equals(signer.publicKey));
      if (!epoch) {
        if (eng.roundEpoch && eng.roundEpoch.authority.equals(signer.publicKey) && isSchismEpochActive(eng.roundEpoch)) {
          epoch = eng.roundEpoch;
          isUserOwned = true;
        } else {
          const persisted = loadPersistedActiveEpoch(targetPk);
          if (persisted) {
            try {
              const fetched = await fetchEpochState(conn, new PublicKey(persisted.epochPda));
              if (fetched && fetched.authority.equals(signer.publicKey) && isSchismEpochActive(fetched)) {
                epoch = fetched;
                isUserOwned = true;
              } else {
                clearPersistedActiveEpoch(targetPk);
              }
            } catch {
              clearPersistedActiveEpoch(targetPk);
            }
          }
          if (!epoch && isSchismEpochActive(eng.discoveredEpoch)) {
            epoch = eng.discoveredEpoch;
            isUserOwned = Boolean(epoch.authority.equals(signer.publicKey));
          }
        }
      }

      if (!isSchismEpochActive(epoch)) return;

      try {
        const trader = await fetchOnChainTraderState(conn, epoch.epochPda, signer.publicKey);
        const cur = engineRef.current;
        if (
          !cur ||
          cur.traderHydrateSeq !== seq ||
          cur.walletSigner?.publicKey.toBase58() !== targetPk ||
          cur.state.feedMode !== 'LIVE' ||
          cur.state.phase !== 'LIVE'
        ) {
          return;
        }
        const s = cur.state;

        // Always attach the live user-owned epoch PDA cleanly if restored from localStorage
        if (isUserOwned) {
          cur.roundEpoch = epoch;
          cur.roundEpochNumber = s.epochNumber;
          cur.roundEpochPromise = Promise.resolve(epoch);
          cur.roundHasOnChainTrader = trader.exists && !trader.claimed;
        }

        const hasLocalPosition = Boolean(
          s.alpha.userPos || s.omega.userPos || s.alpha.freeMargin > 0 || s.omega.freeMargin > 0
        );
        if (!opts.force && hasLocalPosition) {
          if (isUserOwned) {
            cur.state = {
              ...s,
              onChain: {
                ...s.onChain,
                schismDeployed: true,
                epochPda: epoch.epochPda.toBase58(),
                isUserOwnedEpoch: true,
              },
            };
            commitUi();
          }
          return;
        }
        if (!trader.exists || trader.claimed) {
          if (isUserOwned) {
            const nowMs = Date.now();
            const remSec = Math.max(2, epoch.endTs - Math.floor(nowMs / 1000));
            cur.state = {
              ...s,
              epochEndMs: epoch.endTs * 1000,
              timeRemainingSec: remSec,
              onChain: {
                ...s.onChain,
                schismDeployed: true,
                epochPda: epoch.epochPda.toBase58(),
                isUserOwnedEpoch: true,
              },
            };
            commitUi(nowMs);
          }
          return;
        }

        const nowMs = Date.now();
        const hasLiveOracle = s.oracle.liveAnchor.source !== 'seed';
        const fallbackEntryMark =
          trader.posAlpha?.entryPriceUsd ?? trader.posOmega?.entryPriceUsd ?? s.oracle.sol;
        const markSol = hasLiveOracle ? s.oracle.sol : fallbackEntryMark;

        const nextAlphaFree = +trader.freeAlphaUsdc.toFixed(4);
        const nextOmegaFree = +trader.freeOmegaUsdc.toFixed(4);
        const nextAlphaPos = hydrateOnChainPerpPosition(
          'ALPHA',
          trader.posAlpha,
          markSol,
          s.rift.pOmega,
          nowMs
        );
        const nextOmegaPos = hydrateOnChainPerpPosition(
          'OMEGA',
          trader.posOmega,
          markSol,
          s.rift.pAlpha,
          nowMs
        );
        const hasAnyOnChain = Boolean(
          nextAlphaPos || nextOmegaPos || nextAlphaFree >= 0.01 || nextOmegaFree >= 0.01
        );
        if (!hasAnyOnChain && !opts.force) {
          return;
        }

        const inferredSplit = syncLedgerForUserClaims(
          cur.ledger,
          s.alpha,
          s.omega,
          nextAlphaFree,
          nextAlphaPos,
          nextOmegaFree,
          nextOmegaPos
        );
        const nextGateKind: EventGateKind = epoch.eventKind === 1 ? 'SOL_ETH_RACE' : 'BTC_STRIKE';
        const nextStrike =
          isUserOwned && nextGateKind === 'BTC_STRIKE' && epoch.strikePriceUsd > 10
            ? epoch.strikePriceUsd
            : s.strikePrice;
        const nextAlpha = recomputeWorldDerived(
          {
            ...s.alpha,
            conditionLabel: formatConditionLabel(nextGateKind, 'ALPHA', nextStrike),
            freeMargin: nextAlphaFree,
            userPos: nextAlphaPos,
          },
          s.oracle.solStart,
          markSol,
          s.rift.pOmega
        );
        const nextOmega = recomputeWorldDerived(
          {
            ...s.omega,
            conditionLabel: formatConditionLabel(nextGateKind, 'OMEGA', nextStrike),
            freeMargin: nextOmegaFree,
            userPos: nextOmegaPos,
          },
          s.oracle.solStart,
          markSol,
          s.rift.pAlpha
        );
        const correlation = computeCorrelationMetrics(nextAlpha, nextOmega);
        const solvency = computeSolvencyProof({
          totalSplitUsdc: cur.ledger.totalSplitUsdc,
          userSplitUsdc: inferredSplit,
          npcSplitUsdc: cur.ledger.npcSplitUsdc,
          extAlpha: cur.ledger.extAlpha,
          extOmega: cur.ledger.extOmega,
          alpha: nextAlpha,
          omega: nextOmega,
          rift: s.rift,
        });

        const matchedPreset = inferPresetFromPositions(nextAlphaPos, nextOmegaPos);
        const remSec = isUserOwned
          ? Math.max(2, epoch.endTs - Math.floor(nowMs / 1000))
          : s.timeRemainingSec;
        cur.rehydratedFromChain = hasAnyOnChain;
        cur.state = {
          ...s,
          gateKind: isUserOwned ? nextGateKind : s.gateKind,
          strikePrice: nextStrike,
          epochEndMs: isUserOwned ? epoch.endTs * 1000 : s.epochEndMs,
          timeRemainingSec: remSec,
          userEpochSplitUsdc: inferredSplit,
          alpha: nextAlpha,
          omega: nextOmega,
          correlation,
          solvency,
          onChain: {
            ...s.onChain,
            schismDeployed: true,
            epochPda: epoch.epochPda.toBase58(),
            isUserOwnedEpoch: isUserOwned,
          },
          lastPresetUsed: matchedPreset ?? s.lastPresetUsed,
          showQuickStart: hasAnyOnChain ? false : s.showQuickStart,
        };
        commitUi(nowMs);
      } catch {
        // leave current UI state untouched on transient RPC error
      }
    },
    [commitUi]
  );

  const refreshPredictMarkets = useCallback(async () => {
    const eng = engineRef.current!;
    try {
      const conn = getDevnetConnection();
      const markets = await fetchCuratedPredictMarkets(conn);
      eng.predictMarkets = markets;
      const selected = selectPredictMarketForGate(markets, eng.state.gateKind);
      eng.activePredictDecoded = selected;
      const summary = selected ? toPredictMarketSummary(selected) : null;
      eng.state = {
        ...eng.state,
        rift: {
          ...eng.state.rift,
          predictMarketPubkey: summary?.pubkey,
          predictMarketLabel: summary?.label,
          predictSynced: Boolean(summary),
        },
        onChain: {
          ...eng.state.onChain,
          activePredictMarket: summary,
          predictMarketsCount: markets.length,
        },
      };
      commitUi();
    } catch {
      // resilient offline fallback
    }
  }, [commitUi]);

  const requestFaucetDrip = useCallback(async () => {
    const eng = engineRef.current!;
    const pubkey = eng.state.wallet.publicKey;
    if (!pubkey || eng.state.wallet.faucetStatus === 'requesting') return;

    eng.state = {
      ...eng.state,
      wallet: {
        ...eng.state.wallet,
        faucetStatus: 'requesting',
        faucetMessage: 'Requesting 1,000 mUSDC + Devnet SOL…',
      },
    };
    commitUi();

    const res = await requestPredictFaucetDrip(pubkey);
    const curWallet = eng.state.wallet;
    const optimisticSol =
      res.status === 'funded' && (res.solDripped ?? 0) > 0
        ? +(curWallet.solBalance + (res.solDripped ?? 0)).toFixed(6)
        : curWallet.solBalance;
    const optimisticMUsdc =
      res.status === 'funded'
        ? +(curWallet.mUsdcBalance + 1_000).toFixed(2)
        : curWallet.mUsdcBalance;
    const optimisticReady = curWallet.isDevnetReady || optimisticSol >= DEVNET_MIN_SOL_GAS;
    eng.state = {
      ...eng.state,
      wallet: {
        ...curWallet,
        solBalance: optimisticSol,
        mUsdcBalance: optimisticMUsdc,
        isDevnetReady: optimisticReady,
        activeUsdcBalance: computeActiveUsdcBalance({
          isDevnetReady: optimisticReady,
          solBalance: optimisticSol,
          mUsdcBalance: optimisticMUsdc,
          simUsdcBalance: curWallet.simUsdcBalance,
        }),
        faucetStatus: res.status,
        faucetMessage: res.message,
      },
    };
    if (res.status === 'funded' && res.signature) {
      const sol = res.solDripped ?? 0;
      addReceipt({
        id: makeId('tx'),
        label: 'FAUCET DRIP',
        detail:
          sol > 0
            ? `1,000 mUSDC + ${sol} SOL`
            : '1,000 mUSDC (0 SOL - faucet reserve low)',
        signature: res.signature,
        mode: 'devnet',
        status: 'confirmed',
        solscanUrl: solscanTxUrl(res.signature),
        timestamp: Date.now(),
        actionKind: 'faucet',
        program: 'faucet',
      });
    }
    commitUi();
    if (res.status === 'funded') {
      setTimeout(() => void refreshBalances(), 1800);
      setTimeout(() => void refreshBalances(), 5000);
    }
  }, [addReceipt, commitUi, refreshBalances]);

  /** Serialize on-chain SCHISM transactions per wallet so init_epoch -> mint_split -> open_alpha -> open_omega -> teleport -> collapse -> claim never race */
  const enqueueSchismTx = useCallback((task: () => Promise<void>) => {
    const eng = engineRef.current!;
    eng.schismTxQueue = eng.schismTxQueue
      .catch(() => undefined)
      .then(task)
      .catch(() => undefined);
  }, []);

  /** Live-patch the currently displayed CollapseSummary when async Devnet settlement finishes */
  const patchCollapseSummaryForEpoch = useCallback(
    (epochNumber: number, patch: Partial<CollapseSummary>) => {
      const eng = engineRef.current;
      if (!eng) return;
      const curSummary = eng.state.collapseSummary;
      if (!curSummary || curSummary.epochNumber !== epochNumber) return;
      eng.state = {
        ...eng.state,
        collapseSummary: {
          ...curSummary,
          ...patch,
        },
      };
      commitUi();
    },
    [commitUi]
  );

  /**
   * Ensure the active round has a live Devnet Epoch PDA (`init_epoch` queued FIRST on `schismTxQueue`).
   *  - If wallet has >= 0.012 Devnet SOL and enough SPL mUSDC (`seed + split`), spawns a permissionless
   *    user-owned `EpochState` PDA (`authority = wallet.publicKey`, `is_sim_mode = true`) so the full
   *    round (`init -> split -> open -> teleport -> collapse -> claim`) settles 100% on Devnet!
   *  - If wallet has 0.002..0.012 SOL (or tight mUSDC), gracefully falls back to shared Judging Epoch #1.
   *  - If wallet has < 0.002 SOL, returns `null` (local SIM).
   */
  const ensureRoundOnChainEpoch = useCallback(
    (opts: {
      splitAmountUsdc?: number;
      allowCreate?: boolean;
      rawMUsdcOverride?: number;
    } = {}): {
      promise: Promise<DiscoveredSchismEpoch | null>;
      onChainSplitUsdc: number;
      spawningUserEpoch: boolean;
      willRunOnChain: boolean;
    } => {
      const eng = engineRef.current!;
      const s = eng.state;
      const signer = eng.walletSigner;
      const targetEpochNumber = s.epochNumber;
      const splitReq = Math.max(0, opts.splitAmountUsdc ?? 0);

      if (!signer || !s.wallet.isDevnetReady) {
        return {
          promise: Promise.resolve(null),
          onChainSplitUsdc: splitReq,
          spawningUserEpoch: false,
          willRunOnChain: false,
        };
      }

      // Already have a live user-owned epoch for THIS round!
      if (
        eng.roundEpoch &&
        eng.roundEpochNumber === targetEpochNumber &&
        eng.roundEpoch.authority.equals(signer.publicKey) &&
        isSchismEpochActive(eng.roundEpoch)
      ) {
        return {
          promise: Promise.resolve(eng.roundEpoch),
          onChainSplitUsdc: splitReq,
          spawningUserEpoch: false,
          willRunOnChain: true,
        };
      }

      // Already spawning a user-owned epoch for THIS round — share the exact same promise!
      if (eng.roundEpochPromise && eng.roundEpochNumber === targetEpochNumber) {
        return {
          promise: eng.roundEpochPromise,
          onChainSplitUsdc: splitReq,
          spawningUserEpoch: false,
          willRunOnChain: true,
        };
      }

      const availableMUsdc = opts.rawMUsdcOverride ?? s.wallet.mUsdcBalance;
      const canSpawn =
        opts.allowCreate !== false &&
        s.wallet.solBalance >= DEVNET_MIN_SOL_FOR_USER_EPOCH;
      const seedPlan = canSpawn
        ? computeUserEpochSeedPlan(availableMUsdc, splitReq, s.feedMode)
        : null;

      if (seedPlan) {
        const pk = signer.publicKey.toBase58();
        const gateKind = s.gateKind;
        const feedMode = s.feedMode;
        const strikePriceUsd = s.strikePrice;
        const startEventPriceAUsd =
          gateKind === 'SOL_ETH_RACE' ? s.oracle.solStart : s.oracle.btcStart;
        const startEventPriceBUsd = s.oracle.ethStart;
        const durationSecs =
          feedMode === 'TURBO_SIM'
            ? Math.max(45, Math.ceil(s.totalDurationSec))
            : LIVE_EPOCH_DURATION_SEC;

        const txId = makeId('tx');
        addReceipt(
          {
            id: txId,
            label: 'EPOCH INIT',
            detail: `Creating round PDA ($${seedPlan.totalSeedUsdc} seed · ${durationSecs}s)`,
            mode: 'devnet',
            status: 'pending',
            timestamp: Date.now(),
            epochNumber: targetEpochNumber,
            actionKind: 'init_epoch',
            program: 'schism',
          },
          true
        );

        let resolveEpoch!: (ep: DiscoveredSchismEpoch | null) => void;
        const epochPromise = new Promise<DiscoveredSchismEpoch | null>((res) => {
          resolveEpoch = res;
        });
        eng.roundEpochNumber = targetEpochNumber;
        eng.roundEpochPromise = epochPromise;

        enqueueSchismTx(async () => {
          const res = await sendInitEpochTx({
            connection: getDevnetConnection(),
            wallet: signer,
            gateKind,
            strikePriceUsd,
            startEventPriceAUsd,
            startEventPriceBUsd,
            durationSecs,
            initialHouseVaultUsdc: seedPlan.houseUsdc,
            initialPoolReserveUsdc: seedPlan.poolUsdc,
          });
          if (res.submitted && res.signature && res.epoch) {
            const cur = engineRef.current;
            if (
              cur &&
              cur.state.epochNumber === targetEpochNumber &&
              cur.walletSigner?.publicKey.toBase58() === pk
            ) {
              cur.roundEpoch = res.epoch;
              cur.state = {
                ...cur.state,
                onChain: {
                  ...cur.state.onChain,
                  schismDeployed: true,
                  epochPda: res.epoch.epochPda.toBase58(),
                  isUserOwnedEpoch: true,
                },
              };
              savePersistedActiveEpoch(pk, {
                epochPda: res.epoch.epochPda.toBase58(),
                gateKind,
                feedMode,
                savedAtMs: Date.now(),
              });
            }
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
              detail: `PDA ${shortenAddress(res.epoch.epochPda.toBase58())} · $${seedPlan.totalSeedUsdc} seed`,
            });
            void refreshBalances();
            resolveEpoch(res.epoch);
          } else {
            updateReceipt(txId, {
              status: 'failed',
              detail: `Init fallback (${res.error ? res.error.slice(0, 44) : 'shared epoch'})`,
            });
            const cur = engineRef.current;
            if (cur && cur.roundEpochPromise === epochPromise) {
              cur.roundEpochPromise = null;
            }
            const fallback =
              cur && isSchismEpochActive(cur.discoveredEpoch) ? cur.discoveredEpoch : null;
            resolveEpoch(fallback);
          }
        });

        return {
          promise: epochPromise,
          onChainSplitUsdc: seedPlan.onChainSplitUsdc,
          spawningUserEpoch: true,
          willRunOnChain: true,
        };
      }

      // Fallback: shared Judging Epoch #1 (0 seed cost, 0.002..0.012 SOL)
      if (isSchismEpochActive(eng.discoveredEpoch) && availableMUsdc >= 1) {
        return {
          promise: Promise.resolve(eng.discoveredEpoch),
          onChainSplitUsdc: Math.min(splitReq, availableMUsdc),
          spawningUserEpoch: false,
          willRunOnChain: true,
        };
      }

      return {
        promise: Promise.resolve(null),
        onChainSplitUsdc: 0,
        spawningUserEpoch: false,
        willRunOnChain: false,
      };
    },
    [addReceipt, enqueueSchismTx, refreshBalances, updateReceipt]
  );

  /** Queue real Devnet `collapse_epoch` -> `claim_payout` on the current round's user-owned Epoch PDA */
  const settleRoundOnChain = useCallback(
    (params: {
      epochNumber: number;
      winner: WorldId;
      gateKind: EventGateKind;
      isTurboSim: boolean;
      finalBtc: number;
      finalSol: number;
      finalEth: number;
      solStart: number;
      ethStart: number;
      epochPromise: Promise<DiscoveredSchismEpoch | null>;
      signer: WalletSigner;
    }) => {
      const eng = engineRef.current!;
      const pk = params.signer.publicKey.toBase58();
      eng.roundSettlement = {
        epochNumber: params.epochNumber,
        status: 'settling',
        epochPda:
          eng.roundEpochNumber === params.epochNumber
            ? eng.roundEpoch?.epochPda.toBase58()
            : undefined,
      };

      enqueueSchismTx(async () => {
        const conn = getDevnetConnection();
        const epoch = await params.epochPromise;
        if (!epoch || !epoch.authority.equals(params.signer.publicKey)) {
          const cur = engineRef.current;
          if (cur && cur.roundSettlement.epochNumber === params.epochNumber) {
            cur.roundSettlement = { epochNumber: params.epochNumber, status: 'idle' };
          }
          patchCollapseSummaryForEpoch(params.epochNumber, { settlingOnChain: false });
          return;
        }

        if (epoch.resolved) {
          clearPersistedActiveEpoch(pk);
          const cur = engineRef.current;
          if (cur && cur.roundSettlement.epochNumber === params.epochNumber) {
            cur.roundSettlement = {
              ...cur.roundSettlement,
              status: 'settled',
              epochPda: epoch.epochPda.toBase58(),
            };
          }
          patchCollapseSummaryForEpoch(params.epochNumber, {
            settlingOnChain: false,
            epochPda: epoch.epochPda.toBase58(),
          });
          return;
        }

        const collapseTxId = makeId('tx');
        addReceipt(
          {
            id: collapseTxId,
            label: 'EPOCH COLLAPSE',
            detail: params.isTurboSim
              ? `Collapsing PDA (${params.winner} wins · Turbo Sim)`
              : `Collapsing PDA via live Pyth PriceUpdateV2`,
            mode: 'devnet',
            status: 'pending',
            timestamp: Date.now(),
            epochNumber: params.epochNumber,
            actionKind: 'collapse',
            world: params.winner,
            program: 'schism',
          },
          true
        );

        let simEventPrice1e6: bigint | null = null;
        let simPerpPrice1e6: bigint | null = null;
        if (params.isTurboSim) {
          simPerpPrice1e6 = BigInt(Math.max(1_000, Math.round(params.finalSol * 1e6)));
          if (params.gateKind === 'SOL_ETH_RACE') {
            const ratio =
              (params.finalSol / Math.max(0.01, params.solStart)) /
              (params.finalEth / Math.max(0.01, params.ethStart));
            let ev1e6 = BigInt(Math.max(1_000, Math.round(ratio * 1_000_000)));
            if (params.winner === 'ALPHA' && ev1e6 <= 1_000_000n) ev1e6 = 1_000_001n;
            if (params.winner === 'OMEGA' && ev1e6 > 1_000_000n) ev1e6 = 1_000_000n;
            simEventPrice1e6 = ev1e6;
          } else {
            const strike1e6 = BigInt(Math.max(1_000, Math.round(epoch.strikePriceUsd * 1e6)));
            let ev1e6 = BigInt(Math.max(1_000, Math.round(params.finalBtc * 1e6)));
            if (params.winner === 'ALPHA' && ev1e6 <= strike1e6) ev1e6 = strike1e6 + 1n;
            if (params.winner === 'OMEGA' && ev1e6 > strike1e6) ev1e6 = strike1e6;
            simEventPrice1e6 = ev1e6;
          }
        }

        const collapseRes = await sendCollapseEpochTx({
          connection: conn,
          wallet: params.signer,
          epoch,
          simEventPrice1e6,
          simPerpPrice1e6,
        });

        if (!collapseRes.submitted || !collapseRes.signature) {
          const errMsg = collapseRes.error ?? 'collapse_epoch failed';
          updateReceipt(collapseTxId, {
            status: 'failed',
            detail: `Collapse failed: ${errMsg.slice(0, 52)}`,
          });
          const cur = engineRef.current;
          if (cur && cur.roundSettlement.epochNumber === params.epochNumber) {
            cur.roundSettlement = {
              epochNumber: params.epochNumber,
              status: 'failed',
              epochPda: epoch.epochPda.toBase58(),
              error: errMsg,
            };
          }
          patchCollapseSummaryForEpoch(params.epochNumber, {
            settlingOnChain: false,
            settlementError: errMsg,
          });
          void refreshBalances();
          return;
        }

        epoch.resolved = true;
        clearPersistedActiveEpoch(pk);
        const collapseSig = collapseRes.signature;
        const collapseUrl = solscanTxUrl(collapseSig);

        updateReceipt(collapseTxId, {
          status: 'confirmed',
          signature: collapseSig,
          solscanUrl: collapseUrl,
          detail: params.isTurboSim
            ? `Resolved ${params.winner} · SOL $${params.finalSol.toFixed(2)}`
            : `Resolved on-chain via live Pyth PriceUpdateV2`,
        });

        const curAfterCollapse = engineRef.current;
        if (curAfterCollapse && curAfterCollapse.roundSettlement.epochNumber === params.epochNumber) {
          curAfterCollapse.roundSettlement = {
            ...curAfterCollapse.roundSettlement,
            epochPda: epoch.epochPda.toBase58(),
            collapseSig,
          };
        }
        patchCollapseSummaryForEpoch(params.epochNumber, {
          mode: 'devnet',
          epochPda: epoch.epochPda.toBase58(),
          settlementTxSig: collapseSig,
          solscanUrl: collapseUrl,
        });

        // Immediately execute `claim_payout` if the user has an unclaimed TraderAccount on this epoch!
        const traderState = await fetchOnChainTraderState(conn, epoch.epochPda, params.signer.publicKey);
        if (traderState.exists && !traderState.claimed) {
          const claimTxId = makeId('tx');
          addReceipt(
            {
              id: claimTxId,
              label: 'CLAIM PAYOUT',
              detail: `Redeeming winning ${params.winner} SPL mUSDC 1:1…`,
              mode: 'devnet',
              status: 'pending',
              timestamp: Date.now(),
              epochNumber: params.epochNumber,
              actionKind: 'claim',
              world: params.winner,
              program: 'schism',
            },
            true
          );

          const preBal = await fetchDevnetBalances(conn, params.signer.publicKey).catch(() => null);
          const claimRes = await sendClaimPayoutTx({
            connection: conn,
            wallet: params.signer,
            epoch,
          });

          if (claimRes.submitted && claimRes.signature) {
            const claimSig = claimRes.signature;
            const claimUrl = solscanTxUrl(claimSig);
            const postBal = await fetchDevnetBalances(conn, params.signer.publicKey).catch(() => null);
            const onChainDelta =
              preBal && postBal
                ? Math.max(0, +(postBal.mUsdc - preBal.mUsdc).toFixed(2))
                : undefined;

            updateReceipt(claimTxId, {
              status: 'confirmed',
              signature: claimSig,
              solscanUrl: claimUrl,
              detail:
                onChainDelta != null
                  ? `Claimed +$${onChainDelta.toFixed(2)} SPL mUSDC (${params.winner})`
                  : `Claimed winning SPL mUSDC 1:1 (${params.winner})`,
            });

            const curFinal = engineRef.current;
            if (curFinal && curFinal.walletSigner?.publicKey.toBase58() === pk && postBal) {
              const nextSol = postBal.sol > 0 ? postBal.sol : curFinal.state.wallet.solBalance;
              const isDevnetReady = nextSol >= DEVNET_MIN_SOL_GAS || curFinal.state.wallet.isDevnetReady;
              savePersistedLiveBalance(pk, nextSol, postBal.mUsdc);
              curFinal.state = {
                ...curFinal.state,
                wallet: {
                  ...curFinal.state.wallet,
                  solBalance: nextSol,
                  mUsdcBalance: postBal.mUsdc,
                  isDevnetReady,
                  activeUsdcBalance: computeActiveUsdcBalance({
                    isDevnetReady,
                    solBalance: nextSol,
                    mUsdcBalance: postBal.mUsdc,
                    simUsdcBalance: curFinal.state.wallet.simUsdcBalance,
                  }),
                  lastBalanceSyncMs: Date.now(),
                },
                onChain: {
                  ...curFinal.state.onChain,
                  rpcLatencyMs: postBal.latencyMs,
                },
              };
            }
            if (curFinal && curFinal.roundSettlement.epochNumber === params.epochNumber) {
              curFinal.simClaimed = true;
              curFinal.roundSettlement = {
                epochNumber: params.epochNumber,
                status: 'settled',
                epochPda: epoch.epochPda.toBase58(),
                collapseSig,
                claimSig,
                onChainPayoutUsdc: onChainDelta,
              };
            }
            patchCollapseSummaryForEpoch(params.epochNumber, {
              mode: 'devnet',
              settlingOnChain: false,
              epochPda: epoch.epochPda.toBase58(),
              settlementTxSig: collapseSig,
              solscanUrl: collapseUrl,
              claimTxSig: claimSig,
              claimSolscanUrl: claimUrl,
              onChainPayoutUsdc: onChainDelta,
            });
          } else {
            const claimErr = claimRes.error ?? 'claim_payout failed';
            updateReceipt(claimTxId, {
              status: 'failed',
              detail: `Claim retryable: ${claimErr.slice(0, 48)}`,
            });
            const curFinal = engineRef.current;
            if (curFinal && curFinal.roundSettlement.epochNumber === params.epochNumber) {
              curFinal.roundSettlement = {
                epochNumber: params.epochNumber,
                status: 'settled',
                epochPda: epoch.epochPda.toBase58(),
                collapseSig,
                error: claimErr,
              };
            }
            patchCollapseSummaryForEpoch(params.epochNumber, {
              mode: 'devnet',
              settlingOnChain: false,
              epochPda: epoch.epochPda.toBase58(),
              settlementTxSig: collapseSig,
              solscanUrl: collapseUrl,
              settlementError: claimErr,
            });
          }
        } else {
          const curFinal = engineRef.current;
          if (curFinal && curFinal.roundSettlement.epochNumber === params.epochNumber) {
            curFinal.roundSettlement = {
              epochNumber: params.epochNumber,
              status: 'settled',
              epochPda: epoch.epochPda.toBase58(),
              collapseSig,
            };
          }
          patchCollapseSummaryForEpoch(params.epochNumber, {
            mode: 'devnet',
            settlingOnChain: false,
            epochPda: epoch.epochPda.toBase58(),
            settlementTxSig: collapseSig,
            solscanUrl: collapseUrl,
          });
        }

        void refreshBalances();
        setTimeout(() => void refreshBalances(), 1500);
      });
    },
    [addReceipt, enqueueSchismTx, patchCollapseSummaryForEpoch, refreshBalances, updateReceipt]
  );

  /** Background fire-and-forget PREDICT pm-AMM Devnet mirror swap (never blocks 60fps UI!) */
  const maybeMirrorPredictSwap = useCallback(
    (targetWorld: WorldId, amountHuman: number, label: string) => {
      const eng = engineRef.current!;
      const signer = eng.walletSigner;
      const market = eng.activePredictDecoded;
      const now = Date.now();
      if (
        !eng.state.onChain.predictMirrorEnabled ||
        !signer ||
        !market ||
        eng.state.wallet.solBalance < 0.025 ||
        eng.state.wallet.mUsdcBalance < 200 ||
        now - eng.lastPredictMirrorMs < 4500
      ) {
        return;
      }
      eng.lastPredictMirrorMs = now;
      const txId = makeId('pmamm');
      addReceipt(
        {
          id: txId,
          label,
          detail: `Mirroring on PREDICT pm-AMM (${market.name.slice(0, 26)})…`,
          mode: 'devnet',
          status: 'pending',
          timestamp: now,
          actionKind: 'predict_swap',
          world: targetWorld,
          program: 'predict_pm_amm',
        },
        true
      );

      const conn = getDevnetConnection();
      void executePredictDevnetMirrorSwap({
        connection: conn,
        wallet: signer,
        market,
        targetSide: targetWorld === 'ALPHA' ? 'YES' : 'NO',
        amountUsdcHuman: Math.max(0.5, Math.min(2.5, amountHuman * 0.1)),
      })
        .then((res) => {
          const feeTag = res.direction === 'yesToNo' || res.direction === 'noToYes' ? '0% fee' : 'mUSDC leg';
          updateReceipt(txId, {
            status: 'confirmed',
            signature: res.signature,
            solscanUrl: solscanTxUrl(res.signature),
            detail: `${res.direction} ${res.amountHuman.toFixed(2)} → ${res.outHuman.toFixed(2)} (${feeTag})`,
          });
          pushKillfeed({
            id: makeId('kf'),
            timestamp: Date.now(),
            kind: 'PREDICT_SYNC',
            world: targetWorld,
            handle: 'YOU',
            summary: `GV1FM ${res.direction} confirmed`,
            amountUsd: res.amountHuman,
            txSig: res.signature,
          });
          void refreshBalances();
          void refreshPredictMarkets();
        })
        .catch((err) => {
          const reason = err instanceof Error ? err.message : 'RPC error';
          updateReceipt(txId, {
            status: 'failed',
            detail: `Devnet mirror skipped: ${reason.slice(0, 60)}`,
          });
        });
    },
    [addReceipt, pushKillfeed, refreshBalances, refreshPredictMarkets, updateReceipt]
  );

  /** Update derived metrics & exact double-entry solvency cleanly on current engine state */
  const finalizeWorldAndMetrics = useCallback(() => {
    const eng = engineRef.current!;
    const s = eng.state;
    const alpha = recomputeWorldDerived(s.alpha, s.oracle.solStart, s.oracle.sol, s.rift.pOmega);
    const omega = recomputeWorldDerived(s.omega, s.oracle.solStart, s.oracle.sol, s.rift.pAlpha);
    const correlation = computeCorrelationMetrics(alpha, omega);
    const solvency = computeSolvencyProof({
      totalSplitUsdc: eng.ledger.totalSplitUsdc,
      userSplitUsdc: s.userEpochSplitUsdc,
      npcSplitUsdc: eng.ledger.npcSplitUsdc,
      extAlpha: eng.ledger.extAlpha,
      extOmega: eng.ledger.extOmega,
      alpha,
      omega,
      rift: s.rift,
    });
    eng.state = {
      ...s,
      alpha,
      omega,
      correlation,
      solvency,
    };
  }, []);

  /** Begin wavefunction collapse transition when epoch hits T = 0 */
  const triggerCollapse = useCallback(
    (nowMs = Date.now()) => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'LIVE') return;

      // Stop any active hold-to-siphon beam
      if (eng.holdSiphonTimer) {
        clearInterval(eng.holdSiphonTimer);
        eng.holdSiphonTimer = null;
      }
      eng.holdSiphonDir = null;
      eng.holdSiphonStartMs = 0;

      const solPct = s.oracle.solStart > 0 ? ((s.oracle.sol - s.oracle.solStart) / s.oracle.solStart) * 100 : 0;
      const ethPct = s.oracle.ethStart > 0 ? ((s.oracle.eth - s.oracle.ethStart) / s.oracle.ethStart) * 100 : 0;
      const winner: WorldId =
        s.gateKind === 'SOL_ETH_RACE'
          ? solPct > ethPct
            ? 'ALPHA'
            : 'OMEGA'
          : s.oracle.btc > s.strikePrice
            ? 'ALPHA'
            : 'OMEGA';
      const loser: WorldId = winner === 'ALPHA' ? 'OMEGA' : 'ALPHA';

      eng.collapseStartMs = nowMs;
      eng.state = {
        ...s,
        phase: 'COLLAPSING',
        winnerWorld: winner,
        timeRemainingSec: 0,
        activeSiphon: null,
        rift: {
          ...s.rift,
          tauSec: 0,
          tauMin: 0,
          pAlpha: winner === 'ALPHA' ? 0.99 : 0.01,
          pOmega: winner === 'OMEGA' ? 0.99 : 0.01,
        },
      };

      // Kick off real Devnet `collapse_epoch -> claim_payout` immediately when this round has a user-owned Epoch PDA!
      const signer = eng.walletSigner;
      const roundEpochPromise =
        eng.roundEpochNumber === s.epochNumber
          ? eng.roundEpoch
            ? Promise.resolve(eng.roundEpoch)
            : eng.roundEpochPromise
          : null;
      if (signer && roundEpochPromise && s.wallet.isDevnetReady) {
        settleRoundOnChain({
          epochNumber: s.epochNumber,
          winner,
          gateKind: s.gateKind,
          isTurboSim: s.feedMode === 'TURBO_SIM',
          finalBtc: s.oracle.btc,
          finalSol: s.oracle.sol,
          finalEth: s.oracle.eth,
          solStart: s.oracle.solStart,
          ethStart: s.oracle.ethStart,
          epochPromise: roundEpochPromise,
          signer,
        });
      }

      pushCanvasEvents({
        type: 'COLLAPSE_BEGIN',
        id: makeId('collapse'),
        timestamp: nowMs,
        winner,
        loser,
      });
      pushKillfeed({
        id: makeId('kf'),
        timestamp: nowMs,
        kind: 'COLLAPSE',
        world: winner,
        handle: 'ORACLE',
        summary: `WAVEFUNCTION COLLAPSED → ${winner} SURVIVES`,
      });
      commitUi(nowMs);
    },
    [commitUi, pushCanvasEvents, pushKillfeed, settleRoundOnChain]
  );

  /** Finalize settled summary once the 2.2s collapse animation finishes */
  const finishCollapseSettlement = useCallback(
    (nowMs = Date.now()) => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'COLLAPSING' || !s.winnerWorld) return;

      const winner = s.winnerWorld;
      const loser: WorldId = winner === 'ALPHA' ? 'OMEGA' : 'ALPHA';
      const winWorld = winner === 'ALPHA' ? s.alpha : s.omega;
      const loseWorld = loser === 'ALPHA' ? s.alpha : s.omega;

      let posPayout = 0;
      if (winWorld.userPos && !winWorld.userPos.liquidated) {
        posPayout = computeAdlCappedPayout(winWorld.userPos, winWorld.houseVault).payout;
      }
      const totalPayoutUsdc = +(winWorld.freeMargin + posPayout).toFixed(2);
      const totalSplitUsdc = +s.userEpochSplitUsdc.toFixed(2);
      const netPnlUsd = +(totalPayoutUsdc - totalSplitUsdc).toFixed(2);
      const netPnlPct = totalSplitUsdc > 0 ? +((netPnlUsd / totalSplitUsdc) * 100).toFixed(1) : 0;

      const liquidatedInDeadWorld = Boolean(
        loseWorld.userPos?.liquidated || eng.userDeadWorldLiqMargin > 0
      );
      const liquidatedInWinningWorld = Boolean(winWorld.userPos?.liquidated);
      const deadWorldMarginLost = +(
        loseWorld.userPos?.liquidated
          ? loseWorld.userPos.margin
          : eng.userDeadWorldLiqMargin
      ).toFixed(2);

      const solChangePct =
        s.oracle.solStart > 0 ? ((s.oracle.sol - s.oracle.solStart) / s.oracle.solStart) * 100 : 0;
      const ethChangePct =
        s.oracle.ethStart > 0 ? ((s.oracle.eth - s.oracle.ethStart) / s.oracle.ethStart) * 100 : 0;

      // Read live settlement status STRICTLY for THIS exact round (NEVER attach old/prior-session tx hashes!)
      const rs =
        eng.roundSettlement.epochNumber === s.epochNumber ? eng.roundSettlement : null;
      const collapseTx = s.txReceipts.find(
        (r) =>
          !r.fromPriorSession &&
          r.mode === 'devnet' &&
          r.status === 'confirmed' &&
          Boolean(r.signature) &&
          Boolean(r.solscanUrl) &&
          r.epochNumber === s.epochNumber &&
          r.actionKind === 'collapse'
      );
      const claimTx = s.txReceipts.find(
        (r) =>
          !r.fromPriorSession &&
          r.mode === 'devnet' &&
          r.status === 'confirmed' &&
          Boolean(r.signature) &&
          Boolean(r.solscanUrl) &&
          r.epochNumber === s.epochNumber &&
          r.actionKind === 'claim'
      );

      const collapseSig = rs?.collapseSig ?? collapseTx?.signature;
      const claimSig = rs?.claimSig ?? claimTx?.signature;
      const settlingOnChain = rs?.status === 'settling';

      const summary: CollapseSummary = {
        epochNumber: s.epochNumber,
        winner,
        loser,
        gateKind: s.gateKind,
        strikePrice: s.strikePrice,
        finalBtcPrice: s.oracle.btc,
        finalSolPrice: s.oracle.sol,
        finalEthPrice: s.oracle.eth,
        solChangePct,
        ethChangePct,
        totalSplitUsdc,
        totalPayoutUsdc,
        netPnlUsd,
        netPnlPct,
        liquidatedInDeadWorld,
        liquidatedInWinningWorld,
        deadWorldMarginLost,
        riftMarginRescuedUsd: +s.userRiftRescuedUsd.toFixed(2),
        riftSwapCount: s.userRiftSwapCount,
        lvrSavedUsd: +s.rift.lvrSavedUsd.toFixed(2),
        finalFundingSpreadApr: +s.correlation.fundingSpreadApr.toFixed(1),
        finalImpliedCorr: +s.correlation.impliedCorr.toFixed(2),
        mode: collapseSig ? 'devnet' : 'sim',
        settlingOnChain,
        settlementError: rs?.error,
        epochPda: rs?.epochPda,
        settlementTxSig: collapseSig,
        solscanUrl: collapseSig ? solscanTxUrl(collapseSig) : undefined,
        claimTxSig: claimSig,
        claimSolscanUrl: claimSig ? solscanTxUrl(claimSig) : undefined,
        onChainPayoutUsdc: rs?.onChainPayoutUsdc,
        timestamp: nowMs,
      };

      eng.state = {
        ...s,
        phase: 'SETTLED',
        collapseSummary: summary,
        demoGuide: computeDemoGuide(false, 0, s.totalDurationSec, false, 0),
      };
      pushCanvasEvents({
        type: 'COLLAPSE_DONE',
        id: makeId('cdone'),
        timestamp: nowMs,
        winner,
        loser,
        userNetPnl: netPnlUsd,
      });
      commitUi(nowMs);
    },
    [commitUi, pushCanvasEvents]
  );

  /** Reset / start a new epoch cleanly */
  const initFreshEpoch = useCallback(
    (opts: {
      incrementEpoch?: boolean;
      gateKind?: EventGateKind;
      feedMode?: FeedMode;
      scenarioId?: SimScenarioId;
      demoActive?: boolean;
      creditPayout?: boolean;
    }) => {
      const eng = engineRef.current!;
      const prev = eng.state;
      if (eng.holdSiphonTimer) {
        clearInterval(eng.holdSiphonTimer);
        eng.holdSiphonTimer = null;
      }
      eng.holdSiphonDir = null;
      eng.holdSiphonStartMs = 0;
      eng.holdSiphonAccumIn = 0;
      eng.collapseStartMs = null;
      eng.demoAutoRescueDone = false;
      eng.userDeadWorldLiqMargin = 0;

      const prevUsedLiveBalance = isLiveOnChainBalanceActive(prev.wallet);
      let nextSimBalance = prev.wallet.simUsdcBalance;
      if (!prevUsedLiveBalance) {
        if (opts.creditPayout && prev.collapseSummary && !eng.simClaimed) {
          nextSimBalance = +(nextSimBalance + prev.collapseSummary.totalPayoutUsdc).toFixed(2);
        } else if (!opts.creditPayout && prev.phase === 'LIVE' && prev.userEpochSplitUsdc > 0) {
          // On mid-epoch reset / scenario switch, restore split demo collateral so judge never runs dry!
          nextSimBalance = +(nextSimBalance + prev.userEpochSplitUsdc).toFixed(2);
        }
        if (nextSimBalance < 50) nextSimBalance = INITIAL_SIM_USDC;
        if (nextSimBalance !== prev.wallet.simUsdcBalance) {
          savePersistedSimBalance(prev.wallet.publicKey, nextSimBalance);
        }
      }
      eng.simClaimed = false;
      eng.rehydratedFromChain = false;

      const nextEpochNumber = opts.incrementEpoch ? prev.epochNumber + 1 : prev.epochNumber;
      // Clear current round's user-owned PDA tracking when starting a fresh round
      if (opts.incrementEpoch || opts.demoActive || prev.phase === 'SETTLED') {
        clearPersistedActiveEpoch(prev.wallet.publicKey);
      }
      eng.roundEpoch = null;
      eng.roundEpochNumber = nextEpochNumber;
      eng.roundEpochPromise = null;
      eng.roundHasOnChainTrader = false;
      eng.roundSettlement = { epochNumber: nextEpochNumber, status: 'idle' };

      const feedMode = opts.feedMode ?? prev.feedMode;
      const scenarioId = opts.scenarioId ?? prev.scenarioId;
      const gateKind =
        opts.gateKind ??
        (feedMode === 'TURBO_SIM' ? SIM_SCENARIOS[scenarioId].gateKind : prev.gateKind);

      // Anchor fresh epoch to latest REAL live spot!
      const anchor = {
        btc: prev.oracle.liveAnchor.btc,
        sol: prev.oracle.liveAnchor.sol,
        eth: prev.oracle.liveAnchor.eth,
      };
      eng.simAnchor = { ...anchor };
      eng.simSeed = opts.demoActive ? 42 : 42 + prev.epochNumber * 7;

      const selectedPredict = selectPredictMarketForGate(eng.predictMarkets, gateKind);
      eng.activePredictDecoded = selectedPredict;
      const nextOnChain: OnChainStatus = {
        ...prev.onChain,
        epochPda: eng.discoveredEpoch?.epochPda.toBase58() ?? prev.onChain.epochPda,
        isUserOwnedEpoch: false,
        activePredictMarket: selectedPredict ? toPredictMarketSummary(selectedPredict) : prev.onChain.activePredictMarket,
      };

      const nextWallet: WalletState = {
        ...prev.wallet,
        simUsdcBalance: nextSimBalance,
        activeUsdcBalance: computeActiveUsdcBalance({
          isDevnetReady: prev.wallet.isDevnetReady,
          solBalance: prev.wallet.solBalance,
          mUsdcBalance: prev.wallet.mUsdcBalance,
          simUsdcBalance: nextSimBalance,
        }),
      };

      const nowMs = Date.now();
      const nextState = createInitialEpochState({
        epochNumber: nextEpochNumber,
        gateKind,
        feedMode,
        scenarioId,
        anchor,
        liveAnchor: prev.oracle.liveAnchor,
        liveConnected: prev.oracle.liveConnected,
        wallet: nextWallet,
        onChain: nextOnChain,
        autoSiphonEnabled: prev.autoSiphonEnabled,
        showQuickStart: opts.demoActive ? false : prev.showQuickStart,
        prevReceipts: prev.txReceipts,
        prevToasts: prev.activeToasts,
        nowMs,
      });

      if (opts.demoActive) {
        nextState.demoGuide = computeDemoGuide(true, 0, nextState.totalDurationSec, false, 0);
      }

      eng.state = nextState;
      eng.ledger = createInitialLedger(nextState.alpha, nextState.omega, nextState.rift);
      eng.lastTickMs = nowMs;
      eng.lastNpcActionMs = nowMs;
      commitUi(nowMs);
    },
    [commitUi]
  );

  // ============================================================================
  // Core Protocol Actions
  // ============================================================================

  const splitReality = useCallback(
    async (amountUsdcRaw: number) => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'LIVE') return;
      const useLiveBal = isLiveOnChainBalanceActive(s.wallet);
      const prevMUsdc = s.wallet.mUsdcBalance;
      const spendable = computeActiveUsdcBalance(s.wallet);
      const amount = Math.min(Math.max(0, +amountUsdcRaw.toFixed(2)), spendable);
      if (amount < 1) return;

      const nextSimBal = useLiveBal
        ? s.wallet.simUsdcBalance
        : Math.max(0, +(s.wallet.simUsdcBalance - amount).toFixed(2));
      const nextMUsdcBal = useLiveBal
        ? Math.max(0, +(prevMUsdc - amount).toFixed(2))
        : prevMUsdc;
      if (!useLiveBal) {
        savePersistedSimBalance(s.wallet.publicKey, nextSimBal);
      }
      eng.rehydratedFromChain = false;
      eng.ledger.totalSplitUsdc += amount;
      eng.state = {
        ...s,
        userEpochSplitUsdc: +(s.userEpochSplitUsdc + amount).toFixed(2),
        showQuickStart: false,
        wallet: {
          ...s.wallet,
          mUsdcBalance: nextMUsdcBal,
          simUsdcBalance: nextSimBal,
          activeUsdcBalance: useLiveBal ? nextMUsdcBal : nextSimBal,
        },
        alpha: { ...s.alpha, freeMargin: +(s.alpha.freeMargin + amount).toFixed(4) },
        omega: { ...s.omega, freeMargin: +(s.omega.freeMargin + amount).toFixed(4) },
      };
      finalizeWorldAndMetrics();

      const nowMs = Date.now();
      pushCanvasEvents({
        type: 'SPLIT_FLASH',
        id: makeId('split'),
        timestamp: nowMs,
        amountUsdc: amount,
      });
      pushKillfeed({
        id: makeId('kf'),
        timestamp: nowMs,
        kind: 'SPLIT',
        handle: 'YOU',
        summary: `split $${amount.toFixed(0)} → ${amount.toFixed(0)} α + ${amount.toFixed(0)} ω`,
        amountUsd: amount,
      });

      // Auto-spawn a user-owned Devnet Epoch PDA (when >= 0.012 SOL & mUSDC >= seed+split)
      // or fall back to Judging Epoch #1, then execute `mint_split` strictly in FIFO order!
      const signer = eng.walletSigner;
      const roundPlan = ensureRoundOnChainEpoch({
        splitAmountUsdc: amount,
        allowCreate: true,
        rawMUsdcOverride: prevMUsdc,
      });
      if (signer && roundPlan.willRunOnChain && roundPlan.onChainSplitUsdc >= 1) {
        const splitForChain = roundPlan.onChainSplitUsdc;
        const txId = makeId('tx');
        addReceipt({
          id: txId,
          label: 'MINT SPLIT',
          detail: `$${splitForChain.toFixed(2)} mUSDC → α + ω`,
          mode: 'devnet',
          status: 'pending',
          timestamp: nowMs,
          actionKind: 'split',
          program: 'schism',
        });
        enqueueSchismTx(async () => {
          const epoch = await roundPlan.promise;
          if (!isSchismEpochActive(epoch)) {
            updateReceipt(txId, {
              mode: 'sim',
              status: 'sim',
              detail: `$${amount.toFixed(2)} split (SIM ledger)`,
            });
            if (useLiveBal) void refreshBalances();
            return;
          }
          const res = await sendMintSplitTx({
            connection: getDevnetConnection(),
            wallet: signer,
            epoch,
            amountUsdc: splitForChain,
          });
          if (res.submitted && res.signature) {
            if (engineRef.current && engineRef.current.roundEpoch?.epochPda.equals(epoch.epochPda)) {
              engineRef.current.roundHasOnChainTrader = true;
            }
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
            });
            void refreshBalances();
            setTimeout(() => void refreshBalances(), 1500);
          } else {
            updateReceipt(txId, {
              mode: 'sim',
              status: 'sim',
              detail: `$${amount.toFixed(2)} split (${res.error ? res.error.slice(0, 38) : 'SIM ledger'})`,
            });
            if (useLiveBal) void refreshBalances();
          }
        });
      } else {
        if (useLiveBal) void refreshBalances();
        addReceipt(
          {
            id: makeId('tx'),
            label: 'SPLIT REALITY',
            detail: `$${amount.toFixed(2)} → ${amount.toFixed(2)} αUSDC + ${amount.toFixed(2)} ωUSDC`,
            mode: 'sim',
            status: 'sim',
            timestamp: nowMs,
            actionKind: 'split',
            program: 'schism',
          },
          true
        );
      }

      commitUi(nowMs);
    },
    [
      addReceipt,
      commitUi,
      enqueueSchismTx,
      ensureRoundOnChainEpoch,
      finalizeWorldAndMetrics,
      pushCanvasEvents,
      pushKillfeed,
      refreshBalances,
      updateReceipt,
    ]
  );

  const mergeReality = useCallback(
    async (amountUsdcRaw?: number) => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'LIVE') return;
      const maxMerge = Math.min(s.alpha.freeMargin, s.omega.freeMargin);
      const amount = +(amountUsdcRaw == null ? maxMerge : Math.min(amountUsdcRaw, maxMerge)).toFixed(2);
      if (amount < 0.5) return;

      const useLiveBal = isLiveOnChainBalanceActive(s.wallet);
      const nextSimBal = useLiveBal
        ? s.wallet.simUsdcBalance
        : +(s.wallet.simUsdcBalance + amount).toFixed(2);
      const nextMUsdcBal = useLiveBal
        ? +(s.wallet.mUsdcBalance + amount).toFixed(2)
        : s.wallet.mUsdcBalance;
      if (!useLiveBal) {
        savePersistedSimBalance(s.wallet.publicKey, nextSimBal);
      }
      eng.rehydratedFromChain = false;
      eng.ledger.totalSplitUsdc = Math.max(0, eng.ledger.totalSplitUsdc - amount);
      eng.state = {
        ...s,
        userEpochSplitUsdc: Math.max(0, +(s.userEpochSplitUsdc - amount).toFixed(2)),
        wallet: {
          ...s.wallet,
          mUsdcBalance: nextMUsdcBal,
          simUsdcBalance: nextSimBal,
          activeUsdcBalance: useLiveBal ? nextMUsdcBal : nextSimBal,
        },
        alpha: { ...s.alpha, freeMargin: Math.max(0, +(s.alpha.freeMargin - amount).toFixed(4)) },
        omega: { ...s.omega, freeMargin: Math.max(0, +(s.omega.freeMargin - amount).toFixed(4)) },
      };
      finalizeWorldAndMetrics();
      const nowMs = Date.now();
      pushKillfeed({
        id: makeId('kf'),
        timestamp: nowMs,
        kind: 'MERGE',
        handle: 'YOU',
        summary: `merged ${amount.toFixed(0)} α + ${amount.toFixed(0)} ω → $${amount.toFixed(0)}`,
        amountUsd: amount,
      });

      const signer = eng.walletSigner;
      const roundPlan = ensureRoundOnChainEpoch({ allowCreate: false });
      if (signer && roundPlan.willRunOnChain) {
        const txId = makeId('tx');
        addReceipt({
          id: txId,
          label: 'MERGE SPLIT',
          detail: `${amount.toFixed(2)} α + ω → $${amount.toFixed(2)} mUSDC`,
          mode: 'devnet',
          status: 'pending',
          timestamp: nowMs,
          actionKind: 'merge',
          program: 'schism',
        });
        enqueueSchismTx(async () => {
          const epoch = await roundPlan.promise;
          if (!isSchismEpochActive(epoch)) {
            updateReceipt(txId, {
              mode: 'sim',
              status: 'sim',
              detail: `${amount.toFixed(2)} α + ω (SIM ledger)`,
            });
            if (useLiveBal) void refreshBalances();
            return;
          }
          const res = await sendMergeSplitTx({
            connection: getDevnetConnection(),
            wallet: signer,
            epoch,
            amountUsdc: amount,
          });
          if (res.submitted && res.signature) {
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
            });
            void refreshBalances();
            setTimeout(() => void refreshBalances(), 1500);
          } else {
            updateReceipt(txId, {
              mode: 'sim',
              status: 'sim',
              detail: `${amount.toFixed(2)} α + ω (${res.error ? res.error.slice(0, 38) : 'SIM ledger'})`,
            });
            if (useLiveBal) void refreshBalances();
          }
        });
      } else {
        if (useLiveBal) void refreshBalances();
        addReceipt({
          id: makeId('tx'),
          label: 'MERGE SPLIT',
          detail: `${amount.toFixed(2)} α + ω → $${amount.toFixed(2)} USDC`,
          mode: 'sim',
          status: 'sim',
          timestamp: nowMs,
          actionKind: 'merge',
          program: 'schism',
        });
      }
      commitUi(nowMs);
    },
    [
      addReceipt,
      commitUi,
      enqueueSchismTx,
      ensureRoundOnChainEpoch,
      finalizeWorldAndMetrics,
      pushKillfeed,
      refreshBalances,
      updateReceipt,
    ]
  );

  const openPositionInternal = useCallback(
    (worldId: WorldId, side: PerpSide, leverage: number, marginUsdc?: number, silentReceipt = false): PerpPosition | null => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'LIVE') return null;

      const targetWorld = worldId === 'ALPHA' ? s.alpha : s.omega;
      const otherProb = worldId === 'ALPHA' ? s.rift.pOmega : s.rift.pAlpha;

      // If an active position already exists in this world, settle it back to freeMargin first
      let workingFree = targetWorld.freeMargin;
      let workingHouse = targetWorld.houseVault;
      if (targetWorld.userPos && !targetWorld.userPos.liquidated) {
        const settled = computeAdlCappedPayout(targetWorld.userPos, workingHouse);
        workingFree += settled.payout;
        workingHouse = Math.max(0, workingHouse + settled.houseVaultDelta);
      }

      const desiredMargin = marginUsdc != null ? marginUsdc : workingFree * PRESET_DEPLOY_RATIO;
      const grossMargin = Math.min(workingFree, Math.max(0, desiredMargin));
      if (grossMargin < 1) return null;

      const lev = Math.max(1, Math.min(50, Math.round(leverage)));
      const notional = grossMargin * lev;
      const feeBps = computeEntryImbalanceFeeBps(side, targetWorld.longOi, targetWorld.shortOi, notional);
      const feeUsd = Math.min(grossMargin * 0.08, (notional * feeBps) / 10_000);
      const netMargin = Math.max(0.5, grossMargin - feeUsd);

      const nowMs = Date.now();
      const pos = createPerpPosition({
        id: makeId(`pos-${worldId.toLowerCase()}`),
        world: worldId,
        side,
        leverage: lev,
        margin: netMargin,
        entryPrice: s.oracle.sol,
        otherWorldProb: otherProb,
        nowMs,
      });

      const updatedWorld: WorldState = {
        ...targetWorld,
        freeMargin: Math.max(0, +(workingFree - grossMargin).toFixed(4)),
        houseVault: workingHouse + feeUsd,
        userPos: pos,
      };

      eng.rehydratedFromChain = false;
      eng.state = {
        ...s,
        showQuickStart: false,
        alpha: worldId === 'ALPHA' ? updatedWorld : s.alpha,
        omega: worldId === 'OMEGA' ? updatedWorld : s.omega,
      };
      finalizeWorldAndMetrics();

      pushCanvasEvents({
        type: 'CAPSULE_LAUNCH',
        id: makeId('launch'),
        timestamp: nowMs,
        world: worldId,
        side,
        leverage: lev,
        margin: netMargin,
        entryPrice: pos.entryPrice,
        liqPrice: pos.liqPrice,
        isUser: true,
        handle: 'YOU',
      });
      pushKillfeed({
        id: makeId('kf'),
        timestamp: nowMs,
        kind: 'OPEN',
        world: worldId,
        handle: 'YOU',
        summary: `launched ${lev}× ${side} ($${netMargin.toFixed(0)} · liq $${pos.liqPrice.toFixed(2)})`,
        amountUsd: netMargin,
        leverage: lev,
      });

      // Queued real SCHISM tx against THIS round's live Epoch PDA (runs strictly after init_epoch & mint_split!)
      const signer = eng.walletSigner;
      const roundPlan = ensureRoundOnChainEpoch({
        splitAmountUsdc: grossMargin,
        allowCreate: true,
      });
      if (signer && roundPlan.willRunOnChain) {
        const txId = makeId('tx');
        addReceipt(
          {
            id: txId,
            label: `OPEN ${worldId}`,
            detail: `${lev}× ${side} SOL · $${netMargin.toFixed(1)}`,
            mode: 'devnet',
            status: 'pending',
            timestamp: nowMs,
            actionKind: 'open_perp',
            world: worldId,
            program: 'schism',
          },
          !silentReceipt
        );
        const simPriceOpt = s.feedMode === 'TURBO_SIM' ? s.oracle.sol : undefined;
        enqueueSchismTx(async () => {
          const epoch = await roundPlan.promise;
          if (!isSchismEpochActive(epoch)) {
            updateReceipt(txId, { mode: 'sim', status: 'sim' });
            return;
          }
          const res = await sendOpenCondPerpTx({
            connection: getDevnetConnection(),
            wallet: signer,
            epoch,
            world: worldId,
            side,
            marginUsdc: netMargin,
            leverage: lev,
            simPriceUsd: simPriceOpt,
          });
          if (res.submitted && res.signature) {
            if (engineRef.current && engineRef.current.roundEpoch?.epochPda.equals(epoch.epochPda)) {
              engineRef.current.roundHasOnChainTrader = true;
            }
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
            });
            void refreshBalances();
          } else {
            updateReceipt(txId, {
              mode: 'sim',
              status: 'sim',
            });
          }
        });
      } else if (!silentReceipt) {
        addReceipt({
          id: makeId('tx'),
          label: `OPEN ${worldId}`,
          detail: `${lev}× ${side} SOL · $${netMargin.toFixed(1)} (fee ${feeBps}bp)`,
          mode: 'sim',
          status: 'sim',
          timestamp: nowMs,
          actionKind: 'open_perp',
          world: worldId,
          program: 'schism',
        });
      }

      return pos;
    },
    [
      addReceipt,
      enqueueSchismTx,
      ensureRoundOnChainEpoch,
      finalizeWorldAndMetrics,
      pushCanvasEvents,
      pushKillfeed,
      refreshBalances,
      updateReceipt,
    ]
  );

  const openPosition = useCallback(
    async (world: WorldId, side: PerpSide, leverage: number, marginUsdc?: number) => {
      const eng = engineRef.current!;
      const target = world === 'ALPHA' ? eng.state.alpha : eng.state.omega;
      if (target.freeMargin < 2 && (!target.userPos || target.userPos.liquidated)) {
        const autoAmt = Math.min(100, eng.state.wallet.activeUsdcBalance);
        if (autoAmt >= 10) await splitReality(autoAmt);
      }
      openPositionInternal(world, side, leverage, marginUsdc, false);
      commitUi();
    },
    [commitUi, openPositionInternal, splitReality]
  );

  const closePosition = useCallback(
    async (worldId: WorldId) => {
      const eng = engineRef.current!;
      const s = eng.state;
      const target = worldId === 'ALPHA' ? s.alpha : s.omega;
      if (!target.userPos || target.userPos.liquidated) return;

      const pos = target.userPos;
      const { payout, houseVaultDelta } = computeAdlCappedPayout(pos, target.houseVault);
      const realizedPnl = payout - pos.margin;
      const nowMs = Date.now();

      const updatedWorld: WorldState = {
        ...target,
        freeMargin: +(target.freeMargin + payout).toFixed(4),
        houseVault: Math.max(0, target.houseVault + houseVaultDelta),
        userPos: null,
      };
      eng.state = {
        ...s,
        alpha: worldId === 'ALPHA' ? updatedWorld : s.alpha,
        omega: worldId === 'OMEGA' ? updatedWorld : s.omega,
      };
      finalizeWorldAndMetrics();

      const sign = realizedPnl >= 0 ? '+' : '';
      pushKillfeed({
        id: makeId('kf'),
        timestamp: nowMs,
        kind: 'CLOSE',
        world: worldId,
        handle: 'YOU',
        summary: `closed ${pos.leverage}× ${pos.side} (${sign}$${realizedPnl.toFixed(2)})`,
        amountUsd: payout,
      });

      const signer = eng.walletSigner;
      const roundPlan = ensureRoundOnChainEpoch({ allowCreate: false });
      if (signer && roundPlan.willRunOnChain) {
        const txId = makeId('tx');
        addReceipt({
          id: txId,
          label: `CLOSE ${worldId}`,
          detail: `Settled $${payout.toFixed(2)} (${sign}$${realizedPnl.toFixed(2)})`,
          mode: 'devnet',
          status: 'pending',
          timestamp: nowMs,
          actionKind: 'close_perp',
          world: worldId,
          program: 'schism',
        });
        const simPriceOpt = s.feedMode === 'TURBO_SIM' ? s.oracle.sol : undefined;
        enqueueSchismTx(async () => {
          const epoch = await roundPlan.promise;
          if (!isSchismEpochActive(epoch)) {
            updateReceipt(txId, { mode: 'sim', status: 'sim' });
            return;
          }
          const res = await sendCloseCondPerpTx({
            connection: getDevnetConnection(),
            wallet: signer,
            epoch,
            world: worldId,
            simPriceUsd: simPriceOpt,
          });
          if (res.submitted && res.signature) {
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
            });
          } else {
            updateReceipt(txId, { mode: 'sim', status: 'sim' });
          }
        });
      } else {
        addReceipt({
          id: makeId('tx'),
          label: `CLOSE ${worldId}`,
          detail: `Settled $${payout.toFixed(2)} (${sign}$${realizedPnl.toFixed(2)})`,
          mode: 'sim',
          status: 'sim',
          timestamp: nowMs,
          actionKind: 'close_perp',
          world: worldId,
          program: 'schism',
        });
      }
      commitUi(nowMs);
    },
    [
      addReceipt,
      commitUi,
      enqueueSchismTx,
      ensureRoundOnChainEpoch,
      finalizeWorldAndMetrics,
      pushKillfeed,
      updateReceipt,
    ]
  );

  const applyPreset = useCallback(
    async (preset: PresetStrategy, autoSplitUsdc = 100) => {
      const eng = engineRef.current!;
      if (eng.state.phase !== 'LIVE') {
        initFreshEpoch({ incrementEpoch: true, creditPayout: true });
      }
      const s = eng.state;
      const hasAlphaCap = s.alpha.freeMargin >= 5 || (s.alpha.userPos && !s.alpha.userPos.liquidated);
      const hasOmegaCap = s.omega.freeMargin >= 5 || (s.omega.userPos && !s.omega.userPos.liquidated);
      if (!hasAlphaCap && !hasOmegaCap) {
        const amt = Math.min(autoSplitUsdc, s.wallet.activeUsdcBalance);
        if (amt >= 5) {
          await splitReality(amt);
        }
      }

      const cfg = PRESET_STRATEGIES[preset];
      const liveDevnetActive = Boolean(
        eng.walletSigner &&
          eng.state.wallet.isDevnetReady &&
          (eng.roundEpoch || eng.roundEpochPromise || isSchismEpochActive(eng.discoveredEpoch))
      );
      openPositionInternal('ALPHA', cfg.alpha.side, cfg.alpha.leverage, undefined, !liveDevnetActive);
      openPositionInternal('OMEGA', cfg.omega.side, cfg.omega.leverage, undefined, true);
      eng.state = {
        ...eng.state,
        lastPresetUsed: preset,
        showQuickStart: false,
      };
      if (!liveDevnetActive) {
        addReceipt({
          id: makeId('tx'),
          label: cfg.name,
          detail: `α ${cfg.alpha.leverage}× ${cfg.alpha.side} · ω ${cfg.omega.leverage}× ${cfg.omega.side} (30% Rift reserve)`,
          mode: 'sim',
          status: 'sim',
          timestamp: Date.now(),
          program: 'schism',
        });
      }
      // Optional live PREDICT pm-AMM mirror on well-funded burner
      maybeMirrorPredictSwap('ALPHA', 1.5, 'PREDICT PM-AMM');
      commitUi();
    },
    [addReceipt, commitUi, initFreshEpoch, maybeMirrorPredictSwap, openPositionInternal, splitReality]
  );

  const launchCustomDual = useCallback(
    async (params: CustomDualLaunchParams) => {
      const eng = engineRef.current!;
      if (eng.state.phase !== 'LIVE') return;
      const s = eng.state;
      if (s.alpha.freeMargin < 2 && s.omega.freeMargin < 2 && !s.alpha.userPos && !s.omega.userPos) {
        const amt = Math.min(params.autoSplitAmount ?? 100, s.wallet.activeUsdcBalance);
        if (amt >= 5) await splitReality(amt);
      }
      const liveDevnetActive = Boolean(
        eng.walletSigner &&
          eng.state.wallet.isDevnetReady &&
          (eng.roundEpoch || eng.roundEpochPromise || isSchismEpochActive(eng.discoveredEpoch))
      );
      openPositionInternal('ALPHA', params.alphaSide, params.alphaLeverage, params.alphaMargin, !liveDevnetActive);
      openPositionInternal('OMEGA', params.omegaSide, params.omegaLeverage, params.omegaMargin, true);
      if (!liveDevnetActive) {
        addReceipt({
          id: makeId('tx'),
          label: 'CUSTOM DUAL PERPS',
          detail: `α ${params.alphaLeverage}× ${params.alphaSide} · ω ${params.omegaLeverage}× ${params.omegaSide}`,
          mode: 'sim',
          status: 'sim',
          timestamp: Date.now(),
          program: 'schism',
        });
      }
      commitUi();
    },
    [addReceipt, commitUi, openPositionInternal, splitReality]
  );

  const getSiphonQuote = useCallback(
    (direction: SiphonDirection, amountUsdc?: number): SiphonQuote => {
      const s = engineRef.current!.state;
      const fromWorld: WorldId = direction === 'TO_ALPHA' ? 'OMEGA' : 'ALPHA';
      const toWorld: WorldId = direction === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
      const src = fromWorld === 'ALPHA' ? s.alpha : s.omega;
      const dst = toWorld === 'ALPHA' ? s.alpha : s.omega;
      const desired = amountUsdc ?? s.siphonChunkUsdc;
      const clampedIn = Math.min(desired, src.maxSiphonOut);

      if (s.phase !== 'LIVE') {
        const preview = quoteTeleport(s.rift, fromWorld, Math.max(1, desired));
        return { ...preview, canExecute: false, reason: 'Epoch settled' };
      }
      if (src.maxSiphonOut < 0.25) {
        const preview = quoteTeleport(s.rift, fromWorld, Math.max(1, desired));
        return { ...preview, canExecute: false, reason: `No free ${src.tokenSymbol}` };
      }
      const q = quoteTeleport(s.rift, fromWorld, clampedIn);
      return {
        ...q,
        projectedNewLiqPrice: projectTopUpLiqPrice(dst.userPos, q.amountOut),
      };
    },
    []
  );

  const executeSiphonChunk = useCallback(
    (
      direction: SiphonDirection,
      amountRaw: number,
      opts: { isAuto?: boolean; isHoldPulse?: boolean } = {}
    ): SiphonQuote | null => {
      const eng = engineRef.current!;
      const s = eng.state;
      if (s.phase !== 'LIVE') return null;

      const fromWorld: WorldId = direction === 'TO_ALPHA' ? 'OMEGA' : 'ALPHA';
      const toWorld: WorldId = direction === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
      const src = fromWorld === 'ALPHA' ? s.alpha : s.omega;
      const dst = toWorld === 'ALPHA' ? s.alpha : s.omega;

      // Strict anti-double-siphon: ONLY freeMargin + safe extractable min(m,E)-IM!
      const available = src.freeMargin + computePositionExtractable(src.userPos);
      const amountIn = Math.min(amountRaw, available);
      if (amountIn < 0.25) return null;

      const { pool: nextRift, quote } = executeTeleportOnPool(s.rift, fromWorld, amountIn);
      if (!quote.canExecute || quote.amountOut <= 0) return null;

      // Deduct from source world: freeMargin first, then safe margin extraction if needed
      let nextSrcFree = src.freeMargin;
      let nextSrcPos = src.userPos;
      if (nextSrcFree >= amountIn) {
        nextSrcFree = +(nextSrcFree - amountIn).toFixed(4);
      } else {
        const needFromPos = amountIn - nextSrcFree;
        nextSrcFree = 0;
        if (nextSrcPos && !nextSrcPos.liquidated) {
          const newMargin = Math.max(0.5, nextSrcPos.margin - needFromPos);
          const newLiq = computeLiqPrice(
            nextSrcPos.side,
            nextSrcPos.entryPrice,
            newMargin,
            nextSrcPos.sizeSol,
            nextSrcPos.fundingPaid
          );
          const rawEq = newMargin + nextSrcPos.unrealizedPnl - nextSrcPos.fundingPaid;
          nextSrcPos = {
            ...nextSrcPos,
            margin: newMargin,
            leverage: Math.min(50, +(nextSrcPos.notional / newMargin).toFixed(1)),
            liqPrice: newLiq,
            equity: Math.max(0, rawEq),
          };
        }
      }

      // Credit destination world: auto top-up active target position to push liq floor away!
      let nextDstFree = dst.freeMargin;
      let nextDstPos = dst.userPos;
      let newLiqPrice: number | undefined;
      if (nextDstPos && !nextDstPos.liquidated) {
        nextDstPos = topUpPositionMargin(nextDstPos, quote.amountOut);
        newLiqPrice = nextDstPos.liqPrice;
      } else {
        nextDstFree = +(nextDstFree + quote.amountOut).toFixed(4);
      }

      const updatedSrc: WorldState = { ...src, freeMargin: nextSrcFree, userPos: nextSrcPos };
      const updatedDst: WorldState = { ...dst, freeMargin: nextDstFree, userPos: nextDstPos };

      eng.state = {
        ...s,
        rift: nextRift,
        alpha: fromWorld === 'ALPHA' ? updatedSrc : updatedDst,
        omega: fromWorld === 'OMEGA' ? updatedSrc : updatedDst,
        userRiftRescuedUsd: +(s.userRiftRescuedUsd + quote.amountOut).toFixed(4),
        userRiftSwapCount: s.userRiftSwapCount + 1,
      };
      finalizeWorldAndMetrics();

      const nowMs = Date.now();
      pushCanvasEvents({
        type: 'SIPHON_PULSE',
        id: makeId('siphon'),
        timestamp: nowMs,
        fromWorld,
        toWorld,
        amountIn,
        amountOut: quote.amountOut,
        feeUsd: quote.feeUsd,
        lvrSavedDelta: quote.lvrSavedDelta,
        newLiqPrice,
        isAuto: Boolean(opts.isAuto),
        isUser: true,
      });

      if (quote.lvrSavedDelta >= 0.015) {
        pushCanvasEvents({
          type: 'LVR_POPUP',
          id: makeId('lvr'),
          timestamp: nowMs,
          world: toWorld,
          text: `+${quote.amountOut.toFixed(1)} ${toWorld === 'ALPHA' ? 'α' : 'ω'}USDC`,
          subtext: newLiqPrice ? `LIQ → $${newLiqPrice.toFixed(2)}` : `LVR SAVED`,
          accent: toWorld === 'ALPHA' ? 'cyan' : 'magenta',
        });
      }

      if (!opts.isHoldPulse) {
        const fromSym = fromWorld === 'ALPHA' ? 'α' : 'ω';
        const toSym = toWorld === 'ALPHA' ? 'α' : 'ω';
        pushKillfeed({
          id: makeId('kf'),
          timestamp: nowMs,
          kind: 'SIPHON',
          world: toWorld,
          handle: opts.isAuto ? 'AUTO-SHIELD' : 'YOU',
          summary: `siphoned ${amountIn.toFixed(1)}${fromSym} → ${quote.amountOut.toFixed(1)}${toSym}${
            newLiqPrice ? ` · liq $${newLiqPrice.toFixed(2)}` : ''
          }`,
          amountUsd: quote.amountOut,
        });
      }

      return { ...quote, projectedNewLiqPrice: newLiqPrice };
    },
    [finalizeWorldAndMetrics, pushCanvasEvents, pushKillfeed]
  );

  const flushOnChainSiphon = useCallback(
    (direction: SiphonDirection, totalAmountIn: number, isAuto = false) => {
      const eng = engineRef.current!;
      const fromWorld: WorldId = direction === 'TO_ALPHA' ? 'OMEGA' : 'ALPHA';
      const toWorld: WorldId = direction === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
      const nowMs = Date.now();
      const fromSym = fromWorld === 'ALPHA' ? 'α' : 'ω';
      const toSym = toWorld === 'ALPHA' ? 'α' : 'ω';

      const signer = eng.walletSigner;
      const roundPlan = ensureRoundOnChainEpoch({ allowCreate: false });
      if (signer && roundPlan.willRunOnChain) {
        const txId = makeId('tx');
        addReceipt({
          id: txId,
          label: isAuto ? 'AUTO-SIPHON' : 'RIFT SIPHON',
          detail: `${totalAmountIn.toFixed(1)} ${fromSym} → ${toSym}USDC`,
          mode: 'devnet',
          status: 'pending',
          timestamp: nowMs,
          actionKind: 'siphon',
          world: toWorld,
          program: 'schism',
        });
        const simPriceOpt = eng.state.feedMode === 'TURBO_SIM' ? eng.state.oracle.sol : undefined;
        enqueueSchismTx(async () => {
          const epoch = await roundPlan.promise;
          if (!isSchismEpochActive(epoch)) {
            updateReceipt(txId, { mode: 'sim', status: 'sim' });
            return;
          }
          const res = await sendTeleportMarginTx({
            connection: getDevnetConnection(),
            wallet: signer,
            epoch,
            fromWorld,
            amountInUsdc: totalAmountIn,
            minAmountOutUsdc: 0,
            autoTopUpTargetPos: true,
            simPriceUsd: simPriceOpt,
          });
          if (res.submitted && res.signature) {
            updateReceipt(txId, {
              status: 'confirmed',
              signature: res.signature,
              solscanUrl: solscanTxUrl(res.signature),
            });
          } else {
            updateReceipt(txId, { mode: 'sim', status: 'sim' });
          }
        });
      } else {
        addReceipt({
          id: makeId('tx'),
          label: isAuto ? 'AUTO-SIPHON' : 'RIFT SIPHON',
          detail: `Teleported ${totalAmountIn.toFixed(1)} ${fromSym} → ${toSym} (${
            eng.state.rift.lateFeeBps === 0 ? '0% fee' : `${eng.state.rift.lateFeeBps}bp late fee`
          })`,
          mode: 'sim',
          status: 'sim',
          timestamp: nowMs,
          actionKind: 'siphon',
          world: toWorld,
          program: 'schism',
        });
      }

      maybeMirrorPredictSwap(toWorld, totalAmountIn, 'PREDICT SWAP');
    },
    [addReceipt, enqueueSchismTx, ensureRoundOnChainEpoch, maybeMirrorPredictSwap, updateReceipt]
  );

  const siphonOnce = useCallback(
    async (direction: SiphonDirection, amountUsdc?: number, isAuto = false) => {
      const eng = engineRef.current!;
      const amt = amountUsdc ?? eng.state.siphonChunkUsdc;
      const q = executeSiphonChunk(direction, amt, { isAuto, isHoldPulse: false });
      if (q) {
        flushOnChainSiphon(direction, q.amountIn, isAuto);
        commitUi();
      }
    },
    [commitUi, executeSiphonChunk, flushOnChainSiphon]
  );

  const stopHoldSiphon = useCallback(() => {
    const eng = engineRef.current!;
    if (eng.holdSiphonTimer) {
      clearInterval(eng.holdSiphonTimer);
      eng.holdSiphonTimer = null;
    }
    const dir = eng.holdSiphonDir;
    const accum = eng.holdSiphonAccumIn;
    eng.holdSiphonDir = null;
    eng.holdSiphonStartMs = 0;
    eng.holdSiphonAccumIn = 0;

    if (eng.state.activeSiphon !== null) {
      eng.state = { ...eng.state, activeSiphon: null };
    }
    if (dir && accum >= 0.25) {
      const fromSym = dir === 'TO_ALPHA' ? 'ω' : 'α';
      const toSym = dir === 'TO_ALPHA' ? 'α' : 'ω';
      pushKillfeed({
        id: makeId('kf'),
        timestamp: Date.now(),
        kind: 'SIPHON',
        world: dir === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA',
        handle: 'YOU',
        summary: `beamed ${accum.toFixed(1)}${fromSym} → ${toSym} across Rift`,
        amountUsd: accum,
      });
      flushOnChainSiphon(dir, accum, false);
    }
    commitUi();
  }, [commitUi, flushOnChainSiphon, pushKillfeed]);

  const startHoldSiphon = useCallback(
    (direction: SiphonDirection) => {
      const eng = engineRef.current!;
      if (eng.state.phase !== 'LIVE') return;
      if (eng.holdSiphonDir === direction && eng.holdSiphonTimer) return;
      if (eng.holdSiphonTimer) {
        clearInterval(eng.holdSiphonTimer);
        eng.holdSiphonTimer = null;
      }

      eng.holdSiphonDir = direction;
      eng.holdSiphonStartMs = Date.now();
      eng.holdSiphonAccumIn = 0;
      eng.state = { ...eng.state, activeSiphon: direction };

      const pulse = () => {
        const current = engineRef.current;
        if (!current || current.state.phase !== 'LIVE' || current.holdSiphonDir !== direction) {
          stopHoldSiphon();
          return;
        }
        const chunk = current.state.siphonChunkUsdc;
        const q = executeSiphonChunk(direction, chunk, { isHoldPulse: true });
        if (!q) {
          stopHoldSiphon();
          return;
        }
        current.holdSiphonAccumIn += q.amountIn;
        syncFrame();
      };

      pulse();
      if (eng.holdSiphonDir === direction) {
        eng.holdSiphonTimer = setInterval(pulse, HOLD_SIPHON_INTERVAL_MS);
      }
      commitUi();
    },
    [commitUi, executeSiphonChunk, stopHoldSiphon, syncFrame]
  );

  // ============================================================================
  // Mode, Demo & Wallet Actions
  // ============================================================================

  const runDemoClimax = useCallback(async () => {
    const prevPhase = engineRef.current!.state.phase;
    initFreshEpoch({
      incrementEpoch: prevPhase === 'SETTLED',
      feedMode: 'TURBO_SIM',
      scenarioId: 'BETA_SQUEEZE',
      gateKind: 'BTC_STRIKE',
      demoActive: true,
      creditPayout: prevPhase === 'SETTLED',
    });
    await splitReality(100);
    await applyPreset('BETA_RIDER', 100);
    const eng = engineRef.current!;
    pushCanvasEvents({
      type: 'LVR_POPUP',
      id: makeId('demo-banner'),
      timestamp: Date.now(),
      text: 'DEMO CLIMAX ACTIVE',
      subtext: 'BETA RIDER · WATCH OMEGA SHATTER',
      accent: 'gold',
    });
    commitUi();
    void eng;
  }, [applyPreset, commitUi, initFreshEpoch, pushCanvasEvents, splitReality]);

  const stopDemoClimax = useCallback(() => {
    const eng = engineRef.current!;
    eng.state = {
      ...eng.state,
      demoGuide: computeDemoGuide(false, 0, eng.state.totalDurationSec, false, 0),
    };
    commitUi();
  }, [commitUi]);

  const claimAndNextEpoch = useCallback(async () => {
    const eng = engineRef.current!;
    const summary = eng.state.collapseSummary;
    const signer = eng.walletSigner;
    const activeRoundEpoch =
      eng.roundEpochNumber === eng.state.epochNumber ? eng.roundEpoch : null;
    const epoch = activeRoundEpoch ?? eng.discoveredEpoch;
    const alreadyClaimedOnChain =
      eng.roundSettlement.epochNumber === eng.state.epochNumber &&
      Boolean(eng.roundSettlement.claimSig);
    const stillSettlingOnChain =
      eng.roundSettlement.epochNumber === eng.state.epochNumber &&
      eng.roundSettlement.status === 'settling';

    if (
      summary &&
      !eng.simClaimed &&
      !alreadyClaimedOnChain &&
      !stillSettlingOnChain &&
      signer &&
      epoch &&
      epoch.resolved &&
      eng.state.wallet.isDevnetReady
    ) {
      const txId = makeId('tx');
      addReceipt({
        id: txId,
        label: 'CLAIM PAYOUT',
        detail: `Settling $${summary.totalPayoutUsdc.toFixed(2)} (${summary.winner})`,
        mode: 'devnet',
        status: 'pending',
        timestamp: Date.now(),
        epochNumber: summary.epochNumber,
        actionKind: 'claim',
        world: summary.winner,
        program: 'schism',
      });
      const res = await sendClaimPayoutTx({
        connection: getDevnetConnection(),
        wallet: signer,
        epoch,
      });
      if (res.submitted && res.signature) {
        updateReceipt(txId, {
          status: 'confirmed',
          signature: res.signature,
          solscanUrl: solscanTxUrl(res.signature),
        });
        void refreshBalances();
        setTimeout(() => void refreshBalances(), 1500);
      } else {
        updateReceipt(txId, { mode: 'sim', status: 'sim' });
      }
    }
    initFreshEpoch({ incrementEpoch: true, creditPayout: true });
  }, [addReceipt, initFreshEpoch, refreshBalances, updateReceipt]);

  const applyWalletSwitch = useCallback(
    (kind: WalletState['kind'], pk: string) => {
      const eng = engineRef.current!;
      const prev = eng.state;
      const changed = prev.wallet.publicKey !== pk;
      if (changed) {
        eng.roundEpoch = null;
        eng.roundEpochPromise = null;
        eng.roundHasOnChainTrader = false;
        eng.roundSettlement = { epochNumber: prev.epochNumber, status: 'idle' };
      }
      const nextSimBal = loadPersistedSimBalance(pk);
      const nextReceipts = changed ? loadPersistedDevnetReceipts(pk) : prev.txReceipts;
      const confirmedCount = nextReceipts.filter(
        (r) => r.mode === 'devnet' && r.status === 'confirmed'
      ).length;

      let nextAlpha = prev.alpha;
      let nextOmega = prev.omega;
      let nextUserSplit = prev.userEpochSplitUsdc;
      if (changed && prev.feedMode === 'LIVE' && prev.phase === 'LIVE') {
        nextUserSplit = syncLedgerForUserClaims(
          eng.ledger,
          prev.alpha,
          prev.omega,
          0,
          null,
          0,
          null
        );
        nextAlpha = recomputeWorldDerived(
          { ...prev.alpha, freeMargin: 0, userPos: null },
          prev.oracle.solStart,
          prev.oracle.sol,
          prev.rift.pOmega
        );
        nextOmega = recomputeWorldDerived(
          { ...prev.omega, freeMargin: 0, userPos: null },
          prev.oracle.solStart,
          prev.oracle.sol,
          prev.rift.pAlpha
        );
        eng.rehydratedFromChain = false;
      }

      const cachedLive = changed ? loadPersistedLiveBalance(pk) : null;
      const nextSol = changed ? (cachedLive?.sol ?? 0) : prev.wallet.solBalance;
      const nextMUsdc = changed ? (cachedLive?.mUsdc ?? 0) : prev.wallet.mUsdcBalance;
      const nextReady = changed ? nextSol >= DEVNET_MIN_SOL_GAS : prev.wallet.isDevnetReady;

      const nextWallet: WalletState = {
        ...prev.wallet,
        kind,
        connected: true,
        publicKey: pk,
        shortAddress: shortenAddress(pk),
        solBalance: nextSol,
        mUsdcBalance: nextMUsdc,
        isDevnetReady: nextReady,
        simUsdcBalance: nextSimBal,
        activeUsdcBalance: computeActiveUsdcBalance({
          isDevnetReady: nextReady,
          solBalance: nextSol,
          mUsdcBalance: nextMUsdc,
          simUsdcBalance: nextSimBal,
        }),
        faucetStatus: changed ? 'idle' : prev.wallet.faucetStatus,
        faucetMessage: changed ? undefined : prev.wallet.faucetMessage,
      };

      const correlation = computeCorrelationMetrics(nextAlpha, nextOmega);
      const solvency = computeSolvencyProof({
        totalSplitUsdc: eng.ledger.totalSplitUsdc,
        userSplitUsdc: nextUserSplit,
        npcSplitUsdc: eng.ledger.npcSplitUsdc,
        extAlpha: eng.ledger.extAlpha,
        extOmega: eng.ledger.extOmega,
        alpha: nextAlpha,
        omega: nextOmega,
        rift: prev.rift,
      });

      eng.state = {
        ...prev,
        userEpochSplitUsdc: nextUserSplit,
        alpha: nextAlpha,
        omega: nextOmega,
        correlation,
        solvency,
        txReceipts: nextReceipts,
        activeToasts: changed ? [] : prev.activeToasts,
        lastPresetUsed: changed ? null : prev.lastPresetUsed,
        wallet: nextWallet,
        onChain: {
          ...prev.onChain,
          confirmedDevnetTxCount: confirmedCount,
        },
      };
      commitUi();
    },
    [commitUi]
  );

  const connectBrowserWallet = useCallback(
    async (provider: 'phantom' | 'solflare') => {
      const eng = engineRef.current!;
      try {
        const signer = await connectInjectedWallet(provider);
        eng.walletSigner = signer;
        const pk = signer.publicKey.toBase58();
        applyWalletSwitch(provider, pk);
        await Promise.all([
          refreshBalances(),
          rehydrateOnChainTraderState({ force: true }),
        ]);
      } catch (err) {
        eng.state = {
          ...eng.state,
          wallet: {
            ...eng.state.wallet,
            faucetMessage: err instanceof Error ? err.message : `Failed to connect ${provider}`,
          },
        };
        commitUi();
      }
    },
    [applyWalletSwitch, commitUi, refreshBalances, rehydrateOnChainTraderState]
  );

  const switchToBurner = useCallback(async () => {
    const eng = engineRef.current!;
    if (!eng.burnerSigner) {
      eng.burnerSigner = createBurnerSigner(loadOrCreateBurnerKeypair());
    }
    eng.walletSigner = eng.burnerSigner;
    const pk = eng.burnerSigner.publicKey.toBase58();
    applyWalletSwitch('burner', pk);
    await Promise.all([
      refreshBalances(),
      rehydrateOnChainTraderState({ force: true }),
    ]);
  }, [applyWalletSwitch, refreshBalances, rehydrateOnChainTraderState]);

  // ============================================================================
  // Lifecycle Effects: Burner Boot, PREDICT Read, Live Pyth/Jupiter Feed & Simulation Loop
  // ============================================================================

  useEffect(() => {
    const eng = engineRef.current!;
    const kp = loadOrCreateBurnerKeypair();
    const signer = createBurnerSigner(kp);
    eng.burnerSigner = signer;
    eng.walletSigner = signer;
    const pk = kp.publicKey.toBase58();
    const restoredSimBal = loadPersistedSimBalance(pk);
    const restoredLiveBal = loadPersistedLiveBalance(pk);
    const restoredReceipts = loadPersistedDevnetReceipts(pk);
    const bootSol = restoredLiveBal?.sol ?? 0;
    const bootMUsdc = restoredLiveBal?.mUsdc ?? 0;
    const bootReady = bootSol >= DEVNET_MIN_SOL_GAS;

    eng.state = {
      ...eng.state,
      txReceipts: restoredReceipts,
      wallet: {
        ...eng.state.wallet,
        kind: 'burner',
        connected: true,
        publicKey: pk,
        shortAddress: shortenAddress(pk),
        solBalance: bootSol,
        mUsdcBalance: bootMUsdc,
        isDevnetReady: bootReady,
        simUsdcBalance: restoredSimBal,
        activeUsdcBalance: computeActiveUsdcBalance({
          isDevnetReady: bootReady,
          solBalance: bootSol,
          mUsdcBalance: bootMUsdc,
          simUsdcBalance: restoredSimBal,
        }),
        availableWallets: detectBrowserWallets(),
      },
      onChain: {
        ...eng.state.onChain,
        confirmedDevnetTxCount: restoredReceipts.length,
      },
    };
    commitUi();

    const conn = getDevnetConnection();

    // 1. Check real balances & auto-drip once if empty
    void fetchDevnetBalances(conn, kp.publicKey).then(({ sol, mUsdc, latencyMs }) => {
      const cur = engineRef.current;
      if (!cur || cur.walletSigner?.publicKey.toBase58() !== pk) return;
      const isDevnetReady = sol >= DEVNET_MIN_SOL_GAS;
      savePersistedLiveBalance(pk, sol, mUsdc);
      cur.state = {
        ...cur.state,
        wallet: {
          ...cur.state.wallet,
          solBalance: sol,
          mUsdcBalance: mUsdc,
          isDevnetReady,
          activeUsdcBalance: computeActiveUsdcBalance({
            isDevnetReady,
            solBalance: sol,
            mUsdcBalance: mUsdc,
            simUsdcBalance: cur.state.wallet.simUsdcBalance,
          }),
          lastBalanceSyncMs: Date.now(),
        },
        onChain: {
          ...cur.state.onChain,
          rpcLatencyMs: latencyMs,
        },
      };
      commitUi();
      // Skip auto-drip on reload when the burner already holds >= 100 SPL mUSDC
      // (avoids unnecessary 429 rate-limit hits; manual DRIP button remains clickable).
      if (mUsdc < 100 && shouldAutoRequestFaucet(pk)) {
        void requestFaucetDrip();
      }
    });

    // 2. Fetch live PREDICT Spark pm-AMM Devnet markets (GV1FM...)
    void refreshPredictMarkets();

    // 3. Probe deployed SCHISM Anchor program epoch PDA & rehydrate active persisted user epoch OR Judging Epoch #1
    void probeSchismEpoch(conn).then(({ deployed, epochPda, epoch }) => {
      const cur = engineRef.current;
      if (!cur) return;
      cur.discoveredEpoch = epoch;
      cur.state = {
        ...cur.state,
        onChain: {
          ...cur.state.onChain,
          schismDeployed: deployed,
          epochPda: cur.state.onChain.isUserOwnedEpoch ? cur.state.onChain.epochPda : epochPda,
        },
      };
      commitUi();
      if (cur.state.feedMode === 'LIVE') {
        void rehydrateOnChainTraderState({ force: false });
      }
    });

    // Re-check injected browser wallets briefly after hydration (some extensions inject async)
    const walletDetectTimer = setTimeout(() => {
      const cur = engineRef.current;
      if (!cur) return;
      cur.state = {
        ...cur.state,
        wallet: {
          ...cur.state.wallet,
          availableWallets: detectBrowserWallets(),
        },
      };
      commitUi();
    }, 1200);

    return () => {
      clearTimeout(walletDetectTimer);
    };
  }, [commitUi, refreshPredictMarkets, rehydrateOnChainTraderState, requestFaucetDrip]);

  // Tier 1 & Tier 2 Live Oracle Subscription (Pyth Devnet PriceUpdateV2 + Jupiter v3)
  useEffect(() => {
    const stopFeed = startLiveOracleFeed(
      (upd) => {
        const eng = engineRef.current;
        if (!eng) return;
        const s = eng.state;
        const nowMs = Date.now();
        const prevAnchor = s.oracle.liveAnchor;
        const isPyth = upd.source === 'pyth_devnet';
        if (isPyth && upd.btc != null) {
          eng.lastLivePythBtcMs = nowMs;
        }
        // Prevent Pyth-vs-Jupiter BTC basis (+40–60 bps) from creating artificial 95% skew:
        // once live Devnet Pyth BTC is active, keep BTC strictly on Pyth (use Jupiter for fast SOL/ETH or fallback).
        const pythBtcFresh = nowMs - eng.lastLivePythBtcMs < 90_000;
        const acceptBtc = isPyth || !pythBtcFresh;
        const nextBtc = acceptBtc && upd.btc != null ? upd.btc : prevAnchor.btc;
        const nextSol = upd.sol ?? prevAnchor.sol;
        const nextEth = upd.eth ?? prevAnchor.eth;
        const wasSeed = prevAnchor.source === 'seed';
        const firstPythAuthoritative = isPyth && upd.btc != null && !eng.pythReanchoredOnce;
        if (firstPythAuthoritative) {
          eng.pythReanchoredOnce = true;
        }

        const nextLiveAnchor: OracleSnapshot['liveAnchor'] = {
          btc: nextBtc,
          sol: nextSol,
          eth: nextEth,
          source: isPyth ? 'pyth_devnet' : prevAnchor.source === 'pyth_devnet' ? 'pyth_devnet' : upd.source,
          updatedAtMs: nowMs,
        };

        const nextOracle: OracleSnapshot = {
          ...s.oracle,
          liveAnchor: nextLiveAnchor,
          liveConnected: true,
          btcConf: upd.btcConf ?? s.oracle.btcConf,
          solConf: upd.solConf ?? s.oracle.solConf,
          ethConf: upd.ethConf ?? s.oracle.ethConf,
          slot: upd.slot && upd.slot > 0 ? upd.slot : s.oracle.slot,
          publishTime: upd.publishTime && upd.publishTime > 0 ? upd.publishTime : s.oracle.publishTime,
        };

        const nextOnChain =
          upd.latencyMs != null ? { ...s.onChain, rpcLatencyMs: upd.latencyMs } : s.onChain;

        // First real live price tick (or first authoritative Pyth BTC tick) re-anchors LIVE mode cleanly
        // around ~52%/48% if the user hasn't made a new local trade yet (preserving rehydrated PDA state!).
        const canReanchor =
          (!s.alpha.userPos && !s.omega.userPos && s.userEpochSplitUsdc === 0) ||
          eng.rehydratedFromChain;
        if ((wasSeed || firstPythAuthoritative) && s.feedMode === 'LIVE' && canReanchor) {
          const strike =
            s.onChain.isUserOwnedEpoch && s.strikePrice > 10 ? s.strikePrice : roundStrike(nextBtc);
          eng.simAnchor = { btc: nextBtc, sol: nextSol, eth: nextEth };
          nextOracle.btc = nextBtc;
          nextOracle.sol = nextSol;
          nextOracle.eth = nextEth;
          nextOracle.btcStart = nextBtc;
          nextOracle.solStart = nextSol;
          nextOracle.ethStart = nextEth;
          nextOracle.source = isPyth ? 'pyth_devnet' : upd.source;
          nextOracle.btcHistory = seedHistory(nextBtc, nowMs, 0.12, 3);
          nextOracle.solHistory = seedHistory(nextSol, nowMs, 0.35, 9);
          nextOracle.ethHistory = seedHistory(nextEth, nowMs, 0.22, 15);

          const balancedP =
            s.gateKind === 'BTC_STRIKE'
              ? Math.max(0.46, Math.min(0.56, digitalOptionProb(nextBtc, strike, s.timeRemainingSec)))
              : 0.52;
          const freshRift = createRiftPool(INITIAL_RIFT_L0, balancedP, s.totalDurationSec);
          freshRift.predictMarketPubkey = s.rift.predictMarketPubkey;
          freshRift.predictMarketLabel = s.rift.predictMarketLabel;
          freshRift.predictSynced = s.rift.predictSynced;

          const baseAlpha = buildInitialWorld('ALPHA', s.gateKind, strike, nextSol, freshRift.pOmega);
          const baseOmega = buildInitialWorld('OMEGA', s.gateKind, strike, nextSol, freshRift.pAlpha);
          eng.ledger = createInitialLedger(baseAlpha, baseOmega, freshRift);

          const carriedAlphaPos =
            eng.rehydratedFromChain && s.alpha.userPos
              ? markPerpPosition(s.alpha.userPos, nextSol, 0, 0, freshRift.pOmega)
              : null;
          const carriedOmegaPos =
            eng.rehydratedFromChain && s.omega.userPos
              ? markPerpPosition(s.omega.userPos, nextSol, 0, 0, freshRift.pAlpha)
              : null;
          const carriedAlphaFree = eng.rehydratedFromChain ? s.alpha.freeMargin : 0;
          const carriedOmegaFree = eng.rehydratedFromChain ? s.omega.freeMargin : 0;
          if (eng.rehydratedFromChain) {
            syncLedgerForUserClaims(
              eng.ledger,
              baseAlpha,
              baseOmega,
              carriedAlphaFree,
              carriedAlphaPos,
              carriedOmegaFree,
              carriedOmegaPos
            );
          }

          const nextAlpha: WorldState = {
            ...baseAlpha,
            freeMargin: carriedAlphaFree,
            userPos: carriedAlphaPos,
          };
          const nextOmega: WorldState = {
            ...baseOmega,
            freeMargin: carriedOmegaFree,
            userPos: carriedOmegaPos,
          };

          eng.state = {
            ...s,
            strikePrice: strike,
            oracle: nextOracle,
            rift: freshRift,
            onChain: nextOnChain,
            alpha: nextAlpha,
            omega: nextOmega,
          };
          finalizeWorldAndMetrics();
          commitUi(nowMs);
          return;
        }

        if (s.feedMode === 'LIVE') {
          nextOracle.btc = nextBtc;
          nextOracle.sol = nextSol;
          nextOracle.eth = nextEth;
          nextOracle.source = upd.source;
          nextOracle.freshnessSec = Math.max(
            0,
            Math.floor(nowMs / 1000) - (nextOracle.publishTime || Math.floor(nowMs / 1000))
          );
          pushHistory(nextOracle.btcHistory, nowMs, nextBtc);
          pushHistory(nextOracle.solHistory, nowMs, nextSol);
          pushHistory(nextOracle.ethHistory, nowMs, nextEth);
        }

        eng.state = { ...s, oracle: nextOracle, onChain: nextOnChain };
        syncFrame(nowMs);
      },
      (connected) => {
        const eng = engineRef.current;
        if (!eng || eng.state.oracle.liveConnected === connected) return;
        eng.state = {
          ...eng.state,
          oracle: { ...eng.state.oracle, liveConnected: connected },
        };
      }
    );

    return () => {
      stopFeed();
    };
  }, [commitUi, finalizeWorldAndMetrics, syncFrame]);

  // High-frequency Physics / Math Ticker (16Hz internal + 6Hz React UI commit)
  useEffect(() => {
    let lastUiCommit = Date.now();
    const timer = setInterval(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const nowMs = Date.now();
      const dtSec = Math.min(0.35, Math.max(0.01, (nowMs - eng.lastTickMs) / 1000));
      eng.lastTickMs = nowMs;
      const s = eng.state;

      if (s.phase === 'SETTLED') {
        syncFrame(nowMs);
        return;
      }

      if (s.phase === 'COLLAPSING') {
        syncFrame(nowMs);
        if (eng.collapseStartMs && nowMs - eng.collapseStartMs >= COLLAPSE_ANIM_MS) {
          finishCollapseSettlement(nowMs);
          lastUiCommit = nowMs;
        }
        return;
      }

      // LIVE epoch countdown
      const remainingSec = Math.max(0, (s.epochEndMs - nowMs) / 1000);
      const elapsedSec = Math.max(0, s.totalDurationSec - remainingSec);

      // 1. Update prices (TURBO_SIM smooth deterministic path OR LIVE freshness update)
      let btc = s.oracle.btc;
      let sol = s.oracle.sol;
      let eth = s.oracle.eth;
      const oracle = { ...s.oracle };

      if (s.feedMode === 'TURBO_SIM') {
        const sample = sampleTurboSimPrices({
          scenarioId: s.scenarioId,
          elapsedSec,
          durationSec: s.totalDurationSec,
          anchor: eng.simAnchor,
          seed: eng.simSeed,
        });
        btc = sample.btc;
        sol = sample.sol;
        eth = sample.eth;
        oracle.btc = btc;
        oracle.sol = sol;
        oracle.eth = eth;
        oracle.source = 'turbo_sim';
        oracle.freshnessSec = 0;
        oracle.publishTime = Math.floor(nowMs / 1000);
        pushHistory(oracle.btcHistory, nowMs, btc);
        pushHistory(oracle.solHistory, nowMs, sol);
        pushHistory(oracle.ethHistory, nowMs, eth);
      } else {
        // LIVE mode: keep truthful spot price, append subtle heartbeat point so sparkline scrolls smoothly
        oracle.freshnessSec = Math.max(
          0,
          Math.floor(nowMs / 1000) - (oracle.publishTime || Math.floor(nowMs / 1000))
        );
        const lastPt = oracle.solHistory[oracle.solHistory.length - 1];
        if (!lastPt || nowMs - lastPt.t >= 650) {
          pushHistory(oracle.solHistory, nowMs, sol);
          pushHistory(oracle.btcHistory, nowMs, btc);
          pushHistory(oracle.ethHistory, nowMs, eth);
        }
      }

      // 2. Accrue dynamic Gaussian pm-AMM L_eff = L_0 * sqrt(tau / T) + oracle arb rebalance
      let nextRift = accruePoolDecay(s.rift, remainingSec);
      const solPct = oracle.solStart > 0 ? ((sol - oracle.solStart) / oracle.solStart) * 100 : 0;
      const ethPct = oracle.ethStart > 0 ? ((eth - oracle.ethStart) / oracle.ethStart) * 100 : 0;
      const fairPAlpha =
        s.gateKind === 'SOL_ETH_RACE'
          ? raceGateProb(solPct, ethPct, Math.max(remainingSec, 4))
          : digitalOptionProb(
              btc,
              s.strikePrice,
              s.feedMode === 'TURBO_SIM' ? Math.max(remainingSec * 14, 180) : Math.max(remainingSec, 6),
              s.feedMode === 'TURBO_SIM' ? 1.15 : 0.62
            );
      const preArbA = nextRift.reserveAlpha + nextRift.escrowAlpha;
      const preArbO = nextRift.reserveOmega + nextRift.escrowOmega;
      nextRift = arbPoolTowardProb(nextRift, fairPAlpha, s.feedMode === 'TURBO_SIM' ? 0.16 : 0.08);
      // Double-entry accounting: external arbitrageur supplies/receives exact delta reserves
      eng.ledger.extAlpha -= (nextRift.reserveAlpha + nextRift.escrowAlpha) - preArbA;
      eng.ledger.extOmega -= (nextRift.reserveOmega + nextRift.escrowOmega) - preArbO;

      // 3. Re-mark User & NPC positions and detect glass-floor liquidations!
      const checkUserWorld = (world: WorldState, otherProb: number): WorldState => {
        const npcStep = stepNpcCapsules({
          world: world.id,
          capsules: world.npcCapsules,
          markSolPrice: sol,
          otherWorldProb: otherProb,
          nowMs,
        });
        if (npcStep.canvasEvents.length) pushCanvasEvents(...npcStep.canvasEvents);
        if (npcStep.killfeedEvents.length) pushKillfeed(...npcStep.killfeedEvents);

        let houseVault = world.houseVault + npcStep.liquidatedMargin;
        let totalLiquidations = world.totalLiquidations + npcStep.liquidatedCount;
        let totalLiquidatedMargin = world.totalLiquidatedMargin + npcStep.liquidatedMargin;
        let userPos = world.userPos;

        if (userPos && !userPos.liquidated) {
          const hasLiveMark = s.feedMode === 'TURBO_SIM' || s.oracle.liveAnchor.source !== 'seed';
          if (hasLiveMark) {
            userPos = markPerpPosition(userPos, sol, world.fundingRateApr, dtSec, otherProb);
          }
          if (hasLiveMark && isPositionBreached(userPos.side, sol, userPos.liqPrice)) {
            const liq = computeLiquidationSettlement(userPos);
            houseVault += liq.houseAbsorb;
            // Conservation: keeper fee paid to external keeper stays in world circulating supply
            if (world.id === 'ALPHA') eng.ledger.extAlpha += liq.keeperFee;
            else eng.ledger.extOmega += liq.keeperFee;
            totalLiquidations += 1;
            totalLiquidatedMargin += userPos.margin;
            if (otherProb >= 0.5) {
              eng.userDeadWorldLiqMargin += userPos.margin;
            }
            const liqMargin = userPos.margin;
            const liqLevel = userPos.liqPrice;
            const liqLev = userPos.leverage;
            const liqSide = userPos.side;
            userPos = {
              ...userPos,
              equity: 0,
              pnlPct: -100,
              distanceToLiqPct: 0,
              liquidated: true,
              liquidatedAtMs: nowMs,
              liquidatedPrice: sol,
              isZeroRealLossLikely: otherProb >= 0.5,
            };
            pushCanvasEvents({
              type: 'LIQUIDATION_SHATTER',
              id: makeId('user-shatter'),
              timestamp: nowMs,
              world: world.id,
              side: liqSide,
              levelPrice: liqLevel,
              leverageLabel: `${liqLev}×`,
              isUser: true,
              handle: 'YOU',
              marginLost: liqMargin,
              otherWorldProb: otherProb,
            });
            pushKillfeed({
              id: makeId('kf'),
              timestamp: nowMs,
              kind: 'USER_LIQ',
              world: world.id,
              handle: 'YOU',
              summary:
                otherProb >= 0.5
                  ? `LIQUIDATED in ${world.id} ($0 REAL LOSS while opposite leads!)`
                  : `LIQUIDATED in ${world.id} @ $${sol.toFixed(2)}`,
              amountUsd: liqMargin,
              leverage: liqLev,
            });
          }
        } else if (userPos && userPos.liquidated) {
          userPos = { ...userPos, markPrice: sol, isZeroRealLossLikely: otherProb >= 0.5 };
        }

        const prevFloors = world.floors;
        const nextWorld = recomputeWorldDerived(
          {
            ...world,
            houseVault,
            userPos,
            npcCapsules: npcStep.capsules,
            totalLiquidations,
            totalLiquidatedMargin,
          },
          oracle.solStart,
          sol,
          otherProb
        );

        const ambientShatters = detectNewlyShatteredFloors(prevFloors, nextWorld.floors, otherProb, nowMs);
        if (ambientShatters.length) pushCanvasEvents(...ambientShatters);

        return nextWorld;
      };

      const nextAlpha = checkUserWorld(s.alpha, nextRift.pOmega);
      const nextOmega = checkUserWorld(s.omega, nextRift.pAlpha);

      // 4. Periodic NPC arena activity (keeps Δr_f skew & killfeed genuinely dynamic!)
      const npcIntervalMs = s.feedMode === 'TURBO_SIM' ? 3200 : 5200;
      if (nowMs - eng.lastNpcActionMs >= npcIntervalMs) {
        eng.lastNpcActionMs = nowMs;
        eng.npcTickCount += 1;
        const act = maybeSpawnNpcActivity({
          alphaCapsules: nextAlpha.npcCapsules,
          omegaCapsules: nextOmega.npcCapsules,
          markSolPrice: sol,
          pAlpha: nextRift.pAlpha,
          tickCount: eng.npcTickCount,
          nowMs,
        });
        if (act.spawned) {
          // Mint complete sets for new NPC so M === Supply(α) === Supply(ω) stays exact
          eng.ledger.totalSplitUsdc += act.spawned.capsule.margin;
          eng.ledger.npcSplitUsdc += act.spawned.capsule.margin;
          if (act.spawned.world === 'ALPHA') {
            nextAlpha.npcCapsules = [...nextAlpha.npcCapsules, act.spawned.capsule];
            eng.ledger.extOmega += act.spawned.capsule.margin;
          } else {
            nextOmega.npcCapsules = [...nextOmega.npcCapsules, act.spawned.capsule];
            eng.ledger.extAlpha += act.spawned.capsule.margin;
          }
          pushKillfeed(act.spawned.killfeed);
          pushCanvasEvents(act.spawned.canvasEvent);
        } else if (act.npcSiphon) {
          const preNpcA = nextRift.reserveAlpha + nextRift.escrowAlpha;
          const preNpcO = nextRift.reserveOmega + nextRift.escrowOmega;
          const { pool: arbPool, quote: npcQ } = executeTeleportOnPool(
            nextRift,
            act.npcSiphon.fromWorld,
            act.npcSiphon.amountIn
          );
          if (npcQ.canExecute) {
            nextRift = arbPool;
            eng.ledger.extAlpha -= (nextRift.reserveAlpha + nextRift.escrowAlpha) - preNpcA;
            eng.ledger.extOmega -= (nextRift.reserveOmega + nextRift.escrowOmega) - preNpcO;
            const fromSym = act.npcSiphon.fromWorld === 'ALPHA' ? 'α' : 'ω';
            const toSym = act.npcSiphon.fromWorld === 'ALPHA' ? 'ω' : 'α';
            pushCanvasEvents({
              type: 'SIPHON_PULSE',
              id: makeId('npc-siphon'),
              timestamp: nowMs,
              fromWorld: act.npcSiphon.fromWorld,
              toWorld: npcQ.toWorld,
              amountIn: npcQ.amountIn,
              amountOut: npcQ.amountOut,
              feeUsd: npcQ.feeUsd,
              lvrSavedDelta: npcQ.lvrSavedDelta,
              isAuto: false,
              isUser: false,
            });
            pushKillfeed({
              id: makeId('kf'),
              timestamp: nowMs,
              kind: 'SIPHON',
              world: npcQ.toWorld,
              handle: act.npcSiphon.handle,
              summary: `siphoned ${npcQ.amountIn.toFixed(0)}${fromSym} → ${npcQ.amountOut.toFixed(1)}${toSym}`,
              amountUsd: npcQ.amountOut,
            });
          }
        }
      }

      const demoGuide = computeDemoGuide(
        s.demoGuide.active,
        elapsedSec,
        s.totalDurationSec,
        Boolean(nextOmega.userPos?.liquidated),
        s.userRiftRescuedUsd
      );

      eng.state = {
        ...s,
        timeRemainingSec: remainingSec,
        oracle,
        rift: nextRift,
        alpha: nextAlpha,
        omega: nextOmega,
        demoGuide,
      };
      finalizeWorldAndMetrics();

      // 5. Auto-Siphon safety assist (or gentle hands-free assist during Demo Climax dip!)
      const cur = eng.state;
      if (nowMs - eng.lastAutoSiphonMs >= 1050 && !eng.holdSiphonDir) {
        const aDanger =
          cur.alpha.userPos &&
          !cur.alpha.userPos.liquidated &&
          cur.alpha.userPos.distanceToLiqPct < 1.15 &&
          cur.omega.maxSiphonOut >= 2;
        const oDanger =
          cur.omega.userPos &&
          !cur.omega.userPos.liquidated &&
          cur.omega.userPos.distanceToLiqPct < 1.15 &&
          cur.alpha.maxSiphonOut >= 2;

        if (cur.autoSiphonEnabled && aDanger && cur.rift.pAlpha >= 0.4) {
          eng.lastAutoSiphonMs = nowMs;
          const q = executeSiphonChunk('TO_ALPHA', 8, { isAuto: true });
          if (q) flushOnChainSiphon('TO_ALPHA', q.amountIn, true);
        } else if (cur.autoSiphonEnabled && oDanger && cur.rift.pOmega >= 0.4) {
          eng.lastAutoSiphonMs = nowMs;
          const q = executeSiphonChunk('TO_OMEGA', 8, { isAuto: true });
          if (q) flushOnChainSiphon('TO_OMEGA', q.amountIn, true);
        } else if (
          cur.demoGuide.active &&
          !eng.demoAutoRescueDone &&
          elapsedSec >= 25.2 &&
          cur.userRiftRescuedUsd < 6 &&
          aDanger
        ) {
          // If a judge watches the 45s Demo Climax completely hands-free, trigger one dramatic
          // visible AUTO-SHIELD siphon pulse during the pullback so they witness the Rift rescue beam!
          eng.demoAutoRescueDone = true;
          eng.lastAutoSiphonMs = nowMs;
          const q = executeSiphonChunk('TO_ALPHA', 14, { isAuto: true });
          if (q) {
            flushOnChainSiphon('TO_ALPHA', q.amountIn, true);
            pushCanvasEvents({
              type: 'LVR_POPUP',
              id: makeId('auto-demo'),
              timestamp: nowMs,
              world: 'ALPHA',
              text: 'AUTO-SHIELD RESCUE',
              subtext: `+${q.amountOut.toFixed(1)} αUSDC · LIQ PUSHED ↓`,
              accent: 'cyan',
            });
          }
        }
      }

      // 6. Trigger wavefunction collapse at T = 0!
      if (remainingSec <= 0.05) {
        triggerCollapse(nowMs);
        lastUiCommit = nowMs;
        return;
      }

      syncFrame(nowMs);
      if (nowMs - lastUiCommit >= UI_COMMIT_MS) {
        lastUiCommit = nowMs;
        setUiState({ ...eng.state });
      }
    }, TICK_MS);

    return () => {
      clearInterval(timer);
      const eng = engineRef.current;
      if (eng?.holdSiphonTimer) {
        clearInterval(eng.holdSiphonTimer);
        eng.holdSiphonTimer = null;
      }
    };
  }, [
    executeSiphonChunk,
    finalizeWorldAndMetrics,
    finishCollapseSettlement,
    flushOnChainSiphon,
    pushCanvasEvents,
    pushKillfeed,
    syncFrame,
    triggerCollapse,
  ]);

  // Cleanup toast timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const getFrameState = useCallback((): FrameSnapshot => {
    return engineRef.current!.frame;
  }, []);

  const actions = useMemo<SchismActions>(
    () => ({
      splitReality,
      mergeReality,
      applyPreset,
      launchCustomDual,
      openPosition,
      closePosition,
      siphonOnce,
      startHoldSiphon,
      stopHoldSiphon,
      setAutoSiphon: (enabled: boolean) => {
        const eng = engineRef.current!;
        eng.state = { ...eng.state, autoSiphonEnabled: enabled };
        commitUi();
      },
      setSiphonChunkUsdc: (amount: number) => {
        const eng = engineRef.current!;
        eng.state = { ...eng.state, siphonChunkUsdc: Math.max(1, Math.min(100, amount)) };
        commitUi();
      },
      getSiphonQuote,
      setFeedMode: (mode: FeedMode) => {
        const eng = engineRef.current!;
        if (eng.state.feedMode === mode && eng.state.phase === 'LIVE') return;
        initFreshEpoch({ feedMode: mode, incrementEpoch: false });
        void refreshBalances();
        if (mode === 'LIVE') {
          void rehydrateOnChainTraderState({ force: true });
        }
      },
      setEventGate: (gate: EventGateKind) => {
        const eng = engineRef.current!;
        if (eng.state.gateKind === gate && eng.state.phase === 'LIVE') return;
        const nextScenario =
          gate === 'SOL_ETH_RACE' && eng.state.feedMode === 'TURBO_SIM'
            ? 'SOL_ETH_SPRINT'
            : eng.state.scenarioId === 'SOL_ETH_SPRINT' && gate === 'BTC_STRIKE'
              ? 'BETA_SQUEEZE'
              : eng.state.scenarioId;
        initFreshEpoch({ gateKind: gate, scenarioId: nextScenario, incrementEpoch: false });
      },
      setScenario: (scenario: SimScenarioId, autoStart = true) => {
        initFreshEpoch({
          feedMode: autoStart ? 'TURBO_SIM' : engineRef.current!.state.feedMode,
          scenarioId: scenario,
          gateKind: SIM_SCENARIOS[scenario].gateKind,
          incrementEpoch: false,
        });
      },
      resetEpoch: () => {
        clearPersistedActiveEpoch(engineRef.current!.state.wallet.publicKey);
        initFreshEpoch({ incrementEpoch: false, creditPayout: false });
      },
      claimAndNextEpoch,
      dismissCollapseModal: () => {
        const eng = engineRef.current!;
        if (eng.state.collapseSummary && !eng.simClaimed) {
          if (!isLiveOnChainBalanceActive(eng.state.wallet)) {
            eng.simClaimed = true;
            const nextBal = +(
              eng.state.wallet.simUsdcBalance + eng.state.collapseSummary.totalPayoutUsdc
            ).toFixed(2);
            savePersistedSimBalance(eng.state.wallet.publicKey, nextBal);
            eng.state = {
              ...eng.state,
              wallet: { ...eng.state.wallet, simUsdcBalance: nextBal, activeUsdcBalance: nextBal },
              collapseSummary: null,
            };
          } else {
            eng.state = { ...eng.state, collapseSummary: null };
          }
        } else {
          eng.state = { ...eng.state, collapseSummary: null };
        }
        commitUi();
      },
      dismissQuickStart: () => {
        const eng = engineRef.current!;
        eng.state = { ...eng.state, showQuickStart: false };
        commitUi();
      },
      runDemoClimax,
      stopDemoClimax,
      forceCollapseNow: () => {
        triggerCollapse(Date.now());
      },
      requestFaucetDrip,
      connectBrowserWallet,
      switchToBurner,
      refreshBalances,
      refreshPredictMarkets,
      setPredictMirrorEnabled: (enabled: boolean) => {
        const eng = engineRef.current!;
        eng.state = {
          ...eng.state,
          onChain: { ...eng.state.onChain, predictMirrorEnabled: enabled },
        };
        commitUi();
      },
      dismissToast,
    }),
    [
      applyPreset,
      claimAndNextEpoch,
      closePosition,
      commitUi,
      connectBrowserWallet,
      dismissToast,
      getSiphonQuote,
      initFreshEpoch,
      launchCustomDual,
      mergeReality,
      openPosition,
      refreshBalances,
      refreshPredictMarkets,
      rehydrateOnChainTraderState,
      requestFaucetDrip,
      runDemoClimax,
      siphonOnce,
      splitReality,
      startHoldSiphon,
      stopDemoClimax,
      stopHoldSiphon,
      switchToBurner,
      triggerCollapse,
    ]
  );

  return {
    state: uiState,
    actions,
    getFrameState,
    eventQueueRef,
  };
}
