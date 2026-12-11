import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Layers,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  VERIFIED_JUDGING_EPOCH_PDA,
  shortHash,
} from '@/lib/solana/verifiedProofs';
import {
  PRESET_STRATEGIES,
  solscanAccountUrl,
  type CorrelationMetrics,
  type EpochPhase,
  type PerpSide,
  type PresetStrategy,
  type RiftPoolState,
  type SchismActions,
  type TxReceipt,
  type WorldState,
} from '@/types/protocol';
import { cleanCopy, fmtFundingApr, fmtPrice, fmtSignedPct, fmtSignedUsd, fmtUsd } from './uiHelpers';

interface CommandDockProps {
  epochNumber: number;
  phase: EpochPhase;
  availableUsdc: number;
  solPrice: number;
  alpha: WorldState;
  omega: WorldState;
  rift: RiftPoolState;
  correlation: CorrelationMetrics;
  txReceipts: TxReceipt[];
  epochPda?: string | null;
  isUserOwnedEpoch?: boolean;
  lastPresetUsed: PresetStrategy | null;
  splitAmount: string;
  onSplitAmountChange: (val: string) => void;
  customPopoverOpen: boolean;
  onCustomPopoverChange: (open: boolean) => void;
  customAlphaSide: PerpSide;
  customAlphaLev: number;
  customOmegaSide: PerpSide;
  customOmegaLev: number;
  onCustomChange: (patch: {
    alphaSide?: PerpSide;
    alphaLev?: number;
    omegaSide?: PerpSide;
    omegaLev?: number;
  }) => void;
  onSoundClick?: () => void;
  actions: SchismActions;
}

const PRESET_ORDER: { id: PresetStrategy; key: string; shortNote: string }[] = [
  { id: 'BETA_RIDER', key: '1', shortNote: 'Follow BTC beta' },
  { id: 'DECOUPLE', key: '2', shortNote: 'Earn Δr_f spread' },
  { id: 'CHAOS_LONG', key: '3', shortNote: 'Asymmetric long' },
];

const QUICK_AMOUNTS = [25, 100, 250];

function getTxPillPrefix(tx: TxReceipt): string {
  if (tx.actionKind === 'faucet' || tx.program === 'faucet' || /faucet|drip/i.test(tx.label)) {
    return 'DRIP';
  }
  if (tx.actionKind === 'init_epoch' || /epoch init/i.test(tx.label)) return 'INIT';
  if (tx.actionKind === 'split' || /split/i.test(tx.label)) return 'SPLIT';
  if (tx.actionKind === 'merge' || /merge/i.test(tx.label)) return 'MERGE';
  if (
    tx.actionKind === 'open_perp' ||
    tx.actionKind === 'close_perp' ||
    /open|close|perp/i.test(tx.label)
  ) {
    return 'PERP';
  }
  if (tx.actionKind === 'siphon' || /siphon|teleport/i.test(tx.label)) return 'SIPHON';
  if (tx.actionKind === 'predict_swap' || tx.program === 'predict_pm_amm' || /predict/i.test(tx.label)) {
    return 'SWAP';
  }
  if (tx.actionKind === 'claim' || /claim/i.test(tx.label)) return 'CLAIM';
  if (tx.actionKind === 'collapse' || /collapse/i.test(tx.label)) return 'SETTLE';
  return 'DEVNET';
}

export function CommandDock({
  epochNumber,
  phase,
  availableUsdc,
  solPrice,
  alpha,
  omega,
  rift,
  correlation,
  txReceipts,
  epochPda,
  isUserOwnedEpoch,
  lastPresetUsed,
  splitAmount,
  onSplitAmountChange,
  customPopoverOpen,
  onCustomPopoverChange,
  customAlphaSide,
  customAlphaLev,
  customOmegaSide,
  customOmegaLev,
  onCustomChange,
  onSoundClick,
  actions,
}: CommandDockProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!customPopoverOpen) return;
    function handleOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onCustomPopoverChange(false);
      }
    }
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [customPopoverOpen, onCustomPopoverChange]);

  const parsedAmount = Number.parseFloat(splitAmount);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;
  const exceedsBalance = validAmount > availableUsdc + 0.001;
  const canSplit = phase === 'LIVE' && validAmount >= 1 && !exceedsBalance;
  const mergeableAmount = Math.min(alpha.freeMargin, omega.freeMargin);
  const canMerge = phase === 'LIVE' && mergeableAmount >= 1;

  const handleSplit = async () => {
    if (!canSplit) return;
    onSoundClick?.();
    setBusyAction('split');
    try {
      await actions.splitReality(validAmount);
    } finally {
      setBusyAction(null);
    }
  };

  const handleMerge = async () => {
    if (!canMerge) return;
    onSoundClick?.();
    setBusyAction('merge');
    try {
      await actions.mergeReality(mergeableAmount);
    } finally {
      setBusyAction(null);
    }
  };

  const handleNextEpoch = async () => {
    onSoundClick?.();
    setBusyAction('next_epoch');
    try {
      await actions.claimAndNextEpoch();
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreset = async (id: PresetStrategy) => {
    if (phase === 'COLLAPSING') return;
    onSoundClick?.();
    setBusyAction(id);
    try {
      const autoSplit = validAmount >= 5 ? Math.min(validAmount, availableUsdc || validAmount) : 100;
      await actions.applyPreset(id, autoSplit);
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunchCustom = async () => {
    if (phase === 'COLLAPSING') return;
    onSoundClick?.();
    setBusyAction('custom');
    try {
      if (phase === 'SETTLED') {
        await actions.claimAndNextEpoch();
      }
      const autoSplit = validAmount >= 5 ? Math.min(validAmount, availableUsdc || validAmount) : 100;
      await actions.launchCustomDual({
        alphaSide: customAlphaSide,
        alphaLeverage: customAlphaLev,
        omegaSide: customOmegaSide,
        omegaLeverage: customOmegaLev,
        autoSplitAmount: autoSplit,
      });
      onCustomPopoverChange(false);
    } finally {
      setBusyAction(null);
    }
  };

  const renderPositionRow = (world: WorldState) => {
    const isAlpha = world.id === 'ALPHA';
    const pos = world.userPos;
    const accentText = isAlpha ? 'text-[#00E5FF]' : 'text-[#FF2E7E]';
    const accentRail = isAlpha ? 'bg-[#00E5FF]' : 'bg-[#FF2E7E]';
    const sym = isAlpha ? 'α' : 'ω';

    if (!pos) {
      return (
        <div
          key={world.id}
          className="relative flex items-center justify-between gap-2 min-h-[46px] py-2 pl-3.5 pr-3 rounded-[7px] bg-[#0B111E] border border-white/[0.12] text-[12px]"
        >
          <span
            aria-hidden="true"
            className={clsx('absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r', accentRail, 'opacity-60')}
          />
          <div className="flex items-center gap-2 min-w-0">
            <span className={clsx('font-mono text-[12px] font-extrabold', accentText)}>
              {world.id}
            </span>
            <span className="font-mono text-[11.5px] text-[#9BAAC2] truncate">
              Idle · {world.freeMargin >= 1 ? `${world.freeMargin.toFixed(0)} ${sym} ready` : 'Pick a preset'}
            </span>
          </div>
          {world.freeMargin >= 1 && phase === 'LIVE' && (
            <button
              type="button"
              onClick={() => {
                onSoundClick?.();
                onCustomPopoverChange(true);
              }}
              className="tactile-btn px-2.5 py-1 rounded-[5px] border border-white/[0.18] bg-white/[0.06] hover:bg-white/[0.14] font-mono text-[11px] font-bold text-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              OPEN
            </button>
          )}
        </div>
      );
    }

    if (pos.liquidated) {
      const zeroLoss = pos.isZeroRealLossLikely;
      return (
        <div
          key={world.id}
          className={clsx(
            'relative flex items-center justify-between gap-2 min-h-[46px] py-2 pl-3.5 pr-3 rounded-[7px] border text-[12px]',
            zeroLoss
              ? 'bg-[#F7D16C]/[0.09] border-[#F7D16C]/45'
              : 'bg-[#FF2E7E]/[0.09] border-[#FF2E7E]/45'
          )}
        >
          <span
            aria-hidden="true"
            className={clsx(
              'absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r',
              zeroLoss ? 'bg-[#F7D16C]' : 'bg-[#FF2E7E]'
            )}
          />
          <div className="flex items-center gap-2 min-w-0 font-mono text-[12px] tabular-nums">
            <span className={clsx('font-extrabold', accentText)}>{sym}</span>
            <span className="text-[#A2B2C8] line-through font-semibold whitespace-nowrap">
              {pos.leverage}× {pos.side === 'LONG' ? 'L' : 'S'}
            </span>
            <span className="hidden xl:inline text-[11px] text-[#8FA0B9] whitespace-nowrap">
              @ {fmtPrice(pos.liquidatedPrice ?? pos.liqPrice)}
            </span>
          </div>
          <span
            className={clsx(
              'inline-flex items-center gap-1.5 px-2 py-1 rounded-[5px] font-mono text-[11px] font-extrabold tracking-wide whitespace-nowrap shrink-0',
              zeroLoss
                ? 'bg-[#F7D16C]/24 border border-[#F7D16C]/60 text-[#F7D16C] shadow-[0_0_12px_rgba(247,209,108,0.2)]'
                : 'bg-[#FF2E7E]/24 border border-[#FF2E7E]/60 text-[#FFC4DB]'
            )}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
            {zeroLoss ? '$0 LOSS' : 'LIQUIDATED'}
          </span>
        </div>
      );
    }

    const pnlPositive = pos.unrealizedPnl >= 0;
    const danger = pos.distanceToLiqPct < 4.5;

    return (
      <div
        key={world.id}
        className={clsx(
          'relative flex items-center justify-between gap-2 min-h-[46px] py-2 pl-3.5 pr-2.5 rounded-[7px] border transition-colors text-[12px]',
          danger
            ? 'bg-[#FF9B42]/[0.1] border-[#FF9B42]/55'
            : 'bg-[#0B1220] border-white/[0.14]'
        )}
      >
        <span
          aria-hidden="true"
          className={clsx('absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r', accentRail)}
        />
        {/* Side + Leverage */}
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[12px] tabular-nums">
          <span className={clsx('font-extrabold w-3.5', accentText)}>{sym}</span>
          <span
            className={clsx(
              'px-1.5 py-0.5 rounded-[4px] text-[11px] font-extrabold leading-none whitespace-nowrap',
              pos.side === 'LONG'
                ? 'bg-[#3DF5B8]/18 border border-[#3DF5B8]/35 text-[#3DF5B8]'
                : 'bg-[#FF2E7E]/22 border border-[#FF2E7E]/40 text-[#FFC4DB]'
            )}
          >
            {pos.leverage}×{pos.side === 'LONG' ? 'L' : 'S'}
          </span>
        </div>

        {/* Entry / Liq */}
        <div className="hidden sm:flex items-center gap-2 font-mono text-[10.5px] text-[#9BAAC2] tabular-nums min-w-0">
          <span className="whitespace-nowrap">
            E <span className="text-[#E2E8F0] font-semibold">{fmtPrice(pos.entryPrice)}</span>
          </span>
          <span className="whitespace-nowrap">
            L{' '}
            <span className={clsx(danger ? 'text-[#FF9B42] font-extrabold' : 'text-[#E2E8F0] font-semibold')}>
              {fmtPrice(pos.liqPrice)}
            </span>
          </span>
        </div>

        {/* Live Equity & PnL */}
        <div className="flex items-baseline gap-1.5 font-mono tabular-nums ml-auto shrink-0">
          <span className="text-[12.5px] font-extrabold text-[#FFFFFF] whitespace-nowrap">
            {fmtUsd(pos.equity, 1)}
          </span>
          <span
            className={clsx(
              'text-[12px] font-extrabold whitespace-nowrap',
              pnlPositive ? 'text-[#3DF5B8]' : 'text-[#FF2E7E]'
            )}
          >
            {fmtSignedUsd(pos.unrealizedPnl, 1)}{' '}
            <span className="hidden min-[1360px]:inline text-[11px] font-bold opacity-95">
              ({fmtSignedPct(pos.pnlPct, 0)})
            </span>
          </span>
        </div>

        {/* Close Position */}
        <button
          type="button"
          disabled={phase !== 'LIVE'}
          onClick={() => {
            onSoundClick?.();
            void actions.closePosition(world.id);
          }}
          className={clsx(
            'tactile-btn px-2.5 py-1 rounded-[5px] border border-white/[0.18] bg-white/[0.06]',
            'hover:bg-[#FF2E7E]/22 hover:border-[#FF2E7E]/55 hover:text-[#FFFFFF]',
            'font-mono text-[11px] font-bold text-[#E2E8F0] cursor-pointer whitespace-nowrap shrink-0',
            phase !== 'LIVE' && 'opacity-40 cursor-not-allowed'
          )}
        >
          CLOSE
        </button>
      </div>
    );
  };

  return (
    <footer
      aria-label="Trading command dock"
      className={clsx(
        'relative z-20 shrink-0 w-full bg-[#080C15] border-t border-white/[0.14]',
        'shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_-8px_28px_rgba(0,0,0,0.45)]'
      )}
    >
      <div className="w-full lg:h-[176px] grid grid-cols-1 lg:grid-cols-[minmax(300px,0.96fr)_minmax(420px,1.38fr)_minmax(380px,1.26fr)] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.1]">
        {/* COLUMN 1: SPLIT COLLATERAL (1 USDC ⇌ 1 α + 1 ω) */}
        <div
          data-tour="split-collateral"
          className="px-4 py-3 flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-[#00E5FF] shrink-0" strokeWidth={2} />
              <label
                htmlFor="split-collateral-input"
                className="font-sans text-[12px] font-bold tracking-wider text-[#F8FAFC] uppercase whitespace-nowrap"
              >
                Split Collateral
              </label>
            </div>
            <span className="font-mono text-[10.5px] font-semibold text-[#9BAAC2] whitespace-nowrap">
              1 USDC ⇌ 1 α + 1 ω
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div
              className={clsx(
                'relative flex-1 flex items-center h-10 rounded-[7px] bg-[#04070D] border px-2.5 transition-colors',
                exceedsBalance
                  ? 'border-[#FF2E7E]/75'
                  : 'border-white/[0.16] focus-within:border-[#00E5FF]/70'
              )}
            >
              <span className="font-mono text-[14px] font-bold text-[#9BAAC2] mr-1 select-none">$</span>
              <input
                id="split-collateral-input"
                type="number"
                min={1}
                max={Math.max(1, Math.floor(availableUsdc))}
                step={10}
                value={splitAmount}
                onChange={(e) => onSplitAmountChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (phase === 'SETTLED') {
                      void handleNextEpoch();
                    } else {
                      void handleSplit();
                    }
                  }
                }}
                aria-invalid={exceedsBalance}
                className="w-full bg-transparent font-mono text-[15px] font-bold text-[#FFFFFF] tabular-nums focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {QUICK_AMOUNTS.map((amt) => {
                const active = Math.abs(validAmount - amt) < 0.01;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => onSplitAmountChange(String(amt))}
                    className={clsx(
                      'tactile-btn h-10 px-2 xl:px-2.5 rounded-[6px] border font-mono text-[11.5px] xl:text-[12px] font-bold tabular-nums cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-[#152238] border-[#00E5FF]/65 text-[#FFFFFF] shadow-[0_0_12px_rgba(0,229,255,0.16)]'
                        : 'bg-[#0C1220] border-white/[0.13] text-[#B8C7DC] hover:text-[#FFFFFF] hover:border-white/[0.26]'
                    )}
                  >
                    ${amt}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  onSplitAmountChange(String(Math.max(0, Math.floor(availableUsdc))))
                }
                className="tactile-btn h-10 px-2 xl:px-2.5 rounded-[6px] border border-white/[0.13] bg-[#0C1220] hover:border-white/[0.26] font-mono text-[11.5px] xl:text-[12px] font-bold text-[#B8C7DC] hover:text-[#FFFFFF] cursor-pointer whitespace-nowrap"
              >
                MAX
              </button>
            </div>
          </div>

          {phase === 'SETTLED' ? (
            <button
              key="dock-start-next-epoch"
              type="button"
              disabled={busyAction === 'next_epoch'}
              onClick={() => void handleNextEpoch()}
              className={clsx(
                'tactile-btn animate-gold-glow w-full h-11 rounded-[7px] inline-flex items-center justify-center gap-2 font-mono text-[13px] font-extrabold tracking-wider uppercase whitespace-nowrap cursor-pointer',
                'bg-[#F7D16C] hover:bg-[#FBE08F] text-[#05070B]'
              )}
            >
              <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2.5} />
              {busyAction === 'next_epoch' ? 'STARTING EPOCH...' : 'START NEXT EPOCH'}
            </button>
          ) : (
            <button
              key="dock-split-reality"
              type="button"
              disabled={!canSplit || busyAction === 'split'}
              onClick={() => void handleSplit()}
              className={clsx(
                'tactile-btn w-full h-11 rounded-[7px] font-mono text-[13px] font-extrabold tracking-wider uppercase whitespace-nowrap',
                canSplit
                  ? 'bg-gradient-to-r from-[#F8FAFC] to-[#D8F9FF] hover:from-[#FFFFFF] hover:to-[#E9FCFF] text-[#05070B] shadow-[0_0_20px_rgba(0,229,255,0.24)] cursor-pointer'
                  : 'bg-white/[0.08] text-[#8FA0B9] border border-white/[0.12] cursor-not-allowed'
              )}
            >
              {busyAction === 'split'
                ? 'SPLITTING REALITY...'
                : exceedsBalance
                  ? 'INSUFFICIENT BALANCE'
                  : 'SPLIT REALITY'}
            </button>
          )}

          <div className="flex items-center justify-between gap-2 font-mono text-[12px] font-bold tabular-nums leading-none">
            <div className="flex items-center gap-1.5 min-w-0 truncate">
              <span className="text-[#8FA0B9] text-[11px]">FREE</span>
              <span className="text-[#00E5FF] font-bold">
                α {fmtUsd(alpha.freeMargin, 2)}
              </span>
              <span className="text-white/25">|</span>
              <span className="text-[#FF2E7E] font-bold">
                ω {fmtUsd(omega.freeMargin, 2)}
              </span>
            </div>
            <button
              type="button"
              disabled={!canMerge || busyAction === 'merge'}
              onClick={() => void handleMerge()}
              className={clsx(
                'font-mono text-[11.5px] font-bold underline underline-offset-2 whitespace-nowrap shrink-0',
                canMerge
                  ? 'text-[#E2E8F0] hover:text-[#00E5FF] cursor-pointer'
                  : 'text-[#596A84] cursor-not-allowed no-underline'
              )}
            >
              Merge
            </button>
          </div>
        </div>

        {/* COLUMN 2: STRATEGY PRESETS & CUSTOM DUAL SLIDERS */}
        <div
          ref={popoverRef}
          data-tour="presets"
          className="relative px-4 py-3 flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-sans text-[12px] font-bold tracking-wider text-[#F8FAFC] uppercase whitespace-nowrap">
                Dual-Reality Presets
              </span>
              <span className="hidden xl:inline font-mono text-[10.5px] text-[#8FA0B9] whitespace-nowrap">
                {phase === 'SETTLED' ? 'Click any card to start next epoch' : 'Auto-splits if free = $0'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => onCustomPopoverChange(!customPopoverOpen)}
              aria-expanded={customPopoverOpen}
              className={clsx(
                'tactile-btn inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] border font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap',
                customPopoverOpen
                  ? 'bg-[#00E5FF]/20 border-[#00E5FF]/65 text-[#7CF3FF]'
                  : 'bg-[#0E1626] border-white/20 text-[#E2E8F0] hover:border-[#00E5FF]/55 hover:text-[#FFFFFF]'
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={2} />
              CUSTOM
            </button>
          </div>

          {/* 3 Side-by-Side Tactile Strategy Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1">
            {PRESET_ORDER.map(({ id, key, shortNote }) => {
              const cfg = PRESET_STRATEGIES[id];
              const isSelected =
                lastPresetUsed === id &&
                Boolean(alpha.userPos || omega.userPos);
              const isBusy = busyAction === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={phase === 'COLLAPSING' || isBusy}
                  onClick={() => void handlePreset(id)}
                  className={clsx(
                    'tactile-btn group relative flex flex-col justify-between text-left p-3 rounded-[8px] border cursor-pointer overflow-hidden',
                    isSelected
                      ? 'bg-[#101B2E] border-[#00E5FF]/70 shadow-[0_0_18px_rgba(0,229,255,0.16),inset_0_1px_0_rgba(0,229,255,0.3)]'
                      : 'bg-[#0C1220] border-white/[0.14] hover:bg-[#101A2E] hover:border-[#00E5FF]/55',
                    phase === 'COLLAPSING' && 'opacity-45 cursor-not-allowed'
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5 w-full">
                    <span className="font-sans text-[13px] font-extrabold tracking-[0.03em] text-[#FFFFFF] whitespace-nowrap">
                      {cfg.name}
                    </span>
                    <kbd className="px-1.5 py-0.5 rounded-[4px] bg-[#05080F] border border-white/[0.22] font-mono text-[10px] font-bold text-[#CBD5E1] leading-none">
                      {key}
                    </kbd>
                  </div>

                  {/* Dual World Directional Vectors */}
                  <div className="my-1.5 space-y-1 font-mono text-[11.5px] font-bold tabular-nums w-full">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#00E5FF] font-bold">
                        α {cfg.alpha.leverage}× {cfg.alpha.side}
                      </span>
                      {cfg.alpha.side === 'LONG' ? (
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#3DF5B8]" strokeWidth={2.4} />
                      ) : (
                        <ArrowDownRight className="w-3.5 h-3.5 text-[#FF9B42]" strokeWidth={2.4} />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#FF2E7E] font-bold">
                        ω {cfg.omega.leverage}× {cfg.omega.side}
                      </span>
                      {cfg.omega.side === 'LONG' ? (
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#3DF5B8]" strokeWidth={2.4} />
                      ) : (
                        <ArrowDownRight className="w-3.5 h-3.5 text-[#FF2E7E]" strokeWidth={2.4} />
                      )}
                    </div>
                  </div>

                  <div
                    className={clsx(
                      'font-mono text-[10.5px] font-semibold truncate w-full',
                      phase === 'SETTLED'
                        ? 'text-[#F7D16C]'
                        : 'text-[#9BAAC2] group-hover:text-[#E2E8F0]'
                    )}
                  >
                    {isBusy
                      ? 'Launching...'
                      : phase === 'SETTLED'
                        ? '↻ Launch new epoch'
                        : shortNote}
                  </div>
                </button>
              );
            })}
          </div>

          {/* CUSTOM DUAL PERP UPWARD POPOVER */}
          {customPopoverOpen && (
            <div className="cockpit-glass-strong animate-modal-enter absolute left-3 right-3 bottom-full mb-2.5 rounded-[10px] p-3.5 z-40">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                <div>
                  <h3 className="font-sans text-[12px] font-bold tracking-wide text-[#F1F5F9] uppercase">
                    Custom Conditional Dual Perps
                  </h3>
                  <p className="font-mono text-[9.5px] text-[#8FA0B9]">
                    Independent direction &amp; leverage inside each isolated timeline
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onCustomPopoverChange(false)}
                  aria-label="Close custom builder"
                  className="tactile-btn p-1 rounded-[4px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-3">
                {/* ALPHA CONFIG */}
                <div className="p-2.5 rounded-[6px] bg-[#05080F] border border-[#00E5FF]/25 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10.5px] font-bold text-[#00E5FF]">
                      ALPHA (αUSDC)
                    </span>
                    <span className="font-mono text-[12px] font-bold text-[#F1F5F9] tabular-nums">
                      {customAlphaLev}×
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[5px] bg-[#090E18] border border-white/[0.07]">
                    {(['LONG', 'SHORT'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => onCustomChange({ alphaSide: side })}
                        className={clsx(
                          'tactile-btn py-1 rounded-[4px] font-mono text-[10px] font-bold cursor-pointer',
                          customAlphaSide === side
                            ? side === 'LONG'
                              ? 'bg-[#3DF5B8]/20 text-[#3DF5B8]'
                              : 'bg-[#FF2E7E]/22 text-[#FFC4DB]'
                            : 'text-[#8FA0B9] hover:text-[#F1F5F9]'
                        )}
                      >
                        {side}
                      </button>
                    ))}
                  </div>
                  <div>
                    <label
                      htmlFor="alpha-lev-slider"
                      className="flex justify-between font-mono text-[9px] text-[#8FA0B9] mb-1"
                    >
                      <span>Leverage</span>
                      <span>1× - 50×</span>
                    </label>
                    <input
                      id="alpha-lev-slider"
                      type="range"
                      min={1}
                      max={50}
                      value={customAlphaLev}
                      onChange={(e) =>
                        onCustomChange({ alphaLev: Number(e.target.value) })
                      }
                      style={
                        {
                          '--slider-accent': '#00E5FF',
                          background: `linear-gradient(to right, #00E5FF ${((customAlphaLev - 1) / 49) * 100}%, rgba(255,255,255,0.1) ${((customAlphaLev - 1) / 49) * 100}%)`,
                        } as React.CSSProperties
                      }
                      className="rift-slider w-full"
                    />
                  </div>
                </div>

                {/* OMEGA CONFIG */}
                <div className="p-2.5 rounded-[6px] bg-[#05080F] border border-[#FF2E7E]/25 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10.5px] font-bold text-[#FF2E7E]">
                      OMEGA (ωUSDC)
                    </span>
                    <span className="font-mono text-[12px] font-bold text-[#F1F5F9] tabular-nums">
                      {customOmegaLev}×
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[5px] bg-[#090E18] border border-white/[0.07]">
                    {(['LONG', 'SHORT'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => onCustomChange({ omegaSide: side })}
                        className={clsx(
                          'tactile-btn py-1 rounded-[4px] font-mono text-[10px] font-bold cursor-pointer',
                          customOmegaSide === side
                            ? side === 'LONG'
                              ? 'bg-[#3DF5B8]/20 text-[#3DF5B8]'
                              : 'bg-[#FF2E7E]/22 text-[#FFC4DB]'
                            : 'text-[#8FA0B9] hover:text-[#F1F5F9]'
                        )}
                      >
                        {side}
                      </button>
                    ))}
                  </div>
                  <div>
                    <label
                      htmlFor="omega-lev-slider"
                      className="flex justify-between font-mono text-[9px] text-[#8FA0B9] mb-1"
                    >
                      <span>Leverage</span>
                      <span>1× - 50×</span>
                    </label>
                    <input
                      id="omega-lev-slider"
                      type="range"
                      min={1}
                      max={50}
                      value={customOmegaLev}
                      onChange={(e) =>
                        onCustomChange({ omegaLev: Number(e.target.value) })
                      }
                      style={
                        {
                          '--slider-accent': '#FF2E7E',
                          background: `linear-gradient(to right, #FF2E7E ${((customOmegaLev - 1) / 49) * 100}%, rgba(255,255,255,0.1) ${((customOmegaLev - 1) / 49) * 100}%)`,
                        } as React.CSSProperties
                      }
                      className="rift-slider w-full"
                    />
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={phase === 'COLLAPSING' || busyAction === 'custom'}
                onClick={() => void handleLaunchCustom()}
                className="tactile-btn w-full h-10 rounded-[7px] bg-[#00E5FF] hover:bg-[#3BEBFF] text-[#05070B] font-mono text-[12px] font-extrabold tracking-[0.07em] uppercase cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'custom'
                  ? 'LAUNCHING...'
                  : phase === 'SETTLED'
                    ? 'START NEXT EPOCH & LAUNCH'
                    : 'LAUNCH DUAL PERPS'}
              </button>
            </div>
          )}
        </div>

        {/* COLUMN 3: ACTIVE REALITY POSITIONS & Δr_f PULSE */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-1.5">
          {(() => {
            const isFaucetTx = (tx: TxReceipt) =>
              tx.actionKind === 'faucet' || tx.program === 'faucet' || /faucet|drip/i.test(tx.label);
            const isConfirmedDevnet = (tx: TxReceipt) =>
              tx.mode === 'devnet' &&
              tx.status === 'confirmed' &&
              Boolean(tx.signature) &&
              Boolean(tx.solscanUrl);
            const latestEpochTradeTx = txReceipts.find(
              (tx) =>
                isConfirmedDevnet(tx) &&
                !tx.fromPriorSession &&
                !isFaucetTx(tx) &&
                tx.epochNumber === epochNumber
            );
            const latestPriorOrDripTx = latestEpochTradeTx
              ? undefined
              : txReceipts.find(
                  (tx) =>
                    isConfirmedDevnet(tx) &&
                    (tx.fromPriorSession || tx.epochNumber === 0 || isFaucetTx(tx))
                );
            const pillTx = latestEpochTradeTx ?? latestPriorOrDripTx;
            const pillIsFaucet = Boolean(pillTx && isFaucetTx(pillTx));
            const pillPrefix = pillTx ? getTxPillPrefix(pillTx) : null;
            const pillTime = pillTx
              ? new Date(pillTx.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })
              : '';
            const activeEpochPda = epochPda ?? VERIFIED_JUDGING_EPOCH_PDA;
            return (
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="font-sans text-[12px] font-bold tracking-wider text-[#F8FAFC] uppercase whitespace-nowrap shrink-0">
                  Active Positions
                </span>
                <div className="flex items-center gap-2 min-w-0 shrink-0">
                  {pillTx && pillTx.signature && pillTx.solscanUrl && pillPrefix ? (
                    <a
                      href={pillTx.solscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={
                        latestEpochTradeTx
                          ? `Epoch #${epochNumber} confirmed Devnet tx: ${cleanCopy(pillTx.label)} (${cleanCopy(pillTx.detail)}) · ${pillTime} · ${pillTx.signature}`
                          : pillIsFaucet
                            ? `Wallet faucet drip tx (not a trade): ${cleanCopy(pillTx.label)} (${cleanCopy(pillTx.detail)}) · ${pillTime} · ${pillTx.signature}`
                            : `Prior-session wallet Devnet tx: ${cleanCopy(pillTx.label)} (${cleanCopy(pillTx.detail)}) · ${pillTime} · ${pillTx.signature}`
                      }
                      className={clsx(
                        'inline-flex items-center gap-1.5 h-6 px-2.5 rounded-[5px] border font-mono text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0 transition-colors',
                        latestEpochTradeTx
                          ? 'border-[#3DF5B8]/55 bg-[#3DF5B8]/14 hover:bg-[#3DF5B8]/24 hover:border-[#3DF5B8]/80 text-[#7FFAD0] hover:text-[#FFFFFF]'
                          : 'border-[#00E5FF]/45 bg-[#00E5FF]/12 hover:bg-[#00E5FF]/22 hover:border-[#00E5FF]/75 text-[#7CF3FF] hover:text-[#E2FDFF]'
                      )}
                    >
                      <span
                        className={clsx(
                          'w-1.5 h-1.5 rounded-full shrink-0',
                          latestEpochTradeTx ? 'bg-[#3DF5B8] animate-pulse' : 'bg-[#00E5FF]'
                        )}
                      />
                      <span>
                        {pillPrefix} {shortHash(pillTx.signature, 6, 4)}
                      </span>
                      <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                    </a>
                  ) : (
                    <a
                      href={solscanAccountUrl(activeEpochPda)}
                      target="_blank"
                      rel="noreferrer"
                      title={
                        isUserOwnedEpoch
                          ? `Active Round Epoch PDA (${activeEpochPda})`
                          : `Active Devnet Judging Epoch #1 PDA (${activeEpochPda})`
                      }
                      className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-[5px] border border-[#00E5FF]/45 bg-[#00E5FF]/14 hover:bg-[#00E5FF]/24 hover:border-[#00E5FF]/75 font-mono text-[11px] font-bold text-[#7CF3FF] hover:text-[#E2FDFF] tabular-nums whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#00E5FF] shrink-0" />
                      <span>
                        {isUserOwnedEpoch ? 'ROUND' : 'EP#1'} {shortHash(activeEpochPda, 6, 4)}
                      </span>
                      <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                    </a>
                  )}
                  <span className="font-mono text-[13px] font-bold text-[#A2B2C8] tabular-nums whitespace-nowrap shrink-0">
                    SOL <strong className="text-[#FFFFFF] font-extrabold">{fmtPrice(solPrice)}</strong>
                  </span>
                </div>
              </div>
            );
          })()}

          <div className="space-y-1.5">
            {renderPositionRow(alpha)}
            {renderPositionRow(omega)}
          </div>

          {/* Bottom Telemetry Hairline */}
          <div className="flex items-center justify-between gap-2 pt-0.5 font-mono text-[11px] font-semibold text-[#A2B2C8] tabular-nums leading-none whitespace-nowrap overflow-hidden">
            <div className="flex items-center gap-2 min-w-0">
              <span>
                Δr_f{' '}
                <strong
                  className={clsx(
                    'font-bold',
                    correlation.fundingSpreadApr >= 0 ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'
                  )}
                >
                  {fmtFundingApr(correlation.fundingSpreadApr)}
                </strong>
              </span>
              <span className="text-white/25">·</span>
              <span>
                ρ{' '}
                <strong className="text-[#FFFFFF] font-bold">
                  {correlation.impliedCorr >= 0 ? '+' : ''}
                  {correlation.impliedCorr.toFixed(2)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span>
                LVR Saved{' '}
                <strong className="text-[#3DF5B8] font-bold">
                  {fmtUsd(rift.lvrSavedUsd, 2)}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
