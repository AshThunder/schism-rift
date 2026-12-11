import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  Check,
  ChevronDown,
  Compass,
  Copy,
  Droplets,
  ExternalLink,
  Flame,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  SIM_SCENARIOS,
  solscanAccountUrl,
  type EventGateKind,
  type FeedMode,
  type OnChainStatus,
  type OracleSnapshot,
  type RiftPoolState,
  type SchismActions,
  type SimScenarioId,
  type TxReceipt,
  type WalletState,
  type EpochPhase,
} from '@/types/protocol';
import {
  VERIFIED_JUDGING_EPOCH_PDA,
  shortHash,
} from '@/lib/solana/verifiedProofs';
import { BrandMark } from './BrandMark';
import { cleanCopy, fmtCountdown, fmtPrice, fmtSignedPct, fmtUsd } from './uiHelpers';

interface TopBarProps {
  epochNumber: number;
  phase: EpochPhase;
  gateKind: EventGateKind;
  feedMode: FeedMode;
  scenarioId: SimScenarioId;
  strikePrice: number;
  timeRemainingSec: number;
  totalDurationSec: number;
  oracle: OracleSnapshot;
  rift: RiftPoolState;
  wallet: WalletState;
  onChain: OnChainStatus;
  txReceipts: TxReceipt[];
  demoActive: boolean;
  muted: boolean;
  drawerOpen: boolean;
  tourOpen: boolean;
  onToggleMute: () => void;
  onToggleDrawer: () => void;
  onOpenTour: () => void;
  actions: SchismActions;
}

const SCENARIO_LIST: SimScenarioId[] = [
  'BETA_SQUEEZE',
  'FLASH_DECOUPLE',
  'WHIPSAW_COLLAPSE',
  'SOL_ETH_SPRINT',
];

const SEGMENT_COUNT = 10;

export function TopBar({
  epochNumber,
  phase,
  gateKind,
  feedMode,
  scenarioId,
  strikePrice,
  timeRemainingSec,
  totalDurationSec,
  oracle,
  rift,
  wallet,
  onChain,
  txReceipts,
  demoActive,
  muted,
  drawerOpen,
  tourOpen,
  onToggleMute,
  onToggleDrawer,
  onOpenTour,
  actions,
}: TopBarProps) {
  const [simMenuOpen, setSimMenuOpen] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const simRef = useRef<HTMLDivElement>(null);
  const walletRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (simRef.current && !simRef.current.contains(e.target as Node)) {
        setSimMenuOpen(false);
      }
      if (walletRef.current && !walletRef.current.contains(e.target as Node)) {
        setWalletMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setSimMenuOpen(false);
        setWalletMenuOpen(false);
      }
    }
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const btcDeltaPct =
    strikePrice > 0 ? ((oracle.btc - strikePrice) / strikePrice) * 100 : 0;
  const solPct =
    oracle.solStart > 0 ? ((oracle.sol - oracle.solStart) / oracle.solStart) * 100 : 0;
  const ethPct =
    oracle.ethStart > 0 ? ((oracle.eth - oracle.ethStart) / oracle.ethStart) * 100 : 0;
  const raceSpreadPct = solPct - ethPct;

  const progress01 =
    totalDurationSec > 0
      ? Math.max(0, Math.min(1, timeRemainingSec / totalDurationSec))
      : 0;
  const filledSegments = Math.ceil(progress01 * SEGMENT_COUNT);
  const isLate = rift.isLateWindow || (phase === 'LIVE' && timeRemainingSec <= 30);
  const isCritical = phase === 'LIVE' && timeRemainingSec <= 10;

  const activeScenario = SIM_SCENARIOS[scenarioId];

  const handleCopyAddress = async () => {
    if (!wallet.publicKey) return;
    try {
      await navigator.clipboard.writeText(wallet.publicKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const walletKindLabel =
    wallet.kind === 'phantom'
      ? 'PHANTOM'
      : wallet.kind === 'solflare'
        ? 'SOLFLARE'
        : 'DEVNET BURNER';

  const liveOnChainActive = wallet.isDevnetReady || wallet.solBalance >= 0.002;
  const balanceUnit = liveOnChainActive ? 'mUSDC' : 'USDC';
  const hasCents = Math.abs(wallet.activeUsdcBalance - Math.round(wallet.activeUsdcBalance)) >= 0.005;

  const recentDevnetTxs = txReceipts
    .filter(
      (tx) =>
        tx.mode === 'devnet' &&
        tx.status === 'confirmed' &&
        Boolean(tx.signature) &&
        Boolean(tx.solscanUrl)
    )
    .slice(0, 3);
  const activeEpochPda = onChain.epochPda ?? VERIFIED_JUDGING_EPOCH_PDA;

  return (
    <header
      className={clsx(
        'relative z-30 shrink-0 w-full border-b border-white/[0.12] bg-[#080D17]/95 backdrop-blur-md',
        'shadow-[inset_0_-1px_0_rgba(255,255,255,0.05),0_4px_24px_rgba(0,0,0,0.4)]'
      )}
    >
      <div className="w-full px-2.5 lg:px-3.5 min-h-[64px] lg:h-16 py-2 lg:py-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2">
        {/* LEFT CLUSTER: Brand + Event Gate + Live Delta */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 shrink-0 select-none">
            <BrandMark className="w-7 h-7" />
            <div className="flex items-baseline gap-0.5 text-[17px] font-bold tracking-[0.06em] leading-none">
              <span className="text-[#F8FAFC]">SCHISM</span>
              <span className="text-[#F7D16C] px-[1px]">:</span>
              <span className="text-[#00E5FF]">RIFT</span>
            </div>
          </div>

          <span className="hidden sm:block h-6 w-px bg-white/[0.12] shrink-0" />

          {/* Event Gate Switcher */}
          <div
            role="group"
            aria-label="Event gate"
            className="flex items-center p-0.5 rounded-[7px] bg-[#04070D] border border-white/[0.12] shrink-0"
          >
            <button
              type="button"
              onClick={() => actions.setEventGate('BTC_STRIKE')}
              className={clsx(
                'tactile-btn px-2 py-1.5 rounded-[5px] font-mono text-[12px] font-bold whitespace-nowrap cursor-pointer',
                gateKind === 'BTC_STRIKE'
                  ? 'bg-[#151F33] text-[#FFFFFF] border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'text-[#9BAAC2] hover:text-[#F1F5F9] border border-transparent'
              )}
            >
              BTC &gt; $K
            </button>
            <button
              type="button"
              onClick={() => actions.setEventGate('SOL_ETH_RACE')}
              className={clsx(
                'tactile-btn px-2 py-1.5 rounded-[5px] font-mono text-[12px] font-bold whitespace-nowrap cursor-pointer',
                gateKind === 'SOL_ETH_RACE'
                  ? 'bg-[#151F33] text-[#FFFFFF] border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'text-[#9BAAC2] hover:text-[#F1F5F9] border border-transparent'
              )}
            >
              SOL / ETH
            </button>
          </div>

          {/* Live Delta Badge */}
          <div className="hidden min-[1380px]:flex items-center gap-1.5 px-2 py-1.5 rounded-[7px] bg-[#0C1322] border border-white/[0.13] font-mono text-[12px] font-bold tabular-nums whitespace-nowrap shrink-0">
            {gateKind === 'BTC_STRIKE' ? (
              <>
                <span className="text-[#9BAAC2] font-semibold">BTC</span>
                <span className="text-[#F8FAFC] font-bold">{fmtPrice(oracle.btc)}</span>
                <span className="text-white/25">·</span>
                <span
                  className={clsx(
                    'font-extrabold',
                    btcDeltaPct >= 0 ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'
                  )}
                >
                  {fmtSignedPct(btcDeltaPct, 2)}
                </span>
              </>
            ) : (
              <>
                <span className="text-[#9BAAC2] font-semibold">SOL-ETH</span>
                <span
                  className={clsx(
                    'font-extrabold',
                    raceSpreadPct >= 0 ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'
                  )}
                >
                  {fmtSignedPct(raceSpreadPct, 2)}
                </span>
                <span className="text-white/25">·</span>
                <span className="text-[#F8FAFC]">SOL {fmtPrice(oracle.sol)}</span>
              </>
            )}
          </div>
        </div>

        {/* CENTER: Epoch Countdown Pill (turns into clickable glowing NEXT EPOCH button when SETTLED) */}
        {phase === 'SETTLED' ? (
          <button
            key="topbar-next-epoch"
            type="button"
            onClick={() => void actions.claimAndNextEpoch()}
            title="Start next live epoch immediately"
            className={clsx(
              'tactile-btn animate-gold-glow order-3 lg:order-2 w-full lg:w-auto flex items-center justify-center gap-2 h-10 px-4 rounded-[8px] border cursor-pointer shrink-0',
              'bg-[#F7D16C] hover:bg-[#FBE08F] border-[#FFF0BA] text-[#05070B]',
              'font-mono text-[13px] font-extrabold tracking-wider uppercase whitespace-nowrap'
            )}
          >
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#05070B]/15 text-[11px] font-extrabold">
              EP {epochNumber}
            </span>
            <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2.5} />
            <span>NEXT EPOCH</span>
          </button>
        ) : (
          <div
            key="topbar-countdown"
            className={clsx(
              'order-3 lg:order-2 w-full lg:w-auto flex items-center justify-between lg:justify-center gap-2 h-10 px-3 rounded-[8px] border transition-colors shrink-0',
              phase === 'COLLAPSING'
                ? 'bg-[#F7D16C]/[0.14] border-[#F7D16C]/55 shadow-[0_0_20px_rgba(247,209,108,0.2)]'
                : isLate
                  ? 'bg-[#FF9B42]/[0.13] border-[#FF9B42]/55 shadow-[0_0_18px_rgba(255,155,66,0.2)]'
                  : 'bg-[#0C1322] border-white/[0.15]'
            )}
          >
            <div className="flex items-center gap-2">
              <span className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.07] border border-white/[0.1] font-mono text-[11px] font-bold text-[#CBD5E1] tracking-wider uppercase whitespace-nowrap">
                EP {epochNumber}
              </span>
              <span
                className={clsx(
                  'font-mono text-[17px] font-extrabold tracking-[0.04em] tabular-nums leading-none whitespace-nowrap',
                  phase === 'COLLAPSING'
                    ? 'text-[#F7D16C]'
                    : isCritical
                      ? 'text-[#FF9B42]'
                      : isLate
                        ? 'text-[#F7D16C]'
                        : 'text-[#FFFFFF]'
                )}
              >
                {phase === 'COLLAPSING' ? '00:00' : fmtCountdown(timeRemainingSec)}
              </span>
            </div>

            {/* Segmented Progress Bar */}
            <div
              className="flex items-center gap-[2px]"
              aria-label={`Epoch progress ${Math.round(progress01 * 100)}%`}
            >
              {Array.from({ length: SEGMENT_COUNT }).map((_, i) => {
                const active = i < filledSegments && phase === 'LIVE';
                return (
                  <span
                    key={i}
                    className={clsx(
                      'w-[5.5px] h-[14px] rounded-[2px] transition-colors duration-200',
                      active
                        ? isLate
                          ? 'bg-[#FF9B42] shadow-[0_0_6px_rgba(255,155,66,0.6)]'
                          : 'bg-[#00E5FF] shadow-[0_0_6px_rgba(0,229,255,0.45)]'
                        : 'bg-white/[0.1]'
                    )}
                  />
                );
              })}
            </div>

            {phase === 'COLLAPSING' ? (
              <span className="px-2 py-0.5 rounded-[4px] bg-[#F7D16C]/25 border border-[#F7D16C]/50 text-[#F7D16C] font-mono text-[10.5px] font-extrabold tracking-wider uppercase whitespace-nowrap">
                COLLAPSE
              </span>
            ) : isLate ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#FF9B42]/22 border border-[#FF9B42]/50 text-[#FF9B42] font-mono text-[10.5px] font-extrabold tracking-wider uppercase whitespace-nowrap">
                <Flame className="w-3 h-3" strokeWidth={2.2} />
                LATE {rift.lateFeeBps > 0 ? `${(rift.lateFeeBps / 100).toFixed(1)}%` : 'FEE'}
              </span>
            ) : (
              <span className="hidden 2xl:inline-block font-mono text-[11px] font-semibold text-[#9BAAC2] tabular-nums whitespace-nowrap">
                L {Math.round(rift.lEffRatio * 100)}%
              </span>
            )}
          </div>
        )}

        {/* RIGHT CLUSTER: Mode Switcher + Audio & Tour + Proof & Wallet */}
        <div className="order-2 lg:order-3 flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Feed Mode Switcher + Scenario Dropdown */}
          <div ref={simRef} data-tour="demo-mode" className="relative flex items-center">
            <div className="flex items-center p-0.5 rounded-[7px] bg-[#04070D] border border-white/[0.12]">
              <button
                type="button"
                onClick={() => {
                  actions.setFeedMode('LIVE');
                  setSimMenuOpen(false);
                }}
                title="Live Devnet Pyth PriceUpdateV2 + Jupiter v3 feed"
                className={clsx(
                  'tactile-btn inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-[5px] font-mono text-[11px] sm:text-[12px] font-bold whitespace-nowrap cursor-pointer',
                  feedMode === 'LIVE'
                    ? 'bg-[#0E2421] text-[#3DF5B8] border border-[#3DF5B8]/60 shadow-[0_0_16px_rgba(61,245,184,0.22)]'
                    : 'text-[#9BAAC2] hover:text-[#F1F5F9] border border-transparent'
                )}
              >
                <span
                  className={clsx(
                    'w-2 h-2 rounded-full shrink-0',
                    feedMode === 'LIVE'
                      ? oracle.liveConnected
                        ? 'bg-[#3DF5B8] animate-pulse shadow-[0_0_8px_#3DF5B8]'
                        : 'bg-[#FF9B42]'
                      : 'bg-[#4E5E76]'
                  )}
                />
                <span className="hidden sm:inline">LIVE ORACLE</span>
                <span className="sm:hidden">LIVE</span>
                {feedMode === 'LIVE' && (
                  <span className="hidden 2xl:inline text-[10.5px] text-[#9EEAD0] tabular-nums">
                    {oracle.freshnessSec}s
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (feedMode !== 'TURBO_SIM') {
                    actions.setFeedMode('TURBO_SIM');
                  } else {
                    setSimMenuOpen((v) => !v);
                  }
                }}
                className={clsx(
                  'tactile-btn inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-[5px] font-mono text-[11px] sm:text-[12px] font-bold whitespace-nowrap cursor-pointer',
                  feedMode === 'TURBO_SIM'
                    ? 'bg-[#261D0D] text-[#F7D16C] border border-[#F7D16C]/60 shadow-[0_0_16px_rgba(247,209,108,0.24)]'
                    : 'text-[#9BAAC2] hover:text-[#F1F5F9] border border-transparent'
                )}
              >
                <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" strokeWidth={2} />
                <span className="hidden md:inline">TURBO 10×</span>
                <span className="md:hidden">10×</span>
              </button>

              <button
                type="button"
                aria-label="Choose simulation scenario"
                aria-expanded={simMenuOpen}
                onClick={() => setSimMenuOpen((v) => !v)}
                className="tactile-btn px-1 sm:px-1.5 py-1 sm:py-1.5 rounded-[5px] text-[#9BAAC2] hover:text-[#F1F5F9] cursor-pointer"
              >
                <ChevronDown
                  className={clsx(
                    'w-3.5 h-3.5 transition-transform',
                    simMenuOpen && 'rotate-180 text-[#F7D16C]'
                  )}
                  strokeWidth={2}
                />
              </button>
            </div>

            {simMenuOpen && (
              <div className="cockpit-glass-strong animate-modal-enter absolute right-0 top-full mt-2 w-[300px] max-w-[calc(100vw-24px)] rounded-[10px] p-2 z-50">
                <div className="flex items-center justify-between px-2 py-1.5 border-b border-white/[0.08]">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8FA0B9]">
                    Turbo Sim Scenarios (10×)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      actions.resetEpoch();
                      setSimMenuOpen(false);
                    }}
                    className="tactile-btn inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-white/[0.06] hover:bg-white/[0.12] text-[#F1F5F9] font-mono text-[10px] cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-2.5 h-2.5" strokeWidth={1.8} />
                    Reset
                  </button>
                </div>

                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (demoActive) {
                        actions.stopDemoClimax();
                      } else {
                        void actions.runDemoClimax();
                      }
                      setSimMenuOpen(false);
                    }}
                    className={clsx(
                      'tactile-btn w-full h-[32px] px-2.5 rounded-[6px] inline-flex items-center justify-center gap-1.5 font-mono text-[10.5px] font-bold tracking-wide whitespace-nowrap cursor-pointer',
                      demoActive
                        ? 'bg-[#FF2E7E]/20 border border-[#FF2E7E]/45 text-[#FFC4DB] hover:bg-[#FF2E7E]/30'
                        : 'bg-[#F7D16C] text-[#05070B] hover:bg-[#FBE08F]'
                    )}
                  >
                    {demoActive ? (
                      <>
                        <Square className="w-2.5 h-2.5 fill-current shrink-0" />
                        STOP DEMO CLIMAX
                      </>
                    ) : (
                      <>
                        <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                        PLAY 45s DEMO CLIMAX
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-1.5 space-y-1">
                  {SCENARIO_LIST.map((id) => {
                    const cfg = SIM_SCENARIOS[id];
                    const selected = feedMode === 'TURBO_SIM' && scenarioId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          actions.setScenario(id, true);
                          setSimMenuOpen(false);
                        }}
                        className={clsx(
                          'tactile-btn w-full text-left px-2.5 py-2 rounded-[6px] border cursor-pointer',
                          selected
                            ? 'bg-[#F7D16C]/[0.09] border-[#F7D16C]/35'
                            : 'bg-transparent border-transparent hover:bg-white/[0.05] hover:border-white/[0.08]'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={clsx(
                              'font-mono text-[11px] font-bold tracking-wide',
                              selected ? 'text-[#F7D16C]' : 'text-[#F1F5F9]'
                            )}
                          >
                            {cfg.shortLabel}
                          </span>
                          <span className="font-mono text-[10px] text-[#8FA0B9] tabular-nums">
                            {cfg.durationSec}s · {cfg.recommendedPreset.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#8FA0B9]">
                          {cleanCopy(cfg.description)}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 pt-1.5 border-t border-white/[0.08] flex items-center justify-between px-1">
                  <span className="font-mono text-[9.5px] text-[#7D8DA6] truncate">
                    Active: {feedMode === 'TURBO_SIM' ? activeScenario.shortLabel : 'LIVE PYTH'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      actions.forceCollapseNow();
                      setSimMenuOpen(false);
                    }}
                    className="tactile-btn px-2 py-0.5 rounded-[4px] border border-[#FF9B42]/30 bg-[#FF9B42]/10 hover:bg-[#FF9B42]/20 text-[#FF9B42] font-mono text-[9.5px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Trigger T=0
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Audio Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            title={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            className={clsx(
              'tactile-btn inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-[7px] border cursor-pointer shrink-0',
              muted
                ? 'bg-[#0B1220] border-white/[0.12] text-[#8FA0B9] hover:text-[#F1F5F9] hover:border-white/[0.24]'
                : 'bg-[#0D1626] border-white/[0.18] text-[#F1F5F9] hover:border-[#00E5FF]/55'
            )}
          >
            {muted ? (
              <VolumeX className="w-4 h-4" strokeWidth={1.9} />
            ) : (
              <Volume2 className="w-4 h-4 text-[#00E5FF]" strokeWidth={1.9} />
            )}
          </button>

          {/* Interactive Tour Replay Trigger */}
          <button
            type="button"
            onClick={() => {
              setSimMenuOpen(false);
              setWalletMenuOpen(false);
              onOpenTour();
            }}
            aria-label="Replay interactive tour"
            title="Replay interactive tour"
            data-testid="tour-replay-btn"
            className={clsx(
              'tactile-btn inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-[7px] border cursor-pointer shrink-0',
              tourOpen
                ? 'bg-[#00E5FF]/20 border-[#00E5FF]/65 text-[#7CF3FF] shadow-[0_0_16px_rgba(0,229,255,0.2)]'
                : 'bg-[#0D1626] border-white/[0.16] text-[#CBD5E1] hover:text-[#FFFFFF] hover:border-[#00E5FF]/55'
            )}
          >
            <Compass className="w-4 h-4" strokeWidth={1.9} />
          </button>

          {/* Proof & Wallet Cluster */}
          <div data-tour="wallet-proofs" className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Proof & Math Drawer Trigger */}
            <button
              type="button"
              onClick={onToggleDrawer}
              title="Protocol proof, pm-AMM curve & tx log (?)"
              className={clsx(
                'tactile-btn inline-flex items-center justify-center gap-1.5 h-8 px-2 sm:h-9 sm:px-2.5 py-1.5 rounded-[7px] border font-mono text-[12px] font-bold whitespace-nowrap cursor-pointer',
                drawerOpen
                  ? 'bg-[#00E5FF]/22 border-[#00E5FF]/70 text-[#FFFFFF] shadow-[0_0_18px_rgba(0,229,255,0.22)]'
                  : 'bg-[#00E5FF]/[0.09] border-[#00E5FF]/35 text-[#DFFAFF] hover:border-[#00E5FF]/65 hover:bg-[#00E5FF]/[0.16]'
              )}
            >
              <ShieldCheck className="w-4 h-4 text-[#00E5FF] shrink-0" strokeWidth={2} />
              <span className="hidden md:inline">pm-AMM</span>
              {onChain.confirmedDevnetTxCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[#3DF5B8]/22 border border-[#3DF5B8]/55 text-[#3DF5B8] text-[10.5px] font-extrabold tabular-nums leading-none">
                  {onChain.confirmedDevnetTxCount}
                </span>
              )}
            </button>

            {/* Wallet Pill + Popover */}
            <div ref={walletRef} className="relative">
              <button
                type="button"
                onClick={() => setWalletMenuOpen((v) => !v)}
                aria-expanded={walletMenuOpen}
                title={
                  liveOnChainActive
                    ? `LIVE ON-CHAIN SPL mUSDC: ${fmtUsd(wallet.activeUsdcBalance, 2)} · SIM Demo Credit: ${fmtUsd(wallet.simUsdcBalance, 2)} · Devnet SOL: ${wallet.solBalance.toFixed(4)}`
                    : `Cockpit Credit: ${fmtUsd(wallet.activeUsdcBalance, 2)} (instant split balance) · On-chain SPL mUSDC: ${fmtUsd(wallet.mUsdcBalance, 2)} · Devnet SOL: ${wallet.solBalance.toFixed(4)}`
                }
                className={clsx(
                  'tactile-btn inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-9 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-[7px] border font-mono text-[11px] sm:text-[12px] font-bold whitespace-nowrap cursor-pointer',
                walletMenuOpen
                  ? 'bg-[#142036] border-[#00E5FF]/70 text-[#FFFFFF] shadow-[0_0_20px_rgba(0,229,255,0.2)]'
                  : wallet.isDevnetReady
                    ? 'bg-[#0C1626] border-[#00E5FF]/45 text-[#F8FAFC] hover:border-[#00E5FF]/75 hover:bg-[#101D33] shadow-[0_0_16px_rgba(0,229,255,0.12)]'
                    : 'bg-[#17120A] border-[#F7D16C]/50 text-[#F8FAFC] hover:border-[#F7D16C]/80 hover:bg-[#1F180D] shadow-[0_0_16px_rgba(247,209,108,0.14)]'
              )}
            >
              <span
                className={clsx(
                  'w-2 h-2 rounded-full shrink-0',
                  wallet.isDevnetReady
                    ? 'bg-[#3DF5B8] shadow-[0_0_8px_#3DF5B8]'
                    : 'bg-[#F7D16C] shadow-[0_0_8px_#F7D16C]'
                )}
              />
              <span className="hidden xl:inline text-[11.5px] font-bold tracking-wide text-[#CBD5E1]">
                {wallet.kind === 'burner' ? (
                  <>
                    <span className="hidden min-[1400px]:inline">DEVNET </span>BURNER
                  </>
                ) : (
                  walletKindLabel
                )}
              </span>
              <span className="hidden xl:inline text-white/25">·</span>
              <span className="font-extrabold tabular-nums text-[#FFFFFF]">
                {wallet.activeUsdcBalance.toLocaleString('en-US', {
                  minimumFractionDigits: liveOnChainActive && hasCents ? 2 : 0,
                  maximumFractionDigits: liveOnChainActive ? 2 : 0,
                })}{' '}
                <span className="text-[#9BAAC2] font-semibold">{balanceUnit}</span>
              </span>
              <ChevronDown
                className={clsx(
                  'w-3.5 h-3.5 text-[#9BAAC2] transition-transform',
                  walletMenuOpen && 'rotate-180 text-[#00E5FF]'
                )}
                strokeWidth={2}
              />
            </button>

            {walletMenuOpen && (
              <div className="cockpit-glass-strong animate-modal-enter absolute right-0 top-full mt-2 w-[360px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-80px)] overflow-y-auto rift-scroll rounded-[10px] p-3.5 z-50 border-white/[0.16]">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.1]">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 p-1.5 rounded-[6px] bg-[#00E5FF]/12 border border-[#00E5FF]/30 shrink-0">
                      <Wallet className="w-4 h-4 text-[#00E5FF]" strokeWidth={2} />
                    </div>
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] font-bold tracking-wider text-[#B8C7DC] uppercase">
                        {walletKindLabel}
                      </div>
                      {wallet.publicKey ? (
                        <a
                          href={solscanAccountUrl(wallet.publicKey)}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${wallet.publicKey} on Solscan Devnet`}
                          className="inline-flex items-center gap-1.5 mt-1 px-2.5 py-1 rounded-[5px] bg-[#00E5FF]/12 border border-[#00E5FF]/35 hover:bg-[#00E5FF]/22 hover:border-[#00E5FF]/65 font-mono text-[12.5px] font-bold text-[#7CF3FF] hover:text-[#E2FDFF] tabular-nums whitespace-nowrap transition-colors"
                        >
                          <span>{shortHash(wallet.publicKey, 6, 6)}</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                        </a>
                      ) : (
                        <div className="mt-1 font-mono text-[12.5px] font-semibold text-[#9BAAC2]">
                          Not connected
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {wallet.publicKey && (
                      <button
                        type="button"
                        onClick={handleCopyAddress}
                        title="Copy address"
                        className="tactile-btn p-2 rounded-[6px] bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] text-[#F1F5F9] cursor-pointer"
                      >
                        {copied ? (
                          <Check className="w-3.5 h-3.5 text-[#3DF5B8]" strokeWidth={2.2} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.9} />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void actions.refreshBalances()}
                      title="Refresh Devnet balances"
                      className="tactile-btn p-2 rounded-[6px] bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] text-[#F1F5F9] cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.9} />
                    </button>
                  </div>
                </div>

                {/* Balances Grid */}
                <div className="grid grid-cols-2 gap-2.5 my-3">
                  <div className="px-3 py-2.5 rounded-[7px] bg-[#05080F] border border-white/[0.11]">
                    <div className="font-mono text-[10.5px] font-bold text-[#9BAAC2] uppercase tracking-wider">
                      Devnet SOL
                    </div>
                    <div className="mt-1 font-mono text-[15px] font-bold text-[#FFFFFF] tabular-nums">
                      {wallet.solBalance.toFixed(4)}
                    </div>
                  </div>
                  <div
                    className={clsx(
                      'px-2.5 py-2.5 rounded-[7px] border',
                      liveOnChainActive
                        ? 'bg-[#051015] border-[#3DF5B8]/40 shadow-[0_0_12px_rgba(61,245,184,0.08)]'
                        : 'bg-[#05080F] border-[#00E5FF]/22'
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] font-bold text-[#9BAAC2] uppercase tracking-wider whitespace-nowrap">
                        SPL mUSDC
                      </span>
                      {liveOnChainActive && (
                        <span className="px-1 py-[1px] rounded-[3px] bg-[#3DF5B8]/18 border border-[#3DF5B8]/45 font-mono text-[8px] font-extrabold text-[#3DF5B8] tracking-wide uppercase whitespace-nowrap leading-none">
                          LIVE ON-CHAIN
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[15px] font-bold text-[#00E5FF] tabular-nums">
                      {fmtUsd(wallet.mUsdcBalance, 2)}
                    </div>
                  </div>
                </div>

                <div
                  title={
                    liveOnChainActive
                      ? 'Persisted local demo balance used only in zero-SOL offline fallback (both LIVE ORACLE and TURBO 10× execute on real SPL mUSDC when funded).'
                      : 'Local cockpit credit used for instant 60fps splits. When funded with Devnet SOL + SPL mUSDC, actions also broadcast live on-chain Anchor transactions.'
                  }
                  className="flex items-center justify-between px-3 py-2 mb-3 rounded-[7px] bg-white/[0.04] border border-white/[0.09] font-mono text-[12px]"
                >
                  <span className="text-[#9BAAC2] font-semibold">
                    SIM Demo Credit
                  </span>
                  <span className="text-[#FFFFFF] font-bold tabular-nums">
                    {fmtUsd(wallet.simUsdcBalance, 2)}
                  </span>
                </div>

                {!wallet.isDevnetReady && (
                  <p className="mb-2.5 px-2.5 py-1.5 rounded-[6px] bg-[#F7D16C]/[0.08] border border-[#F7D16C]/30 font-mono text-[10.5px] leading-snug text-[#FCE9B1]">
                    Fund ≥0.015 Devnet SOL at{' '}
                    <a
                      href="https://faucet.solana.com"
                      target="_blank"
                      rel="noreferrer"
                      className="underline text-[#F7D16C] hover:text-[#FFFFFF]"
                    >
                      faucet.solana.com
                    </a>{' '}
                    for live tx gas
                  </p>
                )}

                {/* Faucet Drip */}
                <button
                  type="button"
                  disabled={wallet.faucetStatus === 'requesting'}
                  onClick={() => void actions.requestFaucetDrip()}
                  className={clsx(
                    'tactile-btn w-full h-10 px-3.5 rounded-[7px] inline-flex items-center justify-center gap-2 font-mono text-[12px] font-extrabold tracking-wide cursor-pointer whitespace-nowrap',
                    wallet.faucetStatus === 'requesting'
                      ? 'bg-[#00E5FF]/22 text-[#7CF3FF] border border-[#00E5FF]/40 cursor-wait'
                      : 'bg-[#00E5FF] text-[#05070B] hover:bg-[#47F0FF] shadow-[0_0_22px_rgba(0,229,255,0.3)]'
                  )}
                >
                  <Droplets className="w-4 h-4" strokeWidth={2.2} />
                  {wallet.faucetStatus === 'requesting'
                    ? 'REQUESTING DRIP...'
                    : 'DRIP 1,000 mUSDC + SOL'}
                </button>

                {wallet.faucetMessage && (
                  <p
                    className={clsx(
                      'mt-2 px-1 font-mono text-[11px] font-medium leading-snug',
                      wallet.faucetStatus === 'funded'
                        ? 'text-[#3DF5B8]'
                        : wallet.faucetStatus === 'rate_limited'
                          ? 'text-[#FF9B42]'
                          : 'text-[#B8C7DC]'
                    )}
                  >
                    {cleanCopy(wallet.faucetMessage)}
                  </p>
                )}

                {/* Recent Devnet Tx Hashes */}
                <div className="mt-3.5 pt-3 border-t border-white/[0.1] space-y-2">
                  <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] font-bold text-[#9BAAC2] uppercase tracking-[0.12em]">
                    <span>Recent Devnet Tx Hashes</span>
                    {recentDevnetTxs.length > 0 && (
                      <span className="text-[#3DF5B8] tabular-nums">
                        {recentDevnetTxs.length} live
                      </span>
                    )}
                  </div>
                  {recentDevnetTxs.length > 0 ? (
                    <div className="space-y-1.5">
                      {recentDevnetTxs.map((tx) => (
                        <div
                          key={tx.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[#05080F] border border-white/[0.1] font-mono text-[11.5px]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2 h-2 rounded-full bg-[#3DF5B8] shrink-0" />
                            <span className="text-[#E2E8F0] font-semibold truncate">
                              {cleanCopy(tx.label)}
                            </span>
                          </div>
                          <a
                            href={tx.solscanUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={`${cleanCopy(tx.label)} · ${new Date(tx.timestamp).toLocaleTimeString()} · Verify ${tx.signature} on Solscan Devnet`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#00E5FF]/12 border border-[#00E5FF]/35 hover:bg-[#00E5FF]/22 hover:border-[#00E5FF]/65 text-[#7CF3FF] hover:text-[#E2FDFF] font-bold tabular-nums whitespace-nowrap shrink-0 transition-colors"
                          >
                            <span>{shortHash(tx.signature!, 6, 4)}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                          </a>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] bg-[#05080F] border border-white/[0.1] font-mono text-[11.5px]">
                      <span className="text-[#CBD5E1] font-semibold truncate">
                        {onChain.isUserOwnedEpoch ? 'Active Round PDA' : 'Judging Epoch #1'}
                      </span>
                      <a
                        href={solscanAccountUrl(activeEpochPda)}
                        target="_blank"
                        rel="noreferrer"
                        title={`View ${onChain.isUserOwnedEpoch ? 'Active Round Epoch' : 'Judging Epoch #1'} PDA (${activeEpochPda}) on Solscan Devnet`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#00E5FF]/12 border border-[#00E5FF]/35 hover:bg-[#00E5FF]/22 hover:border-[#00E5FF]/65 text-[#7CF3FF] hover:text-[#E2FDFF] font-bold tabular-nums whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>{shortHash(activeEpochPda, 6, 4)}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                      </a>
                    </div>
                  )}
                </div>

                {/* Browser Wallet Connectors */}
                <div className="mt-3.5 pt-3 border-t border-white/[0.1] space-y-2">
                  <div className="font-mono text-[10.5px] font-bold text-[#9BAAC2] uppercase tracking-[0.12em]">
                    Switch Signer
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void actions.connectBrowserWallet('phantom')}
                      className={clsx(
                        'tactile-btn h-9 px-2.5 rounded-[6px] border font-mono text-[11.5px] font-bold whitespace-nowrap cursor-pointer',
                        wallet.kind === 'phantom'
                          ? 'bg-[#00E5FF]/18 border-[#00E5FF]/55 text-[#7CF3FF]'
                          : 'bg-[#0C1220] border-white/[0.13] text-[#F1F5F9] hover:border-white/[0.28]'
                      )}
                    >
                      Phantom{wallet.availableWallets.phantom ? '' : ' (install)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void actions.connectBrowserWallet('solflare')}
                      className={clsx(
                        'tactile-btn h-9 px-2.5 rounded-[6px] border font-mono text-[11.5px] font-bold whitespace-nowrap cursor-pointer',
                        wallet.kind === 'solflare'
                          ? 'bg-[#00E5FF]/18 border-[#00E5FF]/55 text-[#7CF3FF]'
                          : 'bg-[#0C1220] border-white/[0.13] text-[#F1F5F9] hover:border-white/[0.28]'
                      )}
                    >
                      Solflare{wallet.availableWallets.solflare ? '' : ' (install)'}
                    </button>
                  </div>
                  {wallet.kind !== 'burner' && (
                    <button
                      type="button"
                      onClick={() => void actions.switchToBurner()}
                      className="tactile-btn w-full h-8 rounded-[6px] border border-white/[0.12] bg-transparent hover:bg-white/[0.06] text-[#CBD5E1] hover:text-[#FFFFFF] font-mono text-[11px] font-semibold cursor-pointer"
                    >
                      Return to Zero-Popup Devnet Burner
                    </button>
                  )}
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
