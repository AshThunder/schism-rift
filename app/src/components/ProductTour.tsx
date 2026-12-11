import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { ArrowRight, ChevronLeft, Compass, Play, X } from 'lucide-react';

export interface ProductTourProps {
  open: boolean;
  onClose: () => void;
  onStartDemo: () => void;
  onSoundClick?: () => void;
}

type PreferredSide = 'top' | 'bottom' | 'left' | 'right';
type AccentKind = 'cyan' | 'gold' | 'dual';

interface TourStep {
  id: string;
  selector: string;
  title: string;
  body: string;
  preferredSide: PreferredSide;
  accent: AccentKind;
}

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CardPlacement {
  left: number;
  top: number;
  side: PreferredSide | 'center';
  arrowOffset: number | null;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'split-collateral',
    selector: '[data-tour="split-collateral"]',
    title: 'Split Any USDC Into Two Realities',
    body: 'Deposit any amount of USDC 1:1 into αUSDC (ALPHA: BTC > K) and ωUSDC (OMEGA: BTC ≤ K). Your collateral works simultaneously in both mutually exclusive worlds.',
    preferredSide: 'top',
    accent: 'cyan',
  },
  {
    id: 'presets',
    selector: '[data-tour="presets"]',
    title: 'Launch Dual 1-50× Conditional Perps',
    body: 'Pick BETA RIDER, DECOUPLE, CHAOS LONG, or CUSTOM to trade opposing leveraged SOL/USD perps in both worlds at once. Getting liquidated in the dead timeline costs $0 real USDC.',
    preferredSide: 'top',
    accent: 'cyan',
  },
  {
    id: 'arena-towers',
    selector: '[data-tour="arena-towers"]',
    title: 'Destructible Glass Liquidation Towers',
    body: 'ALPHA (cyan) and OMEGA (magenta) physically morph with live pm-AMM probabilities. Watch leveraged pods ride live SOL/USD price waves across destructible glass liquidation floors.',
    preferredSide: 'bottom',
    accent: 'dual',
  },
  {
    id: 'siphon-bridge',
    selector: '[data-tour="siphon-bridge"]',
    title: 'Hold SIPHON to Rescue Across the Rift',
    body: "Hold ← SIPHON TO α (Q) or SIPHON TO ω → (E) to teleport free margin across Paradigm's dynamically shrinking Gaussian pm-AMM Rift (0% base fee) and push your liquidation floor safer.",
    preferredSide: 'top',
    accent: 'gold',
  },
  {
    id: 'wallet-proofs',
    selector: '[data-tour="wallet-proofs"]',
    title: 'Live Solana Devnet Execution & Proofs',
    body: 'Play instantly with your auto-funded Devnet burner (or connect Phantom/Solflare). Every round settles on-chain via init_epoch → claim_payout. Open pm-AMM anytime for the live Gaussian curve & Solscan hashes.',
    preferredSide: 'bottom',
    accent: 'cyan',
  },
  {
    id: 'demo-mode',
    selector: '[data-tour="demo-mode"]',
    title: 'Trade Live Pyth or Run the 45s Climax',
    body: 'Stay on LIVE ORACLE for real 5-minute Pyth rounds, or launch the 45-second Demo Climax right now to experience an OMEGA glass shatter ($0 loss), plasma siphon rescue, and wavefunction collapse.',
    preferredSide: 'bottom',
    accent: 'gold',
  },
];

const SPOTLIGHT_PAD = 8;
const SPOTLIGHT_RX = 10;
const VIEWPORT_MARGIN = 12;
const CARD_GAP = 16;
const CARD_MAX_WIDTH = 360;

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function rectsOverlap(a: BoxRect, b: BoxRect): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function measureTarget(selector: string, vw: number, vh: number): BoxRect | null {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;

  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return null;
  }

  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;

  // Reject completely off-viewport elements after clamping
  if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) {
    return null;
  }

  const x = Math.max(4, rect.left - SPOTLIGHT_PAD);
  const y = Math.max(4, rect.top - SPOTLIGHT_PAD);
  const right = Math.min(vw - 4, rect.right + SPOTLIGHT_PAD);
  const bottom = Math.min(vh - 4, rect.bottom + SPOTLIGHT_PAD);
  const w = right - x;
  const h = bottom - y;

  if (w < 8 || h < 8) return null;
  return { x, y, w, h };
}

function computePlacement(
  cutout: BoxRect | null,
  cardW: number,
  cardH: number,
  vw: number,
  vh: number,
  preferredSide: PreferredSide
): CardPlacement {
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN);

  if (!cutout) {
    return {
      left: clamp(Math.round((vw - cardW) / 2), VIEWPORT_MARGIN, maxLeft),
      top: clamp(Math.round((vh - cardH) / 2), VIEWPORT_MARGIN, maxTop),
      side: 'center',
      arrowOffset: null,
    };
  }

  const cx = cutout.x + cutout.w / 2;
  const cy = cutout.y + cutout.h / 2;
  const cutoutRight = cutout.x + cutout.w;
  const cutoutBottom = cutout.y + cutout.h;

  const orderMap: Record<PreferredSide, PreferredSide[]> = {
    top: ['top', 'bottom', 'right', 'left'],
    bottom: ['bottom', 'top', 'left', 'right'],
    left: ['left', 'right', 'top', 'bottom'],
    right: ['right', 'left', 'top', 'bottom'],
  };

  const candidates = orderMap[preferredSide];

  for (const side of candidates) {
    let left = 0;
    let top = 0;
    let fits = false;

    if (side === 'top') {
      top = cutout.y - CARD_GAP - cardH;
      left = clamp(cx - cardW / 2, VIEWPORT_MARGIN, maxLeft);
      fits = top >= VIEWPORT_MARGIN;
    } else if (side === 'bottom') {
      top = cutoutBottom + CARD_GAP;
      left = clamp(cx - cardW / 2, VIEWPORT_MARGIN, maxLeft);
      fits = top + cardH <= vh - VIEWPORT_MARGIN;
    } else if (side === 'right') {
      left = cutoutRight + CARD_GAP;
      top = clamp(cy - cardH / 2, VIEWPORT_MARGIN, maxTop);
      fits = left + cardW <= vw - VIEWPORT_MARGIN;
    } else {
      left = cutout.x - CARD_GAP - cardW;
      top = clamp(cy - cardH / 2, VIEWPORT_MARGIN, maxTop);
      fits = left >= VIEWPORT_MARGIN;
    }

    const cardBox: BoxRect = { x: left, y: top, w: cardW, h: cardH };
    if (fits && !rectsOverlap(cardBox, cutout)) {
      const arrowOffset =
        side === 'top' || side === 'bottom'
          ? clamp(cx - left, 28, cardW - 28)
          : clamp(cy - top, 28, cardH - 28);
      return {
        left: Math.round(left),
        top: Math.round(top),
        side,
        arrowOffset: Math.round(arrowOffset),
      };
    }
  }

  // Fallback on very tight viewports: pick side with most free space and strictly clamp inside viewport
  const spaceTop = cutout.y - VIEWPORT_MARGIN;
  const spaceBottom = vh - VIEWPORT_MARGIN - cutoutBottom;
  const side: PreferredSide = spaceTop >= spaceBottom ? 'top' : 'bottom';
  const rawTop =
    side === 'top' ? cutout.y - CARD_GAP - cardH : cutoutBottom + CARD_GAP;
  const left = clamp(cx - cardW / 2, VIEWPORT_MARGIN, maxLeft);
  const top = clamp(rawTop, VIEWPORT_MARGIN, maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    side,
    arrowOffset: null,
  };
}

export function ProductTour({
  open,
  onClose,
  onStartDemo,
  onSoundClick,
}: ProductTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1440,
    h: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const [cutout, setCutout] = useState<BoxRect | null>(null);
  const [cardSize, setCardSize] = useState({ w: CARD_MAX_WIDTH, h: 248 });
  const cardRef = useRef<HTMLDivElement>(null);

  const totalSteps = TOUR_STEPS.length;
  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === totalSteps - 1;

  // Reset to step 0 whenever reopened
  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  const recalcSpotlight = useCallback(
    (allowScrollIntoView = false) => {
      if (!open) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport((prev) => (prev.w === vw && prev.h === vh ? prev : { w: vw, h: vh }));

      const el = document.querySelector<HTMLElement>(step.selector);
      if (allowScrollIntoView && el) {
        const style = window.getComputedStyle(el);
        const raw = el.getBoundingClientRect();
        const isScrollablePage =
          document.documentElement.scrollHeight > vh + 8;
        if (
          isScrollablePage &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          raw.width >= 4 &&
          raw.height >= 4 &&
          (raw.top < 12 || raw.bottom > vh - 12)
        ) {
          el.scrollIntoView({ behavior: 'auto', block: 'center' });
        }
      }

      const nextCutout = measureTarget(step.selector, vw, vh);
      setCutout((prev) => {
        if (!prev && !nextCutout) return prev;
        if (
          prev &&
          nextCutout &&
          Math.abs(prev.x - nextCutout.x) < 0.5 &&
          Math.abs(prev.y - nextCutout.y) < 0.5 &&
          Math.abs(prev.w - nextCutout.w) < 0.5 &&
          Math.abs(prev.h - nextCutout.h) < 0.5
        ) {
          return prev;
        }
        return nextCutout;
      });
    },
    [open, step.selector]
  );

  // Measure target on open, step change, resize, scroll, and target layout changes
  useLayoutEffect(() => {
    if (!open) return;

    recalcSpotlight(true);
    const rafId = window.requestAnimationFrame(() => recalcSpotlight(false));

    const handleViewportChange = () => recalcSpotlight(false);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, {
      capture: true,
      passive: true,
    });

    let targetObserver: ResizeObserver | null = null;
    const targetEl = document.querySelector<HTMLElement>(step.selector);
    if (targetEl && typeof ResizeObserver !== 'undefined') {
      targetObserver = new ResizeObserver(() => recalcSpotlight(false));
      targetObserver.observe(targetEl);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      targetObserver?.disconnect();
    };
  }, [open, step.selector, recalcSpotlight]);

  // Measure rendered card size for exact zero-overlap positioning
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const node = cardRef.current;

    const updateCardSize = () => {
      const w = node.offsetWidth;
      const h = node.offsetHeight;
      if (w > 0 && h > 0) {
        setCardSize((prev) =>
          Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5
            ? prev
            : { w, h }
        );
      }
    };

    updateCardSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateCardSize);
    ro.observe(node);
    return () => ro.disconnect();
  }, [open, stepIndex, viewport.w]);

  const handleCancel = useCallback(() => {
    onSoundClick?.();
    onClose();
  }, [onClose, onSoundClick]);

  const handleNext = useCallback(() => {
    onSoundClick?.();
    if (stepIndex < totalSteps - 1) {
      setStepIndex((i) => Math.min(totalSteps - 1, i + 1));
    } else {
      onClose();
    }
  }, [onClose, onSoundClick, stepIndex, totalSteps]);

  const handleBack = useCallback(() => {
    onSoundClick?.();
    setStepIndex((i) => Math.max(0, i - 1));
  }, [onSoundClick]);

  const handlePlayDemo = useCallback(() => {
    onSoundClick?.();
    onClose();
    onStartDemo();
  }, [onClose, onSoundClick, onStartDemo]);

  // Keyboard navigation while tour is open: ArrowRight/Enter = Next, ArrowLeft = Back, Escape = Cancel
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (stepIndex < totalSteps - 1) {
          handleNext();
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        if (stepIndex > 0) {
          handleBack();
        }
        return;
      }

      if (e.key === 'Enter') {
        if (e.target instanceof HTMLButtonElement) {
          // Let focused button activate natively without double-firing
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, stepIndex, totalSteps, handleCancel, handleNext, handleBack]);

  if (!open) return null;

  const effectiveCardW = Math.min(CARD_MAX_WIDTH, viewport.w - VIEWPORT_MARGIN * 2);
  const placement = computePlacement(
    cutout,
    effectiveCardW,
    cardSize.h || 248,
    viewport.w,
    viewport.h,
    step.preferredSide
  );

  const stepNum = String(stepIndex + 1).padStart(2, '0');
  const totalNum = String(totalSteps).padStart(2, '0');

  const framePrimary =
    step.accent === 'gold'
      ? '#F7D16C'
      : step.accent === 'dual'
        ? '#00E5FF'
        : '#00E5FF';
  const frameSecondary =
    step.accent === 'gold'
      ? '#00E5FF'
      : step.accent === 'dual'
        ? '#FF2E7E'
        : '#F7D16C';

  // Reticle bracket arm length scaled safely for narrow cutouts
  const arm = cutout ? Math.min(14, Math.floor(Math.min(cutout.w, cutout.h) / 4)) : 12;

  return (
    <div
      data-testid="product-tour-overlay"
      className="fixed inset-0 z-[60]"
    >
      {/* Full-Viewport SVG Spotlight Scrim + Architectural Highlight Frame */}
      <svg
        aria-hidden="true"
        width={viewport.w}
        height={viewport.h}
        viewBox={`0 0 ${viewport.w} ${viewport.h}`}
        onClick={handleCancel}
        data-testid="product-tour-backdrop"
        className="fixed inset-0 z-[60] w-full h-full cursor-pointer select-none"
      >
        <defs>
          <mask id="schism-tour-spotlight-mask">
            <rect x="0" y="0" width={viewport.w} height={viewport.h} fill="#FFFFFF" />
            {cutout && (
              <rect
                x={cutout.x}
                y={cutout.y}
                width={cutout.w}
                height={cutout.h}
                rx={SPOTLIGHT_RX}
                ry={SPOTLIGHT_RX}
                fill="#000000"
              />
            )}
          </mask>
          <linearGradient id="schism-tour-frame-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={framePrimary} />
            <stop offset="52%" stopColor="#F7D16C" />
            <stop offset="100%" stopColor={frameSecondary} />
          </linearGradient>
        </defs>

        {/* Translucent Obsidian Scrim with True Cutout */}
        <rect
          x="0"
          y="0"
          width={viewport.w}
          height={viewport.h}
          fill="rgba(4, 7, 13, 0.74)"
          mask="url(#schism-tour-spotlight-mask)"
        />

        {/* Crisp Glowing Cyan/Gold Architectural Highlight Frame */}
        {cutout && (
          <g pointerEvents="none">
            {/* Soft outer luminous halo */}
            <rect
              x={cutout.x - 1.5}
              y={cutout.y - 1.5}
              width={cutout.w + 3}
              height={cutout.h + 3}
              rx={SPOTLIGHT_RX + 1.5}
              ry={SPOTLIGHT_RX + 1.5}
              fill="none"
              stroke={framePrimary}
              strokeOpacity="0.26"
              strokeWidth="5"
            />
            {/* Razor-sharp gradient frame */}
            <rect
              x={cutout.x}
              y={cutout.y}
              width={cutout.w}
              height={cutout.h}
              rx={SPOTLIGHT_RX}
              ry={SPOTLIGHT_RX}
              fill="none"
              stroke="url(#schism-tour-frame-grad)"
              strokeWidth="1.75"
            />
            {/* Corner targeting ticks */}
            <path
              d={[
                `M ${cutout.x + 2} ${cutout.y + arm + 4} V ${cutout.y + 4} Q ${cutout.x + 4} ${cutout.y + 2} ${cutout.x + 6} ${cutout.y + 2} H ${cutout.x + arm + 4}`,
                `M ${cutout.x + cutout.w - arm - 4} ${cutout.y + 2} H ${cutout.x + cutout.w - 6} Q ${cutout.x + cutout.w - 2} ${cutout.y + 2} ${cutout.x + cutout.w - 2} ${cutout.y + 6} V ${cutout.y + arm + 4}`,
                `M ${cutout.x + 2} ${cutout.y + cutout.h - arm - 4} V ${cutout.y + cutout.h - 6} Q ${cutout.x + 2} ${cutout.y + cutout.h - 2} ${cutout.x + 6} ${cutout.y + cutout.h - 2} H ${cutout.x + arm + 4}`,
                `M ${cutout.x + cutout.w - arm - 4} ${cutout.y + cutout.h - 2} H ${cutout.x + cutout.w - 6} Q ${cutout.x + cutout.w - 2} ${cutout.y + cutout.h - 2} ${cutout.x + cutout.w - 2} ${cutout.y + cutout.h - 6} V ${cutout.y + cutout.h - arm - 4}`,
              ].join(' ')}
              fill="none"
              stroke="#F7D16C"
              strokeOpacity="0.9"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>

      {/* Sleek Obsidian Coach-Mark Tooltip Card (NO backdrop-filter) */}
      <div
        ref={cardRef}
        key={step.id}
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-tour-title"
        aria-describedby="product-tour-body"
        data-testid="product-tour-card"
        data-tour-step={stepIndex + 1}
        onClick={(e) => e.stopPropagation()}
        style={{
          left: `${placement.left}px`,
          top: `${placement.top}px`,
          width: `${effectiveCardW}px`,
        }}
        className={clsx(
          'animate-tour-card fixed z-[62] max-w-[calc(100vw-24px)] rounded-[10px]',
          'bg-[#080E1A]/[0.96] border border-white/[0.16]',
          'shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_24px_64px_rgba(0,0,0,0.88),0_0_28px_rgba(0,229,255,0.12)]'
        )}
      >
        {/* Directional Pointer Notch Facing Spotlight */}
        {placement.arrowOffset !== null && placement.side === 'top' && (
          <span
            aria-hidden="true"
            style={{ left: `${placement.arrowOffset - 5}px` }}
            className="pointer-events-none absolute -bottom-[5.5px] w-2.5 h-2.5 rotate-45 bg-[#080E1A] border-r border-b border-white/[0.18]"
          />
        )}
        {placement.arrowOffset !== null && placement.side === 'bottom' && (
          <span
            aria-hidden="true"
            style={{ left: `${placement.arrowOffset - 5}px` }}
            className="pointer-events-none absolute -top-[5.5px] w-2.5 h-2.5 rotate-45 bg-[#080E1A] border-l border-t border-[#00E5FF]/55"
          />
        )}
        {placement.arrowOffset !== null && placement.side === 'left' && (
          <span
            aria-hidden="true"
            style={{ top: `${placement.arrowOffset - 5}px` }}
            className="pointer-events-none absolute -right-[5.5px] w-2.5 h-2.5 rotate-45 bg-[#080E1A] border-r border-t border-white/[0.18]"
          />
        )}
        {placement.arrowOffset !== null && placement.side === 'right' && (
          <span
            aria-hidden="true"
            style={{ top: `${placement.arrowOffset - 5}px` }}
            className="pointer-events-none absolute -left-[5.5px] w-2.5 h-2.5 rotate-45 bg-[#080E1A] border-l border-b border-white/[0.18]"
          />
        )}

        {/* Inner wrapper clips top gradient hairline cleanly */}
        <div className="relative overflow-hidden rounded-[9px]">
          {/* Top Cyan -> Magenta Hairline */}
          <div
            aria-hidden="true"
            className="h-[2.5px] w-full bg-gradient-to-r from-[#00E5FF] via-[#F7D16C]/75 to-[#FF2E7E]"
          />

          <div className="p-4">
            {/* Top Meta Row: Step Counter + Interactive Progress Segments + Close X */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] bg-[#00E5FF]/12 border border-[#00E5FF]/35 font-mono text-[11px] font-extrabold tracking-[0.08em] text-[#7CF3FF] tabular-nums whitespace-nowrap">
                  <Compass className="w-3 h-3 text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                  {stepNum} / {totalNum}
                </span>

                <div
                  className="flex items-center gap-1"
                  role="tablist"
                  aria-label="Tour steps"
                >
                  {TOUR_STEPS.map((s, idx) => {
                    const active = idx === stepIndex;
                    const completed = idx < stepIndex;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-label={`Step ${idx + 1}: ${s.title}`}
                        onClick={() => {
                          onSoundClick?.();
                          setStepIndex(idx);
                        }}
                        className={clsx(
                          'h-1.5 rounded-full transition-all cursor-pointer',
                          active
                            ? 'w-5 bg-[#00E5FF] shadow-[0_0_8px_rgba(0,229,255,0.65)]'
                            : completed
                              ? 'w-2 bg-[#F7D16C]/75 hover:bg-[#F7D16C]'
                              : 'w-2 bg-white/[0.16] hover:bg-white/[0.35]'
                        )}
                      />
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={handleCancel}
                aria-label="Cancel tour"
                title="Cancel tour (Esc)"
                data-testid="product-tour-close"
                className="tactile-btn inline-flex items-center justify-center w-7 h-7 rounded-[6px] border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.12] hover:border-white/[0.26] text-[#9BAAC2] hover:text-[#FFFFFF] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            </div>

            {/* Step Title & Body */}
            <h2
              id="product-tour-title"
              className="mt-3 font-sans text-[16px] font-bold tracking-[-0.01em] text-[#F8FAFC] leading-snug"
            >
              {step.title}
            </h2>
            <p
              id="product-tour-body"
              className="mt-1.5 font-sans text-[13px] text-[#CBD5E1] leading-[1.55]"
            >
              {step.body}
            </p>

            {/* Footer Controls */}
            {isLast ? (
              <div className="mt-4 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handlePlayDemo}
                    data-testid="product-tour-play-demo"
                    className={clsx(
                      'tactile-btn h-9 px-2.5 rounded-[6px] inline-flex items-center justify-center gap-1.5',
                      'bg-[#F7D16C] hover:bg-[#FBE08F] text-[#05070B]',
                      'font-mono text-[11px] font-extrabold tracking-wide whitespace-nowrap cursor-pointer',
                      'shadow-[0_0_20px_rgba(247,209,108,0.3)]'
                    )}
                  >
                    <Play className="w-3 h-3 fill-current shrink-0" />
                    PLAY 45s DEMO
                  </button>
                  <button
                    type="button"
                    onClick={handleCancel}
                    data-testid="product-tour-start-trading"
                    className={clsx(
                      'tactile-btn h-9 px-2.5 rounded-[6px] inline-flex items-center justify-center gap-1',
                      'bg-[#00E5FF] hover:bg-[#47F0FF] text-[#05070B]',
                      'font-mono text-[11px] font-extrabold tracking-wide uppercase whitespace-nowrap cursor-pointer',
                      'shadow-[0_0_20px_rgba(0,229,255,0.28)]'
                    )}
                  >
                    START TRADING
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                  <button
                    type="button"
                    onClick={handleCancel}
                    data-testid="product-tour-cancel"
                    className="tactile-btn h-8 px-3 rounded-[6px] border border-white/[0.16] bg-white/[0.05] hover:bg-white/[0.11] hover:border-white/[0.28] text-[#CBD5E1] hover:text-[#FFFFFF] font-mono text-[11px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleBack}
                    data-testid="product-tour-back"
                    className="tactile-btn inline-flex items-center gap-1 h-8 px-3 rounded-[6px] border border-white/[0.16] bg-[#0D1626] hover:bg-[#15233B] hover:border-white/[0.28] text-[#E2E8F0] hover:text-[#FFFFFF] font-mono text-[11px] font-bold whitespace-nowrap cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleCancel}
                  data-testid="product-tour-cancel"
                  className="tactile-btn h-9 px-3 rounded-[6px] border border-white/[0.16] bg-white/[0.05] hover:bg-white/[0.12] hover:border-white/[0.28] text-[#CBD5E1] hover:text-[#FFFFFF] font-mono text-[11.5px] font-bold whitespace-nowrap cursor-pointer"
                >
                  Cancel
                </button>

                <div className="flex items-center gap-1.5">
                  {!isFirst && (
                    <button
                      type="button"
                      onClick={handleBack}
                      data-testid="product-tour-back"
                      className="tactile-btn inline-flex items-center gap-1 h-9 px-3 rounded-[6px] border border-white/[0.16] bg-[#0D1626] hover:bg-[#15233B] hover:border-white/[0.28] text-[#E2E8F0] hover:text-[#FFFFFF] font-mono text-[11.5px] font-bold whitespace-nowrap cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleNext}
                    data-testid="product-tour-next"
                    className={clsx(
                      'tactile-btn inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[6px]',
                      'bg-[#00E5FF] hover:bg-[#47F0FF] text-[#05070B]',
                      'font-mono text-[11.5px] font-extrabold tracking-wide uppercase whitespace-nowrap cursor-pointer',
                      'shadow-[0_0_18px_rgba(0,229,255,0.28)]'
                    )}
                  >
                    Next
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2.4} />
                  </button>
                </div>
              </div>
            )}

            {/* Subtle Desktop Keyboard Hint */}
            <div className="hidden sm:flex items-center justify-between mt-2.5 pt-2 border-t border-white/[0.05] font-mono text-[10px] text-[#7D8DA6]">
              <span>← / → or Enter to step</span>
              <span>Esc or click outside to cancel</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
