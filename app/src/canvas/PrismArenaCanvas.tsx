'use client';

/**
 * SCHISM: RIFT — High-Frequency Canvas 2D Prism Arena Component
 * Pulls mutable FrameSnapshot directly via requestAnimationFrame (ZERO React re-renders per frame).
 * Uses ResizeObserver + devicePixelRatio capped at 2 for crisp OLED telemetry and safe GPU budget.
 */

import { useEffect, useRef } from 'react';
import type {
  CanvasEvent,
  FrameSnapshot,
  GlassFloor,
  HoverTarget,
  MutableQueueRef,
  WorldId,
} from '../types/protocol';
import { PrismRenderer } from './prismRenderer';

export interface PrismArenaCanvasProps {
  /** High-frequency getter pulled each animation frame without React reconciliation */
  getFrameState: () => FrameSnapshot;
  /** Mutable VFX event queue drained each frame by the renderer */
  eventQueueRef: MutableQueueRef<CanvasEvent>;
  /** Fires only when the hovered capsule/floor identity changes (never per-pixel) */
  onHoverItem?: (target: HoverTarget | null) => void;
  /** Quick-click intact glass floor to select leverage/side in the dock */
  onFloorClick?: (world: WorldId, floor: GlassFloor) => void;
  /** Automatically drive procedural Web Audio cues from consumed CanvasEvents (default: true) */
  enableAudioCues?: boolean;
  className?: string;
}

export function PrismArenaCanvas({
  getFrameState,
  eventQueueRef,
  onHoverItem,
  onFloorClick,
  enableAudioCues = true,
  className,
}: PrismArenaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<PrismRenderer | null>(null);

  // Keep latest callbacks & refs accessible inside rAF without restarting the loop
  const getFrameStateRef = useRef(getFrameState);
  getFrameStateRef.current = getFrameState;

  const eventQueueHolderRef = useRef(eventQueueRef);
  eventQueueHolderRef.current = eventQueueRef;

  const callbacksRef = useRef({ onHoverItem, onFloorClick, enableAudioCues });
  callbacksRef.current = { onHoverItem, onFloorClick, enableAudioCues };

  useEffect(() => {
    rendererRef.current?.setCallbacks({
      onHoverItem: (t) => callbacksRef.current.onHoverItem?.(t),
      onFloorClick: (w, f) => callbacksRef.current.onFloorClick?.(w, f),
      enableAudioCues: callbacksRef.current.enableAudioCues,
    });
  }, [onHoverItem, onFloorClick, enableAudioCues]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) return;

    const renderer = new PrismRenderer({
      onHoverItem: (t) => callbacksRef.current.onHoverItem?.(t),
      onFloorClick: (w, f) => callbacksRef.current.onFloorClick?.(w, f),
      enableAudioCues: callbacksRef.current.enableAudioCues,
    });
    rendererRef.current = renderer;

    // Respect prefers-reduced-motion dynamically
    const motionMq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    if (motionMq) {
      renderer.setReducedMotion(motionMq.matches);
    }
    const handleMotionChange = (e: MediaQueryListEvent) => {
      renderer.setReducedMotion(e.matches);
    };
    motionMq?.addEventListener?.('change', handleMotionChange);

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      renderer.resize(w, h, dpr);
    };

    syncSize();

    const resizeObserver = new ResizeObserver(() => {
      syncSize();
    });
    resizeObserver.observe(container);

    // Direct DOM pointer handlers — ZERO React state changes on mouse move
    const toLocal = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const { x, y } = toLocal(ev);
      const hit = renderer.setPointer(x, y, true);
      canvas.style.cursor = hit ? 'pointer' : 'crosshair';
    };

    const handlePointerLeave = () => {
      renderer.setPointer(-9999, -9999, false);
      canvas.style.cursor = 'default';
    };

    const handlePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const { x, y } = toLocal(ev);
      renderer.handleClick(x, y);
    };

    canvas.addEventListener('pointermove', handlePointerMove, { passive: true });
    canvas.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    canvas.addEventListener('pointercancel', handlePointerLeave, { passive: true });
    canvas.addEventListener('pointerdown', handlePointerDown);

    // Main 60fps requestAnimationFrame loop
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (ts: number) => {
      const dt = (ts - lastTs) * 0.001;
      lastTs = ts;

      const snapshot = getFrameStateRef.current();
      const queue = eventQueueHolderRef.current.current;
      renderer.renderFrame(ctx, snapshot, queue, dt);

      if (renderer.hasInteractiveHover()) {
        if (canvas.style.cursor !== 'pointer') canvas.style.cursor = 'pointer';
      } else if (canvas.style.cursor === 'pointer') {
        canvas.style.cursor = 'crosshair';
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      motionMq?.removeEventListener?.('change', handleMotionChange);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('pointercancel', handlePointerLeave);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={
        className
          ? `relative w-full h-full overflow-hidden bg-[#05070B] select-none ${className}`
          : 'relative w-full h-full overflow-hidden bg-[#05070B] select-none'
      }
    >
      <canvas
        ref={canvasRef}
        aria-label="SCHISM: RIFT dual-universe perpetual liquidation arena"
        className="block w-full h-full touch-pan-y"
      />
    </div>
  );
}

export default PrismArenaCanvas;
