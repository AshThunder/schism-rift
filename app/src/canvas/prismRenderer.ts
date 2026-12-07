/**
 * SCHISM: RIFT — 60fps Orchestrated Canvas 2D Prism Arena Renderer
 * Art Direction: Precision Quantum Observatory x Bloomberg-for-Gods x Wipeout OLED
 * ZERO React re-renders per frame; strictly reads mutable FrameSnapshot via rAF.
 */

import type {
  CanvasEvent,
  FrameSnapshot,
  GlassFloor,
  HoverTarget,
  NpcCapsule,
  PerpPosition,
  SiphonDirection,
  WorldId,
  WorldState,
} from '../types/protocol';
import {
  buildBlueprintGridCanvas,
  getFloorCrackTree,
  getShatteredStubProfile,
  hashString,
  traceChamferRect,
  traceSmoothSpline,
} from './glassGeometry';
import {
  FONTS,
  PALETTE,
  SAFE_ZONES,
  clamp,
  lerp,
  rgba,
  smoothstep,
  stepSpring,
  worldTheme,
} from './palette';
import { ParticleSystem } from './particles';
import { soundEngine } from '../audio/soundEngine';

interface PaneBounds {
  paneX0: number;
  paneX1: number;
  paneW: number;
  slabX0: number;
  slabX1: number;
  slabW: number;
  axisX: number;
  showAxis: boolean;
  compact: boolean;
}

interface FloorHitBox {
  world: WorldId;
  floor: GlassFloor;
  x0: number;
  x1: number;
  y: number;
}

interface CapsuleHitBox {
  world: WorldId;
  isUser: boolean;
  id: string;
  handle: string;
  side: 'LONG' | 'SHORT';
  leverage: number;
  margin: number;
  entryPrice: number;
  liqPrice: number;
  pnlPct: number;
  distanceToLiqPct: number;
  liquidated: boolean;
  x: number;
  y: number;
  radius: number;
}

interface LiqPushTrail {
  world: WorldId;
  oldPrice: number;
  newPrice: number;
  age: number;
  life: number;
}

function formatPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '$0.00';
  if (p >= 10000) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (p >= 1000) return `$${p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  return `$${p.toFixed(2)}`;
}

function formatCompactUsd(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  if (abs >= 100) return `$${v.toFixed(0)}`;
  return `$${v.toFixed(1)}`;
}

function formatSignedPct(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '0.00%';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export interface PrismRendererCallbacks {
  onHoverItem?: (target: HoverTarget | null) => void;
  onFloorClick?: (world: WorldId, floor: GlassFloor) => void;
  enableAudioCues?: boolean;
}

export class PrismRenderer {
  private width = 1;
  private height = 1;
  private dpr = 1;
  private reducedMotion = false;

  private gridCanvas: HTMLCanvasElement | null = null;
  private readonly particles = new ParticleSystem();
  private callbacks: PrismRendererCallbacks;

  // Dynamic spring & camera state
  private elapsed = 0;
  private xRiftRatio = 0.5;
  private xRiftVel = 0;
  private viewMinPrice = 0;
  private viewMaxPrice = 0;
  private priceRangeInitialized = false;
  private lastEpochNumber = -1;

  // Kinesthetic feel: hitstop & camera trauma shake
  private hitstopTimer = 0;
  private trauma = 0;

  // Siphon beam state
  private siphonStrength = 0;
  private siphonHoldover = 0;
  private siphonDir: SiphonDirection = 'TO_ALPHA';
  private siphonPacketAccum = 0;
  private riftMoteAccum = 0;
  private ashAccum = 0;
  private intakeFlare: Record<WorldId, number> = { ALPHA: 0, OMEGA: 0 };
  private liqPushTrails: LiqPushTrail[] = [];

  // Collapse finale state
  private singularityTimer = 0;
  private lastCountdownSec = 99;
  private collapseBurstFired = false;

  // Cached capsule screen anchors (for siphon beam targeting)
  private userCapsuleAnchor: Record<WorldId, { x: number; y: number; active: boolean }> = {
    ALPHA: { x: 0, y: 0, active: false },
    OMEGA: { x: 0, y: 0, active: false },
  };

  // Interactive pointer hit-testing
  private pointerX = -9999;
  private pointerY = -9999;
  private pointerInside = false;
  private hoveredTarget: HoverTarget | null = null;
  private lastEmittedHoverKey = '';
  private floorHits: FloorHitBox[] = [];
  private capsuleHits: CapsuleHitBox[] = [];

  // Reusable scratch points array for spline tracing
  private splinePts: Array<{ x: number; y: number }> = [];

  // Fallback edge tracking if liquidated state appears without an event
  private prevUserLiq: Record<WorldId, boolean> = { ALPHA: false, OMEGA: false };
  private prevUserLiqPrice: Record<WorldId, number> = { ALPHA: 0, OMEGA: 0 };

  constructor(callbacks: PrismRendererCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: PrismRendererCallbacks): void {
    this.callbacks = callbacks;
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public resize(width: number, height: number, dpr: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safeDpr = clamp(dpr || 1, 1, 2); // Perf guardrail: cap DPR at 2

    if (safeW === this.width && safeH === this.height && safeDpr === this.dpr && this.gridCanvas) {
      return;
    }

    this.width = safeW;
    this.height = safeH;
    this.dpr = safeDpr;
    this.gridCanvas = buildBlueprintGridCanvas(safeW, safeH, safeDpr);
  }

  public setPointer(x: number, y: number, inside: boolean): boolean {
    this.pointerX = x;
    this.pointerY = y;
    this.pointerInside = inside;
    if (!inside) {
      this.hoveredTarget = null;
      this.emitHoverIfChanged(null, '');
      return false;
    }
    this.updateHoverHitTest();
    return this.hoveredTarget !== null;
  }

  public handleClick(x: number, y: number): void {
    this.pointerX = x;
    this.pointerY = y;
    this.pointerInside = true;
    this.updateHoverHitTest();
    const target = this.hoveredTarget;
    if (target && target.kind === 'floor' && !target.floor.shattered) {
      if (this.callbacks.enableAudioCues !== false) {
        soundEngine.playClick();
      }
      this.callbacks.onFloorClick?.(target.world, target.floor);
    }
  }

  public hasInteractiveHover(): boolean {
    return this.hoveredTarget !== null;
  }

  public dispose(): void {
    this.gridCanvas = null;
    this.particles.clearAll();
    this.floorHits.length = 0;
    this.capsuleHits.length = 0;
  }

  private addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  private getTowerVerticalBounds(): { topY: number; bottomY: number; gateY: number } {
    const isShort = this.height < 560;
    const isMobile = this.width < 640;
    // Clears top-left/right 92px world plates + top-center 48px quick-start pill + Event Gate delta badge
    const gateY = isMobile ? 114 : isShort ? 60 : 63;
    const topY = isMobile ? 132 : isShort ? 106 : 114;
    const bottomY = Math.max(topY + 120, this.height - (isMobile ? 76 : 82));
    return { topY, bottomY, gateY };
  }

  private getPaneBounds(world: WorldId, xRift: number): PaneBounds {
    const isMobile = this.width < 640;
    const sidePad = isMobile ? 8 : SAFE_ZONES.side;
    const axisW = isMobile ? 0 : this.width < 920 ? 52 : SAFE_ZONES.axisWidth;
    const riftPad = isMobile ? 10 : SAFE_ZONES.riftWallPad;

    if (world === 'ALPHA') {
      const paneX0 = 0;
      const paneX1 = xRift;
      const paneW = Math.max(0, paneX1 - paneX0);
      const showAxis = !isMobile && paneW > 180;
      const slabX0 = sidePad + (showAxis ? axisW : 6);
      const slabX1 = Math.max(slabX0, paneX1 - riftPad);
      const slabW = Math.max(0, slabX1 - slabX0);
      return {
        paneX0,
        paneX1,
        paneW,
        slabX0,
        slabX1,
        slabW,
        axisX: sidePad + axisW - 6,
        showAxis,
        compact: slabW < 185,
      };
    } else {
      const paneX0 = xRift;
      const paneX1 = this.width;
      const paneW = Math.max(0, paneX1 - paneX0);
      const showAxis = !isMobile && paneW > 180;
      const slabX0 = paneX0 + riftPad;
      const slabX1 = Math.max(slabX0, this.width - sidePad - (showAxis ? axisW : 6));
      const slabW = Math.max(0, slabX1 - slabX0);
      return {
        paneX0,
        paneX1,
        paneW,
        slabX0,
        slabX1,
        slabW,
        axisX: this.width - sidePad - axisW + 6,
        showAxis,
        compact: slabW < 185,
      };
    }
  }

  private updatePriceRange(snap: FrameSnapshot, dt: number): void {
    const spot = snap.solPrice > 0 ? snap.solPrice : 150;
    let lo = spot * 0.962;
    let hi = spot * 1.038;

    const consider = (p: number, maxRelDist: number) => {
      if (!Number.isFinite(p) || p <= 0) return;
      if (Math.abs(p - spot) / spot > maxRelDist) return;
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    };

    consider(snap.solStartPrice, 0.12);

    // Recent sparkline extremes
    const hist = snap.solHistory;
    const startIdx = Math.max(0, hist.length - 90);
    for (let i = startIdx; i < hist.length; i++) {
      consider(hist[i].price, 0.12);
    }

    // Active glass liquidation floors (bounded to keep tower legible)
    for (const f of snap.alpha.floors) {
      consider(f.levelPrice, 0.115);
    }
    for (const f of snap.omega.floors) {
      consider(f.levelPrice, 0.115);
    }

    // User open positions get slightly wider inclusion so hero liq beams stay on-screen
    for (const pos of [snap.alpha.userPos, snap.omega.userPos]) {
      if (pos && !pos.liquidated) {
        consider(pos.entryPrice, 0.14);
        consider(pos.liqPrice, 0.14);
      }
    }

    const span = Math.max(spot * 0.045, hi - lo);
    const pad = span * 0.14;
    const targetMin = Math.max(0.01, lo - pad);
    const targetMax = hi + pad;

    if (!this.priceRangeInitialized) {
      this.viewMinPrice = targetMin;
      this.viewMaxPrice = targetMax;
      this.priceRangeInitialized = true;
    } else {
      const k = 1 - Math.exp(-dt * 4.5);
      this.viewMinPrice = lerp(this.viewMinPrice, targetMin, k);
      this.viewMaxPrice = lerp(this.viewMaxPrice, targetMax, k);
    }
  }

  private priceToY(price: number, topY: number, bottomY: number): number {
    const span = Math.max(0.0001, this.viewMaxPrice - this.viewMinPrice);
    const norm = (price - this.viewMinPrice) / span;
    return bottomY - norm * (bottomY - topY);
  }

  private resetForNewEpoch(epochNumber: number): void {
    this.lastEpochNumber = epochNumber;
    this.priceRangeInitialized = false;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.siphonHoldover = 0;
    this.singularityTimer = 0;
    this.collapseBurstFired = false;
    this.lastCountdownSec = 99;
    this.liqPushTrails.length = 0;
    this.prevUserLiq.ALPHA = false;
    this.prevUserLiq.OMEGA = false;
    this.prevUserLiqPrice.ALPHA = 0;
    this.prevUserLiqPrice.OMEGA = 0;
    this.particles.clearAll();
  }

  private consumeEvents(
    events: CanvasEvent[],
    snap: FrameSnapshot,
    xRift: number,
    topY: number,
    bottomY: number
  ): void {
    const audioOn = this.callbacks.enableAudioCues !== false;
    while (events.length > 0) {
      const ev = events.shift()!;
      switch (ev.type) {
        case 'LIQUIDATION_SHATTER': {
          const pane = this.getPaneBounds(ev.world, xRift);
          const y = clamp(this.priceToY(ev.levelPrice, topY, bottomY), topY, bottomY);
          const impactDirY = ev.side === 'SHORT' ? -1 : 1;
          this.particles.spawnGlassShatter(
            ev.world,
            pane.slabX0,
            pane.slabX1,
            y,
            ev.isUser,
            impactDirY
          );

          if (ev.isUser) {
            // Iconic 60ms micro-hitstop freeze-frame + visceral shake + architectural stamp
            if (!this.reducedMotion) {
              this.hitstopTimer = 0.06;
            }
            this.addTrauma(0.82);
            this.particles.triggerStamp(
              ev.world,
              ev.otherWorldProb,
              ev.leverageLabel,
              ev.marginLost,
              false
            );
            this.prevUserLiq[ev.world] = true;
            if (audioOn) soundEngine.playGlassShatter(true);
          } else {
            this.addTrauma(0.24);
            // Suppress NPC breach pill while user's hero liquidation stamp is centered in this pane
            const stamp = this.particles.stamps[ev.world];
            const heroStampShowing = stamp.active && stamp.age < stamp.holdSec;
            if (!heroStampShowing) {
              const theme = worldTheme(ev.world);
              const callX =
                ev.world === 'ALPHA'
                  ? pane.slabX0 + Math.min(pane.slabW * 0.34, 150)
                  : pane.slabX1 - Math.min(pane.slabW * 0.34, 150);
              this.particles.spawnCallout(
                callX,
                clamp(y - 18, topY + 24, bottomY - 24),
                `BREACHED ${ev.leverageLabel}`,
                theme.rgb,
                {
                  subtext: ev.handle
                    ? `${ev.handle} · ${formatCompactUsd(ev.marginLost)}`
                    : formatCompactUsd(ev.marginLost),
                  world: ev.world,
                  life: 1.15,
                  scale: 0.9,
                  vy: -14,
                  coalesceKey: `breach:${ev.world}`,
                }
              );
            }
            if (audioOn) {
              if (ev.marginLost >= 2500) soundEngine.playGlassShatter(false);
              else soundEngine.playNpcLiq();
            }
          }
          break;
        }

        case 'SIPHON_PULSE': {
          const dir: SiphonDirection = ev.toWorld === 'ALPHA' ? 'TO_ALPHA' : 'TO_OMEGA';
          if (ev.isUser || ev.isAuto) {
            this.siphonDir = dir;
            this.siphonHoldover = 0.62;
            this.intakeFlare[ev.toWorld] = 1.0;
          }

          const targetTheme = worldTheme(ev.toWorld);
          const targetPane = this.getPaneBounds(ev.toWorld, xRift);
          const srcAnchor = this.getSiphonEndpoint(ev.fromWorld, xRift, topY, bottomY);
          const dstAnchor = this.getSiphonEndpoint(ev.toWorld, xRift, topY, bottomY);
          const throatY = lerp(srcAnchor.y, dstAnchor.y, 0.5);

          // Burst of glowing Bezier plasma packets across the Rift
          const pktCount = ev.isUser ? 7 : 3;
          for (let i = 0; i < pktCount; i++) {
            const spread = (i - (pktCount - 1) * 0.5) * 14;
            this.particles.spawnSiphonPacket(
              srcAnchor.x,
              srcAnchor.y + spread * 0.35,
              lerp(srcAnchor.x, xRift, 0.55),
              throatY + spread,
              lerp(xRift, dstAnchor.x, 0.45),
              throatY - spread * 0.6,
              dstAnchor.x,
              dstAnchor.y,
              ev.isAuto ? PALETTE.goldRgb : targetTheme.rgb,
              0.24 + i * 0.035,
              ev.isUser ? 3.4 : 2.1
            );
          }

          this.particles.spawnRing(xRift, throatY, 5, ev.isUser ? 44 : 24, 0.32, targetTheme.rgb, 0.85);
          if (ev.isUser) {
            this.particles.spawnRing(dstAnchor.x, dstAnchor.y, 10, 52, 0.38, targetTheme.rgb, 0.9);
            const sym = ev.toWorld === 'ALPHA' ? 'αUSDC' : 'ωUSDC';
            // Single coalesced pill sitting strictly ABOVE the YOU capsule so it never buries the PnL tag
            const siphonLabelY = clamp(dstAnchor.y - 56, topY + 22, bottomY - 56);
            this.particles.spawnCallout(
              dstAnchor.x,
              siphonLabelY,
              `+${ev.amountOut.toFixed(1)} ${sym}`,
              targetTheme.rgb,
              {
                subtext: ev.isAuto ? 'AUTO SIPHON RESCUE' : 'RIFT MARGIN INJECTED',
                world: ev.toWorld,
                life: 1.35,
                vy: -8,
                coalesceKey: `siphon:${ev.toWorld}`,
                accumDelta: ev.amountOut,
                formatAccum: (tot) => `+${tot.toFixed(1)} ${sym}`,
              }
            );

            if (ev.newLiqPrice && ev.newLiqPrice > 0) {
              const targetPos = ev.toWorld === 'ALPHA' ? snap.alpha.userPos : snap.omega.userPos;
              const arrow = targetPos?.side === 'SHORT' ? '↑' : '↓';
              const prevRecorded = this.prevUserLiqPrice[ev.toWorld];
              const fallbackDelta = targetPos?.side === 'SHORT' ? -snap.solPrice * 0.008 : snap.solPrice * 0.008;
              const oldPrice =
                prevRecorded > 0 && Math.abs(prevRecorded - ev.newLiqPrice) > 0.01
                  ? prevRecorded
                  : ev.newLiqPrice + fallbackDelta;
              const liqY = clamp(this.priceToY(ev.newLiqPrice, topY, bottomY), topY + 14, bottomY - 14);
              this.liqPushTrails.push({
                world: ev.toWorld,
                oldPrice,
                newPrice: ev.newLiqPrice,
                age: 0,
                life: 0.95,
              });
              // Single coalesced LIQ FLOOR PUSHED badge placed on the far side of YOUR LIQ beam, clear of YOU capsule
              const pushY = clamp(
                liqY + (arrow === '↓' ? 24 : -24),
                topY + 22,
                bottomY - 22
              );
              const pushX =
                ev.toWorld === 'ALPHA'
                  ? targetPane.slabX0 + targetPane.slabW * 0.64
                  : targetPane.slabX0 + targetPane.slabW * 0.36;
              this.particles.spawnCallout(
                pushX,
                pushY,
                `LIQ FLOOR PUSHED ${arrow}`,
                PALETTE.mintRgb,
                {
                  world: ev.toWorld,
                  life: 1.25,
                  scale: 0.92,
                  vy: arrow === '↓' ? 8 : -8,
                  coalesceKey: `liqpush:${ev.toWorld}`,
                }
              );
            }

            if (ev.lvrSavedDelta >= 0.05) {
              this.particles.spawnCallout(
                xRift,
                clamp(throatY - 46, topY + 72, bottomY - 48),
                `LVR SAVED +$${ev.lvrSavedDelta.toFixed(2)}`,
                PALETTE.goldRgb,
                {
                  life: 1.35,
                  scale: 0.9,
                  vy: -8,
                  coalesceKey: 'lvr_saved',
                  accumDelta: ev.lvrSavedDelta,
                  formatAccum: (tot) => `LVR SAVED +$${tot.toFixed(2)}`,
                }
              );
            }

            if (audioOn) soundEngine.playSiphonTick(snap.siphonCharge01);
          }
          break;
        }

        case 'CAPSULE_LAUNCH': {
          const pane = this.getPaneBounds(ev.world, xRift);
          const theme = worldTheme(ev.world);
          const spotY = clamp(this.priceToY(ev.entryPrice || snap.solPrice, topY, bottomY), topY, bottomY);
          const cx = pane.slabX0 + pane.slabW * 0.5;
          this.particles.spawnRing(cx, spotY, 6, ev.isUser ? 68 : 28, 0.42, theme.rgb, ev.isUser ? 0.95 : 0.45);
          if (ev.isUser) {
            this.addTrauma(0.18);
            // Offset launch lock-in tag well clear of YOU capsule + inner pill
            const launchY =
              ev.side === 'SHORT'
                ? clamp(spotY + 56, topY + 34, bottomY - 24)
                : clamp(spotY - 56, topY + 26, bottomY - 34);
            this.particles.spawnCallout(
              cx,
              launchY,
              `${ev.leverage}× ${ev.side} LOCKED`,
              theme.rgb,
              {
                subtext: `LIQ ${formatPrice(ev.liqPrice)}`,
                world: ev.world,
                life: 1.25,
                vy: ev.side === 'SHORT' ? 10 : -10,
                coalesceKey: `launch:${ev.world}`,
              }
            );
            this.particles.clearStamp(ev.world);
            this.prevUserLiq[ev.world] = false;
            if (audioOn) soundEngine.playLaunch();
          }
          break;
        }

        case 'SPLIT_FLASH': {
          this.particles.spawnSplitRipple(ev.amountUsdc);
          const midY = (topY + bottomY) * 0.5;
          this.particles.spawnRing(xRift, midY, 8, 120, 0.55, PALETTE.alphaRgb, 0.72);
          this.particles.spawnRing(xRift, midY, 14, 140, 0.62, PALETTE.omegaRgb, 0.62);
          this.particles.spawnCallout(
            xRift,
            midY - 24,
            `SPLIT ${formatCompactUsd(ev.amountUsdc)}`,
            PALETTE.whiteRgb,
            { subtext: `+${ev.amountUsdc.toFixed(0)} α · +${ev.amountUsdc.toFixed(0)} ω`, life: 1.5 }
          );
          if (audioOn) soundEngine.playSplit();
          break;
        }

        case 'COLLAPSE_BEGIN': {
          this.singularityTimer = 0.85;
          this.collapseBurstFired = true;
          this.addTrauma(0.95);
          const loserPane = this.getPaneBounds(ev.loser, xRift);
          this.particles.spawnCollapseAsh(
            ev.loser,
            loserPane.paneX0,
            loserPane.paneX1,
            topY,
            bottomY,
            48
          );
          const midY = this.height * 0.5;
          this.particles.spawnRing(xRift, midY, 10, Math.max(this.width, this.height) * 0.45, 0.85, PALETTE.goldRgb, 0.85);
          break;
        }

        case 'COLLAPSE_DONE': {
          if (audioOn) {
            if (ev.userNetPnl >= 0) soundEngine.playCollapseWin();
            else soundEngine.playCollapseLoss();
          }
          break;
        }

        case 'LVR_POPUP': {
          const accentRgb =
            ev.accent === 'cyan'
              ? PALETTE.alphaRgb
              : ev.accent === 'magenta'
                ? PALETTE.omegaRgb
                : ev.accent === 'amber'
                  ? PALETTE.amberRgb
                  : PALETTE.goldRgb;
          const px =
            ev.world === 'ALPHA'
              ? xRift * 0.5
              : ev.world === 'OMEGA'
                ? xRift + (this.width - xRift) * 0.5
                : xRift;
          this.particles.spawnCallout(px, (topY + bottomY) * 0.42, ev.text, accentRgb, {
            subtext: ev.subtext,
            world: ev.world,
            life: 1.6,
          });
          break;
        }
      }
    }
  }

  private getSiphonEndpoint(
    world: WorldId,
    xRift: number,
    topY: number,
    bottomY: number
  ): { x: number; y: number } {
    const cached = this.userCapsuleAnchor[world];
    if (cached.active && cached.x > 0 && cached.y > 0) {
      return { x: cached.x, y: cached.y };
    }
    const pane = this.getPaneBounds(world, xRift);
    return {
      x: pane.slabX0 + pane.slabW * 0.5,
      y: lerp(topY, bottomY, 0.52),
    };
  }

  /** Main 60fps entry point invoked inside requestAnimationFrame. */
  public renderFrame(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    eventQueue: CanvasEvent[],
    rawDt: number
  ): void {
    const dt = clamp(rawDt, 0.001, 0.05);

    // Handle epoch rollover cleanly
    if (snap.epochNumber !== this.lastEpochNumber) {
      this.resetForNewEpoch(snap.epochNumber);
    }

    // 60ms micro-hitstop freeze-frame on user glass liquidation
    const inHitstop = this.hitstopTimer > 0;
    if (inHitstop) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
    } else {
      this.elapsed += dt;
    }

    // Decay exponential camera trauma
    this.trauma = Math.max(0, this.trauma - dt * 1.95);
    if (this.singularityTimer > 0) {
      this.singularityTimer = Math.max(0, this.singularityTimer - dt);
    }
    this.intakeFlare.ALPHA = Math.max(0, this.intakeFlare.ALPHA - dt * 2.4);
    this.intakeFlare.OMEGA = Math.max(0, this.intakeFlare.OMEGA - dt * 2.4);

    for (let i = this.liqPushTrails.length - 1; i >= 0; i--) {
      this.liqPushTrails[i].age += dt;
      if (this.liqPushTrails[i].age >= this.liqPushTrails[i].life) {
        this.liqPushTrails.splice(i, 1);
      }
    }

    // Spring-physics Rift horizontal coordinate
    let targetRatio = lerp(0.24, 0.76, clamp(snap.pAlpha, 0.01, 0.99));
    if (snap.phase === 'COLLAPSING' || snap.phase === 'SETTLED') {
      if (snap.winnerWorld === 'ALPHA') {
        targetRatio = lerp(targetRatio, 0.985, smoothstep(0, 0.85, snap.collapseProgress || 1));
      } else if (snap.winnerWorld === 'OMEGA') {
        targetRatio = lerp(targetRatio, 0.015, smoothstep(0, 0.85, snap.collapseProgress || 1));
      }
      // Fallback collapse ash burst if COLLAPSE_BEGIN wasn't queued
      if (!this.collapseBurstFired && snap.winnerWorld) {
        this.collapseBurstFired = true;
        this.singularityTimer = 0.75;
        const loser: WorldId = snap.winnerWorld === 'ALPHA' ? 'OMEGA' : 'ALPHA';
        const lp = this.getPaneBounds(loser, this.xRiftRatio * this.width);
        const vb = this.getTowerVerticalBounds();
        this.particles.spawnCollapseAsh(loser, lp.paneX0, lp.paneX1, vb.topY, vb.bottomY, 44);
      }
    }

    if (this.reducedMotion) {
      this.xRiftRatio = lerp(this.xRiftRatio, targetRatio, 1 - Math.exp(-dt * 8));
      this.xRiftVel = 0;
    } else if (!inHitstop) {
      const [nextR, nextV] = stepSpring(this.xRiftRatio, this.xRiftVel, targetRatio, 46, 11.5, dt);
      this.xRiftRatio = clamp(nextR, 0.01, 0.99);
      this.xRiftVel = nextV;
    }

    const xRift = this.xRiftRatio * this.width;
    const { topY, bottomY, gateY } = this.getTowerVerticalBounds();

    // Update damped auto-framed price window
    this.updatePriceRange(snap, dt);

    // Drain VFX event queue
    this.consumeEvents(eventQueue, snap, xRift, topY, bottomY);

    // Sync user liquidation stamps with authoritative snapshot (fallback safety)
    this.syncLiquidationStamp(snap.alpha, snap.pOmega);
    this.syncLiquidationStamp(snap.omega, snap.pAlpha);
    this.prevUserLiqPrice.ALPHA =
      snap.alpha.userPos && !snap.alpha.userPos.liquidated ? snap.alpha.userPos.liqPrice : 0;
    this.prevUserLiqPrice.OMEGA =
      snap.omega.userPos && !snap.omega.userPos.liquidated ? snap.omega.userPos.liqPrice : 0;

    // Siphon beam envelope & continuous packet streaming while held
    if (snap.activeSiphon) {
      this.siphonDir = snap.activeSiphon;
      this.siphonHoldover = Math.max(this.siphonHoldover, 0.16);
      const dstW: WorldId = snap.activeSiphon === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
      this.intakeFlare[dstW] = Math.max(this.intakeFlare[dstW], 0.65);
    } else if (this.siphonHoldover > 0) {
      this.siphonHoldover = Math.max(0, this.siphonHoldover - dt);
    }
    const siphonTarget = this.siphonHoldover > 0 ? 1 : 0;
    this.siphonStrength = lerp(this.siphonStrength, siphonTarget, 1 - Math.exp(-dt * 14));

    if (this.siphonStrength > 0.15 && !inHitstop && !this.reducedMotion) {
      this.siphonPacketAccum += dt;
      if (this.siphonPacketAccum >= 0.032) {
        this.siphonPacketAccum = 0;
        const fromW: WorldId = this.siphonDir === 'TO_ALPHA' ? 'OMEGA' : 'ALPHA';
        const toW: WorldId = this.siphonDir === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
        const src = this.getSiphonEndpoint(fromW, xRift, topY, bottomY);
        const dst = this.getSiphonEndpoint(toW, xRift, topY, bottomY);
        const midY = lerp(src.y, dst.y, 0.5);
        const jitter = (Math.sin(this.elapsed * 37) * 0.5 + (Math.cos(this.elapsed * 61) * 0.5)) * 22;
        this.particles.spawnSiphonPacket(
          src.x,
          src.y,
          lerp(src.x, xRift, 0.55),
          midY + jitter,
          lerp(xRift, dst.x, 0.45),
          midY - jitter * 0.7,
          dst.x,
          dst.y,
          worldTheme(toW).rgb,
          0.32,
          2.8
        );
      }
    }

    // Subtle rising Rift ionization motes
    if (!inHitstop && !this.reducedMotion && snap.phase === 'LIVE') {
      const moteRate = lerp(0.055, 0.14, clamp(snap.lEffRatio, 0, 1));
      this.riftMoteAccum += dt;
      if (this.riftMoteAccum >= moteRate) {
        this.riftMoteAccum = 0;
        const isAlphaMote = Math.sin(this.elapsed * 19.3) >= 0;
        const ry = topY + ((this.elapsed * 173.7) % Math.max(60, bottomY - topY));
        this.particles.spawnRiftMote(
          xRift,
          ry,
          snap.isLateWindow && Math.sin(this.elapsed * 11) > 0.45
            ? PALETTE.emberRgb
            : isAlphaMote
              ? PALETTE.alphaRgb
              : PALETTE.omegaRgb,
          lerp(1.8, 0.85, clamp(snap.lEffRatio, 0, 1))
        );
      }
    }

    // Rising ash embers during wavefunction collapse
    if ((snap.phase === 'COLLAPSING' || snap.phase === 'SETTLED') && snap.winnerWorld && !this.reducedMotion) {
      const loser: WorldId = snap.winnerWorld === 'ALPHA' ? 'OMEGA' : 'ALPHA';
      const lp = this.getPaneBounds(loser, xRift);
      this.ashAccum += dt;
      if (this.ashAccum >= 0.08 && lp.paneW > 6) {
        this.ashAccum = 0;
        this.particles.spawnCollapseAsh(
          loser,
          Math.max(0, lp.paneX0 - 28),
          Math.min(this.width, lp.paneX1 + 28),
          topY,
          bottomY,
          3
        );
      }
    }

    // Final-10s clock tick + T-3s harmonic squeeze rings + ambient drone balance
    this.updateAudioAndCountdown(snap, xRift);

    // Advance particle pool physics
    this.particles.update(dt, inHitstop);

    // Clear per-frame hitboxes before drawing
    this.floorHits.length = 0;
    this.capsuleHits.length = 0;

    // Begin frame transform
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Apply calibrated exponential trauma camera shake
    if (this.trauma > 0.002 && !this.reducedMotion) {
      const shake = this.trauma * this.trauma;
      const ox = (Math.sin(this.elapsed * 73.1) * 0.65 + Math.cos(this.elapsed * 131.7) * 0.35) * shake * 11;
      const oy = (Math.cos(this.elapsed * 89.3) * 0.65 + Math.sin(this.elapsed * 149.2) * 0.35) * shake * 9;
      const rot = Math.sin(this.elapsed * 61.7) * shake * 0.0055; // <= ~0.31 deg surgical rattle
      ctx.translate(this.width * 0.5 + ox, this.height * 0.5 + oy);
      ctx.rotate(rot);
      ctx.translate(-this.width * 0.5, -this.height * 0.5);
    }

    // 1. Cached offscreen micro-dot architectural blueprint backdrop
    this.drawBackdrop(ctx, snap, xRift);

    // 2. Architectural perspective chamber lines & quantum observatory depth arcs
    this.drawObservatoryArchitecture(ctx, snap, xRift, topY, bottomY);

    // 3. Split reality ripple wave (when user clicks SPLIT REALITY)
    this.drawSplitRipples(ctx, xRift, topY, bottomY);

    // 4. Dual universe panes (clipped strictly to each half!)
    const alphaBounds = this.getPaneBounds('ALPHA', xRift);
    const omegaBounds = this.getPaneBounds('OMEGA', xRift);

    this.drawUniversePane(ctx, snap, snap.alpha, alphaBounds, topY, bottomY);
    this.drawUniversePane(ctx, snap, snap.omega, omegaBounds, topY, bottomY);

    // 5. Continuous Horizontal SOL/USD Laser Price Rail & outer price flags
    this.drawPriceLaserRail(ctx, snap, xRift, alphaBounds, omegaBounds, topY, bottomY);

    // 6. Dynamic pm-AMM Plasma Rift (Center refractive divider)
    this.drawPlasmaRift(ctx, snap, xRift, topY, bottomY, gateY);

    // 7. Integrated Top BTC / SOL-ETH Event Gate Tension Horizon Bar + pull arcs
    this.drawEventGateHorizon(ctx, snap, xRift, gateY, topY);

    // 8. Hold-to-Siphon Magnetic Plasma Energy Beam
    if (this.siphonStrength > 0.015) {
      this.drawSiphonBeam(ctx, snap, xRift, topY, bottomY);
    }

    // 9. Pooled physics particles (shards, sparks, siphon packets, rings, ash, breach flashes)
    this.particles.renderParticles(ctx, xRift, this.width);

    // 10. Wavefunction Collapse Victory Caustics & White-Gold Singularity Column
    this.drawCollapseFinaleOverlay(ctx, snap, xRift);

    // 11. Floating crisp monospace callouts (`+12.4 αUSDC`, `LIQ FLOOR PUSHED ↓`, `LVR SAVED`)
    this.particles.renderCallouts(ctx, this.width, this.height);

    // 12. Iconic User Liquidation Stamps (`LIQUIDATED IN OMEGA` / `$0 REAL LOSS`) — highest z-order!
    this.particles.renderLiquidationStamps(ctx, xRift, this.width, this.height);

    // 13. Pointer hover hit-test refresh & crisp clamped tooltip card
    if (this.pointerInside) {
      this.updateHoverHitTest();
      if (this.hoveredTarget) {
        this.drawHoverTooltip(ctx, this.hoveredTarget, snap.solPrice);
      }
    }

    ctx.restore();
  }

  private syncLiquidationStamp(world: WorldState, otherWorldProb: number): void {
    const pos = world.userPos;
    if (pos && pos.liquidated) {
      if (!this.prevUserLiq[world.id] && !this.particles.stamps[world.id].active) {
        this.particles.triggerStamp(
          world.id,
          otherWorldProb,
          `${Math.round(pos.leverage)}×`,
          pos.margin,
          false
        );
      } else {
        this.particles.updateStampProb(world.id, otherWorldProb);
      }
      this.prevUserLiq[world.id] = true;
    } else if (this.prevUserLiq[world.id]) {
      this.prevUserLiq[world.id] = false;
      this.particles.clearStamp(world.id);
    }
  }

  private updateAudioAndCountdown(snap: FrameSnapshot, xRift: number): void {
    const audioOn = this.callbacks.enableAudioCues !== false;
    if (snap.phase === 'LIVE') {
      const secCeil = Math.ceil(snap.timeRemainingSec);
      if (secCeil <= 10 && secCeil >= 1 && secCeil < this.lastCountdownSec) {
        this.lastCountdownSec = secCeil;
        if (audioOn) soundEngine.playLateWarning(secCeil);
        if (secCeil <= 3 && !this.reducedMotion) {
          // T-3s Rift harmonic squeeze ring
          this.particles.spawnRing(
            xRift,
            this.height * 0.5,
            90 - secCeil * 15,
            8,
            0.48,
            PALETTE.goldRgb,
            0.55
          );
        }
      } else if (secCeil > 12) {
        this.lastCountdownSec = secCeil;
      }

      if (audioOn) {
        // Compute subtle ambient tension from expiry proximity + closest active user liq distance
        const timeTension = 1 - clamp(snap.lEffRatio, 0, 1);
        let liqTension = 0;
        for (const pos of [snap.alpha.userPos, snap.omega.userPos]) {
          if (pos && !pos.liquidated) {
            liqTension = Math.max(liqTension, 1 - clamp(pos.distanceToLiqPct / 3.2, 0, 1));
          }
        }
        const totalTension = clamp(Math.max(timeTension * 0.75, liqTension), 0, 1);
        soundEngine.setAmbientBalance(snap.pAlpha, totalTension, true);
      }
    } else if (audioOn) {
      soundEngine.setAmbientBalance(snap.pAlpha, 0, false);
    }
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, snap: FrameSnapshot, xRift: number): void {
    if (this.gridCanvas) {
      ctx.drawImage(this.gridCanvas, 0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = PALETTE.void;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    const midY = this.height * 0.5;
    const alphaDom = clamp(snap.pAlpha, 0.15, 0.95);
    const omegaDom = clamp(snap.pOmega, 0.15, 0.95);

    // ALPHA restrained atmospheric radial depth glow (clipped left of Rift)
    if (xRift > 2) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, xRift, this.height);
      ctx.clip();
      const radA = Math.max(this.width * 0.52, 360);
      const gA = ctx.createRadialGradient(xRift * 0.58, midY * 0.92, 12, xRift * 0.5, midY, radA);
      gA.addColorStop(0, rgba(PALETTE.alphaRgb, 0.055 + alphaDom * 0.045));
      gA.addColorStop(0.55, rgba(PALETTE.alphaRgb, 0.018));
      gA.addColorStop(1, 'rgba(5, 7, 11, 0)');
      ctx.fillStyle = gA;
      ctx.fillRect(0, 0, xRift, this.height);
      ctx.restore();
    }

    // OMEGA restrained atmospheric radial depth glow (clipped right of Rift)
    if (xRift < this.width - 2) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(xRift, 0, this.width - xRift, this.height);
      ctx.clip();
      const omegaW = this.width - xRift;
      const radO = Math.max(this.width * 0.52, 360);
      const gO = ctx.createRadialGradient(
        xRift + omegaW * 0.42,
        midY * 0.92,
        12,
        xRift + omegaW * 0.5,
        midY,
        radO
      );
      gO.addColorStop(0, rgba(PALETTE.omegaRgb, 0.055 + omegaDom * 0.045));
      gO.addColorStop(0.55, rgba(PALETTE.omegaRgb, 0.018));
      gO.addColorStop(1, 'rgba(5, 7, 11, 0)');
      ctx.fillStyle = gO;
      ctx.fillRect(xRift, 0, omegaW, this.height);
      ctx.restore();
    }

    // Subtle animated horizontal scan drift (very low contrast aerospace CRT polish)
    if (!this.reducedMotion) {
      const scanY = ((this.elapsed * 26) % (this.height + 160)) - 80;
      const sg = ctx.createLinearGradient(0, scanY - 60, 0, scanY + 60);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(200,230,255,0.018)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, scanY - 60, this.width, 120);
    }

    // Subtle radial edge vignette to frame the dual glass towers
    const vigR = Math.hypot(this.width, this.height) * 0.58;
    const vig = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.5,
      vigR * 0.42,
      this.width * 0.5,
      this.height * 0.5,
      vigR
    );
    vig.addColorStop(0, 'rgba(2, 4, 8, 0)');
    vig.addColorStop(1, 'rgba(2, 4, 8, 0.62)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  private drawObservatoryArchitecture(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number,
    topY: number,
    bottomY: number
  ): void {
    const midY = (topY + bottomY) * 0.5;
    const maxR = Math.min(this.width, this.height) * 0.62;

    ctx.save();

    // Concentric razor-thin quantum observatory arcs centered at the Rift pivot
    const radii = [maxR * 0.42, maxR * 0.72, maxR * 1.05];
    for (let i = 0; i < radii.length; i++) {
      const r = radii[i];
      // Left (ALPHA tinted arc)
      ctx.strokeStyle = rgba(PALETTE.alphaRgb, i === 1 ? 0.055 : 0.032);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(xRift, midY, r, Math.PI * 0.56, Math.PI * 1.44);
      ctx.stroke();

      // Right (OMEGA tinted arc)
      ctx.strokeStyle = rgba(PALETTE.omegaRgb, i === 1 ? 0.055 : 0.032);
      ctx.beginPath();
      ctx.arc(xRift, midY, r, -Math.PI * 0.44, Math.PI * 0.44);
      ctx.stroke();
    }

    // Sparse calibration degree ticks along the middle observatory arc
    const tickR = radii[1];
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let deg = -72; deg <= 72; deg += 18) {
      const rad = (deg * Math.PI) / 180;
      const rx = Math.cos(rad);
      const ry = Math.sin(rad);
      // Right arc tick
      ctx.moveTo(xRift + rx * (tickR - 3), midY + ry * (tickR - 3));
      ctx.lineTo(xRift + rx * (tickR + 4), midY + ry * (tickR + 4));
      // Left arc tick
      ctx.moveTo(xRift - rx * (tickR - 3), midY + ry * (tickR - 3));
      ctx.lineTo(xRift - rx * (tickR + 4), midY + ry * (tickR + 4));
    }
    ctx.stroke();

    // Perspective vertical vanishing lines inside each half for subtle 2.5D architectural depth
    const drawTowerDepthFrame = (world: WorldId) => {
      const b = this.getPaneBounds(world, xRift);
      if (b.slabW < 90) return;
      const theme = worldTheme(world);
      const cx = (b.slabX0 + b.slabX1) * 0.5;
      const towerH = bottomY - topY;
      const inset = Math.min(34, b.slabW * 0.14);

      // Subtle architectural chamber vertical guide rails
      ctx.strokeStyle = rgba(theme.rgb, 0.075);
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Outer glass chamber columns
      ctx.moveTo(Math.round(b.slabX0) + 0.5, topY - 4);
      ctx.lineTo(Math.round(b.slabX0) + 0.5, bottomY + 4);
      ctx.moveTo(Math.round(b.slabX1) + 0.5, topY - 4);
      ctx.lineTo(Math.round(b.slabX1) + 0.5, bottomY + 4);
      ctx.stroke();

      // Inner converging perspective shafts creating subtle depth recess
      ctx.strokeStyle = rgba(theme.rgb, 0.036);
      ctx.beginPath();
      ctx.moveTo(b.slabX0, topY);
      ctx.lineTo(b.slabX0 + inset, topY + towerH * 0.22);
      ctx.lineTo(b.slabX0 + inset, bottomY - towerH * 0.22);
      ctx.lineTo(b.slabX0, bottomY);

      ctx.moveTo(b.slabX1, topY);
      ctx.lineTo(b.slabX1 - inset, topY + towerH * 0.22);
      ctx.lineTo(b.slabX1 - inset, bottomY - towerH * 0.22);
      ctx.lineTo(b.slabX1, bottomY);

      // Center delicate plumb line
      ctx.setLineDash([2, 8]);
      ctx.moveTo(Math.round(cx) + 0.5, topY + 6);
      ctx.lineTo(Math.round(cx) + 0.5, bottomY - 6);
      ctx.stroke();
      ctx.setLineDash([]);

      // Top & bottom subtle corner chamber brackets
      ctx.strokeStyle = rgba(theme.rgb, 0.22);
      ctx.lineWidth = 1;
      const bl = 10;
      ctx.beginPath();
      ctx.moveTo(b.slabX0, topY + bl);
      ctx.lineTo(b.slabX0, topY);
      ctx.lineTo(b.slabX0 + bl, topY);

      ctx.moveTo(b.slabX1 - bl, topY);
      ctx.lineTo(b.slabX1, topY);
      ctx.lineTo(b.slabX1, topY + bl);

      ctx.moveTo(b.slabX0, bottomY - bl);
      ctx.lineTo(b.slabX0, bottomY);
      ctx.lineTo(b.slabX0 + bl, bottomY);

      ctx.moveTo(b.slabX1 - bl, bottomY);
      ctx.lineTo(b.slabX1, bottomY);
      ctx.lineTo(b.slabX1, bottomY - bl);
      ctx.stroke();

      // Ultra-refined ghost symbol watermark deep behind each glass tower
      if (b.slabW > 140) {
        const fontSize = clamp(b.slabW * 0.34, 72, 168);
        ctx.font = `700 ${fontSize}px ${FONTS.display}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const probBoost = world === 'ALPHA' ? snap.pAlpha : snap.pOmega;
        ctx.fillStyle = rgba(theme.rgb, 0.018 + probBoost * 0.016);
        ctx.fillText(theme.symbol, cx, midY + 4);
      }

      // Crisp SHORT / LONG zone labels at top/bottom of chamber column
      if (b.slabW > 130) {
        ctx.font = `600 9px ${FONTS.mono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = rgba(theme.rgb, 0.52);
        ctx.fillText('SHORT LIQ FLOORS ▲', cx, topY + 6);

        ctx.textBaseline = 'bottom';
        ctx.fillText('LONG LIQ FLOORS ▼', cx, bottomY - 6);
      }
    };

    drawTowerDepthFrame('ALPHA');
    drawTowerDepthFrame('OMEGA');

    ctx.restore();
  }

  private drawSplitRipples(
    ctx: CanvasRenderingContext2D,
    xRift: number,
    topY: number,
    bottomY: number
  ): void {
    const ripples = this.particles.splitRipples;
    if (ripples.length === 0) return;

    ctx.save();
    for (let i = 0; i < ripples.length; i++) {
      const r = ripples[i];
      const t = clamp(r.age / r.life, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      const env = 1 - t;

      // Twin vertical bifurcation pulse waves sweeping out into ALPHA and OMEGA simultaneously
      const leftX = xRift - ease * xRift;
      const rightX = xRift + ease * (this.width - xRift);

      ctx.strokeStyle = rgba(PALETTE.alphaRgb, 0.55 * env);
      ctx.lineWidth = lerp(3, 0.8, t);
      ctx.beginPath();
      ctx.moveTo(leftX, topY);
      ctx.lineTo(leftX, bottomY);
      ctx.stroke();

      ctx.strokeStyle = rgba(PALETTE.omegaRgb, 0.55 * env);
      ctx.beginPath();
      ctx.moveTo(rightX, topY);
      ctx.lineTo(rightX, bottomY);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawUniversePane(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    world: WorldState,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    if (bounds.paneW < 6) {
      this.userCapsuleAnchor[world.id].active = false;
      return;
    }

    const theme = worldTheme(world.id);
    const isLoserCollapsing =
      (snap.phase === 'COLLAPSING' || snap.phase === 'SETTLED') &&
      snap.winnerWorld !== null &&
      snap.winnerWorld !== world.id;

    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.paneX0, 0, bounds.paneW, this.height);
    ctx.clip();

    if (isLoserCollapsing) {
      ctx.globalAlpha = clamp(1 - snap.collapseProgress * 0.72, 0.12, 1);
    }

    // 4a. Subtle outer price axis ruler & horizontal depth hairlines
    if (bounds.showAxis) {
      this.drawPriceAxis(ctx, snap, world.id, bounds, topY, bottomY);
    }

    // 4b. Epoch open reference hairline (outer side only, strictly clear of live spot & Rift head)
    if (snap.solStartPrice > 0 && bounds.slabW > 40) {
      const openY = this.priceToY(snap.solStartPrice, topY, bottomY);
      const spotYRef = this.priceToY(snap.solPrice, topY, bottomY);
      const entryYRef =
        world.userPos && !world.userPos.liquidated
          ? this.priceToY(world.userPos.entryPrice, topY, bottomY)
          : -9999;
      if (openY >= topY && openY <= bottomY) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        ctx.beginPath();
        ctx.moveTo(bounds.slabX0, Math.round(openY) + 0.5);
        ctx.lineTo(bounds.slabX1, Math.round(openY) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        if (
          !bounds.compact &&
          bounds.slabW > 240 &&
          Math.abs(openY - spotYRef) > 20 &&
          Math.abs(openY - entryYRef) > 16
        ) {
          ctx.font = `500 8.5px ${FONTS.mono}`;
          ctx.fillStyle = 'rgba(182, 196, 216, 0.44)';
          // Keep on OUTER side (left for ALPHA, right for OMEGA) so it never crowds the Rift diamond head
          ctx.textAlign = world.id === 'ALPHA' ? 'left' : 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(
            `OPEN ${formatPrice(snap.solStartPrice)}`,
            world.id === 'ALPHA' ? bounds.slabX0 + 7 : bounds.slabX1 - 7,
            openY - 2
          );
        }
        ctx.restore();
      }
    }

    // 4c. Active user position subtle PnL band between ENTRY and live SOL mark
    if (world.userPos && !world.userPos.liquidated && bounds.slabW > 40) {
      this.drawUserPnlBand(ctx, snap.solPrice, world.userPos, bounds, topY, bottomY);
    }

    // 4d. Live SOL/USD Sparkline Ribbon (flowing left -> right)
    if (bounds.slabW > 32) {
      this.drawSparklineRibbon(ctx, snap, world.id, bounds, topY, bottomY);
    }

    // 4e. Destructible Glass Liquidation Floors
    if (bounds.slabW > 36) {
      this.drawGlassFloors(ctx, snap, world, bounds, topY, bottomY);
    }

    // 4f. Siphon liq-floor push ghost trail
    this.drawLiqPushTrails(ctx, world.id, bounds, topY, bottomY);

    // 4g. User hero liquidation floor beam & entry rail
    if (world.userPos && !world.userPos.liquidated && bounds.slabW > 40) {
      this.drawUserHeroFloorBeam(ctx, snap.solPrice, world.userPos, bounds, topY, bottomY);
    }

    // 4h. NPC Aerospace Pod Capsules
    if (bounds.slabW > 48) {
      this.drawNpcCapsules(ctx, snap.solPrice, world, bounds, topY, bottomY);
    }

    // 4i. Hero USER CAPSULE Beacon
    if (world.userPos && !world.userPos.liquidated && bounds.slabW > 42) {
      this.drawUserCapsule(ctx, snap.solPrice, world.userPos, bounds, topY, bottomY);
    } else {
      this.userCapsuleAnchor[world.id].active = false;
    }

    // Slight dead-world veil if user was liquidated here (while keeping tower crisp & readable)
    if (world.userPos?.liquidated) {
      ctx.fillStyle = rgba(theme.rgb, 0.032);
      ctx.fillRect(bounds.slabX0, topY, bounds.slabW, bottomY - topY);
    }

    ctx.restore();
  }

  private drawPriceAxis(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    world: WorldId,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const span = this.viewMaxPrice - this.viewMinPrice;
    if (span <= 0) return;

    const tickCount = this.height < 560 ? 5 : 7;
    const rawStep = span / tickCount;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const niceStep =
      norm <= 1 ? mag : norm <= 2 ? 2 * mag : norm <= 5 ? 5 * mag : 10 * mag;

    const firstTick = Math.ceil(this.viewMinPrice / niceStep) * niceStep;
    const spotY = this.priceToY(snap.solPrice, topY, bottomY);

    ctx.save();
    ctx.font = `500 9.5px ${FONTS.mono}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = world === 'ALPHA' ? 'right' : 'left';

    for (let p = firstTick; p <= this.viewMaxPrice; p += niceStep) {
      const y = this.priceToY(p, topY, bottomY);
      if (y < topY + 6 || y > bottomY - 6) continue;
      const py = Math.round(y) + 0.5;

      // Subtle guide tick inside slab
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bounds.slabX0, py);
      ctx.lineTo(bounds.slabX1, py);
      ctx.stroke();

      // Skip text if right behind live spot price flag pill
      if (Math.abs(y - spotY) < 15) continue;

      // Ruler notch
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      if (world === 'ALPHA') {
        ctx.moveTo(bounds.slabX0 - 4, py);
        ctx.lineTo(bounds.slabX0, py);
      } else {
        ctx.moveTo(bounds.slabX1, py);
        ctx.lineTo(bounds.slabX1 + 4, py);
      }
      ctx.stroke();

      ctx.fillStyle = PALETTE.inkMuted;
      ctx.fillText(formatPrice(p), bounds.axisX, y);
    }

    ctx.restore();
  }

  private drawUserPnlBand(
    ctx: CanvasRenderingContext2D,
    solPrice: number,
    pos: PerpPosition,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const entryY = clamp(this.priceToY(pos.entryPrice, topY, bottomY), topY, bottomY);
    const spotY = clamp(this.priceToY(solPrice, topY, bottomY), topY, bottomY);
    const bandTop = Math.min(entryY, spotY);
    const bandH = Math.abs(spotY - entryY);
    const isProfit = pos.unrealizedPnl >= 0;
    const tintRgb = isProfit ? PALETTE.mintRgb : PALETTE.emberRgb;

    if (bandH > 1) {
      const g = ctx.createLinearGradient(0, entryY, 0, spotY);
      g.addColorStop(0, rgba(tintRgb, 0.02));
      g.addColorStop(1, rgba(tintRgb, 0.1));
      ctx.fillStyle = g;
      ctx.fillRect(bounds.slabX0 + 1, bandTop, bounds.slabW - 2, bandH);
    }

    // Dashed crisp entry line
    ctx.save();
    ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.34);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(bounds.slabX0, Math.round(entryY) + 0.5);
    ctx.lineTo(bounds.slabX1, Math.round(entryY) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!bounds.compact && Math.abs(entryY - spotY) > 14) {
      ctx.font = `600 8.5px ${FONTS.mono}`;
      ctx.fillStyle = rgba(PALETTE.whiteRgb, 0.58);
      ctx.textAlign = pos.world === 'ALPHA' ? 'left' : 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        `ENTRY ${formatPrice(pos.entryPrice)}`,
        pos.world === 'ALPHA' ? bounds.slabX0 + 7 : bounds.slabX1 - 7,
        entryY - 2
      );
    }
    ctx.restore();
  }

  private drawSparklineRibbon(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    world: WorldId,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const theme = worldTheme(world);
    const hist = snap.solHistory;
    const maxSamples = 84;
    const startIdx = Math.max(0, hist.length - maxSamples);
    const count = hist.length - startIdx;

    const x0 = bounds.slabX0 + 4;
    const x1 = bounds.slabX1 - 12;
    const spanX = Math.max(10, x1 - x0);
    const spotY = clamp(this.priceToY(snap.solPrice, topY, bottomY), topY + 2, bottomY - 2);

    this.splinePts.length = 0;

    if (count < 2) {
      // Calm baseline straight into live diamond head on first tick
      this.splinePts.push({ x: x0, y: spotY });
      this.splinePts.push({ x: x1, y: spotY });
    } else {
      for (let i = 0; i < count; i++) {
        const pt = hist[startIdx + i];
        const frac = i / Math.max(1, count);
        this.splinePts.push({
          x: x0 + frac * spanX,
          y: clamp(this.priceToY(pt.price, topY, bottomY), topY + 2, bottomY - 2),
        });
      }
      // Pin final vertex strictly to live SOL mark so diamond never drifts off laser rail
      this.splinePts.push({ x: x1, y: spotY });
    }

    ctx.save();

    // Soft vertical gradient wash underneath ribbon
    ctx.beginPath();
    traceSmoothSpline(ctx, this.splinePts, 0.2);
    const last = this.splinePts[this.splinePts.length - 1];
    const first = this.splinePts[0];
    ctx.lineTo(last.x, bottomY);
    ctx.lineTo(first.x, bottomY);
    ctx.closePath();

    const wash = ctx.createLinearGradient(0, topY, 0, bottomY);
    wash.addColorStop(0, rgba(theme.rgb, 0.14));
    wash.addColorStop(0.55, rgba(theme.rgb, 0.055));
    wash.addColorStop(1, rgba(theme.rgb, 0.0));
    ctx.fillStyle = wash;
    ctx.fill();

    // Outer subtle luminous halo stroke (surgical, never muddy blur!)
    ctx.beginPath();
    traceSmoothSpline(ctx, this.splinePts, 0.2);
    ctx.strokeStyle = rgba(theme.rgb, 0.28);
    ctx.lineWidth = 4.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // Crisp luminous spline core with gentle fade along older tail
    const lineGrad = ctx.createLinearGradient(x0, 0, x1, 0);
    lineGrad.addColorStop(0, rgba(theme.rgb, 0.28));
    lineGrad.addColorStop(0.65, rgba(theme.rgb, 0.88));
    lineGrad.addColorStop(1, theme.spec);
    ctx.beginPath();
    traceSmoothSpline(ctx, this.splinePts, 0.2);
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 1.65;
    ctx.stroke();

    // Glowing faceted terminal diamond pinned to live SOL/USD laser rail
    const pulse = this.reducedMotion ? 1 : 0.9 + 0.14 * Math.sin(this.elapsed * 5.2);
    const dr = 5.2 * pulse;

    const halo = ctx.createRadialGradient(last.x, last.y, 1, last.x, last.y, 18);
    halo.addColorStop(0, rgba(theme.rgb, 0.55));
    halo.addColorStop(1, rgba(theme.rgb, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(last.x, last.y, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = theme.hex;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y - dr);
    ctx.lineTo(last.x + dr, last.y);
    ctx.lineTo(last.x, last.y + dr);
    ctx.lineTo(last.x - dr, last.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawGlassFloors(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    world: WorldState,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const theme = worldTheme(world.id);
    const floors = world.floors;
    if (floors.length === 0) return;

    // Normalize margin-at-risk bar widths cleanly
    let maxMargin = 1000;
    for (let i = 0; i < floors.length; i++) {
      if (floors[i].totalMarginAtRisk > maxMargin) {
        maxMargin = floors[i].totalMarginAtRisk;
      }
    }

    const userLiqY =
      world.userPos && !world.userPos.liquidated
        ? this.priceToY(world.userPos.liqPrice, topY, bottomY)
        : -9999;

    const drawnLabelYs: number[] = [];
    const hoveredFloorId =
      this.hoveredTarget?.kind === 'floor' && this.hoveredTarget.world === world.id
        ? this.hoveredTarget.floor.id
        : null;

    for (let i = 0; i < floors.length; i++) {
      const floor = floors[i];
      const rawY = this.priceToY(floor.levelPrice, topY, bottomY);
      if (rawY < topY + 2 || rawY > bottomY - 2) continue;

      const isHovered = floor.id === hoveredFloorId;

      if (floor.shattered) {
        this.drawShatteredFloorStub(ctx, floor, rawY, bounds, theme.rgb, drawnLabelYs, userLiqY);
        continue;
      }

      // Compute stress proximity factor (cracks branch when SOL is within 18% of breach distance)
      const relDist = Math.abs(snap.solPrice - floor.levelPrice) / Math.max(0.01, snap.solPrice);
      const baseRefDist = Math.max(0.008, Math.abs(snap.solStartPrice - floor.levelPrice) / Math.max(0.01, snap.solStartPrice));
      const breachProximity = clamp(1 - relDist / (baseRefDist * 0.18 + 0.0045), 0, 1);
      const stress = clamp(Math.max(floor.crackedPct, breachProximity), 0, 1);

      // Subtle micro-vibration on glass slab just before shattering
      const vibY =
        stress > 0.65 && !this.reducedMotion
          ? Math.sin(this.elapsed * 95 + i * 2.1) * (stress - 0.65) * 3.1
          : 0;
      const y = rawY + vibY;

      const riskRatio = clamp(Math.sqrt(floor.totalMarginAtRisk / maxMargin), 0.18, 1);
      const slabH = lerp(6.5, 11.5, riskRatio) + (isHovered ? 2 : 0);
      const halfH = slabH * 0.5;
      const x0 = bounds.slabX0 + 2;
      const x1 = bounds.slabX1 - 2;
      const w = x1 - x0;

      // Record hit zone for pointer hover & quick-click leverage selection
      this.floorHits.push({
        world: world.id,
        floor,
        x0,
        x1,
        y: rawY,
      });

      ctx.save();

      // 1. Translucent smoked tempered glass slab body
      const bodyGrad = ctx.createLinearGradient(0, y - halfH, 0, y + halfH);
      const tintRgb = stress > 0.72 ? PALETTE.emberRgb : theme.rgb;
      bodyGrad.addColorStop(0, rgba(tintRgb, isHovered ? 0.24 : 0.11 + stress * 0.12));
      bodyGrad.addColorStop(0.5, rgba(tintRgb, isHovered ? 0.1 : 0.045 + stress * 0.06));
      bodyGrad.addColorStop(1, 'rgba(3, 6, 12, 0.55)');
      ctx.fillStyle = bodyGrad;
      ctx.fillRect(x0, y - halfH, w, slabH);

      // 2. Proportional margin-at-risk inner refractive depth bar
      const barW = w * riskRatio;
      const barX = world.id === 'ALPHA' ? x0 : x1 - barW;
      const barGrad = ctx.createLinearGradient(
        world.id === 'ALPHA' ? barX : barX + barW,
        0,
        world.id === 'ALPHA' ? barX + barW : barX,
        0
      );
      barGrad.addColorStop(0, rgba(tintRgb, isHovered ? 0.34 : 0.22 + stress * 0.14));
      barGrad.addColorStop(1, rgba(tintRgb, 0.02));
      ctx.fillStyle = barGrad;
      ctx.fillRect(barX, y - halfH + 1, barW, slabH - 2);

      // 3. Subtle diagonal optical sheen reflection traveling slowly across intact glass
      const sheenCycle = ((this.elapsed * 0.08 + i * 0.19) % 1.4) - 0.2;
      const sheenX = x0 + sheenCycle * w;
      if (sheenX > x0 - 40 && sheenX < x1 + 40) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, y - halfH, w, slabH);
        ctx.clip();
        const sg = ctx.createLinearGradient(sheenX - 28, 0, sheenX + 28, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, rgba(PALETTE.whiteRgb, isHovered ? 0.22 : 0.09));
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sg;
        ctx.fillRect(sheenX - 28, y - halfH, 56, slabH);
        ctx.restore();
      }

      // 4. Dual-line beveled specular edge highlights
      ctx.strokeStyle = isHovered
        ? PALETTE.inkPrimary
        : stress > 0.6
          ? rgba(PALETTE.whiteRgb, 0.48 + stress * 0.38)
          : rgba(theme.rgb, 0.38 + riskRatio * 0.24);
      ctx.lineWidth = isHovered ? 1.35 : 1;
      ctx.beginPath();
      // Top specular catch-light
      ctx.moveTo(x0, Math.round(y - halfH) + 0.5);
      ctx.lineTo(x1, Math.round(y - halfH) + 0.5);
      ctx.stroke();

      // Secondary inner specular hairline
      ctx.strokeStyle = rgba(PALETTE.whiteRgb, isHovered ? 0.32 : 0.14 + stress * 0.16);
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(x0 + 6, y - halfH + 2);
      ctx.lineTo(x1 - 6, y - halfH + 2);
      ctx.stroke();

      // Bottom beveled refraction edge
      ctx.strokeStyle = rgba(tintRgb, isHovered ? 0.55 : 0.2);
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(y + halfH) + 0.5);
      ctx.lineTo(x1, Math.round(y + halfH) + 0.5);
      ctx.stroke();

      // 5. Machined chamfered steel mounting bulkhead brackets on ends
      const bW = 5;
      ctx.fillStyle = rgba(tintRgb, isHovered ? 0.85 : 0.48);
      ctx.fillRect(x0 - 1, y - halfH - 1.5, bW, slabH + 3);
      ctx.fillRect(x1 - bW + 1, y - halfH - 1.5, bW, slabH + 3);

      // 6. Procedural branching hairline stress fractures when approaching breach!
      if (stress > 0.03) {
        const cracks = getFloorCrackTree(floor.id);
        ctx.beginPath();
        for (let c = 0; c < cracks.length; c++) {
          const seg = cracks[c];
          if (stress < seg.threshold) continue;
          const grow = clamp((stress - seg.threshold) / 0.18, 0, 1);
          const cx0 = x0 + seg.x0 * w;
          const cy0 = y + seg.y0 * halfH;
          const cx1 = x0 + lerp(seg.x0, seg.x1, grow) * w;
          const cy1 = y + lerp(seg.y0, seg.y1, grow) * halfH;
          ctx.moveTo(cx0, cy0);
          ctx.lineTo(cx1, cy1);
        }
        ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.35 + stress * 0.6);
        ctx.lineWidth = 0.9 + stress * 0.45;
        ctx.stroke();
      }

      // 7. Crisp anti-overlapping leverage & margin-at-risk badge on outer end of glass slab
      const tooCloseToUserLiq = Math.abs(rawY - userLiqY) < 18;
      const tooCloseToLabel = drawnLabelYs.some((ly) => Math.abs(ly - rawY) < 15);
      if (!tooCloseToUserLiq && !tooCloseToLabel && w > 72) {
        drawnLabelYs.push(rawY);
        const sideChar = floor.side === 'SHORT' ? 'S' : 'L';
        const label = bounds.compact
          ? `${floor.leverageLabel}`
          : `${floor.leverageLabel} ${sideChar} · ${formatCompactUsd(floor.totalMarginAtRisk)}`;

        ctx.font = `600 9px ${FONTS.mono}`;
        const tw = ctx.measureText(label).width + 10;
        const th = 14;
        const tx = world.id === 'ALPHA' ? x0 + 8 : x1 - 8 - tw;
        const ty = y - th * 0.5;

        traceChamferRect(ctx, tx, ty, tw, th, 2.5);
        ctx.fillStyle = isHovered ? 'rgba(14, 22, 34, 0.96)' : 'rgba(5, 7, 11, 0.84)';
        ctx.fill();
        ctx.strokeStyle = rgba(tintRgb, isHovered ? 0.92 : 0.42 + stress * 0.35);
        ctx.lineWidth = 0.8;
        ctx.stroke();

        ctx.fillStyle = isHovered ? '#FFFFFF' : stress > 0.6 ? PALETTE.amber : theme.spec;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, tx + tw * 0.5, y + 0.5);
      }

      ctx.restore();
    }
  }

  private drawShatteredFloorStub(
    ctx: CanvasRenderingContext2D,
    floor: GlassFloor,
    y: number,
    bounds: PaneBounds,
    rgb: string,
    drawnLabelYs: number[],
    userLiqY: number
  ): void {
    const x0 = bounds.slabX0 + 2;
    const x1 = bounds.slabX1 - 2;
    const stubs = getShatteredStubProfile(floor.id);
    const hh = 4.5;

    ctx.save();

    // Faint dashed empty fracture scar line across breached floor span
    ctx.strokeStyle = rgba(rgb, 0.18);
    ctx.lineWidth = 0.9;
    ctx.setLineDash([4, 7]);
    ctx.beginPath();
    ctx.moveTo(x0 + 26, y);
    ctx.lineTo(x1 - 26, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Left jagged glass shard stub retained in steel bracket
    ctx.beginPath();
    ctx.moveTo(x0, y - hh);
    ctx.lineTo(x0 + stubs.leftTeeth[0], y - hh);
    ctx.lineTo(x0 + stubs.leftTeeth[1], y - hh * 0.25);
    ctx.lineTo(x0 + stubs.leftTeeth[2], y + hh * 0.3);
    ctx.lineTo(x0 + stubs.leftTeeth[3], y + hh);
    ctx.lineTo(x0, y + hh);
    ctx.closePath();
    ctx.fillStyle = rgba(rgb, 0.14);
    ctx.fill();
    ctx.strokeStyle = rgba(rgb, 0.45);
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // Right jagged glass shard stub
    ctx.beginPath();
    ctx.moveTo(x1, y - hh);
    ctx.lineTo(x1 - stubs.rightTeeth[0], y - hh);
    ctx.lineTo(x1 - stubs.rightTeeth[1], y - hh * 0.2);
    ctx.lineTo(x1 - stubs.rightTeeth[2], y + hh * 0.35);
    ctx.lineTo(x1 - stubs.rightTeeth[3], y + hh);
    ctx.lineTo(x1, y + hh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Subtle breached tag (only if clear of others)
    if (
      !bounds.compact &&
      Math.abs(y - userLiqY) >= 18 &&
      !drawnLabelYs.some((ly) => Math.abs(ly - y) < 15)
    ) {
      drawnLabelYs.push(y);
      ctx.font = `500 8px ${FONTS.mono}`;
      ctx.fillStyle = rgba(rgb, 0.42);
      ctx.textAlign = floor.world === 'ALPHA' ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `BREACHED · ${floor.leverageLabel}`,
        floor.world === 'ALPHA' ? x0 + 34 : x1 - 34,
        y
      );
    }

    ctx.restore();
  }

  private drawLiqPushTrails(
    ctx: CanvasRenderingContext2D,
    world: WorldId,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    for (let i = 0; i < this.liqPushTrails.length; i++) {
      const tr = this.liqPushTrails[i];
      if (tr.world !== world) continue;
      const t = clamp(tr.age / tr.life, 0, 1);
      const env = Math.pow(1 - t, 1.6);
      const yOld = clamp(this.priceToY(tr.oldPrice, topY, bottomY), topY, bottomY);
      const yNew = clamp(this.priceToY(tr.newPrice, topY, bottomY), topY, bottomY);

      ctx.save();
      const top = Math.min(yOld, yNew);
      const h = Math.max(4, Math.abs(yNew - yOld));
      const g = ctx.createLinearGradient(0, yOld, 0, yNew);
      g.addColorStop(0, rgba(PALETTE.mintRgb, 0.02 * env));
      g.addColorStop(1, rgba(PALETTE.mintRgb, 0.28 * env));
      ctx.fillStyle = g;
      ctx.fillRect(bounds.slabX0, top, bounds.slabW, h);

      ctx.strokeStyle = rgba(PALETTE.mintRgb, 0.72 * env);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(bounds.slabX0, yNew);
      ctx.lineTo(bounds.slabX1, yNew);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawUserHeroFloorBeam(
    ctx: CanvasRenderingContext2D,
    solPrice: number,
    pos: PerpPosition,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const theme = worldTheme(pos.world);
    const rawY = this.priceToY(pos.liqPrice, topY, bottomY);
    const clampedTop = rawY < topY + 2;
    const clampedBot = rawY > bottomY - 2;
    const y = clamp(rawY, topY + 4, bottomY - 4);

    const danger = pos.distanceToLiqPct < 1.35;
    const dangerPulse = danger && !this.reducedMotion ? 0.65 + 0.35 * Math.sin(this.elapsed * 12) : 1;
    const beamRgb = danger ? PALETTE.emberRgb : theme.rgb;
    const beamHex = danger ? PALETTE.amber : theme.spec;

    const x0 = bounds.slabX0;
    const x1 = bounds.slabX1;

    ctx.save();

    // Soft tight vertical laser bloom band
    const glowH = danger ? 14 : 9;
    const glow = ctx.createLinearGradient(0, y - glowH, 0, y + glowH);
    glow.addColorStop(0, rgba(beamRgb, 0));
    glow.addColorStop(0.5, rgba(beamRgb, (danger ? 0.34 : 0.22) * dangerPulse));
    glow.addColorStop(1, rgba(beamRgb, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x0, y - glowH, x1 - x0, glowH * 2);

    // Core razor-bright YOUR LIQ beam
    ctx.strokeStyle = rgba(beamRgb, 0.95 * dangerPulse);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();

    // Specular white center filament
    ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.88 * dangerPulse);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(x0 + 8, y);
    ctx.lineTo(x1 - 8, y);
    ctx.stroke();

    // End chevron clamp markers
    ctx.fillStyle = beamHex;
    const cs = 5;
    ctx.beginPath();
    ctx.moveTo(x0, y - cs);
    ctx.lineTo(x0 + cs * 1.2, y);
    ctx.lineTo(x0, y + cs);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x1, y - cs);
    ctx.lineTo(x1 - cs * 1.2, y);
    ctx.lineTo(x1, y + cs);
    ctx.closePath();
    ctx.fill();

    // Crisp hero badge tag
    const distSigned = ((pos.liqPrice - solPrice) / Math.max(0.01, solPrice)) * 100;
    const prefix = clampedTop ? '↑ ' : clampedBot ? '↓ ' : '';
    const tag = bounds.compact
      ? `${prefix}LIQ ${formatPrice(pos.liqPrice)}`
      : `${prefix}YOUR LIQ · ${formatPrice(pos.liqPrice)} (${formatSignedPct(distSigned, 1)})`;

    ctx.font = `700 9.5px ${FONTS.mono}`;
    const tw = ctx.measureText(tag).width + 14;
    const th = 17;
    // Place badge on outer edge so it stays clear of the centered user capsule
    const tx = pos.world === 'ALPHA' ? x0 + 9 : x1 - 9 - tw;
    const ty = clampedBot ? y - th - 2 : clampedTop ? y + 2 : y - th * 0.5;

    traceChamferRect(ctx, tx, ty, tw, th, 3);
    ctx.fillStyle = 'rgba(5, 7, 11, 0.94)';
    ctx.fill();
    ctx.strokeStyle = rgba(beamRgb, 0.92);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = danger ? PALETTE.amber : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tx + tw * 0.5, ty + th * 0.5 + 0.5);

    ctx.restore();
  }

  private drawNpcCapsules(
    ctx: CanvasRenderingContext2D,
    solPrice: number,
    world: WorldState,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const theme = worldTheme(world.id);
    const hasUser = Boolean(world.userPos && !world.userPos.liquidated);
    const spotY = this.priceToY(solPrice, topY, bottomY);
    const hoveredNpcHandle =
      this.hoveredTarget?.kind === 'capsule' &&
      !this.hoveredTarget.isUser &&
      this.hoveredTarget.world === world.id
        ? this.hoveredTarget.handle
        : null;

    // Pick at most 1 closest-to-breach NPC per world to show a faint ambient callsign
    let closestDangerId = '';
    let closestDangerDist = 1.6;
    for (let i = 0; i < world.npcCapsules.length; i++) {
      const npc = world.npcCapsules[i];
      if (!npc.liquidated && npc.distanceToLiqPct < closestDangerDist) {
        closestDangerDist = npc.distanceToLiqPct;
        closestDangerId = npc.id;
      }
    }

    for (let i = 0; i < world.npcCapsules.length; i++) {
      const npc: NpcCapsule = world.npcCapsules[i];
      if (npc.liquidated) continue;

      const liqY = this.priceToY(npc.liqPrice, topY, bottomY);
      if (liqY < topY - 40 || liqY > bottomY + 40) continue;

      // Deterministic horizontal lane, gently clearing the center user capsule lane
      const h = hashString(npc.id);
      let lane = 0.14 + ((h % 1000) / 1000) * 0.72;
      if (hasUser && Math.abs(lane - 0.5) < 0.13) {
        lane = lane < 0.5 ? 0.34 - (h % 7) * 0.025 : 0.66 + (h % 7) * 0.025;
      }
      const x = bounds.slabX0 + clamp(lane, 0.1, 0.9) * bounds.slabW;

      // Hover altitude sits between its glass floor and live spot price
      const altFrac = clamp(npc.distanceToLiqPct / 6.2, 0.12, 0.54);
      const hoverBob = this.reducedMotion ? 0 : Math.sin(this.elapsed * 2.4 + (h % 628) * 0.01) * 2.1;
      const clampedLiqY = clamp(liqY, topY + 6, bottomY - 6);
      const rawPodY = lerp(clampedLiqY, clamp(spotY, topY + 12, bottomY - 12), altFrac);
      // Keep minimum visual standoff from its floor plate
      const standoff = npc.side === 'SHORT' ? 11 : -11;
      const y = clamp(
        Math.abs(rawPodY - clampedLiqY) < 11 ? clampedLiqY + standoff : rawPodY,
        topY + 14,
        bottomY - 14
      ) + hoverBob;

      const isHovered = npc.handle === hoveredNpcHandle;
      const inDanger = npc.distanceToLiqPct < 1.1;
      const r = isHovered ? 7.2 : clamp(4.2 + Math.log10(Math.max(50, npc.margin)) * 0.7, 4.4, 6.2);

      this.capsuleHits.push({
        world: world.id,
        isUser: false,
        id: npc.id,
        handle: npc.handle,
        side: npc.side,
        leverage: npc.leverage,
        margin: npc.margin,
        entryPrice: npc.entryPrice,
        liqPrice: npc.liqPrice,
        pnlPct: npc.pnlPct,
        distanceToLiqPct: npc.distanceToLiqPct,
        liquidated: npc.liquidated,
        x,
        y,
        radius: 13,
      });

      ctx.save();

      // Faint pulsing vertical tether connecting pod directly to its glass liquidation floor
      const tetherGrad = ctx.createLinearGradient(0, y, 0, clampedLiqY);
      tetherGrad.addColorStop(0, rgba(inDanger ? PALETTE.emberRgb : theme.rgb, isHovered ? 0.65 : 0.24));
      tetherGrad.addColorStop(1, rgba(inDanger ? PALETTE.emberRgb : theme.rgb, isHovered ? 0.3 : 0.06));
      ctx.strokeStyle = tetherGrad;
      ctx.lineWidth = isHovered ? 1.2 : 0.75;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, clampedLiqY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Tiny directional micro-thrust tail (LONG points up, SHORT points down)
      const dir = npc.side === 'LONG' ? -1 : 1;
      const tailLen = 6 + (inDanger ? 4 : 0);
      const tg = ctx.createLinearGradient(0, y - dir * r, 0, y - dir * (r + tailLen));
      tg.addColorStop(0, rgba(inDanger ? PALETTE.emberRgb : theme.rgb, 0.55));
      tg.addColorStop(1, rgba(theme.rgb, 0));
      ctx.strokeStyle = tg;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y - dir * (r * 0.8));
      ctx.lineTo(x, y - dir * (r + tailLen));
      ctx.stroke();

      // Sleek beveled aerospace hexagonal/chevron pod silhouette
      ctx.beginPath();
      ctx.moveTo(x, y + dir * (r + 2.2)); // nose
      ctx.lineTo(x + r * 0.92, y + dir * (r * 0.15));
      ctx.lineTo(x + r * 0.68, y - dir * (r * 0.85));
      ctx.lineTo(x - r * 0.68, y - dir * (r * 0.85));
      ctx.lineTo(x - r * 0.92, y + dir * (r * 0.15));
      ctx.closePath();

      ctx.fillStyle = isHovered ? 'rgba(20, 30, 46, 0.96)' : 'rgba(8, 12, 20, 0.90)';
      ctx.fill();
      ctx.strokeStyle = isHovered
        ? '#FFFFFF'
        : inDanger
          ? PALETTE.amber
          : rgba(theme.rgb, 0.72);
      ctx.lineWidth = isHovered ? 1.4 : 1;
      ctx.stroke();

      // Inner avatar / status core diamond
      ctx.fillStyle = inDanger ? PALETTE.amber : npc.avatarColor || theme.hex;
      ctx.beginPath();
      ctx.arc(x, y, isHovered ? 2.4 : 1.75, 0, Math.PI * 2);
      ctx.fill();

      // Hover lock reticle
      if (isHovered) {
        const rr = r + 5.5;
        ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.85);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Crisp backed danger callsign pill on single highest-danger NPC (never bleeds into laser rail!)
      if (!isHovered && !bounds.compact && npc.id === closestDangerId) {
        const tag = `${npc.handle} · ${Math.round(npc.leverage)}×`;
        ctx.font = `600 8px ${FONTS.mono}`;
        const tw = ctx.measureText(tag).width + 10;
        const th = 14;
        const tagCy = y + dir * (r + 12);
        if (Math.abs(tagCy - spotY) > 15 && tagCy > topY + 12 && tagCy < bottomY - 12) {
          const tx = clamp(x - tw * 0.5, bounds.slabX0 + 4, bounds.slabX1 - tw - 4);
          const ty = tagCy - th * 0.5;
          traceChamferRect(ctx, tx, ty, tw, th, 2.5);
          ctx.fillStyle = 'rgba(5, 7, 11, 0.88)';
          ctx.fill();
          ctx.strokeStyle = rgba(PALETTE.amberRgb, 0.52);
          ctx.lineWidth = 0.75;
          ctx.stroke();

          ctx.fillStyle = PALETTE.amber;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, tx + tw * 0.5, tagCy + 0.5);
        }
      }

      ctx.restore();
    }
  }

  private drawUserCapsule(
    ctx: CanvasRenderingContext2D,
    solPrice: number,
    pos: PerpPosition,
    bounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const theme = worldTheme(pos.world);
    const spotY = clamp(this.priceToY(solPrice, topY, bottomY), topY + 20, bottomY - 20);
    const liqY = clamp(this.priceToY(pos.liqPrice, topY, bottomY), topY + 8, bottomY - 8);

    // Position the hero ship slightly outer of center so its inner callout pill faces the Rift cleanly
    const x = bounds.slabX0 + bounds.slabW * (pos.world === 'ALPHA' ? 0.44 : 0.56);
    const altFrac = clamp(pos.distanceToLiqPct / 5.0, 0.18, 0.62);
    const dir = pos.side === 'LONG' ? -1 : 1; // nose UP for LONG, DOWN for SHORT
    const bob = this.reducedMotion ? 0 : Math.sin(this.elapsed * 3.1 + (pos.world === 'ALPHA' ? 0 : 1.7)) * 2.8;

    let y = lerp(liqY, spotY, altFrac);
    if (Math.abs(y - liqY) < 28) {
      y = liqY + (pos.side === 'SHORT' ? 28 : -28);
    }
    y = clamp(y, topY + 28, bottomY - 28) + bob;

    // Cache live endpoint for Siphon energy beam targeting
    this.userCapsuleAnchor[pos.world] = { x, y, active: true };

    const isDanger = pos.distanceToLiqPct < 1.35;
    const flare = this.intakeFlare[pos.world];
    const accentRgb = flare > 0.2 ? PALETTE.mintRgb : isDanger ? PALETTE.emberRgb : theme.rgb;
    const accentHex = flare > 0.2 ? PALETTE.mint : isDanger ? PALETTE.amber : theme.hex;

    const isHovered =
      this.hoveredTarget?.kind === 'capsule' &&
      this.hoveredTarget.isUser &&
      this.hoveredTarget.world === pos.world;

    this.capsuleHits.push({
      world: pos.world,
      isUser: true,
      id: pos.id,
      handle: 'YOU',
      side: pos.side,
      leverage: pos.leverage,
      margin: pos.margin,
      entryPrice: pos.entryPrice,
      liqPrice: pos.liqPrice,
      pnlPct: pos.pnlPct,
      distanceToLiqPct: pos.distanceToLiqPct,
      liquidated: pos.liquidated,
      x,
      y,
      radius: 20,
    });

    ctx.save();

    // 1. Taut laser tether anchoring YOUR capsule down/up to YOUR LIQ FLOOR
    const tetherGrad = ctx.createLinearGradient(0, y, 0, liqY);
    tetherGrad.addColorStop(0, rgba(accentRgb, 0.78));
    tetherGrad.addColorStop(1, rgba(accentRgb, 0.25));
    ctx.strokeStyle = tetherGrad;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, liqY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small anchor diamond pinned on YOUR LIQ FLOOR
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(x, liqY - 3.5);
    ctx.lineTo(x + 3.5, liqY);
    ctx.lineTo(x, liqY + 3.5);
    ctx.lineTo(x - 3.5, liqY);
    ctx.closePath();
    ctx.fill();

    // 2. Radial beacon aura (boosts cleanly when receiving Siphon margin!)
    const auraR = 32 + flare * 22;
    const aura = ctx.createRadialGradient(x, y, 2, x, y, auraR);
    aura.addColorStop(0, rgba(accentRgb, 0.42 + flare * 0.35));
    aura.addColorStop(0.5, rgba(accentRgb, 0.12 + flare * 0.12));
    aura.addColorStop(1, rgba(accentRgb, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(x, y, auraR, 0, Math.PI * 2);
    ctx.fill();

    // 3. Double concentric precision halo rings (outer segmented rotating quadrant arc)
    const pulse = this.reducedMotion ? 0 : Math.sin(this.elapsed * (isDanger ? 10 : 3.8));
    const outerR = 18.5 + pulse * 1.4 + flare * 4 + (isHovered ? 2 : 0);
    const rot = this.reducedMotion ? 0 : this.elapsed * (pos.world === 'ALPHA' ? 0.65 : -0.65);

    ctx.strokeStyle = rgba(accentRgb, 0.7 + flare * 0.3);
    ctx.lineWidth = 1.25;
    for (let q = 0; q < 4; q++) {
      const a0 = rot + q * (Math.PI * 0.5) + 0.22;
      const a1 = rot + (q + 1) * (Math.PI * 0.5) - 0.22;
      ctx.beginPath();
      ctx.arc(x, y, outerR, a0, a1);
      ctx.stroke();
    }

    ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.28 + flare * 0.45);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(x, y, 13.5, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Vector ion micro-thruster plume (flares longer during Siphon rescue)
    const thrustLen = 14 + flare * 18 + (this.reducedMotion ? 0 : Math.sin(this.elapsed * 28) * 3.5);
    const plume = ctx.createLinearGradient(0, y - dir * 8, 0, y - dir * (8 + thrustLen));
    plume.addColorStop(0, rgba(PALETTE.whiteRgb, 0.92));
    plume.addColorStop(0.45, rgba(accentRgb, 0.72));
    plume.addColorStop(1, rgba(accentRgb, 0));
    ctx.fillStyle = plume;
    ctx.beginPath();
    ctx.moveTo(x - 4.2, y - dir * 7);
    ctx.lineTo(x + 4.2, y - dir * 7);
    ctx.lineTo(x, y - dir * (8 + thrustLen));
    ctx.closePath();
    ctx.fill();

    // 5. Faceted beveled aerospace diamond-chevron vessel
    ctx.beginPath();
    ctx.moveTo(x, y + dir * 13);        // sharp apex nose
    ctx.lineTo(x + 10.5, y - dir * 2);  // starboard wing
    ctx.lineTo(x + 5.5, y - dir * 9);   // aft chine
    ctx.lineTo(x, y - dir * 6);         // engine notch
    ctx.lineTo(x - 5.5, y - dir * 9);
    ctx.lineTo(x - 10.5, y - dir * 2);  // port wing
    ctx.closePath();

    const hullGrad = ctx.createLinearGradient(x - 10, y - 10, x + 10, y + 10);
    hullGrad.addColorStop(0, '#FFFFFF');
    hullGrad.addColorStop(0.42, theme.spec);
    hullGrad.addColorStop(1, accentHex);
    ctx.fillStyle = hullGrad;
    ctx.fill();

    ctx.strokeStyle = '#05070B';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Dark obsidian cockpit ridge & center specular spine
    ctx.fillStyle = '#05070B';
    ctx.beginPath();
    ctx.moveTo(x, y + dir * 6.5);
    ctx.lineTo(x + 3.4, y - dir * 1.5);
    ctx.lineTo(x, y - dir * 3.2);
    ctx.lineTo(x - 3.4, y - dir * 1.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, y + dir * 1.2, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // 6. Unmistakable crisp hero callout pill (`YOU · 25× LONG` + live tabular PnL%)
    const headline = `YOU · ${Math.round(pos.leverage)}× ${pos.side}`;
    const pnlText = `${formatSignedPct(pos.pnlPct, 1)} · ${formatPrice(pos.equity)}`;
    const isProfit = pos.pnlPct >= 0;

    ctx.font = `700 9.5px ${FONTS.mono}`;
    const w1 = ctx.measureText(headline).width;
    ctx.font = `600 9.5px ${FONTS.mono}`;
    const w2 = ctx.measureText(pnlText).width;
    const pillW = Math.max(w1, w2) + 16;
    const pillH = 30;

    // Place pill on the INNER side (toward Rift, opposite the outer YOUR LIQ floor badge)
    let px: number;
    let py: number;
    if (bounds.slabW > pillW + 76) {
      px = pos.world === 'ALPHA' ? x + outerR + 10 : x - outerR - 10 - pillW;
      py = y - pillH * 0.5;
      // Keep cleanly clamped inside slab column
      px = clamp(px, bounds.slabX0 + 6, bounds.slabX1 - pillW - 6);
      py = clamp(py, topY + 6, bottomY - pillH - 6);

      // Tiny leader hairline from halo to pill
      ctx.strokeStyle = rgba(accentRgb, 0.55);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      if (px + pillW < x) {
        ctx.moveTo(x - outerR - 1, y);
        ctx.lineTo(px + pillW, y);
      } else {
        ctx.moveTo(x + outerR + 1, y);
        ctx.lineTo(px, y);
      }
      ctx.stroke();
    } else {
      px = clamp(x - pillW * 0.5, bounds.paneX0 + 6, bounds.paneX1 - pillW - 6);
      py = clamp(y + dir * (outerR + 8) - (dir < 0 ? pillH : 0), topY + 6, bottomY - pillH - 6);
    }

    traceChamferRect(ctx, px, py, pillW, pillH, 4);
    ctx.fillStyle = 'rgba(5, 7, 11, 0.93)';
    ctx.fill();
    ctx.strokeStyle = rgba(accentRgb, 0.85);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Vertical accent bar on inner edge of pill
    ctx.fillStyle = accentHex;
    ctx.fillRect(px + 1, py + 4, 2, pillH - 8);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 9.5px ${FONTS.mono}`;
    ctx.fillStyle = PALETTE.inkPrimary;
    ctx.fillText(headline, px + 8, py + 9.5);

    ctx.font = `700 9.5px ${FONTS.mono}`;
    ctx.fillStyle = isProfit ? PALETTE.mint : PALETTE.ember;
    ctx.fillText(pnlText, px + 8, py + 21);

    ctx.restore();
  }

  private drawPriceLaserRail(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number,
    alphaBounds: PaneBounds,
    omegaBounds: PaneBounds,
    topY: number,
    bottomY: number
  ): void {
    const y = clamp(this.priceToY(snap.solPrice, topY, bottomY), topY, bottomY);
    const py = Math.round(y) + 0.5;

    ctx.save();

    // Subtle thin glow halo spanning both worlds
    if (alphaBounds.paneW > 12) {
      const gL = ctx.createLinearGradient(0, y - 5, 0, y + 5);
      gL.addColorStop(0, rgba(PALETTE.alphaRgb, 0));
      gL.addColorStop(0.5, rgba(PALETTE.alphaRgb, 0.14));
      gL.addColorStop(1, rgba(PALETTE.alphaRgb, 0));
      ctx.fillStyle = gL;
      ctx.fillRect(alphaBounds.slabX0, y - 5, Math.max(0, xRift - alphaBounds.slabX0), 10);

      ctx.strokeStyle = rgba(PALETTE.alphaSpec, 0.72);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(alphaBounds.slabX0, py);
      ctx.lineTo(xRift - 2, py);
      ctx.stroke();
    }

    if (omegaBounds.paneW > 12) {
      const gR = ctx.createLinearGradient(0, y - 5, 0, y + 5);
      gR.addColorStop(0, rgba(PALETTE.omegaRgb, 0));
      gR.addColorStop(0.5, rgba(PALETTE.omegaRgb, 0.14));
      gR.addColorStop(1, rgba(PALETTE.omegaRgb, 0));
      ctx.fillStyle = gR;
      ctx.fillRect(xRift, y - 5, Math.max(0, omegaBounds.slabX1 - xRift), 10);

      ctx.strokeStyle = rgba(PALETTE.omegaSpec, 0.72);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(xRift + 2, py);
      ctx.lineTo(omegaBounds.slabX1, py);
      ctx.stroke();
    }

    // Crisp floating SOL/USD price flags on outer axis rails
    const priceLabel = formatPrice(snap.solPrice);
    ctx.font = `700 10px ${FONTS.mono}`;
    const fw = Math.max(56, ctx.measureText(priceLabel).width + 12);
    const fh = 19;

    const drawFlag = (fx: number, borderRgb: string) => {
      traceChamferRect(ctx, fx, y - fh * 0.5, fw, fh, 3);
      ctx.fillStyle = '#090D15';
      ctx.fill();
      ctx.strokeStyle = rgba(borderRgb, 0.9);
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(priceLabel, fx + fw * 0.5, y + 0.5);
    };

    if (alphaBounds.showAxis) {
      drawFlag(Math.max(4, alphaBounds.slabX0 - fw - 4), PALETTE.alphaRgb);
    } else if (alphaBounds.paneW > 85) {
      drawFlag(6, PALETTE.alphaRgb);
    }

    if (omegaBounds.showAxis) {
      drawFlag(Math.min(this.width - fw - 4, omegaBounds.slabX1 + 4), PALETTE.omegaRgb);
    } else if (omegaBounds.paneW > 85) {
      drawFlag(this.width - fw - 6, PALETTE.omegaRgb);
    }

    ctx.restore();
  }

  /**
   * The Dynamic pm-AMM Plasma Rift:
   * Aperture thickness & lattice density visually encode L_eff(t) = L_0 * sqrt(T - t).
   * Thins & crackles hotter as epoch expiry approaches!
   */
  private drawPlasmaRift(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number,
    topY: number,
    bottomY: number,
    gateY: number
  ): void {
    const lRatio = clamp(snap.lEffRatio, 0.04, 1);
    const late = snap.isLateWindow;
    const isFinalThree = snap.phase === 'LIVE' && snap.timeRemainingSec <= 3;

    // Harmonic squeeze inside final 3 seconds
    const squeezePulse =
      isFinalThree && !this.reducedMotion
        ? 1 - 0.35 * Math.abs(Math.sin(this.elapsed * 9.5))
        : 1;

    // Aperture visually encodes L_eff(t) = L_0 * sqrt(T - t)
    const halfW = lerp(2.5, 14.5, lRatio) * squeezePulse + this.siphonStrength * 3.5;
    const sheathW = halfW * 3.6 + (late ? 10 : 4);
    // Start cleanly below the Event Gate Horizon tension pill on desktop, or flush w/ towers on mobile
    const startY = this.width < 760 ? topY - 6 : Math.max(gateY + 34, topY - 6);
    const endY = this.height;

    ctx.save();

    // 1. Narrow directional additive refractive sheath (cyan left, magenta right)
    const sheathL = ctx.createLinearGradient(xRift - sheathW, 0, xRift, 0);
    sheathL.addColorStop(0, rgba(PALETTE.alphaRgb, 0));
    sheathL.addColorStop(1, rgba(late ? PALETTE.emberRgb : PALETTE.alphaRgb, 0.2 + (1 - lRatio) * 0.14));
    ctx.fillStyle = sheathL;
    ctx.fillRect(xRift - sheathW, startY, sheathW, endY - startY);

    const sheathR = ctx.createLinearGradient(xRift, 0, xRift + sheathW, 0);
    sheathR.addColorStop(0, rgba(late ? PALETTE.emberRgb : PALETTE.omegaRgb, 0.2 + (1 - lRatio) * 0.14));
    sheathR.addColorStop(1, rgba(PALETTE.omegaRgb, 0));
    ctx.fillStyle = sheathR;
    ctx.fillRect(xRift, startY, sheathW, endY - startY);

    // 2. Deep obsidian refractive core slit for unmistakable surgical contrast
    ctx.fillStyle = 'rgba(2, 4, 8, 0.88)';
    ctx.fillRect(xRift - halfW, startY, halfW * 2, endY - startY);

    // 3. Vertical lattice compression rungs (density scales inversely with L_eff!)
    const rungStep = lerp(9, 26, lRatio);
    ctx.strokeStyle = late
      ? rgba(PALETTE.emberRgb, 0.32)
      : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    const scrollOff = this.reducedMotion ? 0 : (this.elapsed * lerp(26, 8, lRatio)) % rungStep;
    for (let ry = topY + scrollOff; ry < bottomY; ry += rungStep) {
      ctx.moveTo(xRift - halfW + 1, ry);
      ctx.lineTo(xRift + halfW - 1, ry);
    }
    ctx.stroke();

    // 4. Dual opposing chromatic glass edge lips
    ctx.strokeStyle = rgba(PALETTE.alphaRgb, 0.88);
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(xRift - halfW, startY);
    ctx.lineTo(xRift - halfW, endY);
    ctx.stroke();

    ctx.strokeStyle = rgba(PALETTE.omegaRgb, 0.88);
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(xRift + halfW, startY);
    ctx.lineTo(xRift + halfW, endY);
    ctx.stroke();

    // 5. Procedural multi-harmonic jittered Bezier energy filaments
    const segs = 16;
    const segH = (bottomY - topY + 60) / segs;
    const fTop = Math.max(startY, topY - 12);
    const speed = lerp(7.8, 2.6, lRatio) + this.siphonStrength * 4.5;
    const tAnim = this.reducedMotion ? 0 : this.elapsed * speed;
    const btcTension = clamp(1 - Math.abs(snap.btcDeltaPct) / 0.8, 0, 1);

    const filaments = [
      { rgb: PALETTE.alphaRgb, width: 1.25, phase: 0.0, amp: halfW * 0.82, alpha: 0.8 },
      { rgb: PALETTE.omegaRgb, width: 1.25, phase: 2.1, amp: halfW * 0.82, alpha: 0.8 },
      {
        rgb: late ? PALETTE.amberRgb : PALETTE.whiteRgb,
        width: lerp(1.6, 0.95, lRatio),
        phase: 4.2,
        amp: Math.max(1.2, halfW * (0.45 + btcTension * 0.35)),
        alpha: 0.72 + (1 - lRatio) * 0.25,
      },
    ];

    for (let f = 0; f < filaments.length; f++) {
      const fl = filaments[f];
      ctx.beginPath();
      let prevX = xRift;
      let prevY = fTop;
      ctx.moveTo(prevX, prevY);
      for (let s = 1; s <= segs; s++) {
        const ny = fTop + s * segH;
        const wave =
          Math.sin(s * 0.95 + tAnim + fl.phase) * 0.62 +
          Math.sin(s * 2.35 - tAnim * 1.45 + fl.phase * 1.7) * 0.38;
        const env = s === segs ? 0 : 1;
        const nx = xRift + wave * fl.amp * env;
        const midY = (prevY + ny) * 0.5;
        ctx.quadraticCurveTo(prevX, midY, (prevX + nx) * 0.5, midY);
        prevX = nx;
        prevY = ny;
      }
      ctx.lineTo(xRift, fTop + segs * segH);
      ctx.strokeStyle = rgba(fl.rgb, fl.alpha);
      ctx.lineWidth = fl.width;
      ctx.stroke();
    }

    // 6. Hot crossing spark node where SOL/USD Laser Rail pierces the Rift
    const spotY = clamp(this.priceToY(snap.solPrice, topY, bottomY), topY, bottomY);
    const sparkR = 14 + (1 - lRatio) * 8;
    const sg = ctx.createRadialGradient(xRift, spotY, 1, xRift, spotY, sparkR);
    sg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    sg.addColorStop(0.35, rgba(late ? PALETTE.amberRgb : PALETTE.alphaRgb, 0.45));
    sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(xRift, spotY, sparkR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle fade mask right behind the bottom Siphon Bridge so HTML controls stay crisp
    const bridgeMask = ctx.createLinearGradient(0, this.height - 96, 0, this.height);
    bridgeMask.addColorStop(0, 'rgba(5, 7, 11, 0)');
    bridgeMask.addColorStop(1, 'rgba(5, 7, 11, 0.78)');
    ctx.fillStyle = bridgeMask;
    ctx.fillRect(xRift - sheathW, this.height - 96, sheathW * 2, 96);

    // 7. Compact integrated vertical Rift Telemetry badge (safely above Siphon Bridge!)
    if (snap.phase === 'LIVE' && xRift > 82 && xRift < this.width - 82 && this.height >= 420) {
      const badgeW = late ? 82 : 70;
      const badgeH = 36;
      // Place cleanly in upper-mid Rift zone (never overlapping SOL spark node!)
      let by = topY + 26;
      if (Math.abs(spotY - (by + badgeH * 0.5)) < 28) {
        by = bottomY - badgeH - 20;
      }
      const bx = xRift - badgeW * 0.5;

      traceChamferRect(ctx, bx, by, badgeW, badgeH, 4);
      ctx.fillStyle = 'rgba(5, 7, 11, 0.92)';
      ctx.fill();
      ctx.strokeStyle = late
        ? rgba(PALETTE.emberRgb, 0.8)
        : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // L_eff percentage text
      const pct = Math.round(clamp(snap.lEffRatio, 0, 1) * 100);
      ctx.font = `700 8.5px ${FONTS.mono}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = PALETTE.inkPrimary;
      ctx.fillText(`Leff ${pct}%`, xRift, by + 10);

      // Tiny hairline depth bar
      const barW = badgeW - 14;
      const barX = xRift - barW * 0.5;
      const barY = by + 17.5;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(barX, barY, barW, 2.5);

      const fillW = Math.max(2, barW * clamp(snap.lEffRatio, 0, 1));
      const bg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      if (late) {
        bg.addColorStop(0, PALETTE.amber);
        bg.addColorStop(1, PALETTE.ember);
      } else {
        bg.addColorStop(0, PALETTE.alpha);
        bg.addColorStop(1, PALETTE.omega);
      }
      ctx.fillStyle = bg;
      ctx.fillRect(barX, barY, fillW, 2.5);

      // Fee status row (`0% FEE` or `LATE X.X%`)
      const feeText =
        late && snap.lateFeeBps > 0
          ? `LATE ${(snap.lateFeeBps / 100).toFixed(1)}%`
          : '0% FEE';
      ctx.font = `600 8px ${FONTS.mono}`;
      ctx.fillStyle = late ? PALETTE.amber : PALETTE.mint;
      ctx.fillText(feeText, xRift, by + 28.5);
    }

    ctx.restore();
  }

  /**
   * Subtle integrated BTC / SOL-ETH Event Gate Horizon Bar above the Rift
   * showing live distance vs Strike K with tension arcs pulling right into the Rift apex.
   */
  private drawEventGateHorizon(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number,
    gateY: number,
    topY: number
  ): void {
    // Only render when enough horizontal channel exists between the two 224px top world plates
    if (this.width < 760 || snap.phase === 'SETTLED') return;

    const channelW = Math.max(140, this.width - 504);
    const barW = clamp(channelW * 0.42, 148, 224);
    const barH = 14;
    const cx = this.width * 0.5;
    const x0 = cx - barW * 0.5;
    const y0 = gateY - barH * 0.5;

    const isBtc = snap.gateKind === 'BTC_STRIKE';
    // Positive delta favors ALPHA (left), negative favors OMEGA (right)
    const rawSigned = isBtc ? snap.btcDeltaPct : snap.solEthSpreadPct;
    const norm = clamp(rawSigned / 1.2, -1, 1);
    const puckX = cx - norm * (barW * 0.42);
    const alphaWinning = rawSigned > 0;
    const accentRgb = alphaWinning ? PALETTE.alphaRgb : PALETTE.omegaRgb;
    const accentHex = alphaWinning ? PALETTE.alpha : PALETTE.omega;

    const deltaPillY = gateY + 19;
    const deltaPillH = 16;
    const riftApexY = Math.max(gateY + 34, topY - 6);

    ctx.save();

    // 1. Curved tension filaments pulling from the live puck & delta pill into the Rift apex node
    ctx.strokeStyle = rgba(accentRgb, 0.56);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(puckX, y0 + barH);
    ctx.bezierCurveTo(puckX, deltaPillY + 10, xRift, riftApexY - 8, xRift, riftApexY + 1);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(cx, deltaPillY + deltaPillH * 0.5);
    ctx.lineTo(xRift, riftApexY + 1);
    ctx.stroke();

    // Small crisp apex emitter diamond crowning the top of the plasma Rift
    ctx.fillStyle = accentHex;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(xRift, riftApexY - 3.5);
    ctx.lineTo(xRift + 3.5, riftApexY);
    ctx.lineTo(xRift, riftApexY + 3.5);
    ctx.lineTo(xRift - 3.5, riftApexY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 2. Sleek smoked-glass horizon scale plate
    traceChamferRect(ctx, x0, y0, barW, barH, 3);
    ctx.fillStyle = 'rgba(5, 7, 11, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // Track line with signed active fill from Strike K center notch to puck
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0 + 8, gateY);
    ctx.lineTo(x0 + barW - 8, gateY);
    ctx.stroke();

    ctx.fillStyle = rgba(accentRgb, 0.42);
    ctx.fillRect(Math.min(cx, puckX), gateY - 2, Math.abs(puckX - cx), 4);

    // Strike K center notch
    ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.6);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(cx) + 0.5, y0 + 2);
    ctx.lineTo(Math.round(cx) + 0.5, y0 + barH - 2);
    ctx.stroke();

    // Live event diamond puck
    ctx.fillStyle = accentHex;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(puckX, gateY - 4);
    ctx.lineTo(puckX + 4, gateY);
    ctx.lineTo(puckX, gateY + 4);
    ctx.lineTo(puckX - 4, gateY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 3. Compact symmetrical flanking labels (strictly clear of top plates & Rift)
    ctx.font = `600 8.5px ${FONTS.mono}`;
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'right';
    ctx.fillStyle = rgba(PALETTE.alphaRgb, alphaWinning ? 0.96 : 0.56);
    ctx.fillText(isBtc ? 'α > K' : 'α SOL', x0 - 7, gateY + 0.5);

    ctx.textAlign = 'left';
    ctx.fillStyle = rgba(PALETTE.omegaRgb, !alphaWinning ? 0.96 : 0.56);
    ctx.fillText(isBtc ? 'ω ≤ K' : 'ω ETH', x0 + barW + 7, gateY + 0.5);

    // 4. Crisp high-contrast signed delta pill centered cleanly beneath the horizon track
    const deltaLabel = isBtc
      ? `BTC ${snap.btcDeltaUsd >= 0 ? '+' : '-'}$${Math.abs(snap.btcDeltaUsd).toFixed(0)} · ${formatSignedPct(snap.btcDeltaPct, 2)}`
      : `SOL vs ETH · ${formatSignedPct(snap.solEthSpreadPct, 2)}`;
    ctx.font = `700 8.5px ${FONTS.mono}`;
    const dpW = Math.min(barW + 24, ctx.measureText(deltaLabel).width + 16);
    const dpX = cx - dpW * 0.5;
    const dpY = deltaPillY - deltaPillH * 0.5;

    traceChamferRect(ctx, dpX, dpY, dpW, deltaPillH, 3);
    ctx.fillStyle = 'rgba(5, 7, 11, 0.94)';
    ctx.fill();
    ctx.strokeStyle = rgba(accentRgb, 0.72);
    ctx.lineWidth = 0.85;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = alphaWinning ? PALETTE.alphaSpec : PALETTE.omegaSpec;
    ctx.fillText(deltaLabel, cx, deltaPillY + 0.5);

    ctx.restore();
  }

  /**
   * Hold-to-Siphon Magnetic Plasma Energy Beam crossing the pm-AMM Rift
   * from source pool straight onto target universe's USER CAPSULE.
   */
  private drawSiphonBeam(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number,
    topY: number,
    bottomY: number
  ): void {
    const strength = clamp(this.siphonStrength, 0, 1);
    const fromW: WorldId = this.siphonDir === 'TO_ALPHA' ? 'OMEGA' : 'ALPHA';
    const toW: WorldId = this.siphonDir === 'TO_ALPHA' ? 'ALPHA' : 'OMEGA';
    const srcTheme = worldTheme(fromW);
    const dstTheme = worldTheme(toW);

    const src = this.getSiphonEndpoint(fromW, xRift, topY, bottomY);
    const dst = this.getSiphonEndpoint(toW, xRift, topY, bottomY);
    const throatY = lerp(src.y, dst.y, 0.5);

    const c1x = lerp(src.x, xRift, 0.58);
    const c2x = lerp(xRift, dst.x, 0.42);
    const chargeBoost = 1 + clamp(snap.siphonCharge01, 0, 1) * 0.65;

    ctx.save();

    const beamGrad = ctx.createLinearGradient(src.x, src.y, dst.x, dst.y);
    beamGrad.addColorStop(0, rgba(srcTheme.rgb, 0.18 * strength));
    beamGrad.addColorStop(0.42, rgba(srcTheme.rgb, 0.72 * strength));
    beamGrad.addColorStop(0.5, rgba(PALETTE.whiteRgb, 0.95 * strength));
    beamGrad.addColorStop(0.58, rgba(dstTheme.rgb, 0.85 * strength));
    beamGrad.addColorStop(1, rgba(dstTheme.rgb, 0.98 * strength));

    // Wide soft outer plasma sheath
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = (10 + 4 * Math.sin(this.elapsed * 22)) * strength * chargeBoost;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.22 * strength;
    ctx.beginPath();
    ctx.moveTo(src.x, src.y);
    ctx.bezierCurveTo(c1x, throatY, c2x, throatY, dst.x, dst.y);
    ctx.stroke();

    // 3 oscillating magnetic Bezier filaments converging at the Rift throat
    ctx.globalAlpha = strength;
    const strandCount = 3;
    for (let s = 0; s < strandCount; s++) {
      const offset =
        (s - 1) * 18 +
        (this.reducedMotion ? 0 : Math.sin(this.elapsed * 18 + s * 2.1) * 11 * chargeBoost);

      ctx.strokeStyle = s === 1 ? rgba(PALETTE.whiteRgb, 0.95 * strength) : beamGrad;
      ctx.lineWidth = s === 1 ? 2.1 * chargeBoost : 1.15;
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.bezierCurveTo(c1x, throatY + offset, c2x, throatY - offset * 0.75, dst.x, dst.y);
      ctx.stroke();
    }

    // Blazing Rift throat refractive vortex lens
    const lensR = (20 + chargeBoost * 10) * strength;
    const lens = ctx.createRadialGradient(xRift, throatY, 1, xRift, throatY, lensR);
    lens.addColorStop(0, rgba(PALETTE.whiteRgb, 0.96 * strength));
    lens.addColorStop(0.38, rgba(dstTheme.rgb, 0.62 * strength));
    lens.addColorStop(1, rgba(dstTheme.rgb, 0));
    ctx.fillStyle = lens;
    ctx.beginPath();
    ctx.arc(xRift, throatY, lensR, 0, Math.PI * 2);
    ctx.fill();

    // Rotating precision diamond aperture at the Rift crossing
    ctx.save();
    ctx.translate(xRift, throatY);
    ctx.rotate(this.reducedMotion ? 0 : this.elapsed * 3.8 * (toW === 'ALPHA' ? -1 : 1));
    const dr = 10 * strength * chargeBoost;
    ctx.strokeStyle = rgba(PALETTE.whiteRgb, 0.85 * strength);
    ctx.lineWidth = 1.15;
    ctx.strokeRect(-dr * 0.7, -dr * 0.7, dr * 1.4, dr * 1.4);
    ctx.restore();

    // Crisp animated flow chevron indicator above the throat
    const dirSign = toW === 'ALPHA' ? -1 : 1;
    ctx.font = `700 10px ${FONTS.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = dstTheme.spec;
    ctx.fillText(
      toW === 'ALPHA' ? '◄◄ SIPHON α' : 'SIPHON ω ►►',
      xRift + dirSign * 4,
      throatY - 22
    );

    // Source drain ring
    ctx.strokeStyle = rgba(srcTheme.rgb, 0.55 * strength);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(src.x, src.y, 12 + (1 - (this.elapsed * 2.2) % 1) * 14, 0, Math.PI * 2);
    ctx.stroke();

    // Target intake shield flare arc
    ctx.strokeStyle = rgba(dstTheme.rgb, 0.9 * strength);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(dst.x, dst.y, 23 + Math.sin(this.elapsed * 24) * 2.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  private drawCollapseFinaleOverlay(
    ctx: CanvasRenderingContext2D,
    snap: FrameSnapshot,
    xRift: number
  ): void {
    // 1. Vertical white-gold singularity flash at T = 0
    if (this.singularityTimer > 0) {
      const t = clamp(this.singularityTimer / 0.85, 0, 1);
      const env = Math.pow(t, 1.5);
      const w = 160 * env + 8;
      ctx.save();
      const sg = ctx.createLinearGradient(xRift - w, 0, xRift + w, 0);
      sg.addColorStop(0, rgba(PALETTE.goldRgb, 0));
      sg.addColorStop(0.42, rgba(PALETTE.goldRgb, 0.42 * env));
      sg.addColorStop(0.5, rgba(PALETTE.whiteRgb, 0.96 * env));
      sg.addColorStop(0.58, rgba(PALETTE.goldRgb, 0.42 * env));
      sg.addColorStop(1, rgba(PALETTE.goldRgb, 0));
      ctx.fillStyle = sg;
      ctx.fillRect(xRift - w, 0, w * 2, this.height);
      ctx.restore();
    }

    // 2. Winning universe radial golden-tinted observatory caustics
    if ((snap.phase === 'COLLAPSING' || snap.phase === 'SETTLED') && snap.winnerWorld) {
      const p = clamp(snap.collapseProgress || 1, 0, 1);
      const winTheme = worldTheme(snap.winnerWorld);
      const cx = this.width * 0.5;
      const cy = this.height * 0.46;
      const maxR = Math.hypot(this.width, this.height) * 0.55;

      ctx.save();
      const cg = ctx.createRadialGradient(cx, cy, 10, cx, cy, maxR);
      cg.addColorStop(0, rgba(PALETTE.goldRgb, 0.14 * p));
      cg.addColorStop(0.38, rgba(winTheme.rgb, 0.08 * p));
      cg.addColorStop(1, 'rgba(5, 7, 11, 0)');
      ctx.fillStyle = cg;
      ctx.fillRect(0, 0, this.width, this.height);

      // Subtle expanding crisp golden victory rings
      const rot = this.reducedMotion ? 0 : this.elapsed * 0.18;
      ctx.strokeStyle = rgba(PALETTE.goldRgb, 0.16 * p);
      ctx.lineWidth = 1;
      for (let k = 0; k < 2; k++) {
        const r = (180 + k * 115) * (0.88 + 0.12 * p);
        ctx.beginPath();
        ctx.arc(cx, cy, r, rot + k, rot + k + Math.PI * 1.45);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private updateHoverHitTest(): void {
    const px = this.pointerX;
    const py = this.pointerY;
    let found: HoverTarget | null = null;
    let key = '';

    // Keep bottom Siphon Bridge region clear so canvas tooltips never fight HUD buttons
    if (
      py > this.height - SAFE_ZONES.bottom &&
      Math.abs(px - this.width * 0.5) < SAFE_ZONES.siphonBridgeHalf
    ) {
      this.hoveredTarget = null;
      this.emitHoverIfChanged(null, '');
      return;
    }

    // 1. Capsules take priority (user first, then NPC)
    let bestDist = Infinity;
    for (let i = this.capsuleHits.length - 1; i >= 0; i--) {
      const c = this.capsuleHits[i];
      const d = Math.hypot(px - c.x, py - c.y);
      if (d <= c.radius && (c.isUser || d < bestDist)) {
        bestDist = d;
        found = {
          kind: 'capsule',
          world: c.world,
          isUser: c.isUser,
          handle: c.handle,
          side: c.side,
          leverage: c.leverage,
          margin: c.margin,
          entryPrice: c.entryPrice,
          liqPrice: c.liqPrice,
          pnlPct: c.pnlPct,
          distanceToLiqPct: c.distanceToLiqPct,
          liquidated: c.liquidated,
          screenX: c.x,
          screenY: c.y,
        };
        key = `cap:${c.world}:${c.id}`;
        if (c.isUser) break;
      }
    }

    // 2. Otherwise check intact glass liquidation floors
    if (!found) {
      let bestDy = 10;
      for (let i = 0; i < this.floorHits.length; i++) {
        const f = this.floorHits[i];
        if (px >= f.x0 - 4 && px <= f.x1 + 4) {
          const dy = Math.abs(py - f.y);
          if (dy <= bestDy) {
            bestDy = dy;
            found = {
              kind: 'floor',
              world: f.world,
              floor: f.floor,
              screenX: px,
              screenY: f.y,
            };
            key = `flr:${f.world}:${f.floor.id}`;
          }
        }
      }
    }

    this.hoveredTarget = found;
    this.emitHoverIfChanged(found, key);
  }

  private emitHoverIfChanged(target: HoverTarget | null, key: string): void {
    if (key === this.lastEmittedHoverKey) return;
    this.lastEmittedHoverKey = key;
    this.callbacks.onHoverItem?.(target);
  }

  private drawHoverTooltip(
    ctx: CanvasRenderingContext2D,
    target: HoverTarget,
    solPrice: number
  ): void {
    const theme = worldTheme(target.world);
    const lines: Array<{ k: string; v: string; color?: string }> = [];
    let title = '';
    let subtitle = '';

    if (target.kind === 'floor') {
      const f = target.floor;
      const distPct = ((f.levelPrice - solPrice) / Math.max(0.01, solPrice)) * 100;
      const distBps = Math.round(distPct * 100);
      title = `${f.leverageLabel} ${f.side} GLASS FLOOR`;
      subtitle = `${target.world} TIMELINE · CLICK TO SELECT`;
      lines.push({ k: 'LIQ PRICE', v: formatPrice(f.levelPrice), color: '#FFFFFF' });
      lines.push({
        k: 'DISTANCE',
        v: `${formatSignedPct(distPct, 2)} (${distBps >= 0 ? '+' : ''}${distBps} bps)`,
        color: Math.abs(distPct) < 1.2 ? PALETTE.amber : theme.spec,
      });
      lines.push({
        k: 'AT RISK',
        v: `${formatCompactUsd(f.totalMarginAtRisk)} · ${f.capsuleCount} ${f.capsuleCount === 1 ? 'POD' : 'PODS'}`,
      });
      if (f.crackedPct > 0.05) {
        lines.push({
          k: 'STRESS',
          v: `${Math.round(f.crackedPct * 100)}% FRACTURED`,
          color: PALETTE.ember,
        });
      }
    } else {
      const distBps = Math.round(target.distanceToLiqPct * 100);
      title = target.isUser ? `YOUR POSITION · ${target.world}` : `${target.handle} · ${target.world}`;
      subtitle = `${Math.round(target.leverage)}× ${target.side} CONDITIONAL PERP`;
      lines.push({ k: 'MARGIN', v: formatCompactUsd(target.margin), color: '#FFFFFF' });
      lines.push({ k: 'ENTRY', v: formatPrice(target.entryPrice) });
      lines.push({ k: 'LIQ FLOOR', v: formatPrice(target.liqPrice), color: theme.spec });
      lines.push({
        k: 'BUFFER',
        v: `${target.distanceToLiqPct.toFixed(2)}% (${distBps} bps)`,
        color: target.distanceToLiqPct < 1.3 ? PALETTE.amber : PALETTE.inkSecondary,
      });
      lines.push({
        k: 'LIVE PNL',
        v: formatSignedPct(target.pnlPct, 2),
        color: target.pnlPct >= 0 ? PALETTE.mint : PALETTE.ember,
      });
    }

    const cardW = 216;
    const cardH = 38 + lines.length * 16 + 8;
    const anchorX = target.screenX;
    const anchorY = target.screenY;

    // Clamped cleanly inside viewport & outside HUD safe zones
    let tx = anchorX + 16;
    if (tx + cardW > this.width - 14) {
      tx = anchorX - cardW - 16;
    }
    tx = clamp(tx, 14, this.width - cardW - 14);
    const ty = clamp(anchorY - cardH * 0.5, SAFE_ZONES.top + 6, this.height - SAFE_ZONES.bottom - cardH - 6);

    ctx.save();
    traceChamferRect(ctx, tx, ty, cardW, cardH, 5);
    ctx.fillStyle = 'rgba(6, 10, 17, 0.95)';
    ctx.fill();
    ctx.strokeStyle = rgba(theme.rgb, 0.72);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Top specular accent rule
    ctx.fillStyle = theme.hex;
    ctx.fillRect(tx + 6, ty, cardW - 12, 1.5);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 10.5px ${FONTS.display}`;
    ctx.fillStyle = PALETTE.inkPrimary;
    ctx.fillText(title, tx + 11, ty + 9);

    ctx.font = `600 8px ${FONTS.mono}`;
    ctx.fillStyle = rgba(theme.rgb, 0.88);
    ctx.fillText(subtitle, tx + 11, ty + 23);

    // Subtle hairline separator
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(tx + 11, ty + 35, cardW - 22, 1);

    let ry = ty + 42;
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i];
      ctx.font = `500 9px ${FONTS.mono}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = PALETTE.inkMuted;
      ctx.fillText(row.k, tx + 11, ry);

      ctx.font = `600 9.5px ${FONTS.mono}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = row.color ?? PALETTE.inkPrimary;
      ctx.fillText(row.v, tx + cardW - 11, ry);
      ry += 16;
    }

    ctx.restore();
  }
}
