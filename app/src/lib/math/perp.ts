/**
 * SCHISM: RIFT — Conditional Isolated Perps, Steep Skew Funding & Solvency Math
 *
 * Anti-exploit guards (per protocol spec):
 *  1. Steep skew-funding rate r_{f,w} prevents free BTC–SOL correlation farming;
 *     the live spread Δr_f = r_{f,α} − r_{f,ω} exposes on-chain implied correlation!
 *  2. Anti-double-siphon free-margin cap: extractable = max(0, min(m_w, E_w) - IM_w).
 *     Unrealized PnL can NEVER be teleported across the Rift before settlement.
 *  3. Dynamic entry-imbalance fee penalizes piling onto the crowded side.
 *  4. Residual-equity liquidation clamp + ADL cap ensure House Vault never goes negative.
 */

import type {
  CorrelationMetrics,
  PerpPosition,
  PerpSide,
  RiftPoolState,
  SolvencyProof,
  WorldId,
  WorldState,
} from '../../types/protocol';
import { invariantResidual } from './pmAmm';

/** Maintenance margin ratio (0.8% of notional → 25× liq at ~3.2%, 50× liq at ~1.2%) */
export const MAINTENANCE_MARGIN_RATIO = 0.008;

/** Steep skew-funding slope at 100% net OI imbalance (% APR) */
export const MAX_SKEW_FUNDING_APR = 68.0;

/** Quadratic funding booster to punish extreme consensus crowding */
export const SKEW_NONLINEAR_APR = 42.0;

/** Liquidation keeper penalty (fraction of notional, clamped strictly to residual equity) */
export const LIQ_PENALTY_RATIO = 0.005;

/** Base entry fee + max imbalance fee (bps of notional) */
export const BASE_ENTRY_FEE_BPS = 2;
export const MAX_IMBALANCE_FEE_BPS = 14;

/** Maximum leverage supported across conditional worlds */
export const MIN_LEVERAGE = 1;
export const MAX_LEVERAGE = 50;

/** Compute exact isolated liquidation price for a position */
export function computeLiqPrice(
  side: PerpSide,
  entryPrice: number,
  margin: number,
  sizeSol: number,
  fundingPaid = 0
): number {
  if (sizeSol <= 1e-12 || entryPrice <= 0) return entryPrice;
  const notional = sizeSol * entryPrice;
  const mm = Math.min(notional * MAINTENANCE_MARGIN_RATIO, margin * 0.65);
  const netMargin = margin - fundingPaid - mm;
  const deltaPrice = netMargin / sizeSol;
  if (side === 'LONG') {
    return Math.max(0.01, entryPrice - deltaPrice);
  }
  return Math.max(0.01, entryPrice + deltaPrice);
}

/** Distance from current mark price to liquidation price in % (0 = breached) */
export function computeDistanceToLiqPct(
  side: PerpSide,
  markPrice: number,
  liqPrice: number
): number {
  if (markPrice <= 0) return 0;
  if (side === 'LONG') {
    return Math.max(0, ((markPrice - liqPrice) / markPrice) * 100);
  }
  return Math.max(0, ((liqPrice - markPrice) / markPrice) * 100);
}

/** Check if a position's liquidation threshold has been breached */
export function isPositionBreached(
  side: PerpSide,
  markPrice: number,
  liqPrice: number
): boolean {
  if (markPrice <= 0) return false;
  return side === 'LONG' ? markPrice <= liqPrice : markPrice >= liqPrice;
}

/** Dynamic entry-imbalance fee (bps of notional) — rewards contrarian skew balancing */
export function computeEntryImbalanceFeeBps(
  side: PerpSide,
  longOi: number,
  shortOi: number,
  addedNotional: number
): number {
  const newLong = longOi + (side === 'LONG' ? addedNotional : 0);
  const newShort = shortOi + (side === 'SHORT' ? addedNotional : 0);
  const total = Math.max(1, newLong + newShort);
  const oldSkew = (longOi - shortOi) / Math.max(1, longOi + shortOi);
  const newSkew = (newLong - newShort) / total;
  const worsensImbalance = Math.abs(newSkew) > Math.abs(oldSkew);
  if (!worsensImbalance) return BASE_ENTRY_FEE_BPS;
  return Math.round(BASE_ENTRY_FEE_BPS + Math.abs(newSkew) * MAX_IMBALANCE_FEE_BPS);
}

/** Construct a brand-new conditional perp position */
export function createPerpPosition(params: {
  id: string;
  world: WorldId;
  side: PerpSide;
  leverage: number;
  margin: number;
  entryPrice: number;
  otherWorldProb: number;
  nowMs: number;
}): PerpPosition {
  const lev = Math.max(MIN_LEVERAGE, Math.min(MAX_LEVERAGE, Math.round(params.leverage)));
  const margin = Math.max(0.01, params.margin);
  const notional = margin * lev;
  const sizeSol = notional / Math.max(0.01, params.entryPrice);
  const mm = Math.min(notional * MAINTENANCE_MARGIN_RATIO, margin * 0.65);
  const liqPrice = computeLiqPrice(params.side, params.entryPrice, margin, sizeSol, 0);

  return {
    id: params.id,
    world: params.world,
    side: params.side,
    leverage: lev,
    margin,
    notional,
    sizeSol,
    entryPrice: params.entryPrice,
    markPrice: params.entryPrice,
    liqPrice,
    equity: margin,
    unrealizedPnl: 0,
    pnlPct: 0,
    fundingPaid: 0,
    maintenanceMargin: mm,
    distanceToLiqPct: computeDistanceToLiqPct(params.side, params.entryPrice, liqPrice),
    liquidated: false,
    openedAtMs: params.nowMs,
    isZeroRealLossLikely: false,
    rescuedMarginAdded: 0,
  };
}

/** Re-mark a position to a new SOL/USD oracle price and accrue dt seconds of skew funding */
export function markPerpPosition(
  pos: PerpPosition,
  markPrice: number,
  fundingRateApr: number,
  dtSec: number,
  otherWorldProb: number
): PerpPosition {
  if (pos.liquidated) {
    return {
      ...pos,
      markPrice,
      isZeroRealLossLikely: otherWorldProb >= 0.5,
    };
  }

  const dir = pos.side === 'LONG' ? 1 : -1;
  const unrealizedPnl = dir * pos.sizeSol * (markPrice - pos.entryPrice);

  // Positive fundingRateApr → LONGS pay SHORTS; negative → SHORTS pay LONGS
  const secPerYear = 365 * 24 * 3600;
  const fundingDelta =
    dtSec > 0 ? dir * pos.notional * (fundingRateApr / 100) * (dtSec / secPerYear) : 0;
  const fundingPaid = pos.fundingPaid + fundingDelta;

  const rawEquity = pos.margin + unrealizedPnl - fundingPaid;
  const equity = Math.max(0, rawEquity);
  const pnlPct = pos.margin > 0 ? ((rawEquity - pos.margin) / pos.margin) * 100 : 0;
  const liqPrice = computeLiqPrice(pos.side, pos.entryPrice, pos.margin, pos.sizeSol, fundingPaid);
  const distanceToLiqPct = computeDistanceToLiqPct(pos.side, markPrice, liqPrice);

  return {
    ...pos,
    markPrice,
    unrealizedPnl,
    fundingPaid,
    equity,
    pnlPct,
    liqPrice,
    distanceToLiqPct,
    isZeroRealLossLikely: false,
  };
}

/**
 * Add rescued collateral arriving from the pm-AMM Rift straight into an open position,
 * immediately pushing its liquidation floor further away!
 */
export function topUpPositionMargin(pos: PerpPosition, addedMargin: number): PerpPosition {
  if (pos.liquidated || addedMargin <= 0) return pos;
  const newMargin = pos.margin + addedMargin;
  const liqPrice = computeLiqPrice(pos.side, pos.entryPrice, newMargin, pos.sizeSol, pos.fundingPaid);
  const rawEquity = newMargin + pos.unrealizedPnl - pos.fundingPaid;
  const equity = Math.max(0, rawEquity);
  const pnlPct = newMargin > 0 ? ((rawEquity - newMargin) / newMargin) * 100 : 0;
  const effectiveLev = Math.max(1, +(pos.notional / newMargin).toFixed(1));
  return {
    ...pos,
    margin: newMargin,
    leverage: effectiveLev,
    liqPrice,
    equity,
    pnlPct,
    distanceToLiqPct: computeDistanceToLiqPct(pos.side, pos.markPrice, liqPrice),
    rescuedMarginAdded: pos.rescuedMarginAdded + addedMargin,
  };
}

/** Project liquidation price if `addedMargin` were siphoned into `pos` right now */
export function projectTopUpLiqPrice(pos: PerpPosition | null, addedMargin: number): number | undefined {
  if (!pos || pos.liquidated || addedMargin <= 0) return undefined;
  return computeLiqPrice(
    pos.side,
    pos.entryPrice,
    pos.margin + addedMargin,
    pos.sizeSol,
    pos.fundingPaid
  );
}

/**
 * Strict Anti-Double-Siphon Free Margin Cap:
 *   extractable = max(0, min(m_w, E_w) - IM_w)
 * Ensures unrealized PnL can NEVER be siphoned into the opposite timeline!
 * (We also preserve a 10% leverage buffer so extraction itself never self-liquidates.)
 */
export function computePositionExtractable(pos: PerpPosition | null): number {
  if (!pos || pos.liquidated) return 0;
  const minRequiredMargin = pos.notional / MAX_LEVERAGE; // IM_w at max leverage ceiling
  const safeFloor = Math.max(minRequiredMargin, pos.maintenanceMargin * 1.65);
  const cappedCapital = Math.min(pos.margin, pos.equity);
  return Math.max(0, cappedCapital - safeFloor);
}

/** ADL-capped settlement payout when closing a position or collapsing an epoch */
export function computeAdlCappedPayout(
  pos: PerpPosition,
  houseVault: number
): { payout: number; houseVaultDelta: number; adlHaircut: number } {
  if (pos.liquidated) {
    return { payout: 0, houseVaultDelta: 0, adlHaircut: 0 };
  }
  const desiredPayout = Math.max(0, pos.equity);
  const maxAvailable = Math.max(0, pos.margin + houseVault);
  const payout = Math.min(desiredPayout, maxAvailable);
  const adlHaircut = Math.max(0, desiredPayout - payout);
  // If trader lost money (payout < margin), House vault gains (margin - payout)
  // If trader profited (payout > margin), House vault pays (payout - margin)
  const houseVaultDelta = pos.margin - payout;
  return { payout, houseVaultDelta, adlHaircut };
}

/**
 * Residual-equity clamped liquidation penalty:
 *   penalty = min(μ * notional, max(0, E_t))
 * Guarantees sharp price gaps never create phantom bad debt in the vault.
 */
export function computeLiquidationSettlement(pos: PerpPosition): {
  residualEquity: number;
  keeperFee: number;
  houseAbsorb: number;
} {
  const rawEq = pos.margin + pos.unrealizedPnl - pos.fundingPaid;
  const residualEquity = Math.max(0, rawEq);
  const targetPenalty = pos.notional * LIQ_PENALTY_RATIO;
  const clampedPenalty = Math.min(targetPenalty, residualEquity);
  const keeperFee = clampedPenalty * 0.25;
  const houseAbsorb = pos.margin - keeperFee; // remaining locked margin stays in house vault
  return { residualEquity, keeperFee, houseAbsorb: Math.max(0, houseAbsorb) };
}

/**
 * Compute steep skew-funding APR inside one conditional universe.
 * Positive = Longs pay Shorts; Negative = Shorts pay Longs.
 */
export function computeWorldFundingApr(longOi: number, shortOi: number): {
  apr: number;
  perHourBps: number;
  skew: number;
} {
  const total = longOi + shortOi;
  if (total <= 1e-6) return { apr: 0, perHourBps: 0, skew: 0 };
  const skew = Math.max(-1, Math.min(1, (longOi - shortOi) / total));
  const sign = skew >= 0 ? 1 : -1;
  const abs = Math.abs(skew);
  const apr = sign * (abs * MAX_SKEW_FUNDING_APR + abs * abs * SKEW_NONLINEAR_APR);
  // 8760 hours/yr -> convert % APR to bps/hr
  const perHourBps = (apr * 100) / 8760;
  return { apr, perHourBps, skew };
}

/**
 * Compute SCHISM's signature novel observable:
 *   Δr_f = r_{f,α} − r_{f,ω}  (Implied Correlation Premium!)
 * When traders crowd Long SOL in ALPHA (BTC>K) and Short SOL in OMEGA (BTC≤K),
 * r_{f,α} >> 0 and r_{f,ω} << 0 → Δr_f surges positive → high implied BTC–SOL correlation!
 */
export function computeCorrelationMetrics(
  alpha: Pick<WorldState, 'longOi' | 'shortOi' | 'fundingRateApr'>,
  omega: Pick<WorldState, 'longOi' | 'shortOi' | 'fundingRateApr'>
): CorrelationMetrics {
  const skewAlpha =
    alpha.longOi + alpha.shortOi > 0
      ? (alpha.longOi - alpha.shortOi) / (alpha.longOi + alpha.shortOi)
      : 0;
  const skewOmega =
    omega.longOi + omega.shortOi > 0
      ? (omega.longOi - omega.shortOi) / (omega.longOi + omega.shortOi)
      : 0;
  const fundingSpreadApr = alpha.fundingRateApr - omega.fundingRateApr;
  // Normalize with smooth tanh onto [-1, 1]
  const impliedCorr = Math.max(-0.99, Math.min(0.99, Math.tanh(fundingSpreadApr / 52)));

  let regimeLabel: CorrelationMetrics['regimeLabel'] = 'NEUTRAL';
  if (impliedCorr >= 0.55) regimeLabel = 'HIGH POSITIVE BETA';
  else if (impliedCorr >= 0.2) regimeLabel = 'MODERATE BETA';
  else if (impliedCorr <= -0.55) regimeLabel = 'INVERSE HEDGE';
  else if (impliedCorr <= -0.2) regimeLabel = 'DECOUPLED';

  return {
    fundingSpreadApr,
    impliedCorr,
    regimeLabel,
    skewAlpha,
    skewOmega,
  };
}

/**
 * Compute live complete-set solvency conservation proof for ProtocolDrawer.
 *
 * Exact double-entry conservation identity across ALL splits, merges, perps, liquidations,
 * dynamic pm-AMM decays, user siphons, and external arbitrageur rebalances:
 *   M === Supply(α) === Supply(ω)
 * where Supply(w) = houseVault_w + userFree_w + userLocked_w + npcActive_w
 *                 + riftReserve_w + riftEscrow_w + externalCirculating_w.
 */
export function computeSolvencyProof(params: {
  totalSplitUsdc: number;
  userSplitUsdc: number;
  npcSplitUsdc: number;
  extAlpha: number;
  extOmega: number;
  alpha: WorldState;
  omega: WorldState;
  rift: RiftPoolState;
}): SolvencyProof {
  const {
    totalSplitUsdc,
    userSplitUsdc,
    npcSplitUsdc,
    extAlpha,
    extOmega,
    alpha,
    omega,
    rift,
  } = params;

  const userAlphaClaim =
    alpha.freeMargin + (alpha.userPos && !alpha.userPos.liquidated ? alpha.userPos.margin : 0);
  const userOmegaClaim =
    omega.freeMargin + (omega.userPos && !omega.userPos.liquidated ? omega.userPos.margin : 0);

  const npcAlphaMargin = alpha.npcCapsules
    .filter((c) => !c.liquidated)
    .reduce((acc, c) => acc + c.margin, 0);
  const npcOmegaMargin = omega.npcCapsules
    .filter((c) => !c.liquidated)
    .reduce((acc, c) => acc + c.margin, 0);

  const alphaBackingUsdc =
    alpha.houseVault +
    userAlphaClaim +
    npcAlphaMargin +
    rift.reserveAlpha +
    rift.escrowAlpha +
    extAlpha;
  const omegaBackingUsdc =
    omega.houseVault +
    userOmegaClaim +
    npcOmegaMargin +
    rift.reserveOmega +
    rift.escrowOmega +
    extOmega;

  const residual = Math.abs(invariantResidual(rift.reserveAlpha, rift.reserveOmega, rift.lEff));
  const supplyDrift = Math.max(
    Math.abs(alphaBackingUsdc - totalSplitUsdc),
    Math.abs(omegaBackingUsdc - totalSplitUsdc)
  );
  const isSolvent =
    alpha.houseVault >= 0 &&
    omega.houseVault >= 0 &&
    supplyDrift < 0.05 &&
    residual < Math.max(0.05, rift.lEff * 1e-4);

  return {
    totalSplitUsdc,
    alphaBackingUsdc,
    omegaBackingUsdc,
    userSplitUsdc,
    npcSplitUsdc,
    riftInvariantResidual: residual,
    isSolvent,
  };
}
