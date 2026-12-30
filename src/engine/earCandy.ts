/**
 * RhythmAcademy v4.1.0 — Motor Procedural "Ear-Candy" de Alta Calidad Sonora.
 *
 * Ingeniería de sonido audiófila (100% Web Audio API procedural, cero archivos externos
 * y cero `setInterval` / `setTimeout`):
 *   - Escala pentatónica lidia luminosa (C5–C6) para navegación musical placentera.
 *   - Proporciones puras de la serie armónica (Temperamento Justo) para combos,
 *     coronas, logros y ascensos de liga ELO sin batimientos.
 *   - Bus maestro con filtro lowpass sedoso (4.2 kHz), micro-reflexiones estéreo
 *     velvet (31 ms L / 47 ms R) y compresor suave (-6 dB) para cero clipping.
 *   - Auto-ducking estricto cuando el micrófono está capturando sin interferencias.
 */

export type EarCandyMode = 'studio' | 'subtle' | 'off';

export type EarCandyCue =
  | 'hover'
  | 'nav'
  | 'toggle_on'
  | 'toggle_off'
  | 'combo'
  | 'crown_1'
  | 'crown_2'
  | 'crown_3'
  | 'achievement'
  | 'elo_rank_up'
  | 'gentle_nudge';

export interface SonicVisualImpulse {
  color: string;
  intensity: number; // 0..1
  frequencyHz: number;
}

export const EAR_CANDY_STORAGE_KEY = 'rhythm_academy_ear_candy_v4';

/** Escala lidia luminosa C5–C6 (frecuencias exactas A4 = 440 Hz) */
export const LYDIAN_PENTATONIC_HZ: readonly number[] = [
  523.2511, // C5
  587.3295, // D5
  659.2551, // E5
  739.9888, // F#5 (cuarta lidia luminosa)
  783.9909, // G5
  880.0, // A5
  987.7666, // B5
  1046.5023, // C6
];

/** Razones puras de sobretonos / Temperamento Justo para combos y acordes */
export const JUST_OVERTONE_RATIOS: readonly number[] = [
  1,
  9 / 8,
  5 / 4,
  4 / 3,
  3 / 2,
  5 / 3,
  15 / 8,
  2,
];

/**
 * Función pura de cálculo de frecuencias (Hz) por cue, verificable sin AudioContext.
 */
export function computeEarCandyFrequencies(cue: EarCandyCue, indexOrStep = 0): number[] {
  switch (cue) {
    case 'hover':
      return [1450];
    case 'nav': {
      const f = LYDIAN_PENTATONIC_HZ[((indexOrStep % LYDIAN_PENTATONIC_HZ.length) + LYDIAN_PENTATONIC_HZ.length) % LYDIAN_PENTATONIC_HZ.length];
      return [f, f * 1.5]; // Fundamental + 5ª pura (3:2)
    }
    case 'toggle_on':
      return [392.0, 523.2511]; // G4 -> C5 (4ª justa ascendente)
    case 'toggle_off':
      return [523.2511, 392.0]; // C5 -> G4
    case 'combo': {
      const ratio = JUST_OVERTONE_RATIOS[Math.max(0, Math.min(7, Math.floor(indexOrStep)))];
      return [523.2511 * ratio];
    }
    case 'crown_1':
      return [261.6256, 523.2511, 523.2511 * 1.25, 523.2511 * 1.5]; // C4 + tríada justa C5
    case 'crown_2':
      return [261.6256, 523.2511, 523.2511 * 1.25, 523.2511 * 1.5, 523.2511 * 1.875]; // Cmaj7 justa
    case 'crown_3':
      return [261.6256, 523.2511, 523.2511 * 1.25, 523.2511 * 1.5, 523.2511 * 1.875, 523.2511 * 2.25]; // Cmaj9 justa
    case 'achievement':
      return [523.2511, 523.2511 * 1.25, 523.2511 * 1.5, 523.2511 * 1.875, 523.2511 * 2.25];
    case 'elo_rank_up':
      return [293.6648, 392.0, 523.2511, 523.2511 * 1.25, 523.2511 * 1.5, 523.2511 * 2.25];
    case 'gentle_nudge':
      return [293.6648, 220.0]; // D4 -> A3 madera cálida
  }
}

export class EarCandyEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private mode: EarCandyMode = 'studio';
  private micDucking = false;
  private lastHoverTimeSec = -1;
  private impulseListeners = new Set<(impulse: SonicVisualImpulse) => void>();

  constructor() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const stored = window.localStorage.getItem(EAR_CANDY_STORAGE_KEY);
        if (stored === 'studio' || stored === 'subtle' || stored === 'off') {
          this.mode = stored;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  getMode(): EarCandyMode {
    return this.mode;
  }

  setMode(mode: EarCandyMode): void {
    this.mode = mode;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(EAR_CANDY_STORAGE_KEY, mode);
      }
    } catch {
      // ignore
    }
  }

  setMicDucking(active: boolean): void {
    this.micDucking = Boolean(active);
  }

  isMicDucking(): boolean {
    return this.micDucking;
  }

  onImpulse(cb: (impulse: SonicVisualImpulse) => void): () => void {
    this.impulseListeners.add(cb);
    return () => this.impulseListeners.delete(cb);
  }

  private emitImpulse(color: string, intensity: number, frequencyHz: number): void {
    this.impulseListeners.forEach((cb) => cb({ color, intensity, frequencyHz }));
  }

  private ensureGraph(): { ctx: AudioContext; out: AudioNode } | null {
    if (this.mode === 'off' || this.micDucking) return null;
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;

    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      lp.Q.value = 0.65;

      // Micro-reflexiones estéreo velvet (31 ms L / 47 ms R)
      const delayL = this.ctx.createDelay(0.15);
      delayL.delayTime.value = 0.031;
      const delayR = this.ctx.createDelay(0.15);
      delayR.delayTime.value = 0.047;
      const wetFilter = this.ctx.createBiquadFilter();
      wetFilter.type = 'lowpass';
      wetFilter.frequency.value = 1800;
      const wetGain = this.ctx.createGain();
      wetGain.gain.value = 0.2;
      const panL = this.ctx.createStereoPanner();
      panL.pan.value = -0.55;
      const panR = this.ctx.createStereoPanner();
      panR.pan.value = 0.55;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -6;
      comp.knee.value = 12;
      comp.ratio.value = 3;
      comp.attack.value = 0.005;
      comp.release.value = 0.14;

      const master = this.ctx.createGain();
      master.gain.value = this.mode === 'subtle' ? 0.35 : 0.72;

      lp.connect(master);
      lp.connect(delayL).connect(wetFilter).connect(panL).connect(wetGain);
      lp.connect(delayR).connect(wetFilter).connect(panR).connect(wetGain);
      wetGain.connect(master);
      master.connect(comp).connect(this.ctx.destination);

      this.masterGain = lp;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    return this.masterGain ? { ctx: this.ctx, out: this.masterGain } : null;
  }

  private playTone(
    ctx: AudioContext,
    out: AudioNode,
    freqHz: number,
    startOffsetSec: number,
    durationSec: number,
    peakGain: number,
    pan = 0,
    timbre: 'marimba' | 'bell' | 'wood' = 'marimba'
  ): void {
    const t0 = ctx.currentTime + Math.max(0.002, startOffsetSec);
    const tEnd = t0 + durationSec;

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t0);
    panner.connect(out);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();

    if (timbre === 'bell') {
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freqHz, t0);
      osc2.frequency.setValueAtTime(freqHz * 2.0, t0);
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.006);
      g1.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.exponentialRampToValueAtTime(peakGain * 0.24, t0 + 0.004);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec * 0.55);
    } else if (timbre === 'wood') {
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(freqHz * 1.02, t0);
      osc1.frequency.exponentialRampToValueAtTime(freqHz, t0 + 0.035);
      osc2.frequency.setValueAtTime(freqHz * 1.5, t0);
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.004);
      g1.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.exponentialRampToValueAtTime(peakGain * 0.14, t0 + 0.003);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec * 0.4);
    } else {
      // Marimba-celesta cálida (fundamental + 5ª pura + brillo 4x muy breve)
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freqHz, t0);
      osc2.frequency.setValueAtTime(freqHz * 4.0, t0);
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.005);
      g1.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.exponentialRampToValueAtTime(peakGain * 0.09, t0 + 0.002);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.042);
    }

    osc1.connect(g1).connect(panner);
    osc2.connect(g2).connect(panner);
    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(tEnd + 0.02);
    osc2.stop(tEnd + 0.02);
  }

  playHoverTick(): void {
    if (this.mode !== 'studio') return;
    const g = this.ensureGraph();
    if (!g) return;
    if (this.lastHoverTimeSec >= 0 && g.ctx.currentTime - this.lastHoverTimeSec < 0.048) {
      return;
    }
    this.lastHoverTimeSec = g.ctx.currentTime;
    this.playTone(g.ctx, g.out, 1450, 0, 0.022, 0.018, 0, 'wood');
  }

  playNavSelect(index = 0): void {
    const freqs = computeEarCandyFrequencies('nav', index);
    this.emitImpulse('#1d4ed8', 0.48, freqs[0]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.45 : 1.0;
    const pan = -0.25 + ((index % 5) / 4) * 0.5;
    this.playTone(g.ctx, g.out, freqs[0], 0, 0.24, 0.14 * scale, pan, 'marimba');
    this.playTone(g.ctx, g.out, freqs[1], 0.018, 0.19, 0.055 * scale, -pan * 0.5, 'bell');
  }

  playToggle(enabled: boolean): void {
    const freqs = computeEarCandyFrequencies(enabled ? 'toggle_on' : 'toggle_off');
    this.emitImpulse(enabled ? '#15803d' : '#737373', 0.36, freqs[1]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.45 : 1.0;
    this.playTone(g.ctx, g.out, freqs[0], 0, 0.11, 0.095 * scale, enabled ? -0.15 : 0.15, 'marimba');
    this.playTone(g.ctx, g.out, freqs[1], 0.045, 0.18, 0.11 * scale, enabled ? 0.15 : -0.15, 'bell');
  }

  playCombo(step: number): void {
    const freqs = computeEarCandyFrequencies('combo', step);
    this.emitImpulse('#15803d', 0.62, freqs[0]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.5 : 1.0;
    this.playTone(g.ctx, g.out, freqs[0], 0, 0.32, 0.16 * scale, 0.08, 'bell');
    this.playTone(g.ctx, g.out, freqs[0] * 1.5, 0.025, 0.22, 0.05 * scale, -0.12, 'marimba');
  }

  playCrownAward(crowns: 1 | 2 | 3): void {
    const cue: EarCandyCue = crowns === 3 ? 'crown_3' : crowns === 2 ? 'crown_2' : 'crown_1';
    const freqs = computeEarCandyFrequencies(cue);
    this.emitImpulse('#d97706', 0.85, freqs[freqs.length - 1]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.5 : 1.0;
    freqs.forEach((f, idx) => {
      const pan = idx === 0 ? 0 : -0.38 + (idx / Math.max(1, freqs.length - 1)) * 0.76;
      this.playTone(
        g.ctx,
        g.out,
        f,
        idx * 0.048,
        idx === 0 ? 0.95 : 0.72,
        (idx === 0 ? 0.12 : 0.11) * scale,
        pan,
        idx === 0 ? 'wood' : 'bell'
      );
    });
  }

  playAchievementUnlock(): void {
    const freqs = computeEarCandyFrequencies('achievement');
    this.emitImpulse('#6d28d9', 0.95, freqs[freqs.length - 1]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.55 : 1.0;
    freqs.forEach((f, idx) => {
      const pan = idx % 2 === 0 ? -0.45 : 0.45;
      this.playTone(g.ctx, g.out, f, idx * 0.068, 0.75, 0.12 * scale, pan, 'bell');
    });
  }

  playEloRankUp(): void {
    const freqs = computeEarCandyFrequencies('elo_rank_up');
    this.emitImpulse('#0e6027', 1.0, freqs[freqs.length - 1]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.55 : 1.0;
    freqs.forEach((f, idx) => {
      this.playTone(
        g.ctx,
        g.out,
        f,
        idx * 0.075,
        idx >= freqs.length - 2 ? 1.15 : 0.65,
        0.13 * scale,
        -0.4 + (idx / Math.max(1, freqs.length - 1)) * 0.8,
        'bell'
      );
    });
  }

  playGentleNudge(): void {
    const freqs = computeEarCandyFrequencies('gentle_nudge');
    this.emitImpulse('#b45309', 0.35, freqs[0]);
    const g = this.ensureGraph();
    if (!g) return;
    const scale = this.mode === 'subtle' ? 0.45 : 1.0;
    this.playTone(g.ctx, g.out, freqs[0], 0, 0.16, 0.095 * scale, -0.12, 'wood');
    this.playTone(g.ctx, g.out, freqs[1], 0.09, 0.24, 0.105 * scale, 0.12, 'wood');
  }
}

export const earCandy = new EarCandyEngine();
