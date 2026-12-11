import { useState } from 'react';
import { clsx } from 'clsx';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Play,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react';
import { shortHash } from '@/lib/solana/verifiedProofs';
import type { CollapseSummary } from '@/types/protocol';
import {
  copyText,
  fmtFundingApr,
  fmtPrice,
  fmtSignedPct,
  fmtSignedUsd,
  fmtUsd,
} from './uiHelpers';

interface CollapseModalProps {
  summary: CollapseSummary | null;
  onClaimAndNext: () => Promise<void>;
  onReplayDemo?: () => Promise<void>;
  onDismiss: () => void;
}

function drawShareCardPng(summary: CollapseSummary): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const winIsAlpha = summary.winner === 'ALPHA';
  const winHex = winIsAlpha ? '#00E5FF' : '#FF2E7E';
  const loseHex = winIsAlpha ? '#FF2E7E' : '#00E5FF';
  const pnlPositive = summary.netPnlUsd >= 0;

  // Void backdrop
  ctx.fillStyle = '#05070B';
  ctx.fillRect(0, 0, 1200, 675);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= 1200; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 675);
    ctx.stroke();
  }
  for (let y = 0; y <= 675; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1200, y);
    ctx.stroke();
  }

  // Atmospheric winner glow (restrained radial, top-left)
  const rad = ctx.createRadialGradient(240, 140, 20, 240, 140, 560);
  rad.addColorStop(0, winIsAlpha ? 'rgba(0,229,255,0.18)' : 'rgba(255,46,126,0.18)');
  rad.addColorStop(1, 'rgba(5,7,11,0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 1200, 675);

  // Subtle gold crown glow top-right
  const goldRad = ctx.createRadialGradient(980, 110, 10, 980, 110, 420);
  goldRad.addColorStop(0, 'rgba(247,209,108,0.12)');
  goldRad.addColorStop(1, 'rgba(5,7,11,0)');
  ctx.fillStyle = goldRad;
  ctx.fillRect(0, 0, 1200, 675);

  // Outer card frame
  ctx.fillStyle = 'rgba(9,13,21,0.88)';
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(56, 48, 1088, 579, 16);
  ctx.fill();
  ctx.stroke();

  // Top accent rail
  const railGrad = ctx.createLinearGradient(56, 48, 1144, 48);
  railGrad.addColorStop(0, winHex);
  railGrad.addColorStop(0.55, '#F7D16C');
  railGrad.addColorStop(1, loseHex);
  ctx.fillStyle = railGrad;
  ctx.fillRect(56, 48, 1088, 4);

  // Geometric split-prism mark
  ctx.save();
  ctx.translate(104, 96);
  ctx.fillStyle = 'rgba(0,229,255,0.2)';
  ctx.strokeStyle = '#00E5FF';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(19, 3);
  ctx.lineTo(4, 37);
  ctx.lineTo(17, 37);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,46,126,0.2)';
  ctx.strokeStyle = '#FF2E7E';
  ctx.beginPath();
  ctx.moveTo(25, 3);
  ctx.lineTo(40, 37);
  ctx.lineTo(27, 37);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = '#F7D16C';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(22, 2);
  ctx.lineTo(22, 39);
  ctx.stroke();
  ctx.restore();

  // Wordmark
  ctx.fillStyle = '#F1F5F9';
  ctx.font = '700 24px "Space Grotesk", sans-serif';
  ctx.fillText('SCHISM : RIFT', 162, 124);

  // Right provenance badge
  const isSettling = Boolean(summary.settlingOnChain);
  const isDevnet = !isSettling && summary.mode === 'devnet' && Boolean(summary.settlementTxSig);
  const badgeText = isSettling
    ? `SETTLING ON DEVNET · EPOCH #${summary.epochNumber}`
    : isDevnet
      ? `DEVNET SETTLED · EPOCH #${summary.epochNumber}`
      : `LOCAL SIM ROUND · EPOCH #${summary.epochNumber}`;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  const badgeW = ctx.measureText(badgeText).width + 32;
  ctx.fillStyle = isDevnet
    ? 'rgba(61,245,184,0.14)'
    : isSettling
      ? 'rgba(0,229,255,0.14)'
      : 'rgba(247,209,108,0.14)';
  ctx.strokeStyle = isDevnet
    ? 'rgba(61,245,184,0.45)'
    : isSettling
      ? 'rgba(0,229,255,0.45)'
      : 'rgba(247,209,108,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(1096 - badgeW, 98, badgeW, 34, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = isDevnet ? '#3DF5B8' : isSettling ? '#00E5FF' : '#F7D16C';
  ctx.fillText(badgeText, 1096 - badgeW + 16, 120);

  // Outcome title
  ctx.fillStyle = winHex;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.fillText(
    `${summary.winner} SURVIVED  ·  ${summary.loser} VAPORIZED`,
    104,
    202
  );

  // Gate detail
  const gateLine =
    summary.gateKind === 'BTC_STRIKE'
      ? `BTC ${fmtPrice(summary.finalBtcPrice)} ${summary.finalBtcPrice > summary.strikePrice ? '>' : '<='} Strike ${fmtPrice(summary.strikePrice)}  ·  SOL ${fmtPrice(summary.finalSolPrice)}`
      : `SOL ${fmtSignedPct(summary.solChangePct, 2)} vs ETH ${fmtSignedPct(summary.ethChangePct, 2)}`;
  ctx.fillStyle = '#9BAAC2';
  ctx.font = '500 17px "JetBrains Mono", monospace';
  ctx.fillText(gateLine, 104, 232);

  // Monumental Net Return
  ctx.fillStyle = pnlPositive ? '#F7D16C' : '#FF2E7E';
  ctx.font = '700 94px "JetBrains Mono", monospace';
  const pnlText = fmtSignedUsd(summary.netPnlUsd, 2);
  ctx.fillText(pnlText, 102, 346);
  const pnlWidth = ctx.measureText(pnlText).width;

  ctx.font = '700 30px "JetBrains Mono", monospace';
  ctx.fillStyle = pnlPositive ? '#3DF5B8' : '#FFC4DB';
  ctx.fillText(fmtSignedPct(summary.netPnlPct, 1), 124 + pnlWidth, 342);

  ctx.fillStyle = '#9BAAC2';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(
    `Split ${fmtUsd(summary.totalSplitUsdc, 2)}  →  Settled ${fmtUsd(summary.totalPayoutUsdc, 2)} USDC`,
    104,
    384
  );

  // Zero-loss chip if triggered
  if (summary.liquidatedInDeadWorld) {
    ctx.fillStyle = 'rgba(247,209,108,0.14)';
    ctx.strokeStyle = 'rgba(247,209,108,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(104, 408, 690, 42, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#F7D16C';
    ctx.font = '700 16px "JetBrains Mono", monospace';
    ctx.fillText(
      `[OK] LIQUIDATED IN ${summary.loser}: $0 REAL LOSS (${fmtUsd(summary.deadWorldMarginLost, 0)} vaporized in dead timeline)`,
      124,
      435
    );
  }

  // 3 stat tiles
  const tiles = [
    {
      label: 'RIFT MARGIN RESCUED',
      val: fmtUsd(summary.riftMarginRescuedUsd, 2),
      sub: `${summary.riftSwapCount} dynamic pm-AMM swaps`,
      color: '#00E5FF',
    },
    {
      label: 'LVR SAVED (PM-AMM)',
      val: fmtUsd(summary.lvrSavedUsd, 2),
      sub: 'L_eff = L_0 * sqrt(tau / T)',
      color: '#3DF5B8',
    },
    {
      label: 'IMPLIED CORR Δr_f',
      val: fmtFundingApr(summary.finalFundingSpreadApr),
      sub: `rho_implied = ${summary.finalImpliedCorr >= 0 ? '+' : ''}${summary.finalImpliedCorr.toFixed(2)}`,
      color: '#F1F5F9',
    },
  ];

  const tileW = 314;
  const tileGap = 24;
  tiles.forEach((tile, i) => {
    const x = 104 + i * (tileW + tileGap);
    const y = 478;
    ctx.fillStyle = '#05080F';
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, tileW, 96, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#8FA0B9';
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillText(tile.label, x + 20, y + 28);

    ctx.fillStyle = tile.color;
    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.fillText(tile.val, x + 20, y + 62);

    ctx.fillStyle = '#7D8DA6';
    ctx.font = '400 12px "JetBrains Mono", monospace';
    ctx.fillText(tile.sub, x + 20, y + 82);
  });

  // Footer
  ctx.fillStyle = '#7D8DA6';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillText(
    'Conditional Split-Reality Perpetuals · Paradigm Gaussian Dynamic pm-AMM on Solana',
    104,
    604
  );
  if (summary.settlementTxSig) {
    ctx.fillStyle = '#00E5FF';
    ctx.fillText(`tx: ${shortHash(summary.settlementTxSig, 8, 6)}`, 880, 604);
  }

  return canvas.toDataURL('image/png');
}

export function CollapseModal({
  summary,
  onClaimAndNext,
  onReplayDemo,
  onDismiss,
}: CollapseModalProps) {
  const [claiming, setClaiming] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [exported, setExported] = useState(false);
  const [copiedSig, setCopiedSig] = useState<string | null>(null);

  if (!summary) return null;

  const handleCopySettlementSig = async (sig: string) => {
    const ok = await copyText(sig);
    if (ok) {
      setCopiedSig(sig);
      window.setTimeout(() => setCopiedSig((curr) => (curr === sig ? null : curr)), 1500);
    }
  };

  const winIsAlpha = summary.winner === 'ALPHA';
  const pnlPositive = summary.netPnlUsd >= 0;
  const isSettlingOnChain = Boolean(summary.settlingOnChain);
  const isVerifiedDevnet =
    !isSettlingOnChain &&
    summary.mode === 'devnet' &&
    Boolean(summary.solscanUrl && summary.settlementTxSig);

  const handleExportPng = () => {
    const dataUrl = drawShareCardPng(summary);
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `schism-rift-epoch-${summary.epochNumber}-${summary.winner.toLowerCase()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setExported(true);
    window.setTimeout(() => setExported(false), 2000);
  };

  const handleClaim = async () => {
    setClaiming(true);
    try {
      await onClaimAndNext();
    } finally {
      setClaiming(false);
    }
  };

  const handleReplay = async () => {
    if (!onReplayDemo) return;
    setReplaying(true);
    try {
      await onReplayDemo();
    } finally {
      setReplaying(false);
    }
  };

  const gateSummary =
    summary.gateKind === 'BTC_STRIKE'
      ? `BTC ${fmtPrice(summary.finalBtcPrice)} ${summary.finalBtcPrice > summary.strikePrice ? '>' : '≤'} ${fmtPrice(summary.strikePrice)} Strike · SOL ${fmtPrice(summary.finalSolPrice)}`
      : `SOL ${fmtSignedPct(summary.solChangePct, 2)} vs ETH ${fmtSignedPct(summary.ethChangePct, 2)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="collapse-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Sibling backdrop scrim (kept sibling to avoid Chromium nested backdrop-filter drop) */}
      <div
        aria-hidden="true"
        onClick={onDismiss}
        className="absolute inset-0 bg-[#05070B]/78 backdrop-blur-md"
      />

      {/* Sibling glass replay card */}
      <div className="cockpit-glass-strong animate-modal-enter relative z-10 w-full max-w-[540px] rounded-[10px] overflow-hidden">
        {/* Specular Top Accent Seam */}
        <div
          aria-hidden="true"
          className={clsx(
            'h-[3px] w-full',
            winIsAlpha
              ? 'bg-gradient-to-r from-[#00E5FF] via-[#F7D16C] to-[#FF2E7E]/50'
              : 'bg-gradient-to-r from-[#00E5FF]/50 via-[#F7D16C] to-[#FF2E7E]'
          )}
        />

        <div className="p-5 sm:p-6 max-h-[calc(100dvh-40px)] overflow-y-auto rift-scroll">
          {/* Header Row */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-[#F7D16C]/15 border border-[#F7D16C]/40 font-mono text-[10px] font-bold text-[#F7D16C] uppercase tracking-wider">
                <Trophy className="w-3 h-3" strokeWidth={2} />
                EPOCH #{summary.epochNumber}
              </span>
              <span
                className={clsx(
                  'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] border font-mono text-[10px] font-semibold uppercase tracking-wider',
                  isSettlingOnChain
                    ? 'bg-[#00E5FF]/12 border-[#00E5FF]/40 text-[#7CF3FF]'
                    : isVerifiedDevnet
                      ? 'bg-[#3DF5B8]/12 border-[#3DF5B8]/35 text-[#3DF5B8]'
                      : 'bg-white/[0.06] border-white/[0.12] text-[#CBD5E1]'
                )}
              >
                {isSettlingOnChain && (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" strokeWidth={2.2} />
                )}
                {isSettlingOnChain
                  ? 'SETTLING ON DEVNET...'
                  : isVerifiedDevnet
                    ? 'DEVNET SETTLED'
                    : 'LOCAL SIM ROUND'}
              </span>
            </div>

            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close collapse modal"
              className="tactile-btn p-1 rounded-[5px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>

          {/* Winner / Loser Headline */}
          <div className="mt-4">
            <h2
              id="collapse-modal-title"
              className="font-sans text-[18px] sm:text-[20px] font-bold tracking-[0.04em] uppercase leading-tight"
            >
              <span className={winIsAlpha ? 'text-[#00E5FF]' : 'text-[#FF2E7E]'}>
                {summary.winner} SURVIVED
              </span>
              <span className="text-white/30 mx-2">·</span>
              <span className="text-[#8FA0B9]">{summary.loser} VAPORIZED</span>
            </h2>
            <p className="mt-1 font-mono text-[11px] text-[#9BAAC2] tabular-nums">
              {gateSummary}
            </p>
          </div>

          {/* Monumental Net Return */}
          <div className="mt-5 py-4 px-4 rounded-[8px] bg-[#04070D] border border-white/[0.08]">
            <div className="font-mono text-[10px] text-[#8FA0B9] uppercase tracking-[0.12em]">
              Wavefunction Net Return
            </div>
            <div className="mt-1 flex items-baseline gap-3 flex-wrap">
              <span
                className={clsx(
                  'font-mono text-[38px] sm:text-[46px] font-bold leading-none tracking-tight tabular-nums',
                  summary.netPnlUsd > 0
                    ? 'text-[#F7D16C]'
                    : summary.netPnlUsd < 0
                      ? 'text-[#FF2E7E]'
                      : 'text-[#F1F5F9]'
                )}
              >
                {fmtSignedUsd(summary.netPnlUsd, 2)}
              </span>
              <span
                className={clsx(
                  'px-2 py-1 rounded-[4px] font-mono text-[13px] font-bold tabular-nums leading-none',
                  pnlPositive
                    ? 'bg-[#3DF5B8]/15 text-[#3DF5B8]'
                    : 'bg-[#FF2E7E]/15 text-[#FFC4DB]'
                )}
              >
                {fmtSignedPct(summary.netPnlPct, 1)}
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-2 font-mono text-[11px] text-[#9BAAC2] tabular-nums">
              <span>Split {fmtUsd(summary.totalSplitUsdc, 2)}</span>
              <ArrowRight className="w-3 h-3 text-white/30" />
              <span className="text-[#F1F5F9] font-semibold">
                Payout {fmtUsd(summary.totalPayoutUsdc, 2)} USDC
              </span>
            </div>
          </div>

          {/* Iconic $0 REAL LOSS Shield Banner */}
          {summary.liquidatedInDeadWorld && (
            <div className="mt-3 px-3.5 py-2.5 rounded-[6px] bg-[#F7D16C]/[0.11] border border-[#F7D16C]/45 flex items-center gap-2.5">
              <ShieldCheck
                className="w-4 h-4 text-[#F7D16C] shrink-0"
                strokeWidth={2.2}
              />
              <div className="font-mono text-[11px] font-bold text-[#F7D16C] leading-snug">
                LIQUIDATED IN {summary.loser}: $0 REAL LOSS
                <span className="block sm:inline sm:ml-1.5 font-medium text-[#FCE9B1] text-[10px]">
                  ({fmtUsd(summary.deadWorldMarginLost, 0)} erased inside dead timeline)
                </span>
              </div>
            </div>
          )}

          {/* 3 Crisp Stat Tiles */}
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="px-3 py-2.5 rounded-[6px] bg-[#070B14] border border-white/[0.08]">
              <div className="font-mono text-[9px] text-[#8FA0B9] uppercase tracking-wider">
                Rift Rescued
              </div>
              <div className="mt-1 font-mono text-[15px] font-bold text-[#00E5FF] tabular-nums">
                {fmtUsd(summary.riftMarginRescuedUsd, 2)}
              </div>
              <div className="mt-0.5 font-mono text-[9.5px] text-[#7D8DA6] tabular-nums">
                {summary.riftSwapCount} swap{summary.riftSwapCount === 1 ? '' : 's'}
              </div>
            </div>

            <div className="px-3 py-2.5 rounded-[6px] bg-[#070B14] border border-white/[0.08]">
              <div className="font-mono text-[9px] text-[#8FA0B9] uppercase tracking-wider">
                LVR Saved
              </div>
              <div className="mt-1 font-mono text-[15px] font-bold text-[#3DF5B8] tabular-nums">
                {fmtUsd(summary.lvrSavedUsd, 2)}
              </div>
              <div className="mt-0.5 font-mono text-[9.5px] text-[#7D8DA6]">
                dynamic L_eff
              </div>
            </div>

            <div className="px-3 py-2.5 rounded-[6px] bg-[#070B14] border border-white/[0.08]">
              <div className="font-mono text-[9px] text-[#8FA0B9] uppercase tracking-wider">
                Corr Δr_f
              </div>
              <div className="mt-1 font-mono text-[15px] font-bold text-[#F1F5F9] tabular-nums">
                {fmtFundingApr(summary.finalFundingSpreadApr)}
              </div>
              <div className="mt-0.5 font-mono text-[9.5px] text-[#7D8DA6] tabular-nums">
                ρ {summary.finalImpliedCorr >= 0 ? '+' : ''}
                {summary.finalImpliedCorr.toFixed(2)}
              </div>
            </div>
          </div>

          {/* Live Round Settlement Proof (Zero Old Reference Links!) */}
          <div className="mt-4 px-3 py-2.5 rounded-[6px] bg-white/[0.03] border border-white/[0.07] font-mono text-[10.5px]">
            {isSettlingOnChain ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[#7CF3FF] font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                    <span>
                      {summary.settlementTxSig
                        ? 'Confirming claim_payout on Solana Devnet...'
                        : 'Settling collapse_epoch + claim_payout on Solana Devnet...'}
                    </span>
                  </span>
                </div>
                {summary.settlementTxSig && summary.solscanUrl && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={summary.solscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={`Verify collapse_epoch (${summary.settlementTxSig}) on Solscan Devnet`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#00E5FF]/[0.09] border border-[#00E5FF]/30 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/55 font-semibold tabular-nums whitespace-nowrap transition-colors"
                    >
                      <span className="text-[#9BAAC2] font-medium">collapse</span>
                      <span>{shortHash(summary.settlementTxSig, 6, 5)}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2} />
                    </a>
                  </div>
                )}
              </div>
            ) : isVerifiedDevnet && summary.solscanUrl && summary.settlementTxSig ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[#3DF5B8] font-semibold whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#3DF5B8] shrink-0" />
                    Devnet Settlement
                  </span>
                  {summary.onChainPayoutUsdc != null && summary.onChainPayoutUsdc > 0 && (
                    <span className="text-[#9BAAC2] text-[10px] tabular-nums whitespace-nowrap">
                      Claimed {fmtUsd(summary.onChainPayoutUsdc, 2)} mUSDC
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1">
                    <a
                      href={summary.solscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={`Verify THIS round's collapse_epoch (${summary.settlementTxSig}) on Solscan Devnet`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#00E5FF]/[0.09] border border-[#00E5FF]/30 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/55 font-semibold tabular-nums whitespace-nowrap transition-colors"
                    >
                      <span className="text-[#9BAAC2] font-medium">collapse</span>
                      <span>{shortHash(summary.settlementTxSig, 6, 5)}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2} />
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopySettlementSig(summary.settlementTxSig!)}
                      aria-label="Copy collapse transaction hash"
                      title="Copy collapse transaction hash"
                      className="p-1 rounded-[4px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer shrink-0"
                    >
                      {copiedSig === summary.settlementTxSig ? (
                        <Check className="w-3 h-3 text-[#3DF5B8]" strokeWidth={2.2} />
                      ) : (
                        <Copy className="w-3 h-3" strokeWidth={1.8} />
                      )}
                    </button>
                  </div>

                  {summary.claimTxSig && summary.claimSolscanUrl && (
                    <div className="inline-flex items-center gap-1">
                      <a
                        href={summary.claimSolscanUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={`Verify THIS round's claim_payout (${summary.claimTxSig}) on Solscan Devnet`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#3DF5B8]/[0.1] border border-[#3DF5B8]/35 text-[#3DF5B8] hover:text-[#B8FCE6] hover:border-[#3DF5B8]/60 font-semibold tabular-nums whitespace-nowrap transition-colors"
                      >
                        <span className="text-[#9BAAC2] font-medium">claim</span>
                        <span>{shortHash(summary.claimTxSig, 6, 5)}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2} />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopySettlementSig(summary.claimTxSig!)}
                        aria-label="Copy claim transaction hash"
                        title="Copy claim transaction hash"
                        className="p-1 rounded-[4px] text-[#8FA0B9] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer shrink-0"
                      >
                        {copiedSig === summary.claimTxSig ? (
                          <Check className="w-3 h-3 text-[#3DF5B8]" strokeWidth={2.2} />
                        ) : (
                          <Copy className="w-3 h-3" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#CBD5E1] font-semibold">LOCAL SIM ROUND</span>
                  <span className="text-[#7D8DA6] text-[9.5px] whitespace-nowrap">
                    Simulated settlement
                  </span>
                </div>
                <p className="text-[10px] text-[#8FA0B9] leading-snug">
                  Fund ≥0.015 Devnet SOL for on-chain round settlement
                </p>
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="mt-5 space-y-2.5">
            <button
              type="button"
              disabled={claiming || replaying}
              onClick={() => void handleClaim()}
              className="tactile-btn w-full h-11 px-5 rounded-[7px] bg-[#F7D16C] hover:bg-[#FBE08F] text-[#05070B] inline-flex items-center justify-center gap-2 font-mono text-[13px] font-extrabold tracking-wider uppercase cursor-pointer whitespace-nowrap shadow-[0_0_26px_rgba(247,209,108,0.4)]"
            >
              {claiming ? 'SETTLING...' : 'CLAIM & NEXT EPOCH'}
              <ArrowRight className="w-4 h-4" strokeWidth={2.5} />
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {onReplayDemo && (
                <button
                  type="button"
                  disabled={claiming || replaying}
                  onClick={() => void handleReplay()}
                  className="tactile-btn h-10 px-4 rounded-[7px] border border-[#00E5FF]/55 bg-[#00E5FF]/14 hover:bg-[#00E5FF]/24 hover:border-[#00E5FF]/80 text-[#C7FAFF] inline-flex items-center justify-center gap-2 font-mono text-[11.5px] font-extrabold tracking-wide uppercase cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {replaying ? 'STARTING...' : 'REPLAY 45s DEMO'}
                </button>
              )}

              <button
                type="button"
                onClick={handleExportPng}
                className={clsx(
                  'tactile-btn h-10 px-4 rounded-[7px] border border-white/[0.16] bg-[#0B1220] hover:bg-[#131D32] hover:border-white/[0.3] text-[#F1F5F9] inline-flex items-center justify-center gap-2 font-mono text-[11.5px] font-bold tracking-wide uppercase cursor-pointer whitespace-nowrap',
                  !onReplayDemo && 'sm:col-span-2'
                )}
              >
                {exported ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#3DF5B8]" strokeWidth={2.4} />
                    CARD EXPORTED
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" strokeWidth={2} />
                    EXPORT CARD PNG
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
