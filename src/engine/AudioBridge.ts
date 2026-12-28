import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  beat_to_ms,
  type AccentWeight,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import type { UserInputEvent } from '@rhythm-academy/judge-core';

export type EngineBackend = 'tauri-native-dsp' | 'web-audioworklet';
export type InputSource = 'keyboard' | 'midi' | 'microphone';

export interface MidiPortInfo {
  id: string;
  name: string;
}

export interface MicCalibration {
  ppRms: number;
  ffRms: number;
}

export interface MicLevelSample {
  rms: number;
  peak: number;
  audioTimeSec: number;
}

export interface BeatNotification {
  isCountIn: boolean;
  accent: AccentWeight;
  beatIndex: number;
  loopIteration?: number;
  audioTimeSec: number;
  scoreTimeSec: number;
}

export interface LoopRange {
  enabled: boolean;
  startMeasure: number;
  endMeasure: number;
}

export interface MetronomeClickEvent {
  timeSec: number;
  accent: AccentWeight;
  isCountIn: boolean;
}

export interface SessionSchedule {
  score: ScoreIR;
  speedFactor: number;
  countInBeats: number;
  loop: LoopRange;
  metronomeMuted: boolean;
  metronomeGain?: number;
}

export interface ClockSnapshot {
  isPlaying: boolean;
  audioTimeMs: number;
  sessionRealTimeMs: number;
  scoreTimeMs: number;
  countInRemainingBeats: number;
  inCountIn: boolean;
  loopIteration: number;
  loopStartScoreMs: number;
  loopEndScoreMs: number;
  loopSpanRealMs: number;
}

export interface CalibrationStatus {
  totalTaps: number;
  discardedTaps: number;
  targetTaps: number;
  lastErrorMs: number | null;
  medianOffsetMs: number | null;
  rawErrorsMs: number[];
  complete: boolean;
}

export interface SessionTimingBounds {
  countInDurationRealMs: number;
  loopStartScoreMs: number;
  loopEndScoreMs: number;
  loopSpanScoreMs: number;
  loopSpanRealMs: number;
  scoreEndMs: number;
}

export interface IAudioEngine {
  readonly backend: EngineBackend;
  init(): Promise<void>;
  startSession(schedule: SessionSchedule): Promise<SessionTimingBounds>;
  stopSession(): Promise<void>;
  getClockSnapshot(): ClockSnapshot;
  getScoreTimeMs(): number;
  getSessionRealTimeMs(): number;
  getInputSource(): InputSource;
  setInputSource(source: InputSource): Promise<void>;
  setMetronome(muted: boolean, gain?: number): void;
  previewClick(accent?: AccentWeight): void;
  listMidiPorts(): Promise<MidiPortInfo[]>;
  connectMidi(portId: string | null): Promise<void>;
  startMic(): Promise<boolean>;
  stopMic(): Promise<void>;
  setMicCalibration(cal: MicCalibration): Promise<void>;
  getMicCalibration(): MicCalibration;
  getCalibrationOffsetMs(): number;
  setCalibrationOffsetMs(offsetMs: number): Promise<void>;
  startLatencyCalibration(bpm?: number): Promise<void>;
  tapCalibration(): Promise<CalibrationStatus>;
  stopLatencyCalibration(): Promise<void>;
  onInputEvent(cb: (event: UserInputEvent) => void): () => void;
  onBeat(cb: (beat: BeatNotification) => void): () => void;
  onMicLevel(cb: (sample: MicLevelSample) => void): () => void;
  onLatencyBeat(cb: (beatIndex: number) => void): () => void;
  dispose(): void;
}

const STORAGE_LATENCY_KEY = 'rhythm_academy_latency_offset_ms';
const STORAGE_MIC_CAL_KEY = 'rhythm_academy_mic_calibration';

export const DEFAULT_MIC_CALIBRATION: MicCalibration = {
  ppRms: 0.015,
  ffRms: 0.25,
};

export const CALIBRATION_TARGET_TAPS = 16;
export const CALIBRATION_DISCARD_TAPS = 4;

export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function loadStoredLatencyOffset(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_LATENCY_KEY);
    if (!raw) return 0;
    const val = Number(raw);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function saveStoredLatencyOffset(offsetMs: number): void {
  try {
    window.localStorage.setItem(STORAGE_LATENCY_KEY, String(Math.round(offsetMs * 10) / 10));
  } catch {
    // ignore storage errors
  }
}

export function loadStoredMicCalibration(): MicCalibration {
  try {
    const raw = window.localStorage.getItem(STORAGE_MIC_CAL_KEY);
    if (!raw) return { ...DEFAULT_MIC_CALIBRATION };
    const parsed = JSON.parse(raw) as Partial<MicCalibration>;
    if (
      typeof parsed.ppRms === 'number' &&
      typeof parsed.ffRms === 'number' &&
      parsed.ppRms > 0 &&
      parsed.ffRms > parsed.ppRms
    ) {
      return { ppRms: parsed.ppRms, ffRms: parsed.ffRms };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_MIC_CALIBRATION };
}

export function saveStoredMicCalibration(cal: MicCalibration): void {
  try {
    window.localStorage.setItem(STORAGE_MIC_CAL_KEY, JSON.stringify(cal));
  } catch {
    // ignore storage errors
  }
}

/**
 * Exact median calculation discarding warm-up taps (default: first 4 of 16).
 */
export function computeCalibrationMedianMs(
  rawErrorsMs: number[],
  discardCount = CALIBRATION_DISCARD_TAPS
): number | null {
  if (rawErrorsMs.length <= discardCount) return null;
  const kept = rawErrorsMs.slice(discardCount).sort((a, b) => a - b);
  if (kept.length === 0) return null;
  const mid = Math.floor(kept.length / 2);
  const median =
    kept.length % 2 === 1 ? kept[mid] : 0.5 * (kept[mid - 1] + kept[mid]);
  return Math.round(median * 10) / 10;
}

/**
 * Local helper delegating directly to the analytical TempoMap integrator
 * in `@rhythm-academy/score-compiler` (`beat_to_ms`).
 */
const tempoBeatToMs = beat_to_ms;

/**
 * Computes exact measure boundaries in score milliseconds and quarter-note beats.
 */
export function getMeasureBounds(score: ScoreIR): Map<number, { startMs: number; endMs: number; startQ: number; endQ: number }> {
  const map = new Map<number, { startMs: number; endMs: number; startQ: number; endQ: number }>();

  for (const ev of score.events) {
    const m = ev.unrolled_measure || ev.measure;
    const evStartQ = ev.onset_rational[0] / ev.onset_rational[1];
    const evEndQ = evStartQ + ev.duration_rational[0] / ev.duration_rational[1];
    const existing = map.get(m);
    if (!existing) {
      map.set(m, {
        startMs: ev.onset_ms,
        endMs: ev.release_ms,
        startQ: evStartQ,
        endQ: evEndQ,
      });
    } else {
      existing.startMs = Math.min(existing.startMs, ev.onset_ms);
      existing.endMs = Math.max(existing.endMs, ev.release_ms);
      existing.startQ = Math.min(existing.startQ, evStartQ);
      existing.endQ = Math.max(existing.endQ, evEndQ);
    }
  }

  return map;
}

export function getAvailableMeasures(score: ScoreIR): number[] {
  const set = new Set<number>();
  for (const ev of score.events) {
    set.add(ev.unrolled_measure || ev.measure);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Resolves A-B loop range in score milliseconds.
 */
export function resolveLoopBoundsMs(score: ScoreIR, loop: LoopRange): { startMs: number; endMs: number } {
  if (!loop.enabled || score.events.length === 0) {
    return { startMs: 0, endMs: Math.max(score.total_duration_ms, 1) };
  }

  const bounds = getMeasureBounds(score);
  const startMeasure = Math.min(loop.startMeasure, loop.endMeasure);
  const endMeasure = Math.max(loop.startMeasure, loop.endMeasure);

  const startBound = bounds.get(startMeasure);
  const endBound = bounds.get(endMeasure);

  const startMs = startBound ? startBound.startMs : 0;
  const endMs = endBound ? endBound.endMs : score.total_duration_ms;

  if (endMs <= startMs) {
    return { startMs: 0, endMs: Math.max(score.total_duration_ms, 1) };
  }
  return { startMs, endMs };
}

/**
 * Projects a ScoreIR by `1 / speedFactor` (and shifts to `loopStartMs = 0`)
 * so that physical millisecond timing windows inside judge-core remain exact
 * at any practice tempo (0.40x .. 1.20x).
 */
export function projectScoreForSpeed(
  score: ScoreIR,
  speedFactor: number,
  loop?: LoopRange
): ScoreIR {
  const safeSpeed = Math.max(0.4, Math.min(1.2, speedFactor));
  const invSpeed = 1 / safeSpeed;
  const loopBounds = loop?.enabled ? resolveLoopBoundsMs(score, loop) : { startMs: 0, endMs: score.total_duration_ms };
  const shiftMs = loopBounds.startMs;

  const events = score.events.map((ev) => ({
    ...ev,
    onset_ms: Math.max(0, (ev.onset_ms - shiftMs) * invSpeed),
    release_ms: Math.max(0, (ev.release_ms - shiftMs) * invSpeed),
  }));

  return {
    ...score,
    events,
    total_duration_ms: Math.max(0, (loopBounds.endMs - shiftMs) * invSpeed),
  };
}

/**
 * Builds sample-accurate metronome click schedule (count-in + score/loop beats)
 * respecting meter changes, additive groupings (e.g. 7/8 = 2+2+3), and variable tempo map.
 */
export function buildMetronomeSchedule(
  score: ScoreIR,
  countInBeats: number,
  speedFactor: number,
  loop: LoopRange
): {
  countInEvents: MetronomeClickEvent[];
  scoreEvents: MetronomeClickEvent[];
  countInDurationSec: number;
  loopStartScoreMs: number;
  loopEndScoreMs: number;
  loopSpanRealMs: number;
} {
  const safeSpeed = Math.max(0.4, Math.min(1.2, speedFactor));
  const invSpeed = 1 / safeSpeed;
  const totalQ = score.total_beats_rational[0] / score.total_beats_rational[1];
  const { startMs: loopStartScoreMs, endMs: loopEndScoreMs } = resolveLoopBoundsMs(score, loop);
  const loopSpanScoreMs = Math.max(100, loopEndScoreMs - loopStartScoreMs);
  const loopSpanRealMs = loopSpanScoreMs * invSpeed;

  const meterMap = [...score.meter_map].sort(
    (a, b) => a.q_start[0] / a.q_start[1] - b.q_start[0] / b.q_start[1]
  );

  // Build full beat list in score time
  const allScoreBeats: { scoreMs: number; q: number; accent: AccentWeight }[] = [];
  for (let i = 0; i < meterMap.length; i++) {
    const entry = meterMap[i];
    const startQ = entry.q_start[0] / entry.q_start[1];
    const nextStartQ =
      i + 1 < meterMap.length
        ? meterMap[i + 1].q_start[0] / meterMap[i + 1].q_start[1]
        : totalQ;

    const unitQ = 4 / entry.denominator; // duration of one denominator unit in quarter notes
    const measureQ = entry.numerator * unitQ;
    const grouping = entry.grouping.length > 0 ? entry.grouping : [1];
    const accentPattern: AccentWeight[] =
      entry.accent_pattern.length > 0 ? entry.accent_pattern : ['strong'];

    // Determine pulse steps inside one measure using grouping
    const pulseOffsetsQ: { offsetQ: number; accent: AccentWeight }[] = [];
    const sumGrouping = grouping.reduce((acc, g) => acc + g, 0);

    if (entry.denominator === 8 && sumGrouping === entry.numerator) {
      // Compound or irregular meters (6/8 -> [3,3], 7/8 -> [2,2,3], 5/8 -> [2,3])
      let cursor = 0;
      for (let gIdx = 0; gIdx < grouping.length; gIdx++) {
        const accent: AccentWeight =
          accentPattern[gIdx] ?? (gIdx === 0 ? 'strong' : 'medium');
        pulseOffsetsQ.push({ offsetQ: cursor * unitQ, accent });
        cursor += grouping[gIdx];
      }
    } else {
      // Simple meters (4/4, 3/4, 2/4, etc.)
      for (let b = 0; b < entry.numerator; b++) {
        const accent: AccentWeight =
          accentPattern[b] ??
          (b === 0 ? 'strong' : entry.numerator === 4 && b === 2 ? 'medium' : 'weak');
        pulseOffsetsQ.push({ offsetQ: b * unitQ, accent });
      }
    }

    // Handle pickup measure offset when meter starts at q = 0 with pickup
    const pickupQ =
      i === 0 ? score.metadata.pickup_beats[0] / score.metadata.pickup_beats[1] : 0;

    if (pickupQ > 1e-6 && startQ < 1e-6) {
      // Emit pickup beats anchored at the end of the implicit bar
      const pickupBeatsCount = Math.max(1, Math.round(pickupQ / unitQ));
      for (let pb = 0; pb < pickupBeatsCount && pb * unitQ < pickupQ - 1e-6; pb++) {
        const q = pb * unitQ;
        const scoreMs = tempoBeatToMs(score.tempo_map, q);
        allScoreBeats.push({
          scoreMs,
          q,
          accent: pb === 0 ? 'medium' : 'weak',
        });
      }
    }

    let barStartQ = pickupQ > 1e-6 && startQ < 1e-6 ? pickupQ : startQ;
    while (barStartQ < nextStartQ - 1e-6) {
      for (const pulse of pulseOffsetsQ) {
        const q = barStartQ + pulse.offsetQ;
        if (q >= nextStartQ - 1e-6 || q >= totalQ - 1e-6) break;
        const scoreMs = tempoBeatToMs(score.tempo_map, q);
        allScoreBeats.push({ scoreMs, q, accent: pulse.accent });
      }
      barStartQ += measureQ;
    }
  }

  // Filter score beats for loop (or full score)
  const scoreEvents: MetronomeClickEvent[] = [];
  for (const beat of allScoreBeats) {
    if (loop.enabled) {
      if (beat.scoreMs < loopStartScoreMs - 2 || beat.scoreMs >= loopEndScoreMs - 2) {
        continue;
      }
    }
    const relScoreMs = beat.scoreMs - (loop.enabled ? loopStartScoreMs : 0);
    scoreEvents.push({
      timeSec: (relScoreMs * invSpeed) / 1000,
      accent: beat.accent,
      isCountIn: false,
    });
  }

  // Build count-in events using initial meter & tempo (scaled by speedFactor)
  const initialMeter = meterMap[0];
  const initialBpm = score.metadata.initial_bpm > 0 ? score.metadata.initial_bpm : 100;
  const countInUnitQ =
    initialMeter && initialMeter.denominator === 8
      ? (initialMeter.grouping[0] || 3) * (4 / 8)
      : initialMeter
        ? 4 / initialMeter.denominator
        : 1;
  const countInStepSec = ((60 / initialBpm) * countInUnitQ) * invSpeed;

  const actualCountIn = Math.max(0, countInBeats);
  const countInEvents: MetronomeClickEvent[] = [];
  for (let i = 0; i < actualCountIn; i++) {
    const accent: AccentWeight =
      initialMeter?.accent_pattern?.[i] ??
      (i === 0 ? 'strong' : i === 2 && actualCountIn === 4 ? 'medium' : 'weak');
    countInEvents.push({
      timeSec: i * countInStepSec,
      accent,
      isCountIn: true,
    });
  }

  return {
    countInEvents,
    scoreEvents,
    countInDurationSec: actualCountIn * countInStepSec,
    loopStartScoreMs: loop.enabled ? loopStartScoreMs : 0,
    loopEndScoreMs: loop.enabled ? loopEndScoreMs : score.total_duration_ms,
    loopSpanRealMs,
  };
}

/**
 * Dual-backend Web AudioWorklet engine (active browser fallback).
 */
class WebAudioEngine implements IAudioEngine {
  readonly backend: EngineBackend = 'web-audioworklet';

  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private midiAccess: MIDIAccess | null = null;
  private activeMidiPortId: string | null = null;

  private inputSource: InputSource = 'keyboard';
  private calibrationOffsetMs = loadStoredLatencyOffset();
  private micCalibration: MicCalibration = loadStoredMicCalibration();

  private isPlaying = false;
  private sessionStartAudioSec = 0;
  private countInDurationSec = 0;
  private speedFactor = 1.0;
  private loopEnabled = false;
  private loopStartScoreMs = 0;
  private loopEndScoreMs = 0;
  private loopSpanRealMs = 0;
  private countInBeatsTotal = 0;
  private currentCountInRemaining = 0;
  private lastKnownLoopIteration = 0;

  private metronomeMuted = false;
  private metronomeGain = 0.75;

  // Latency calibration state
  private calibratingLatency = false;
  private calibrationStartAudioSec = 0;
  private calibrationStepSec = 0.6; // 100 BPM
  private calibrationErrorsMs: number[] = [];

  private inputListeners = new Set<(event: UserInputEvent) => void>();
  private beatListeners = new Set<(beat: BeatNotification) => void>();
  private micLevelListeners = new Set<(sample: MicLevelSample) => void>();
  private latencyBeatListeners = new Set<(beatIndex: number) => void>();

  private boundKeyDown = (e: KeyboardEvent) => this.handleKeyEvent(e, 'onset');
  private boundKeyUp = (e: KeyboardEvent) => this.handleKeyEvent(e, 'release');
  private boundMidiMessage = (e: MIDIMessageEvent) => this.handleMidiMessage(e);

  async init(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule('/rhythm-audio-worklet.js');
      this.workletNode = new AudioWorkletNode(this.ctx, 'rhythm-audio-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.workletNode.port.onmessage = (event) => this.handleWorkletMessage(event.data);
      this.workletNode.connect(this.ctx.destination);
      this.workletNode.port.postMessage({
        type: 'set-mic-calibration',
        ppRms: this.micCalibration.ppRms,
        ffRms: this.micCalibration.ffRms,
      });
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
  }

  /**
   * Returns high-precision hardware audio clock in milliseconds.
   * Prefers `getOutputTimestamp()` interpolation when supported by the browser.
   */
  private getPreciseAudioTimeMs(): number {
    if (!this.ctx) return performance.now();
    if (typeof this.ctx.getOutputTimestamp === 'function') {
      const ts = this.ctx.getOutputTimestamp();
      if (
        ts &&
        typeof ts.contextTime === 'number' &&
        typeof ts.performanceTime === 'number' &&
        ts.contextTime > 0 &&
        ts.performanceTime > 0
      ) {
        const deltaMs = performance.now() - ts.performanceTime;
        return ts.contextTime * 1000 + Math.max(0, Math.min(deltaMs, 80));
      }
    }
    return this.ctx.currentTime * 1000;
  }

  private handleWorkletMessage(msg: Record<string, unknown>): void {
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'started': {
        if (typeof msg.startTimeSec === 'number') {
          if (this.calibratingLatency) {
            this.calibrationStartAudioSec = msg.startTimeSec;
          } else {
            this.sessionStartAudioSec = msg.startTimeSec;
          }
        }
        break;
      }

      case 'beat': {
        const isCountIn = Boolean(msg.isCountIn);
        const beatIndex = Number(msg.beatIndex) || 0;
        if (this.calibratingLatency) {
          this.latencyBeatListeners.forEach((cb) => cb(beatIndex));
          return;
        }
        if (isCountIn) {
          this.currentCountInRemaining = Math.max(0, this.countInBeatsTotal - beatIndex);
        } else {
          this.currentCountInRemaining = 0;
          if (typeof msg.loopIteration === 'number') {
            this.lastKnownLoopIteration = msg.loopIteration;
          }
        }
        const accent =
          msg.accent === 'strong' || msg.accent === 'medium' ? msg.accent : 'weak';
        const beat: BeatNotification = {
          isCountIn,
          accent,
          beatIndex,
          loopIteration: typeof msg.loopIteration === 'number' ? msg.loopIteration : 0,
          audioTimeSec: Number(msg.audioTimeSec) || 0,
          scoreTimeSec: Number(msg.scoreTimeSec) || 0,
        };
        this.beatListeners.forEach((cb) => cb(beat));
        break;
      }

      case 'mic-input': {
        if (this.inputSource !== 'microphone' || !this.isPlaying) return;
        const audioTimeMs = (Number(msg.audioTimeSec) || 0) * 1000;
        const eventType = msg.eventType === 'release' ? 'release' : 'onset';
        const velocityNorm = Math.max(0, Math.min(1, Number(msg.velocityNorm) || 0.7));
        const sessionTimestampMs = this.mapAudioMsToSessionMs(audioTimeMs);
        const event: UserInputEvent = {
          timestamp_ms: sessionTimestampMs,
          type: eventType,
          velocity_norm: velocityNorm,
          source: 'microphone',
        };
        this.inputListeners.forEach((cb) => cb(event));
        break;
      }

      case 'mic-level': {
        const sample: MicLevelSample = {
          rms: Number(msg.rms) || 0,
          peak: Number(msg.peak) || 0,
          audioTimeSec: Number(msg.audioTimeSec) || 0,
        };
        this.micLevelListeners.forEach((cb) => cb(sample));
        break;
      }

      default:
        break;
    }
  }

  private mapAudioMsToSessionMs(rawAudioTimeMs: number): number {
    const scoreStartAudioMs = (this.sessionStartAudioSec + this.countInDurationSec) * 1000;
    const elapsedRealMs = rawAudioTimeMs - this.calibrationOffsetMs - scoreStartAudioMs;
    if (this.loopEnabled && this.loopSpanRealMs > 0 && elapsedRealMs >= 0) {
      return elapsedRealMs % this.loopSpanRealMs;
    }
    return elapsedRealMs;
  }

  private handleKeyEvent(e: KeyboardEvent, type: 'onset' | 'release'): void {
    if (e.repeat) return;
    if (e.code !== 'Space' && e.code !== 'KeyJ' && e.code !== 'KeyF') return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
    }

    // If latency calibration modal is running, ignore here (modal handles via tapCalibration)
    if (this.calibratingLatency) return;
    if (this.inputSource !== 'keyboard' || !this.isPlaying) return;

    const rawAudioMs = this.getPreciseAudioTimeMs();
    const sessionTimestampMs = this.mapAudioMsToSessionMs(rawAudioMs);
    const event: UserInputEvent = {
      timestamp_ms: sessionTimestampMs,
      type,
      velocity_norm: type === 'onset' ? 0.72 : 0,
      source: 'keyboard',
    };
    this.inputListeners.forEach((cb) => cb(event));
  }

  private handleMidiMessage(e: MIDIMessageEvent): void {
    if (!e.data || e.data.length < 2) return;
    const status = e.data[0] & 0xf0;
    const note = e.data[1];
    const velocity = e.data.length > 2 ? e.data[2] : 0;

    let type: 'onset' | 'release' | null = null;
    let velocityNorm = 0;

    if (status === 0x90 && velocity > 0) {
      type = 'onset';
      velocityNorm = Math.max(0.05, Math.min(1, velocity / 127));
    } else if (status === 0x80 || (status === 0x90 && velocity === 0)) {
      type = 'release';
      velocityNorm = 0;
    }

    if (!type || this.inputSource !== 'midi' || !this.isPlaying) return;

    const rawAudioMs = this.getPreciseAudioTimeMs();
    const sessionTimestampMs = this.mapAudioMsToSessionMs(rawAudioMs);
    const event: UserInputEvent = {
      timestamp_ms: sessionTimestampMs,
      type,
      velocity_norm: velocityNorm,
      midi_note: note,
      source: 'midi',
    };
    this.inputListeners.forEach((cb) => cb(event));
  }

  async startSession(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    if (!this.ctx || !this.workletNode) {
      throw new Error('AudioWorklet no inicializado');
    }

    this.speedFactor = Math.max(0.4, Math.min(1.2, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;
    this.metronomeMuted = schedule.metronomeMuted;
    if (typeof schedule.metronomeGain === 'number') {
      this.metronomeGain = schedule.metronomeGain;
    }

    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop
    );

    this.countInDurationSec = built.countInDurationSec;
    this.countInBeatsTotal = built.countInEvents.length;
    this.currentCountInRemaining = built.countInEvents.length;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    this.lastKnownLoopIteration = 0;

    // Schedule slight future lead (60 ms) for rock-solid sample-accurate frame 0
    const leadSec = 0.06;
    const startAudioSec = this.ctx.currentTime + leadSec;
    const startFrame = Math.round(startAudioSec * this.ctx.sampleRate);
    this.sessionStartAudioSec = startFrame / this.ctx.sampleRate;
    this.isPlaying = true;

    this.workletNode.port.postMessage({
      type: 'set-mic-enabled',
      enabled: this.inputSource === 'microphone',
    });

    this.workletNode.port.postMessage({
      type: 'start',
      startFrame,
      countInEvents: built.countInEvents,
      scoreEvents: built.scoreEvents,
      countInDurationSec: built.countInDurationSec,
      loopEnabled: this.loopEnabled,
      loopDurationSec: built.loopSpanRealMs / 1000,
      metronomeMuted: this.metronomeMuted,
      metronomeGain: this.metronomeGain,
    });

    return {
      countInDurationRealMs: built.countInDurationSec * 1000,
      loopStartScoreMs: built.loopStartScoreMs,
      loopEndScoreMs: built.loopEndScoreMs,
      loopSpanScoreMs: built.loopEndScoreMs - built.loopStartScoreMs,
      loopSpanRealMs: built.loopSpanRealMs,
      scoreEndMs: schedule.score.total_duration_ms,
    };
  }

  async stopSession(): Promise<void> {
    this.isPlaying = false;
    this.currentCountInRemaining = 0;
    this.workletNode?.port.postMessage({ type: 'stop' });
  }

  getClockSnapshot(): ClockSnapshot {
    const audioTimeMs = this.getPreciseAudioTimeMs();
    if (!this.isPlaying) {
      return {
        isPlaying: false,
        audioTimeMs,
        sessionRealTimeMs: 0,
        scoreTimeMs: this.loopEnabled ? this.loopStartScoreMs : 0,
        countInRemainingBeats: 0,
        inCountIn: false,
        loopIteration: 0,
        loopStartScoreMs: this.loopStartScoreMs,
        loopEndScoreMs: this.loopEndScoreMs,
        loopSpanRealMs: this.loopSpanRealMs,
      };
    }

    const scoreStartAudioMs = (this.sessionStartAudioSec + this.countInDurationSec) * 1000;
    const rawElapsedRealMs = audioTimeMs - scoreStartAudioMs;
    const inCountIn = rawElapsedRealMs < 0;

    let sessionRealTimeMs = rawElapsedRealMs;
    let scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    let loopIteration = this.lastKnownLoopIteration;

    if (!inCountIn && this.loopEnabled && this.loopSpanRealMs > 0) {
      loopIteration = Math.floor(rawElapsedRealMs / this.loopSpanRealMs);
      sessionRealTimeMs = rawElapsedRealMs % this.loopSpanRealMs;
      scoreTimeMs = this.loopStartScoreMs + sessionRealTimeMs * this.speedFactor;
    } else if (inCountIn) {
      scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    }

    return {
      isPlaying: true,
      audioTimeMs,
      sessionRealTimeMs,
      scoreTimeMs,
      countInRemainingBeats: inCountIn ? Math.max(1, this.currentCountInRemaining) : 0,
      inCountIn,
      loopIteration,
      loopStartScoreMs: this.loopStartScoreMs,
      loopEndScoreMs: this.loopEndScoreMs,
      loopSpanRealMs: this.loopSpanRealMs,
    };
  }

  getScoreTimeMs(): number {
    return this.getClockSnapshot().scoreTimeMs;
  }

  getSessionRealTimeMs(): number {
    return this.getClockSnapshot().sessionRealTimeMs;
  }

  getInputSource(): InputSource {
    return this.inputSource;
  }

  async setInputSource(source: InputSource): Promise<void> {
    this.inputSource = source;
    if (source === 'microphone') {
      await this.startMic();
    } else {
      this.workletNode?.port.postMessage({ type: 'set-mic-enabled', enabled: false });
    }
    if (source === 'midi') {
      await this.listMidiPorts();
    }
  }

  setMetronome(muted: boolean, gain?: number): void {
    this.metronomeMuted = muted;
    if (typeof gain === 'number') this.metronomeGain = gain;
    this.workletNode?.port.postMessage({
      type: 'set-metronome',
      muted: this.metronomeMuted,
      gain: this.metronomeGain,
    });
  }

  previewClick(accent: AccentWeight = 'strong'): void {
    this.workletNode?.port.postMessage({ type: 'preview-click', accent });
  }

  async listMidiPorts(): Promise<MidiPortInfo[]> {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      return [];
    }
    try {
      if (!this.midiAccess) {
        this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      }
      const ports: MidiPortInfo[] = [];
      this.midiAccess.inputs.forEach((input) => {
        ports.push({ id: input.id, name: input.name || `MIDI ${input.id}` });
      });
      return ports;
    } catch {
      return [];
    }
  }

  async connectMidi(portId: string | null): Promise<void> {
    if (!this.midiAccess) {
      await this.listMidiPorts();
    }
    if (!this.midiAccess) return;

    this.midiAccess.inputs.forEach((input) => {
      input.onmidimessage = null;
    });

    this.activeMidiPortId = portId;
    if (portId) {
      const port = this.midiAccess.inputs.get(portId);
      if (port) {
        port.onmidimessage = this.boundMidiMessage;
      }
    } else {
      // Connect all available MIDI inputs if none specifically selected
      this.midiAccess.inputs.forEach((input) => {
        input.onmidimessage = this.boundMidiMessage;
      });
    }
  }

  async startMic(): Promise<boolean> {
    await this.init();
    if (!this.ctx || !this.workletNode) return false;

    if (!this.micStream) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return false;
      }
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        this.micSource = this.ctx.createMediaStreamSource(this.micStream);
        // Connect ONLY to worklet analysis input; worklet has zero pass-through so no feedback
        this.micSource.connect(this.workletNode);
      } catch {
        return false;
      }
    }

    this.workletNode.port.postMessage({
      type: 'set-mic-calibration',
      ppRms: this.micCalibration.ppRms,
      ffRms: this.micCalibration.ffRms,
    });
    this.workletNode.port.postMessage({ type: 'set-mic-enabled', enabled: true });
    return true;
  }

  async stopMic(): Promise<void> {
    this.workletNode?.port.postMessage({ type: 'set-mic-enabled', enabled: false });
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  async setMicCalibration(cal: MicCalibration): Promise<void> {
    this.micCalibration = {
      ppRms: Math.max(0.0005, cal.ppRms),
      ffRms: Math.max(cal.ppRms + 0.001, cal.ffRms),
    };
    saveStoredMicCalibration(this.micCalibration);
    this.workletNode?.port.postMessage({
      type: 'set-mic-calibration',
      ppRms: this.micCalibration.ppRms,
      ffRms: this.micCalibration.ffRms,
    });
  }

  getMicCalibration(): MicCalibration {
    return { ...this.micCalibration };
  }

  getCalibrationOffsetMs(): number {
    return this.calibrationOffsetMs;
  }

  async setCalibrationOffsetMs(offsetMs: number): Promise<void> {
    this.calibrationOffsetMs = Math.round(offsetMs * 10) / 10;
    saveStoredLatencyOffset(this.calibrationOffsetMs);
  }

  async startLatencyCalibration(bpm = 100): Promise<void> {
    await this.init();
    if (!this.ctx || !this.workletNode) return;

    this.isPlaying = false;
    this.calibratingLatency = true;
    this.calibrationErrorsMs = [];
    this.calibrationStepSec = 60 / Math.max(60, Math.min(160, bpm));

    // Schedule 24 beats ahead so the user has room to complete 16 taps comfortably
    const events: MetronomeClickEvent[] = [];
    for (let i = 0; i < 24; i++) {
      events.push({
        timeSec: i * this.calibrationStepSec,
        accent: i % 4 === 0 ? 'strong' : 'weak',
        isCountIn: false,
      });
    }

    const startFrame = Math.round((this.ctx.currentTime + 0.12) * this.ctx.sampleRate);
    this.calibrationStartAudioSec = startFrame / this.ctx.sampleRate;

    this.workletNode.port.postMessage({
      type: 'start',
      startFrame,
      countInEvents: [],
      scoreEvents: events,
      countInDurationSec: 0,
      loopEnabled: true,
      loopDurationSec: 24 * this.calibrationStepSec,
      metronomeMuted: false,
      metronomeGain: 0.85,
    });
  }

  async tapCalibration(): Promise<CalibrationStatus> {
    const nowSec = this.getPreciseAudioTimeMs() / 1000;
    const elapsedSec = nowSec - this.calibrationStartAudioSec;
    const nearestBeatIdx = Math.round(elapsedSec / this.calibrationStepSec);
    const expectedSec = nearestBeatIdx * this.calibrationStepSec;
    const errorMs = Math.round((elapsedSec - expectedSec) * 10000) / 10;

    if (this.calibrationErrorsMs.length < CALIBRATION_TARGET_TAPS) {
      this.calibrationErrorsMs.push(errorMs);
    }

    const complete = this.calibrationErrorsMs.length >= CALIBRATION_TARGET_TAPS;
    const medianOffsetMs = computeCalibrationMedianMs(
      this.calibrationErrorsMs,
      CALIBRATION_DISCARD_TAPS
    );

    if (complete) {
      this.calibratingLatency = false;
      this.workletNode?.port.postMessage({ type: 'stop' });
    }

    return {
      totalTaps: this.calibrationErrorsMs.length,
      discardedTaps: Math.min(this.calibrationErrorsMs.length, CALIBRATION_DISCARD_TAPS),
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: errorMs,
      medianOffsetMs,
      rawErrorsMs: [...this.calibrationErrorsMs],
      complete,
    };
  }

  async stopLatencyCalibration(): Promise<void> {
    this.calibratingLatency = false;
    this.workletNode?.port.postMessage({ type: 'stop' });
  }

  onInputEvent(cb: (event: UserInputEvent) => void): () => void {
    this.inputListeners.add(cb);
    return () => this.inputListeners.delete(cb);
  }

  onBeat(cb: (beat: BeatNotification) => void): () => void {
    this.beatListeners.add(cb);
    return () => this.beatListeners.delete(cb);
  }

  onMicLevel(cb: (sample: MicLevelSample) => void): () => void {
    this.micLevelListeners.add(cb);
    return () => this.micLevelListeners.delete(cb);
  }

  onLatencyBeat(cb: (beatIndex: number) => void): () => void {
    this.latencyBeatListeners.add(cb);
    return () => this.latencyBeatListeners.delete(cb);
  }

  dispose(): void {
    this.isPlaying = false;
    this.calibratingLatency = false;
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    if (this.midiAccess) {
      this.midiAccess.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
    }
    this.activeMidiPortId = null;
    void this.stopMic();
    this.workletNode?.disconnect();
    this.workletNode = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    void this.activeMidiPortId;
  }
}

/**
 * Tauri v2 Native DSP engine bridge (Rust cpal/midir/rustfft backend).
 * Matches IPC contract commands defined in `src-tauri/IPC_CONTRACT.md`.
 */
class TauriAudioEngine implements IAudioEngine {
  readonly backend: EngineBackend = 'tauri-native-dsp';

  private inputSource: InputSource = 'keyboard';
  private calibrationOffsetMs = loadStoredLatencyOffset();
  private micCalibration: MicCalibration = loadStoredMicCalibration();

  private isPlaying = false;
  private speedFactor = 1.0;
  private loopEnabled = false;
  private loopStartScoreMs = 0;
  private loopEndScoreMs = 0;
  private loopSpanRealMs = 0;
  private sessionStartPerfMs = 0;
  private countInDurationRealMs = 0;
  private calibratingLatency = false;
  private lastKnownClockOffsetMs = 0;
  private lastClockSyncPerfMs = 0;

  private unlistenInput: UnlistenFn | null = null;
  private calibrationRawErrorsMs: number[] = [];
  private inputListeners = new Set<(event: UserInputEvent) => void>();
  private beatListeners = new Set<(beat: BeatNotification) => void>();
  private micLevelListeners = new Set<(sample: MicLevelSample) => void>();
  private latencyBeatListeners = new Set<(beatIndex: number) => void>();

  private boundKeyDown = (e: KeyboardEvent) => this.handleKeyEvent(e, 'onset');
  private boundKeyUp = (e: KeyboardEvent) => this.handleKeyEvent(e, 'release');

  async init(): Promise<void> {
    if (!this.unlistenInput) {
      this.unlistenInput = await listen<{
        timestamp_us: number;
        timestamp_ms: number;
        event_type: 'onset' | 'release';
        velocity_norm: number;
        midi_note?: number | null;
        source: InputSource;
      }>('rhythm://input-event', (payload) => {
        const raw = payload.payload;
        if (!this.isPlaying) return;
        // Native MasterAudioClock already applies calibration_offset_us
        const elapsedRealMs = raw.timestamp_ms - this.countInDurationRealMs;
        const sessionTimestampMs =
          this.loopEnabled && this.loopSpanRealMs > 0 && elapsedRealMs >= 0
            ? elapsedRealMs % this.loopSpanRealMs
            : elapsedRealMs;

        const event: UserInputEvent = {
          timestamp_ms: sessionTimestampMs,
          type: raw.event_type,
          velocity_norm: raw.velocity_norm,
          midi_note: raw.midi_note ?? undefined,
          source: raw.source,
        };
        this.inputListeners.forEach((cb) => cb(event));
      });
    }

    try {
      const stored = await invoke<{
        latency_offset_ms: number;
        mic_pp_rms: number;
        mic_ff_rms: number;
      }>('audio_get_calibration');
      if (stored && typeof stored.latency_offset_ms === 'number') {
        this.calibrationOffsetMs = stored.latency_offset_ms;
      }
      if (
        stored &&
        typeof stored.mic_pp_rms === 'number' &&
        typeof stored.mic_ff_rms === 'number' &&
        stored.mic_ff_rms > stored.mic_pp_rms
      ) {
        this.micCalibration = {
          ppRms: stored.mic_pp_rms,
          ffRms: stored.mic_ff_rms,
        };
      }
    } catch {
      // Fallback to localStorage values
    }

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
  }

  private handleKeyEvent(e: KeyboardEvent, type: 'onset' | 'release'): void {
    if (e.repeat) return;
    if (e.code !== 'Space' && e.code !== 'KeyJ' && e.code !== 'KeyF') return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.code === 'Space') e.preventDefault();
    if (this.calibratingLatency || !this.isPlaying || this.inputSource !== 'keyboard') return;

    void invoke('audio_record_key_event', {
      eventType: type,
      keyCode: e.code,
    });
  }

  private syncClockSnapshotAsync(): void {
    void invoke<{
      timestamp_ms: number;
      is_running: boolean;
    }>('audio_get_clock_snapshot')
      .then((snap) => {
        if (typeof snap.timestamp_ms === 'number') {
          this.lastKnownClockOffsetMs = snap.timestamp_ms;
          this.lastClockSyncPerfMs = performance.now();
        }
      })
      .catch(() => {
        // Keep last synced hardware reference
      });
  }

  async startSession(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    this.speedFactor = Math.max(0.4, Math.min(1.2, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;

    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop
    );

    this.countInDurationRealMs = built.countInDurationSec * 1000;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    this.sessionStartPerfMs = performance.now();
    this.lastClockSyncPerfMs = this.sessionStartPerfMs;
    this.lastKnownClockOffsetMs = 0;
    this.isPlaying = true;

    const beatSchedule = [
      ...built.countInEvents.map((ev) => ({
        time_ms: ev.timeSec * 1000,
        accent: ev.accent,
      })),
      ...built.scoreEvents.map((ev) => ({
        time_ms: (ev.timeSec + built.countInDurationSec) * 1000,
        accent: ev.accent,
      })),
    ];

    await invoke('audio_start_session', {
      payload: {
        bpm: schedule.score.metadata.initial_bpm,
        speed_factor: this.speedFactor,
        count_in_beats: schedule.countInBeats,
        metronome_enabled: !schedule.metronomeMuted,
        accent_pattern: schedule.score.meter_map[0]?.accent_pattern,
        beat_schedule: beatSchedule,
      },
    });

    return {
      countInDurationRealMs: this.countInDurationRealMs,
      loopStartScoreMs: built.loopStartScoreMs,
      loopEndScoreMs: built.loopEndScoreMs,
      loopSpanScoreMs: built.loopEndScoreMs - built.loopStartScoreMs,
      loopSpanRealMs: built.loopSpanRealMs,
      scoreEndMs: schedule.score.total_duration_ms,
    };
  }

  async stopSession(): Promise<void> {
    this.isPlaying = false;
    await invoke('audio_stop_session').catch(() => undefined);
  }

  getClockSnapshot(): ClockSnapshot {
    if (!this.isPlaying) {
      return {
        isPlaying: false,
        audioTimeMs: 0,
        sessionRealTimeMs: 0,
        scoreTimeMs: this.loopEnabled ? this.loopStartScoreMs : 0,
        countInRemainingBeats: 0,
        inCountIn: false,
        loopIteration: 0,
        loopStartScoreMs: this.loopStartScoreMs,
        loopEndScoreMs: this.loopEndScoreMs,
        loopSpanRealMs: this.loopSpanRealMs,
      };
    }

    // Request fresh clock snapshot asynchronously (never blocking rAF)
    if (performance.now() - this.lastClockSyncPerfMs > 250) {
      this.syncClockSnapshotAsync();
    }

    const totalElapsedMs =
      this.lastKnownClockOffsetMs + (performance.now() - this.lastClockSyncPerfMs);
    const rawElapsedRealMs = totalElapsedMs - this.countInDurationRealMs;
    const inCountIn = rawElapsedRealMs < 0;

    let sessionRealTimeMs = rawElapsedRealMs;
    let scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    let loopIteration = 0;

    if (!inCountIn && this.loopEnabled && this.loopSpanRealMs > 0) {
      loopIteration = Math.floor(rawElapsedRealMs / this.loopSpanRealMs);
      sessionRealTimeMs = rawElapsedRealMs % this.loopSpanRealMs;
      scoreTimeMs = this.loopStartScoreMs + sessionRealTimeMs * this.speedFactor;
    }

    return {
      isPlaying: true,
      audioTimeMs: totalElapsedMs,
      sessionRealTimeMs,
      scoreTimeMs,
      countInRemainingBeats: inCountIn ? 1 : 0,
      inCountIn,
      loopIteration,
      loopStartScoreMs: this.loopStartScoreMs,
      loopEndScoreMs: this.loopEndScoreMs,
      loopSpanRealMs: this.loopSpanRealMs,
    };
  }

  getScoreTimeMs(): number {
    return this.getClockSnapshot().scoreTimeMs;
  }

  getSessionRealTimeMs(): number {
    return this.getClockSnapshot().sessionRealTimeMs;
  }

  getInputSource(): InputSource {
    return this.inputSource;
  }

  async setInputSource(source: InputSource): Promise<void> {
    this.inputSource = source;
    if (source === 'microphone') {
      await this.startMic();
    }
  }

  setMetronome(_muted: boolean, _gain?: number): void {
    // Handled via session config in native DSP
  }

  previewClick(_accent?: AccentWeight): void {
    // Optional preview click
  }

  async listMidiPorts(): Promise<MidiPortInfo[]> {
    try {
      const ports = await invoke<Array<{ index: number; name: string }>>('audio_list_midi_ports');
      return ports.map((p) => ({ id: String(p.index), name: p.name }));
    } catch {
      return [];
    }
  }

  async connectMidi(portId: string | null): Promise<void> {
    const portIndex = portId ? Number.parseInt(portId, 10) : 0;
    if (!Number.isFinite(portIndex)) return;
    await invoke('audio_connect_midi', { portIndex }).catch(() => undefined);
  }

  async startMic(): Promise<boolean> {
    try {
      await invoke('audio_start_mic');
      return true;
    } catch {
      return false;
    }
  }

  async stopMic(): Promise<void> {
    // Native DSP stops mic with session
  }

  async setMicCalibration(cal: MicCalibration): Promise<void> {
    this.micCalibration = cal;
    saveStoredMicCalibration(cal);
    await invoke('audio_set_mic_calibration', {
      ppRms: cal.ppRms,
      ffRms: cal.ffRms,
    }).catch(() => undefined);
  }

  getMicCalibration(): MicCalibration {
    return { ...this.micCalibration };
  }

  getCalibrationOffsetMs(): number {
    return this.calibrationOffsetMs;
  }

  async setCalibrationOffsetMs(offsetMs: number): Promise<void> {
    this.calibrationOffsetMs = Math.round(offsetMs * 10) / 10;
    saveStoredLatencyOffset(this.calibrationOffsetMs);
    await invoke('audio_set_calibration', {
      payload: {
        latency_offset_ms: this.calibrationOffsetMs,
        mic_pp_rms: this.micCalibration.ppRms,
        mic_ff_rms: this.micCalibration.ffRms,
      },
    }).catch(() => undefined);
  }

  async startLatencyCalibration(bpm = 100): Promise<void> {
    this.calibratingLatency = true;
    this.calibrationRawErrorsMs = [];
    await invoke('audio_start_latency_calibration', { payload: { bpm } });
  }

  async tapCalibration(): Promise<CalibrationStatus> {
    const res = await invoke<{
      tap_index: number;
      total_beats: number;
      discarded: boolean;
      delta_ms: number;
      kept_deltas_ms: number[];
      current_median_ms: number | null;
      completed: boolean;
    }>('audio_tap_calibration');

    this.calibrationRawErrorsMs.push(res.delta_ms);
    if (res.completed) this.calibratingLatency = false;

    return {
      totalTaps: res.tap_index + 1,
      discardedTaps: Math.min(res.tap_index + 1, CALIBRATION_DISCARD_TAPS),
      targetTaps: res.total_beats || CALIBRATION_TARGET_TAPS,
      lastErrorMs: res.delta_ms,
      medianOffsetMs: res.current_median_ms,
      rawErrorsMs: [...this.calibrationRawErrorsMs],
      complete: res.completed,
    };
  }

  async stopLatencyCalibration(): Promise<void> {
    this.calibratingLatency = false;
    await invoke('audio_stop_session').catch(() => undefined);
  }

  onInputEvent(cb: (event: UserInputEvent) => void): () => void {
    this.inputListeners.add(cb);
    return () => this.inputListeners.delete(cb);
  }

  onBeat(cb: (beat: BeatNotification) => void): () => void {
    this.beatListeners.add(cb);
    return () => this.beatListeners.delete(cb);
  }

  onMicLevel(cb: (sample: MicLevelSample) => void): () => void {
    this.micLevelListeners.add(cb);
    return () => this.micLevelListeners.delete(cb);
  }

  onLatencyBeat(cb: (beatIndex: number) => void): () => void {
    this.latencyBeatListeners.add(cb);
    return () => this.latencyBeatListeners.delete(cb);
  }

  dispose(): void {
    this.isPlaying = false;
    this.calibratingLatency = false;
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    if (this.unlistenInput) {
      this.unlistenInput();
      this.unlistenInput = null;
    }
  }
}

export function createAudioEngine(): IAudioEngine {
  return isTauriEnvironment() ? new TauriAudioEngine() : new WebAudioEngine();
}
