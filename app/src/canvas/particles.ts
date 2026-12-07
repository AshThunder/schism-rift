/**
 * SCHISM: RIFT — Pre-Allocated Particle Pool, Glass-Shatter Physics & Liquidation Stamp
 * Hard cap <= 260 live particles to guarantee rock-solid 60fps during multi-floor cascades.
 */

import type { WorldId } from '../types/protocol';
import { SHARD_SHAPES, evalCubicBezier, traceChamferRect } from './glassGeometry';
import { FONTS, PALETTE, clamp, lerp, rgba, smoothstep, worldTheme } from './palette';

export const MAX_PARTICLES = 260;

type ParticleKind = 'SHARD' | 'SPARK' | 'PACKET' | 'RING' | 'ASH' | 'MOTE';

interface Particle {
  active: boolean;
  kind: ParticleKind;
  age: number;
  life: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  angle: number;
  spin: number;
  size: number;
  sizeEnd: number;
  shapeIdx: number;
  rgb: string;
  specHex: string;
  alpha: number;
  glintPhase: number;
  // For Bezier PACKET particles riding the Siphon beam
  bx0: number;
  by0: number;
  bcx1: number;
  bcy1: number;
  bcx2: number;
  bcy2: number;
  bx1: number;
  by1: number;
}

export interface BreachFlash {
  world: WorldId;
  y: number;
  age: number;
  life: number;
  rgb: string;
  isUser: boolean;
}

export interface SplitRipple {
  age: number;
  life: number;
  amountUsdc: number;
}

export interface FloatingCallout {
  id: number;
  coalesceKey?: string;
  accumValue?: number;
  x: number;
  y: number;
  vy: number;
  age: number;
  life: number;
  text: string;
  subtext?: string;
  rgb: string;
  world?: WorldId;
  scale: number;
}

export interface LiqStampState {
  world: WorldId;
  age: number;
  /** Hero centered hold duration before smooth dock retraction */
  holdSec: number;
  dockSec: number;
  otherWorldProb: number;
  leverageLabel: string;
  marginLost: number;
  active: boolean;
}

function createEmptyParticle(): Particle {
  return {
    active: false,
    kind: 'SPARK',
    age: 0,
    life: 1,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    gravity: 0,
    drag: 0.99,
    angle: 0,
    spin: 0,
    size: 4,
    sizeEnd: 4,
    shapeIdx: 0,
    rgb: PALETTE.alphaRgb,
    specHex: PALETTE.alphaSpec,
    alpha: 1,
    glintPhase: 0,
    bx0: 0,
    by0: 0,
    bcx1: 0,
    bcy1: 0,
    bcx2: 0,
    bcy2: 0,
    bx1: 0,
    by1: 0,
  };
}

export class ParticleSystem {
  private readonly pool: Particle[];
  private cursor = 0;
  private activeCount = 0;
  private rngState = 0x9e3779b9;
  private calloutSeq = 1;

  public flashes: BreachFlash[] = [];
  public splitRipples: SplitRipple[] = [];
  public callouts: FloatingCallout[] = [];
  public stamps: Record<WorldId, LiqStampState> = {
    ALPHA: {
      world: 'ALPHA',
      age: 0,
      holdSec: 2.6,
      dockSec: 0.55,
      otherWorldProb: 0.5,
      leverageLabel: '25×',
      marginLost: 0,
      active: false,
    },
    OMEGA: {
      world: 'OMEGA',
      age: 0,
      holdSec: 2.6,
      dockSec: 0.55,
      otherWorldProb: 0.5,
      leverageLabel: '25×',
      marginLost: 0,
      active: false,
    },
  };

  constructor() {
    this.pool = new Array<Particle>(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool[i] = createEmptyParticle();
    }
  }

  private rand(): number {
    let s = this.rngState;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rngState = s >>> 0;
    return this.rngState / 4294967296;
  }

  private acquire(allowStealLowPriority = true): Particle | null {
    // 1. Scan for inactive slot
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const idx = (this.cursor + i) % MAX_PARTICLES;
      const p = this.pool[idx];
      if (!p.active) {
        this.cursor = (idx + 1) % MAX_PARTICLES;
        p.active = true;
        p.age = 0;
        this.activeCount++;
        return p;
      }
    }
    if (!allowStealLowPriority) return null;

    // 2. Hard cap reached — recycle oldest MOTE/SPARK first, else oldest particle
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.pool[i];
      const priorityBias = p.kind === 'MOTE' ? 2.5 : p.kind === 'SPARK' ? 1.4 : 0;
      const score = p.age / (p.life || 1) + priorityBias;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return null;
    const p = this.pool[bestIdx];
    p.active = true;
    p.age = 0;
    return p;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public clearAll(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool[i].active = false;
    }
    this.activeCount = 0;
    this.flashes.length = 0;
    this.splitRipples.length = 0;
    this.callouts.length = 0;
    this.stamps.ALPHA.active = false;
    this.stamps.OMEGA.active = false;
  }

  public clearStamp(world: WorldId): void {
    this.stamps[world].active = false;
  }

  public triggerStamp(
    world: WorldId,
    otherWorldProb: number,
    leverageLabel: string,
    marginLost: number,
    startDocked = false
  ): void {
    const s = this.stamps[world];
    s.active = true;
    s.age = startDocked ? s.holdSec + s.dockSec : 0;
    s.otherWorldProb = otherWorldProb;
    s.leverageLabel = leverageLabel;
    s.marginLost = marginLost;
  }

  public updateStampProb(world: WorldId, otherWorldProb: number): void {
    if (this.stamps[world].active) {
      this.stamps[world].otherWorldProb = otherWorldProb;
    }
  }

  /**
   * Spawns 28-44 rotating beveled glass shards + velocity breach sparks + white-hot hairline scar.
   */
  public spawnGlassShatter(
    world: WorldId,
    xLeft: number,
    xRight: number,
    y: number,
    isUser: boolean,
    impactDirY: number // -1 if price surged up through short floor, +1 if dropped down through long floor
  ): void {
    const theme = worldTheme(world);
    const span = Math.max(40, xRight - xLeft);
    const shardCount = isUser ? 42 : 28;
    const sparkCount = isUser ? 18 : 10;

    // White-hot horizontal breach flash scar
    this.flashes.push({
      world,
      y,
      age: 0,
      life: isUser ? 0.42 : 0.28,
      rgb: theme.rgb,
      isUser,
    });
    if (this.flashes.length > 8) {
      this.flashes.shift();
    }

    // Center breach shockwave ring
    this.spawnRing((xLeft + xRight) * 0.5, y, 12, isUser ? 148 : 88, isUser ? 0.52 : 0.36, theme.rgb, isUser ? 0.9 : 0.55);
    if (isUser) {
      this.spawnRing((xLeft + xRight) * 0.5, y, 6, 86, 0.32, PALETTE.whiteRgb, 0.95);
    }

    // Beveled Voronoi/triangle glass shards tumbling with gravity & angular momentum
    for (let i = 0; i < shardCount; i++) {
      const p = this.acquire(true);
      if (!p) break;
      const frac = (i + 0.15 + this.rand() * 0.7) / shardCount;
      const sx = xLeft + frac * span;
      const centerBias = (frac - 0.5) * 2; // -1..1

      p.kind = 'SHARD';
      p.x = sx;
      p.y = y + (this.rand() - 0.5) * 8;
      p.vx = centerBias * (75 + this.rand() * 145) + (this.rand() - 0.5) * 90;
      p.vy = impactDirY * (70 + this.rand() * 175) - (40 + this.rand() * 120);
      p.gravity = 420 + this.rand() * 240;
      p.drag = 0.986;
      p.angle = this.rand() * Math.PI * 2;
      p.spin = (this.rand() > 0.5 ? 1 : -1) * (3.2 + this.rand() * 8.4);
      p.size = (isUser ? 5.5 : 4.2) + this.rand() * (isUser ? 11.5 : 8.5);
      p.sizeEnd = p.size * 0.85;
      p.life = (isUser ? 1.15 : 0.85) + this.rand() * 0.75;
      p.shapeIdx = Math.floor(this.rand() * SHARD_SHAPES.length);
      p.rgb = this.rand() > 0.22 ? theme.rgb : PALETTE.whiteRgb;
      p.specHex = theme.spec;
      p.alpha = isUser ? 0.95 : 0.78;
      p.glintPhase = this.rand() * Math.PI * 2;
    }

    // Crisp velocity-aligned breach sparks
    for (let i = 0; i < sparkCount; i++) {
      const p = this.acquire(true);
      if (!p) break;
      const sx = xLeft + this.rand() * span;
      p.kind = 'SPARK';
      p.x = sx;
      p.y = y + (this.rand() - 0.5) * 4;
      p.vx = (this.rand() - 0.5) * 340;
      p.vy = impactDirY * (120 + this.rand() * 260) + (this.rand() - 0.5) * 140;
      p.gravity = 190;
      p.drag = 0.95;
      p.size = 1.6 + this.rand() * 1.4;
      p.sizeEnd = 0.4;
      p.life = 0.26 + this.rand() * 0.34;
      p.rgb = this.rand() > 0.45 ? PALETTE.whiteRgb : theme.rgb;
      p.specHex = theme.spec;
      p.alpha = 0.95;
      p.angle = 0;
      p.spin = 0;
      p.glintPhase = 0;
    }
  }

  /** Spawns an expanding geometric shockwave ring. */
  public spawnRing(
    x: number,
    y: number,
    startR: number,
    endR: number,
    life: number,
    rgb: string,
    alpha = 0.85
  ): void {
    const p = this.acquire(true);
    if (!p) return;
    p.kind = 'RING';
    p.x = x;
    p.y = y;
    p.vx = 0;
    p.vy = 0;
    p.gravity = 0;
    p.drag = 1;
    p.size = startR;
    p.sizeEnd = endR;
    p.life = life;
    p.rgb = rgb;
    p.specHex = '#FFFFFF';
    p.alpha = alpha;
    p.angle = 0;
    p.spin = 0;
  }

  /** Spawns a glowing energy packet streaking along a cubic Bezier siphon beam. */
  public spawnSiphonPacket(
    x0: number,
    y0: number,
    cx1: number,
    cy1: number,
    cx2: number,
    cy2: number,
    x1: number,
    y1: number,
    rgb: string,
    life = 0.34,
    size = 3.2
  ): void {
    const p = this.acquire(true);
    if (!p) return;
    p.kind = 'PACKET';
    p.bx0 = x0;
    p.by0 = y0;
    p.bcx1 = cx1;
    p.bcy1 = cy1;
    p.bcx2 = cx2;
    p.bcy2 = cy2;
    p.bx1 = x1;
    p.by1 = y1;
    p.x = x0;
    p.y = y0;
    p.life = life;
    p.size = size;
    p.sizeEnd = size * 0.6;
    p.rgb = rgb;
    p.specHex = '#FFFFFF';
    p.alpha = 1;
    p.angle = 0;
    p.spin = 0;
  }

  /** Spawns rising glowing ember ash polygons as the losing universe collapses. */
  public spawnCollapseAsh(
    loser: WorldId,
    xLeft: number,
    xRight: number,
    yTop: number,
    yBottom: number,
    count: number
  ): void {
    const theme = worldTheme(loser);
    const spanX = Math.max(20, xRight - xLeft);
    const spanY = Math.max(40, yBottom - yTop);
    for (let i = 0; i < count; i++) {
      const p = this.acquire(true);
      if (!p) break;
      p.kind = 'ASH';
      p.x = xLeft + this.rand() * spanX;
      p.y = yTop + this.rand() * spanY;
      p.vx = (loser === 'OMEGA' ? 1 : -1) * (14 + this.rand() * 55) + (this.rand() - 0.5) * 40;
      p.vy = -(35 + this.rand() * 110); // rising embers into obsidian void
      p.gravity = -18; // gentle thermal updraft
      p.drag = 0.992;
      p.angle = this.rand() * Math.PI * 2;
      p.spin = (this.rand() - 0.5) * 4.5;
      p.size = 3.5 + this.rand() * 9.5;
      p.sizeEnd = 0.5;
      p.life = 1.6 + this.rand() * 1.9;
      p.shapeIdx = Math.floor(this.rand() * SHARD_SHAPES.length);
      p.rgb = this.rand() > 0.35 ? theme.rgb : PALETTE.emberRgb;
      p.specHex = this.rand() > 0.5 ? theme.spec : PALETTE.gold;
      p.alpha = 0.85;
      p.glintPhase = this.rand() * Math.PI * 2;
    }
  }

  /** Spawns subtle ambient Rift ionization mote (never steals active shatter shards). */
  public spawnRiftMote(x: number, y: number, rgb: string, speedScale = 1): void {
    if (this.activeCount > MAX_PARTICLES - 56) return; // keep headroom for shatter bursts
    const p = this.acquire(false);
    if (!p) return;
    p.kind = 'MOTE';
    p.x = x + (this.rand() - 0.5) * 14;
    p.y = y;
    p.vx = (this.rand() - 0.5) * 18 * speedScale;
    p.vy = -(16 + this.rand() * 36) * speedScale;
    p.gravity = 0;
    p.drag = 0.995;
    p.size = 1.1 + this.rand() * 1.4;
    p.sizeEnd = 0.2;
    p.life = 0.8 + this.rand() * 0.9;
    p.rgb = rgb;
    p.specHex = '#FFFFFF';
    p.alpha = 0.55;
    p.angle = 0;
    p.spin = 0;
  }

  public spawnSplitRipple(amountUsdc: number): void {
    this.splitRipples.push({ age: 0, life: 0.72, amountUsdc });
    if (this.splitRipples.length > 4) this.splitRipples.shift();
  }

  /**
   * Spawns or coalesces an anti-stacked floating telemetry callout label.
   * Passing `coalesceKey` updates an existing matching callout in-place (and accumulates
   * numeric totals when `accumDelta` + `formatAccum` are provided) so rapid pulses never pile up.
   */
  public spawnCallout(
    x: number,
    y: number,
    text: string,
    rgb: string,
    opts?: {
      subtext?: string;
      world?: WorldId;
      life?: number;
      scale?: number;
      vy?: number;
      coalesceKey?: string;
      accumDelta?: number;
      formatAccum?: (total: number) => string;
    }
  ): void {
    const key = opts?.coalesceKey;
    if (key) {
      for (let i = this.callouts.length - 1; i >= 0; i--) {
        const existing = this.callouts[i];
        if (existing.coalesceKey === key) {
          const nextTotal = (existing.accumValue ?? 0) + (opts?.accumDelta ?? 0);
          existing.accumValue = nextTotal;
          existing.text = opts?.formatAccum ? opts.formatAccum(nextTotal) : text;
          if (opts?.subtext !== undefined) existing.subtext = opts.subtext;
          existing.rgb = rgb;
          existing.x = lerp(existing.x, x, 0.45);
          existing.y = lerp(existing.y, y, 0.35);
          existing.age = Math.min(existing.age, 0.14);
          existing.life = opts?.life ?? existing.life;
          return;
        }
      }
    }

    // Enforce generous >= 40px vertical clearance from nearby active callouts
    let adjustedY = y;
    for (let pass = 0; pass < 3; pass++) {
      let shifted = false;
      for (let i = this.callouts.length - 1; i >= 0; i--) {
        const c = this.callouts[i];
        if (Math.abs(c.x - x) < 155 && Math.abs(c.y - adjustedY) < 40) {
          adjustedY = c.y - 40;
          shifted = true;
        }
      }
      if (!shifted) break;
    }

    const initTotal = opts?.accumDelta ?? 0;
    this.callouts.push({
      id: this.calloutSeq++,
      coalesceKey: key,
      accumValue: initTotal,
      x,
      y: adjustedY,
      vy: opts?.vy ?? -22,
      age: 0,
      life: opts?.life ?? 1.45,
      text: opts?.formatAccum ? opts.formatAccum(initTotal) : text,
      subtext: opts?.subtext,
      rgb,
      world: opts?.world,
      scale: opts?.scale ?? 1,
    });
    if (this.callouts.length > 6) {
      this.callouts.shift();
    }
  }

  /** Advances physics simulation by dt seconds. */
  public update(dt: number, freezePhysics: boolean): void {
    // Stamps & flashes still subtly tick even on tiny hitstop
    for (const w of ['ALPHA', 'OMEGA'] as const) {
      if (this.stamps[w].active) {
        this.stamps[w].age += dt;
      }
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].age += dt;
      if (this.flashes[i].age >= this.flashes[i].life) {
        this.flashes.splice(i, 1);
      }
    }

    for (let i = this.splitRipples.length - 1; i >= 0; i--) {
      this.splitRipples[i].age += dt;
      if (this.splitRipples[i].age >= this.splitRipples[i].life) {
        this.splitRipples.splice(i, 1);
      }
    }

    if (freezePhysics) return;

    const dragPow = dt * 60;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.activeCount--;
        continue;
      }

      if (p.kind === 'PACKET') {
        const t = clamp(p.age / p.life, 0, 1);
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) * 0.5;
        const pt = evalCubicBezier(
          p.bx0,
          p.by0,
          p.bcx1,
          p.bcy1,
          p.bcx2,
          p.bcy2,
          p.bx1,
          p.by1,
          eased
        );
        p.x = pt.x;
        p.y = pt.y;
        p.angle = Math.atan2(pt.ty, pt.tx);
        continue;
      }

      if (p.kind === 'RING') continue;

      const d = p.drag < 1 ? Math.pow(p.drag, dragPow) : 1;
      p.vx *= d;
      p.vy = p.vy * d + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.age += dt;
      c.y += c.vy * dt;
      c.vy *= Math.pow(0.95, dragPow);
      if (c.age >= c.life) {
        this.callouts.splice(i, 1);
      }
    }
  }

  /** Renders all pooled particles & breach flashes. */
  public renderParticles(
    ctx: CanvasRenderingContext2D,
    xRift: number,
    width: number
  ): void {
    // 1. Horizontal white-hot breach hairline flash scars
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      const t = clamp(f.age / f.life, 0, 1);
      const env = Math.pow(1 - t, 2.2);
      const x0 = f.world === 'ALPHA' ? 0 : xRift;
      const x1 = f.world === 'ALPHA' ? xRift : width;
      const bandH = (f.isUser ? 34 : 18) * (1 - t * 0.45);

      ctx.save();
      const grad = ctx.createLinearGradient(0, f.y - bandH, 0, f.y + bandH);
      grad.addColorStop(0, rgba(f.rgb, 0));
      grad.addColorStop(0.5, rgba(f.rgb, (f.isUser ? 0.42 : 0.24) * env));
      grad.addColorStop(1, rgba(f.rgb, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(x0, f.y - bandH, x1 - x0, bandH * 2);

      // Core razor white flash line
      ctx.strokeStyle = rgba(PALETTE.whiteRgb, (f.isUser ? 0.98 : 0.8) * env);
      ctx.lineWidth = f.isUser ? 2.4 * (1 - t * 0.5) : 1.5;
      ctx.beginPath();
      ctx.moveTo(x0, f.y);
      ctx.lineTo(x1, f.y);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Pooled particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const t = clamp(p.age / p.life, 0, 1);

      if (p.kind === 'SHARD') {
        const fade = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
        const a = p.alpha * fade;
        const sz = lerp(p.size, p.sizeEnd, t);
        const shape = SHARD_SHAPES[p.shapeIdx];
        // Specular glint spikes twice per full spin (like real tumbling tempered glass)
        const glint = Math.pow(Math.abs(Math.cos(p.angle * 1.8 + p.glintPhase)), 6);

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        // Subtle 3D tumbling foreshortening along local y-axis
        const flipScale = 0.38 + 0.62 * Math.abs(Math.sin(p.angle * 0.9 + p.glintPhase));
        ctx.scale(1, flipScale);

        // Outer glass polygon
        ctx.beginPath();
        for (let k = 0; k < shape.pts.length; k++) {
          const px = shape.pts[k][0] * sz;
          const py = shape.pts[k][1] * sz;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();

        // Translucent tinted glass body brightening cleanly to white on glint angle
        if (glint > 0.55) {
          ctx.fillStyle = rgba(PALETTE.whiteRgb, a * (0.45 + glint * 0.48));
        } else {
          ctx.fillStyle = rgba(p.rgb, a * (0.24 + glint * 0.42));
        }
        ctx.fill();

        // Crisp bevel facet edge
        ctx.strokeStyle = glint > 0.4 ? rgba(PALETTE.whiteRgb, a * 0.96) : rgba(p.rgb, a * 0.88);
        ctx.lineWidth = glint > 0.45 ? 1.35 : 0.95;
        ctx.stroke();

        // Inner refraction facet highlight
        ctx.beginPath();
        for (let k = 0; k < shape.bevelPts.length; k++) {
          const px = shape.bevelPts[k][0] * sz;
          const py = shape.bevelPts[k][1] * sz;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = rgba(PALETTE.whiteRgb, a * (0.14 + glint * 0.35));
        ctx.fill();
        ctx.restore();
        continue;
      }

      if (p.kind === 'SPARK') {
        const a = p.alpha * (1 - t);
        const speed = Math.hypot(p.vx, p.vy);
        const len = clamp(speed * 0.042, 4, 22);
        const ang = Math.atan2(p.vy, p.vx);
        ctx.strokeStyle = rgba(p.rgb, a);
        ctx.lineWidth = lerp(p.size, p.sizeEnd, t);
        ctx.beginPath();
        ctx.moveTo(p.x - Math.cos(ang) * len, p.y - Math.sin(ang) * len);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        continue;
      }

      if (p.kind === 'PACKET') {
        const env = Math.sin(t * Math.PI);
        const a = p.alpha * clamp(env * 1.45, 0, 1);
        const tail = 14 + p.size * 3.2;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);

        // Glowing plasma tail streak
        const g = ctx.createLinearGradient(-tail, 0, p.size * 1.8, 0);
        g.addColorStop(0, rgba(p.rgb, 0));
        g.addColorStop(0.65, rgba(p.rgb, a * 0.82));
        g.addColorStop(1, rgba(PALETTE.whiteRgb, a));
        ctx.strokeStyle = g;
        ctx.lineWidth = p.size * 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-tail, 0);
        ctx.lineTo(p.size * 0.8, 0);
        ctx.stroke();

        // Crisp diamond plasma head
        ctx.fillStyle = rgba(PALETTE.whiteRgb, a);
        ctx.beginPath();
        ctx.moveTo(p.size * 2.1, 0);
        ctx.lineTo(0, -p.size * 0.72);
        ctx.lineTo(-p.size * 1.4, 0);
        ctx.lineTo(0, p.size * 0.72);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        continue;
      }

      if (p.kind === 'RING') {
        const easeOut = 1 - Math.pow(1 - t, 3);
        const r = lerp(p.size, p.sizeEnd, easeOut);
        const a = p.alpha * Math.pow(1 - t, 1.7);
        ctx.strokeStyle = rgba(p.rgb, a);
        ctx.lineWidth = lerp(2.2, 0.5, easeOut);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      if (p.kind === 'ASH') {
        const fade = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
        const flicker = 0.65 + 0.35 * Math.sin(p.age * 9 + p.glintPhase);
        const a = p.alpha * fade * flicker;
        const sz = lerp(p.size, p.sizeEnd, t * 0.75);
        const shape = SHARD_SHAPES[p.shapeIdx];

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.beginPath();
        for (let k = 0; k < shape.pts.length; k++) {
          const px = shape.pts[k][0] * sz;
          const py = shape.pts[k][1] * sz;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        // Dark charred polygon with glowing crimson/ember rim
        ctx.fillStyle = `rgba(18, 8, 16, ${(a * 0.85).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = rgba(p.rgb, a * 0.95);
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (p.kind === 'MOTE') {
        const env = Math.sin(t * Math.PI);
        const a = p.alpha * env;
        const r = lerp(p.size, p.sizeEnd, t);
        ctx.fillStyle = rgba(p.rgb, a);
        ctx.fillRect(p.x - r * 0.5, p.y - r * 0.5, r, r);
      }
    }
  }

  /** Renders floating telemetry callouts (`+12.4 αUSDC`, `LIQ FLOOR PUSHED ↓`, `LVR SAVED`). */
  public renderCallouts(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    if (this.callouts.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      const t = clamp(c.age / c.life, 0, 1);
      const popIn = t < 0.12 ? smoothstep(0, 0.12, t) : 1;
      const fadeOut = t > 0.68 ? 1 - smoothstep(0.68, 1, t) : 1;
      const alpha = popIn * fadeOut;
      const scale = c.scale * (0.86 + 0.14 * popIn);

      ctx.font = `600 11px ${FONTS.mono}`;
      const mainW = ctx.measureText(c.text).width;
      const subW = c.subtext ? ctx.measureText(c.subtext).width * 0.86 : 0;
      const pillW = Math.max(mainW, subW) + 18;
      const pillH = c.subtext ? 32 : 21;

      const cx = clamp(c.x, pillW * 0.5 + 14, width - pillW * 0.5 - 14);
      const cy = clamp(c.y, 82, height - 92);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);

      traceChamferRect(ctx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, 4);
      ctx.fillStyle = 'rgba(5, 7, 11, 0.90)';
      ctx.fill();
      ctx.strokeStyle = rgba(c.rgb, 0.72);
      ctx.lineWidth = 1;
      ctx.stroke();

      // Subtle top catch-light
      ctx.fillStyle = rgba(c.rgb, 0.25);
      ctx.fillRect(-pillW * 0.5 + 5, -pillH * 0.5, pillW - 10, 1);

      ctx.font = `700 11px ${FONTS.mono}`;
      ctx.fillStyle = PALETTE.inkPrimary;
      ctx.fillText(c.text, 0, c.subtext ? -5 : 0.5);

      if (c.subtext) {
        ctx.font = `500 9.5px ${FONTS.mono}`;
        ctx.fillStyle = rgba(c.rgb, 0.95);
        ctx.fillText(c.subtext, 0, 8);
      }

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Renders the iconic architectural User Liquidation Stamp inside the breached universe pane.
   * Explains conditional split-reality perps in 2 seconds:
   *   LIQUIDATED IN OMEGA
   *   $0 REAL LOSS   (or SURVIVES IF ALPHA WINS)
   * Holds boldly centered for 2.6s, then smoothly retracts into a clean permanent corner badge.
   */
  public renderLiquidationStamps(
    ctx: CanvasRenderingContext2D,
    xRift: number,
    width: number,
    height: number
  ): void {
    for (const world of ['ALPHA', 'OMEGA'] as const) {
      const s = this.stamps[world];
      if (!s.active) continue;

      const paneX0 = world === 'ALPHA' ? 0 : xRift;
      const paneW = world === 'ALPHA' ? xRift : width - xRift;
      if (paneW < 120) continue; // Collapsed away

      const theme = worldTheme(world);
      const otherWorld: WorldId = world === 'ALPHA' ? 'OMEGA' : 'ALPHA';
      const isZeroLoss = s.otherWorldProb >= 0.48;

      const enterT = smoothstep(0, 0.16, s.age);
      const dockT = smoothstep(s.holdSec, s.holdSec + s.dockSec, s.age);

      // Hero centered geometry (strictly clamped to pane & viewport width)
      const heroW = clamp(paneW - 24, 196, Math.min(312, width - 24));
      const heroH = 104;
      const heroCx = paneX0 + paneW * 0.5;
      const heroCy = clamp(height * 0.47, 155, height - 155);

      // Compact docked corner badge geometry (clears top plates AND right-edge ρ/FEED pill at y=108..136)
      const dockW = clamp(paneW - 24, 168, Math.min(214, width - 24));
      const dockH = 42;
      const dockCx =
        world === 'ALPHA'
          ? paneX0 + 14 + dockW * 0.5
          : paneX0 + paneW - 14 - dockW * 0.5;
      const dockCy = 164;

      const boxW = lerp(heroW, dockW, dockT);
      const boxH = lerp(heroH, dockH, dockT);
      const rawCx = lerp(heroCx, dockCx, dockT);
      const halfBox = boxW * 0.5;

      // Clamp strictly inside viewport [halfBox+10, width-halfBox-10] AND own pane when roomy
      const viewportMinX = halfBox + 10;
      const viewportMaxX = Math.max(viewportMinX, width - halfBox - 10);
      const paneMinX = paneW >= boxW + 16 ? paneX0 + halfBox + 8 : viewportMinX;
      const paneMaxX = paneW >= boxW + 16 ? paneX0 + paneW - halfBox - 8 : viewportMaxX;
      const cx = clamp(rawCx, Math.max(viewportMinX, paneMinX), Math.min(viewportMaxX, paneMaxX));
      const cy = lerp(heroCy, dockCy, dockT);
      const entryScale = lerp(1.12, 1.0, enterT);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(entryScale, entryScale);
      ctx.globalAlpha = clamp(enterT * 1.15, 0, 1);

      // Dark smoked obsidian bevel plate
      traceChamferRect(ctx, -boxW * 0.5, -boxH * 0.5, boxW, boxH, lerp(10, 5, dockT));
      ctx.fillStyle = 'rgba(5, 7, 11, 0.93)';
      ctx.fill();

      // Subtle interior world tint wash
      const wash = ctx.createLinearGradient(0, -boxH * 0.5, 0, boxH * 0.5);
      wash.addColorStop(0, rgba(theme.rgb, lerp(0.18, 0.12, dockT)));
      wash.addColorStop(0.55, 'rgba(5, 7, 11, 0)');
      wash.addColorStop(1, rgba(isZeroLoss ? PALETTE.mintRgb : PALETTE.goldRgb, lerp(0.16, 0.08, dockT)));
      ctx.fillStyle = wash;
      ctx.fill();

      // Razor double outer border
      ctx.strokeStyle = rgba(theme.rgb, lerp(0.92, 0.65, dockT));
      ctx.lineWidth = lerp(1.5, 1, dockT);
      ctx.stroke();

      // Corner precision registration ticks (hero state)
      if (dockT < 0.65) {
        const tickA = (1 - dockT / 0.65) * 0.9;
        const hw = boxW * 0.5 + 5;
        const hh = boxH * 0.5 + 5;
        const tl = 9;
        ctx.strokeStyle = rgba(PALETTE.whiteRgb, tickA * 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        // TL
        ctx.moveTo(-hw, -hh + tl);
        ctx.lineTo(-hw, -hh);
        ctx.lineTo(-hw + tl, -hh);
        // TR
        ctx.moveTo(hw - tl, -hh);
        ctx.lineTo(hw, -hh);
        ctx.lineTo(hw, -hh + tl);
        // BL
        ctx.moveTo(-hw, hh - tl);
        ctx.lineTo(-hw, hh);
        ctx.lineTo(-hw + tl, hh);
        // BR
        ctx.moveTo(hw - tl, hh);
        ctx.lineTo(hw, hh);
        ctx.lineTo(hw, hh - tl);
        ctx.stroke();

        // Precision diagonal hazard hatch ticks on top strip
        ctx.save();
        ctx.beginPath();
        ctx.rect(-boxW * 0.5 + 12, -boxH * 0.5 + 1, boxW - 24, 5);
        ctx.clip();
        ctx.strokeStyle = rgba(theme.rgb, tickA * 0.65);
        ctx.lineWidth = 1.2;
        for (let hx = -boxW * 0.5; hx < boxW * 0.5 + 12; hx += 10) {
          ctx.beginPath();
          ctx.moveTo(hx, -boxH * 0.5 + 7);
          ctx.lineTo(hx + 6, -boxH * 0.5);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (dockT < 0.55) {
        // HERO PRESENTATION
        const textA = 1 - smoothstep(0.28, 0.55, dockT);
        ctx.globalAlpha *= textA;

        ctx.font = `600 9px ${FONTS.mono}`;
        ctx.fillStyle = rgba(theme.rgb, 0.92);
        ctx.fillText(`ISOLATED TIMELINE BREACH · ${s.leverageLabel}`, 0, -29);

        const titleSize = boxW < 224 ? 14 : boxW < 260 ? 16 : 19;
        ctx.font = `700 ${titleSize}px ${FONTS.display}`;
        ctx.fillStyle = PALETTE.inkPrimary;
        ctx.fillText(`LIQUIDATED IN ${world}`, 0, -8);

        // High-contrast "$0 REAL LOSS" pill plate
        const badgeText = isZeroLoss
          ? '$0 REAL LOSS'
          : `SURVIVES IF ${otherWorld} WINS`;
        const accentRgb = isZeroLoss ? PALETTE.mintRgb : PALETTE.goldRgb;
        const accentHex = isZeroLoss ? PALETTE.mint : PALETTE.gold;

        ctx.font = `700 ${isZeroLoss ? 12 : 10.5}px ${FONTS.mono}`;
        const bw = Math.min(boxW - 28, ctx.measureText(badgeText).width + 26);
        const bh = 23;
        traceChamferRect(ctx, -bw * 0.5, 10, bw, bh, 4);
        ctx.fillStyle = rgba(accentRgb, 0.16);
        ctx.fill();
        ctx.strokeStyle = rgba(accentRgb, 0.85);
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = accentHex;
        ctx.fillText(badgeText, 0, 22);

        ctx.font = `500 9px ${FONTS.mono}`;
        ctx.fillStyle = PALETTE.inkSecondary;
        ctx.fillText(`${otherWorld} POSITION 100% INTACT`, 0, 42);
      } else {
        // COMPACT DOCKED CORNER BADGE
        const textA = smoothstep(0.55, 0.82, dockT);
        ctx.globalAlpha *= textA;

        const accentHex = isZeroLoss ? PALETTE.mint : PALETTE.gold;
        ctx.font = `700 10px ${FONTS.display}`;
        ctx.fillStyle = PALETTE.inkPrimary;
        ctx.fillText(`LIQUIDATED IN ${world}`, 0, -7);

        ctx.font = `700 10px ${FONTS.mono}`;
        ctx.fillStyle = accentHex;
        ctx.fillText(
          isZeroLoss ? '$0 REAL LOSS · ISOLATED' : `SAFE IF ${otherWorld} WINS`,
          0,
          9
        );
      }

      ctx.restore();
    }
  }
}
