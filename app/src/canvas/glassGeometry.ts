/**
 * SCHISM: RIFT — Procedural Glass Geometry, Deterministic Fracture Trees & Cached Blueprint Grid
 * Zero flickering: every crack tree is deterministically seeded from floor identity.
 */

import { PALETTE, clamp } from './palette';

/** Deterministic Mulberry32 PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fast deterministic string hash to 32-bit unsigned int. */
export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface CrackSegment {
  /** Normalized x in [0, 1] along glass slab width */
  x0: number;
  /** Normalized y in [-1, 1] relative to slab center height */
  y0: number;
  x1: number;
  y1: number;
  /** Crack growth threshold in [0, 1] at which this branch starts appearing */
  threshold: number;
  /** Stroke thickness multiplier */
  weight: number;
  /** True for bright main vein, false for micro-hairline splinter */
  primary: boolean;
}

const crackCache = new Map<string, CrackSegment[]>();

/**
 * Generates (and memoizes) a branching hairline fracture network across a glass floor plate.
 * Cracks radiate outward from 3-4 impact stress nodes along the slab so proximity pressure feels organic.
 */
export function getFloorCrackTree(floorKey: string): CrackSegment[] {
  const cached = crackCache.get(floorKey);
  if (cached) return cached;

  const rng = mulberry32(hashString(floorKey));
  const segments: CrackSegment[] = [];
  const originCount = 4;

  for (let o = 0; o < originCount; o++) {
    const baseT = o * 0.16;
    const ox = 0.12 + (o / (originCount - 1)) * 0.76 + (rng() - 0.5) * 0.1;
    const oy = rng() > 0.5 ? -0.95 : 0.95; // stress starts on glass edge

    const mainBranches = 2 + Math.floor(rng() * 2);
    for (let b = 0; b < mainBranches; b++) {
      let cx = clamp(ox, 0.04, 0.96);
      let cy = oy;
      let dirX = (b % 2 === 0 ? -1 : 1) * (0.045 + rng() * 0.065);
      let dirY = -oy * (0.35 + rng() * 0.45);
      const steps = 3 + Math.floor(rng() * 3);

      for (let s = 0; s < steps; s++) {
        const nx = clamp(cx + dirX * (0.7 + rng() * 0.65), 0.02, 0.98);
        const ny = clamp(cy + dirY * (0.45 + rng() * 0.55), -1.0, 1.0);
        const threshold = clamp(baseT + s * 0.14 + rng() * 0.06, 0.02, 0.94);

        segments.push({
          x0: cx,
          y0: cy,
          x1: nx,
          y1: ny,
          threshold,
          weight: s === 0 ? 1.15 : 0.85,
          primary: true,
        });

        // Micro-splinter fork
        if (rng() > 0.32) {
          const forkX = clamp(nx + (rng() - 0.5) * 0.09, 0.02, 0.98);
          const forkY = clamp(ny + (rng() > 0.5 ? 1 : -1) * (0.35 + rng() * 0.6), -1.05, 1.05);
          segments.push({
            x0: nx,
            y0: ny,
            x1: forkX,
            y1: forkY,
            threshold: clamp(threshold + 0.09, 0.05, 0.98),
            weight: 0.55,
            primary: false,
          });
        }

        cx = nx;
        cy = ny;
        dirX += (rng() - 0.5) * 0.035;
        dirY = (rng() - 0.5) * 0.85;
      }
    }
  }

  // Bound cache size cleanly across long multi-epoch sessions
  if (crackCache.size > 96) {
    crackCache.clear();
  }
  crackCache.set(floorKey, segments);
  return segments;
}

/**
 * Generates jagged perimeter glass stub offsets for already-shattered floors.
 */
export function getShatteredStubProfile(floorKey: string): {
  leftTeeth: number[];
  rightTeeth: number[];
} {
  const rng = mulberry32(hashString(`stub:${floorKey}`));
  const leftTeeth = [
    18 + rng() * 14,
    9 + rng() * 10,
    24 + rng() * 16,
    12 + rng() * 10,
  ];
  const rightTeeth = [
    16 + rng() * 14,
    26 + rng() * 15,
    10 + rng() * 9,
    20 + rng() * 14,
  ];
  return { leftTeeth, rightTeeth };
}

/** Pre-computed unit polygon shapes for beveled Voronoi/triangle glass shards. */
export interface ShardShape {
  pts: ReadonlyArray<readonly [number, number]>;
  bevelPts: ReadonlyArray<readonly [number, number]>;
}

export const SHARD_SHAPES: readonly ShardShape[] = [
  // Acute dagger triangle
  {
    pts: [
      [-1.0, -0.35],
      [1.15, 0.08],
      [-0.38, 0.72],
    ],
    bevelPts: [
      [-0.65, -0.2],
      [0.72, 0.05],
      [-0.22, 0.42],
    ],
  },
  // Chiseled Voronoi quad
  {
    pts: [
      [-0.85, -0.48],
      [0.52, -0.62],
      [0.95, 0.34],
      [-0.42, 0.68],
    ],
    bevelPts: [
      [-0.5, -0.26],
      [0.32, -0.34],
      [0.55, 0.2],
      [-0.24, 0.38],
    ],
  },
  // Sliver needle shard
  {
    pts: [
      [-1.25, -0.18],
      [1.22, 0.0],
      [0.2, 0.42],
      [-0.85, 0.3],
    ],
    bevelPts: [
      [-0.8, -0.09],
      [0.82, 0.0],
      [-0.45, 0.16],
    ],
  },
  // Skewed prism triangle
  {
    pts: [
      [-0.62, -0.82],
      [0.88, -0.18],
      [-0.18, 0.85],
    ],
    bevelPts: [
      [-0.35, -0.45],
      [0.52, -0.08],
      [-0.08, 0.48],
    ],
  },
  // Pentagonal fracture flake
  {
    pts: [
      [-0.78, -0.32],
      [-0.08, -0.78],
      [0.82, -0.25],
      [0.56, 0.62],
      [-0.52, 0.56],
    ],
    bevelPts: [
      [-0.45, -0.18],
      [-0.04, -0.45],
      [0.48, -0.14],
      [0.3, 0.34],
      [-0.28, 0.31],
    ],
  },
];

/**
 * Builds an offscreen cached architectural micro-dot blueprint grid.
 * Rendered ONCE on canvas resize for zero per-frame grid loop cost.
 */
export function buildBlueprintGridCanvas(
  width: number,
  height: number,
  dpr: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width * dpr));
  canvas.height = Math.max(1, Math.floor(height * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Obsidian base fill
  ctx.fillStyle = PALETTE.void;
  ctx.fillRect(0, 0, width, height);

  const minorStep = 28;
  const majorStep = minorStep * 4;

  // Ultra-faint major hairline lattice
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.022)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = majorStep * 0.5; x < width; x += majorStep) {
    const px = Math.round(x) + 0.5;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
  }
  for (let y = majorStep * 0.5; y < height; y += majorStep) {
    const py = Math.round(y) + 0.5;
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
  }
  ctx.stroke();

  // Architectural micro-dot matrix
  ctx.fillStyle = 'rgba(195, 215, 240, 0.075)';
  for (let y = minorStep * 0.5; y < height; y += minorStep) {
    for (let x = minorStep * 0.5; x < width; x += minorStep) {
      ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
  }

  // Tiny surgical registration crosses at major intersections
  ctx.strokeStyle = 'rgba(220, 236, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = majorStep * 0.5; y < height; y += majorStep) {
    const py = Math.round(y) + 0.5;
    for (let x = majorStep * 0.5; x < width; x += majorStep) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px - 3, py);
      ctx.lineTo(px + 3, py);
      ctx.moveTo(px, py - 3);
      ctx.lineTo(px, py + 3);
    }
  }
  ctx.stroke();

  return canvas;
}

/** Draws a chamfered aerospace corner-cut rectangle path (sharp octagonal tech silhouette). */
export function traceChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number
): void {
  const c = Math.min(cut, w * 0.45, h * 0.45);
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

/** Traces a smooth Catmull-Rom spline through ordered screen points without overshoot bloat. */
export function traceSmoothSpline(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<{ x: number; y: number }>,
  tension = 0.25
): void {
  const n = points.length;
  if (n === 0) return;
  ctx.moveTo(points[0].x, points[0].y);
  if (n === 1) return;
  if (n === 2) {
    ctx.lineTo(points[1].x, points[1].y);
    return;
  }

  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i === 0 ? 0 : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < n ? i + 2 : n - 1];

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;

    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

/** Evaluates a point & tangent on a cubic Bezier curve for t in [0, 1]. */
export function evalCubicBezier(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number; tx: number; ty: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;

  const x = mt2 * mt * x0 + 3 * mt2 * t * cx1 + 3 * mt * t2 * cx2 + t2 * t * x1;
  const y = mt2 * mt * y0 + 3 * mt2 * t * cy1 + 3 * mt * t2 * cy2 + t2 * t * y1;

  const tx = 3 * mt2 * (cx1 - x0) + 6 * mt * t * (cx2 - cx1) + 3 * t2 * (x1 - cx2);
  const ty = 3 * mt2 * (cy1 - y0) + 6 * mt * t * (cy2 - cy1) + 3 * t2 * (y1 - cy2);

  return { x, y, tx, ty };
}
