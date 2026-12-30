import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type { IAudioEngine } from '../../engine/AudioBridge';
import {
  TRANSPOSITION_LABELS,
  type CurrentPitchPayload,
  type HarmonicPartialsPayload,
  type InstrumentFamilyMode,
  type NotationSystem,
  type PitchListSortMode,
  type PracticeStreakPayload,
  type SpectrumSnapshot,
  type TemperamentType,
  type TranspositionPreset,
  type TunerConfig,
  type TunerDampingMode,
  type TunerToleranceRange,
  type WaveformPoint,
} from '../../contracts/v4StudioTypes';
import {
  DampedPitchTracker,
  ENGLISH_NAMES,
  computeTargetFrequencyHz,
  createDefaultTunerConfig,
  detectTriadKeyCenter,
  formatNoteBySystem,
} from '../../engine/dsp/temperament';
import { analyzeSpectrumAndHarmonics } from '../../engine/dsp/spectralAnalyzer';
import {
  WaveformPitchBuffer,
  pitchZoneColor,
} from '../../engine/dsp/waveformEnvelope';
import {
  ActivityPitchAggregator,
  PracticeCountdownTimer,
  type ActivityMetricCategory,
  sortPitchActivityList,
} from '../../studio/practiceStreaks';
import {
  PedagogicalFsmEngine,
  createDefaultStudioMutableConfig,
  parseAndApplyAgentDirective,
} from '../../studio/pedagogicalFsm';
import {
  AEC_SCALE_PATTERNS,
  buildAecMusicXML,
  createDefaultAecConfig,
  type AecDirection,
  type AecExerciseConfig,
  type AecExerciseType,
  type AecScalePatternId,
} from '../../studio/aecGenerator';
import {
  IconDailyRings,
  IconSpectralPeak,
  IconStaffPencil,
  IconStringPegs,
  IconTargetWheel,
} from '../icons/TeIcons';
import { earCandy } from '../../engine/earCandy';

export interface TonalStudioViewProps {
  engine: IAudioEngine;
  streakPayload: PracticeStreakPayload;
  onRecordActivity: (category: ActivityMetricCategory, amount: number) => void;
  onStopExternalMetronome?: () => void;
  onUpdateGoalMinutes?: (minutes: number) => void;
  initialTab?: StudioTab;
  onLoadGeneratedMusicXml?: (xml: string, title: string) => void;
  onStudioMilestone?: (event: 'just_temperament' | 'strings_check' | 'spectrum_freeze' | 'aec_generated' | 'sustain_sec', value?: number) => void;
}

export type StudioTab = 'tuner' | 'strings' | 'aec' | 'spectral' | 'streaks';

const STRING_INSTRUMENT_SETS: Record<
  'violin' | 'viola' | 'cello' | 'bass' | 'guitar',
  { label: string; strings: Array<{ name: string; midi: number }> }
> = {
  violin: {
    label: 'Violín',
    strings: [
      { name: 'G3', midi: 55 },
      { name: 'D4', midi: 62 },
      { name: 'A4', midi: 69 },
      { name: 'E5', midi: 76 },
    ],
  },
  viola: {
    label: 'Viola',
    strings: [
      { name: 'C3', midi: 48 },
      { name: 'G3', midi: 55 },
      { name: 'D4', midi: 62 },
      { name: 'A4', midi: 69 },
    ],
  },
  cello: {
    label: 'Violonchelo',
    strings: [
      { name: 'C2', midi: 36 },
      { name: 'G2', midi: 43 },
      { name: 'D3', midi: 50 },
      { name: 'A3', midi: 57 },
    ],
  },
  bass: {
    label: 'Contrabajo',
    strings: [
      { name: 'E1', midi: 28 },
      { name: 'A1', midi: 33 },
      { name: 'D2', midi: 38 },
      { name: 'G2', midi: 43 },
    ],
  },
  guitar: {
    label: 'Guitarra DUA',
    strings: [
      { name: 'E2', midi: 40 },
      { name: 'A2', midi: 45 },
      { name: 'D3', midi: 50 },
      { name: 'G3', midi: 55 },
      { name: 'B3', midi: 59 },
      { name: 'E4', midi: 64 },
    ],
  },
};

const INTERVAL_PRESETS = [
  { id: 'unison', label: 'Unísono', semitones: 0 },
  { id: 'm3', label: '3ªm', semitones: 3 },
  { id: 'M3', label: '3ªM', semitones: 4 },
  { id: 'P5', label: '5ªJ', semitones: 7 },
  { id: 'P8', label: '8ª', semitones: 12 },
] as const;

const TIMESPAN_OPTIONS = [
  { label: '20 ms', value: 20 },
  { label: '250 ms', value: 250 },
  { label: '2 s', value: 2000 },
  { label: '5 s', value: 5000 },
  { label: '15 s', value: 15000 },
  { label: '60 s', value: 60000 },
];

const RING_SPECS = [
  { key: 'practice_time', label: 'Práctica', color: '#ca8a04', radius: 74 },
  { key: 'metronome', label: 'Metrónomo', color: '#1d4ed8', radius: 62 },
  { key: 'recorder', label: 'Grabador', color: '#b91c1c', radius: 50 },
  { key: 'analysis', label: 'Análisis', color: '#6d28d9', radius: 38 },
  { key: 'te_sounds', label: 'Sonidos TE', color: '#0284c7', radius: 26 },
] as const;

function formatMmSs(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TonalStudioView({
  engine,
  streakPayload,
  onRecordActivity,
  onStopExternalMetronome,
  onUpdateGoalMinutes,
  initialTab,
  onLoadGeneratedMusicXml,
  onStudioMilestone,
}: TonalStudioViewProps) {
  const [tab, setTab] = useState<StudioTab>(initialTab ?? 'tuner');
  const [stringFamily, setStringFamily] = useState<keyof typeof STRING_INSTRUMENT_SETS>('violin');
  const [aecConfig, setAecConfig] = useState<AecExerciseConfig>(() => createDefaultAecConfig());
  const aecCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const aecResult = useMemo(() => buildAecMusicXML(aecConfig), [aecConfig]);

  const playReferenceTone = useCallback(async (midi: number, durSec = 0.75) => {
    if (!aecCtxRef.current) aecCtxRef.current = new AudioContext();
    const ctx = aecCtxRef.current;
    if (ctx.state === 'suspended') await ctx.resume();
    const freq = computeTargetFrequencyHz(midi, {
      ...configRef.current,
      temperament: stringFamily === 'guitar' ? 'Equal' : 'OrchestralStrings',
    });
    const t0 = ctx.currentTime + 0.01;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.001, t0);
    g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + durSec);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + durSec + 0.02);
  }, [stringFamily]);

  const handlePreviewAec = useCallback(async () => {
    if (!aecCtxRef.current) aecCtxRef.current = new AudioContext();
    const ctx = aecCtxRef.current;
    if (ctx.state === 'suspended') await ctx.resume();
    const beatSec = 60 / Math.max(40, aecConfig.bpm);
    let cursor = ctx.currentTime + 0.03;
    for (const n of aecResult.notes) {
      const dur = n.durationQuarters * beatSec;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = 440 * Math.pow(2, (n.midi - 69) / 12);
      g.gain.setValueAtTime(0.001, cursor);
      g.gain.exponentialRampToValueAtTime(0.18, cursor + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, cursor + Math.max(0.08, dur * 0.92));
      o.connect(g).connect(ctx.destination);
      o.start(cursor);
      o.stop(cursor + dur + 0.02);
      cursor += dur;
    }
    earCandy.playToggle(true);
  }, [aecConfig.bpm, aecResult.notes]);
  const [tunerStyle, setTunerStyle] = useState<'target' | 'bar'>('target');
  const [config, setConfig] = useState<TunerConfig>(() => createDefaultTunerConfig());
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [toneCalMaxRatio, setToneCalMaxRatio] = useState(0.65);
  const [showVolumeMeter, setShowVolumeMeter] = useState(true);
  const [showToneMeter, setShowToneMeter] = useState(true);

  // Drones / Auto Reference Notes
  const [droneActive, setDroneActive] = useState(false);
  const [droneRootMidi, setDroneRootMidi] = useState(60); // C4
  const [droneIntervals, setDroneIntervals] = useState<number[]>([0, 7]); // Unísono + 5ª
  const [autoRefFollowMic, setAutoRefFollowMic] = useState(false);
  const [droneGain, setDroneGain] = useState(0.14);
  const [btKeepAlive, setBtKeepAlive] = useState(false);

  // Analysis Freeze & Timespan
  const [spectrumFrozen, setSpectrumFrozen] = useState(false);
  const [waveformFrozen, setWaveformFrozen] = useState(false);
  const [timespanMs, setTimespanMs] = useState(5000);
  const [liveSpectrum, setLiveSpectrum] = useState<SpectrumSnapshot | null>(null);
  const [frozenSpectrum, setFrozenSpectrum] = useState<SpectrumSnapshot | null>(null);
  const [harmonics, setHarmonics] = useState<HarmonicPartialsPayload | null>(null);
  const [currentPitch, setCurrentPitch] = useState<CurrentPitchPayload | null>(null);
  const [micRms, setMicRms] = useState(0);
  const [waveformPoints, setWaveformPoints] = useState<WaveformPoint[]>([]);

  // Activity / Streaks view state
  const [activityViewMode, setActivityViewMode] = useState<'list' | 'grid'>('list');
  const [pitchSortMode, setPitchSortMode] = useState<PitchListSortMode>('note_asc');
  const [hideVeryShortNotes, setHideVeryShortNotes] = useState(false);
  const [activityTick, setActivityTick] = useState(0);

  // Practice Timer (strictly audioTimeSec)
  const [timerMinutes, setTimerMinutes] = useState(5);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerRemainingSec, setTimerRemainingSec] = useState(300);

  // FSM Pedagógica Orchestrator Neon
  const [fsmCommandInput, setFsmCommandInput] = useState('');
  const [fsmFeedback, setFsmFeedback] = useState<string | null>(null);
  const [fsmTick, setFsmTick] = useState(0);
  const [triadHint, setTriadHint] = useState<string | null>(null);

  // Mutable engines (zero timers)
  const trackerRef = useRef<DampedPitchTracker>(new DampedPitchTracker());
  const waveBufferRef = useRef<WaveformPitchBuffer>(new WaveformPitchBuffer());
  const aggregatorRef = useRef<ActivityPitchAggregator>(new ActivityPitchAggregator());
  const fsmRef = useRef<PedagogicalFsmEngine>(new PedagogicalFsmEngine());
  const timerRef = useRef<PracticeCountdownTimer>(new PracticeCountdownTimer());
  const brightnessHistRef = useRef<number[]>([]);
  const configRef = useRef<TunerConfig>(config);
  const toneCalRef = useRef<number>(toneCalMaxRatio);
  const spectrumFrozenRef = useRef<boolean>(spectrumFrozen);
  const micRmsRef = useRef<number>(0);
  const lastSampleAudioSecRef = useRef<number | null>(null);
  const lastActivityFlushAudioSecRef = useRef<number | null>(null);
  const lastDroneFlushAudioSecRef = useRef<number | null>(null);
  const activeMidiTriadRef = useRef<number[]>([]);
  const latestHarmonicsRef = useRef<HarmonicPartialsPayload | null>(null);
  const latestPitchRef = useRef<CurrentPitchPayload | null>(null);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    toneCalRef.current = toneCalMaxRatio;
  }, [toneCalMaxRatio]);

  useEffect(() => {
    spectrumFrozenRef.current = spectrumFrozen;
  }, [spectrumFrozen]);

  // Update drone audio output
  useEffect(() => {
    if (!droneActive) {
      engine.setDroneFrequencies([], 0);
      return;
    }
    const baseMidi = autoRefFollowMic && currentPitch ? currentPitch.midi : droneRootMidi;
    const freqs = droneIntervals
      .slice(0, 3)
      .map((semi) => computeTargetFrequencyHz(baseMidi + semi, config));
    engine.setDroneFrequencies(freqs, droneGain);
  }, [
    droneActive,
    droneRootMidi,
    droneIntervals,
    droneGain,
    autoRefFollowMic,
    currentPitch?.midi,
    config,
    engine,
  ]);

  useEffect(() => {
    engine.setBluetoothKeepAlive(btKeepAlive);
  }, [btKeepAlive, engine]);

  useEffect(() => {
    return () => {
      engine.setDroneFrequencies([], 0);
      engine.setAnalysisStreamEnabled(false);
    };
  }, [engine]);

  // Subscribe to hardware audio pitch & spectral analysis windows
  useEffect(() => {
    const unsubMicLevel = engine.onMicLevel((sample) => {
      micRmsRef.current = sample.rms;
      setMicRms(sample.rms);
      const splitRes = waveBufferRef.current.push({
        audio_time_sec: sample.audioTimeSec,
        rms_amplitude: sample.rms,
        cents_deviation: latestPitchRef.current?.cents_deviation ?? null,
        pitch_zone: sample.rms < 0.012 ? 'silence' : (latestPitchRef.current?.pitch_zone ?? 'silence'),
        midi: latestPitchRef.current?.midi ?? null,
      });
      if (splitRes.silenceSplitTriggered) {
        aggregatorRef.current.splitTimedPassageIfSilent(sample.audioTimeSec);
        setActivityTick((t) => t + 1);
      }
      if (!waveBufferRef.current.isFrozen()) {
        setWaveformPoints(waveBufferRef.current.getVisiblePoints());
      }
    });

    const unsubPitch = engine.onPitchSample((sample) => {
      const cfg = configRef.current;
      const dt =
        lastSampleAudioSecRef.current !== null &&
        sample.audioTimeSec >= lastSampleAudioSecRef.current
          ? Math.min(0.4, sample.audioTimeSec - lastSampleAudioSecRef.current)
          : 0.02;
      lastSampleAudioSecRef.current = sample.audioTimeSec;

      const lastHarm = latestHarmonicsRef.current;
      const tracked = trackerRef.current.update(
        {
          frequencyHz: sample.frequencyHz,
          clarity: sample.clarity,
          rmsAmplitude: micRmsRef.current,
          toneBrightness: lastHarm?.tone_brightness ?? 0.5,
          toneConsistency: lastHarm?.tone_consistency ?? 0.75,
          audioTimeSec: sample.audioTimeSec,
        },
        cfg
      );
      if (!tracked) return;

      latestPitchRef.current = tracked;
      setCurrentPitch(tracked);
      aggregatorRef.current.recordSample(tracked, dt);

      const audioBuf = waveBufferRef.current.getAnalysisPayload();
      const { newCommands } = fsmRef.current.step({
        pitch: tracked,
        harmonics: lastHarm,
        audioBuffer: audioBuf,
        beatVariancePct: 0,
        metronomeBpm: 90,
        audioTimeSec: sample.audioTimeSec,
      });
      if (newCommands.length > 0) {
        setFsmTick((t) => t + 1);
      }
    });

    const unsubWindow = engine.onAnalysisWindow((payload) => {
      const res = analyzeSpectrumAndHarmonics(
        payload.samples,
        payload.sampleRate,
        latestPitchRef.current?.frequency_hz ?? null,
        {
          a4Hz: configRef.current.a4_hz,
          audioTimeSec: payload.audioTimeSec,
          toneCalibrationMaxRatio: toneCalRef.current,
          previousBrightness: brightnessHistRef.current,
        }
      );

      brightnessHistRef.current.push(res.harmonics.tone_brightness);
      if (brightnessHistRef.current.length > 16) brightnessHistRef.current.shift();

      latestHarmonicsRef.current = res.harmonics;
      setHarmonics(res.harmonics);

      if (!spectrumFrozenRef.current) {
        setLiveSpectrum(res.spectrum);
      }
    });

    return () => {
      unsubMicLevel();
      unsubPitch();
      unsubWindow();
    };
  }, [engine]);

  // Animation-frame loop strictly reading hardware audioTimeMs (zero setInterval)
  useEffect(() => {
    let rafId = 0;
    const loop = () => {
      const snap = engine.getClockSnapshot();
      const audioSec = snap.audioTimeMs / 1000;

      // Practice Countdown Timer
      if (timerRef.current.isRunning()) {
        const res = timerRef.current.tick(audioSec);
        setTimerRemainingSec(res.remainingSec);
        if (res.justExpired) {
          setTimerRunning(false);
          setDroneActive(false);
          onStopExternalMetronome?.();
        }
      }

      // Accumulate Analysis & TE Sounds seconds into Streaks rings using hardware audio delta
      if (micActive) {
        if (lastActivityFlushAudioSecRef.current === null) {
          lastActivityFlushAudioSecRef.current = audioSec;
        } else if (audioSec - lastActivityFlushAudioSecRef.current >= 5.0) {
          const dt = Math.min(10, audioSec - lastActivityFlushAudioSecRef.current);
          lastActivityFlushAudioSecRef.current = audioSec;
          onRecordActivity('analysis', dt);
          setActivityTick((t) => t + 1);
        }
      } else {
        lastActivityFlushAudioSecRef.current = null;
      }

      if (droneActive) {
        if (lastDroneFlushAudioSecRef.current === null) {
          lastDroneFlushAudioSecRef.current = audioSec;
        } else if (audioSec - lastDroneFlushAudioSecRef.current >= 5.0) {
          const dt = Math.min(10, audioSec - lastDroneFlushAudioSecRef.current);
          lastDroneFlushAudioSecRef.current = audioSec;
          onRecordActivity('te_sounds', dt);
        }
      } else {
        lastDroneFlushAudioSecRef.current = null;
      }

      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [engine, micActive, droneActive, onRecordActivity, onStopExternalMetronome]);

  const handleToggleMic = useCallback(async () => {
    setMicError(null);
    if (micActive) {
      engine.setAnalysisStreamEnabled(false);
      engine.setMelodicPitchEnabled(false);
      await engine.stopMic();
      setMicActive(false);
      aggregatorRef.current.finalizeActivePassage();
      setActivityTick((t) => t + 1);
      return;
    }
    const ok = await engine.startMic();
    if (!ok) {
      setMicError('No se pudo acceder al micrófono. Verifica permisos del navegador.');
      return;
    }
    engine.setMelodicPitchEnabled(true);
    engine.setAnalysisStreamEnabled(true);
    setMicActive(true);
  }, [engine, micActive]);

  const handleCalibrateToneMeter = useCallback(() => {
    const ratio = latestHarmonicsRef.current?.tone_brightness;
    if (typeof ratio === 'number' && ratio > 0.05) {
      setToneCalMaxRatio(Math.max(0.2, Math.min(1.5, ratio * 1.15)));
    }
  }, []);

  const handleToggleSpectrumFreeze = useCallback(() => {
    if (!spectrumFrozen && liveSpectrum) {
      setFrozenSpectrum(liveSpectrum);
      setSpectrumFrozen(true);
      onStudioMilestone?.('spectrum_freeze');
      earCandy.playToggle(true);
    } else {
      setSpectrumFrozen(false);
      earCandy.playToggle(false);
    }
  }, [spectrumFrozen, liveSpectrum, onStudioMilestone]);

  const handleToggleWaveformFreeze = useCallback(() => {
    const next = !waveformFrozen;
    waveBufferRef.current.setFrozen(next);
    setWaveformFrozen(next);
  }, [waveformFrozen]);

  const handleToggleInterval = (semi: number) => {
    setDroneIntervals((prev) => {
      if (prev.includes(semi)) {
        return prev.length > 1 ? prev.filter((s) => s !== semi) : prev;
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), semi];
      }
      return [...prev, semi];
    });
  };

  const handleTriadKeyPress = (midi: number) => {
    const list = activeMidiTriadRef.current.includes(midi)
      ? activeMidiTriadRef.current.filter((m) => m !== midi)
      : [...activeMidiTriadRef.current.slice(-2), midi];
    activeMidiTriadRef.current = list;
    const detected = detectTriadKeyCenter(list);
    if (detected) {
      setTriadHint(
        `${detected.rootName} ${detected.quality === 'major' ? 'Mayor' : 'Menor'} (Inv. ${detected.inversion})`
      );
      if (config.auto_key_detect) {
        setConfig((c) => ({ ...c, key_center_pc: detected.rootPitchClass }));
      }
    }
    setDroneRootMidi(midi);
  };

  const handleStartPracticeTimer = () => {
    const audioSec = engine.getClockSnapshot().audioTimeMs / 1000;
    timerRef.current.start(timerMinutes * 60, audioSec);
    setTimerRemainingSec(timerMinutes * 60);
    setTimerRunning(true);
  };

  const handleStopPracticeTimer = () => {
    timerRef.current.stop();
    setTimerRunning(false);
  };

  const handleExecuteDirective = (e: FormEvent) => {
    e.preventDefault();
    const cmd = fsmCommandInput.trim();
    if (!cmd) return;
    const mutable = createDefaultStudioMutableConfig();
    mutable.tuner = config;
    const result = parseAndApplyAgentDirective(cmd, mutable);
    setFsmFeedback(`${result.ok ? 'OK' : 'ERR'}: ${result.message}`);
    if (result.ok) {
      setConfig(result.config.tuner);
      if (result.config.spectral_freeze_requested && liveSpectrum) {
        setFrozenSpectrum(liveSpectrum);
        setSpectrumFrozen(true);
      }
      setFsmCommandInput('');
    }
    setFsmTick((t) => t + 1);
  };

  const sortedPitchStats = useMemo(() => {
    void activityTick;
    return sortPitchActivityList(
      aggregatorRef.current.getAllStats(),
      pitchSortMode,
      hideVeryShortNotes
    );
  }, [activityTick, pitchSortMode, hideVeryShortNotes]);

  const timedPassages = useMemo(() => {
    void activityTick;
    return aggregatorRef.current.getTimedPassages();
  }, [activityTick]);

  const audioBufferPayload = useMemo(
    () => waveBufferRef.current.getAnalysisPayload(),
    [waveformPoints]
  );

  const fsmSnapshot = useMemo(() => {
    void fsmTick;
    return fsmRef.current.getSnapshot();
  }, [fsmTick]);

  const pitchCents = currentPitch?.cents_deviation ?? 0;
  const clampedBarPct = Math.max(0, Math.min(100, 50 + pitchCents * 1.6));
  const targetBubbleScale = currentPitch?.is_in_tune
    ? Math.min(1.45, 0.92 + currentPitch.in_tune_sustain_sec * 0.22)
    : 0.9;
  const keyCenterLabel = formatNoteBySystem(config.key_center_pc, 4, config.notation).displayNote;
  const sessionInTunePct =
    sortedPitchStats.length > 0
      ? Math.round(
          (sortedPitchStats.reduce((a, s) => a + s.in_tune_pct, 0) /
            sortedPitchStats.length) *
            10
        ) / 10
      : 0;

  // Build SVG polyline for Spectrum 0..10kHz
  const buildSpectrumPath = (snap: SpectrumSnapshot | null): string => {
    if (!snap || snap.freqs_hz.length === 0) return '';
    return snap.freqs_hz
      .map((f, i) => {
        const x = (Math.min(10000, f) / 10000) * 600;
        const db = snap.magnitudes_db[i];
        const y = 160 - ((db + 100) / 100) * 145;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${Math.max(4, Math.min(160, y)).toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="studio-shell">
      <div className="studio-header-bar">
        <div className="segmented" role="tablist" aria-label="Módulos TonalEnergy Studio">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'tuner'}
            className={`seg-btn icon-tab-btn ${tab === 'tuner' ? 'active' : ''}`}
            onClick={() => {
              setTab('tuner');
              earCandy.playNavSelect(0);
            }}
          >
            <IconTargetWheel size={15} />
            <span>Afinador Wheel</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'strings'}
            className={`seg-btn icon-tab-btn ${tab === 'strings' ? 'active' : ''}`}
            onClick={() => {
              setTab('strings');
              onStudioMilestone?.('strings_check');
              earCandy.playNavSelect(1);
            }}
          >
            <IconStringPegs size={15} />
            <span>Cuerdas TE</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'aec'}
            className={`seg-btn icon-tab-btn ${tab === 'aec' ? 'active' : ''}`}
            onClick={() => {
              setTab('aec');
              earCandy.playNavSelect(2);
            }}
          >
            <IconStaffPencil size={15} />
            <span>Creador AEC</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'spectral'}
            className={`seg-btn icon-tab-btn ${tab === 'spectral' ? 'active' : ''}`}
            onClick={() => {
              setTab('spectral');
              earCandy.playNavSelect(3);
            }}
          >
            <IconSpectralPeak size={15} />
            <span>Espectro &amp; Legato</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'streaks'}
            className={`seg-btn icon-tab-btn ${tab === 'streaks' ? 'active' : ''}`}
            onClick={() => {
              setTab('streaks');
              earCandy.playNavSelect(4);
            }}
          >
            <IconDailyRings size={15} />
            <span>Hábitos &amp; FSM</span>
          </button>
        </div>

        <div className="control-group">
          <div className="studio-timer-pill tabular" title="Practice Timer (reloj de audio)">
            <span>{formatMmSs(timerRemainingSec)}</span>
            {!timerRunning ? (
              <>
                <select
                  aria-label="Minutos de práctica"
                  className="select-editorial select-compact"
                  value={timerMinutes}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    setTimerMinutes(m);
                    setTimerRemainingSec(m * 60);
                  }}
                >
                  {[2, 5, 10, 15, 25].map((m) => (
                    <option key={m} value={m}>
                      {m}m
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-hairline btn-sm"
                  onClick={handleStartPracticeTimer}
                >
                  Iniciar
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-hairline btn-sm"
                onClick={handleStopPracticeTimer}
              >
                Detener
              </button>
            )}
          </div>

          <button
            type="button"
            className={micActive ? 'btn-stop' : 'btn-primary'}
            onClick={() => void handleToggleMic()}
          >
            {micActive ? '■ Detener Micrófono' : '● Activar Micrófono'}
          </button>
        </div>
      </div>

      {micError && <div className="inline-alert error">{micError}</div>}

      {/* ===================== TAB 1: TUNER & DRONES ===================== */}
      {tab === 'tuner' && (
        <div className="studio-grid-2">
          <section className="studio-card studio-tuner-stage">
            <div className="studio-card-head">
              <div>
                <h2 className="studio-title">
                  {tunerStyle === 'target' ? 'Target Tuner' : 'Bar Tuner'}
                </h2>
                <p className="studio-sub">
                  {config.mode} / {config.range} · Damping {config.damping} ·{' '}
                  {config.temperament} ({keyCenterLabel}) · A4 = {config.a4_hz} Hz
                </p>
              </div>
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${tunerStyle === 'target' ? 'active' : ''}`}
                  onClick={() => setTunerStyle('target')}
                >
                  Target
                </button>
                <button
                  type="button"
                  className={`seg-btn ${tunerStyle === 'bar' ? 'active' : ''}`}
                  onClick={() => setTunerStyle('bar')}
                >
                  Bar
                </button>
              </div>
            </div>

            <div className="tuner-visual-row">
              {showVolumeMeter && (
                <div className="volume-bracket" aria-label="Medidor de volumen">
                  <div
                    className="volume-bracket-fill"
                    style={{ height: `${Math.min(100, micRms * 420)}%` }}
                  />
                </div>
              )}

              {tunerStyle === 'target' ? (
                <svg viewBox="0 0 280 260" className="target-tuner-svg" aria-label="Target Wheel Tuner">
                  {/* Rueda cromática radial exterior de 12 segmentos */}
                  {ENGLISH_NAMES.map((noteLbl, idx) => {
                    const startDeg = idx * 30 - 105;
                    const endDeg = startDeg + 27;
                    const rIn = 86;
                    const rOut = 114;
                    const toRad = (deg: number) => (deg * Math.PI) / 180;
                    const x1 = 140 + rOut * Math.cos(toRad(startDeg));
                    const y1 = 130 + rOut * Math.sin(toRad(startDeg));
                    const x2 = 140 + rOut * Math.cos(toRad(endDeg));
                    const y2 = 130 + rOut * Math.sin(toRad(endDeg));
                    const x3 = 140 + rIn * Math.cos(toRad(endDeg));
                    const y3 = 130 + rIn * Math.sin(toRad(endDeg));
                    const x4 = 140 + rIn * Math.cos(toRad(startDeg));
                    const y4 = 130 + rIn * Math.sin(toRad(startDeg));
                    const isDetected = currentPitch && (currentPitch.midi % 12) === idx;
                    const midRad = toRad((startDeg + endDeg) / 2);
                    const tx = 140 + ((rIn + rOut) / 2) * Math.cos(midRad);
                    const ty = 130 + ((rIn + rOut) / 2) * Math.sin(midRad) + 3.5;
                    return (
                      <g key={`seg-${noteLbl}`}>
                        <path
                          d={`M ${x1} ${y1} A ${rOut} ${rOut} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${rIn} ${rIn} 0 0 0 ${x4} ${y4} Z`}
                          fill={
                            isDetected
                              ? currentPitch.is_in_tune
                                ? '#dcfce7'
                                : '#fef3c7'
                              : idx % 2 === 0
                                ? '#f3f4f6'
                                : '#e5e7eb'
                          }
                          stroke={isDetected ? '#d97706' : '#ffffff'}
                          strokeWidth={isDetected ? '2' : '1'}
                        />
                        <text
                          x={tx}
                          y={ty}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight={isDetected ? '800' : '600'}
                          fill={isDetected ? '#111111' : '#525252'}
                        >
                          {noteLbl}
                        </text>
                      </g>
                    );
                  })}
                  {/* Arcos de desviación (sharp arriba, flat abajo) */}
                  <path
                    d="M 62 122 A 78 78 0 0 1 218 122"
                    fill="none"
                    stroke={pitchCents > 2 ? '#6d28d9' : '#e5e5e5'}
                    strokeWidth={pitchCents > 2 ? '13' : '8'}
                    strokeLinecap="round"
                  />
                  <path
                    d="M 62 138 A 78 78 0 0 0 218 138"
                    fill="none"
                    stroke={pitchCents < -2 ? '#b45309' : '#e5e5e5'}
                    strokeWidth={pitchCents < -2 ? '13' : '8'}
                    strokeLinecap="round"
                  />
                  {/* Anillo base */}
                  <circle cx="140" cy="130" r="60" fill="#fafafa" stroke="#d4d4d4" strokeWidth="1.5" />
                  {/* Emblema central sonriente / desconcertado */}
                  <g
                    transform={`translate(140 130) scale(${targetBubbleScale.toFixed(2)})`}
                    style={{ transition: 'transform 120ms ease' }}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="40"
                      fill={
                        !currentPitch
                          ? '#f5f5f5'
                          : currentPitch.is_in_tune
                            ? '#15803d'
                            : '#6d28d9'
                      }
                      stroke={!currentPitch ? '#d4d4d4' : 'none'}
                      strokeWidth="1.5"
                    />
                    <circle cx="-12" cy="-9" r="3.8" fill={!currentPitch ? '#525252' : '#ffffff'} />
                    <circle cx="12" cy="-9" r="3.8" fill={!currentPitch ? '#525252' : '#ffffff'} />
                    {currentPitch?.is_in_tune ? (
                      <path
                        d="M -17 8 Q 0 25 17 8"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    ) : currentPitch ? (
                      <path
                        d="M -13 13 Q 0 3 13 13"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                    ) : (
                      <line
                        x1="-13"
                        y1="11"
                        x2="13"
                        y2="11"
                        stroke="#525252"
                        strokeWidth="3"
                        strokeLinecap="round"
                      />
                    )}
                  </g>
                  <text x="140" y="13" textAnchor="middle" className="tuner-svg-axis">
                    SHARP (+)
                  </text>
                  <text x="140" y="255" textAnchor="middle" className="tuner-svg-axis">
                    FLAT (−)
                  </text>
                </svg>
              ) : (
                <div className="bar-tuner-wrap">
                  <div className="bar-tuner-track">
                    <div className="bar-tuner-center-zone" />
                    <div
                      className="bar-tuner-marker"
                      style={{
                        left: `${clampedBarPct}%`,
                        background: currentPitch
                          ? pitchZoneColor(currentPitch.pitch_zone)
                          : '#525252',
                      }}
                    />
                  </div>
                  <div className="bar-tuner-labels tabular">
                    <span>−30c Bemol</span>
                    <span>0.0c Exacto</span>
                    <span>+30c Sostenido</span>
                  </div>
                </div>
              )}

              {showVolumeMeter && (
                <div className="volume-bracket" aria-label="Medidor de volumen derecho">
                  <div
                    className="volume-bracket-fill"
                    style={{ height: `${Math.min(100, micRms * 420)}%` }}
                  />
                </div>
              )}
            </div>

            <div className="cent-readout-block tabular">
              <div className="cent-note-main">
                {currentPitch ? `${currentPitch.display_note}${currentPitch.octave}` : '—'}
                {config.transposition !== 'concert' && currentPitch && (
                  <span className="transposed-tag">
                    Transposed: {currentPitch.written_note}
                    {currentPitch.written_octave}
                  </span>
                )}
              </div>
              <div
                className="cent-value-big"
                style={{
                  color: currentPitch ? pitchZoneColor(currentPitch.pitch_zone) : '#111111',
                }}
              >
                {currentPitch
                  ? `${currentPitch.cents_deviation > 0 ? '+' : ''}${currentPitch.cents_deviation.toFixed(1)} cents`
                  : '0.0 cents'}
              </div>
              <div className="cent-meta-row">
                <span>
                  {currentPitch ? `${currentPitch.frequency_hz.toFixed(2)} Hz` : '— Hz'}
                </span>
                <span>
                  Objetivo: {currentPitch ? `${currentPitch.target_hz.toFixed(2)} Hz` : '— Hz'}
                </span>
                <span>
                  Ataque:{' '}
                  {currentPitch?.note_start_cents !== null && currentPitch?.note_start_cents !== undefined
                    ? `${currentPitch.note_start_cents > 0 ? '+' : ''}${currentPitch.note_start_cents.toFixed(1)}c`
                    : '—'}
                </span>
                <span>
                  Intervalo:{' '}
                  {currentPitch?.last_interval_semitones !== null &&
                  currentPitch?.last_interval_semitones !== undefined
                    ? `${currentPitch.last_interval_semitones > 0 ? '+' : ''}${currentPitch.last_interval_semitones} st`
                    : '—'}
                </span>
              </div>
            </div>

            {showToneMeter && (
              <div className="tone-meter-block">
                <div className="tone-meter-head">
                  <span>
                    <strong>Tone Meter</strong> · Fundamentales (1–6) ↔ Sobretonos
                  </span>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    onClick={handleCalibrateToneMeter}
                  >
                    Calibrar Tone Meter
                  </button>
                </div>
                <svg viewBox="0 0 300 44" className="tone-meter-svg">
                  <path
                    d="M 20 34 Q 150 4 280 34"
                    fill="none"
                    stroke="#e5e5e5"
                    strokeWidth="12"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 20 34 Q 150 4 280 34"
                    fill="none"
                    stroke="#b91c1c"
                    strokeWidth="4"
                    strokeLinecap="round"
                    opacity={Math.max(0.15, currentPitch?.tone_consistency ?? 0.3)}
                  />
                  <circle
                    cx={20 + (currentPitch?.tone_brightness ?? 0.5) * 260}
                    cy={34 - Math.sin((currentPitch?.tone_brightness ?? 0.5) * Math.PI) * 15}
                    r="7"
                    fill="#111111"
                  />
                </svg>
              </div>
            )}
          </section>

          <section className="studio-card">
            <h3 className="studio-section-title">Configuración Acústica y Temperamento</h3>
            <div className="studio-form-grid">
              <label className="studio-field">
                <span>Modo Instrumental</span>
                <select
                  className="select-editorial"
                  value={config.mode}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, mode: e.target.value as InstrumentFamilyMode }))
                  }
                >
                  <option value="Wind">Wind (Viento)</option>
                  <option value="Strings">Strings (Cuerdas)</option>
                  <option value="Voice">Voice (Voz)</option>
                </select>
              </label>

              <label className="studio-field">
                <span>Rango de Tolerancia</span>
                <select
                  className="select-editorial"
                  value={config.range}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, range: e.target.value as TunerToleranceRange }))
                  }
                >
                  <option value="Wide">Wide (±20 cents)</option>
                  <option value="Medium">Medium (±10 cents)</option>
                  <option value="Fine">Fine (±5 cents)</option>
                  <option value="Ultra-Fine">Ultra-Fine (±2 cents)</option>
                </select>
              </label>

              <label className="studio-field">
                <span>Damping (Amortiguamiento)</span>
                <select
                  className="select-editorial"
                  value={config.damping}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, damping: e.target.value as TunerDampingMode }))
                  }
                >
                  <option value="Slow">Slow (0.45 s)</option>
                  <option value="Normal">Normal (0.18 s)</option>
                  <option value="Fast">Fast (0.06 s)</option>
                </select>
              </label>

              <label className="studio-field">
                <span>Referencia A4 (Hz)</span>
                <input
                  type="number"
                  min={415}
                  max={466}
                  step={0.5}
                  className="input-editorial tabular"
                  value={config.a4_hz}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      a4_hz: Math.max(415, Math.min(466, Number(e.target.value) || 440)),
                    }))
                  }
                />
              </label>

              <label className="studio-field">
                <span>Temperamento</span>
                <select
                  className="select-editorial"
                  value={config.temperament}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, temperament: e.target.value as TemperamentType }))
                  }
                >
                  <option value="Equal">Igual (12-TET)</option>
                  <option value="Just">Justo (5ª +2c · 3ªM −14c · 3ªm +16c)</option>
                  <option value="OrchestralStrings">Cuerdas Orquestales (5as puras)</option>
                  <option value="Custom">Personalizado (Custom)</option>
                </select>
              </label>

              <label className="studio-field">
                <span>Key Center (Tónica)</span>
                <select
                  className="select-editorial"
                  value={config.key_center_pc}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, key_center_pc: Number(e.target.value) }))
                  }
                >
                  {ENGLISH_NAMES.map((name, idx) => (
                    <option key={name} value={idx}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="studio-field">
                <span>Sistema de Notación</span>
                <select
                  className="select-editorial"
                  value={config.notation}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, notation: e.target.value as NotationSystem }))
                  }
                >
                  <option value="english">Inglés (C, D, E)</option>
                  <option value="fixed_solfege">Solfeo Fijo (Do, Re, Mi)</option>
                  <option value="movable_solfege">Solfeo Movible (Do relativo)</option>
                  <option value="germanic">Germánico (C, Cis, H)</option>
                </select>
              </label>

              <label className="studio-field">
                <span>Transposición Instrumental</span>
                <select
                  className="select-editorial"
                  value={config.transposition}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      transposition: e.target.value as TranspositionPreset,
                    }))
                  }
                >
                  {(Object.keys(TRANSPOSITION_LABELS) as TranspositionPreset[]).map((k) => (
                    <option key={k} value={k}>
                      {TRANSPOSITION_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {config.temperament === 'Custom' && (
              <div className="studio-field">
                <span>Ajustes Custom (cents por semitono respecto a Key Center)</span>
                <div className="chromatic-mini-wheel">
                  {ENGLISH_NAMES.map((name, idx) => (
                    <label
                      key={`custom-${name}`}
                      style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}
                    >
                      <span>{ENGLISH_NAMES[(config.key_center_pc + idx) % 12]}</span>
                      <input
                        type="number"
                        min={-50}
                        max={50}
                        step={0.5}
                        className="input-editorial tabular"
                        style={{ padding: '4px 5px', fontSize: 11 }}
                        value={config.custom_offsets_cents[idx] ?? 0}
                        onChange={(e) => {
                          const val = Math.max(-50, Math.min(50, Number(e.target.value) || 0));
                          setConfig((c) => {
                            const nextOffsets = [...c.custom_offsets_cents];
                            nextOffsets[idx] = val;
                            return { ...c, custom_offsets_cents: nextOffsets };
                          });
                        }}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="studio-toggles-row">
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={showVolumeMeter}
                  onChange={(e) => setShowVolumeMeter(e.target.checked)}
                />
                <span>Volume Meter</span>
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={showToneMeter}
                  onChange={(e) => setShowToneMeter(e.target.checked)}
                />
                <span>Tone Meter</span>
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={btKeepAlive}
                  onChange={(e) => setBtKeepAlive(e.target.checked)}
                />
                <span>Bluetooth Keep-Alive (−78 dBFS)</span>
              </label>
            </div>

            <hr className="studio-divider" />

            <div className="studio-card-head">
              <h3 className="studio-section-title">Drones &amp; Auto Reference Notes</h3>
              <button
                type="button"
                className={droneActive ? 'btn-stop' : 'btn-primary'}
                onClick={() => setDroneActive((v) => !v)}
              >
                {droneActive ? '■ Apagar Drone' : '▶ Emitir Drone'}
              </button>
            </div>

            <div className="studio-form-grid">
              <label className="studio-field">
                <span>Nota Base (Pedal)</span>
                <select
                  className="select-editorial"
                  value={droneRootMidi}
                  onChange={(e) => setDroneRootMidi(Number(e.target.value))}
                >
                  {[48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72].map((m) => (
                    <option key={m} value={m}>
                      {ENGLISH_NAMES[m % 12]}
                      {Math.floor(m / 12) - 1}
                    </option>
                  ))}
                </select>
              </label>

              <label className="studio-field">
                <span>Nivel Drone</span>
                <input
                  type="range"
                  min={0.04}
                  max={0.32}
                  step={0.01}
                  className="slider-editorial"
                  value={droneGain}
                  onChange={(e) => setDroneGain(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="studio-chip-row">
              {INTERVAL_PRESETS.map((iv) => (
                <button
                  key={iv.id}
                  type="button"
                  className={`chip-btn ${droneIntervals.includes(iv.semitones) ? 'active' : ''}`}
                  onClick={() => handleToggleInterval(iv.semitones)}
                >
                  {iv.label}
                </button>
              ))}
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={autoRefFollowMic}
                  onChange={(e) => setAutoRefFollowMic(e.target.checked)}
                />
                <span>Seguir micrófono (Auto Ref.)</span>
              </label>
            </div>

            <div className="chromatic-mini-wheel" aria-label="Rueda cromática rápida">
              {ENGLISH_NAMES.map((n, idx) => (
                <button
                  key={n}
                  type="button"
                  className={`wheel-note-btn ${config.key_center_pc === idx ? 'active' : ''}`}
                  onClick={() => handleTriadKeyPress(60 + idx)}
                  title="Clic: fija pedal · 3 notas: auto-detecta tríada mayor/menor"
                >
                  {n}
                </button>
              ))}
            </div>
            {triadHint && <p className="studio-hint">Tríada detectada: <strong>{triadHint}</strong></p>}
          </section>
        </div>
      )}

      {/* ===================== TAB 1B: TE STRING TUNER ===================== */}
      {tab === 'strings' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h2 className="studio-title">TE String Tuner — Cuerdas Orquestales y DUA</h2>
              <p className="studio-sub">
                Quintas puras encadenadas desde LA (A={config.a4_hz} Hz) en cuerdas orquestales. Haz clic en una cuerda para escuchar el tono de referencia.
              </p>
            </div>
            <div className="segmented">
              {(Object.keys(STRING_INSTRUMENT_SETS) as Array<keyof typeof STRING_INSTRUMENT_SETS>).map((fam) => (
                <button
                  key={fam}
                  type="button"
                  className={`seg-btn ${stringFamily === fam ? 'active' : ''}`}
                  onClick={() => {
                    setStringFamily(fam);
                    onStudioMilestone?.('strings_check');
                    earCandy.playToggle(true);
                  }}
                >
                  {STRING_INSTRUMENT_SETS[fam].label}
                </button>
              ))}
            </div>
          </div>

          <div className="string-tuner-board">
            {STRING_INSTRUMENT_SETS[stringFamily].strings.map((st, idx) => {
              const isMatched = currentPitch && currentPitch.midi === st.midi;
              const isInTune = Boolean(isMatched && currentPitch.is_in_tune);
              const isSharp = Boolean(isMatched && currentPitch.cents_deviation > 2);
              const targetHz = computeTargetFrequencyHz(st.midi, {
                ...config,
                temperament: stringFamily === 'guitar' ? 'Equal' : 'OrchestralStrings',
              });
              const thickness = Math.max(2, 6 - idx * 0.7);
              return (
                <button
                  key={st.name}
                  type="button"
                  className={`string-lane ${isInTune ? 'in-tune' : isMatched ? (isSharp ? 'sharp' : 'flat') : ''}`}
                  onClick={() => {
                    void playReferenceTone(st.midi, 1.1);
                    onStudioMilestone?.('strings_check');
                  }}
                >
                  <strong className="string-name">{st.name}</strong>
                  <span className="string-hz tabular">{targetHz.toFixed(1)} Hz</span>
                  <div className="string-wire-wrap">
                    <div className="string-wire" style={{ width: `${thickness}px` }} />
                  </div>
                  <span className="string-status tabular">
                    {isMatched
                      ? `${currentPitch.cents_deviation > 0 ? '+' : ''}${currentPitch.cents_deviation.toFixed(1)}c`
                      : 'Clic: oír'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ===================== TAB 1C: AUTO EXERCISE CREATOR (AEC) ===================== */}
      {tab === 'aec' && (
        <section className="studio-card">
          <div className="studio-card-head">
            <div>
              <h2 className="studio-title">Auto Exercise Creator (AEC → MusicXML 4.0)</h2>
              <p className="studio-sub">
                Genera intervalos, escalas (con giro Galamian) o series armónicas / lip slurs y practícalos directamente en Verovio.
              </p>
            </div>
            <div className="control-group">
              <button type="button" className="btn-hairline" onClick={() => void handlePreviewAec()}>
                ▶ Pre-escuchar
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  onStudioMilestone?.('aec_generated');
                  earCandy.playCombo(3);
                  onLoadGeneratedMusicXml?.(aecResult.musicXml, aecResult.title);
                }}
              >
                Practicar en Partitura &amp; Juez →
              </button>
            </div>
          </div>

          <div className="studio-form-grid">
            <label className="studio-field">
              <span>Tipo de Ejercicio</span>
              <select
                className="select-editorial"
                value={aecConfig.type}
                onChange={(e) => setAecConfig((c) => ({ ...c, type: e.target.value as AecExerciseType }))}
              >
                <option value="scale">Escala / Arpegio</option>
                <option value="interval">Intervalos</option>
                <option value="harmonic_series">Serie Armónica (Lip Slurs)</option>
              </select>
            </label>

            <label className="studio-field">
              <span>Nota Fundamental</span>
              <select
                className="select-editorial"
                value={aecConfig.rootMidi}
                onChange={(e) => setAecConfig((c) => ({ ...c, rootMidi: Number(e.target.value) }))}
              >
                {[48, 50, 52, 53, 55, 57, 58, 60, 62, 64, 65, 67, 69].map((m) => (
                  <option key={m} value={m}>
                    {ENGLISH_NAMES[m % 12]}
                    {Math.floor(m / 12) - 1}
                  </option>
                ))}
              </select>
            </label>

            <label className="studio-field">
              <span>Dirección</span>
              <select
                className="select-editorial"
                value={aecConfig.direction}
                onChange={(e) => setAecConfig((c) => ({ ...c, direction: e.target.value as AecDirection }))}
              >
                <option value="up">Ascendente (Up)</option>
                <option value="down">Descendente (Down)</option>
                <option value="up_down">Asc./Desc. (Up/Down)</option>
                <option value="down_up">Desc./Asc. (Down/Up)</option>
              </select>
            </label>

            <label className="studio-field">
              <span>Tempo (BPM)</span>
              <input
                type="number"
                min={40}
                max={200}
                className="input-editorial tabular"
                value={aecConfig.bpm}
                onChange={(e) =>
                  setAecConfig((c) => ({ ...c, bpm: Math.max(40, Math.min(200, Number(e.target.value) || 96)) }))
                }
              />
            </label>

            {aecConfig.type === 'scale' && (
              <label className="studio-field">
                <span>Patrón de Escala / Acorde</span>
                <select
                  className="select-editorial"
                  value={aecConfig.scalePattern}
                  onChange={(e) =>
                    setAecConfig((c) => ({ ...c, scalePattern: e.target.value as AecScalePatternId }))
                  }
                >
                  {(Object.keys(AEC_SCALE_PATTERNS) as AecScalePatternId[]).map((k) => (
                    <option key={k} value={k}>
                      {AEC_SCALE_PATTERNS[k].label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {aecConfig.type === 'interval' && (
              <label className="studio-field">
                <span>Semitonos del Intervalo</span>
                <select
                  className="select-editorial"
                  value={aecConfig.intervalSemitones}
                  onChange={(e) => setAecConfig((c) => ({ ...c, intervalSemitones: Number(e.target.value) }))}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => (
                    <option key={s} value={s}>
                      {s} semitonos
                    </option>
                  ))}
                </select>
              </label>
            )}

            {aecConfig.type === 'harmonic_series' && (
              <label className="studio-field">
                <span>Parcial Máximo ({aecConfig.maxHarmonicPartial})</span>
                <input
                  type="range"
                  min={3}
                  max={8}
                  value={aecConfig.maxHarmonicPartial}
                  onChange={(e) => setAecConfig((c) => ({ ...c, maxHarmonicPartial: Number(e.target.value) }))}
                />
              </label>
            )}
          </div>

          <div className="studio-toggles-row">
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={aecConfig.doubleRootLength}
                onChange={(e) => setAecConfig((c) => ({ ...c, doubleRootLength: e.target.checked }))}
              />
              <span>2x Root Length</span>
            </label>
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={aecConfig.returnToRoot}
                onChange={(e) => setAecConfig((c) => ({ ...c, returnToRoot: e.target.checked }))}
              />
              <span>Return to Root</span>
            </label>
            {aecConfig.type === 'scale' && (
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={aecConfig.galamianTurn}
                  onChange={(e) => setAecConfig((c) => ({ ...c, galamianTurn: e.target.checked }))}
                />
                <span>Galamian Turn</span>
              </label>
            )}
          </div>

          <div className="aec-preview-strip tabular">
            <strong>{aecResult.title}</strong>
            <div className="studio-chip-row" style={{ marginTop: 8 }}>
              {aecResult.notes.map((n, idx) => (
                <span key={`${n.midi}-${idx}`} className="status-pill status-neutral">
                  {n.label} ({n.durationQuarters}♩)
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ===================== TAB 2: SPECTRAL & LEGATO ===================== */}
      {tab === 'spectral' && (
        <div className="studio-stack">
          <section className="studio-card" onDoubleClick={handleToggleWaveformFreeze}>
            <div className="studio-card-head">
              <div>
                <h3 className="studio-section-title">Waveform &amp; Plot Pitch (Legato)</h3>
                <p className="studio-sub tabular">
                  Ventana: {timespanMs} ms · Estabilidad:{' '}
                  {Math.round(audioBufferPayload.pitch_stability_score * 100)}% · Gaps Legato:{' '}
                  {audioBufferPayload.legato_gaps_count} · Linealidad Dinámica R²:{' '}
                  {audioBufferPayload.dynamic_slope_linearity.toFixed(2)}
                </p>
              </div>
              <div className="control-group">
                <select
                  className="select-editorial select-compact"
                  value={timespanMs}
                  onChange={(e) => {
                    const ms = Number(e.target.value);
                    setTimespanMs(ms);
                    waveBufferRef.current.setTimespanMs(ms);
                    setWaveformPoints(waveBufferRef.current.getVisiblePoints());
                  }}
                >
                  {TIMESPAN_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`btn-hairline btn-sm ${waveformFrozen ? 'active-toggle' : ''}`}
                  onClick={handleToggleWaveformFreeze}
                >
                  {waveformFrozen ? 'Reanudar' : 'Freeze'}
                </button>
              </div>
            </div>

            <svg viewBox="0 0 600 130" className="studio-chart-svg">
              <line x1="0" y1="65" x2="600" y2="65" stroke="#e5e5e5" strokeDasharray="4 4" />
              {waveformPoints.length > 1 &&
                waveformPoints.map((pt, idx) => {
                  const x = (idx / Math.max(1, waveformPoints.length - 1)) * 600;
                  const h = Math.min(54, pt.rms_amplitude * 220);
                  const color =
                    pt.pitch_zone === 'silence' ? '#a3a3a3' : pitchZoneColor(pt.pitch_zone);
                  const prevActive = idx > 0 && waveformPoints[idx - 1].pitch_zone !== 'silence';
                  const isLegatoGapMarker =
                    pt.pitch_zone === 'silence' &&
                    idx > 0 &&
                    idx < waveformPoints.length - 1 &&
                    (prevActive ||
                      waveformPoints.slice(0, idx).some((p) => p.pitch_zone !== 'silence')) &&
                    waveformPoints.slice(idx + 1).some((p) => p.pitch_zone !== 'silence');
                  return (
                    <g key={`${pt.audio_time_sec}-${idx}`}>
                      {isLegatoGapMarker && (
                        <line
                          x1={x}
                          y1="12"
                          x2={x}
                          y2="118"
                          stroke="#737373"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                          opacity="0.7"
                        />
                      )}
                      <line
                        x1={x}
                        y1={65 - h}
                        x2={x}
                        y2={65 + h}
                        stroke="#1d4ed8"
                        strokeWidth="1.5"
                        opacity="0.35"
                      />
                      <circle
                        cx={x}
                        cy={65 - Math.max(-45, Math.min(45, (pt.cents_deviation ?? 0) * 1.2))}
                        r="2"
                        fill={color}
                      />
                    </g>
                  );
                })}
            </svg>
          </section>

          <div className="studio-grid-2">
            <section className="studio-card" onDoubleClick={handleToggleSpectrumFreeze}>
              <div className="studio-card-head">
                <div>
                  <h3 className="studio-section-title">Espectro de Frecuencia (0–10,000 Hz)</h3>
                  <p className="studio-sub tabular">
                    Fundamental:{' '}
                    {harmonics && harmonics.fundamental_hz > 0
                      ? `${harmonics.fundamental_hz.toFixed(1)} Hz`
                      : '—'}{' '}
                    · Dominancia 1er parcial:{' '}
                    <strong>
                      {harmonics?.fundamental_dominance_ok ? 'OK (Viento)' : 'Revisar'}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn-hairline btn-sm ${spectrumFrozen ? 'active-toggle' : ''}`}
                  onClick={handleToggleSpectrumFreeze}
                >
                  {spectrumFrozen ? 'Quitar Freeze A/B' : 'Freeze Comparativo'}
                </button>
              </div>

              <svg viewBox="0 0 600 175" className="studio-chart-svg">
                {[0, 2500, 5000, 7500, 10000].map((hz) => {
                  const x = (hz / 10000) * 600;
                  return (
                    <g key={hz}>
                      <line x1={x} y1="6" x2={x} y2="160" stroke="#efefef" />
                      <text x={x} y="172" textAnchor="middle" className="tuner-svg-axis">
                        {hz === 0 ? '0' : `${hz / 1000}k`}
                      </text>
                    </g>
                  );
                })}
                {frozenSpectrum && (
                  <path
                    d={buildSpectrumPath(frozenSpectrum)}
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth="1.5"
                    opacity="0.7"
                  />
                )}
                {liveSpectrum && (
                  <path
                    d={buildSpectrumPath(liveSpectrum)}
                    fill="none"
                    stroke="#111111"
                    strokeWidth="1.8"
                  />
                )}
                {harmonics && harmonics.fundamental_hz > 0 && (
                  <line
                    x1={(Math.min(10000, harmonics.fundamental_hz) / 10000) * 600}
                    y1="4"
                    x2={(Math.min(10000, harmonics.fundamental_hz) / 10000) * 600}
                    y2="160"
                    stroke="#b45309"
                    strokeWidth="2"
                  />
                )}
              </svg>
            </section>

            <section className="studio-card">
              <div className="studio-card-head">
                <div>
                  <h3 className="studio-section-title">Serie de Energía Armónica (8 Parciales)</h3>
                  <p className="studio-sub tabular">
                    Pitch Tracker de sesión: <strong>{sessionInTunePct.toFixed(1)}%</strong> in-tune
                  </p>
                </div>
              </div>

              <div className="harmonics-bars-grid tabular">
                {(harmonics?.partials ?? Array.from({ length: 8 }, (_, idx) => ({
                  partial: idx + 1,
                  note: '—',
                  frequency_hz: 0,
                  amplitude_db: -96,
                  cents_offset: 0,
                }))).map((p) => {
                  const pctHeight = Math.max(4, Math.min(100, ((p.amplitude_db + 60) / 60) * 100));
                  return (
                    <div key={p.partial} className="harmonic-bar-col">
                      <span className="harmonic-cents">
                        {p.frequency_hz > 0
                          ? `${p.cents_offset > 0 ? '+' : ''}${p.cents_offset.toFixed(0)}c`
                          : '—'}
                      </span>
                      <span className="harmonic-note">{p.note}</span>
                      <div className="harmonic-bar-track">
                        <div
                          className="harmonic-bar-fill"
                          style={{
                            height: `${pctHeight}%`,
                            background: p.partial === 1 ? '#b45309' : '#111111',
                          }}
                        />
                      </div>
                      <span className="harmonic-idx">P{p.partial}</span>
                      <span className="harmonic-db">
                        {p.amplitude_db > -90 ? `${p.amplitude_db.toFixed(0)}dB` : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================== TAB 3: STREAKS & FSM ===================== */}
      {tab === 'streaks' && (
        <div className="studio-grid-2">
          <section className="studio-card">
            <h3 className="studio-section-title">Anillos de Objetivos Diarios &amp; Racha</h3>
            <div className="streaks-hero-row">
              <svg viewBox="0 0 180 180" className="rings-svg" aria-label="Anillos diarios">
                {RING_SPECS.map((ring) => {
                  const circ = 2 * Math.PI * ring.radius;
                  const pct = Math.min(
                    100,
                    streakPayload.rings_completion_percentage[ring.key]
                  );
                  const offset = circ * (1 - pct / 100);
                  return (
                    <g key={ring.key}>
                      <circle
                        cx="90"
                        cy="90"
                        r={ring.radius}
                        fill="none"
                        stroke="#f0f0f0"
                        strokeWidth="8"
                      />
                      <circle
                        cx="90"
                        cy="90"
                        r={ring.radius}
                        fill="none"
                        stroke={ring.color}
                        strokeWidth="8"
                        strokeLinecap="round"
                        strokeDasharray={circ}
                        strokeDashoffset={offset}
                        transform="rotate(-90 90 90)"
                      />
                    </g>
                  );
                })}
                {/* Smiley central */}
                <circle cx="90" cy="90" r="16" fill="#111111" />
                <circle cx="85" cy="86" r="2" fill="#ffffff" />
                <circle cx="95" cy="86" r="2" fill="#ffffff" />
                {streakPayload.smiley_state === 'open_big_smile' ? (
                  <path
                    d="M 83 92 Q 90 102 97 92 Z"
                    fill="#ffffff"
                  />
                ) : (
                  <line x1="84" y1="94" x2="96" y2="94" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
                )}
              </svg>

              <div className="streaks-stats-col tabular">
                <div className="stat-kv">
                  <span>Current Streak</span>
                  <strong>{streakPayload.current_streak_days} días</strong>
                </div>
                <div className="stat-kv">
                  <span>Best Streak</span>
                  <strong>{streakPayload.best_streak_days} días</strong>
                </div>
                <div className="stat-kv">
                  <span>Hoy / Ayer</span>
                  <strong>
                    {streakPayload.today_minutes.toFixed(1)}m /{' '}
                    {streakPayload.yesterday_minutes.toFixed(1)}m
                  </strong>
                </div>
                {onUpdateGoalMinutes && (
                  <label className="studio-field">
                    <span>Meta diaria (min)</span>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      className="input-editorial tabular"
                      value={streakPayload.daily_goal_minutes}
                      onChange={(e) =>
                        onUpdateGoalMinutes(Math.max(5, Math.min(180, Number(e.target.value) || 30)))
                      }
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="ring-legend-grid tabular">
              {RING_SPECS.map((r) => (
                <div key={r.key} className="ring-legend-item">
                  <i className="dot" style={{ background: r.color }} />
                  <span>{r.label}</span>
                  <strong>{streakPayload.rings_completion_percentage[r.key].toFixed(0)}%</strong>
                </div>
              ))}
            </div>

            <hr className="studio-divider" />

            <div className="studio-card-head">
              <h4 className="studio-section-title">Activity Page (Notas y Timed Events)</h4>
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${activityViewMode === 'list' ? 'active' : ''}`}
                  onClick={() => setActivityViewMode('list')}
                >
                  Lista
                </button>
                <button
                  type="button"
                  className={`seg-btn ${activityViewMode === 'grid' ? 'active' : ''}`}
                  onClick={() => setActivityViewMode('grid')}
                >
                  Rejilla
                </button>
              </div>
            </div>

            {activityViewMode === 'list' ? (
              <>
                <div className="control-group" style={{ marginBottom: 8 }}>
                  <select
                    className="select-editorial select-compact"
                    value={pitchSortMode}
                    onChange={(e) => setPitchSortMode(e.target.value as PitchListSortMode)}
                  >
                    <option value="note_asc">Nota (Grave → Agudo)</option>
                    <option value="note_desc">Nota (Agudo → Grave)</option>
                    <option value="octave_group">Agrupar por octavas</option>
                    <option value="tuning_desc">Afinación (% in-tune)</option>
                    <option value="time_desc">Tiempo (Largo → Corto)</option>
                    <option value="time_asc">Tiempo (Corto → Largo)</option>
                  </select>
                  <label className="checkbox-editorial">
                    <input
                      type="checkbox"
                      checked={hideVeryShortNotes}
                      onChange={(e) => setHideVeryShortNotes(e.target.checked)}
                    />
                    <span>Ocultar notas &lt; 0.25s</span>
                  </label>
                </div>
                <div className="activity-list tabular">
                  {sortedPitchStats.length === 0 ? (
                    <p className="studio-hint">Activa el micrófono y ejecuta notas para registrar actividad.</p>
                  ) : (
                    sortedPitchStats.map((s) => (
                      <div key={s.midi} className="activity-row">
                        <strong>{s.note_label}</strong>
                        <span className="status-pill status-green">{s.in_tune_pct.toFixed(0)}%</span>
                        <span className="studio-sub">
                          ♭{s.flat_pct.toFixed(0)}% · ♯{s.sharp_pct.toFixed(0)}%
                        </span>
                        <span>{s.sustained_sec.toFixed(2)} s</span>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="chromatic-tile-grid tabular">
                {sortedPitchStats.map((s) => (
                  <div key={s.midi} className="chromatic-tile">
                    <strong>{s.note_label}</strong>
                    <span>{s.in_tune_pct.toFixed(0)}%</span>
                  </div>
                ))}
              </div>
            )}

            {timedPassages.length > 0 && (
              <div className="passages-box tabular">
                <strong>Timed Events (segmentados por silencio &gt; 1.5 s):</strong>
                {timedPassages.slice(0, 4).map((p) => (
                  <div key={p.passage_id} className="activity-row">
                    <span>{p.passage_id}</span>
                    <span>{p.duration_sec.toFixed(1)}s</span>
                    <span>{p.in_tune_pct.toFixed(0)}% in-tune</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="studio-card">
            <div className="studio-card-head">
              <div>
                <h3 className="studio-section-title">FSM Pedagógica (Orchestrator Neon)</h3>
                <p className="studio-sub">{fsmSnapshot.last_reason}</p>
              </div>
              <span className="status-pill status-neutral">{fsmSnapshot.state}</span>
            </div>

            <form className="verifier-form" onSubmit={handleExecuteDirective}>
              <input
                type="text"
                className="input-editorial mono-code"
                placeholder='/set-temperament type:"Just" key_center:C'
                value={fsmCommandInput}
                onChange={(e) => setFsmCommandInput(e.target.value)}
                aria-label="Comando ejecutable / del agente"
              />
              <button type="submit" className="btn-primary">
                Ejecutar /
              </button>
            </form>
            {fsmFeedback && <p className="studio-hint">{fsmFeedback}</p>}

            <div className="fsm-json-grid">
              <div>
                <span className="field-label">@current_pitch</span>
                <pre className="studio-pre">
                  {JSON.stringify(
                    currentPitch
                      ? {
                          note: currentPitch.note,
                          octave: currentPitch.octave,
                          cents_deviation: currentPitch.cents_deviation,
                          is_in_tune: currentPitch.is_in_tune,
                          temperament: currentPitch.temperament,
                        }
                      : { status: 'idle' },
                    null,
                    2
                  )}
                </pre>
              </div>
              <div>
                <span className="field-label">@audio_buffer</span>
                <pre className="studio-pre">
                  {JSON.stringify(audioBufferPayload, null, 2)}
                </pre>
              </div>
            </div>

            <div className="fsm-log-box">
              <span className="field-label">Directivas / emitidas</span>
              {fsmSnapshot.command_log.length === 0 ? (
                <p className="studio-hint">Sin transiciones emitidas todavía.</p>
              ) : (
                fsmSnapshot.command_log.slice(0, 6).map((entry, idx) => (
                  <div key={`${entry.audio_time_sec}-${idx}`} className="fsm-log-item">
                    <code>{entry.command}</code>
                    <span className="studio-sub">{entry.reason}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
