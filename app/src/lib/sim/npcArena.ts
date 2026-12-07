/**
 * SCHISM: RIFT — Multi-Trader NPC Arena & Destructible Glass Liquidation Floor Engine
 *
 * Populates ALPHA and OMEGA with 16 opposing-skew traders so:
 *  - Solo judges immediately experience live Δr_f = r_{f,α} − r_{f,ω} implied correlation skew
 *  - Every glass liquidation floor (50×, 35×, 25×, 15×, 10×) carries real capsule clusters & $ at risk
 *  - Floor breaches cascade organically across the killfeed & trigger canvas glass-shatter VFX
 */

import type {
  CanvasEvent,
  GlassFloor,
  KillfeedEvent,
  NpcCapsule,
  PerpPosition,
  PerpSide,
  WorldId,
} from '../../types/protocol';
import {
  computeDistanceToLiqPct,
  computeLiqPrice,
  isPositionBreached,
} from '../math/perp';

export const FLOOR_LEVERAGES = [50, 35, 25, 15, 10] as const;

interface NpcRosterSeed {
  handle: string;
  avatarColor: string;
  world: WorldId;
  side: PerpSide;
  leverage: number;
  margin: number;
  entryOffsetPct: number; // tiny jitter around anchor price so capsules layer gracefully
}

const NPC_ROSTER: NpcRosterSeed[] = [
  // ALPHA (BTC > K) — consensus leans LONG SOL (creates positive r_{f,α}!)
  { handle: 'kaito.sol', avatarColor: '#38BDF8', world: 'ALPHA', side: 'LONG', leverage: 50, margin: 140, entryOffsetPct: 0.04 },
  { handle: 'jito_fox', avatarColor: '#22D3EE', world: 'ALPHA', side: 'LONG', leverage: 35, margin: 220, entryOffsetPct: -0.06 },
  { handle: 'phoenix_mm', avatarColor: '#67E8F9', world: 'ALPHA', side: 'LONG', leverage: 25, margin: 380, entryOffsetPct: 0.02 },
  { handle: 'tensor_ape', avatarColor: '#0EA5E9', world: 'ALPHA', side: 'LONG', leverage: 25, margin: 195, entryOffsetPct: -0.09 },
  { handle: 'aura.sol', avatarColor: '#34D399', world: 'ALPHA', side: 'LONG', leverage: 15, margin: 460, entryOffsetPct: 0.05 },
  { handle: 'kamino_lp', avatarColor: '#A5F3FC', world: 'ALPHA', side: 'LONG', leverage: 10, margin: 620, entryOffsetPct: 0.0 },
  { handle: '0xVega', avatarColor: '#F472B6', world: 'ALPHA', side: 'SHORT', leverage: 35, margin: 155, entryOffsetPct: 0.03 },
  { handle: 'zero_gamma', avatarColor: '#FB7185', world: 'ALPHA', side: 'SHORT', leverage: 15, margin: 240, entryOffsetPct: -0.04 },

  // OMEGA (BTC ≤ K) — consensus leans SHORT SOL (creates negative r_{f,ω} → huge Δr_f spread!)
  { handle: 'drift_ghost', avatarColor: '#FB7185', world: 'OMEGA', side: 'SHORT', leverage: 50, margin: 165, entryOffsetPct: -0.02 },
  { handle: 'mev_ronin', avatarColor: '#F43F5E', world: 'OMEGA', side: 'SHORT', leverage: 35, margin: 260, entryOffsetPct: 0.05 },
  { handle: 'pyth_viper', avatarColor: '#EC4899', world: 'OMEGA', side: 'SHORT', leverage: 25, margin: 420, entryOffsetPct: -0.03 },
  { handle: 'sol_delta', avatarColor: '#FF2E7E', world: 'OMEGA', side: 'SHORT', leverage: 25, margin: 210, entryOffsetPct: 0.07 },
  { handle: 'spark_mm', avatarColor: '#FB923C', world: 'OMEGA', side: 'SHORT', leverage: 15, margin: 490, entryOffsetPct: -0.04 },
  { handle: 'helius_arb', avatarColor: '#FDA4AF', world: 'OMEGA', side: 'SHORT', leverage: 10, margin: 580, entryOffsetPct: 0.0 },
  { handle: 'zeta_whale', avatarColor: '#38BDF8', world: 'OMEGA', side: 'LONG', leverage: 35, margin: 145, entryOffsetPct: -0.05 },
  { handle: 'wormhole.sol', avatarColor: '#2DD4BF', world: 'OMEGA', side: 'LONG', leverage: 15, margin: 230, entryOffsetPct: 0.04 },
];

const EXTRA_HANDLES = [
  'firedancer.sol',
  'backpack_kid',
  'mngo_vet',
  'orca_tide',
  'margin_zen',
  'sanctum_lst',
  'jupiter_jlp',
  'flash_perp',
];

let uidCounter = 1;
function nextUid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`;
}

export function createInitialNpcCapsules(
  anchorSolPrice: number,
  world: WorldId
): NpcCapsule[] {
  return NPC_ROSTER.filter((r) => r.world === world).map((seed, idx) => {
    const entryPrice = anchorSolPrice * (1 + seed.entryOffsetPct / 100);
    const sizeSol = (seed.margin * seed.leverage) / Math.max(0.01, entryPrice);
    const liqPrice = computeLiqPrice(seed.side, entryPrice, seed.margin, sizeSol, 0);
    return {
      id: `npc-${world.toLowerCase()}-${idx + 1}`,
      handle: seed.handle,
      avatarColor: seed.avatarColor,
      world,
      side: seed.side,
      leverage: seed.leverage,
      margin: seed.margin,
      entryPrice,
      liqPrice,
      equity: seed.margin,
      pnlPct: 0,
      liquidated: false,
      distanceToLiqPct: computeDistanceToLiqPct(seed.side, anchorSolPrice, liqPrice),
    };
  });
}

/** Build structured glass liquidation floor ladder for one world */
export function buildGlassFloors(
  world: WorldId,
  anchorSolPrice: number,
  markSolPrice: number,
  capsules: NpcCapsule[],
  userPos: PerpPosition | null,
  prevFloors: GlassFloor[] = []
): GlassFloor[] {
  const prevById = new Map(prevFloors.map((f) => [f.id, f]));
  const floors: GlassFloor[] = [];

  for (const side of ['SHORT', 'LONG'] as PerpSide[]) {
    for (const lev of FLOOR_LEVERAGES) {
      const id = `${world}-${side}-${lev}`;
      const sizeRef = lev / Math.max(0.01, anchorSolPrice);
      const levelPrice = computeLiqPrice(side, anchorSolPrice, 1, sizeRef, 0);

      const matchingNpcs = capsules.filter(
        (c) => !c.liquidated && c.side === side && c.leverage === lev
      );
      let totalMarginAtRisk = matchingNpcs.reduce((sum, c) => sum + c.margin, 0);
      let capsuleCount = matchingNpcs.length;

      // Baseline house/LP resting orders so every glass tier is visibly engineered
      const ambientMargin = lev === 25 ? 180 : lev === 15 ? 240 : lev === 10 ? 310 : lev === 35 ? 130 : 95;
      if (capsuleCount === 0) {
        totalMarginAtRisk = ambientMargin;
      }

      const prev = prevById.get(id);
      const breachedNow = isPositionBreached(side, markSolPrice, levelPrice);
      const shattered = Boolean(prev?.shattered || breachedNow);
      const shatteredAtMs = prev?.shatteredAtMs ?? (breachedNow ? Date.now() : undefined);

      // Compute stress fracture percentage (0 → 1 as price closes within 2.4% or 45% of tier range)
      const distPct = computeDistanceToLiqPct(side, markSolPrice, levelPrice);
      const tierSpanPct = Math.abs((levelPrice - anchorSolPrice) / Math.max(0.01, anchorSolPrice)) * 100;
      const crackThreshold = Math.max(0.9, Math.min(2.6, tierSpanPct * 0.65));
      const crackedPct = shattered
        ? 1
        : distPct >= crackThreshold
          ? 0
          : Math.pow(1 - distPct / crackThreshold, 1.35);

      floors.push({
        id,
        world,
        side,
        levelPrice,
        leverage: lev,
        leverageLabel: `${lev}×`,
        totalMarginAtRisk: shattered ? 0 : Math.round(totalMarginAtRisk),
        capsuleCount: shattered ? 0 : capsuleCount,
        crackedPct: Math.max(0, Math.min(1, crackedPct)),
        shattered,
        shatteredAtMs,
        isUserFloor: false,
      });
    }
  }

  // Inject crisp hero floor for user's open position so canvas highlights exact rescue movement!
  if (userPos && !userPos.liquidated) {
    const distPct = computeDistanceToLiqPct(userPos.side, markSolPrice, userPos.liqPrice);
    const crackedPct = distPct >= 2.2 ? 0 : Math.pow(1 - distPct / 2.2, 1.3);
    floors.push({
      id: `${world}-USER`,
      world,
      side: userPos.side,
      levelPrice: userPos.liqPrice,
      leverage: userPos.leverage,
      leverageLabel: `YOU ${userPos.leverage}×`,
      totalMarginAtRisk: +userPos.margin.toFixed(2),
      capsuleCount: 1,
      crackedPct: Math.max(0, Math.min(1, crackedPct)),
      shattered: false,
      isUserFloor: true,
    });
  }

  // Sort high price → low price for consistent vertical rendering
  floors.sort((a, b) => b.levelPrice - a.levelPrice);
  return floors;
}

/** Update NPC capsules against new mark price and collect newly liquidated events */
export function stepNpcCapsules(params: {
  world: WorldId;
  capsules: NpcCapsule[];
  markSolPrice: number;
  otherWorldProb: number;
  nowMs: number;
}): {
  capsules: NpcCapsule[];
  liquidatedCount: number;
  liquidatedMargin: number;
  canvasEvents: CanvasEvent[];
  killfeedEvents: KillfeedEvent[];
} {
  const { world, capsules, markSolPrice, otherWorldProb, nowMs } = params;
  let liquidatedCount = 0;
  let liquidatedMargin = 0;
  const canvasEvents: CanvasEvent[] = [];
  const killfeedEvents: KillfeedEvent[] = [];

  const next = capsules.map((c) => {
    if (c.liquidated) return c;
    const dir = c.side === 'LONG' ? 1 : -1;
    const sizeSol = (c.margin * c.leverage) / Math.max(0.01, c.entryPrice);
    const pnl = dir * sizeSol * (markSolPrice - c.entryPrice);
    const equity = Math.max(0, c.margin + pnl);
    const pnlPct = c.margin > 0 ? (pnl / c.margin) * 100 : 0;

    if (isPositionBreached(c.side, markSolPrice, c.liqPrice)) {
      liquidatedCount += 1;
      liquidatedMargin += c.margin;
      canvasEvents.push({
        type: 'LIQUIDATION_SHATTER',
        id: nextUid('shatter'),
        timestamp: nowMs,
        world,
        side: c.side,
        levelPrice: c.liqPrice,
        leverageLabel: `${c.leverage}×`,
        isUser: false,
        handle: c.handle,
        marginLost: c.margin,
        otherWorldProb,
      });
      killfeedEvents.push({
        id: nextUid('kf'),
        timestamp: nowMs,
        kind: 'LIQ',
        world,
        handle: c.handle,
        summary: `${c.leverage}× ${c.side} shattered @ $${c.liqPrice.toFixed(2)}`,
        amountUsd: c.margin,
        leverage: c.leverage,
      });
      return {
        ...c,
        equity: 0,
        pnlPct: -100,
        liquidated: true,
        liquidatedAtMs: nowMs,
        distanceToLiqPct: 0,
      };
    }

    return {
      ...c,
      equity,
      pnlPct,
      distanceToLiqPct: computeDistanceToLiqPct(c.side, markSolPrice, c.liqPrice),
    };
  });

  return { capsules: next, liquidatedCount, liquidatedMargin, canvasEvents, killfeedEvents };
}

/** Detect ambient floor shatters (even when no specific NPC sat on that glass tier) */
export function detectNewlyShatteredFloors(
  prevFloors: GlassFloor[],
  nextFloors: GlassFloor[],
  otherWorldProb: number,
  nowMs: number
): CanvasEvent[] {
  const prevMap = new Map(prevFloors.map((f) => [f.id, f]));
  const events: CanvasEvent[] = [];
  for (const f of nextFloors) {
    if (f.isUserFloor) continue;
    const prev = prevMap.get(f.id);
    if (f.shattered && prev && !prev.shattered && prev.capsuleCount === 0) {
      events.push({
        type: 'LIQUIDATION_SHATTER',
        id: nextUid('floor-shatter'),
        timestamp: nowMs,
        world: f.world,
        side: f.side,
        levelPrice: f.levelPrice,
        leverageLabel: f.leverageLabel,
        isUser: false,
        marginLost: prev.totalMarginAtRisk,
        otherWorldProb,
      });
    }
  }
  return events;
}

/** Compute total NPC open interest (long & short) in a world */
export function computeNpcOpenInterest(capsules: NpcCapsule[]): {
  longOi: number;
  shortOi: number;
  activeMargin: number;
} {
  let longOi = 0;
  let shortOi = 0;
  let activeMargin = 0;
  for (const c of capsules) {
    if (c.liquidated) continue;
    const notional = c.margin * c.leverage;
    if (c.side === 'LONG') longOi += notional;
    else shortOi += notional;
    activeMargin += c.margin;
  }
  return { longOi, shortOi, activeMargin };
}

/**
 * Spawn an occasional replacement NPC trader so the towers & Δr_f skew evolve dynamically.
 * Deterministic enough to keep clean visuals while feeling genuinely live.
 */
export function maybeSpawnNpcActivity(params: {
  alphaCapsules: NpcCapsule[];
  omegaCapsules: NpcCapsule[];
  markSolPrice: number;
  pAlpha: number;
  tickCount: number;
  nowMs: number;
}): {
  spawned?: { world: WorldId; capsule: NpcCapsule; killfeed: KillfeedEvent; canvasEvent: CanvasEvent };
  npcSiphon?: { fromWorld: WorldId; amountIn: number; handle: string };
} {
  const { alphaCapsules, omegaCapsules, markSolPrice, pAlpha, tickCount, nowMs } = params;

  // Alternate between spawning a fresh trader (if someone was liquidated) and small Rift arb siphon
  const roll = (tickCount * 7 + 3) % 10;
  if (roll < 5) {
    const world: WorldId = roll % 2 === 0 ? 'ALPHA' : 'OMEGA';
    const list = world === 'ALPHA' ? alphaCapsules : omegaCapsules;
    const deadCount = list.filter((c) => c.liquidated).length;
    if (deadCount > 0 && list.filter((c) => !c.liquidated).length < 9) {
      const handle = EXTRA_HANDLES[tickCount % EXTRA_HANDLES.length];
      // Preserve slight positive beta skew while mixing contrarians
      const side: PerpSide =
        world === 'ALPHA' ? (tickCount % 3 === 0 ? 'SHORT' : 'LONG') : tickCount % 3 === 0 ? 'LONG' : 'SHORT';
      const lev = [15, 25, 35][tickCount % 3];
      const margin = 120 + ((tickCount * 45) % 210);
      const sizeSol = (margin * lev) / Math.max(0.01, markSolPrice);
      const liqPrice = computeLiqPrice(side, markSolPrice, margin, sizeSol, 0);
      const capsule: NpcCapsule = {
        id: nextUid(`npc-${world.toLowerCase()}`),
        handle,
        avatarColor: world === 'ALPHA' ? '#38BDF8' : '#FB7185',
        world,
        side,
        leverage: lev,
        margin,
        entryPrice: markSolPrice,
        liqPrice,
        equity: margin,
        pnlPct: 0,
        liquidated: false,
        distanceToLiqPct: computeDistanceToLiqPct(side, markSolPrice, liqPrice),
      };
      return {
        spawned: {
          world,
          capsule,
          killfeed: {
            id: nextUid('kf'),
            timestamp: nowMs,
            kind: 'OPEN',
            world,
            handle,
            summary: `opened ${lev}× ${side} $${margin}`,
            amountUsd: margin,
            leverage: lev,
          },
          canvasEvent: {
            type: 'CAPSULE_LAUNCH',
            id: nextUid('launch'),
            timestamp: nowMs,
            world,
            side,
            leverage: lev,
            margin,
            entryPrice: markSolPrice,
            liqPrice,
            isUser: false,
            handle,
          },
        },
      };
    }
  }

  // Otherwise simulate a lively NPC Rift teleport moving margin toward the rising timeline
  const fromWorld: WorldId = pAlpha >= 0.5 ? 'OMEGA' : 'ALPHA';
  const amountIn = 18 + ((tickCount * 13) % 44);
  const handle = NPC_ROSTER[tickCount % NPC_ROSTER.length].handle;
  return {
    npcSiphon: { fromWorld, amountIn, handle },
  };
}
