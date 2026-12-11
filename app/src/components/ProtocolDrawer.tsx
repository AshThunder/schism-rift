import { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  solscanAccountUrl,
  type CorrelationMetrics,
  type OnChainStatus,
  type RiftPoolState,
  type SchismActions,
  type SolvencyProof,
  type TxReceipt,
} from '@/types/protocol';
import {
  generateCpmmComparisonPoints,
  generateCurvePoints,
} from '@/lib/math/pmAmm';
import {
  VERIFIED_DEVNET_PROOFS,
  VERIFIED_JUDGING_EPOCH_PDA,
  shortHash,
} from '@/lib/solana/verifiedProofs';
import {
  cleanCopy,
  copyText,
  fmtCompactUsd,
  fmtFundingApr,
  fmtTimeAgo,
  fmtUsd,
} from './uiHelpers';

interface ProtocolDrawerProps {
  open: boolean;
  onClose: () => void;
  rift: RiftPoolState;
  correlation: CorrelationMetrics;
  solvency: SolvencyProof;
  onChain: OnChainStatus;
  txReceipts: TxReceipt[];
  nowMs: number;
  actions: SchismActions;
}

const SVG_W = 420;
const SVG_H = 186;
const PAD_L = 42;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

export function ProtocolDrawer({
  open,
  onClose,
  rift,
  correlation,
  solvency,
  onChain,
  txReceipts,
  nowMs,
  actions,
}: ProtocolDrawerProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [refreshingPredict, setRefreshingPredict] = useState(false);

  const curveData = useMemo(() => {
    const l0 = Math.max(100, rift.l0);
    const lEff = Math.max(20, Math.min(l0, rift.lEff));
    const ghost = generateCurvePoints(l0, 60);
    const active = generateCurvePoints(lEff, 60);

    let maxCoord = Math.max(rift.reserveAlpha, rift.reserveOmega, l0 * 0.65);
    for (const pt of ghost) {
      if (pt.x > maxCoord) maxCoord = pt.x;
      if (pt.y > maxCoord) maxCoord = pt.y;
    }
    maxCoord = maxCoord * 1.08;

    const cpmm = generateCpmmComparisonPoints(l0, maxCoord, 42).filter(
      (p) => p.x <= maxCoord && p.y <= maxCoord
    );

    const toSvgX = (x: number) => PAD_L + (Math.min(x, maxCoord) / maxCoord) * PLOT_W;
    const toSvgY = (y: number) => PAD_T + PLOT_H - (Math.min(y, maxCoord) / maxCoord) * PLOT_H;

    const toPath = (pts: { x: number; y: number }[]) =>
      pts
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toSvgX(p.x).toFixed(1)} ${toSvgY(p.y).toFixed(1)}`)
        .join(' ');

    return {
      ghost,
      active,
      cpmmPath: toPath(cpmm),
      ghostPath: toPath(ghost),
      activePath: toPath(active),
      maxCoord,
      spotX: toSvgX(rift.reserveAlpha),
      spotY: toSvgY(rift.reserveOmega),
      toSvgX,
      toSvgY,
    };
  }, [rift.l0, rift.lEff, rift.reserveAlpha, rift.reserveOmega]);

  if (!open) return null;

  const hoveredPoint =
    hoverIdx !== null ? curveData.active[hoverIdx] ?? null : null;

  const handleSvgMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * SVG_W;
    let bestIdx = 0;
    let bestDist = Infinity;
    curveData.active.forEach((pt, idx) => {
      const dist = Math.abs(curveData.toSvgX(pt.x) - relX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    setHoverIdx(bestIdx);
  };

  const handleCopy = async (key: string) => {
    const ok = await copyText(key);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    }
  };

  const handleRefreshPredict = async () => {
    setRefreshingPredict(true);
    try {
      await actions.refreshPredictMarkets();
    } finally {
      setRefreshingPredict(false);
    }
  };

  const renderAddressRow = (label: string, address: string, badge?: string) => (
    <div
      key={label}
      className="flex items-center justify-between gap-2 py-1.5 font-mono text-[10.5px]"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-[#9BAAC2] truncate">{label}</span>
        {badge && (
          <span className="px-1 py-[1px] rounded-[3px] bg-[#3DF5B8]/15 text-[#3DF5B8] text-[8.5px] font-bold uppercase shrink-0">
            {badge}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <a
          href={solscanAccountUrl(address)}
          target="_blank"
          rel="noreferrer"
          title={`Open ${label} (${address}) on Solscan Devnet`}
          className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-[4px] bg-[#00E5FF]/[0.06] border border-[#00E5FF]/20 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/50 tabular-nums whitespace-nowrap transition-colors"
        >
          <span>{shortHash(address, 6, 5)}</span>
          <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={2} />
        </a>
        <button
          type="button"
          onClick={() => void handleCopy(address)}
          title={`Copy ${label}`}
          className="p-1 rounded-[3px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
        >
          {copiedKey === address ? (
            <Check className="w-3 h-3 text-[#3DF5B8]" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      {/* Backdrop scrim */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-[#05070B]/58 backdrop-blur-[2px]"
      />

      {/* Drawer panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Protocol Proof, pm-AMM Curve and Transaction Log"
        className="cockpit-glass-strong animate-drawer-enter relative z-10 w-full max-w-[492px] h-full flex flex-col border-l border-white/[0.12]"
      >
        {/* Sticky Header */}
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#060911]/90">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[#00E5FF] shrink-0" strokeWidth={1.8} />
            <div className="min-w-0">
              <h2 className="font-sans text-[13px] font-bold tracking-[0.05em] text-[#F1F5F9] uppercase truncate">
                Protocol Proof &amp; Dynamic pm-AMM
              </h2>
              <p className="font-mono text-[9.5px] text-[#8FA0B9] truncate">
                Solana Devnet · {onChain.rpcLatencyMs !== null ? `${onChain.rpcLatencyMs}ms RPC` : 'Live RPC'} · {onChain.confirmedDevnetTxCount} verified tx
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-[3px] bg-white/[0.06] border border-white/[0.1] font-mono text-[9px] text-[#8FA0B9]">
              ESC
            </kbd>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close protocol drawer"
              className="tactile-btn p-1.5 rounded-[5px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Scrollable Content (All 4 Core Proof Modules Visible Together) */}
        <div className="rift-scroll flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* 1. INTERACTIVE PARADIGM DYNAMIC PM-AMM SVG CURVE */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-sans text-[11px] font-bold tracking-[0.06em] text-[#F1F5F9] uppercase">
                Live Gaussian pm-AMM Curve
              </span>
              <span className="font-mono text-[10px] text-[#00E5FF] tabular-nums">
                L_eff {Math.round(rift.lEff)} / L_0 {Math.round(rift.l0)} ({Math.round(rift.lEffRatio * 100)}%)
              </span>
            </div>

            <div className="rounded-[8px] bg-[#04070D] border border-white/[0.09] p-2">
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="w-full h-auto block select-none cursor-crosshair"
                onMouseMove={handleSvgMove}
                onMouseLeave={() => setHoverIdx(null)}
                role="img"
                aria-label="Dynamic pm-AMM Gaussian invariant curve"
              >
                <defs>
                  <linearGradient id="pmamm-curve-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#00E5FF" />
                    <stop offset="50%" stopColor="#F7D16C" />
                    <stop offset="100%" stopColor="#FF2E7E" />
                  </linearGradient>
                </defs>

                {/* Subtle Grid Lines */}
                {[0.25, 0.5, 0.75, 1].map((frac) => {
                  const gx = PAD_L + PLOT_W * frac;
                  const gy = PAD_T + PLOT_H * (1 - frac);
                  return (
                    <g key={frac}>
                      <line
                        x1={gx}
                        y1={PAD_T}
                        x2={gx}
                        y2={PAD_T + PLOT_H}
                        stroke="rgba(255,255,255,0.05)"
                        strokeWidth={1}
                      />
                      <line
                        x1={PAD_L}
                        y1={gy}
                        x2={PAD_L + PLOT_W}
                        y2={gy}
                        stroke="rgba(255,255,255,0.05)"
                        strokeWidth={1}
                      />
                    </g>
                  );
                })}

                {/* Axes */}
                <line
                  x1={PAD_L}
                  y1={PAD_T}
                  x2={PAD_L}
                  y2={PAD_T + PLOT_H}
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth={1}
                />
                <line
                  x1={PAD_L}
                  y1={PAD_T + PLOT_H}
                  x2={PAD_L + PLOT_W}
                  y2={PAD_T + PLOT_H}
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth={1}
                />

                {/* 50/50 Equilibrium Diagonal */}
                <line
                  x1={PAD_L}
                  y1={PAD_T + PLOT_H}
                  x2={PAD_L + PLOT_W * 0.85}
                  y2={PAD_T + PLOT_H * 0.15}
                  stroke="rgba(255,255,255,0.09)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />

                {/* Static CPMM (x*y=k) comparison curve */}
                {curveData.cpmmPath && (
                  <path
                    d={curveData.cpmmPath}
                    fill="none"
                    stroke="rgba(255,155,66,0.28)"
                    strokeWidth={1.1}
                    strokeDasharray="2 3"
                  />
                )}

                {/* Ghost Initial L_0 Envelope */}
                <path
                  d={curveData.ghostPath}
                  fill="none"
                  stroke="rgba(143,160,185,0.38)"
                  strokeWidth={1.3}
                  strokeDasharray="4 3"
                />

                {/* Active Shrinking L_eff Curve */}
                <path
                  d={curveData.activePath}
                  fill="none"
                  stroke="url(#pmamm-curve-grad)"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                />

                {/* Spot Crosshair & Dot */}
                <line
                  x1={curveData.spotX}
                  y1={PAD_T}
                  x2={curveData.spotX}
                  y2={PAD_T + PLOT_H}
                  stroke="rgba(0,229,255,0.22)"
                  strokeDasharray="2 2"
                />
                <line
                  x1={PAD_L}
                  y1={curveData.spotY}
                  x2={PAD_L + PLOT_W}
                  y2={curveData.spotY}
                  stroke="rgba(255,46,126,0.22)"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={curveData.spotX}
                  cy={curveData.spotY}
                  r={7}
                  fill="rgba(247,209,108,0.22)"
                />
                <circle
                  cx={curveData.spotX}
                  cy={curveData.spotY}
                  r={3.5}
                  fill="#F7D16C"
                  stroke="#05070B"
                  strokeWidth={1.2}
                />

                {/* Hover Scrub Indicator */}
                {hoveredPoint && (
                  <circle
                    cx={curveData.toSvgX(hoveredPoint.x)}
                    cy={curveData.toSvgY(hoveredPoint.y)}
                    r={3.5}
                    fill="#F1F5F9"
                    stroke="#00E5FF"
                    strokeWidth={1.5}
                  />
                )}

                {/* Axis Labels */}
                <text
                  x={PAD_L + PLOT_W / 2}
                  y={SVG_H - 6}
                  textAnchor="middle"
                  fill="#00E5FF"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  x · Reserve αUSDC ({fmtCompactUsd(rift.reserveAlpha)})
                </text>
                <text
                  x={12}
                  y={PAD_T + PLOT_H / 2}
                  textAnchor="middle"
                  fill="#FF2E7E"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                  transform={`rotate(-90 12 ${PAD_T + PLOT_H / 2})`}
                >
                  y · ωUSDC ({fmtCompactUsd(rift.reserveOmega)})
                </text>

                {/* Legend */}
                <g transform={`translate(${PAD_L + PLOT_W - 210}, ${PAD_T + 7})`}>
                  <line x1={0} y1={4} x2={12} y2={4} stroke="rgba(255,155,66,0.55)" strokeDasharray="2 2" strokeWidth={1.2} />
                  <text x={15} y={7} fill="#9BAAC2" fontSize="8" fontFamily="JetBrains Mono, monospace">
                    CPMM
                  </text>
                  <line x1={52} y1={4} x2={64} y2={4} stroke="rgba(143,160,185,0.65)" strokeDasharray="3 2" strokeWidth={1.3} />
                  <text x={67} y={7} fill="#9BAAC2" fontSize="8" fontFamily="JetBrains Mono, monospace">
                    L_0
                  </text>
                  <line x1={96} y1={4} x2={110} y2={4} stroke="#00E5FF" strokeWidth={2.2} />
                  <text x={114} y={7} fill="#F1F5F9" fontSize="8" fontFamily="JetBrains Mono, monospace">
                    L_0√(T-t)
                  </text>
                </g>
              </svg>

              <div className="mt-1.5 pt-1.5 border-t border-white/[0.06] flex items-center justify-between gap-2 px-1 font-mono text-[9.5px] tabular-nums">
                <span className="text-[#CBD5E1]">
                  (y - x)Φ(z) + L_eff φ(z) - y = 0
                </span>
                <span className="text-[#F7D16C] font-semibold">
                  {hoveredPoint
                    ? `Scrub P_α ${(hoveredPoint.pAlpha * 100).toFixed(1)}%`
                    : `Spot P_α ${(rift.pAlpha * 100).toFixed(1)}%`}
                </span>
              </div>
            </div>
          </section>

          {/* 2. IMPLIED CORRELATION & SOLVENCY CONSERVATION PROOF */}
          <section className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-[8px] bg-[#060A13] border border-white/[0.08]">
              <div className="flex items-center gap-1.5 font-mono text-[9.5px] text-[#8FA0B9] uppercase tracking-wider">
                <Activity className="w-3 h-3 text-[#00E5FF]" />
                Δr_f Correlation
              </div>
              <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                <span className="text-[16px] font-bold text-[#F1F5F9]">
                  ρ {correlation.impliedCorr >= 0 ? '+' : ''}
                  {correlation.impliedCorr.toFixed(2)}
                </span>
                <span
                  className={clsx(
                    'text-[10.5px] font-semibold',
                    correlation.fundingSpreadApr >= 0 ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'
                  )}
                >
                  {fmtFundingApr(correlation.fundingSpreadApr)}
                </span>
              </div>
              <div className="mt-1 font-mono text-[9px] text-[#8FA0B9]">
                Δr_f = r_(f,α) - r_(f,ω) · {correlation.regimeLabel}
              </div>
            </div>

            <div className="p-2.5 rounded-[8px] bg-[#060A13] border border-white/[0.08]">
              <div className="flex items-center justify-between font-mono text-[9.5px] uppercase tracking-wider">
                <span className="text-[#8FA0B9]">Solvency Proof</span>
                <span
                  className={clsx(
                    'inline-flex items-center gap-0.5 font-bold',
                    solvency.isSolvent ? 'text-[#3DF5B8]' : 'text-[#FF2E7E]'
                  )}
                >
                  <CheckCircle2 className="w-2.5 h-2.5" />
                  {solvency.isSolvent ? 'EXACT' : 'CHECK'}
                </span>
              </div>
              <div className="mt-1 font-mono text-[13px] font-bold text-[#F1F5F9] tabular-nums">
                M = {fmtCompactUsd(solvency.totalSplitUsdc)}
              </div>
              <div className="mt-1 font-mono text-[9px] text-[#8FA0B9] tabular-nums">
                α {fmtCompactUsd(solvency.alphaBackingUsdc)}{' '}
                {Math.abs(solvency.alphaBackingUsdc - solvency.omegaBackingUsdc) < 0.05 ? '=' : '·'}{' '}
                ω {fmtCompactUsd(solvency.omegaBackingUsdc)} · |f|{' '}
                {solvency.riftInvariantResidual.toExponential(1)}
              </div>
            </div>
          </section>

          {/* 3. VERIFIED ON-CHAIN CONTRACTS & PYTH FEEDS */}
          <section className="p-3 rounded-[8px] bg-[#060A13] border border-white/[0.08]">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.07]">
              <span className="font-sans text-[11px] font-bold tracking-[0.06em] text-[#F1F5F9] uppercase">
                Verified Devnet Contracts
              </span>
              <button
                type="button"
                onClick={() => void handleRefreshPredict()}
                className="tactile-btn inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-white/[0.05] hover:bg-white/[0.11] font-mono text-[9.5px] text-[#CBD5E1] cursor-pointer"
              >
                <RefreshCw
                  className={clsx('w-2.5 h-2.5', refreshingPredict && 'animate-spin')}
                />
                Sync
              </button>
            </div>

            <div className="mt-1 divide-y divide-white/[0.05]">
              {onChain.schismProgramId ? (
                renderAddressRow(
                  'SCHISM Anchor',
                  onChain.schismProgramId,
                  onChain.schismDeployed ? 'LIVE' : 'CONFIG'
                )
              ) : (
                <div className="flex items-center justify-between py-1.5 font-mono text-[10.5px]">
                  <span className="text-[#9BAAC2]">SCHISM Anchor</span>
                  <span className="text-[#FF9B42] text-[10px]">
                    Awaiting Devnet deploy
                  </span>
                </div>
              )}

              {renderAddressRow(
                onChain.isUserOwnedEpoch ? 'Active Round Epoch' : 'Judging Epoch #1',
                onChain.epochPda ?? VERIFIED_JUDGING_EPOCH_PDA,
                onChain.isUserOwnedEpoch ? 'YOUR PDA' : 'PDA'
              )}

              {renderAddressRow(
                'PREDICT pm-AMM',
                onChain.predictProgramId,
                onChain.predictMarketsCount > 0 ? `${onChain.predictMarketsCount} MKTS` : 'EXEC'
              )}
              {onChain.activePredictMarket &&
                renderAddressRow(
                  'Live Pool',
                  onChain.activePredictMarket.pubkey,
                  `P ${(onChain.activePredictMarket.pYes * 100).toFixed(0)}%`
                )}
              {renderAddressRow('mUSDC Mint (6dp)', onChain.mUsdcMint)}
              {renderAddressRow('Pyth SOL/USD', onChain.pythFeeds.sol)}
              {renderAddressRow('Pyth BTC/USD', onChain.pythFeeds.btc)}
              {renderAddressRow('Pyth ETH/USD', onChain.pythFeeds.eth)}
            </div>

            <div className="mt-2 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 font-mono text-[9.5px]">
              <span className="text-[#7D8DA6]">
                Direct on-chain PriceUpdateV2 RPC · 0% YES/NO Rift fee
              </span>
              <button
                type="button"
                onClick={() =>
                  actions.setPredictMirrorEnabled(!onChain.predictMirrorEnabled)
                }
                aria-pressed={onChain.predictMirrorEnabled}
                className={clsx(
                  'px-1.5 py-0.5 rounded-[3px] border text-[9px] font-semibold cursor-pointer whitespace-nowrap',
                  onChain.predictMirrorEnabled
                    ? 'bg-[#00E5FF]/15 border-[#00E5FF]/45 text-[#00E5FF]'
                    : 'bg-white/[0.04] border-white/[0.12] text-[#8FA0B9]'
                )}
              >
                Mirror {onChain.predictMirrorEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* 4. LIVE TRANSACTION RECEIPT LOG */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-sans text-[11px] font-bold tracking-[0.06em] text-[#F1F5F9] uppercase">
                Transaction Receipt Log
              </span>
              <span className="font-mono text-[9.5px] text-[#8FA0B9] tabular-nums">
                {txReceipts.length} recorded
              </span>
            </div>

            <div className="rounded-[8px] bg-[#060A13] border border-white/[0.08] p-2 space-y-1 max-h-[220px] overflow-y-auto rift-scroll">
              {txReceipts.length === 0 ? (
                <div className="py-5 text-center font-mono text-[10.5px] text-[#7D8DA6]">
                  No actions yet. Split collateral or launch a preset to generate receipts.
                </div>
              ) : (
                txReceipts.slice(0, 20).map((tx) => {
                  const isDevnet = tx.mode === 'devnet' && Boolean(tx.solscanUrl);
                  const dotClass =
                    tx.status === 'confirmed'
                      ? 'bg-[#3DF5B8]'
                      : tx.status === 'pending'
                        ? 'bg-[#FF9B42] animate-pulse'
                        : tx.status === 'failed'
                          ? 'bg-[#FF2E7E]'
                          : 'bg-[#7D8DA6]';

                  return (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[5px] bg-[#0A0F1B]/75 border border-white/[0.05] font-mono text-[10px]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={clsx('w-1.5 h-1.5 rounded-full shrink-0', dotClass)} />
                          <span className="text-[#F1F5F9] font-semibold truncate">
                            {cleanCopy(tx.label)}
                          </span>
                          <span
                            className={clsx(
                              'px-1 py-[1px] rounded-[3px] text-[8px] font-bold uppercase shrink-0',
                              isDevnet
                                ? 'bg-[#3DF5B8]/15 text-[#3DF5B8]'
                                : tx.status === 'failed'
                                  ? 'bg-[#FF2E7E]/15 text-[#FFC4DB]'
                                  : 'bg-white/[0.06] text-[#9BAAC2]'
                            )}
                          >
                            {isDevnet ? 'DEVNET' : tx.status.toUpperCase()}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[9.5px] text-[#8FA0B9] truncate pl-3">
                          {cleanCopy(tx.detail)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 text-[#7D8DA6] tabular-nums">
                        <span className="text-[9px]">{fmtTimeAgo(tx.timestamp, nowMs)}</span>
                        {isDevnet && tx.solscanUrl && (
                          <>
                            <a
                              href={tx.solscanUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={
                                tx.signature
                                  ? `Verify ${tx.signature} on Solscan Devnet`
                                  : 'Verify on Solscan Devnet'
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-[4px] bg-[#00E5FF]/[0.08] border border-[#00E5FF]/25 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/55 text-[9.5px] font-semibold whitespace-nowrap transition-colors"
                            >
                              <span>{tx.signature ? shortHash(tx.signature, 6, 4) : 'tx'}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={2} />
                            </a>
                            {tx.signature && (
                              <button
                                type="button"
                                onClick={() => void handleCopy(tx.signature!)}
                                title="Copy transaction hash"
                                aria-label="Copy transaction hash"
                                className="p-0.5 rounded-[3px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
                              >
                                {copiedKey === tx.signature ? (
                                  <Check className="w-2.5 h-2.5 text-[#3DF5B8]" strokeWidth={2.2} />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" strokeWidth={1.8} />
                                )}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* 5. SEEDED PROTOCOL PROOFS (REFERENCE) */}
          <section className="space-y-2">
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[11px] font-bold tracking-[0.06em] text-[#F1F5F9] uppercase">
                  Seeded Protocol Proofs (Reference)
                </span>
                <span className="font-mono text-[9.5px] text-[#8FA0B9] tabular-nums whitespace-nowrap">
                  {VERIFIED_DEVNET_PROOFS.length} reference
                </span>
              </div>
              <p className="font-mono text-[9.5px] text-[#7D8DA6]">
                Historical Devnet verification txs · Your live trades appear above
              </p>
            </div>

            <div className="rounded-[8px] bg-[#060A13] border border-white/[0.08] divide-y divide-white/[0.05] px-2.5 py-1">
              {VERIFIED_DEVNET_PROOFS.map((proof) => {
                const tagClass =
                  proof.tag === '0% FEE'
                    ? 'bg-[#3DF5B8]/15 text-[#3DF5B8]'
                    : proof.category === 'predict'
                      ? 'bg-[#F7D16C]/15 text-[#F7D16C]'
                      : proof.category === 'settlement'
                        ? 'bg-[#00E5FF]/14 text-[#00E5FF]'
                        : 'bg-white/[0.06] text-[#9BAAC2]';

                return (
                  <div
                    key={proof.id}
                    title={`${proof.detail} (slot ${proof.slot})`}
                    className="flex items-center justify-between gap-2 py-1.5 font-mono text-[10px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[#CBD5E1] font-semibold truncate">
                        {proof.label}
                      </span>
                      <span
                        className={clsx(
                          'px-1 py-[1px] rounded-[3px] text-[8.5px] font-bold uppercase tabular-nums whitespace-nowrap shrink-0',
                          tagClass
                        )}
                      >
                        {proof.tag}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={proof.solscanUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={`Verify ${proof.label} (${proof.signature}) on Solscan Devnet`}
                        className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-[4px] bg-[#00E5FF]/[0.06] border border-[#00E5FF]/20 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/50 tabular-nums whitespace-nowrap transition-colors"
                      >
                        <span>{shortHash(proof.signature, 6, 5)}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={2} />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopy(proof.signature)}
                        title={`Copy ${proof.label} hash`}
                        aria-label={`Copy ${proof.label} hash`}
                        className="p-1 rounded-[3px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
                      >
                        {copiedKey === proof.signature ? (
                          <Check className="w-2.5 h-2.5 text-[#3DF5B8]" strokeWidth={2.2} />
                        ) : (
                          <Copy className="w-2.5 h-2.5" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Compact Keyboard Shortcuts Reference */}
          <section className="px-3 py-2 rounded-[6px] bg-white/[0.02] border border-white/[0.06] flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9.5px] text-[#8FA0B9]">
            <span><kbd className="text-[#F1F5F9]">Q/←</kbd> Siphon α</span>
            <span><kbd className="text-[#F1F5F9]">E/→</kbd> Siphon ω</span>
            <span><kbd className="text-[#F1F5F9]">1/2/3</kbd> Presets</span>
            <span><kbd className="text-[#F1F5F9]">M</kbd> Mute</span>
            <span><kbd className="text-[#F1F5F9]">?</kbd> Drawer</span>
            <span className="ml-auto text-[#7D8DA6]">Vol {fmtUsd(rift.totalVolume, 0)}</span>
          </section>
        </div>
      </aside>
    </div>
  );
}
