/**
 * Exact Paradigm Dynamic pm-AMM Math Engine (Gaussian Invariant)
 *
 * Invariant: f(x, y; L) = (y - x) * Φ(z) + L * φ(z) - y = 0,  z = (y - x) / L
 * Marginal probability: P_ALPHA = Φ((y - x) / L_eff)
 * Dynamic liquidity:    L_eff(t) = L_0 * sqrt((T - t) / T)
 * Pool value:           V(P, L_eff) = L_eff * φ(Φ⁻¹(P))
 * Expected LVR rate:    E[dLVR_t] = V_0(P_0) / (2T) dt  (uniform in time!)
 *
 * Mirrors both PREDICT Spark (`GV1FM...`, I80F48) and SCHISM Anchor (`i128` 1e9) curves.
 */

import type { PmAmmCurvePoint, RiftPoolState, SiphonQuote, WorldId } from '../../types/protocol';

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const SQRT_2 = Math.SQRT2;
const Z_LIMIT = 6.0;
const MICRO = 1_000_000;

/** Late-epoch anti-stale-oracle fee window (mitigates 11–16s Devnet Pyth lag) */
export const LATE_FEE_WINDOW_SEC = 30;
export const LATE_FEE_MIN_BPS = 15;
export const LATE_FEE_MAX_BPS = 250;

/**
 * Convert PREDICT Spark I80F48 / Q80.48 fixed-point unsigned/signed bigint to JS number
 * without losing mantissa precision above 2^53.
 */
export function i80f48ToNumber(raw: bigint): number {
  const SHIFT = 48n;
  const SCALE = 1n << SHIFT;
  const intPart = raw / SCALE;
  const fracPart = raw % SCALE;
  return Number(intPart) + Number(fracPart) / 2 ** 48;
}

/** Standard normal PDF φ(z) */
export function phi(z: number): number {
  if (Math.abs(z) > 12) return 0;
  return Math.exp(-0.5 * z * z) * INV_SQRT_2PI;
}

/** High-accuracy error function (Abramowitz & Stegun 7.1.26, |err| < 1.5e-7) */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Standard normal CDF Φ(z) */
export function Phi(z: number): number {
  if (z <= -8.5) return 0;
  if (z >= 8.5) return 1;
  return 0.5 * (1 + erf(z / SQRT_2));
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) — Acklam's rational approximation (|err| < 1.15e-9).
 */
export function invPhi(pRaw: number): number {
  const p = Math.max(1e-7, Math.min(1 - 1e-7, pRaw));

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.383577518672690e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239e0;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838e0;
  const c4 = -2.549732539343734e0;
  const c5 = 4.374664141464968e0;
  const c6 = 2.938163982698783e0;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996e0;
  const d4 = 3.754408661907416e0;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

/** g(u) = u * Φ(u) + φ(u) — strictly increasing on ℝ, g'(u) = Φ(u) > 0 */
export function gaussianBase(u: number): number {
  return u * Phi(u) + phi(u);
}

/** h(u) = g(u) - u = φ(u) - u * Φ(-u) — strictly decreasing on ℝ, h'(u) = -Φ(-u) < 0 */
export function gaussianCoBase(u: number): number {
  return phi(u) - u * Phi(-u);
}

/** Exact reserves (x = ALPHA, y = OMEGA) lying on invariant at probability pAlpha and liquidity L */
export function reservesForProb(pAlpha: number, lEff: number): { x: number; y: number } {
  const clampedP = Math.max(0.005, Math.min(0.995, pAlpha));
  const u = Math.max(-Z_LIMIT, Math.min(Z_LIMIT, invPhi(clampedP)));
  const y = lEff * gaussianBase(u);
  const x = lEff * gaussianCoBase(u);
  return { x, y };
}

/** Evaluate invariant residual f(x, y; L) = (y - x)Φ(z) + Lφ(z) - y (0 when exact) */
export function invariantResidual(x: number, y: number, lEff: number): number {
  if (lEff <= 1e-12) return 0;
  const z = (y - x) / lEff;
  return (y - x) * Phi(z) + lEff * phi(z) - y;
}

/** Marginal probability P_ALPHA = Φ((y - x) / L_eff) */
export function spotProbAlpha(x: number, y: number, lEff: number): number {
  if (lEff <= 1e-9) return y >= x ? 0.99 : 0.01;
  const z = Math.max(-Z_LIMIT, Math.min(Z_LIMIT, (y - x) / lEff));
  return Math.max(0.01, Math.min(0.99, Phi(z)));
}

/** Dynamic pm-AMM liquidity L_eff(t) = L_0 * sqrt(max(tau, tauFloor) / T) */
export function dynamicL(l0: number, tauSec: number, totalDurationSec: number, tauFloorSec = 1): number {
  const T = Math.max(1, totalDurationSec);
  const tau = Math.max(tauFloorSec, Math.min(T, tauSec));
  return l0 * Math.sqrt(tau / T);
}

/** Pool mark-to-market value V(P, L) = L * φ(Φ⁻¹(P)) */
export function poolValue(pAlpha: number, lEff: number): number {
  const u = invPhi(Math.max(0.002, Math.min(0.998, pAlpha)));
  return lEff * phi(u);
}

/** Late-epoch anti-stale-oracle fee surge (0 bps normally — matching PREDICT YES<->NO 0% fee!) */
export function computeLateFeeBps(tauSec: number): number {
  if (tauSec >= LATE_FEE_WINDOW_SEC) return 0;
  const ratio = 1 - Math.max(0, tauSec) / LATE_FEE_WINDOW_SEC;
  // Convex quadratic ramp so final 10s aggressively defends LPs against 11-16s Devnet oracle lag
  return Math.round(LATE_FEE_MIN_BPS + (LATE_FEE_MAX_BPS - LATE_FEE_MIN_BPS) * ratio * ratio);
}

/** Round DOWN to 6-decimal micro-USDC (always trader-adverse for strict vault solvency) */
export function floorMicro(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value * MICRO) / MICRO;
}

/**
 * Solve gaussianBase(u) = target (target > 0) using Newton-Raphson + guaranteed bisection fallback.
 */
export function solveBase(target: number): number {
  const t = Math.max(1e-12, target);
  let lo = -18;
  let hi = Math.max(18, t + 4);
  // Warm start
  let u = t > 1 ? t : Math.max(-6, Math.min(6, (t - INV_SQRT_2PI) * 2));

  for (let i = 0; i < 10; i++) {
    const val = gaussianBase(u) - t;
    if (Math.abs(val) < 1e-12) return u;
    if (val < 0) lo = Math.max(lo, u);
    else hi = Math.min(hi, u);
    const deriv = Phi(u);
    if (deriv > 1e-8) {
      const next = u - val / deriv;
      if (next > lo && next < hi) {
        u = next;
        continue;
      }
    }
    u = 0.5 * (lo + hi);
  }
  for (let i = 0; i < 64; i++) {
    const mid = 0.5 * (lo + hi);
    if (gaussianBase(mid) < t) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * Solve gaussianCoBase(u) = target (target > 0) using symmetry coBase(u) = base(-u)!
 * Check: base(-u) = (-u)*Phi(-u) + phi(-u) = phi(u) - u*Phi(-u) = coBase(u). Exact!
 */
export function solveCoBase(target: number): number {
  return -solveBase(target);
}

/**
 * Create an initial dynamic Rift pool centered at `initialPAlpha`.
 * Default `l0 = 4200` gives crisp ~1.67k αUSDC + ~1.67k ωUSDC depth so user siphons
 * visibly shift P_ALPHA while keeping price impact clean and realistic.
 */
export function createRiftPool(
  l0: number,
  initialPAlpha: number,
  totalDurationSec: number
): RiftPoolState {
  const p = Math.max(0.05, Math.min(0.95, initialPAlpha));
  const { x, y } = reservesForProb(p, l0);
  const spotP = spotProbAlpha(x, y, l0);
  const lateFeeBps = computeLateFeeBps(totalDurationSec);
  const pool: RiftPoolState = {
    reserveAlpha: x,
    reserveOmega: y,
    escrowAlpha: 0,
    escrowOmega: 0,
    l0,
    lEff: l0,
    lEffRatio: 1,
    pAlpha: spotP,
    pOmega: 1 - spotP,
    tauMin: totalDurationSec / 60,
    tauSec: totalDurationSec,
    totalDurationSec,
    lateFeeBps,
    isLateWindow: lateFeeBps > 0,
    totalVolume: 0,
    swapCount: 0,
    lvrSavedUsd: 0,
    quoteAlphaPerOmega: 1,
    quoteOmegaPerAlpha: 1,
  };
  return refreshMarginalQuotes(pool);
}

/**
 * Accrue dynamic liquidity decay L_eff(t) = L_0 * sqrt(tau / T).
 * Scales active (x, y) by α = L_new / L_old and moves retired ((1-α)x, (1-α)y)
 * into (escrowAlpha, escrowOmega) — preserving spot P_ALPHA identically!
 */
export function accruePoolDecay(pool: RiftPoolState, newTauSec: number): RiftPoolState {
  const clampedTau = Math.max(0, Math.min(pool.totalDurationSec, newTauSec));
  const newLEff = dynamicL(pool.l0, clampedTau, pool.totalDurationSec, Math.max(0.5, pool.totalDurationSec * 0.015));
  const ratio = pool.lEff > 1e-9 ? Math.min(1, newLEff / pool.lEff) : 1;

  const newX = pool.reserveAlpha * ratio;
  const newY = pool.reserveOmega * ratio;
  const retiredX = Math.max(0, pool.reserveAlpha - newX);
  const retiredY = Math.max(0, pool.reserveOmega - newY);

  // Passive uniform-LVR advantage accrued while L_eff shrinks relative to static L_0 curve
  const dt = Math.max(0, pool.tauSec - clampedTau);
  const passiveLvrSaved = computePassiveLvrDelta(pool.l0, newLEff, pool.pAlpha, dt, pool.totalDurationSec);

  const lateFeeBps = computeLateFeeBps(clampedTau);
  const nextPAlpha = spotProbAlpha(newX, newY, newLEff);
  const next: RiftPoolState = {
    ...pool,
    reserveAlpha: newX,
    reserveOmega: newY,
    escrowAlpha: pool.escrowAlpha + retiredX,
    escrowOmega: pool.escrowOmega + retiredY,
    lEff: newLEff,
    lEffRatio: pool.l0 > 0 ? newLEff / pool.l0 : 0,
    pAlpha: nextPAlpha,
    pOmega: 1 - nextPAlpha,
    tauSec: clampedTau,
    tauMin: clampedTau / 60,
    lateFeeBps,
    isLateWindow: lateFeeBps > 0,
    lvrSavedUsd: pool.lvrSavedUsd + passiveLvrSaved,
  };
  return refreshMarginalQuotes(next);
}

/**
 * Second-order Paradigm §5/§8 LVR saved vs an equal-TVL static CPMM (x*y = k) on a swap.
 * Static CPMM concentrates excess liquidity at extremes and fails to shrink as √(T-t).
 */
export function computeSwapLvrSaved(
  l0: number,
  lEff: number,
  pBefore: number,
  pAfter: number
): number {
  const dp = Math.abs(pAfter - pBefore);
  if (dp < 1e-6 || lEff <= 0) return 0;
  const pMid = Math.max(0.02, Math.min(0.98, 0.5 * (pBefore + pAfter)));
  const z = invPhi(pMid);
  const phiZ = Math.max(0.02, phi(z));
  // Gaussian dynamic pm-AMM second-order arb loss vs unshrunk static L_0 curve & CPMM baseline
  const dynamicLoss = (lEff / (2 * phiZ)) * dp * dp;
  const staticGaussianLoss = (l0 / (2 * phiZ)) * dp * dp;
  // Equal-V0 static CPMM curvature penalty near boundary
  const cpmmFactor = 1 / (4 * pMid * (1 - pMid));
  const cpmmExtra = dynamicLoss * Math.max(0.18, (cpmmFactor - 1) * 0.65);
  return Math.max(0, staticGaussianLoss - dynamicLoss + cpmmExtra);
}

function computePassiveLvrDelta(
  l0: number,
  lEff: number,
  pAlpha: number,
  dtSec: number,
  totalDurationSec: number
): number {
  if (dtSec <= 0 || totalDurationSec <= 0) return 0;
  const vDyn = poolValue(pAlpha, lEff);
  const vStatic = poolValue(pAlpha, l0);
  // Dynamic uniform rate V_0 / (2T) vs static divergence V_static / (2 * tau)
  const savingsRatePerSec = Math.max(0, vStatic - vDyn) / (2 * totalDurationSec);
  return savingsRatePerSec * dtSec * 0.25;
}

/**
 * Quote a cross-timeline teleport swap (ALPHA -> OMEGA or OMEGA -> ALPHA) across the pm-AMM Rift.
 * Output is strictly floored to 6 decimals (against trader).
 */
export function quoteTeleport(
  pool: RiftPoolState,
  fromWorld: WorldId,
  amountIn: number
): SiphonQuote {
  const toWorld: WorldId = fromWorld === 'ALPHA' ? 'OMEGA' : 'ALPHA';
  if (!Number.isFinite(amountIn) || amountIn <= 0.000001) {
    return {
      fromWorld,
      toWorld,
      amountIn: 0,
      amountOut: 0,
      effectiveRate: fromWorld === 'ALPHA' ? pool.quoteOmegaPerAlpha : pool.quoteAlphaPerOmega,
      feeBps: pool.lateFeeBps,
      feeUsd: 0,
      priceImpactBps: 0,
      postPAlpha: pool.pAlpha,
      postPOmega: pool.pOmega,
      lvrSavedDelta: 0,
      canExecute: false,
      reason: 'Amount must be > 0',
    };
  }

  const feeBps = pool.lateFeeBps;
  const feeUsd = (amountIn * feeBps) / 10_000;
  const netIn = Math.max(0, amountIn - feeUsd);
  const L = Math.max(1e-6, pool.lEff);
  const x = pool.reserveAlpha;
  const y = pool.reserveOmega;

  let newX = x;
  let newY = y;
  let rawOut = 0;

  if (fromWorld === 'ALPHA') {
    newX = x + netIn;
    const uNext = solveCoBase(newX / L);
    newY = Math.max(0, newX + L * uNext);
    rawOut = Math.max(0, y - newY);
  } else {
    newY = y + netIn;
    const uNext = solveBase(newY / L);
    newX = Math.max(0, newY - L * uNext);
    rawOut = Math.max(0, x - newX);
  }

  // Strictly round output DOWN to preserve exact invariant solvency
  const amountOut = floorMicro(rawOut);
  const finalX = fromWorld === 'ALPHA' ? newX : x - amountOut;
  const finalY = fromWorld === 'ALPHA' ? y - amountOut : newY;

  const postPAlpha = spotProbAlpha(finalX, finalY, L);
  const postPOmega = 1 - postPAlpha;

  // Spot marginal rate before swap: d(omega)/d(alpha) = P_alpha / P_omega
  const spotRate =
    fromWorld === 'ALPHA'
      ? pool.pAlpha / Math.max(0.01, pool.pOmega)
      : pool.pOmega / Math.max(0.01, pool.pAlpha);
  const effectiveRate = amountIn > 0 ? amountOut / amountIn : 0;
  const priceImpactBps =
    spotRate > 0 ? Math.max(0, Math.round(((spotRate - effectiveRate) / spotRate) * 10_000)) : 0;

  const lvrSavedDelta = computeSwapLvrSaved(pool.l0, L, pool.pAlpha, postPAlpha);

  return {
    fromWorld,
    toWorld,
    amountIn,
    amountOut,
    effectiveRate,
    feeBps,
    feeUsd,
    priceImpactBps,
    postPAlpha,
    postPOmega,
    lvrSavedDelta,
    canExecute: amountOut > 0.0001,
    reason: amountOut > 0.0001 ? undefined : 'Insufficient Rift output',
  };
}

/** Execute a teleport swap on `pool` and return the updated pool state + quote. */
export function executeTeleportOnPool(
  pool: RiftPoolState,
  fromWorld: WorldId,
  amountIn: number
): { pool: RiftPoolState; quote: SiphonQuote } {
  const quote = quoteTeleport(pool, fromWorld, amountIn);
  if (!quote.canExecute) {
    return { pool, quote };
  }
  const newX =
    fromWorld === 'ALPHA' ? pool.reserveAlpha + (amountIn - quote.feeUsd) : pool.reserveAlpha - quote.amountOut;
  const newY =
    fromWorld === 'ALPHA' ? pool.reserveOmega - quote.amountOut : pool.reserveOmega + (amountIn - quote.feeUsd);
  // Park late-window fee into escrow so LPs capture anti-stale-oracle spread without breaking curve spot
  const nextEscrowA = fromWorld === 'ALPHA' ? pool.escrowAlpha + quote.feeUsd : pool.escrowAlpha;
  const nextEscrowO = fromWorld === 'OMEGA' ? pool.escrowOmega + quote.feeUsd : pool.escrowOmega;

  const pAlpha = spotProbAlpha(newX, newY, pool.lEff);
  const updated: RiftPoolState = {
    ...pool,
    reserveAlpha: newX,
    reserveOmega: newY,
    escrowAlpha: nextEscrowA,
    escrowOmega: nextEscrowO,
    pAlpha,
    pOmega: 1 - pAlpha,
    totalVolume: pool.totalVolume + amountIn,
    swapCount: pool.swapCount + 1,
    lvrSavedUsd: pool.lvrSavedUsd + quote.lvrSavedDelta,
  };
  return { pool: refreshMarginalQuotes(updated), quote };
}

/**
 * Re-anchor reserves onto a target oracle-implied probability `targetPAlpha`
 * via a simulated arbitrageur rebalancing trade (records exact LVR saved!).
 */
export function arbPoolTowardProb(
  pool: RiftPoolState,
  targetPAlpha: number,
  blendFactor = 0.22
): RiftPoolState {
  const clampedTarget = Math.max(0.04, Math.min(0.96, targetPAlpha));
  const nextP = pool.pAlpha + (clampedTarget - pool.pAlpha) * Math.max(0, Math.min(1, blendFactor));
  if (Math.abs(nextP - pool.pAlpha) < 0.0002) return pool;

  const { x, y } = reservesForProb(nextP, pool.lEff);
  const lvrDelta = computeSwapLvrSaved(pool.l0, pool.lEff, pool.pAlpha, nextP);
  const impliedVol = Math.abs(x - pool.reserveAlpha) + Math.abs(y - pool.reserveOmega);

  const next: RiftPoolState = {
    ...pool,
    reserveAlpha: x,
    reserveOmega: y,
    pAlpha: nextP,
    pOmega: 1 - nextP,
    totalVolume: pool.totalVolume + impliedVol * 0.25,
    lvrSavedUsd: pool.lvrSavedUsd + lvrDelta,
  };
  return refreshMarginalQuotes(next);
}

/** Compute intuitive 1-unit preview rates (using $10 chunk quote for realistic readout) */
function refreshMarginalQuotes(pool: RiftPoolState): RiftPoolState {
  const ref = Math.max(1, Math.min(10, pool.lEff * 0.01));
  const qAfromO = quoteTeleport(pool, 'OMEGA', ref);
  const qOfromA = quoteTeleport(pool, 'ALPHA', ref);
  return {
    ...pool,
    quoteAlphaPerOmega: qAfromO.effectiveRate || pool.pOmega / Math.max(0.01, pool.pAlpha),
    quoteOmegaPerAlpha: qOfromA.effectiveRate || pool.pAlpha / Math.max(0.01, pool.pOmega),
  };
}

/**
 * Compute fair Black-Scholes digital probability P(S_T > K) = Φ(ln(S/K) / (σ √τ)).
 * Used to smoothly drift Rift probability when BTC moves vs Strike K (or SOL vs ETH spread).
 */
export function digitalOptionProb(
  spot: number,
  strike: number,
  tauSec: number,
  annualizedVol = 0.62
): number {
  if (spot <= 0 || strike <= 0) return 0.5;
  const tauYears = Math.max(tauSec, 1.5) / (365 * 24 * 3600);
  const sigmaSqrtT = Math.max(0.0008, annualizedVol * Math.sqrt(tauYears));
  const d = Math.log(spot / strike) / sigmaSqrtT;
  return Math.max(0.03, Math.min(0.97, Phi(d)));
}

/** Digital probability for SOL 5m% > ETH 5m% relative performance gate */
export function raceGateProb(solPct: number, ethPct: number, tauSec: number): number {
  const spread = (solPct - ethPct) / 100; // e.g. +0.012 = +1.2%
  const tauFrac = Math.sqrt(Math.max(tauSec, 2) / 300);
  const denom = Math.max(0.002, 0.0085 * tauFrac);
  return Math.max(0.03, Math.min(0.97, Phi(spread / denom)));
}

/**
 * Generate smooth curve points `(x, y, pAlpha)` for the live interactive SVG proof chart
 * inside `ProtocolDrawer`.
 */
export function generateCurvePoints(lEff: number, numPoints = 64): PmAmmCurvePoint[] {
  const pts: PmAmmCurvePoint[] = [];
  const L = Math.max(1, lEff);
  const pMin = 0.04;
  const pMax = 0.96;
  const count = Math.max(8, numPoints);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const p = pMin + (pMax - pMin) * t;
    const { x, y } = reservesForProb(p, L);
    pts.push({ x, y, pAlpha: p });
  }
  return pts;
}

/**
 * Generate an equal-initial-value static CPMM (x * y = k) curve for visual overlay comparison.
 */
export function generateCpmmComparisonPoints(
  l0: number,
  maxReserve: number,
  numPoints = 48
): { x: number; y: number }[] {
  const mid = l0 * INV_SQRT_2PI; // matches pm-AMM at P = 0.5
  const k = mid * mid;
  const minX = Math.max(k / Math.max(maxReserve, mid * 1.1), mid * 0.14);
  const maxX = Math.min(maxReserve, mid * 2.6);
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < numPoints; i++) {
    const ratio = i / (numPoints - 1);
    const x = minX * Math.pow(maxX / minX, ratio);
    pts.push({ x, y: k / x });
  }
  return pts;
}
