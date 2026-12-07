/**
 * SCHISM: RIFT — Hybrid Studio + Procedural Web Audio Engine
 *
 * Preloads lightweight ElevenLabs studio buffers lazily after the first user gesture
 * (zero autoplay warnings, zero network overhead on silent boot) and pairs them with
 * zero-latency procedural Web Audio synthesis + 100% graceful procedural fallback if
 * any external sample is still loading or unavailable.
 */

const MUTE_STORAGE_KEY = 'schism_rift_muted_v1';

type AudioContextCtor = typeof AudioContext;
type StudioSoundKey = 'shatter' | 'siphon' | 'collapseWin' | 'voiceZeroLoss';

const STUDIO_AUDIO_PATHS: Record<StudioSoundKey, string> = {
  shatter: 'audio/shatter.mp3',
  siphon: 'audio/siphon.mp3',
  collapseWin: 'audio/collapse-win.mp3',
  voiceZeroLoss: 'audio/voice-zero-loss.mp3',
};

function resolveAssetUrl(relPath: string): string {
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
  return `${base}${relPath.replace(/^\/+/, '')}`;
}

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

function readStoredMute(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredMute(muted: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

interface AmbientNodes {
  oscSub: OscillatorNode;
  oscFifth: OscillatorNode;
  oscBeatL: OscillatorNode;
  oscBeatR: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  duckGain: GainNode;
  panner: StereoPannerNode | null;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambient: AmbientNodes | null = null;

  private studioBuffers: Partial<Record<StudioSoundKey, AudioBuffer>> = {};
  private studioPreloadStarted = false;
  private activeVoiceSource: AudioBufferSourceNode | null = null;

  private muted: boolean = readStoredMute();
  private hasUserGesture = false;
  private disposed = false;

  private lastSiphonAt = 0;
  private lastStudioSiphonAt = 0;
  private lastNpcLiqAt = 0;
  private lastWarningAt = 0;
  private lastZeroLossAt = 0;
  private zeroLossSpokenThisRound = false;
  private gestureHooked = false;

  constructor() {
    this.installGestureUnlock();
  }

  private installGestureUnlock(): void {
    if (this.gestureHooked || typeof window === 'undefined') return;
    this.gestureHooked = true;
    const onGesture = () => {
      this.hasUserGesture = true;
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      this.unlock();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true, capture: true });
    window.addEventListener('keydown', onGesture, { passive: true, capture: true });
  }

  /** Lazily initializes or resumes the AudioContext and starts studio MP3 preloading after a user gesture. */
  public unlock(): boolean {
    if (typeof window === 'undefined' || this.disposed) return false;
    this.hasUserGesture = true;
    try {
      if (!this.ctx) {
        const Ctor = getAudioContextCtor();
        if (!Ctor) return false;
        const ctx = new Ctor();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.14;

        const masterGain = ctx.createGain();
        masterGain.gain.value = this.muted ? 0 : 0.72;

        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = masterGain;
        this.noiseBuffer = this.buildNoiseBuffer(ctx, 1.4);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // Headless or policy-blocked context — stay silent gracefully
        });
      }
      if (!this.studioPreloadStarted) {
        this.studioPreloadStarted = true;
        this.preloadStudioBuffers(this.ctx);
      }
      return this.ctx.state === 'running';
    } catch {
      return false;
    }
  }

  private preloadStudioBuffers(ctx: AudioContext): void {
    if (typeof fetch !== 'function') return;
    const entries = Object.entries(STUDIO_AUDIO_PATHS) as Array<[StudioSoundKey, string]>;
    for (const [key, relPath] of entries) {
      void this.loadStudioBuffer(ctx, key, resolveAssetUrl(relPath));
    }
  }

  private async loadStudioBuffer(
    ctx: AudioContext,
    key: StudioSoundKey,
    url: string
  ): Promise<void> {
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok || this.disposed || this.ctx !== ctx) return;
      const arrayBuffer = await response.arrayBuffer();
      if (this.disposed || this.ctx !== ctx || arrayBuffer.byteLength === 0) return;
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      if (!this.disposed && this.ctx === ctx) {
        this.studioBuffers[key] = decoded;
      }
    } catch {
      // Graceful fallback: procedural synthesis remains active with zero console errors
    }
  }

  private ensureReady(allowCreateFromGesture = false): AudioContext | null {
    if (this.muted || this.disposed) return null;
    if (!this.ctx) {
      if (!this.hasUserGesture && !allowCreateFromGesture) {
        return null;
      }
      this.unlock();
    }
    if (!this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      if (this.hasUserGesture || allowCreateFromGesture) {
        void this.ctx.resume().catch(() => {});
      }
      return null;
    }
    return this.ctx;
  }

  private buildNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic xorshift white noise (consistent timbre across browsers)
    let state = 0x5f3759df;
    for (let i = 0; i < length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      data[i] = ((state >>> 0) / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private createPanner(ctx: AudioContext, pan: number): AudioNode {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      return panner;
    }
    return ctx.createGain();
  }

  private ensureAmbient(ctx: AudioContext): AmbientNodes | null {
    if (this.ambient) return this.ambient;
    if (!this.masterGain) return null;
    try {
      const now = ctx.currentTime;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, now);
      filter.Q.setValueAtTime(0.85, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);

      const duckGain = ctx.createGain();
      duckGain.gain.setValueAtTime(1.0, now);

      const panner =
        typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

      // Soft warm A1 foundation + E2 harmonic fifth + gentle binaural quantum shimmer
      const oscSub = ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(55, now);
      const gSub = ctx.createGain();
      gSub.gain.value = 0.52;
      oscSub.connect(gSub).connect(filter);

      const oscFifth = ctx.createOscillator();
      oscFifth.type = 'triangle';
      oscFifth.frequency.setValueAtTime(82.41, now);
      const gFifth = ctx.createGain();
      gFifth.gain.value = 0.22;
      oscFifth.connect(gFifth).connect(filter);

      const oscBeatL = ctx.createOscillator();
      oscBeatL.type = 'sine';
      oscBeatL.frequency.setValueAtTime(110.2, now);
      const gBeatL = ctx.createGain();
      gBeatL.gain.value = 0.14;
      oscBeatL.connect(gBeatL).connect(filter);

      const oscBeatR = ctx.createOscillator();
      oscBeatR.type = 'sine';
      oscBeatR.frequency.setValueAtTime(109.8, now);
      const gBeatR = ctx.createGain();
      gBeatR.gain.value = 0.14;
      oscBeatR.connect(gBeatR).connect(filter);

      if (panner) {
        panner.pan.setValueAtTime(0, now);
        filter.connect(gain).connect(duckGain).connect(panner).connect(this.masterGain);
      } else {
        filter.connect(gain).connect(duckGain).connect(this.masterGain);
      }

      oscSub.start(now);
      oscFifth.start(now);
      oscBeatL.start(now);
      oscBeatR.start(now);

      this.ambient = { oscSub, oscFifth, oscBeatL, oscBeatR, filter, gain, duckGain, panner };
      return this.ambient;
    } catch {
      return null;
    }
  }

  /** Smoothly ducks the ambient observatory bed during voice callouts or collapse blooms. */
  private duckAmbient(duckLevel: number, holdSec: number): void {
    if (!this.ctx || !this.ambient) return;
    const now = this.ctx.currentTime;
    const g = this.ambient.duckGain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(clamp(duckLevel, 0.08, 1.0), now, 0.06);
    g.setTargetAtTime(1.0, now + Math.max(0.25, holdSec), 0.36);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    writeStoredMute(muted);
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.035);
    }
  }

  public toggleMute(): boolean {
    const next = !this.muted;
    this.setMuted(next);
    if (!next) {
      this.unlock();
      this.playClick();
    }
    return next;
  }

  /**
   * Subtle dual-detuned observatory drone panning smoothly toward the dominant universe.
   * pAlpha in [0, 1] (1 = ALPHA left, 0 = OMEGA right), tension01 in [0, 1].
   */
  public setAmbientBalance(pAlpha: number, tension01: number, active: boolean): void {
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    if (this.muted || !active) {
      if (this.ambient) {
        this.ambient.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.18);
      }
      return;
    }
    const nodes = this.ensureAmbient(this.ctx);
    if (!nodes) return;

    const now = this.ctx.currentTime;
    const p = clamp(pAlpha, 0, 1);
    const t = clamp(tension01, 0, 1);

    // Subtle pan toward winning timeline (ALPHA sits left, OMEGA sits right)
    if (nodes.panner) {
      const pan = (0.5 - p) * 0.68;
      nodes.panner.pan.setTargetAtTime(pan, now, 0.25);
    }

    // Gentle low-pass opening and micro-detune heartbeat under proximity/expiry tension
    const cutoff = 135 + t * 185;
    const spread = 0.25 + t * 2.1;
    const rootShift = (p - 0.5) * 1.4; // subtle pitch warmth drift between worlds
    const targetVol = 0.022 + t * 0.014; // intentionally very quiet & tasteful

    nodes.filter.frequency.setTargetAtTime(cutoff, now, 0.22);
    nodes.oscSub.frequency.setTargetAtTime(55 + rootShift * 0.35, now, 0.3);
    nodes.oscBeatL.frequency.setTargetAtTime(110 + rootShift + spread, now, 0.2);
    nodes.oscBeatR.frequency.setTargetAtTime(110 + rootShift - spread, now, 0.2);
    nodes.gain.gain.setTargetAtTime(targetVol, now, 0.25);
  }

  /** Tactile micro-switch click (aerospace button press). */
  public playClick(): void {
    const ctx = this.ensureReady(true);
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.024);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  /** Crystalline stereo bifurcation chime when splitting 1 USDC into 1 α + 1 ω. */
  public playSplit(): void {
    this.zeroLossSpokenThisRound = false;
    const ctx = this.ensureReady(true);
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const voices: Array<{
      freq: number;
      endFreq: number;
      pan: number;
      delay: number;
      gain: number;
      dur: number;
    }> = [
      { freq: 523.25, endFreq: 523.25, pan: -0.58, delay: 0.0, gain: 0.11, dur: 0.42 }, // C5 -> ALPHA left
      { freq: 659.25, endFreq: 783.99, pan: 0.58, delay: 0.035, gain: 0.10, dur: 0.45 }, // E5->G5 -> OMEGA right
      { freq: 1046.5, endFreq: 1046.5, pan: -0.32, delay: 0.06, gain: 0.055, dur: 0.36 }, // C6 sparkle
      { freq: 1567.98, endFreq: 1567.98, pan: 0.32, delay: 0.085, gain: 0.04, dur: 0.32 }, // G6 sparkle
    ];

    for (const v of voices) {
      const t0 = now + v.delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(v.freq, t0);
      if (v.endFreq !== v.freq) {
        osc.frequency.exponentialRampToValueAtTime(v.endFreq, t0 + 0.09);
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(v.gain, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + v.dur);

      const panner = this.createPanner(ctx, v.pan);
      osc.connect(g).connect(panner).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + v.dur + 0.02);
    }

    // Center prism transient ping
    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(261.63, now);
    sub.frequency.exponentialRampToValueAtTime(196.0, now + 0.16);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.08, now);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    sub.connect(sg).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.2);
  }

  /** Tight sub-punch + crisp precision lock-in when launching dual perp capsules. */
  public playLaunch(): void {
    const ctx = this.ensureReady(true);
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Sub kick punch
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(44, now + 0.11);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.24, now);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    sub.connect(sg).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.19);

    // Airlock metallic snap
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.07);
      bp.Q.value = 2.0;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.11, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      noise.connect(bp).connect(ng).connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.09);
    }

    // Crisp harmonic lock-in confirmation
    const lockFreqs = [880, 1318.51];
    lockFreqs.forEach((freq, idx) => {
      const t0 = now + 0.025 + idx * 0.032;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.075, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      osc.connect(g).connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + 0.17);
    });
  }

  /** Rising harmonic plasma shimmer pulsed while holding SIPHON (studio layer + telemetry pulse). */
  public playSiphonTick(progress01 = 0.5): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastSiphonAt < 58) return;
    this.lastSiphonAt = nowMs;

    const now = ctx.currentTime;
    const p = clamp(progress01, 0, 1);
    const studioBuf = this.studioBuffers.siphon;

    if (studioBuf && nowMs - this.lastStudioSiphonAt >= 640) {
      this.lastStudioSiphonAt = nowMs;
      const src = ctx.createBufferSource();
      src.buffer = studioBuf;
      src.playbackRate.setValueAtTime(0.92 + p * 0.28, now);

      const dur = Math.min(studioBuf.duration / (0.92 + p * 0.28), 0.94);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.42, now + 0.025);
      sg.gain.setValueAtTime(0.42, now + Math.max(0.04, dur - 0.18));
      sg.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(sg).connect(this.masterGain);
      src.start(now);
      src.stop(now + dur + 0.02);
    }

    // Crisp zero-latency pitch-tracking harmonic tick (full strength if studio sample still loading)
    const synthScale = studioBuf ? 0.52 : 1.0;
    this.playProceduralSiphonTick(ctx, p, synthScale);
  }

  private playProceduralSiphonTick(ctx: AudioContext, p: number, gainScale: number): void {
    if (!this.masterGain) return;
    const now = ctx.currentTime;
    const baseFreq = 360 + p * 540;

    // Harmonic plasma carrier + fifth
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, now + 0.085);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = 'triangle';
    oscHarm.frequency.setValueAtTime(baseFreq * 1.5, now);
    oscHarm.frequency.exponentialRampToValueAtTime(baseFreq * 1.76, now + 0.085);

    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(baseFreq * 1.6, now);
    lp.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.068 * gainScale, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

    osc.connect(lp);
    oscHarm.connect(lp);
    lp.connect(g).connect(this.masterGain);
    osc.start(now);
    oscHarm.start(now);
    osc.stop(now + 0.115);
    oscHarm.stop(now + 0.115);

    // Subtle crisp arc filament hiss
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2800 + p * 2400, now);
      hp.Q.value = 3.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.028 * gainScale, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      noise.connect(hp).connect(ng).connect(this.masterGain);
      noise.start(now, (p * 0.7) % 1.0);
      noise.stop(now + 0.065);
    }
  }

  /**
   * Calm aerospace mission-control callout: "Omega timeline liquidated. Zero real loss."
   * Plays at most once per round with a cooldown and gently ducks the ambient drone.
   */
  public playZeroLossCallout(delaySec = 0.34): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;

    const nowMs = performance.now();
    if (
      this.zeroLossSpokenThisRound ||
      this.activeVoiceSource !== null ||
      nowMs - this.lastZeroLossAt < 25_000
    ) {
      return;
    }

    const buf = this.studioBuffers.voiceZeroLoss;
    if (!buf) return;

    this.zeroLossSpokenThisRound = true;
    this.lastZeroLossAt = nowMs;

    const startAt = ctx.currentTime + Math.max(0, delaySec);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const vg = ctx.createGain();
    vg.gain.setValueAtTime(0.0001, startAt);
    vg.gain.linearRampToValueAtTime(0.84, startAt + 0.02);

    src.connect(vg).connect(this.masterGain);
    this.activeVoiceSource = src;
    src.onended = () => {
      if (this.activeVoiceSource === src) {
        this.activeVoiceSource = null;
      }
    };

    this.duckAmbient(0.22, Math.max(0.5, delaySec + buf.duration));
    src.start(startAt);
  }

  /**
   * Layered glass liquidation destruction:
   * Plays studio tempered-glass shatter + sub impact when decoded (with seamless procedural
   * fallback) and fires the once-per-round mission-control Zero-Real-Loss callout for the user.
   */
  public playGlassShatter(isUser: boolean, isZeroRealLoss = true): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const studioBuf = this.studioBuffers.shatter;
    if (studioBuf) {
      const src = ctx.createBufferSource();
      src.buffer = studioBuf;
      const rate = isUser ? 1.0 : 1.07 + ((Math.floor(performance.now()) % 7) * 0.012);
      src.playbackRate.setValueAtTime(rate, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(isUser ? 0.74 : 0.32, now);

      src.connect(g).connect(this.masterGain);
      src.start(now);

      // Subtle sub-octave chest punch layered beneath studio shatter for user hitstop weight
      if (isUser) {
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(96, now);
        sub.frequency.exponentialRampToValueAtTime(42, now + 0.32);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.16, now);
        sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
        sub.connect(sg).connect(this.masterGain);
        sub.start(now);
        sub.stop(now + 0.38);
      }
    } else {
      this.playProceduralGlassShatter(ctx, isUser);
    }

    if (isUser && isZeroRealLoss) {
      this.playZeroLossCallout(0.36);
    }
  }

  private playProceduralGlassShatter(ctx: AudioContext, isUser: boolean): void {
    if (!this.masterGain) return;
    const now = ctx.currentTime;
    const intensity = isUser ? 1.0 : 0.45;

    // 1. Crisp crack transient + bandpass crystalline noise wash
    if (this.noiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1900, now);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.24 * intensity, now);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      crack.connect(hp).connect(cg).connect(this.masterGain);
      crack.start(now);
      crack.stop(now + 0.055);

      const spray = ctx.createBufferSource();
      spray.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4800, now);
      bp.frequency.exponentialRampToValueAtTime(2100, now + (isUser ? 0.36 : 0.2));
      bp.Q.value = 1.25;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.006);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + (isUser ? 0.38 : 0.22));
      spray.connect(bp).connect(sg).connect(this.masterGain);
      spray.start(now, 0.12);
      spray.stop(now + (isUser ? 0.41 : 0.24));
    }

    // 2. Staggered high metallic shard pings (inharmonic tempered glass ratios)
    const shardFreqs = isUser
      ? [2180, 2940, 3490, 4120, 4870, 5620, 3190, 6240, 2610]
      : [2740, 3680, 4620, 5410];

    shardFreqs.forEach((f, i) => {
      const delay = i === 0 ? 0 : 0.008 + i * (isUser ? 0.017 : 0.014);
      const t0 = now + delay;
      const dur = (isUser ? 0.14 : 0.09) + (i % 3) * 0.045;
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, t0 + dur);

      const g = ctx.createGain();
      const peak = (0.068 - i * 0.0045) * intensity;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.008, peak), t0 + 0.0025);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      const pan = (i % 2 === 0 ? -1 : 1) * (0.2 + (i % 4) * 0.2);
      const panner = this.createPanner(ctx, pan);
      osc.connect(g).connect(panner).connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + dur + 0.015);
    });

    // 3. Punchy 55Hz octave sub drop (dramatic for user liquidation)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isUser ? 110 : 92, now);
    sub.frequency.exponentialRampToValueAtTime(isUser ? 55 : 48, now + 0.09);
    sub.frequency.exponentialRampToValueAtTime(isUser ? 38 : 42, now + (isUser ? 0.42 : 0.18));

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(isUser ? 0.34 : 0.12, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + (isUser ? 0.46 : 0.2));
    sub.connect(subGain).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + (isUser ? 0.48 : 0.22));
  }

  /** Subtle muted sonar tick for background NPC liquidations. */
  public playNpcLiq(): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastNpcLiqAt < 180) return;
    this.lastNpcLiqAt = nowMs;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.09);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.042, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.125);
  }

  /** Taut precision clock tick in final 10 seconds before wavefunction collapse. */
  public playLateWarning(secondsLeft = 10): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastWarningAt < 320) return;
    this.lastWarningAt = nowMs;

    const now = ctx.currentTime;
    const urgent = secondsLeft <= 3;
    const freq = urgent ? 1560 : 1080;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + 0.042);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(urgent ? 0.095 : 0.055, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /** Expansive studio wavefunction collapse resonance bloom on winning collapse (with procedural fallback). */
  public playCollapseWin(): void {
    this.zeroLossSpokenThisRound = false;
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const studioBuf = this.studioBuffers.collapseWin;
    if (studioBuf) {
      const src = ctx.createBufferSource();
      src.buffer = studioBuf;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.78, now);
      src.connect(g).connect(this.masterGain);
      this.duckAmbient(0.24, Math.min(2.4, studioBuf.duration + 0.2));
      src.start(now);
      return;
    }

    this.playProceduralCollapseWin(ctx);
  }

  private playProceduralCollapseWin(ctx: AudioContext): void {
    if (!this.masterGain) return;
    const now = ctx.currentTime;

    // Deep vacuum bass drop
    const bass = ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(98, now);
    bass.frequency.exponentialRampToValueAtTime(36.71, now + 0.72); // D1
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.32, now);
    bg.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
    bass.connect(bg).connect(this.masterGain);
    bass.start(now);
    bass.stop(now + 1.3);

    // Sweeping low-pass bus for Cmaj9 shimmer chord
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(320, now);
    lp.frequency.exponentialRampToValueAtTime(3600, now + 0.35);
    lp.frequency.exponentialRampToValueAtTime(900, now + 1.85);
    lp.Q.value = 0.7;
    lp.connect(this.masterGain);

    // Cmaj9: C3, G3, B3, D4, E4, G4
    const chord = [
      { freq: 130.81, pan: -0.25, gain: 0.075 },
      { freq: 196.0, pan: 0.25, gain: 0.07 },
      { freq: 246.94, pan: -0.5, gain: 0.055 },
      { freq: 293.66, pan: 0.5, gain: 0.055 },
      { freq: 329.63, pan: -0.15, gain: 0.05 },
      { freq: 392.0, pan: 0.15, gain: 0.045 },
    ];

    chord.forEach((note, i) => {
      const t0 = now + i * 0.028;
      const osc = ctx.createOscillator();
      osc.type = i < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(note.freq, t0);
      osc.detune.setValueAtTime((i % 2 === 0 ? 1 : -1) * 4.5, t0);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(note.gain, t0 + 0.11);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.75);

      const panner = this.createPanner(ctx, note.pan);
      osc.connect(g).connect(panner).connect(lp);
      osc.start(t0);
      osc.stop(t0 + 1.85);
    });
  }

  /** Restrained filtered downward sweep + subtle ash hiss on losing collapse. */
  public playCollapseLoss(): void {
    this.zeroLossSpokenThisRound = false;
    const ctx = this.ensureReady();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(920, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + 0.85);
    lp.Q.value = 1.4;
    lp.connect(this.masterGain);

    const freqs = [220, 261.63, 164.81];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.02);
      osc.frequency.exponentialRampToValueAtTime(f * 0.36, now + 0.88);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.085, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.92);
      osc.connect(g).connect(lp);
      osc.start(now);
      osc.stop(now + 0.96);
    });

    if (this.noiseBuffer) {
      const ash = ctx.createBufferSource();
      ash.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(380, now + 0.65);
      bp.Q.value = 0.9;
      const ag = ctx.createGain();
      ag.gain.setValueAtTime(0.055, now);
      ag.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
      ash.connect(bp).connect(ag).connect(this.masterGain);
      ash.start(now, 0.25);
      ash.stop(now + 0.75);
    }
  }

  public dispose(): void {
    this.disposed = true;
    try {
      if (this.activeVoiceSource) {
        this.activeVoiceSource.stop();
        this.activeVoiceSource = null;
      }
      if (this.ambient) {
        this.ambient.oscSub.stop();
        this.ambient.oscFifth.stop();
        this.ambient.oscBeatL.stop();
        this.ambient.oscBeatR.stop();
        this.ambient = null;
      }
      if (this.ctx) {
        void this.ctx.close();
        this.ctx = null;
      }
      this.masterGain = null;
      this.noiseBuffer = null;
      this.studioBuffers = {};
    } catch {
      // Ignore teardown errors
    }
  }
}

export const soundEngine = new SoundEngine();
