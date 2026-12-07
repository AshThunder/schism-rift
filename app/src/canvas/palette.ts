/**
 * SCHISM: RIFT — Precision Quantum Observatory Palette & Safe Zones
 * Disciplined, high-contrast OLED semantics. Zero generic purple/pastel slop.
 */

export const PALETTE = {
  // Void backdrop
  void: '#05070B',
  voidDeep: '#020408',
  panelGlass: 'rgba(9, 13, 21, 0.88)',
  panelGlassLight: 'rgba(13, 19, 30, 0.72)',

  // Neutral structural ink
  inkPrimary: '#F1F5F9',
  inkSecondary: '#B6C4D8',
  inkMuted: '#7D8DA6',
  inkDim: '#475569',
  hairline: 'rgba(255, 255, 255, 0.08)',
  hairlineStrong: 'rgba(255, 255, 255, 0.18)',
  hairlineFaint: 'rgba(255, 255, 255, 0.035)',

  // ALPHA (BTC > K) — Crisp Ice-Cyan
  alpha: '#00E5FF',
  alphaRgb: '0, 229, 255',
  alphaSpec: '#C7FAFF',
  alphaDeep: '#005A70',
  alphaGrid: 'rgba(0, 229, 255, 0.06)',
  alphaWash: 'rgba(0, 229, 255, 0.11)',

  // OMEGA (BTC <= K) — Crisp Crimson-Magenta
  omega: '#FF2E7E',
  omegaRgb: '255, 46, 126',
  omegaSpec: '#FFC4DB',
  omegaDeep: '#6E0C34',
  omegaGrid: 'rgba(255, 46, 126, 0.06)',
  omegaWash: 'rgba(255, 46, 126, 0.11)',

  // Semantic accents
  mint: '#3DF5B8',
  mintRgb: '61, 245, 184',
  gold: '#F7D16C',
  goldRgb: '247, 209, 108',
  ember: '#FF7A45',
  emberRgb: '255, 122, 69',
  amber: '#FF9B42',
  amberRgb: '255, 155, 66',
  whiteRgb: '255, 255, 255',
} as const;

export const FONTS = {
  display: '"Space Grotesk", system-ui, -apple-system, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;

/**
 * Clean safe-zone margins coordinated with ArenaOverlayHud.
 * Keeps canvas labels out of top telemetry plates, side edges, and bottom Siphon Bridge.
 */
export const SAFE_ZONES = {
  top: 72,                  // Below top-left ALPHA / top-right OMEGA plates + slim quick-start pill
  bottom: 84,               // Above center-bottom Siphon Bridge (78px + 6px breathing gap)
  bottomOuter: 28,          // Outer edges clear of center Siphon Bridge
  side: 18,                 // Outer viewport margin (matches ArenaOverlayHud)
  axisWidth: 66,            // Price ruler space along outer left / outer right
  siphonBridgeHalf: 196,    // ±196px around viewport center x=50% reserved for Siphon Bridge
  riftHalfClear: 76,        // ±76px visual breathing cue around Rift centerline
  riftWallPad: 22,          // Minimum pad between tower glass slab inner edge and Rift membrane
} as const;

export function rgba(rgb: string, alpha: number): string {
  const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  return `rgba(${rgb}, ${a.toFixed(4)})`;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Frame-rate independent critically damped spring step. */
export function stepSpring(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const force = (target - value) * stiffness;
  const acc = force - velocity * damping;
  const nextVel = velocity + acc * dt;
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

export function worldTheme(world: 'ALPHA' | 'OMEGA') {
  if (world === 'ALPHA') {
    return {
      hex: PALETTE.alpha,
      rgb: PALETTE.alphaRgb,
      spec: PALETTE.alphaSpec,
      deep: PALETTE.alphaDeep,
      grid: PALETTE.alphaGrid,
      wash: PALETTE.alphaWash,
      symbol: 'α',
    };
  }
  return {
    hex: PALETTE.omega,
    rgb: PALETTE.omegaRgb,
    spec: PALETTE.omegaSpec,
    deep: PALETTE.omegaDeep,
    grid: PALETTE.omegaGrid,
    wash: PALETTE.omegaWash,
    symbol: 'ω',
  };
}
