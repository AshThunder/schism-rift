import { useState } from 'react';
import { clsx } from 'clsx';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { shortHash } from '@/lib/solana/verifiedProofs';
import type { TxReceipt } from '@/types/protocol';
import { cleanCopy, copyText } from './uiHelpers';

interface TxToastTrayProps {
  toasts: TxReceipt[];
  onDismiss: (id: string) => void;
}

export function TxToastTray({ toasts, onDismiss }: TxToastTrayProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const visible = toasts.slice(0, 2);
  if (visible.length === 0) return null;

  const handleCopyHash = async (id: string, sig: string) => {
    const ok = await copyText(sig);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1400);
    }
  };

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-[164px] left-3 z-30 hidden sm:flex flex-col gap-1.5 w-[352px] max-w-[calc(100vw-24px)]"
    >
      {visible.map((tx) => {
        const dotClass =
          tx.status === 'confirmed'
            ? 'bg-[#3DF5B8]'
            : tx.status === 'pending'
              ? 'bg-[#FF9B42] animate-pulse'
              : tx.status === 'failed'
                ? 'bg-[#FF2E7E]'
                : 'bg-[#00E5FF]';

        const accentBorder =
          tx.world === 'ALPHA'
            ? 'border-l-[#00E5FF]'
            : tx.world === 'OMEGA'
              ? 'border-l-[#FF2E7E]'
              : tx.status === 'confirmed'
                ? 'border-l-[#3DF5B8]'
                : 'border-l-white/25';

        const isVerifiedDevnet = tx.mode === 'devnet' && Boolean(tx.solscanUrl);

        return (
          <div
            key={tx.id}
            className={clsx(
              'pointer-events-auto cockpit-glass-strong animate-toast-enter rounded-[6px] border-l-2 px-2.5 py-2 flex items-start justify-between gap-2',
              accentBorder
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className={clsx('w-1.5 h-1.5 rounded-full shrink-0', dotClass)} />
                <span className="font-mono text-[10.5px] font-bold text-[#F1F5F9] truncate">
                  {cleanCopy(tx.label)}
                </span>
                <span
                  className={clsx(
                    'px-1 py-[1px] rounded-[3px] font-mono text-[8.5px] font-semibold uppercase tracking-wider shrink-0',
                    isVerifiedDevnet
                      ? 'bg-[#3DF5B8]/15 text-[#3DF5B8]'
                      : 'bg-white/[0.07] text-[#9BAAC2]'
                  )}
                >
                  {isVerifiedDevnet ? 'DEVNET' : tx.status === 'pending' ? 'PENDING' : 'SIM'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] leading-snug text-[#9BAAC2] tabular-nums">
                <span className="min-w-0 truncate">{cleanCopy(tx.detail)}</span>
                {isVerifiedDevnet && tx.solscanUrl && (
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <a
                      href={tx.solscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      title={tx.signature ? `Verify ${tx.signature} on Solscan Devnet` : 'Verify on Solscan Devnet'}
                      className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-[4px] bg-[#00E5FF]/[0.08] border border-[#00E5FF]/25 text-[#00E5FF] hover:text-[#C7FAFF] hover:border-[#00E5FF]/55 font-semibold whitespace-nowrap transition-colors"
                    >
                      <span>{tx.signature ? shortHash(tx.signature, 6, 5) : 'Solscan'}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={2} />
                    </a>
                    {tx.signature && (
                      <button
                        type="button"
                        onClick={() => void handleCopyHash(tx.id, tx.signature!)}
                        aria-label="Copy transaction hash"
                        title="Copy transaction hash"
                        className="p-0.5 rounded-[3px] text-[#7D8DA6] hover:text-[#F1F5F9] hover:bg-white/[0.08] cursor-pointer"
                      >
                        {copiedId === tx.id ? (
                          <Check className="w-2.5 h-2.5 text-[#3DF5B8]" strokeWidth={2.2} />
                        ) : (
                          <Copy className="w-2.5 h-2.5" strokeWidth={1.8} />
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(tx.id)}
              aria-label="Dismiss notification"
              className="text-[#7D8DA6] hover:text-[#F1F5F9] p-0.5 rounded-[3px] cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" strokeWidth={1.8} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
