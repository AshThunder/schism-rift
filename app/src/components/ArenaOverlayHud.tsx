import { useState } from 'react';
import { clsx } from 'clsx';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Play,
  RotateCcw,
  Shield,
  Square,
  Trophy,
  X,
} from 'lucide-react';
import {
  solscanTxUrl,
  type CollapseSummary,
  type CorrelationMetrics,
  type DemoGuideState,
  type EpochPhase,
  type KillfeedEvent,
  type RiftPoolState,
  type SchismActions,
  type SiphonDirection,
  type WorldId,
  type WorldState,
} from '@/types/protocol';
import { cleanCopy, fmtFundingApr, fmtSignedUsd, fmtTimeAgo, fmtUsd } from './uiHelpers';

interface ArenaOverlayHudProps {
  epochNumber: number;
  phase: EpochPhase;
  winnerWorld: WorldId | null;
  alpha: WorldState;
  omega: WorldState;
  rift: RiftPoolState;
  correlation: CorrelationMetrics;
  killfeed: KillfeedEvent[];
  activeSiphon: SiphonDirection | null;
  autoSiphonEnabled: boolean;
  siphonChunkUsdc: number;
  demoGuide: DemoGuideState;
  showQuickStart: boolean;
  collapseModalOpen: boolean;
  savedSummary: CollapseSummary | null;
  onReopenSummary: () => void;
  nowMs: number;
  onSoundClick?: () => void;
  actions: SchismActions;
}

export function ArenaOverlayHud({
  epochNumber,
  phase,
  winnerWorld,
  alpha,
  omega,
  rift,
  correlation,
  killfeed,
  activeSiphon,
  autoSiphonEnabled,
  siphonChunkUsdc,
  demoGuide,
  showQuickStart,
  collapseModalOpen,
  savedSummary,
  onReopenSummary,
  nowMs,
  onSoundClick,
  actions,
}: ArenaOverlayHudProps) {
  const [railOpen, setRailOpen] = useState(false);
  const [hoveredDir, setHoveredDir] = useState<SiphonDirection | null>(null);

  const displayDir: SiphonDirection = activeSiphon ?? hoveredDir ?? 'TO_ALPHA';
  const canSiphonToAlpha = phase === 'LIVE' && omega.maxSiphonOut >= 0.5;
  const canSiphonToOmega = phase === 'LIVE' && alpha.maxSiphonOut >= 0.5;

  const rateText =
    displayDir === 'TO_ALPHA'
      ? `1 ω → ${rift.quoteAlphaPerOmega.toFixed(2)} α`
      : `1 α → ${rift.quoteOmegaPerAlpha.toFixed(2)} ω`;

  const feeText =
    rift.lateFeeBps > 0 ? `${(rift.lateFeeBps / 100).toFixed(1)}% LATE` : '0% FEE';

  const corrPct = ((Math.max(-1, Math.min(1, correlation.impliedCorr)) + 1) / 2) * 100;
  const recentFeed = killfeed.slice(0, 5);

  const handleHoldStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    dir: SiphonDirection
  ) => {
    if (dir === 'TO_ALPHA' && !canSiphonToAlpha) return;
    if (dir === 'TO_OMEGA' && !canSiphonToOmega) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer id
    }
    actions.startHoldSiphon(dir);
  };

  const handleHoldEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }
    actions.stopHoldSiphon();
  };

  const alphaLongPct = Math.round(alpha.oiLongRatio * 100);
  const omegaLongPct = Math.round(omega.oiLongRatio * 100);
  const resolvedWinner: WorldId =
    winnerWorld ?? savedSummary?.winner ?? (rift.pAlpha >= rift.pOmega ? 'ALPHA' : 'OMEGA');
  const resolvedLoser: WorldId = resolvedWinner === 'ALPHA' ? 'OMEGA' : 'ALPHA';
  const showSettledCard = phase === 'SETTLED' && !collapseModalOpen;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-2 sm:p-3">
      {/* Invisible Anchor Framing Both Destructible Glass Towers & Central Rift for Product Tour */}
      <div
        data-tour="arena-towers"
        aria-hidden="true"
        className="pointer-events-none absolute left-3 right-3 sm:left-[12%] sm:right-[12%] top-[26%] sm:top-[16%] h-[42%] sm:h-[48%]"
      />

      {/* TOP SAFE ZONE: ALPHA Plate | Quick-Start / Demo Banner | OMEGA Plate */}
      <div className="relative flex items-start justify-between gap-2">
        {/* TOP-LEFT: ALPHA WORLD PLATE */}
        <section
          aria-label="Alpha reality telemetry"
          className={clsx(
            'cockpit-glass relative overflow-hidden rounded-[8px] px-2.5 sm:px-3 py-2 w-[48%] sm:w-[224px] shrink-0',
            'border-[#00E5FF]/22'
          )}
        >
          <span
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#00E5FF]/60 to-transparent"
          />
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00E5FF] shrink-0" />
              <span className="font-sans text-[11px] font-bold tracking-[0.1em] text-[#00E5FF] uppercase">
                ALPHA
              </span>
            </div>
            <span className="font-mono text-[9.5px] sm:text-[10px] text-[#A2B2C8] truncate tabular-nums">
              {cleanCopy(alpha.conditionLabel)}
            </span>
          </div>

          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[22px] sm:text-[26px] font-bold leading-none tracking-tight text-[#F1F5F9] tabular-nums">
              {(rift.pAlpha * 100).toFixed(1)}
              <span className="text-[13px] sm:text-[14px] font-medium text-[#00E5FF]/85 ml-0.5">
                %
              </span>
            </span>
            <div className="text-right font-mono text-[10px] leading-tight tabular-nums">
              <span className="text-[#8FA0B9]">r_f </span>
              <span
                className={clsx(
                  'font-semibold',
                  alpha.fundingRateApr >= 0 ? 'text-[#00E5FF]' : 'text-[#FF9B42]'
                )}
              >
                {fmtFundingApr(alpha.fundingRateApr)}
              </span>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[9.5px] tabular-nums">
            <span className="text-[#9BAAC2] whitespace-nowrap">
              FREE <span className="text-[#F1F5F9] font-semibold">{alpha.freeMargin.toFixed(1)}</span>{' '}
              <span className="text-[#00E5FF]">α</span>
            </span>
            <span className="text-[#8FA0B9] whitespace-nowrap hidden sm:inline">
              L {alphaLongPct}% / S {100 - alphaLongPct}%
            </span>
          </div>
          <div
            className="mt-1 h-[2.5px] w-full rounded-[2px] bg-white/[0.08] overflow-hidden flex"
            aria-label={`Alpha open interest ${alphaLongPct}% long`}
          >
            <div
              className="h-full bg-[#00E5FF] transition-all duration-300"
              style={{ width: `${alphaLongPct}%` }}
            />
            <div
              className="h-full bg-[#FF9B42]/70 transition-all duration-300"
              style={{ width: `${100 - alphaLongPct}%` }}
            />
          </div>
        </section>

        {/* TOP-CENTER: DISMISSIBLE QUICK-START PILL OR ACTIVE DEMO BANNER (Desktop/Tablet) */}
        <div className="hidden lg:flex flex-col items-center max-w-[600px] mx-auto px-2 -mt-1.5">
          {demoGuide.active ? (
            <div className="pointer-events-auto cockpit-glass-strong rounded-[8px] border-[#F7D16C]/55 px-3 py-1 flex items-center gap-2.5 shadow-[0_6px_22px_rgba(0,0,0,0.55)]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#F7D16C] animate-pulse shrink-0" />
                <span className="font-mono text-[11px] font-extrabold text-[#F7D16C] tabular-nums whitespace-nowrap">
                  DEMO {Math.min(demoGuide.durationSec, Math.floor(demoGuide.elapsedSec))}s/
                  {demoGuide.durationSec}s
                </span>
                <span className="text-white/25">|</span>
                <span className="font-sans text-[12px] font-semibold text-[#F8FAFC] truncate max-w-[310px]">
                  {cleanCopy(demoGuide.headline)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSoundClick?.();
                  actions.stopDemoClimax();
                }}
                className="tactile-btn inline-flex items-center gap-1.5 h-6 px-2 rounded-[5px] bg-white/[0.1] hover:bg-white/[0.18] border border-white/[0.15] text-[#FFFFFF] font-mono text-[10.5px] font-bold whitespace-nowrap cursor-pointer shrink-0"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                STOP
              </button>
            </div>
          ) : showQuickStart && phase !== 'SETTLED' ? (
            <div className="pointer-events-auto cockpit-glass rounded-[8px] border-white/[0.16] pl-3 pr-1.5 py-1 flex items-center gap-2.5 shadow-[0_6px_22px_rgba(0,0,0,0.5)]">
              <div className="hidden xl:flex items-center gap-2 font-mono text-[11px] font-semibold text-[#CBD5E1] whitespace-nowrap">
                <span>
                  <strong className="text-[#FFFFFF] font-bold">1.</strong> Split $100
                </span>
                <ArrowRight className="w-3 h-3 text-white/35" strokeWidth={2.2} />
                <span>
                  <strong className="text-[#FFFFFF] font-bold">2.</strong> BETA RIDER
                </span>
                <ArrowRight className="w-3 h-3 text-white/35" strokeWidth={2.2} />
                <span>
                  <strong className="text-[#00E5FF] font-bold">3.</strong> Hold SIPHON
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSoundClick?.();
                  void actions.runDemoClimax();
                }}
                className={clsx(
                  'tactile-btn inline-flex items-center gap-1.5 h-7 px-3 rounded-[6px]',
                  'bg-[#F7D16C] hover:bg-[#FBE08F] text-[#05070B] font-mono text-[11px] font-extrabold tracking-wide whitespace-nowrap cursor-pointer',
                  'shadow-[0_0_20px_rgba(247,209,108,0.38)]'
                )}
              >
                <Play className="w-3 h-3 fill-current shrink-0" />
                PLAY 45s DEMO CLIMAX
              </button>
              <button
                type="button"
                onClick={() => actions.dismissQuickStart()}
                aria-label="Dismiss quick start"
                className="tactile-btn p-1 rounded-[5px] text-[#9BAAC2] hover:text-[#FFFFFF] hover:bg-white/[0.09] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            </div>
          ) : null}
        </div>

        {/* TOP-RIGHT: OMEGA WORLD PLATE */}
        <section
          aria-label="Omega reality telemetry"
          className={clsx(
            'cockpit-glass relative overflow-hidden rounded-[8px] px-2.5 sm:px-3 py-2 w-[48%] sm:w-[224px] shrink-0',
            'border-[#FF2E7E]/24'
          )}
        >
          <span
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-l from-[#FF2E7E] via-[#FF2E7E]/60 to-transparent"
          />
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-mono text-[9.5px] sm:text-[10px] text-[#A2B2C8] truncate tabular-nums">
              {cleanCopy(omega.conditionLabel)}
            </span>
            <div className="flex items-center gap-1.5 min-w-0 shrink-0">
              <span className="font-sans text-[11px] font-bold tracking-[0.1em] text-[#FF2E7E] uppercase">
                OMEGA
              </span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF2E7E] shrink-0" />
            </div>
          </div>

          <div className="mt-1 flex items-baseline justify-between gap-2">
            <div className="text-left font-mono text-[10px] leading-tight tabular-nums">
              <span className="text-[#8FA0B9]">r_f </span>
              <span
                className={clsx(
                  'font-semibold',
                  omega.fundingRateApr >= 0 ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'
                )}
              >
                {fmtFundingApr(omega.fundingRateApr)}
              </span>
            </div>
            <span className="font-mono text-[22px] sm:text-[26px] font-bold leading-none tracking-tight text-[#F1F5F9] tabular-nums">
              {(rift.pOmega * 100).toFixed(1)}
              <span className="text-[13px] sm:text-[14px] font-medium text-[#FF2E7E]/85 ml-0.5">
                %
              </span>
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[9.5px] tabular-nums">
            <span className="text-[#8FA0B9] whitespace-nowrap hidden sm:inline">
              L {omegaLongPct}% / S {100 - omegaLongPct}%
            </span>
            <span className="text-[#9BAAC2] whitespace-nowrap ml-auto">
              FREE <span className="text-[#F1F5F9] font-semibold">{omega.freeMargin.toFixed(1)}</span>{' '}
              <span className="text-[#FF2E7E]">ω</span>
            </span>
          </div>
          <div
            className="mt-1 h-[2.5px] w-full rounded-[2px] bg-white/[0.08] overflow-hidden flex"
            aria-label={`Omega open interest ${omegaLongPct}% long`}
          >
            <div
              className="h-full bg-[#3DF5B8]/70 transition-all duration-300"
              style={{ width: `${omegaLongPct}%` }}
            />
            <div
              className="h-full bg-[#FF2E7E] transition-all duration-300"
              style={{ width: `${100 - omegaLongPct}%` }}
            />
          </div>
        </section>
      </div>

      {/* MOBILE / COMPACT QUICK-START BAR */}
      {(showQuickStart || demoGuide.active) && phase !== 'SETTLED' && (
        <div className="lg:hidden flex justify-center mt-1.5">
          {demoGuide.active ? (
            <div className="pointer-events-auto cockpit-glass-strong rounded-[7px] border-[#F7D16C]/50 px-3 py-1.5 flex items-center gap-2 max-w-full">
              <span className="w-2 h-2 rounded-full bg-[#F7D16C] animate-pulse shrink-0" />
              <span className="font-mono text-[11px] font-semibold text-[#F1F5F9] truncate">
                {cleanCopy(demoGuide.headline)}
              </span>
              <button
                type="button"
                onClick={() => actions.stopDemoClimax()}
                className="px-2 py-0.5 rounded-[4px] bg-white/12 font-mono text-[10px] font-bold text-[#F1F5F9] shrink-0 cursor-pointer"
              >
                STOP
              </button>
            </div>
          ) : (
            <div className="pointer-events-auto cockpit-glass rounded-[7px] pl-2.5 pr-1.5 py-1 flex items-center gap-2 border-white/[0.16]">
              <button
                type="button"
                onClick={() => {
                  onSoundClick?.();
                  void actions.runDemoClimax();
                }}
                className="tactile-btn inline-flex items-center gap-1.5 h-8 px-3 rounded-[5px] bg-[#F7D16C] text-[#05070B] font-mono text-[11px] font-extrabold whitespace-nowrap cursor-pointer shadow-[0_0_18px_rgba(247,209,108,0.35)]"
              >
                <Play className="w-3 h-3 fill-current" />
                PLAY 45s DEMO CLIMAX
              </button>
              <button
                type="button"
                onClick={() => actions.dismissQuickStart()}
                aria-label="Dismiss quick start"
                className="p-1 text-[#9BAAC2] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* CENTER FLOATING POST-EPOCH ACTION CARD (when SETTLED and CollapseModal is closed) */}
      {showSettledCard && (
        <div className="relative z-20 flex-1 flex items-center justify-center px-3 py-2">
          <section
            aria-label="Epoch complete actions"
            className={clsx(
              'pointer-events-auto relative overflow-hidden w-full max-w-[520px] rounded-[12px] border border-[#F7D16C]/45 bg-[#080E1B]/95',
              'shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_20px_64px_rgba(0,0,0,0.85),0_0_44px_rgba(247,209,108,0.18)]'
            )}
          >
            <div
              aria-hidden="true"
              className={clsx(
                'h-[3px] w-full',
                resolvedWinner === 'ALPHA'
                  ? 'bg-gradient-to-r from-[#00E5FF] via-[#F7D16C] to-[#FF2E7E]/50'
                  : 'bg-gradient-to-r from-[#00E5FF]/50 via-[#F7D16C] to-[#FF2E7E]'
              )}
            />
            <div className="p-4 sm:p-5 text-center">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] bg-[#F7D16C]/18 border border-[#F7D16C]/50 font-mono text-[11px] font-extrabold text-[#F7D16C] uppercase tracking-wider">
                <Trophy className="w-3.5 h-3.5" strokeWidth={2.2} />
                EPOCH #{epochNumber} COMPLETE
              </div>

              <h2 className="mt-3 font-sans text-[19px] sm:text-[22px] font-extrabold tracking-[0.04em] uppercase leading-tight">
                <span className={resolvedWinner === 'ALPHA' ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'}>
                  {resolvedWinner} SURVIVED
                </span>
                <span className="text-white/30 mx-2">·</span>
                <span className="text-[#9BAAC2]">{resolvedLoser} VAPORIZED</span>
              </h2>

              {savedSummary ? (
                <p className="mt-1.5 font-mono text-[12px] font-semibold text-[#CBD5E1] tabular-nums">
                  Net Return{' '}
                  <span
                    className={clsx(
                      'font-extrabold',
                      savedSummary.netPnlUsd > 0
                        ? 'text-[#F7D16C]'
                        : savedSummary.netPnlUsd < 0
                          ? 'text-[#FF2E7E]'
                          : 'text-[#FFFFFF]'
                    )}
                  >
                    {fmtSignedUsd(savedSummary.netPnlUsd, 2)}
                  </span>
                  <span className="text-white/25 mx-1.5">·</span>
                  Settled <span className="text-[#FFFFFF]">{fmtUsd(savedSummary.totalPayoutUsdc, 2)} USDC</span>
                </p>
              ) : (
                <p className="mt-1.5 font-mono text-[12px] text-[#9BAAC2]">
                  Wavefunction collapsed. Launch the next live epoch or replay the 45s climax.
                </p>
              )}

              <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onSoundClick?.();
                    void actions.claimAndNextEpoch();
                  }}
                  className={clsx(
                    'tactile-btn flex-1 h-11 px-5 rounded-[8px] inline-flex items-center justify-center gap-2',
                    'bg-[#F7D16C] hover:bg-[#FBE08F] text-[#05070B]',
                    'font-mono text-[13px] font-extrabold tracking-wider uppercase whitespace-nowrap cursor-pointer',
                    'shadow-[0_0_28px_rgba(247,209,108,0.45)]'
                  )}
                >
                  <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2.5} />
                  PLAY NEXT EPOCH
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onSoundClick?.();
                    void actions.runDemoClimax();
                  }}
                  className={clsx(
                    'tactile-btn h-11 px-4 rounded-[8px] border border-[#00E5FF]/55 bg-[#00E5FF]/14 hover:bg-[#00E5FF]/24 hover:border-[#00E5FF]/80',
                    'text-[#C7FAFF] inline-flex items-center justify-center gap-1.5',
                    'font-mono text-[12px] font-extrabold tracking-wide uppercase whitespace-nowrap cursor-pointer'
                  )}
                >
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                  REPLAY 45s DEMO CLIMAX
                </button>
              </div>

              {savedSummary && (
                <div className="mt-2.5 flex justify-center">
                  <button
                    type="button"
                    onClick={onReopenSummary}
                    className="tactile-btn inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[6px] border border-white/[0.16] bg-white/[0.05] hover:bg-white/[0.11] hover:border-white/[0.28] text-[#CBD5E1] hover:text-[#FFFFFF] font-mono text-[11px] font-bold tracking-wide uppercase cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" strokeWidth={2} />
                    VIEW SUMMARY CARD
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* RIGHT-EDGE COLLAPSIBLE CORRELATION & KILLFEED RAIL (Desktop/Tablet) */}
      <aside
        aria-label="Implied correlation and live killfeed"
        className="hidden md:flex flex-col items-end absolute top-[108px] right-3 z-10"
      >
        <button
          type="button"
          onClick={() => setRailOpen((v) => !v)}
          aria-expanded={railOpen}
          className={clsx(
            'pointer-events-auto tactile-btn cockpit-glass h-[28px] px-2.5 rounded-[6px] inline-flex items-center gap-2',
            'font-mono text-[10px] text-[#F1F5F9] hover:border-white/[0.2] cursor-pointer whitespace-nowrap'
          )}
        >
          <Activity className="w-3 h-3 text-[#00E5FF]" strokeWidth={1.8} />
          <span className="text-[#9BAAC2]">ρ</span>
          <span
            className={clsx(
              'font-bold tabular-nums',
              correlation.impliedCorr >= 0.15
                ? 'text-[#00E5FF]'
                : correlation.impliedCorr <= -0.15
                  ? 'text-[#FF2E7E]'
                  : 'text-[#F1F5F9]'
            )}
          >
            {correlation.impliedCorr >= 0 ? '+' : ''}
            {correlation.impliedCorr.toFixed(2)}
          </span>
          <span className="text-white/20">·</span>
          <span className="text-[#9BAAC2]">FEED</span>
          <span className="text-[#F1F5F9] tabular-nums">{recentFeed.length}</span>
          {railOpen ? (
            <ChevronRight className="w-3 h-3 text-[#8FA0B9]" strokeWidth={1.8} />
          ) : (
            <ChevronLeft className="w-3 h-3 text-[#8FA0B9]" strokeWidth={1.8} />
          )}
        </button>

        {railOpen && (
          <div className="pointer-events-auto cockpit-glass-strong animate-drawer-enter mt-1.5 w-[244px] rounded-[8px] p-2.5 space-y-2.5">
            {/* Implied Correlation Mini Gauge */}
            <div>
              <div className="flex items-center justify-between font-mono text-[9.5px]">
                <span className="text-[#8FA0B9] uppercase tracking-wider">Δr_f Implied Corr</span>
                <span className="text-[#F1F5F9] font-semibold tabular-nums">
                  {fmtFundingApr(correlation.fundingSpreadApr)} APR
                </span>
              </div>
              <div className="mt-1.5 relative h-[5px] rounded-[2px] bg-[#05070B] border border-white/[0.08] overflow-hidden">
                <span
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25"
                />
                <span
                  aria-hidden="true"
                  className={clsx(
                    'absolute top-0 bottom-0 transition-all duration-300',
                    correlation.impliedCorr >= 0 ? 'bg-[#00E5FF]' : 'bg-[#FF2E7E]'
                  )}
                  style={{
                    left: correlation.impliedCorr >= 0 ? '50%' : `${corrPct}%`,
                    width: `${Math.abs(corrPct - 50)}%`,
                  }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-[#8FA0B9]">
                <span>-1.0</span>
                <span className="text-[#C7FAFF] font-semibold tracking-wider">
                  {correlation.regimeLabel}
                </span>
                <span>+1.0</span>
              </div>
            </div>

            {/* Live Killfeed Tape */}
            <div className="pt-2 border-t border-white/[0.08]">
              <div className="flex items-center justify-between mb-1.5 font-mono text-[9.5px] text-[#8FA0B9] uppercase tracking-wider">
                <span>Rift &amp; Liq Tape</span>
                <span className="tabular-nums">{killfeed.length} events</span>
              </div>
              <div
                className="space-y-1 max-h-[148px] overflow-hidden"
                style={{
                  maskImage: 'linear-gradient(to bottom, black 72%, transparent 100%)',
                  WebkitMaskImage: 'linear-gradient(to bottom, black 72%, transparent 100%)',
                }}
              >
                {recentFeed.length === 0 ? (
                  <p className="font-mono text-[10px] text-[#7D8DA6] py-2">
                    Awaiting liquidations or Rift swaps.
                  </p>
                ) : (
                  recentFeed.map((ev) => {
                    const tagColor =
                      ev.kind === 'USER_LIQ'
                        ? 'text-[#F7D16C] bg-[#F7D16C]/15'
                        : ev.kind === 'LIQ'
                          ? 'text-[#FF2E7E] bg-[#FF2E7E]/15'
                          : ev.kind === 'SIPHON'
                            ? 'text-[#00E5FF] bg-[#00E5FF]/15'
                            : ev.kind === 'COLLAPSE'
                              ? 'text-[#F7D16C] bg-[#F7D16C]/15'
                              : 'text-[#9BAAC2] bg-white/[0.06]';
                    const tagLabel =
                      ev.kind === 'USER_LIQ'
                        ? 'YOU'
                        : ev.kind === 'SIPHON'
                          ? 'RIFT'
                          : ev.kind === 'PREDICT_SYNC'
                            ? 'AMM'
                            : ev.kind;
                    return (
                      <div
                        key={ev.id}
                        className="flex items-start justify-between gap-1.5 py-0.5 font-mono text-[9.5px] leading-tight"
                      >
                        <div className="flex items-start gap-1.5 min-w-0">
                          <span
                            className={clsx(
                              'px-1 py-[1px] rounded-[3px] text-[8px] font-bold tracking-wider shrink-0 mt-[1px]',
                              tagColor
                            )}
                          >
                            {tagLabel}
                          </span>
                          <span className="text-[#CBD5E1] truncate">
                            <span className="text-[#F1F5F9] font-semibold">{ev.handle}</span>{' '}
                            {cleanCopy(ev.summary)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 text-[#7D8DA6] tabular-nums">
                          <span>{fmtTimeAgo(ev.timestamp, nowMs)}</span>
                          {ev.txSig && (
                            <a
                              href={solscanTxUrl(ev.txSig)}
                              target="_blank"
                              rel="noreferrer"
                              title="Verify on Solscan Devnet"
                              className="text-[#00E5FF] hover:text-[#C7FAFF]"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* CENTER-BOTTOM: FLOATING HOLD-TO-SIPHON BRIDGE */}
      <div className="mt-auto flex justify-center pb-1">
        <div
          data-tour="siphon-bridge"
          className={clsx(
            'pointer-events-auto cockpit-glass-strong rounded-[10px] px-2 sm:px-3 py-1.5 sm:py-2 flex items-center gap-1.5 sm:gap-2.5 max-w-full',
            'shadow-[0_8px_32px_rgba(0,0,0,0.65)]',
            activeSiphon === 'TO_ALPHA'
              ? 'border-[#00E5FF]/75 shadow-[0_8px_32px_rgba(0,0,0,0.65),0_0_32px_rgba(0,229,255,0.3)]'
              : activeSiphon === 'TO_OMEGA'
                ? 'border-[#FF2E7E]/75 shadow-[0_8px_32px_rgba(0,0,0,0.65),0_0_32px_rgba(255,46,126,0.3)]'
                : demoGuide.active && demoGuide.suggestedAction === 'SIPHON_ALPHA'
                  ? 'border-[#00E5FF]/65 shadow-[0_8px_32px_rgba(0,0,0,0.65),0_0_26px_rgba(0,229,255,0.24)]'
                  : 'border-white/[0.18]'
          )}
        >
          {/* HOLD TO SIPHON LEFT -> ALPHA */}
          <button
            type="button"
            onPointerDown={(e) => handleHoldStart(e, 'TO_ALPHA')}
            onPointerUp={handleHoldEnd}
            onPointerCancel={handleHoldEnd}
            onLostPointerCapture={handleHoldEnd}
            onMouseEnter={() => setHoveredDir('TO_ALPHA')}
            onMouseLeave={() => setHoveredDir(null)}
            disabled={!canSiphonToAlpha}
            title={
              canSiphonToAlpha
                ? `Hold (or press Q / Left Arrow) to channel ${fmtUsd(siphonChunkUsdc, 0)} ωUSDC into αUSDC (max ${fmtUsd(omega.maxSiphonOut, 1)})`
                : 'No free or extractable ωUSDC available to siphon'
            }
            className={clsx(
              'tactile-btn relative overflow-hidden h-10 px-2.5 sm:px-4 rounded-[7px] border select-none touch-none',
              'inline-flex items-center gap-1.5 sm:gap-2 font-mono text-[10.5px] sm:text-[12px] font-extrabold tracking-wide whitespace-nowrap',
              canSiphonToAlpha
                ? activeSiphon === 'TO_ALPHA'
                  ? 'bg-[#00E5FF]/35 border-[#00E5FF] text-[#FFFFFF] cursor-grabbing shadow-[inset_0_0_18px_rgba(0,229,255,0.45),0_0_24px_rgba(0,229,255,0.32)]'
                  : 'bg-[#00E5FF]/18 border-[#00E5FF]/65 text-[#D8FCFF] hover:bg-[#00E5FF]/28 hover:border-[#00E5FF]/90 shadow-[0_0_20px_rgba(0,229,255,0.2)] cursor-pointer'
                : 'bg-[#0B111C] border-white/[0.1] text-[#7D8DA6] cursor-not-allowed'
            )}
          >
            {activeSiphon === 'TO_ALPHA' && (
              <span
                aria-hidden="true"
                className="animate-siphon-left pointer-events-none absolute inset-0 bg-gradient-to-l from-transparent via-[#00E5FF]/50 to-transparent"
              />
            )}
            <ArrowLeft className="relative w-4 h-4 shrink-0" strokeWidth={2.4} />
            <span className="relative">
              SIPHON <span className="hidden sm:inline">TO </span>α
            </span>
            <kbd className="relative hidden sm:inline-flex items-center justify-center px-1.5 py-0.5 rounded-[4px] bg-[#05070B]/80 border border-white/[0.2] text-[10px] text-[#CBD5E1] font-bold leading-none">
              Q
            </kbd>
          </button>

          {/* CENTER LIVE PM-AMM MICRO QUOTE + AUTO TOGGLE */}
          <div className="px-1.5 sm:px-3 flex flex-col items-center justify-center min-w-[96px] sm:min-w-[164px]">
            <div className="font-mono text-[10.5px] sm:text-[12px] font-bold text-[#F1F5F9] tabular-nums whitespace-nowrap leading-tight">
              {rateText}
            </div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[9.5px] sm:text-[10.5px] leading-none whitespace-nowrap">
              <span
                className={clsx(
                  'font-bold tabular-nums',
                  rift.lateFeeBps > 0 ? 'text-[#FF9B42]' : 'text-[#3DF5B8]'
                )}
              >
                {feeText}
              </span>
              <span className="text-white/25">·</span>
              <button
                type="button"
                onClick={() => {
                  onSoundClick?.();
                  actions.setAutoSiphon(!autoSiphonEnabled);
                }}
                aria-pressed={autoSiphonEnabled}
                title="Auto-siphon spare opposite-world margin when liquidation risk approaches"
                className={clsx(
                  'tactile-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[9.5px] sm:text-[10.5px] font-extrabold tracking-wider uppercase cursor-pointer',
                  autoSiphonEnabled
                    ? 'bg-[#00E5FF]/22 border-[#00E5FF]/65 text-[#7CF3FF] shadow-[0_0_12px_rgba(0,229,255,0.2)]'
                    : 'bg-white/[0.06] border-white/[0.16] text-[#B8C7DC] hover:text-[#FFFFFF] hover:border-white/[0.3]'
                )}
              >
                <Shield className="w-3 h-3" strokeWidth={2.2} />
                AUTO {autoSiphonEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {/* HOLD TO SIPHON RIGHT -> OMEGA */}
          <button
            type="button"
            onPointerDown={(e) => handleHoldStart(e, 'TO_OMEGA')}
            onPointerUp={handleHoldEnd}
            onPointerCancel={handleHoldEnd}
            onLostPointerCapture={handleHoldEnd}
            onMouseEnter={() => setHoveredDir('TO_OMEGA')}
            onMouseLeave={() => setHoveredDir(null)}
            disabled={!canSiphonToOmega}
            title={
              canSiphonToOmega
                ? `Hold (or press E / Right Arrow) to channel ${fmtUsd(siphonChunkUsdc, 0)} αUSDC into ωUSDC (max ${fmtUsd(alpha.maxSiphonOut, 1)})`
                : 'No free or extractable αUSDC available to siphon'
            }
            className={clsx(
              'tactile-btn relative overflow-hidden h-10 px-2.5 sm:px-4 rounded-[7px] border select-none touch-none',
              'inline-flex items-center gap-1.5 sm:gap-2 font-mono text-[10.5px] sm:text-[12px] font-extrabold tracking-wide whitespace-nowrap',
              canSiphonToOmega
                ? activeSiphon === 'TO_OMEGA'
                  ? 'bg-[#FF2E7E]/35 border-[#FF2E7E] text-[#FFFFFF] cursor-grabbing shadow-[inset_0_0_18px_rgba(255,46,126,0.45),0_0_24px_rgba(255,46,126,0.32)]'
                  : 'bg-[#FF2E7E]/18 border-[#FF2E7E]/65 text-[#FFD4E5] hover:bg-[#FF2E7E]/28 hover:border-[#FF2E7E]/90 shadow-[0_0_20px_rgba(255,46,126,0.2)] cursor-pointer'
                : 'bg-[#0B111C] border-white/[0.1] text-[#7D8DA6] cursor-not-allowed'
            )}
          >
            {activeSiphon === 'TO_OMEGA' && (
              <span
                aria-hidden="true"
                className="animate-siphon-right pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-[#FF2E7E]/50 to-transparent"
              />
            )}
            <kbd className="relative hidden sm:inline-flex items-center justify-center px-1.5 py-0.5 rounded-[4px] bg-[#05070B]/80 border border-white/[0.2] text-[10px] text-[#CBD5E1] font-bold leading-none">
              E
            </kbd>
            <span className="relative">
              SIPHON <span className="hidden sm:inline">TO </span>ω
            </span>
            <ArrowRight className="relative w-4 h-4 shrink-0" strokeWidth={2.4} />
          </button>
        </div>
      </div>
    </div>
  );
}
