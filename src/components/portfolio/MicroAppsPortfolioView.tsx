import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import type {
  MicroAppId,
  PeerCritiqueEntry,
  ProfessionalPortfolioState,
  Radar3DStemState,
  SpottingSectionTag,
} from '../../contracts/v4PortfolioTypes';
import {
  PORTFOLIO_CATALOG,
  computeOverallPortfolioSummary,
  exportPortfolioJSON,
  exportPortfolioMarkdown,
  importPortfolioJSON,
  loadPortfolioState,
  recordMicroAppMilestone,
  savePortfolioState,
} from '../../portfolio/portfolioStore';
import { downloadTextFile } from '../../classroom/exporters';

export interface MicroAppsPortfolioViewProps {
  onOpenStudioTuner: () => void;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SOLFEGE_NAMES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const DIATONIC_STEP: Record<number, number> = {
  0: 0,
  1: 0,
  2: 1,
  3: 1,
  4: 2,
  5: 3,
  6: 3,
  7: 4,
  8: 4,
  9: 5,
  10: 5,
  11: 6,
};

const CHORD_DEFS: Record<'C' | 'G' | 'Am' | 'F', { label: string; pcs: number[] }> = {
  C: { label: 'I · C (Do)', pcs: [0, 4, 7] },
  G: { label: 'V · G (Sol)', pcs: [7, 11, 2] },
  Am: { label: 'vi · Am (La m)', pcs: [9, 0, 4] },
  F: { label: 'IV · F (Fa)', pcs: [5, 9, 0] },
};

const FUNCTION_PROGS: Record<'T' | 'SD' | 'D', { label: string; chords: number[][] }> = {
  T: { label: 'Tónica (T · I)', chords: [[48, 52, 55, 60]] },
  SD: { label: 'Subdominante (SD · IV)', chords: [[53, 57, 60, 65]] },
  D: { label: 'Dominante (D · V7)', chords: [[55, 59, 62, 65]] },
};

const SOUNDPAINTING_CARDS = [
  { id: 'tutti', label: 'TUTTI', detail: 'Todos tocan juntos' },
  { id: 'solo', label: 'SOLO', detail: 'Pasa Carril 4 / solista' },
  { id: 'long', label: 'NOTA LARGA', detail: 'Sostenido continuo' },
  { id: 'stacc', label: 'PUNTILLISMO', detail: 'Ataques cortos / staccato' },
  { id: 'plus', label: '+ DENSIDAD', detail: 'Sumar capas y volumen' },
  { id: 'minus', label: '− DENSIDAD', detail: 'Quitar capas (espacio)' },
  { id: 'mem', label: 'MEMORIA A/B', detail: 'Recuperar patrón anterior' },
  { id: 'stop', label: 'CORTE STOP', detail: 'Silencio total sincronizado' },
] as const;

const CHART_SECTIONS = ['Intro', 'A', 'B', 'Puente', 'Drop / Stop', 'Coda'] as const;

const PULSOLAB_WORKLET_CODE = `
class PortfolioPulsoProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running = false;
    this.bpm = 90;
    this.poly = true;
    this.barSilencing = 'off';
    this.randProb = 0;
    this.alwaysDown = true;
    this.nextA = 0;
    this.nextB = 0;
    this.beatA = 0;
    this.beatB = 0;
    this.volA = 0.55;
    this.volB = 0.4;
    this.voices = [];
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'cfg') Object.assign(this, m);
      if (m.type === 'start') {
        this.running = true;
        this.beatA = 0;
        this.beatB = 0;
        this.nextA = currentFrame + 128;
        this.nextB = currentFrame + 128;
      }
      if (m.type === 'stop') {
        this.running = false;
      }
    };
  }
  ping(freq, gain) {
    this.voices.push({
      p: 0,
      inc: (2 * Math.PI * freq) / sampleRate,
      env: 1,
      d: Math.exp(-1 / (0.025 * sampleRate)),
      g: gain,
    });
  }
  barMuted(barIdx) {
    if (this.barSilencing === '2_2') return (barIdx % 4) >= 2;
    if (this.barSilencing === '4_2') return (barIdx % 6) >= 4;
    return false;
  }
  process(_, outputs) {
    const out = outputs[0][0];
    out.fill(0);
    if (this.running) {
      const spbA = (60 / Math.max(40, Math.min(220, this.bpm))) * sampleRate;
      const spbB = this.poly ? spbA * 1.5 : spbA * 2;
      for (let i = 0; i < out.length; i++) {
        const f = currentFrame + i;
        if (f >= this.nextA) {
          const barIdx = Math.floor(this.beatA / 3);
          const pos = this.beatA % 3;
          const down = pos === 0;
          const muted = this.barMuted(barIdx) || (!(down && this.alwaysDown) && Math.random() < this.randProb);
          if (!muted) this.ping(down ? 1320 : 880, (down ? 0.65 : 0.42) * this.volA);
          this.port.postMessage({ layer: 'A', idx: pos, muted });
          this.beatA++;
          this.nextA += spbA;
        }
        if (this.poly && f >= this.nextB) {
          const barIdx = Math.floor(this.beatB / 2);
          if (!this.barMuted(barIdx)) this.ping(520, 0.55 * this.volB);
          this.port.postMessage({ layer: 'B', idx: this.beatB % 2, muted: this.barMuted(barIdx) });
          this.beatB++;
          this.nextB += spbB;
        }
      }
    }
    for (let v = this.voices.length - 1; v >= 0; v--) {
      const vc = this.voices[v];
      for (let i = 0; i < out.length; i++) {
        out[i] += Math.sin(vc.p) * vc.env * vc.g;
        vc.p += vc.inc;
        vc.env *= vc.d;
      }
      if (vc.env < 0.001) this.voices.splice(v, 1);
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor('portfolio-pulso-proc', PortfolioPulsoProc);
`;

export function MicroAppsPortfolioView({ onOpenStudioTuner }: MicroAppsPortfolioViewProps) {
  const [portfolio, setPortfolio] = useState<ProfessionalPortfolioState>(() =>
    loadPortfolioState()
  );
  const [activeApp, setActiveApp] = useState<MicroAppId>('pulsolab-3-2');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Shared AudioContext for lightweight portfolio micro-apps
  const audioCtxRef = useRef<AudioContext | null>(null);
  const ensureAudioCtx = useCallback(async () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext({ latencyHint: 'interactive' });
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const updatePortfolio = useCallback(
    (updater: (prev: ProfessionalPortfolioState) => ProfessionalPortfolioState) => {
      setPortfolio((prev) => {
        const next = updater(prev);
        savePortfolioState(next);
        return next;
      });
    },
    []
  );

  const unlockMilestone = useCallback(
    (appId: MicroAppId, milestoneId?: string, addedSec = 10) => {
      updatePortfolio((prev) => recordMicroAppMilestone(prev, appId, milestoneId, addedSec));
    },
    [updatePortfolio]
  );

  // ---------- 02 · PulsoLab 3:2 ----------
  const [pulsoRunning, setPulsoRunning] = useState(false);
  const [pulsoBpm, setPulsoBpm] = useState(90);
  const [pulsoMeter, setPulsoMeter] = useState<'4/4' | '3/4' | '6/8'>('4/4');
  const [pulsoPoly, setPulsoPoly] = useState(true);
  const [pulsoBarSilencing, setPulsoBarSilencing] = useState<'off' | '2_2' | '4_2'>('off');
  const [pulsoRandPct, setPulsoRandPct] = useState(0);
  const [pulsoAlwaysDown, setPulsoAlwaysDown] = useState(true);
  const [pulsoVolA, setPulsoVolA] = useState(0.75);
  const [pulsoVolB, setPulsoVolB] = useState(0.65);
  const [pulsoDotA, setPulsoDotA] = useState(-1);
  const [pulsoDotB, setPulsoDotB] = useState(-1);
  const [tapStats, setTapStats] = useState<string>('—');
  const tapTimesRef = useRef<number[]>([]);
  const pulsoNodeRef = useRef<AudioWorkletNode | null>(null);
  const pulsoBlobUrlRef = useRef<string | null>(null);

  const sendPulsoConfig = useCallback(
    (overrides?: Partial<{
      bpm: number;
      poly: boolean;
      barSilencing: 'off' | '2_2' | '4_2';
      randProb: number;
      alwaysDown: boolean;
      volA: number;
      volB: number;
    }>) => {
      pulsoNodeRef.current?.port.postMessage({
        type: 'cfg',
        bpm: overrides?.bpm ?? pulsoBpm,
        poly: overrides?.poly ?? pulsoPoly,
        barSilencing: overrides?.barSilencing ?? pulsoBarSilencing,
        randProb: overrides?.randProb ?? pulsoRandPct / 100,
        alwaysDown: overrides?.alwaysDown ?? pulsoAlwaysDown,
        volA: overrides?.volA ?? pulsoVolA,
        volB: overrides?.volB ?? pulsoVolB,
      });
    },
    [pulsoBpm, pulsoPoly, pulsoBarSilencing, pulsoRandPct, pulsoAlwaysDown, pulsoVolA, pulsoVolB]
  );

  useEffect(() => {
    sendPulsoConfig();
  }, [sendPulsoConfig]);

  const handleTogglePulso = async () => {
    const ctx = await ensureAudioCtx();
    if (!pulsoNodeRef.current) {
      const url = URL.createObjectURL(
        new Blob([PULSOLAB_WORKLET_CODE], { type: 'application/javascript' })
      );
      pulsoBlobUrlRef.current = url;
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'portfolio-pulso-proc', {
        outputChannelCount: [2],
      });
      node.port.onmessage = (e) => {
        const { layer, idx } = e.data as { layer: 'A' | 'B'; idx: number };
        if (layer === 'A') setPulsoDotA(idx);
        else setPulsoDotB(idx);
      };
      node.connect(ctx.destination);
      pulsoNodeRef.current = node;
    }
    if (!pulsoRunning) {
      sendPulsoConfig();
      pulsoNodeRef.current.port.postMessage({ type: 'start' });
      setPulsoRunning(true);
      if (pulsoPoly) unlockMilestone('pulsolab-3-2', 'polyrhythm_3_2_played', 15);
      if (pulsoBarSilencing !== 'off' || pulsoRandPct > 0) {
        unlockMilestone('pulsolab-3-2', 'gap_click_practiced', 15);
      }
    } else {
      pulsoNodeRef.current.port.postMessage({ type: 'stop' });
      setPulsoRunning(false);
    }
  };

  const handlePulsoMeterChange = (next: '4/4' | '3/4' | '6/8') => {
    if (next === '6/8' && pulsoMeter !== '6/8') {
      setPulsoBpm((b) => Math.max(40, Math.round(b * (2 / 3))));
    } else if (next !== '6/8' && pulsoMeter === '6/8') {
      setPulsoBpm((b) => Math.min(220, Math.round(b * (3 / 2))));
    }
    setPulsoMeter(next);
  };

  const handleTapTempo = () => {
    const now = audioCtxRef.current ? audioCtxRef.current.currentTime * 1000 : performance.now();
    const list = tapTimesRef.current;
    if (list.length > 0 && now - list[list.length - 1] > 2500) list.length = 0;
    list.push(now);
    if (list.length > 6) list.shift();
    if (list.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < list.length; i++) diffs.push(list[i] - list[i - 1]);
      const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - avg) ** 2, 0) / diffs.length);
      const bpm = Math.max(40, Math.min(220, Math.round(60000 / avg)));
      setPulsoBpm(bpm);
      setTapStats(`${bpm} BPM · SD ${sd.toFixed(1)} ms`);
      if (diffs.length >= 3 && sd < 25) {
        unlockMilestone('pulsolab-3-2', 'tap_consistency_under_25ms', 12);
      }
    }
  };

  // ---------- 03 · Metalófono 25 DUA ----------
  const [selectedChord, setSelectedChord] = useState<'C' | 'G' | 'Am' | 'F'>('C');
  const [duetBicordMode, setDuetBicordMode] = useState(false);
  const [showNaturalSemitones, setShowNaturalSemitones] = useState(false);
  const [lastMetalMidi, setLastMetalMidi] = useState(60);
  const playedChordsRef = useRef<Set<string>>(new Set());

  const playMetalMidi = async (midi: number) => {
    const ctx = await ensureAudioCtx();
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + 0.95);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.98);
    setLastMetalMidi(midi);
    unlockMilestone('metalofono-25', undefined, 3);
  };

  const handlePlayChord = async () => {
    const def = CHORD_DEFS[selectedChord];
    const pcs = duetBicordMode ? [def.pcs[0], def.pcs[1]] : def.pcs;
    for (let i = 0; i < pcs.length; i++) {
      const m = 60 + (pcs[i] < pcs[0] && i > 0 ? pcs[i] + 12 : pcs[i]);
      void playMetalMidi(m);
    }
    playedChordsRef.current.add(selectedChord);
    if (duetBicordMode) unlockMilestone('metalofono-25', 'duet_bicord_mode_used', 8);
    if (playedChordsRef.current.size >= 4) {
      unlockMilestone('metalofono-25', 'progression_1564_completed', 15);
    }
  };

  // ---------- 04 · Oído Funcional T–SD–D ----------
  const [earTarget, setEarTarget] = useState<'T' | 'SD' | 'D'>('T');
  const [earStreak, setEarStreak] = useState(0);
  const [earFeedback, setEarFeedback] = useState('Escucha la cadencia y elige su función.');
  const [activeChartSection, setActiveChartSection] = useState<string>('Intro');

  const playChordMidis = async (midis: number[], duration = 0.85) => {
    const ctx = await ensureAudioCtx();
    midis.forEach((m) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (m - 69) / 12);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration + 0.04);
    });
  };

  const handlePlayEarPrompt = async (pickNew = false) => {
    let target = earTarget;
    if (pickNew) {
      const pool: Array<'T' | 'SD' | 'D'> = ['T', 'SD', 'D'];
      target = pool[Math.floor(Math.random() * pool.length)];
      setEarTarget(target);
      setEarFeedback('Función reproducida. Selecciona T, SD o D (sin cronómetro).');
    }
    await playChordMidis(FUNCTION_PROGS[target].chords[0], 1.1);
  };

  const handleAnswerEar = (guess: 'T' | 'SD' | 'D') => {
    if (guess === earTarget) {
      const next = earStreak + 1;
      setEarStreak(next);
      setEarFeedback(`Correcto: ${FUNCTION_PROGS[earTarget].label}. Racha: ${next}.`);
      if (next >= 3) unlockMilestone('oido-funcional', 'cadence_3_correct', 15);
      if (next >= 6) unlockMilestone('oido-funcional', 'cadence_6_correct', 20);
    } else {
      setEarStreak(0);
      setEarFeedback(
        `Respuesta: ${FUNCTION_PROGS[earTarget].label}. Vuelve a escuchar y compara tensión.`
      );
    }
  };

  // ---------- 05 · Radar 3D (4 Stems A -> B) ----------
  const [radarScene, setRadarScene] = useState<'A' | 'B'>('A');
  const [selectedStemId, setSelectedStemId] = useState<string>('melody');
  const [radarPlaying, setRadarPlaying] = useState(false);
  const [blindHint, setBlindHint] = useState<string | null>(null);
  const [blindTargetStem, setBlindTargetStem] = useState<string | null>(null);
  const radarNodesRef = useRef<
    Array<{
      osc: OscillatorNode;
      filter: BiquadFilterNode;
      panner: StereoPannerNode;
      gain: GainNode;
      id: string;
    }>
  >([]);

  const activeStems = portfolio.radarScenes[radarScene];

  const syncRadarAudio = useCallback((stems: Radar3DStemState[]) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    radarNodesRef.current.forEach((n) => {
      const stem = stems.find((s) => s.id === n.id);
      if (!stem) return;
      n.filter.frequency.setTargetAtTime(stem.eqHz, ctx.currentTime, 0.04);
      n.panner.pan.setTargetAtTime(stem.pan, ctx.currentTime, 0.04);
      const dryGain = stem.muted ? 0 : stem.gain * (1 - stem.depthReverb * 0.6) * 0.08;
      n.gain.gain.setTargetAtTime(dryGain, ctx.currentTime, 0.04);
    });
  }, []);

  useEffect(() => {
    if (radarPlaying) syncRadarAudio(activeStems);
  }, [activeStems, radarPlaying, syncRadarAudio]);

  const stopRadarAudio = useCallback(() => {
    radarNodesRef.current.forEach((n) => {
      try {
        n.osc.stop();
        n.osc.disconnect();
      } catch {
        // ignore
      }
    });
    radarNodesRef.current = [];
    setRadarPlaying(false);
  }, []);

  const handleToggleRadarAudio = async () => {
    if (radarPlaying) {
      stopRadarAudio();
      return;
    }
    const ctx = await ensureAudioCtx();
    const freqs: Record<string, number> = {
      pulse: 110,
      bass: 65.41,
      harmony: 261.63,
      melody: 392.0,
    };
    const nodes = activeStems.map((stem) => {
      const osc = ctx.createOscillator();
      osc.type = stem.id === 'bass' ? 'sine' : stem.id === 'pulse' ? 'square' : 'triangle';
      osc.frequency.value = freqs[stem.id] ?? 220;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = stem.eqHz;
      const panner = ctx.createStereoPanner();
      panner.pan.value = stem.pan;
      const gain = ctx.createGain();
      gain.gain.value = stem.muted ? 0 : stem.gain * (1 - stem.depthReverb * 0.6) * 0.08;
      osc.connect(filter).connect(panner).connect(gain).connect(ctx.destination);
      osc.start();
      return { osc, filter, panner, gain, id: stem.id };
    });
    radarNodesRef.current = nodes;
    setRadarPlaying(true);
  };

  const updateSelectedStem = (patch: Partial<Radar3DStemState>) => {
    updatePortfolio((prev) => {
      const list = prev.radarScenes[radarScene].map((s) =>
        s.id === selectedStemId ? { ...s, ...patch } : s
      );
      return {
        ...prev,
        radarScenes: { ...prev.radarScenes, [radarScene]: list },
      };
    });
    if (radarScene === 'B') unlockMilestone('radar-3d', 'scene_b_customized', 10);
  };

  // ---------- 06 · Soundpainting & Stop-Engine ----------
  const [activeGesture, setActiveGesture] = useState<string>('tutti');
  const [stopBars, setStopBars] = useState(2);
  const [stopActive, setStopActive] = useState(false);
  const [stopCountdownLabel, setStopCountdownLabel] = useState('Listo');
  const stopEndAudioRef = useRef<number | null>(null);
  const [reentryFeedback, setReentryFeedback] = useState('—');

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (stopActive && stopEndAudioRef.current !== null && audioCtxRef.current) {
        const rem = stopEndAudioRef.current - audioCtxRef.current.currentTime;
        if (rem <= -0.8) {
          setStopActive(false);
          setStopCountdownLabel('En vivo');
          stopEndAudioRef.current = null;
        } else if (rem > 0) {
          setStopCountdownLabel(`STOP · ${rem.toFixed(1)} s`);
        } else {
          setStopCountdownLabel('¡TIEMPO 1!');
        }
      }
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [stopActive]);

  const handleTriggerDropStop = async () => {
    const ctx = await ensureAudioCtx();
    const beatSec = 60 / Math.max(40, pulsoBpm);
    const countInSec = 2 * 4 * beatSec;
    const stopSec = stopBars * 4 * beatSec;
    // Count-in click preview (2 bars = 8 clicks minimal)
    for (let i = 0; i < 4; i++) {
      const t = ctx.currentTime + i * beatSec;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i === 0 ? 1320 : 880;
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.05);
    }
    stopEndAudioRef.current = ctx.currentTime + 4 * beatSec + stopSec;
    void countInSec;
    setStopActive(true);
    setReentryFeedback('Sostén el pulso en silencio y pulsa "Reingresar Tiempo 1"');
    unlockMilestone('stop-engine', 'hybrid_countin_used', 12);
  };

  const handleReentryHit = () => {
    if (!audioCtxRef.current || stopEndAudioRef.current === null) return;
    const errMs = Math.round((audioCtxRef.current.currentTime - stopEndAudioRef.current) * 1000);
    setReentryFeedback(
      `Desvío de reingreso: ${errMs > 0 ? '+' : ''}${errMs} ms (${Math.abs(errMs) <= 120 ? 'Preciso' : 'Ajustar pulso interno'})`
    );
    setStopActive(false);
    stopEndAudioRef.current = null;
    if (Math.abs(errMs) <= 150) {
      unlockMilestone('stop-engine', 'drop_stop_reentry_hit', 15);
    }
  };

  // ---------- 07 · Spotting & Crítica ABP ----------
  const [spottingDurationSec, setSpottingDurationSec] = useState(60);
  const [spottingRunning, setSpottingRunning] = useState(false);
  const [spottingElapsedSec, setSpottingElapsedSec] = useState(0);
  const spottingStartAudioRef = useRef<number | null>(null);
  const [markerSection, setMarkerSection] = useState<SpottingSectionTag>('A');
  const [markerNote, setMarkerNote] = useState('');
  const [decisionInput, setDecisionInput] = useState('');
  const [pcProject, setPcProject] = useState('');
  const [pcAuthor, setPcAuthor] = useState('');
  const [pcStrength, setPcStrength] = useState('');
  const [pcQuestion, setPcQuestion] = useState('');
  const [pcSuggestion, setPcSuggestion] = useState('');
  const [pcAiMode, setPcAiMode] = useState<'none' | 'assistive_only'>('none');
  const [pcAiTools, setPcAiTools] = useState('');

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (spottingRunning && spottingStartAudioRef.current !== null && audioCtxRef.current) {
        const el = audioCtxRef.current.currentTime - spottingStartAudioRef.current;
        if (el >= spottingDurationSec) {
          setSpottingElapsedSec(spottingDurationSec);
          setSpottingRunning(false);
        } else {
          setSpottingElapsedSec(Math.max(0, el));
        }
      }
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [spottingRunning, spottingDurationSec]);

  useEffect(() => {
    return () => {
      pulsoNodeRef.current?.port.postMessage({ type: 'stop' });
      pulsoNodeRef.current?.disconnect();
      if (pulsoBlobUrlRef.current) URL.revokeObjectURL(pulsoBlobUrlRef.current);
      stopRadarAudio();
      void audioCtxRef.current?.close();
    };
  }, [stopRadarAudio]);

  const handleAddSpottingMarker = () => {
    if (!markerNote.trim()) return;
    updatePortfolio((prev) => {
      const nextMarkers = [
        ...prev.spottingMarkers,
        {
          id: `sp_${Date.now()}`,
          timestampSec: Math.round(spottingElapsedSec * 10) / 10,
          section: markerSection,
          cueNote: markerNote.trim(),
        },
      ].sort((a, b) => a.timestampSec - b.timestampSec);
      const updated = { ...prev, spottingMarkers: nextMarkers };
      return recordMicroAppMilestone(
        updated,
        'spotting-abp',
        nextMarkers.length >= 3 ? 'spotting_3_markers' : undefined,
        8
      );
    });
    setMarkerNote('');
  };

  const handleAddDecision = (e: FormEvent) => {
    e.preventDefault();
    if (!decisionInput.trim()) return;
    updatePortfolio((prev) => {
      const nextDecisions = [...prev.technicalDecisions, decisionInput.trim()];
      const updated = { ...prev, technicalDecisions: nextDecisions };
      return recordMicroAppMilestone(
        updated,
        'spotting-abp',
        nextDecisions.length >= 5 ? 'decisions_5_logged' : undefined,
        10
      );
    });
    setDecisionInput('');
  };

  const handleAddPeerCritique = (e: FormEvent) => {
    e.preventDefault();
    if (!pcProject.trim() || !pcStrength.trim()) return;
    const entry: PeerCritiqueEntry = {
      id: `pc_${Date.now()}`,
      createdAtIso: new Date().toISOString(),
      author: pcAuthor.trim() || portfolio.ownerName || 'Autor',
      projectTitle: pcProject.trim(),
      technicalStrength: pcStrength.trim(),
      openQuestion: pcQuestion.trim(),
      actionableSuggestion: pcSuggestion.trim(),
      aiEthicsMode: pcAiMode,
      aiToolsDeclared: pcAiMode === 'assistive_only' ? pcAiTools.trim() : '',
    };
    updatePortfolio((prev) =>
      recordMicroAppMilestone(
        { ...prev, peerCritiques: [entry, ...prev.peerCritiques] },
        'spotting-abp',
        'peer_critique_completed',
        20
      )
    );
    setPcProject('');
    setPcStrength('');
    setPcQuestion('');
    setPcSuggestion('');
    setPcAiTools('');
  };

  const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = importPortfolioJSON(text);
      savePortfolioState(imported);
      setPortfolio(imported);
      setImportFeedback(`Portafolio importado (${imported.ownerName || 'sin nombre'}).`);
    } catch (err) {
      setImportFeedback(
        err instanceof Error ? err.message : 'Error al importar portafolio JSON.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const summary = useMemo(() => computeOverallPortfolioSummary(portfolio), [portfolio]);
  const selectedStem = activeStems.find((s) => s.id === selectedStemId) ?? activeStems[0];

  const metalNotePc = lastMetalMidi % 12;
  const metalNoteOct = Math.floor(lastMetalMidi / 12) - 1;
  const staffStep = (metalNoteOct - 4) * 7 + (DIATONIC_STEP[metalNotePc] ?? 0);
  const staffNoteY = 104 - staffStep * 7;

  return (
    <div className="studio-shell">
      {/* Portfolio Header & KPIs */}
      <section className="studio-card">
        <div className="studio-card-head">
          <div>
            <h2 className="studio-title">Portafolio Profesional de Micro-Apps (ICLG 2027)</h2>
            <p className="studio-sub">
              Seguimiento complementario basado en tu avance real en la app (hitos, minutos y
              evidencias), diseñado para converger en un solo portafolio exportable.
            </p>
          </div>
          <div className="control-group">
            <input
              ref={importInputRef}
              type="file"
              accept=".json"
              className="sr-only"
              onChange={(e) => void handleImportJson(e)}
            />
            <button
              type="button"
              className="btn-hairline btn-sm"
              onClick={() => importInputRef.current?.click()}
            >
              Importar .json
            </button>
            <button
              type="button"
              className="btn-hairline btn-sm"
              onClick={() =>
                downloadTextFile(
                  'portafolio-musical-v4.json',
                  exportPortfolioJSON(portfolio),
                  'application/json'
                )
              }
            >
              Exportar .json
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() =>
                downloadTextFile(
                  'dossier-portafolio-musical-v4.md',
                  exportPortfolioMarkdown(portfolio),
                  'text/markdown'
                )
              }
            >
              Exportar Dossier .md
            </button>
          </div>
        </div>

        {importFeedback && <p className="studio-hint">{importFeedback}</p>}

        <div className="portfolio-meta-row tabular">
          <input
            type="text"
            className="input-editorial"
            placeholder="Tu nombre (titular del portafolio)"
            value={portfolio.ownerName}
            onChange={(e) => updatePortfolio((p) => ({ ...p, ownerName: e.target.value }))}
          />
          <input
            type="text"
            className="input-editorial"
            placeholder="Nivel / Etapa (ej. 8° Básico, I° Medio, Taller)"
            value={portfolio.ownerLevel}
            onChange={(e) => updatePortfolio((p) => ({ ...p, ownerLevel: e.target.value }))}
          />
          <div className="portfolio-kpi">
            <span>Avance global</span>
            <strong>{summary.overallProgressPct}%</strong>
          </div>
          <div className="portfolio-kpi">
            <span>Hitos</span>
            <strong>
              {summary.totalMilestonesUnlocked}/{summary.totalMilestonesTarget}
            </strong>
          </div>
          <div className="portfolio-kpi">
            <span>Práctica activa</span>
            <strong>{summary.totalActiveMinutes.toFixed(1)} m</strong>
          </div>
        </div>
      </section>

      {/* Catalog Selector */}
      <div className="portfolio-catalog-grid">
        {PORTFOLIO_CATALOG.map((manifest) => {
          const rec = portfolio.modules[manifest.id];
          const isActive = activeApp === manifest.id;
          return (
            <button
              key={manifest.id}
              type="button"
              className={`portfolio-app-card ${isActive ? 'active' : ''}`}
              onClick={() => setActiveApp(manifest.id)}
            >
              <div className="portfolio-app-card-top">
                <span className="portfolio-app-num tabular">0{manifest.order}</span>
                <span className="portfolio-app-pct tabular">{rec.masteryPct}%</span>
              </div>
              <strong>{manifest.title}</strong>
              <span className="studio-sub">{manifest.levels.join(' · ')}</span>
              <div className="portfolio-progress-track">
                <div
                  className="portfolio-progress-fill"
                  style={{ width: `${rec.masteryPct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Micro-App Workspace */}
      {activeApp === 'te-tuner' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">01 · TE Tuner &amp; Espectro (Integrado)</h3>
              <p className="studio-sub">
                El afinador completo (±0.1 cent, Igual/Justo/Cuerdas Orquestales/Custom, FFT 0–10
                kHz, 8 parciales, Waveform/Legato y FSM Neon) vive en la vista principal Estudio TE.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                unlockMilestone('te-tuner', 'tuner_calibrated', 10);
                onOpenStudioTuner();
              }}
            >
              Abrir en Estudio TE &amp; Análisis →
            </button>
          </div>
        </section>
      )}

      {activeApp === 'pulsolab-3-2' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">02 · PulsoLab 3:2 &amp; Gap-Click</h3>
              <p className="studio-sub">
                Motor AudioWorklet sample-accurate (cero setInterval) con superposición 3:2,
                Preserve 8th Note, Bar Silencing y Random Beat Silencing.
              </p>
            </div>
            <div className="control-group">
              <button
                type="button"
                className={pulsoRunning ? 'btn-stop' : 'btn-primary'}
                onClick={() => void handleTogglePulso()}
              >
                {pulsoRunning ? '■ Detener' : '▶ Iniciar'}
              </button>
              <button type="button" className="btn-hairline" onClick={handleTapTempo}>
                Tap Tempo
              </button>
            </div>
          </div>

          <div className="studio-toggles-row tabular">
            <label className="studio-field" style={{ width: 90 }}>
              <span>BPM</span>
              <input
                type="number"
                min={40}
                max={220}
                className="input-editorial"
                value={pulsoBpm}
                onChange={(e) => setPulsoBpm(Math.max(40, Math.min(220, Number(e.target.value) || 90)))}
              />
            </label>
            <label className="studio-field">
              <span>Compás (Preserve 8th)</span>
              <select
                className="select-editorial"
                value={pulsoMeter}
                onChange={(e) => handlePulsoMeterChange(e.target.value as '4/4' | '3/4' | '6/8')}
              >
                <option value="4/4">4/4</option>
                <option value="3/4">3/4</option>
                <option value="6/8">6/8</option>
              </select>
            </label>
            <label className="studio-field">
              <span>Bar Silencing</span>
              <select
                className="select-editorial"
                value={pulsoBarSilencing}
                onChange={(e) => setPulsoBarSilencing(e.target.value as 'off' | '2_2' | '4_2')}
              >
                <option value="off">Off</option>
                <option value="2_2">2 audibles / 2 silenciosos</option>
                <option value="4_2">4 audibles / 2 silenciosos</option>
              </select>
            </label>
            <label className="studio-field">
              <span>Random Silence ({pulsoRandPct}%)</span>
              <input
                type="range"
                min={0}
                max={95}
                value={pulsoRandPct}
                onChange={(e) => setPulsoRandPct(Number(e.target.value))}
              />
            </label>
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={pulsoPoly}
                onChange={(e) => setPulsoPoly(e.target.checked)}
              />
              <span>Polirritmia 3:2</span>
            </label>
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={pulsoAlwaysDown}
                onChange={(e) => setPulsoAlwaysDown(e.target.checked)}
              />
              <span>Downbeat siempre</span>
            </label>
          </div>

          <div className="studio-grid-2">
            <div className="studio-card" style={{ padding: 12 }}>
              <div className="studio-card-head">
                <strong>Capa A (Tresillo / Pulso)</strong>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={pulsoVolA}
                  onChange={(e) => setPulsoVolA(Number(e.target.value))}
                />
              </div>
              <div className="pulso-dots-row">
                {[0, 1, 2].map((i) => (
                  <span key={i} className={`pulso-dot ${pulsoDotA === i ? 'on-a' : ''}`}>
                    {i + 1}
                  </span>
                ))}
              </div>
            </div>
            <div className="studio-card" style={{ padding: 12 }}>
              <div className="studio-card-head">
                <strong>Capa B (Binario / Contraste)</strong>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={pulsoVolB}
                  onChange={(e) => setPulsoVolB(Number(e.target.value))}
                />
              </div>
              <div className="pulso-dots-row">
                {[0, 1].map((i) => (
                  <span key={i} className={`pulso-dot ${pulsoDotB === i ? 'on-b' : ''}`}>
                    {i + 1}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <p className="studio-hint tabular">Tap Consistency: <strong>{tapStats}</strong></p>
        </section>
      )}

      {activeApp === 'metalofono-25' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">03 · Metalófono Virtual Cromático (25 Placas DUA)</h3>
              <p className="studio-sub">
                Rango C4–C6 con sostenidos sincronizado con pentagrama en Clave de Sol y modo
                bicordios DUA (1ª+3ª).
              </p>
            </div>
            <div className="control-group">
              <button type="button" className="btn-primary btn-sm" onClick={() => void handlePlayChord()}>
                ▶ Escuchar {CHORD_DEFS[selectedChord].label}
              </button>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={duetBicordMode}
                  onChange={(e) => setDuetBicordMode(e.target.checked)}
                />
                <span>Bicordio DUA</span>
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={showNaturalSemitones}
                  onChange={(e) => {
                    setShowNaturalSemitones(e.target.checked);
                    if (e.target.checked) unlockMilestone('metalofono-25', 'natural_semitones_explored', 5);
                  }}
                />
                <span>Semitonos Mi–Fa / Si–Do</span>
              </label>
            </div>
          </div>

          <div className="studio-chip-row">
            {(Object.keys(CHORD_DEFS) as Array<'C' | 'G' | 'Am' | 'F'>).map((key) => (
              <button
                key={key}
                type="button"
                className={`chip-btn ${selectedChord === key ? 'active' : ''}`}
                onClick={() => setSelectedChord(key)}
              >
                {CHORD_DEFS[key].label}
              </button>
            ))}
          </div>

          <div className="metal-bars-scroll">
            {Array.from({ length: 25 }, (_, i) => 60 + i).map((midi) => {
              const pc = midi % 12;
              const oct = Math.floor(midi / 12) - 1;
              const isSharp = NOTE_NAMES[pc].includes('#');
              const chordPcs = CHORD_DEFS[selectedChord].pcs;
              const activePcs = duetBicordMode ? chordPcs.slice(0, 2) : chordPcs;
              const inChord = activePcs.includes(pc);
              const isNatSemi = showNaturalSemitones && (pc === 4 || pc === 5 || pc === 11 || pc === 0);
              return (
                <button
                  key={midi}
                  type="button"
                  className={`metal-bar ${isSharp ? 'sharp' : 'nat'} ${inChord ? 'hl-chord' : ''} ${isNatSemi ? 'hl-semi' : ''}`}
                  onClick={() => void playMetalMidi(midi)}
                >
                  <span>{SOLFEGE_NAMES[pc]}</span>
                  <small>
                    {NOTE_NAMES[pc]}
                    {oct}
                  </small>
                </button>
              );
            })}
          </div>

          <svg viewBox="0 0 500 130" className="studio-chart-svg" aria-label="Pentagrama Clave de Sol">
            {[0, 1, 2, 3, 4].map((i) => (
              <line key={i} x1="28" y1={34 + i * 14} x2="472" y2={34 + i * 14} stroke="#111111" />
            ))}
            <text x="38" y="88" fontFamily="Georgia, serif" fontSize="56">
              𝄞
            </text>
            {staffStep <= 0 && (
              <line x1="226" y1="104" x2="274" y2="104" stroke="#111111" strokeWidth="1.6" />
            )}
            {NOTE_NAMES[metalNotePc].includes('#') && (
              <text x="218" y={staffNoteY + 6} fontSize="18">
                #
              </text>
            )}
            <ellipse cx="250" cy={staffNoteY} rx="11" ry="7.5" fill="#15803d" />
            <text x="300" y="70" fontSize="14" fontWeight="700" fill="#111111">
              {SOLFEGE_NAMES[metalNotePc]} ({NOTE_NAMES[metalNotePc]}
              {metalNoteOct})
            </text>
          </svg>
        </section>
      )}

      {activeApp === 'oido-funcional' && (
        <section className="studio-card">
          <h3 className="studio-section-title">04 · Oído Funcional (T–SD–D) &amp; Navegación de Charts</h3>
          <p className="studio-sub">{earFeedback}</p>
          <div className="control-group">
            <button type="button" className="btn-primary" onClick={() => void handlePlayEarPrompt(true)}>
              ▶ Nueva función aleatoria
            </button>
            <button type="button" className="btn-hairline" onClick={() => void handlePlayEarPrompt(false)}>
              Repetir acorde
            </button>
          </div>
          <div className="studio-chip-row">
            {(['T', 'SD', 'D'] as const).map((fn) => (
              <button
                key={fn}
                type="button"
                className="btn-hairline"
                onClick={() => handleAnswerEar(fn)}
              >
                {FUNCTION_PROGS[fn].label}
              </button>
            ))}
          </div>
          <hr className="studio-divider" />
          <strong>Navegador Formal de Chart (sin estrés)</strong>
          <div className="studio-chip-row">
            {CHART_SECTIONS.map((sec) => (
              <button
                key={sec}
                type="button"
                className={`chip-btn ${activeChartSection === sec ? 'active' : ''}`}
                onClick={() => {
                  setActiveChartSection(sec);
                  unlockMilestone('oido-funcional', 'chart_navigation_completed', 6);
                }}
              >
                {sec}
              </button>
            ))}
          </div>
        </section>
      )}

      {activeApp === 'radar-3d' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">05 · Radar 3D Interactivo (4 Stems A → B)</h3>
              <p className="studio-sub">
                Eje X = Paneo L/R · Eje Y = Brillo EQ (Hz) · Tamaño = Cercanía/Profundidad.
              </p>
            </div>
            <div className="control-group">
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${radarScene === 'A' ? 'active' : ''}`}
                  onClick={() => {
                    setRadarScene('A');
                    unlockMilestone('radar-3d', 'ab_contrast_toggled', 6);
                  }}
                >
                  Escena A
                </button>
                <button
                  type="button"
                  className={`seg-btn ${radarScene === 'B' ? 'active' : ''}`}
                  onClick={() => {
                    setRadarScene('B');
                    unlockMilestone('radar-3d', 'ab_contrast_toggled', 6);
                  }}
                >
                  Escena B
                </button>
              </div>
              <button
                type="button"
                className={radarPlaying ? 'btn-stop' : 'btn-primary'}
                onClick={() => void handleToggleRadarAudio()}
              >
                {radarPlaying ? '■ Detener mezcla' : '▶ Escuchar 4 stems'}
              </button>
              <button
                type="button"
                className="btn-hairline"
                onClick={() => {
                  const pick = activeStems[Math.floor(Math.random() * activeStems.length)];
                  setBlindTargetStem(pick.id);
                  setBlindHint('Se movió el paneo/filtro de un stem. Haz clic en cuál cambió.');
                }}
              >
                Reto ciego
              </button>
            </div>
          </div>
          {blindHint && <p className="studio-hint">{blindHint}</p>}

          <div className="studio-grid-2">
            <svg viewBox="0 0 420 260" className="studio-chart-svg">
              <line x1="210" y1="0" x2="210" y2="260" stroke="#e5e5e5" strokeDasharray="4 4" />
              <line x1="0" y1="130" x2="420" y2="130" stroke="#e5e5e5" strokeDasharray="4 4" />
              <text x="210" y="14" textAnchor="middle" className="tuner-svg-axis">
                AGUDO (8 kHz)
              </text>
              <text x="210" y="252" textAnchor="middle" className="tuner-svg-axis">
                GRAVE (250 Hz)
              </text>
              <text x="18" y="126" className="tuner-svg-axis">
                L
              </text>
              <text x="394" y="126" className="tuner-svg-axis">
                R
              </text>
              {activeStems.map((stem) => {
                const cx = 210 + stem.pan * 170;
                const cy = 230 - ((Math.min(8000, Math.max(250, stem.eqHz)) - 250) / 7750) * 190;
                const r = 14 + (1 - stem.depthReverb) * 14;
                const isSel = stem.id === selectedStemId;
                return (
                  <g
                    key={stem.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setSelectedStemId(stem.id);
                      if (blindTargetStem) {
                        if (stem.id === blindTargetStem) {
                          setBlindHint(`¡Acertaste! Era ${stem.label}.`);
                          unlockMilestone('radar-3d', 'blind_test_solved', 12);
                        } else {
                          setBlindHint(`No era ${stem.label}; vuelve a probar.`);
                        }
                        setBlindTargetStem(null);
                      }
                    }}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={r}
                      fill={stem.muted ? '#d4d4d4' : isSel ? '#111111' : '#1d4ed8'}
                      opacity={0.85}
                    />
                    <text x={cx} y={cy + 4} textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">
                      {stem.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="studio-card" style={{ padding: 14 }}>
              <strong>Stem seleccionado: {selectedStem.label} (Escena {radarScene})</strong>
              <label className="studio-field">
                <span>Paneo L/R ({selectedStem.pan.toFixed(2)})</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={selectedStem.pan}
                  onChange={(e) => updateSelectedStem({ pan: Number(e.target.value) })}
                />
              </label>
              <label className="studio-field">
                <span>EQ / Brillo ({selectedStem.eqHz} Hz)</span>
                <input
                  type="range"
                  min={250}
                  max={8000}
                  step={50}
                  value={selectedStem.eqHz}
                  onChange={(e) => updateSelectedStem({ eqHz: Number(e.target.value) })}
                />
              </label>
              <label className="studio-field">
                <span>Profundidad / Reverb ({Math.round(selectedStem.depthReverb * 100)}%)</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selectedStem.depthReverb}
                  onChange={(e) => updateSelectedStem({ depthReverb: Number(e.target.value) })}
                />
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={selectedStem.muted}
                  onChange={(e) => updateSelectedStem({ muted: e.target.checked })}
                />
                <span>Mutear stem</span>
              </label>
            </div>
          </div>
        </section>
      )}

      {activeApp === 'stop-engine' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">06 · Soundpainting &amp; Stop-Engine (Ensamble Híbrido)</h3>
              <p className="studio-sub">
                8 señas proyectables de alto contraste + Count-In de 2 compases y corte total Drop/Stop.
              </p>
            </div>
            <div className="control-group">
              <select
                className="select-editorial select-compact"
                value={stopBars}
                onChange={(e) => setStopBars(Number(e.target.value))}
              >
                {[1, 2, 3, 4].map((b) => (
                  <option key={b} value={b}>
                    Stop {b} comp.
                  </option>
                ))}
              </select>
              {!stopActive ? (
                <button type="button" className="btn-primary" onClick={() => void handleTriggerDropStop()}>
                  ▶ Count-In + Drop/Stop
                </button>
              ) : (
                <button type="button" className="btn-stop" onClick={handleReentryHit}>
                  ● Reingresar Tiempo 1
                </button>
              )}
            </div>
          </div>
          <p className="studio-hint tabular">
            Estado: <strong>{stopCountdownLabel}</strong> · {reentryFeedback}
          </p>
          <div className="soundpainting-grid">
            {SOUNDPAINTING_CARDS.map((card) => (
              <button
                key={card.id}
                type="button"
                className={`soundpainting-card ${activeGesture === card.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveGesture(card.id);
                  unlockMilestone('stop-engine', 'gesture_sequence_directed', 6);
                }}
              >
                <strong>{card.label}</strong>
                <span>{card.detail}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {activeApp === 'spotting-abp' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h3 className="studio-section-title">07 · Spotting Audiovisual, Peer Critique &amp; Ética IA</h3>
              <p className="studio-sub tabular">
                Cronómetro por AudioContext: <strong>{spottingElapsedSec.toFixed(1)} s</strong> /{' '}
                {spottingDurationSec} s
              </p>
            </div>
            <div className="control-group">
              <select
                className="select-editorial select-compact"
                value={spottingDurationSec}
                onChange={(e) => setSpottingDurationSec(Number(e.target.value))}
              >
                {[45, 60, 90, 180].map((s) => (
                  <option key={s} value={s}>
                    {s} s
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={spottingRunning ? 'btn-stop' : 'btn-primary'}
                onClick={async () => {
                  const ctx = await ensureAudioCtx();
                  if (!spottingRunning) {
                    spottingStartAudioRef.current = ctx.currentTime - spottingElapsedSec;
                    setSpottingRunning(true);
                  } else {
                    setSpottingRunning(false);
                  }
                }}
              >
                {spottingRunning ? 'Pausar' : 'Iniciar'}
              </button>
              <button
                type="button"
                className="btn-hairline"
                onClick={() => {
                  setSpottingRunning(false);
                  setSpottingElapsedSec(0);
                }}
              >
                Reiniciar
              </button>
            </div>
          </div>

          <div className="studio-toggles-row">
            <select
              className="select-editorial select-compact"
              value={markerSection}
              onChange={(e) => setMarkerSection(e.target.value as SpottingSectionTag)}
            >
              {(['Intro', 'A', 'B', 'Transición', 'Clímax', 'Cierre'] as const).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="input-editorial"
              placeholder="Nota del marcador (ej. corte seco, cambio modal)"
              value={markerNote}
              onChange={(e) => setMarkerNote(e.target.value)}
            />
            <button type="button" className="btn-hairline" onClick={handleAddSpottingMarker}>
              + Marcar {spottingElapsedSec.toFixed(1)}s
            </button>
          </div>

          {portfolio.spottingMarkers.length > 0 && (
            <div className="activity-list tabular">
              {portfolio.spottingMarkers.map((m) => (
                <div key={m.id} className="activity-row">
                  <strong>{m.timestampSec.toFixed(1)} s</strong>
                  <span className="status-pill status-neutral">{m.section}</span>
                  <span>{m.cueNote}</span>
                </div>
              ))}
            </div>
          )}

          <hr className="studio-divider" />

          <form className="verifier-form" onSubmit={handleAddDecision}>
            <input
              type="text"
              className="input-editorial"
              placeholder="Agregar decisión técnico-estética fundamentada (meta ≥5)"
              value={decisionInput}
              onChange={(e) => setDecisionInput(e.target.value)}
            />
            <button type="submit" className="btn-hairline">
              + Decisión ({portfolio.technicalDecisions.length})
            </button>
          </form>

          <hr className="studio-divider" />

          <form className="studio-form-grid" onSubmit={handleAddPeerCritique}>
            <input
              type="text"
              className="input-editorial"
              placeholder="Título de la obra / maqueta"
              value={pcProject}
              onChange={(e) => setPcProject(e.target.value)}
            />
            <input
              type="text"
              className="input-editorial"
              placeholder="Autor / Evaluador"
              value={pcAuthor}
              onChange={(e) => setPcAuthor(e.target.value)}
            />
            <input
              type="text"
              className="input-editorial"
              placeholder="1 acierto técnico"
              value={pcStrength}
              onChange={(e) => setPcStrength(e.target.value)}
            />
            <input
              type="text"
              className="input-editorial"
              placeholder="1 pregunta abierta"
              value={pcQuestion}
              onChange={(e) => setPcQuestion(e.target.value)}
            />
            <input
              type="text"
              className="input-editorial"
              placeholder="1 sugerencia accionable"
              value={pcSuggestion}
              onChange={(e) => setPcSuggestion(e.target.value)}
            />
            <select
              className="select-editorial"
              value={pcAiMode}
              onChange={(e) => setPcAiMode(e.target.value as 'none' | 'assistive_only')}
            >
              <option value="none">Ética IA: Sin uso de IA</option>
              <option value="assistive_only">Ética IA: Solo IA asistiva (stems/limpieza/análisis)</option>
            </select>
            {pcAiMode === 'assistive_only' && (
              <input
                type="text"
                className="input-editorial"
                placeholder="Herramientas IA asistiva declaradas"
                value={pcAiTools}
                onChange={(e) => setPcAiTools(e.target.value)}
              />
            )}
            <button type="submit" className="btn-primary">
              Guardar Peer Critique + Declaración IA
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
