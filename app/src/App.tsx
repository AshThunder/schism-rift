import { useCallback, useEffect, useRef, useState } from 'react';
import { soundEngine } from '@/audio/soundEngine';
import { PrismArenaCanvas } from '@/canvas';
import { ArenaOverlayHud } from '@/components/ArenaOverlayHud';
import { CockpitErrorBoundary } from '@/components/CockpitErrorBoundary';
import { CollapseModal } from '@/components/CollapseModal';
import { CommandDock } from '@/components/CommandDock';
import { ProductTour } from '@/components/ProductTour';
import { ProtocolDrawer } from '@/components/ProtocolDrawer';
import { TopBar } from '@/components/TopBar';
import { TxToastTray } from '@/components/TxToastTray';
import { useSchismEngine } from '@/lib/store/useSchismEngine';
import type {
  CollapseSummary,
  GlassFloor,
  PerpSide,
  PresetStrategy,
  WorldId,
} from '@/types/protocol';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function SchismCockpit() {
  const { state, actions, getFrameState, eventQueueRef } = useSchismEngine();

  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(true);
  const [splitAmount, setSplitAmount] = useState('100');
  const [customPopoverOpen, setCustomPopoverOpen] = useState(false);
  const [customAlphaSide, setCustomAlphaSide] = useState<PerpSide>('LONG');
  const [customAlphaLev, setCustomAlphaLev] = useState<number>(25);
  const [customOmegaSide, setCustomOmegaSide] = useState<PerpSide>('SHORT');
  const [customOmegaLev, setCustomOmegaLev] = useState<number>(25);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [savedCollapseSummary, setSavedCollapseSummary] = useState<CollapseSummary | null>(null);
  const [summaryReopened, setSummaryReopened] = useState(false);

  const heldKeyRef = useRef<string | null>(null);
  const splitAmountRef = useRef(splitAmount);
  splitAmountRef.current = splitAmount;
  const phaseRef = useRef(state.phase);
  phaseRef.current = state.phase;
  const availRef = useRef(state.wallet.activeUsdcBalance);
  availRef.current = state.wallet.activeUsdcBalance;
  const tourOpenRef = useRef(tourOpen);
  tourOpenRef.current = tourOpen;

  // Lightweight 1s clock for relative timestamps in killfeed & tx drawer
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Preserve the settled epoch summary after modal dismissal so users can reopen it anytime,
  // and keep it live-synced if Devnet collapse_epoch / claim_payout confirms while dismissed.
  useEffect(() => {
    if (state.collapseSummary) {
      setSavedCollapseSummary(state.collapseSummary);
      setSummaryReopened(false);
    } else if (state.phase !== 'SETTLED') {
      setSavedCollapseSummary(null);
      setSummaryReopened(false);
    }
  }, [state.collapseSummary, state.phase]);

  useEffect(() => {
    if (state.phase !== 'SETTLED' || state.collapseSummary || !savedCollapseSummary) return;
    const collapseTx = state.txReceipts.find(
      (r) =>
        !r.fromPriorSession &&
        r.mode === 'devnet' &&
        r.status === 'confirmed' &&
        r.epochNumber === savedCollapseSummary.epochNumber &&
        r.actionKind === 'collapse' &&
        Boolean(r.signature)
    );
    const claimTx = state.txReceipts.find(
      (r) =>
        !r.fromPriorSession &&
        r.mode === 'devnet' &&
        r.status === 'confirmed' &&
        r.epochNumber === savedCollapseSummary.epochNumber &&
        r.actionKind === 'claim' &&
        Boolean(r.signature)
    );
    if (
      (collapseTx && collapseTx.signature !== savedCollapseSummary.settlementTxSig) ||
      (claimTx && claimTx.signature !== savedCollapseSummary.claimTxSig)
    ) {
      setSavedCollapseSummary((prev) =>
        prev
          ? {
              ...prev,
              mode: collapseTx ? 'devnet' : prev.mode,
              settlingOnChain: Boolean(collapseTx && !claimTx && prev.settlingOnChain),
              settlementTxSig: collapseTx?.signature ?? prev.settlementTxSig,
              solscanUrl: collapseTx?.solscanUrl ?? prev.solscanUrl,
              claimTxSig: claimTx?.signature ?? prev.claimTxSig,
              claimSolscanUrl: claimTx?.solscanUrl ?? prev.claimSolscanUrl,
            }
          : prev
      );
    }
  }, [state.phase, state.collapseSummary, state.txReceipts, savedCollapseSummary]);

  const activeCollapseSummary =
    state.collapseSummary ?? (state.phase === 'SETTLED' && summaryReopened ? savedCollapseSummary : null);

  const handleDismissCollapseModal = useCallback(() => {
    setSummaryReopened(false);
    actions.dismissCollapseModal();
  }, [actions]);

  const handleClaimAndNextEpoch = useCallback(async () => {
    setSummaryReopened(false);
    setSavedCollapseSummary(null);
    await actions.claimAndNextEpoch();
  }, [actions]);

  const handleReplayDemo = useCallback(async () => {
    setSummaryReopened(false);
    setSavedCollapseSummary(null);
    await actions.runDemoClimax();
  }, [actions]);

  const handleReopenSummary = useCallback(() => {
    if (!savedCollapseSummary) return;
    soundEngine.playClick();
    setSummaryReopened(true);
  }, [savedCollapseSummary]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = soundEngine.toggleMute();
    setMuted(nextMuted);
  }, []);

  const handleSoundClick = useCallback(() => {
    soundEngine.playClick();
  }, []);

  const handleOpenTour = useCallback(() => {
    soundEngine.playClick();
    if (heldKeyRef.current) {
      heldKeyRef.current = null;
      actions.stopHoldSiphon();
    }
    setDrawerOpen(false);
    setCustomPopoverOpen(false);
    setTourOpen(true);
  }, [actions]);

  const handleCloseTour = useCallback(() => {
    setTourOpen(false);
  }, []);

  const handleStartDemoFromTour = useCallback(() => {
    setTourOpen(false);
    setSummaryReopened(false);
    setSavedCollapseSummary(null);
    void actions.runDemoClimax();
  }, [actions]);

  const handleCustomChange = useCallback(
    (patch: {
      alphaSide?: PerpSide;
      alphaLev?: number;
      omegaSide?: PerpSide;
      omegaLev?: number;
    }) => {
      if (patch.alphaSide !== undefined) setCustomAlphaSide(patch.alphaSide);
      if (patch.alphaLev !== undefined) setCustomAlphaLev(patch.alphaLev);
      if (patch.omegaSide !== undefined) setCustomOmegaSide(patch.omegaSide);
      if (patch.omegaLev !== undefined) setCustomOmegaLev(patch.omegaLev);
    },
    []
  );

  // Clicking an intact glass floor pre-loads that world's leverage & side into Custom Dual Perps
  const handleFloorClick = useCallback((world: WorldId, floor: GlassFloor) => {
    soundEngine.playClick();
    const clampedLev = Math.max(1, Math.min(50, Math.round(floor.leverage)));
    if (world === 'ALPHA') {
      setCustomAlphaSide(floor.side);
      setCustomAlphaLev(clampedLev);
    } else {
      setCustomOmegaSide(floor.side);
      setCustomOmegaLev(clampedLev);
    }
    setCustomPopoverOpen(true);
  }, []);

  // Power-user keyboard bindings: Q/Left & E/Right hold-siphon, 1/2/3 presets, M mute, ? drawer, Esc close
  useEffect(() => {
    const triggerPreset = (preset: PresetStrategy) => {
      if (phaseRef.current === 'COLLAPSING') return;
      soundEngine.playClick();
      const parsed = Number.parseFloat(splitAmountRef.current);
      const fallback = Number.isFinite(parsed) && parsed >= 5 ? parsed : 100;
      const autoSplit = Math.min(fallback, availRef.current || fallback);
      void actions.applyPreset(preset, autoSplit);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // While the interactive onboarding tour is open, ProductTour handles Arrow/Enter/Esc
      // and trading shortcuts (Q/E/1/2/3/M/?) must not fire accidentally.
      if (tourOpenRef.current) return;

      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setCustomPopoverOpen(false);
        setSummaryReopened(false);
        actions.dismissCollapseModal();
        return;
      }

      if (isEditableTarget(e.target)) return;

      const lower = e.key.toLowerCase();

      if (lower === 'q' || e.key === 'ArrowLeft') {
        if (e.repeat || heldKeyRef.current === 'LEFT') return;
        e.preventDefault();
        heldKeyRef.current = 'LEFT';
        actions.startHoldSiphon('TO_ALPHA');
        return;
      }

      if (lower === 'e' || e.key === 'ArrowRight') {
        if (e.repeat || heldKeyRef.current === 'RIGHT') return;
        e.preventDefault();
        heldKeyRef.current = 'RIGHT';
        actions.startHoldSiphon('TO_OMEGA');
        return;
      }

      if (e.repeat) return;

      if (e.key === '1') {
        e.preventDefault();
        triggerPreset('BETA_RIDER');
      } else if (e.key === '2') {
        e.preventDefault();
        triggerPreset('DECOUPLE');
      } else if (e.key === '3') {
        e.preventDefault();
        triggerPreset('CHAOS_LONG');
      } else if (lower === 'm') {
        e.preventDefault();
        const nextMuted = soundEngine.toggleMute();
        setMuted(nextMuted);
      } else if (e.key === '?') {
        e.preventDefault();
        soundEngine.playClick();
        setDrawerOpen((open) => !open);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();
      if (
        (lower === 'q' || e.key === 'ArrowLeft') &&
        heldKeyRef.current === 'LEFT'
      ) {
        heldKeyRef.current = null;
        actions.stopHoldSiphon();
      } else if (
        (lower === 'e' || e.key === 'ArrowRight') &&
        heldKeyRef.current === 'RIGHT'
      ) {
        heldKeyRef.current = null;
        actions.stopHoldSiphon();
      }
    };

    const handleWindowBlur = () => {
      if (heldKeyRef.current) {
        heldKeyRef.current = null;
        actions.stopHoldSiphon();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [actions]);

  return (
    <div className="min-h-[100dvh] lg:h-[100dvh] w-full flex flex-col bg-[#05070B] text-[#F1F5F9] lg:overflow-hidden">
      {/* Precision 64px Top Telemetry Bar */}
      <TopBar
        epochNumber={state.epochNumber}
        phase={state.phase}
        gateKind={state.gateKind}
        feedMode={state.feedMode}
        scenarioId={state.scenarioId}
        strikePrice={state.strikePrice}
        timeRemainingSec={state.timeRemainingSec}
        totalDurationSec={state.totalDurationSec}
        oracle={state.oracle}
        rift={state.rift}
        wallet={state.wallet}
        onChain={state.onChain}
        txReceipts={state.txReceipts}
        demoActive={state.demoGuide.active}
        muted={muted}
        drawerOpen={drawerOpen}
        tourOpen={tourOpen}
        onToggleMute={handleToggleMute}
        onToggleDrawer={() => {
          soundEngine.playClick();
          setDrawerOpen((v) => !v);
        }}
        onOpenTour={handleOpenTour}
        actions={actions}
      />

      {/* Full-Bleed Dual-Reality Prism Arena + Floating Glass Telemetry HUD */}
      <main className="relative flex-1 min-h-[460px] lg:min-h-0 w-full overflow-hidden bg-[#05070B]">
        <div className="absolute inset-0">
          <PrismArenaCanvas
            getFrameState={getFrameState}
            eventQueueRef={eventQueueRef}
            onFloorClick={handleFloorClick}
            enableAudioCues
            className="w-full h-full"
          />
        </div>

        <ArenaOverlayHud
          epochNumber={state.epochNumber}
          phase={state.phase}
          winnerWorld={state.winnerWorld}
          alpha={state.alpha}
          omega={state.omega}
          rift={state.rift}
          correlation={state.correlation}
          killfeed={state.killfeed}
          activeSiphon={state.activeSiphon}
          autoSiphonEnabled={state.autoSiphonEnabled}
          siphonChunkUsdc={state.siphonChunkUsdc}
          demoGuide={state.demoGuide}
          showQuickStart={state.showQuickStart}
          collapseModalOpen={Boolean(activeCollapseSummary)}
          savedSummary={savedCollapseSummary}
          onReopenSummary={handleReopenSummary}
          nowMs={nowMs}
          onSoundClick={handleSoundClick}
          actions={actions}
        />
      </main>

      {/* Bottom 3-Column Command Dock */}
      <CommandDock
        epochNumber={state.epochNumber}
        phase={state.phase}
        availableUsdc={state.wallet.activeUsdcBalance}
        solPrice={state.oracle.sol}
        alpha={state.alpha}
        omega={state.omega}
        rift={state.rift}
        correlation={state.correlation}
        txReceipts={state.txReceipts}
        epochPda={state.onChain.epochPda}
        isUserOwnedEpoch={state.onChain.isUserOwnedEpoch}
        lastPresetUsed={state.lastPresetUsed}
        splitAmount={splitAmount}
        onSplitAmountChange={setSplitAmount}
        customPopoverOpen={customPopoverOpen}
        onCustomPopoverChange={setCustomPopoverOpen}
        customAlphaSide={customAlphaSide}
        customAlphaLev={customAlphaLev}
        customOmegaSide={customOmegaSide}
        customOmegaLev={customOmegaLev}
        onCustomChange={handleCustomChange}
        onSoundClick={handleSoundClick}
        actions={actions}
      />

      {/* Transient Devnet / Sim Transaction Toast Tray */}
      <TxToastTray
        toasts={state.activeToasts}
        onDismiss={actions.dismissToast}
      />

      {/* Protocol Proof, Interactive pm-AMM Curve & Tx Receipt Drawer */}
      <ProtocolDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        rift={state.rift}
        correlation={state.correlation}
        solvency={state.solvency}
        onChain={state.onChain}
        txReceipts={state.txReceipts}
        nowMs={nowMs}
        actions={actions}
      />

      {/* Wavefunction Collapse Shareable Replay Modal */}
      <CollapseModal
        summary={activeCollapseSummary}
        onClaimAndNext={handleClaimAndNextEpoch}
        onReplayDemo={handleReplayDemo}
        onDismiss={handleDismissCollapseModal}
      />

      {/* Interactive Spotlight Coach-Marks Product Tour (opens on load, instant cancel) */}
      <ProductTour
        open={tourOpen}
        onClose={handleCloseTour}
        onStartDemo={handleStartDemoFromTour}
        onSoundClick={handleSoundClick}
      />
    </div>
  );
}

export default function App() {
  return (
    <CockpitErrorBoundary>
      <SchismCockpit />
    </CockpitErrorBoundary>
  );
}
