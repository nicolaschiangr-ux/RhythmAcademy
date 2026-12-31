import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  beat_to_ms,
  type AccentWeight,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import type { UserInputEvent } from '@rhythm-academy/judge-core';
import type {
  CalibrationDeviceType,
  CalibrationResultV2,
  DetectedPitchSample,
  MuteBarsConfig,
  MuteBarsMode,
  SubdivisionMode,
} from '../contracts/v2Types';
import {
  DEVICE_LATENCY_BOUNDS,
  computeIqr,
  computeMad,
  computeMedian,
  computeStdDev,
  evaluateHumanCalibration,
} from './dsp/calibrationStats';
import {
  estimateLoopbackLatency,
  generateLoopbackProbeSignal,
  type LoopbackProbeSignal,
} from './dsp/loopbackCorrelation';
import { detectPitchYIN, frequencyToMidiCents } from './dsp/yinPitch';

export {
  DEVICE_LATENCY_BOUNDS,
  computeIqr,
  computeMad,
  computeMedian,
  computeStdDev,
  detectPitchYIN,
  estimateLoopbackLatency,
  evaluateHumanCalibration,
  frequencyToMidiCents,
  generateLoopbackProbeSignal,
};
export type {
  CalibrationDeviceType,
  CalibrationResultV2,
  DetectedPitchSample,
  LoopbackProbeSignal,
  MuteBarsConfig,
  MuteBarsMode,
  SubdivisionMode,
};

export type EngineBackend = 'tauri-native-dsp' | 'web-audioworklet';
export type InputSource = 'keyboard' | 'midi' | 'microphone';
export type ClickAccent = AccentWeight | 'subdivision';

export interface MidiPortInfo {
  id: string;
  name: string;
}

export interface ParsedWebMidiMessage {
  type: 'onset' | 'release';
  note: number;
  velocityNorm: number;
}

/**
 * Pure Web MIDI message parser handling Note On (`0x90`, vel > 0),
 * Note On with velocity 0 as Release (`noteoff`), Note Off (`0x80`),
 * and ignoring non-note messages / truncated payloads.
 */
export function parseWebMidiMessage(
  data: ArrayLike<number> | null | undefined
): ParsedWebMidiMessage | null {
  if (!data || data.length < 2) return null;
  const status = data[0] & 0xf0;
  const note = data[1] & 0x7f;
  const velocity = data.length > 2 ? data[2] & 0x7f : 0;

  if (status === 0x90 && velocity > 0) {
    return {
      type: 'onset',
      note,
      velocityNorm: Math.max(0.05, Math.min(1, velocity / 127)),
    };
  }
  if (status === 0x80 || (status === 0x90 && velocity === 0)) {
    return {
      type: 'release',
      note,
      velocityNorm: 0,
    };
  }
  return null;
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
  isSubdivision?: boolean;
  muted?: boolean;
  measureNumber?: number;
}

export interface LoopRange {
  enabled: boolean;
  startMeasure: number;
  endMeasure: number;
}

export interface MetronomeClickEvent {
  timeSec: number;
  accent: ClickAccent;
  isCountIn: boolean;
  isSubdivision?: boolean;
  muted?: boolean;
  measureNumber?: number;
}

export interface MetronomeScheduleOptions {
  subdivisionMode?: SubdivisionMode;
  muteBars?: MuteBarsConfig;
}

export interface ReferenceNoteEvent {
  timeSec: number;
  durationSec: number;
  voice: string;
  midi: number | null;
  velocityNorm: number;
  isMelodic: boolean;
  accent: boolean;
}

export interface SessionSchedule {
  score: ScoreIR;
  speedFactor: number;
  countInBeats: number;
  loop: LoopRange;
  metronomeMuted: boolean;
  metronomeGain?: number;
  subdivisionMode?: SubdivisionMode;
  /** Alias for `subdivisionMode` for caller ergonomics. */
  subdivision?: SubdivisionMode;
  muteBars?: MuteBarsConfig;
  twoHandMode?: boolean;
  melodicPitchEnabled?: boolean;
  echoGateMs?: number;
  activeVoices?: string[];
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
  isWaitPaused?: boolean;
}

export interface CalibrationStatus {
  totalTaps: number;
  discardedTaps: number;
  targetTaps: number;
  lastErrorMs: number | null;
  medianOffsetMs: number | null;
  rawErrorsMs: number[];
  complete: boolean;
  result?: CalibrationResultV2 | null;
}

export interface SessionTimingBounds {
  countInDurationRealMs: number;
  loopStartScoreMs: number;
  loopEndScoreMs: number;
  loopSpanScoreMs: number;
  loopSpanRealMs: number;
  scoreEndMs: number;
}

export interface AnalysisWindowPayload {
  samples: Float32Array;
  sampleRate: number;
  audioTimeSec: number;
}

export interface IAudioEngine {
  readonly backend: EngineBackend;
  init(): Promise<void>;
  startSession(schedule: SessionSchedule): Promise<SessionTimingBounds>;
  stopSession(): Promise<void>;
  startReferencePlayback(schedule: SessionSchedule): Promise<SessionTimingBounds>;
  stopReferencePlayback(): Promise<void>;
  setWaitModePaused(paused: boolean, anchorScoreMs?: number): void;
  getClockSnapshot(): ClockSnapshot;
  getScoreTimeMs(): number;
  getSessionRealTimeMs(): number;
  getInputSource(): InputSource;
  setInputSource(source: InputSource): Promise<void>;
  setTwoHandMode(enabled: boolean): void;
  isTwoHandMode(): boolean;
  setKeyboardRhythmEnabled(enabled: boolean): void;
  setMelodicPitchEnabled(enabled: boolean): void;
  setEchoGateMs(ms: number): void;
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
  setCalibrationDeviceType(deviceType: CalibrationDeviceType): void;
  getCalibrationDeviceType(): CalibrationDeviceType;
  getLastCalibrationResult(): CalibrationResultV2 | null;
  runLoopbackCalibration(): Promise<CalibrationResultV2>;
  setTeacherLock(locked: boolean, pin?: string): boolean;
  isTeacherLocked(): boolean;
  verifyTeacherPin(pin: string): boolean;
  startLatencyCalibration(bpm?: number): Promise<void>;
  tapCalibration(): Promise<CalibrationStatus>;
  stopLatencyCalibration(): Promise<void>;
  onInputEvent(cb: (event: UserInputEvent) => void): () => void;
  onBeat(cb: (beat: BeatNotification) => void): () => void;
  onMicLevel(cb: (sample: MicLevelSample) => void): () => void;
  onLatencyBeat(cb: (beatIndex: number) => void): () => void;
  onPitchSample(cb: (sample: DetectedPitchSample) => void): () => void;
  onReferenceEnded(cb: () => void): () => void;
  setAnalysisStreamEnabled(enabled: boolean): void;
  onAnalysisWindow(cb: (payload: AnalysisWindowPayload) => void): () => void;
  setDroneFrequencies(frequenciesHz: number[], gain?: number): void;
  setBluetoothKeepAlive(enabled: boolean): void;
  emitVirtualInput(params: {
    type: 'onset' | 'release';
    midiNote?: number;
    voice?: string;
    velocityNorm?: number;
  }): void;
  playPreviewNote(midiNote: number, velocityNorm?: number): void;
  dispose(): void;
}

const STORAGE_LATENCY_KEY = 'rhythm_academy_latency_offset_ms';
const STORAGE_MIC_CAL_KEY = 'rhythm_academy_mic_calibration';
const STORAGE_DEVICE_TYPE_KEY = 'rhythm_academy_calibration_device_type';
const STORAGE_LAST_CAL_RESULT_KEY = 'rhythm_academy_last_calibration_v2';
const STORAGE_TEACHER_LOCK_KEY = 'rhythm_academy_teacher_lock';
const STORAGE_TEACHER_PIN_HASH_KEY = 'rhythm_academy_teacher_pin_hash';

const DEFAULT_TEACHER_PIN = '1234';
const DEFAULT_ECHO_GATE_MS = 28;

export const DEFAULT_MIC_CALIBRATION: MicCalibration = {
  ppRms: 0.015,
  ffRms: 0.25,
};

export const CALIBRATION_TARGET_TAPS = 16;
export const CALIBRATION_DISCARD_TAPS = 4;

export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Resolves a public asset path (e.g. `rhythm-audio-worklet.js`) reliably across
 * root deployments (`/`), GitHub Pages subpaths (`/RhythmAcademy/`, `/RhythmAcademy/docente/`),
 * and relative base paths (`./`) including URLs without a trailing slash.
 */
export function resolvePublicAssetUrl(
  assetPath: string,
  baseUrlOverride?: string,
  documentBaseUriOverride?: string
): string {
  const cleanAsset = assetPath.replace(/^\/+/, '');
  const rawBase =
    baseUrlOverride !== undefined
      ? baseUrlOverride
      : typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
        ? String(import.meta.env.BASE_URL)
        : './';

  const normalizedBase =
    rawBase.length === 0
      ? './'
      : rawBase.endsWith('/')
        ? rawBase
        : `${rawBase}/`;

  const docUri =
    documentBaseUriOverride !== undefined
      ? documentBaseUriOverride
      : typeof document !== 'undefined' && document.baseURI
        ? document.baseURI
        : typeof window !== 'undefined' && window.location?.href
          ? window.location.href
          : '';

  if (/^https?:\/\//i.test(normalizedBase)) {
    return new URL(cleanAsset, normalizedBase).toString();
  }

  if (normalizedBase.startsWith('/')) {
    if (docUri && /^https?:\/\//i.test(docUri)) {
      const origin = new URL(docUri).origin;
      return new URL(`${normalizedBase}${cleanAsset}`, origin).toString();
    }
    return `${normalizedBase}${cleanAsset}`;
  }

  if (docUri && /^https?:\/\//i.test(docUri)) {
    const parsedDoc = new URL(docUri);
    const hasFileExtension = /\/[^/]+\.[a-z0-9]{1,8}$/i.test(parsedDoc.pathname);
    if (!parsedDoc.pathname.endsWith('/') && !hasFileExtension) {
      parsedDoc.pathname = `${parsedDoc.pathname}/`;
    }
    const baseResolved = new URL(normalizedBase, parsedDoc);
    return new URL(cleanAsset, baseResolved).toString();
  }

  return `${normalizedBase}${cleanAsset}`;
}

function hashPin(pin: string): string {
  // Deterministic FNV-1a 32-bit hex digest (no external crypto deps needed)
  let h = 0x811c9dc5;
  for (let i = 0; i < pin.length; i++) {
    h ^= pin.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function safeLocalStorageGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeLocalStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
}

export function loadStoredLatencyOffset(): number {
  const raw = safeLocalStorageGet(STORAGE_LATENCY_KEY);
  if (!raw) return 0;
  const val = Number(raw);
  return Number.isFinite(val) ? val : 0;
}

export function saveStoredLatencyOffset(offsetMs: number): void {
  safeLocalStorageSet(STORAGE_LATENCY_KEY, String(Math.round(offsetMs * 10) / 10));
}

export function loadStoredDeviceType(): CalibrationDeviceType {
  const raw = safeLocalStorageGet(STORAGE_DEVICE_TYPE_KEY);
  if (
    raw === 'usb_keyboard' ||
    raw === 'usb_midi' ||
    raw === 'mic' ||
    raw === 'bluetooth' ||
    raw === 'unknown'
  ) {
    return raw;
  }
  return 'usb_keyboard';
}

export function saveStoredDeviceType(deviceType: CalibrationDeviceType): void {
  safeLocalStorageSet(STORAGE_DEVICE_TYPE_KEY, deviceType);
}

export function loadStoredCalibrationResult(): CalibrationResultV2 | null {
  const raw = safeLocalStorageGet(STORAGE_LAST_CAL_RESULT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CalibrationResultV2;
    if (parsed && typeof parsed.offset_ms === 'number' && parsed.quality) {
      return parsed;
    }
  } catch {
    // ignore invalid JSON
  }
  return null;
}

export function saveStoredCalibrationResult(result: CalibrationResultV2): void {
  safeLocalStorageSet(STORAGE_LAST_CAL_RESULT_KEY, JSON.stringify(result));
}

export function loadStoredTeacherLock(): boolean {
  return safeLocalStorageGet(STORAGE_TEACHER_LOCK_KEY) === '1';
}

export function saveStoredTeacherLock(locked: boolean): void {
  safeLocalStorageSet(STORAGE_TEACHER_LOCK_KEY, locked ? '1' : '0');
}

function getStoredTeacherPinHash(): string {
  return safeLocalStorageGet(STORAGE_TEACHER_PIN_HASH_KEY) ?? hashPin(DEFAULT_TEACHER_PIN);
}

export function loadStoredMicCalibration(): MicCalibration {
  try {
    const raw = safeLocalStorageGet(STORAGE_MIC_CAL_KEY);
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
  safeLocalStorageSet(STORAGE_MIC_CAL_KEY, JSON.stringify(cal));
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
 * Deterministic PRNG (Mulberry32) used for reproducible random Mute Bars.
 */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isMeasureMuted(
  measureIndex: number,
  config: MuteBarsConfig | undefined,
  rngCache: Map<number, boolean>,
  rng: () => number
): boolean {
  // Rule: NEVER mute count-in or measure 1 (measureIndex === 0)
  if (!config || config.mode === 'off' || measureIndex <= 0) {
    return false;
  }

  if (config.mode === 'periodic') {
    const playBars = Math.max(1, Math.floor(config.playBars || 1));
    const muteBars = Math.max(0, Math.floor(config.muteBars || 0));
    if (muteBars === 0) return false;
    const cycle = playBars + muteBars;
    return measureIndex % cycle >= playBars;
  }

  if (config.mode === 'random') {
    const cached = rngCache.get(measureIndex);
    if (cached !== undefined) return cached;
    const prob = Math.max(0, Math.min(0.95, config.randomProbability ?? 0.35));
    const muted = rng() < prob;
    rngCache.set(measureIndex, muted);
    return muted;
  }

  return false;
}

/**
 * Local helper delegating directly to the analytical TempoMap integrator
 * in `@rhythm-academy/score-compiler` (`beat_to_ms`).
 */
const tempoBeatToMs = beat_to_ms;

/**
 * Computes exact measure boundaries in score milliseconds and quarter-note beats.
 */
export function getMeasureBounds(
  score: ScoreIR
): Map<number, { startMs: number; endMs: number; startQ: number; endQ: number }> {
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
export function resolveLoopBoundsMs(
  score: ScoreIR,
  loop: LoopRange
): { startMs: number; endMs: number } {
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
 * Filters a ScoreIR by active voice IDs (for independent Mute/Solo per voice)
 * while preserving the strict `ScoreIR v1.1` contract.
 */
export function filterScoreForVoices(
  score: ScoreIR,
  activeVoices?: string[]
): ScoreIR {
  if (!activeVoices || activeVoices.length === 0) {
    return score;
  }
  const allow = new Set(activeVoices);
  const events = score.events.filter((ev) => allow.has(ev.voice || '1'));
  return {
    ...score,
    events,
  };
}

/**
 * Projects a ScoreIR by `1 / speedFactor` (and shifts to `loopStartMs = 0`)
 * so that physical millisecond timing windows inside judge-core remain exact
 * at any practice tempo (0.40x .. 1.25x).
 */
export function projectScoreForSpeed(
  score: ScoreIR,
  speedFactor: number,
  loop?: LoopRange
): ScoreIR {
  const safeSpeed = Math.max(0.4, Math.min(1.25, speedFactor));
  const invSpeed = 1 / safeSpeed;
  const loopBounds = loop?.enabled
    ? resolveLoopBoundsMs(score, loop)
    : { startMs: 0, endMs: score.total_duration_ms };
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
 * respecting meter changes, additive groupings (e.g. 7/8 = 2+2+3), variable tempo map,
 * audible subdivision ticks (`off | eighth | sixteenth | triplet`), and Mute Bars
 * (`off | periodic | random`, never muting count-in or measure 1).
 */
export function buildMetronomeSchedule(
  score: ScoreIR,
  countInBeats: number,
  speedFactor: number,
  loop: LoopRange,
  options?: MetronomeScheduleOptions
): {
  countInEvents: MetronomeClickEvent[];
  scoreEvents: MetronomeClickEvent[];
  countInDurationSec: number;
  loopStartScoreMs: number;
  loopEndScoreMs: number;
  loopSpanRealMs: number;
} {
  const safeSpeed = Math.max(0.4, Math.min(1.25, speedFactor));
  const invSpeed = 1 / safeSpeed;
  const totalQ = score.total_beats_rational[0] / score.total_beats_rational[1];
  const { startMs: loopStartScoreMs, endMs: loopEndScoreMs } = resolveLoopBoundsMs(score, loop);
  const loopSpanScoreMs = Math.max(100, loopEndScoreMs - loopStartScoreMs);
  const loopSpanRealMs = loopSpanScoreMs * invSpeed;

  const subdivisionMode: SubdivisionMode = options?.subdivisionMode ?? 'off';
  const muteBarsConfig = options?.muteBars;
  const rng = createSeededRng(muteBarsConfig?.seed ?? 1337);
  const rngCache = new Map<number, boolean>();

  const meterMap = [...score.meter_map].sort(
    (a, b) => a.q_start[0] / a.q_start[1] - b.q_start[0] / b.q_start[1]
  );

  // Build full beat list (including optional subdivisions) in score time
  const allScoreBeats: {
    scoreMs: number;
    q: number;
    accent: ClickAccent;
    isSubdivision: boolean;
    measureIndex: number;
  }[] = [];

  let globalMeasureIndex = 0;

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
    const pulseOffsetsQ: { offsetQ: number; spanQ: number; groupLen: number; accent: AccentWeight }[] = [];
    const sumGrouping = grouping.reduce((acc, g) => acc + g, 0);
    const isCompoundOrIrregularEighth = entry.denominator === 8 && sumGrouping === entry.numerator;

    if (isCompoundOrIrregularEighth) {
      let cursor = 0;
      for (let gIdx = 0; gIdx < grouping.length; gIdx++) {
        const gLen = Math.max(1, grouping[gIdx]);
        const accent: AccentWeight =
          accentPattern[gIdx] ?? (gIdx === 0 ? 'strong' : 'medium');
        pulseOffsetsQ.push({
          offsetQ: cursor * unitQ,
          spanQ: gLen * unitQ,
          groupLen: gLen,
          accent,
        });
        cursor += gLen;
      }
    } else {
      for (let b = 0; b < entry.numerator; b++) {
        const accent: AccentWeight =
          accentPattern[b] ??
          (b === 0 ? 'strong' : entry.numerator === 4 && b === 2 ? 'medium' : 'weak');
        pulseOffsetsQ.push({
          offsetQ: b * unitQ,
          spanQ: unitQ,
          groupLen: 1,
          accent,
        });
      }
    }

    const pushPulseWithSubdivisions = (
      pulseStartQ: number,
      spanQ: number,
      groupLen: number,
      accent: AccentWeight,
      measureIndex: number
    ) => {
      if (pulseStartQ >= nextStartQ - 1e-6 || pulseStartQ >= totalQ - 1e-6) return;
      allScoreBeats.push({
        scoreMs: tempoBeatToMs(score.tempo_map, pulseStartQ),
        q: pulseStartQ,
        accent,
        isSubdivision: false,
        measureIndex,
      });

      if (subdivisionMode === 'off') return;

      let subdivCount = 1;
      if (isCompoundOrIrregularEighth) {
        if (subdivisionMode === 'eighth') subdivCount = groupLen;
        else if (subdivisionMode === 'sixteenth') subdivCount = groupLen * 2;
        else if (subdivisionMode === 'triplet') subdivCount = 3;
      } else {
        if (subdivisionMode === 'eighth') subdivCount = 2;
        else if (subdivisionMode === 'sixteenth') subdivCount = 4;
        else if (subdivisionMode === 'triplet') subdivCount = 3;
      }

      if (subdivCount > 1) {
        const subStepQ = spanQ / subdivCount;
        for (let s = 1; s < subdivCount; s++) {
          const subQ = pulseStartQ + s * subStepQ;
          if (subQ >= nextStartQ - 1e-6 || subQ >= totalQ - 1e-6) break;
          allScoreBeats.push({
            scoreMs: tempoBeatToMs(score.tempo_map, subQ),
            q: subQ,
            accent: 'subdivision',
            isSubdivision: true,
            measureIndex,
          });
        }
      }
    };

    // Handle pickup measure offset when meter starts at q = 0 with pickup (never muted)
    const pickupQ =
      i === 0 ? score.metadata.pickup_beats[0] / score.metadata.pickup_beats[1] : 0;

    if (pickupQ > 1e-6 && startQ < 1e-6) {
      const pickupBeatsCount = Math.max(1, Math.round(pickupQ / unitQ));
      for (let pb = 0; pb < pickupBeatsCount && pb * unitQ < pickupQ - 1e-6; pb++) {
        const q = pb * unitQ;
        const remainingSpan = Math.min(unitQ, pickupQ - q);
        pushPulseWithSubdivisions(
          q,
          remainingSpan,
          1,
          pb === 0 ? 'medium' : 'weak',
          0
        );
      }
    }

    let barStartQ = pickupQ > 1e-6 && startQ < 1e-6 ? pickupQ : startQ;
    while (barStartQ < nextStartQ - 1e-6) {
      const mIdx = globalMeasureIndex;
      for (const pulse of pulseOffsetsQ) {
        const q = barStartQ + pulse.offsetQ;
        if (q >= nextStartQ - 1e-6 || q >= totalQ - 1e-6) break;
        pushPulseWithSubdivisions(q, pulse.spanQ, pulse.groupLen, pulse.accent, mIdx);
      }
      barStartQ += measureQ;
      globalMeasureIndex++;
    }
  }

  // Filter score beats for loop (or full score) and apply Mute Bars
  const scoreEvents: MetronomeClickEvent[] = [];
  for (const beat of allScoreBeats) {
    if (loop.enabled) {
      if (beat.scoreMs < loopStartScoreMs - 2 || beat.scoreMs >= loopEndScoreMs - 2) {
        continue;
      }
    }
    const relScoreMs = beat.scoreMs - (loop.enabled ? loopStartScoreMs : 0);
    const muted = isMeasureMuted(beat.measureIndex, muteBarsConfig, rngCache, rng);
    scoreEvents.push({
      timeSec: (relScoreMs * invSpeed) / 1000,
      accent: beat.accent,
      isCountIn: false,
      isSubdivision: beat.isSubdivision,
      muted,
      measureNumber: beat.measureIndex + 1,
    });
  }

  // Build count-in events using initial meter & tempo (NEVER muted)
  const initialMeter = meterMap[0];
  const initialBpm = score.metadata.initial_bpm > 0 ? score.metadata.initial_bpm : 100;
  const countInUnitQ =
    initialMeter && initialMeter.denominator === 8
      ? (initialMeter.grouping[0] || 3) * (4 / 8)
      : initialMeter
        ? 4 / initialMeter.denominator
        : 1;
  const countInStepSec = (60 / initialBpm) * countInUnitQ * invSpeed;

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
      isSubdivision: false,
      muted: false,
      measureNumber: 0,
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
 * Builds synthesized reference playback events ("Escuchar ejemplo") respecting
 * Gate Ratio articulations, dynamics, accents, voices, melodic pitch, and tempo map.
 */
export function buildReferenceSchedule(
  score: ScoreIR,
  speedFactor: number,
  loop?: LoopRange,
  activeVoices?: string[]
): ReferenceNoteEvent[] {
  const safeSpeed = Math.max(0.4, Math.min(1.25, speedFactor));
  const invSpeed = 1 / safeSpeed;
  const loopBounds = loop?.enabled
    ? resolveLoopBoundsMs(score, loop)
    : { startMs: 0, endMs: score.total_duration_ms };
  const shiftMs = loopBounds.startMs;
  const voiceAllow =
    activeVoices && activeVoices.length > 0 ? new Set(activeVoices) : null;

  const out: ReferenceNoteEvent[] = [];
  for (const ev of score.events) {
    if (ev.is_rest) continue;
    const evVoice = ev.voice || '1';
    if (voiceAllow && !voiceAllow.has(evVoice)) {
      continue;
    }
    if (loop?.enabled) {
      if (ev.onset_ms < loopBounds.startMs - 2 || ev.onset_ms >= loopBounds.endMs - 2) {
        continue;
      }
    }

    const arts = ev.articulations || [];
    let gateRatio = 0.85;
    if (arts.includes('staccatissimo')) gateRatio = 0.30;
    else if (arts.includes('staccato')) gateRatio = 0.48;
    else if (arts.includes('legato') || arts.includes('tenuto')) gateRatio = 0.96;

    let velocityNorm = ev.expected_dynamic?.norm ?? 0.65;
    const isAccent = arts.includes('accent') || arts.includes('marcato');
    if (arts.includes('marcato')) velocityNorm = Math.min(1, velocityNorm + 0.28);
    else if (arts.includes('accent')) velocityNorm = Math.min(1, velocityNorm + 0.18);

    const rawDurSec = Math.max(0.03, ((ev.release_ms - ev.onset_ms) * invSpeed) / 1000);
    const gatedDurSec = Math.max(0.03, rawDurSec * gateRatio);

    const timeSec = Math.max(0, ((ev.onset_ms - shiftMs) * invSpeed) / 1000);
    const midi = ev.pitch ? ev.pitch.midi : null;
    const isMelodic = Boolean(score.has_melodic_pitch && midi !== null);

    out.push({
      timeSec,
      durationSec: gatedDurSec,
      voice: ev.voice || '1',
      midi,
      velocityNorm: Math.max(0.08, Math.min(1, velocityNorm)),
      isMelodic,
      accent: isAccent,
    });
  }

  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

/**
 * Dual-backend Web AudioWorklet engine (active browser fallback).
 */
export class WebAudioEngine implements IAudioEngine {
  readonly backend: EngineBackend = 'web-audioworklet';

  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletInitPromise: Promise<void> | null = null;
  private useFallbackScheduler = false;
  private listenersAttached = false;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private midiAccess: MIDIAccess | null = null;
  private activeMidiPortId: string | null = null;

  private inputSource: InputSource = 'keyboard';
  private twoHandMode = false;
  private keyboardRhythmEnabled = true;
  private melodicPitchEnabled = false;
  private echoGateMs = DEFAULT_ECHO_GATE_MS;

  // High-precision Web Audio API fallback scheduler (zero setInterval, rAF lookahead)
  private fallbackRafId = 0;
  private fallbackSessionGain: GainNode | null = null;
  private fallbackCountInEvents: MetronomeClickEvent[] = [];
  private fallbackScoreEvents: MetronomeClickEvent[] = [];
  private fallbackRefEvents: ReferenceNoteEvent[] = [];
  private fallbackRefActive = false;
  private fallbackRefEndedEmitted = false;
  private fallbackNextCountInIdx = 0;
  private fallbackNextScoreIdx = 0;
  private fallbackNextRefIdx = 0;
  private fallbackLoopIteration = 0;
  private fallbackRefLoopIteration = 0;
  private fallbackLoopDurationSec = 0;
  private fallbackPendingBeats: Array<{
    fireAtAudioSec: number;
    isLatency: boolean;
    beatIndex: number;
    beat?: BeatNotification;
  }> = [];
  private fallbackDroneGain: GainNode | null = null;
  private fallbackDroneOscs: OscillatorNode[] = [];

  private calibrationOffsetMs = loadStoredLatencyOffset();
  private calibrationDeviceType: CalibrationDeviceType = loadStoredDeviceType();
  private lastCalibrationResult: CalibrationResultV2 | null = loadStoredCalibrationResult();
  private teacherLocked = loadStoredTeacherLock();
  private micCalibration: MicCalibration = loadStoredMicCalibration();

  private isPlaying = false;
  private waitModePaused = false;
  private waitModeAnchorScoreMs = 0;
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

  // Latency calibration state (human tap-along)
  private calibratingLatency = false;
  private calibrationStartAudioSec = 0;
  private calibrationStepSec = 0.6; // 100 BPM
  private calibrationErrorsMs: number[] = [];

  // Acoustic loopback calibration pending promise
  private loopbackPending: {
    probe: LoopbackProbeSignal;
    resolve: (res: CalibrationResultV2) => void;
    reject: (err: Error) => void;
  } | null = null;

  private inputListeners = new Set<(event: UserInputEvent) => void>();
  private beatListeners = new Set<(beat: BeatNotification) => void>();
  private micLevelListeners = new Set<(sample: MicLevelSample) => void>();
  private latencyBeatListeners = new Set<(beatIndex: number) => void>();
  private pitchListeners = new Set<(sample: DetectedPitchSample) => void>();
  private referenceEndedListeners = new Set<() => void>();
  private analysisWindowListeners = new Set<(payload: AnalysisWindowPayload) => void>();
  private analysisStreamEnabled = false;
  private bluetoothKeepAlive = false;

  private boundKeyDown = (e: KeyboardEvent) => this.handleKeyEvent(e, 'onset');
  private boundKeyUp = (e: KeyboardEvent) => this.handleKeyEvent(e, 'release');
  private boundMidiMessage = (e: MIDIMessageEvent) => this.handleMidiMessage(e);

  private ensureAudioContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    return this.ctx;
  }

  private async resumeContextIfNeeded(): Promise<void> {
    if (this.ctx && this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore browser autoplay rejection until next user gesture
      }
    }
  }

  private async initWorkletOnce(): Promise<void> {
    if (this.workletNode || this.useFallbackScheduler) return;
    if (this.workletInitPromise) {
      await this.workletInitPromise;
      return;
    }

    const ctx = this.ensureAudioContext();
    this.workletInitPromise = (async () => {
      if (
        !ctx.audioWorklet ||
        typeof ctx.audioWorklet.addModule !== 'function' ||
        typeof AudioWorkletNode === 'undefined'
      ) {
        this.useFallbackScheduler = true;
        return;
      }

      const workletUrl = resolvePublicAssetUrl('rhythm-audio-worklet.js');
      try {
        await ctx.audioWorklet.addModule(workletUrl);
        const node = new AudioWorkletNode(ctx, 'rhythm-audio-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.port.onmessage = (event) => this.handleWorkletMessage(event.data);
        node.connect(ctx.destination);
        node.port.postMessage({
          type: 'set-mic-calibration',
          ppRms: this.micCalibration.ppRms,
          ffRms: this.micCalibration.ffRms,
        });
        node.port.postMessage({
          type: 'set-echo-gate',
          enabled: this.echoGateMs > 0,
          ms: this.echoGateMs,
        });
        node.port.postMessage({
          type: 'set-melodic-pitch',
          enabled: this.melodicPitchEnabled,
        });
        node.port.postMessage({
          type: 'set-analysis-stream',
          enabled: this.analysisStreamEnabled,
        });
        node.port.postMessage({
          type: 'set-bluetooth-keepalive',
          enabled: this.bluetoothKeepAlive,
        });
        this.workletNode = node;
      } catch (err) {
        console.warn(
          `[AudioBridge] AudioWorklet no disponible (${workletUrl}); activando scheduler Web Audio de alta precisión.`,
          err
        );
        this.workletNode = null;
        this.useFallbackScheduler = true;
      }
    })();

    try {
      await this.workletInitPromise;
    } finally {
      this.workletInitPromise = null;
    }
  }

  private stopFallbackScheduler(): void {
    if (this.fallbackRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.fallbackRafId);
    }
    this.fallbackRafId = 0;
    this.fallbackCountInEvents = [];
    this.fallbackScoreEvents = [];
    this.fallbackRefEvents = [];
    this.fallbackRefActive = false;
    this.fallbackRefEndedEmitted = false;
    this.fallbackNextCountInIdx = 0;
    this.fallbackNextScoreIdx = 0;
    this.fallbackNextRefIdx = 0;
    this.fallbackLoopIteration = 0;
    this.fallbackRefLoopIteration = 0;
    this.fallbackPendingBeats = [];
    if (this.fallbackSessionGain) {
      try {
        this.fallbackSessionGain.gain.value = 0;
        this.fallbackSessionGain.disconnect();
      } catch {
        // ignore already disconnected node
      }
      this.fallbackSessionGain = null;
    }
  }

  private ensureFallbackSessionGain(): GainNode | null {
    if (!this.ctx) return null;
    if (!this.fallbackSessionGain) {
      const gain = this.ctx.createGain();
      gain.gain.value = 1;
      gain.connect(this.ctx.destination);
      this.fallbackSessionGain = gain;
    }
    return this.fallbackSessionGain;
  }

  private scheduleFallbackClick(
    targetAudioSec: number,
    accent: ClickAccent,
    forceAudible: boolean
  ): void {
    if (!this.ctx) return;
    if ((!forceAudible && this.metronomeMuted) || this.metronomeGain <= 0.001) return;
    const dest = this.ensureFallbackSessionGain() ?? this.ctx.destination;
    const t = Math.max(this.ctx.currentTime + 0.002, targetAudioSec);

    const freq =
      accent === 'strong'
        ? 1320
        : accent === 'medium'
          ? 990
          : accent === 'subdivision'
            ? 880
            : 660;
    const accentGain =
      accent === 'strong'
        ? 0.72
        : accent === 'medium'
          ? 0.52
          : accent === 'subdivision'
            ? 0.18
            : 0.36;
    const decaySec =
      accent === 'strong'
        ? 0.048
        : accent === 'medium'
          ? 0.04
          : accent === 'subdivision'
            ? 0.025
            : 0.035;

    const gain = this.ctx.createGain();
    const peak = Math.max(0.001, accentGain * this.metronomeGain * 0.48);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);
    gain.connect(dest);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.connect(gain);
    osc.start(t);
    osc.stop(t + decaySec + 0.01);
  }

  private scheduleFallbackReferenceNote(
    targetAudioSec: number,
    ev: ReferenceNoteEvent
  ): void {
    if (!this.ctx) return;
    const dest = this.ensureFallbackSessionGain() ?? this.ctx.destination;
    const t = Math.max(this.ctx.currentTime + 0.002, targetAudioSec);
    const vel = Math.max(0.08, Math.min(1, Number(ev.velocityNorm) || 0.72));
    const accentBoost = ev.accent ? 1.18 : 1.0;
    const durSec = Math.max(0.04, Math.min(8, Number(ev.durationSec) || 0.25));

    const env = this.ctx.createGain();
    env.connect(dest);

    if (ev.isMelodic && typeof ev.midi === 'number' && Number.isFinite(ev.midi)) {
      const freq = 440 * Math.pow(2, (ev.midi - 69) / 12);
      const peak = Math.min(0.45, 0.26 * vel * accentBoost);
      const releaseSec = Math.min(0.18, Math.max(0.06, durSec * 0.25));
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.01);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, peak * 0.62), t + durSec);
      env.gain.exponentialRampToValueAtTime(0.0001, t + durSec + releaseSec);

      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, t);
      osc1.connect(env);

      const osc2 = this.ctx.createOscillator();
      const g2 = this.ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(freq * 2, t);
      g2.gain.setValueAtTime(0.22, t);
      osc2.connect(g2);
      g2.connect(env);

      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + durSec + releaseSec + 0.02);
      osc2.stop(t + durSec + releaseSec + 0.02);
    } else if (ev.voice === '2') {
      const decaySec = Math.max(0.09, Math.min(0.24, durSec * 0.72));
      const peak = Math.min(0.5, 0.36 * vel * accentBoost);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(ev.accent ? 236 : 220, t);
      osc.frequency.exponentialRampToValueAtTime(148, t + Math.min(0.08, decaySec));
      osc.connect(env);
      osc.start(t);
      osc.stop(t + decaySec + 0.02);
    } else {
      const decaySec = Math.max(0.05, Math.min(0.15, durSec * 0.48));
      const peak = Math.min(0.45, 0.32 * vel * accentBoost);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);

      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(980, t);
      osc.connect(env);
      osc.start(t);
      osc.stop(t + decaySec + 0.02);
    }
  }

  private startFallbackScheduler(params: {
    countInEvents: MetronomeClickEvent[];
    scoreEvents: MetronomeClickEvent[];
    referenceEvents: ReferenceNoteEvent[];
    referenceActive: boolean;
    loopDurationSec: number;
  }): void {
    this.stopFallbackScheduler();
    this.ensureFallbackSessionGain();
    this.fallbackCountInEvents = params.countInEvents;
    this.fallbackScoreEvents = params.scoreEvents;
    this.fallbackRefEvents = params.referenceEvents;
    this.fallbackRefActive = params.referenceActive;
    this.fallbackRefEndedEmitted = false;
    this.fallbackNextCountInIdx = 0;
    this.fallbackNextScoreIdx = 0;
    this.fallbackNextRefIdx = 0;
    this.fallbackLoopIteration = 0;
    this.fallbackRefLoopIteration = 0;
    this.fallbackLoopDurationSec = params.loopDurationSec;
    this.fallbackPendingBeats = [];

    const step = () => {
      this.tickFallbackScheduler();
      if ((this.isPlaying || this.calibratingLatency) && !this.workletNode) {
        this.fallbackRafId = requestAnimationFrame(step);
      } else {
        this.fallbackRafId = 0;
      }
    };
    this.tickFallbackScheduler();
    if (typeof requestAnimationFrame === 'function') {
      this.fallbackRafId = requestAnimationFrame(step);
    }
  }

  private tickFallbackScheduler(): void {
    if (!this.ctx || (!this.isPlaying && !this.calibratingLatency)) return;
    const nowSec = this.ctx.currentTime;
    const horizonSec = nowSec + 0.14;

    if (this.waitModePaused) return;

    // Dispatch due beat notifications on the main thread
    while (
      this.fallbackPendingBeats.length > 0 &&
      this.fallbackPendingBeats[0].fireAtAudioSec <= nowSec + 0.012
    ) {
      const next = this.fallbackPendingBeats.shift()!;
      if (next.isLatency) {
        this.latencyBeatListeners.forEach((cb) => cb(next.beatIndex));
      } else if (next.beat) {
        if (next.beat.isCountIn) {
          this.currentCountInRemaining = Math.max(
            0,
            this.countInBeatsTotal - next.beat.beatIndex
          );
        } else {
          this.currentCountInRemaining = 0;
          if (typeof next.beat.loopIteration === 'number') {
            this.lastKnownLoopIteration = next.beat.loopIteration;
          }
        }
        this.beatListeners.forEach((cb) => cb(next.beat!));
      }
    }

    const originAudioSec = this.calibratingLatency
      ? this.calibrationStartAudioSec
      : this.sessionStartAudioSec;

    // 1. Count-in events
    while (this.fallbackNextCountInIdx < this.fallbackCountInEvents.length) {
      const ev = this.fallbackCountInEvents[this.fallbackNextCountInIdx];
      const targetSec = originAudioSec + ev.timeSec;
      if (targetSec > horizonSec) break;
      if (targetSec >= nowSec - 0.04) {
        if (!ev.muted) {
          this.scheduleFallbackClick(targetSec, ev.accent, true);
        }
        const beatIndex = this.fallbackNextCountInIdx;
        this.fallbackPendingBeats.push({
          fireAtAudioSec: targetSec,
          isLatency: false,
          beatIndex,
          beat: {
            isCountIn: true,
            accent: ev.accent === 'subdivision' ? 'weak' : ev.accent,
            beatIndex,
            loopIteration: 0,
            audioTimeSec: targetSec,
            scoreTimeSec: ev.timeSec - this.countInDurationSec,
            isSubdivision: Boolean(ev.isSubdivision || ev.accent === 'subdivision'),
            muted: Boolean(ev.muted),
            measureNumber: ev.measureNumber,
          },
        });
      }
      this.fallbackNextCountInIdx++;
    }

    // 2. Score / calibration metronome events
    const scoreOriginSec = originAudioSec + (this.calibratingLatency ? 0 : this.countInDurationSec);
    const loopOn = this.calibratingLatency ? true : this.loopEnabled;
    while (
      this.fallbackScoreEvents.length > 0 &&
      this.fallbackNextScoreIdx < this.fallbackScoreEvents.length
    ) {
      const ev = this.fallbackScoreEvents[this.fallbackNextScoreIdx];
      const loopOffsetSec =
        loopOn && this.fallbackLoopDurationSec > 0
          ? this.fallbackLoopIteration * this.fallbackLoopDurationSec
          : 0;
      const targetSec = scoreOriginSec + ev.timeSec + loopOffsetSec;
      if (targetSec > horizonSec) break;
      if (targetSec >= nowSec - 0.04) {
        if (!ev.muted) {
          this.scheduleFallbackClick(targetSec, ev.accent, this.calibratingLatency);
        }
        const beatIndex = this.fallbackNextScoreIdx;
        this.fallbackPendingBeats.push({
          fireAtAudioSec: targetSec,
          isLatency: this.calibratingLatency,
          beatIndex,
          beat: this.calibratingLatency
            ? undefined
            : {
                isCountIn: false,
                accent: ev.accent === 'subdivision' ? 'weak' : ev.accent,
                beatIndex,
                loopIteration: this.fallbackLoopIteration,
                audioTimeSec: targetSec,
                scoreTimeSec: ev.timeSec,
                isSubdivision: Boolean(ev.isSubdivision || ev.accent === 'subdivision'),
                muted: Boolean(ev.muted),
                measureNumber: ev.measureNumber,
              },
        });
      }
      this.fallbackNextScoreIdx++;
      if (
        this.fallbackNextScoreIdx >= this.fallbackScoreEvents.length &&
        loopOn &&
        this.fallbackLoopDurationSec > 0
      ) {
        this.fallbackNextScoreIdx = 0;
        this.fallbackLoopIteration++;
      }
    }

    // 3. Reference playback synthesized notes
    if (this.fallbackRefActive && this.fallbackRefEvents.length > 0) {
      while (this.fallbackNextRefIdx < this.fallbackRefEvents.length) {
        const rev = this.fallbackRefEvents[this.fallbackNextRefIdx];
        const refLoopOffsetSec =
          this.loopEnabled && this.fallbackLoopDurationSec > 0
            ? this.fallbackRefLoopIteration * this.fallbackLoopDurationSec
            : 0;
        const targetSec = scoreOriginSec + rev.timeSec + refLoopOffsetSec;
        if (targetSec > horizonSec) break;
        if (targetSec >= nowSec - 0.04) {
          this.scheduleFallbackReferenceNote(targetSec, rev);
        }
        this.fallbackNextRefIdx++;
        if (
          this.fallbackNextRefIdx >= this.fallbackRefEvents.length &&
          this.loopEnabled &&
          this.fallbackLoopDurationSec > 0
        ) {
          this.fallbackNextRefIdx = 0;
          this.fallbackRefLoopIteration++;
        }
      }

      if (
        !this.loopEnabled &&
        !this.fallbackRefEndedEmitted &&
        this.fallbackNextRefIdx >= this.fallbackRefEvents.length
      ) {
        let maxEndSec = 0;
        for (const rev of this.fallbackRefEvents) {
          const endSec = (Number(rev.timeSec) || 0) + Math.max(0.04, Number(rev.durationSec) || 0.2);
          if (endSec > maxEndSec) maxEndSec = endSec;
        }
        if (nowSec >= scoreOriginSec + maxEndSec + 0.26) {
          this.fallbackRefEndedEmitted = true;
          this.fallbackRefActive = false;
          this.isPlaying = false;
          this.referenceEndedListeners.forEach((cb) => cb());
        }
      }
    }
  }

  async init(): Promise<void> {
    this.ensureAudioContext();
    await this.resumeContextIfNeeded();
    await this.initWorkletOnce();
    await this.resumeContextIfNeeded();

    if (!this.listenersAttached && typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDown);
      window.addEventListener('keyup', this.boundKeyUp);
      this.listenersAttached = true;
    }
  }

  /**
   * Returns high-precision hardware audio clock in milliseconds.
   * Prefers `getOutputTimestamp()` interpolation when supported and coherent with `currentTime`.
   */
  private getPreciseAudioTimeMs(): number {
    if (!this.ctx) return performance.now();
    const ctxMs = this.ctx.currentTime * 1000;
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
        if (deltaMs >= -5 && deltaMs <= 120) {
          const interpolatedMs = ts.contextTime * 1000 + Math.max(0, Math.min(deltaMs, 80));
          if (Math.abs(interpolatedMs - ctxMs) < 250) {
            return interpolatedMs;
          }
        }
      }
    }
    return ctxMs;
  }

  /**
   * Projects a native DOM/MIDI `event.timeStamp` against `AudioContext.getOutputTimestamp()`
   * with epoch sanity check (`|performance.now() - eventTimeStamp| < 500 ms`).
   */
  private projectEventTimeStampToAudioMs(eventTimeStamp: number | undefined): number {
    if (
      this.ctx &&
      typeof eventTimeStamp === 'number' &&
      Number.isFinite(eventTimeStamp) &&
      Math.abs(performance.now() - eventTimeStamp) < 500 &&
      typeof this.ctx.getOutputTimestamp === 'function'
    ) {
      const ts = this.ctx.getOutputTimestamp();
      if (
        ts &&
        typeof ts.contextTime === 'number' &&
        typeof ts.performanceTime === 'number' &&
        ts.contextTime > 0 &&
        ts.performanceTime > 0
      ) {
        const projectedMs = ts.contextTime * 1000 + (eventTimeStamp - ts.performanceTime);
        const nowCtxMs = this.ctx.currentTime * 1000;
        if (Number.isFinite(projectedMs) && Math.abs(projectedMs - nowCtxMs) < 500) {
          return projectedMs;
        }
      }
    }
    return this.getPreciseAudioTimeMs();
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
          isSubdivision: Boolean(msg.isSubdivision),
          muted: Boolean(msg.muted),
          measureNumber:
            typeof msg.measureNumber === 'number' ? msg.measureNumber : undefined,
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
        if (typeof msg.pitchHz === 'number' && Number.isFinite(msg.pitchHz)) {
          event.pitch_hz = msg.pitchHz;
        }
        if (typeof msg.midiNote === 'number' && Number.isFinite(msg.midiNote)) {
          event.midi_note = msg.midiNote;
        }
        if (typeof msg.centsOff === 'number' && Number.isFinite(msg.centsOff)) {
          event.pitch_cents_off = msg.centsOff;
        }
        this.inputListeners.forEach((cb) => cb(event));
        break;
      }

      case 'pitch-sample': {
        const sample: DetectedPitchSample = {
          frequencyHz: Number(msg.frequencyHz) || 0,
          midiNote: Number(msg.midiNote) || 0,
          centsOff: Number(msg.centsOff) || 0,
          clarity: Number(msg.clarity) || 0,
          audioTimeSec: Number(msg.audioTimeSec) || 0,
        };
        this.pitchListeners.forEach((cb) => cb(sample));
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

      case 'analysis-window': {
        const samples =
          msg.samples instanceof Float32Array
            ? msg.samples
            : new Float32Array((msg.samples as ArrayLike<number>) || []);
        const payload: AnalysisWindowPayload = {
          samples,
          sampleRate: Number(msg.sampleRate) || 44100,
          audioTimeSec: Number(msg.audioTimeSec) || 0,
        };
        this.analysisWindowListeners.forEach((cb) => cb(payload));
        break;
      }

      case 'reference-ended': {
        this.isPlaying = false;
        this.referenceEndedListeners.forEach((cb) => cb());
        break;
      }

      case 'loopback-complete': {
        const pending = this.loopbackPending;
        if (!pending) break;
        this.loopbackPending = null;
        const recorded =
          msg.recorded instanceof Float32Array
            ? msg.recorded
            : new Float32Array((msg.recorded as ArrayLike<number>) || []);
        const sr = Number(msg.sampleRate) || pending.probe.sampleRate;
        const result = estimateLoopbackLatency(
          recorded,
          pending.probe.template,
          pending.probe.pulseEmitFrames,
          sr,
          { lockedByTeacher: this.teacherLocked }
        );
        this.lastCalibrationResult = result;
        saveStoredCalibrationResult(result);
        if (result.quality === 'valid' && !this.teacherLocked) {
          this.calibrationOffsetMs = Math.round(result.offset_ms * 10) / 10;
          saveStoredLatencyOffset(this.calibrationOffsetMs);
        }
        pending.resolve(result);
        break;
      }

      default:
        break;
    }
  }

  private mapAudioMsToSessionMs(rawAudioTimeMs: number): number {
    if (this.waitModePaused) {
      return Math.max(0, (this.waitModeAnchorScoreMs - this.loopStartScoreMs) / this.speedFactor);
    }
    const scoreStartAudioMs = (this.sessionStartAudioSec + this.countInDurationSec) * 1000;
    const elapsedRealMs = rawAudioTimeMs - this.calibrationOffsetMs - scoreStartAudioMs;
    if (this.loopEnabled && this.loopSpanRealMs > 0 && elapsedRealMs >= 0) {
      return elapsedRealMs % this.loopSpanRealMs;
    }
    return elapsedRealMs;
  }

  private resolveKeyVoice(code: string): string | undefined {
    if (!this.twoHandMode) return undefined;
    if (code === 'KeyJ') return '1';
    if (code === 'KeyF') return '2';
    if (code === 'Space') return '1';
    return undefined;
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

    if (!this.keyboardRhythmEnabled) {
      if (e.code === 'Space' && this.isPlaying) {
        e.preventDefault();
      }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
    }

    // If latency calibration modal is running, ignore here (modal handles via tapCalibration)
    if (this.calibratingLatency) return;
    if (this.inputSource !== 'keyboard' || !this.isPlaying) return;

    const rawAudioMs = this.projectEventTimeStampToAudioMs(e.timeStamp);
    const sessionTimestampMs = this.mapAudioMsToSessionMs(rawAudioMs);
    const voice = this.resolveKeyVoice(e.code);
    const event: UserInputEvent = {
      timestamp_ms: sessionTimestampMs,
      type,
      velocity_norm: type === 'onset' ? 0.72 : 0,
      source: 'keyboard',
      ...(voice ? { voice } : {}),
    };
    this.inputListeners.forEach((cb) => cb(event));
  }

  private handleMidiMessage(e: MIDIMessageEvent): void {
    const parsed = parseWebMidiMessage(e.data);
    if (!parsed || this.inputSource !== 'midi' || !this.isPlaying) return;

    // Polyphonic: emit every simultaneous note event with native timestamp projection
    const rawAudioMs = this.projectEventTimeStampToAudioMs(e.timeStamp);
    const sessionTimestampMs = this.mapAudioMsToSessionMs(rawAudioMs);
    const event: UserInputEvent = {
      timestamp_ms: sessionTimestampMs,
      type: parsed.type,
      velocity_norm: parsed.velocityNorm,
      midi_note: parsed.note,
      source: 'midi',
    };
    if (parsed.type === 'onset' && this.melodicPitchEnabled) {
      event.pitch_hz = 440 * Math.pow(2, (parsed.note - 69) / 12);
      event.pitch_cents_off = 0;
    }
    this.inputListeners.forEach((cb) => cb(event));
  }

  async startSession(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    if (!this.ctx) {
      throw new Error('AudioContext no inicializado');
    }
    await this.resumeContextIfNeeded();

    this.speedFactor = Math.max(0.4, Math.min(1.25, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;
    this.metronomeMuted = schedule.metronomeMuted;
    if (typeof schedule.metronomeGain === 'number') {
      this.metronomeGain = schedule.metronomeGain;
    }
    if (typeof schedule.twoHandMode === 'boolean') {
      this.twoHandMode = schedule.twoHandMode;
    }
    if (typeof schedule.melodicPitchEnabled === 'boolean') {
      this.setMelodicPitchEnabled(schedule.melodicPitchEnabled);
    }
    if (typeof schedule.echoGateMs === 'number') {
      this.setEchoGateMs(schedule.echoGateMs);
    }

    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop,
      {
        subdivisionMode: schedule.subdivisionMode ?? schedule.subdivision,
        muteBars: schedule.muteBars,
      }
    );

    this.countInDurationSec = built.countInDurationSec;
    this.countInBeatsTotal = built.countInEvents.length;
    this.currentCountInRemaining = built.countInEvents.length;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    this.lastKnownLoopIteration = 0;
    this.waitModePaused = false;
    this.waitModeAnchorScoreMs = built.loopStartScoreMs;

    // Schedule slight future lead (80 ms) for rock-solid sample-accurate frame 0
    const leadSec = 0.08;
    const startAudioSec = this.ctx.currentTime + leadSec;
    const startFrame = Math.round(startAudioSec * this.ctx.sampleRate);
    this.sessionStartAudioSec = startFrame / this.ctx.sampleRate;
    this.isPlaying = true;

    if (this.workletNode) {
      this.stopFallbackScheduler();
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
    } else {
      this.startFallbackScheduler({
        countInEvents: built.countInEvents,
        scoreEvents: built.scoreEvents,
        referenceEvents: [],
        referenceActive: false,
        loopDurationSec: built.loopSpanRealMs / 1000,
      });
    }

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
    this.waitModePaused = false;
    this.currentCountInRemaining = 0;
    this.stopFallbackScheduler();
    this.workletNode?.port.postMessage({ type: 'stop' });
  }

  async startReferencePlayback(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    if (!this.ctx) {
      throw new Error('AudioContext no inicializado');
    }
    await this.resumeContextIfNeeded();

    this.speedFactor = Math.max(0.4, Math.min(1.25, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;
    this.metronomeMuted = schedule.metronomeMuted;
    if (typeof schedule.metronomeGain === 'number') {
      this.metronomeGain = schedule.metronomeGain;
    }

    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop,
      {
        subdivisionMode: schedule.subdivisionMode ?? schedule.subdivision,
        muteBars: undefined,
      }
    );
    const referenceEvents = buildReferenceSchedule(
      schedule.score,
      this.speedFactor,
      schedule.loop,
      schedule.activeVoices
    );

    this.countInDurationSec = built.countInDurationSec;
    this.countInBeatsTotal = built.countInEvents.length;
    this.currentCountInRemaining = built.countInEvents.length;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    this.lastKnownLoopIteration = 0;
    this.waitModePaused = false;
    this.waitModeAnchorScoreMs = built.loopStartScoreMs;

    const leadSec = 0.08;
    const startFrame = Math.round((this.ctx.currentTime + leadSec) * this.ctx.sampleRate);
    this.sessionStartAudioSec = startFrame / this.ctx.sampleRate;
    this.isPlaying = true;

    if (this.workletNode) {
      this.stopFallbackScheduler();
      this.workletNode.port.postMessage({
        type: 'set-mic-enabled',
        enabled: false,
      });

      this.workletNode.port.postMessage({
        type: 'start-reference',
        startFrame,
        countInEvents: built.countInEvents,
        scoreEvents: built.scoreEvents,
        referenceEvents,
        countInDurationSec: built.countInDurationSec,
        loopEnabled: this.loopEnabled,
        loopDurationSec: built.loopSpanRealMs / 1000,
        metronomeMuted: this.metronomeMuted,
        metronomeGain: this.metronomeGain,
      });
    } else {
      this.startFallbackScheduler({
        countInEvents: built.countInEvents,
        scoreEvents: built.scoreEvents,
        referenceEvents,
        referenceActive: true,
        loopDurationSec: built.loopSpanRealMs / 1000,
      });
    }

    return {
      countInDurationRealMs: built.countInDurationSec * 1000,
      loopStartScoreMs: built.loopStartScoreMs,
      loopEndScoreMs: built.loopEndScoreMs,
      loopSpanScoreMs: built.loopEndScoreMs - built.loopStartScoreMs,
      loopSpanRealMs: built.loopSpanRealMs,
      scoreEndMs: schedule.score.total_duration_ms,
    };
  }

  async stopReferencePlayback(): Promise<void> {
    this.isPlaying = false;
    this.waitModePaused = false;
    this.currentCountInRemaining = 0;
    this.stopFallbackScheduler();
    this.workletNode?.port.postMessage({ type: 'stop-reference', stopAll: true });
  }

  setWaitModePaused(paused: boolean, anchorScoreMs?: number): void {
    if (!this.isPlaying || !this.ctx) {
      this.waitModePaused = paused;
      if (typeof anchorScoreMs === 'number' && Number.isFinite(anchorScoreMs)) {
        this.waitModeAnchorScoreMs = anchorScoreMs;
      }
      return;
    }

    if (paused && !this.waitModePaused) {
      const currentScoreMs =
        typeof anchorScoreMs === 'number' && Number.isFinite(anchorScoreMs)
          ? anchorScoreMs
          : this.getScoreTimeMs();
      this.waitModePaused = true;
      this.waitModeAnchorScoreMs = currentScoreMs;
      const anchorSec = Math.max(
        0,
        (currentScoreMs - this.loopStartScoreMs) / this.speedFactor / 1000
      );
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'set-wait-paused',
          paused: true,
          anchorTimeSec: anchorSec,
        });
      } else {
        this.fallbackPendingBeats = [];
        if (this.fallbackSessionGain) {
          try {
            this.fallbackSessionGain.gain.value = 0;
            this.fallbackSessionGain.disconnect();
          } catch {
            // ignore already disconnected gain node
          }
          this.fallbackSessionGain = null;
        }
      }
    } else if (!paused && this.waitModePaused) {
      const targetScoreMs =
        typeof anchorScoreMs === 'number' && Number.isFinite(anchorScoreMs)
          ? anchorScoreMs
          : this.waitModeAnchorScoreMs;
      const targetRealSec = Math.max(
        0,
        (targetScoreMs - this.loopStartScoreMs) / this.speedFactor / 1000
      );
      const nowAudioSec = this.getPreciseAudioTimeMs() / 1000;
      this.sessionStartAudioSec = nowAudioSec - this.countInDurationSec - targetRealSec;
      this.waitModePaused = false;
      this.waitModeAnchorScoreMs = targetScoreMs;
      if (this.workletNode) {
        this.workletNode.port.postMessage({
          type: 'set-wait-paused',
          paused: false,
          resumeStartFrame: Math.round(this.sessionStartAudioSec * this.ctx.sampleRate),
          anchorTimeSec: targetRealSec,
        });
      } else {
        let idx = 0;
        while (
          idx < this.fallbackScoreEvents.length &&
          this.fallbackScoreEvents[idx].timeSec < targetRealSec - 0.002
        ) {
          idx++;
        }
        this.fallbackPendingBeats = [];
        this.fallbackNextScoreIdx = idx;
        this.fallbackNextCountInIdx = this.fallbackCountInEvents.length;
        this.ensureFallbackSessionGain();
      }
    } else if (paused && typeof anchorScoreMs === 'number' && Number.isFinite(anchorScoreMs)) {
      this.waitModeAnchorScoreMs = anchorScoreMs;
    }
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
        isWaitPaused: false,
      };
    }

    if (this.waitModePaused) {
      const sessionRealTimeMs =
        (this.waitModeAnchorScoreMs - this.loopStartScoreMs) / this.speedFactor;
      return {
        isPlaying: true,
        audioTimeMs,
        sessionRealTimeMs,
        scoreTimeMs: this.waitModeAnchorScoreMs,
        countInRemainingBeats: 0,
        inCountIn: false,
        loopIteration: this.lastKnownLoopIteration,
        loopStartScoreMs: this.loopStartScoreMs,
        loopEndScoreMs: this.loopEndScoreMs,
        loopSpanRealMs: this.loopSpanRealMs,
        isWaitPaused: true,
      };
    }

    const scoreStartAudioMs = (this.sessionStartAudioSec + this.countInDurationSec) * 1000;
    const rawElapsedRealMs = audioTimeMs - scoreStartAudioMs;
    const hasCountIn = this.countInBeatsTotal > 0 && this.countInDurationSec > 0;
    const inCountIn = hasCountIn && rawElapsedRealMs < 0;

    let sessionRealTimeMs = rawElapsedRealMs;
    let scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    let loopIteration = this.lastKnownLoopIteration;

    if (!inCountIn && this.loopEnabled && this.loopSpanRealMs > 0 && rawElapsedRealMs >= 0) {
      loopIteration = Math.floor(rawElapsedRealMs / this.loopSpanRealMs);
      sessionRealTimeMs = rawElapsedRealMs % this.loopSpanRealMs;
      scoreTimeMs = this.loopStartScoreMs + sessionRealTimeMs * this.speedFactor;
    } else if (inCountIn) {
      scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    }

    const countInDurationMs = this.countInDurationSec * 1000;
    const analyticalCountInRemaining = inCountIn
      ? Math.max(
          1,
          Math.min(
            this.countInBeatsTotal,
            Math.ceil(((-rawElapsedRealMs) / countInDurationMs) * this.countInBeatsTotal)
          )
        )
      : 0;

    return {
      isPlaying: true,
      audioTimeMs,
      sessionRealTimeMs,
      scoreTimeMs,
      countInRemainingBeats: analyticalCountInRemaining,
      inCountIn,
      loopIteration,
      loopStartScoreMs: this.loopStartScoreMs,
      loopEndScoreMs: this.loopEndScoreMs,
      loopSpanRealMs: this.loopSpanRealMs,
      isWaitPaused: false,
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

  setTwoHandMode(enabled: boolean): void {
    this.twoHandMode = Boolean(enabled);
  }

  isTwoHandMode(): boolean {
    return this.twoHandMode;
  }

  setKeyboardRhythmEnabled(enabled: boolean): void {
    this.keyboardRhythmEnabled = Boolean(enabled);
  }

  setMelodicPitchEnabled(enabled: boolean): void {
    this.melodicPitchEnabled = Boolean(enabled);
    this.workletNode?.port.postMessage({
      type: 'set-melodic-pitch',
      enabled: this.melodicPitchEnabled,
    });
  }

  setEchoGateMs(ms: number): void {
    this.echoGateMs = Math.max(0, Math.min(120, Number.isFinite(ms) ? ms : DEFAULT_ECHO_GATE_MS));
    this.workletNode?.port.postMessage({
      type: 'set-echo-gate',
      enabled: this.echoGateMs > 0,
      ms: this.echoGateMs,
    });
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
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'preview-click', accent });
    } else if (this.ctx) {
      void this.resumeContextIfNeeded();
      this.scheduleFallbackClick(this.ctx.currentTime + 0.005, accent, true);
    }
  }

  private rebindActiveMidiInputs(): void {
    if (!this.midiAccess) return;
    this.midiAccess.inputs.forEach((input) => {
      input.onmidimessage = null;
    });
    if (this.activeMidiPortId) {
      const port = this.midiAccess.inputs.get(this.activeMidiPortId);
      if (port) {
        port.onmidimessage = this.boundMidiMessage;
      }
    } else {
      this.midiAccess.inputs.forEach((input) => {
        input.onmidimessage = this.boundMidiMessage;
      });
    }
  }

  async listMidiPorts(): Promise<MidiPortInfo[]> {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      return [];
    }
    try {
      if (!this.midiAccess) {
        this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
        this.midiAccess.onstatechange = () => {
          this.rebindActiveMidiInputs();
        };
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

    this.activeMidiPortId = portId;
    this.rebindActiveMidiInputs();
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
    if (this.teacherLocked) {
      return;
    }
    this.calibrationOffsetMs = Math.round(offsetMs * 10) / 10;
    saveStoredLatencyOffset(this.calibrationOffsetMs);
  }

  setCalibrationDeviceType(deviceType: CalibrationDeviceType): void {
    this.calibrationDeviceType = deviceType;
    saveStoredDeviceType(deviceType);
  }

  getCalibrationDeviceType(): CalibrationDeviceType {
    return this.calibrationDeviceType;
  }

  getLastCalibrationResult(): CalibrationResultV2 | null {
    return this.lastCalibrationResult ? { ...this.lastCalibrationResult } : null;
  }

  isTeacherLocked(): boolean {
    return this.teacherLocked;
  }

  verifyTeacherPin(pin: string): boolean {
    return hashPin(pin.trim()) === getStoredTeacherPinHash();
  }

  setTeacherLock(locked: boolean, pin?: string): boolean {
    if (locked) {
      if (typeof pin === 'string' && pin.trim().length > 0) {
        safeLocalStorageSet(STORAGE_TEACHER_PIN_HASH_KEY, hashPin(pin.trim()));
      }
      this.teacherLocked = true;
      saveStoredTeacherLock(true);
      if (this.lastCalibrationResult) {
        this.lastCalibrationResult = {
          ...this.lastCalibrationResult,
          locked_by_teacher: true,
        };
        saveStoredCalibrationResult(this.lastCalibrationResult);
      }
      return true;
    }

    // Unlocking requires matching PIN if supplied
    if (typeof pin === 'string' && pin.length > 0 && !this.verifyTeacherPin(pin)) {
      return false;
    }
    this.teacherLocked = false;
    saveStoredTeacherLock(false);
    if (this.lastCalibrationResult) {
      this.lastCalibrationResult = {
        ...this.lastCalibrationResult,
        locked_by_teacher: false,
      };
      saveStoredCalibrationResult(this.lastCalibrationResult);
    }
    return true;
  }

  async runLoopbackCalibration(): Promise<CalibrationResultV2> {
    await this.stopLatencyCalibration();
    await this.init();
    const micOk = await this.startMic();
    if (!micOk || !this.ctx || !this.workletNode) {
      const failed: CalibrationResultV2 = {
        mode: 'loopback',
        offset_ms: this.calibrationOffsetMs,
        mad_ms: 0,
        iqr_ms: 0,
        std_dev_ms: 0,
        sample_count: 0,
        device_type: 'mic',
        quality: 'unstable',
        warning: 'No se pudo activar el micrófono para la calibración acústica loopback.',
        locked_by_teacher: this.teacherLocked,
        snr_db: 0,
        confidence: 0,
      };
      this.lastCalibrationResult = failed;
      return failed;
    }

    if (this.loopbackPending) {
      this.loopbackPending.reject(new Error('Calibración loopback reemplazada.'));
      this.loopbackPending = null;
    }

    const probe = generateLoopbackProbeSignal(this.ctx.sampleRate, 8, 0.26);
    const signalCopy = new Float32Array(probe.signal);

    return new Promise<CalibrationResultV2>((resolve, reject) => {
      this.loopbackPending = { probe, resolve, reject };
      this.workletNode?.port.postMessage(
        {
          type: 'start-loopback-calibration',
          signal: signalCopy,
          captureLength: signalCopy.length,
        },
        [signalCopy.buffer]
      );
    });
  }

  async startLatencyCalibration(bpm = 100): Promise<void> {
    await this.stopLatencyCalibration();
    await this.init();
    if (!this.ctx) return;
    await this.resumeContextIfNeeded();

    this.isPlaying = false;
    this.calibratingLatency = true;
    this.calibrationErrorsMs = [];
    this.calibrationStepSec = 60 / Math.max(60, Math.min(160, bpm));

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

    if (this.workletNode) {
      this.stopFallbackScheduler();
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
    } else {
      this.startFallbackScheduler({
        countInEvents: [],
        scoreEvents: events,
        referenceEvents: [],
        referenceActive: false,
        loopDurationSec: 24 * this.calibrationStepSec,
      });
    }
  }

  async tapCalibration(): Promise<CalibrationStatus> {
    if (!this.calibratingLatency) {
      return {
        totalTaps: this.calibrationErrorsMs.length,
        discardedTaps: Math.min(this.calibrationErrorsMs.length, CALIBRATION_DISCARD_TAPS),
        targetTaps: CALIBRATION_TARGET_TAPS,
        lastErrorMs:
          this.calibrationErrorsMs.length > 0
            ? this.calibrationErrorsMs[this.calibrationErrorsMs.length - 1]
            : null,
        medianOffsetMs: computeCalibrationMedianMs(
          this.calibrationErrorsMs,
          CALIBRATION_DISCARD_TAPS
        ),
        rawErrorsMs: [...this.calibrationErrorsMs],
        complete: this.calibrationErrorsMs.length >= CALIBRATION_TARGET_TAPS,
        result: this.lastCalibrationResult,
      };
    }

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

    let result: CalibrationResultV2 | null = null;

    if (complete) {
      await this.stopLatencyCalibration();

      result = evaluateHumanCalibration(
        this.calibrationErrorsMs,
        this.calibrationDeviceType,
        {
          discardCount: CALIBRATION_DISCARD_TAPS,
          lockedByTeacher: this.teacherLocked,
        }
      );
      this.lastCalibrationResult = result;
      saveStoredCalibrationResult(result);

      // Guardrail: NEVER overwrite saved offset if unstable (MAD/SD > 18 ms) or locked by teacher
      if (result.quality !== 'unstable' && !this.teacherLocked) {
        this.calibrationOffsetMs = result.offset_ms;
        saveStoredLatencyOffset(this.calibrationOffsetMs);
      }
    }

    return {
      totalTaps: this.calibrationErrorsMs.length,
      discardedTaps: Math.min(this.calibrationErrorsMs.length, CALIBRATION_DISCARD_TAPS),
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: errorMs,
      medianOffsetMs,
      rawErrorsMs: [...this.calibrationErrorsMs],
      complete,
      result,
    };
  }

  async stopLatencyCalibration(): Promise<void> {
    this.calibratingLatency = false;
    this.stopFallbackScheduler();
    if (this.loopbackPending) {
      this.loopbackPending.reject(new Error('Calibración loopback cancelada.'));
      this.loopbackPending = null;
    }
    this.workletNode?.port.postMessage({ type: 'stop-loopback-calibration' });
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

  onPitchSample(cb: (sample: DetectedPitchSample) => void): () => void {
    this.pitchListeners.add(cb);
    return () => this.pitchListeners.delete(cb);
  }

  onReferenceEnded(cb: () => void): () => void {
    this.referenceEndedListeners.add(cb);
    return () => this.referenceEndedListeners.delete(cb);
  }

  setAnalysisStreamEnabled(enabled: boolean): void {
    this.analysisStreamEnabled = Boolean(enabled);
    this.workletNode?.port.postMessage({
      type: 'set-analysis-stream',
      enabled: this.analysisStreamEnabled,
    });
  }

  onAnalysisWindow(cb: (payload: AnalysisWindowPayload) => void): () => void {
    this.analysisWindowListeners.add(cb);
    return () => this.analysisWindowListeners.delete(cb);
  }

  setDroneFrequencies(frequenciesHz: number[], gain = 0.14): void {
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'set-drone',
        frequenciesHz,
        gain,
      });
      return;
    }
    for (const osc of this.fallbackDroneOscs) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    this.fallbackDroneOscs = [];
    if (this.fallbackDroneGain) {
      try {
        this.fallbackDroneGain.disconnect();
      } catch {
        // ignore
      }
      this.fallbackDroneGain = null;
    }
    const valid = frequenciesHz.filter((f) => Number.isFinite(f) && f >= 32 && f <= 4200).slice(0, 3);
    if (valid.length === 0 || !this.ctx) return;
    const master = this.ctx.createGain();
    master.gain.setValueAtTime(Math.max(0, Math.min(0.45, gain)) / Math.sqrt(valid.length), this.ctx.currentTime);
    master.connect(this.ctx.destination);
    this.fallbackDroneGain = master;
    for (const freq of valid) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      osc.connect(master);
      osc.start();
      this.fallbackDroneOscs.push(osc);
    }
  }

  setBluetoothKeepAlive(enabled: boolean): void {
    this.bluetoothKeepAlive = Boolean(enabled);
    this.workletNode?.port.postMessage({
      type: 'set-bluetooth-keepalive',
      enabled: this.bluetoothKeepAlive,
    });
  }

  emitVirtualInput(params: {
    type: 'onset' | 'release';
    midiNote?: number;
    voice?: string;
    velocityNorm?: number;
  }): void {
    if (!this.isPlaying) return;
    const rawAudioMs = this.getPreciseAudioTimeMs();
    const sessionTimestampMs = this.mapAudioMsToSessionMs(rawAudioMs);
    const hasMidi = typeof params.midiNote === 'number' && Number.isFinite(params.midiNote);
    const vel =
      params.type === 'onset'
        ? Math.max(0.05, Math.min(1, params.velocityNorm ?? 0.78))
        : 0;
    const event: UserInputEvent = {
      timestamp_ms: sessionTimestampMs,
      type: params.type,
      velocity_norm: vel,
      source: hasMidi ? 'midi' : 'keyboard',
      ...(hasMidi ? { midi_note: Math.round(params.midiNote!) } : {}),
      ...(params.voice ? { voice: params.voice } : {}),
    };
    if (params.type === 'onset' && hasMidi) {
      event.pitch_hz = 440 * Math.pow(2, (Math.round(params.midiNote!) - 69) / 12);
      event.pitch_cents_off = 0;
    }
    this.inputListeners.forEach((cb) => cb(event));
  }

  playPreviewNote(midiNote: number, velocityNorm = 0.78): void {
    if (typeof window === 'undefined') return;
    const ctx = this.ensureAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midiNote - 69) / 12);
    const vel = Math.max(0.05, Math.min(1, velocityNorm));

    // Clean metallophone tone: fundamental sine + metallic overtone 2.76x
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.24 * vel, now + 0.004);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.76, now);
    g2.gain.setValueAtTime(0.18, now);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc1.connect(master);
    osc2.connect(g2);
    g2.connect(master);
    master.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.68);
    osc2.stop(now + 0.18);
  }

  dispose(): void {
    this.isPlaying = false;
    this.waitModePaused = false;
    this.calibratingLatency = false;
    this.stopFallbackScheduler();
    this.setDroneFrequencies([]);
    if (this.loopbackPending) {
      this.loopbackPending.reject(new Error('AudioEngine cerrado.'));
      this.loopbackPending = null;
    }
    if (this.listenersAttached && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
      window.removeEventListener('keyup', this.boundKeyUp);
      this.listenersAttached = false;
    }
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
      this.midiAccess.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
    }
    this.activeMidiPortId = null;
    void this.stopMic();
    this.workletNode?.disconnect();
    this.workletNode = null;
    this.useFallbackScheduler = false;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    void this.activeMidiPortId;
  }
}

export const TAURI_CLOCK_SYNC_INTERVAL_MS = 24;
export const TAURI_CLOCK_MAX_EXTRAPOLATION_MS = 80;

/**
 * Pure, drift-free hardware-clock anchor synchronizer for TauriAudioEngine.
 * Uses single-flight IPC re-anchoring (<= 32 ms), RTT midpoint compensation,
 * bounded [0, 80] ms extrapolation (matching WebAudioEngine), and strict
 * zero-setInterval semantics.
 */
export class TauriClockSynchronizer {
  private readonly syncIntervalMs: number;
  private readonly maxExtrapolationMs: number;

  private anchorHardwareMs = 0;
  private anchorPerfMs = 0;
  private lastRequestPerfMs = -Infinity;
  private lastOutputMs = 0;
  private syncInFlight = false;
  private activeSessionId = 0;
  private paused = false;

  constructor(
    syncIntervalMs = TAURI_CLOCK_SYNC_INTERVAL_MS,
    maxExtrapolationMs = TAURI_CLOCK_MAX_EXTRAPOLATION_MS
  ) {
    this.syncIntervalMs = Math.max(8, Math.min(32, syncIntervalMs));
    this.maxExtrapolationMs = Math.max(16, Math.min(80, maxExtrapolationMs));
  }

  reset(nowPerfMs: number, initialHardwareMs = 0): void {
    this.activeSessionId += 1;
    this.anchorHardwareMs = initialHardwareMs;
    this.anchorPerfMs = nowPerfMs;
    this.lastRequestPerfMs = -Infinity;
    this.lastOutputMs = initialHardwareMs;
    this.syncInFlight = false;
    this.paused = false;
  }

  setPaused(paused: boolean, nowPerfMs: number): void {
    if (this.paused && !paused) {
      this.anchorPerfMs = nowPerfMs;
      this.lastRequestPerfMs = -Infinity;
    }
    this.paused = paused;
  }

  isPaused(): boolean {
    return this.paused;
  }

  shouldSync(nowPerfMs: number): boolean {
    if (this.paused || this.syncInFlight) return false;
    return nowPerfMs - this.lastRequestPerfMs >= this.syncIntervalMs;
  }

  beginSync(nowPerfMs: number): { sessionId: number; requestPerfMs: number } {
    this.syncInFlight = true;
    this.lastRequestPerfMs = nowPerfMs;
    return { sessionId: this.activeSessionId, requestPerfMs: nowPerfMs };
  }

  completeSync(
    sessionId: number,
    requestPerfMs: number,
    responsePerfMs: number,
    hardwareTimestampMs: number,
    isRunning = true
  ): boolean {
    if (sessionId !== this.activeSessionId) return false;
    this.syncInFlight = false;
    if (!Number.isFinite(hardwareTimestampMs) || hardwareTimestampMs < 0) return false;
    if (!isRunning || this.paused) return false;

    // Project hardware snapshot to the midpoint of the IPC round-trip.
    const midpointPerfMs = (requestPerfMs + responsePerfMs) / 2;
    this.anchorHardwareMs = hardwareTimestampMs;
    this.anchorPerfMs = midpointPerfMs;
    return true;
  }

  failSync(sessionId: number): void {
    if (sessionId !== this.activeSessionId) return;
    this.syncInFlight = false;
  }

  readElapsedMs(nowPerfMs: number): number {
    if (this.paused) {
      return this.lastOutputMs;
    }
    const deltaPerfMs = Math.max(0, nowPerfMs - this.anchorPerfMs);
    const boundedDeltaMs = Math.min(this.maxExtrapolationMs, deltaPerfMs);
    const estimatedMs = this.anchorHardwareMs + boundedDeltaMs;
    // Keep cursor monotonic between IPC re-anchors to avoid micro-jitter backwards.
    if (estimatedMs >= this.lastOutputMs) {
      this.lastOutputMs = estimatedMs;
    }
    return this.lastOutputMs;
  }

  getSyncIntervalMs(): number {
    return this.syncIntervalMs;
  }

  getMaxExtrapolationMs(): number {
    return this.maxExtrapolationMs;
  }

  isSyncInFlight(): boolean {
    return this.syncInFlight;
  }

  getAnchorHardwareMs(): number {
    return this.anchorHardwareMs;
  }
}

/**
 * Tauri v2 Native DSP engine bridge (Rust cpal/midir/rustfft backend).
 * Matches IPC contract commands defined in `src-tauri/IPC_CONTRACT.md`.
 */
export class TauriAudioEngine implements IAudioEngine {
  readonly backend: EngineBackend = 'tauri-native-dsp';

  private inputSource: InputSource = 'keyboard';
  private twoHandMode = false;
  private keyboardRhythmEnabled = true;
  private melodicPitchEnabled = false;
  private echoGateMs = DEFAULT_ECHO_GATE_MS;

  private calibrationOffsetMs = loadStoredLatencyOffset();
  private calibrationDeviceType: CalibrationDeviceType = loadStoredDeviceType();
  private lastCalibrationResult: CalibrationResultV2 | null = loadStoredCalibrationResult();
  private teacherLocked = loadStoredTeacherLock();
  private micCalibration: MicCalibration = loadStoredMicCalibration();

  private isPlaying = false;
  private waitModePaused = false;
  private waitModeAnchorScoreMs = 0;
  private speedFactor = 1.0;
  private loopEnabled = false;
  private loopStartScoreMs = 0;
  private loopEndScoreMs = 0;
  private loopSpanRealMs = 0;
  private sessionStartPerfMs = 0;
  private countInDurationRealMs = 0;
  private countInBeatsTotal = 0;
  private calibratingLatency = false;
  private readonly clockSync = new TauriClockSynchronizer();

  private unlistenInput: UnlistenFn | null = null;
  private calibrationRawErrorsMs: number[] = [];
  private inputListeners = new Set<(event: UserInputEvent) => void>();
  private beatListeners = new Set<(beat: BeatNotification) => void>();
  private micLevelListeners = new Set<(sample: MicLevelSample) => void>();
  private latencyBeatListeners = new Set<(beatIndex: number) => void>();
  private pitchListeners = new Set<(sample: DetectedPitchSample) => void>();
  private referenceEndedListeners = new Set<() => void>();
  private analysisWindowListeners = new Set<(payload: AnalysisWindowPayload) => void>();
  private studioWebEngine: WebAudioEngine | null = null;
  private studioAnalysisActive = false;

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
        voice?: string | null;
        pitch_hz?: number | null;
        pitch_cents_off?: number | null;
        source: InputSource;
      }>('rhythm://input-event', (payload) => {
        const raw = payload.payload;
        if (!this.isPlaying) return;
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
          voice: raw.voice ?? undefined,
          pitch_hz: raw.pitch_hz ?? undefined,
          pitch_cents_off: raw.pitch_cents_off ?? undefined,
        };
        this.inputListeners.forEach((cb) => cb(event));

        if (
          typeof raw.pitch_hz === 'number' &&
          typeof raw.midi_note === 'number' &&
          raw.source === 'microphone'
        ) {
          this.pitchListeners.forEach((cb) =>
            cb({
              frequencyHz: raw.pitch_hz!,
              midiNote: raw.midi_note!,
              centsOff: raw.pitch_cents_off ?? 0,
              clarity: 0.9,
              audioTimeSec: raw.timestamp_ms / 1000,
            })
          );
        }
      });
    }

    try {
      const stored = await invoke<{
        latency_offset_ms: number;
        mic_pp_rms: number;
        mic_ff_rms: number;
        locked_by_teacher?: boolean;
        device_type?: CalibrationDeviceType;
      }>('audio_get_calibration');
      if (stored && typeof stored.latency_offset_ms === 'number') {
        this.calibrationOffsetMs = stored.latency_offset_ms;
      }
      if (typeof stored?.locked_by_teacher === 'boolean') {
        this.teacherLocked = stored.locked_by_teacher;
      }
      if (stored?.device_type) {
        this.calibrationDeviceType = stored.device_type;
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
    if (!this.keyboardRhythmEnabled) {
      if (e.code === 'Space' && this.isPlaying) e.preventDefault();
      return;
    }
    if (e.code === 'Space') e.preventDefault();
    if (this.calibratingLatency || !this.isPlaying || this.inputSource !== 'keyboard') return;

    void invoke('audio_record_key_event', {
      eventType: type,
      keyCode: e.code,
    });
  }

  private syncClockSnapshotAsync(nowPerfMs = performance.now()): void {
    if (!this.clockSync.shouldSync(nowPerfMs)) return;
    const { sessionId, requestPerfMs } = this.clockSync.beginSync(nowPerfMs);
    void invoke<{
      timestamp_ms: number;
      is_running: boolean;
    }>('audio_get_clock_snapshot')
      .then((snap) => {
        const respPerfMs = performance.now();
        if (typeof snap.timestamp_ms === 'number') {
          this.clockSync.completeSync(
            sessionId,
            requestPerfMs,
            respPerfMs,
            snap.timestamp_ms,
            snap.is_running !== false
          );
        } else {
          this.clockSync.failSync(sessionId);
        }
      })
      .catch(() => {
        this.clockSync.failSync(sessionId);
      });
  }

  async startSession(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    this.speedFactor = Math.max(0.4, Math.min(1.25, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;
    if (typeof schedule.twoHandMode === 'boolean') {
      this.setTwoHandMode(schedule.twoHandMode);
    }
    if (typeof schedule.melodicPitchEnabled === 'boolean') {
      this.setMelodicPitchEnabled(schedule.melodicPitchEnabled);
    }
    if (typeof schedule.echoGateMs === 'number') {
      this.setEchoGateMs(schedule.echoGateMs);
    }

    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop,
      {
        subdivisionMode: schedule.subdivisionMode ?? schedule.subdivision,
        muteBars: schedule.muteBars,
      }
    );

    this.countInDurationRealMs = built.countInDurationSec * 1000;
    this.countInBeatsTotal = built.countInEvents.length;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    const startPerf = performance.now();
    this.sessionStartPerfMs = startPerf;
    this.clockSync.reset(startPerf, 0);
    this.waitModePaused = false;
    this.waitModeAnchorScoreMs = built.loopStartScoreMs;
    this.isPlaying = true;

    const beatSchedule = [
      ...built.countInEvents.map((ev) => ({
        time_ms: ev.timeSec * 1000,
        accent: ev.accent,
        muted: false,
        measure_index: 0,
      })),
      ...(schedule.metronomeMuted
        ? []
        : built.scoreEvents.map((ev) => ({
            time_ms: (ev.timeSec + built.countInDurationSec) * 1000,
            accent: ev.accent,
            muted: Boolean(ev.muted),
            measure_index: ev.measureNumber ?? 1,
          }))),
    ];

    const subMode = schedule.subdivisionMode ?? schedule.subdivision ?? 'off';
    await invoke('audio_start_session', {
      payload: {
        bpm: schedule.score.metadata.initial_bpm,
        speed_factor: this.speedFactor,
        count_in_beats: schedule.countInBeats,
        count_in_duration_ms: this.countInDurationRealMs,
        metronome_enabled: !schedule.metronomeMuted || schedule.countInBeats > 0,
        subdivision_mode: subMode,
        mute_bars: schedule.muteBars,
        accent_pattern: schedule.score.meter_map[0]?.accent_pattern,
        beat_schedule: beatSchedule,
        beat_schedule_is_absolute_ms: true,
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
    this.waitModePaused = false;
    await invoke('audio_stop_session').catch(() => undefined);
  }

  async startReferencePlayback(schedule: SessionSchedule): Promise<SessionTimingBounds> {
    await this.init();
    this.speedFactor = Math.max(0.4, Math.min(1.25, schedule.speedFactor));
    this.loopEnabled = schedule.loop.enabled;
    const built = buildMetronomeSchedule(
      schedule.score,
      schedule.countInBeats,
      this.speedFactor,
      schedule.loop,
      {
        subdivisionMode: schedule.subdivisionMode ?? schedule.subdivision,
        muteBars: undefined,
      }
    );
    const refEvents = buildReferenceSchedule(
      schedule.score,
      this.speedFactor,
      schedule.loop,
      schedule.activeVoices
    );

    this.countInDurationRealMs = built.countInDurationSec * 1000;
    this.countInBeatsTotal = built.countInEvents.length;
    this.loopStartScoreMs = built.loopStartScoreMs;
    this.loopEndScoreMs = built.loopEndScoreMs;
    this.loopSpanRealMs = built.loopSpanRealMs;
    const startPerf = performance.now();
    this.sessionStartPerfMs = startPerf;
    this.clockSync.reset(startPerf, 0);
    this.isPlaying = true;

    const beatSchedule = [
      ...built.countInEvents.map((ev) => ({
        time_ms: ev.timeSec * 1000,
        accent: ev.accent,
        muted: false,
        measure_index: ev.measureNumber ?? 0,
      })),
      ...(schedule.metronomeMuted
        ? []
        : built.scoreEvents.map((ev) => ({
            time_ms: (ev.timeSec + built.countInDurationSec) * 1000,
            accent: ev.accent,
            muted: false,
            measure_index: ev.measureNumber ?? 1,
          }))),
    ];

    await invoke('audio_start_reference_playback', {
      payload: {
        bpm: schedule.score.metadata.initial_bpm,
        speed_factor: this.speedFactor,
        count_in_beats: schedule.countInBeats,
        count_in_duration_ms: this.countInDurationRealMs,
        metronome_enabled: !schedule.metronomeMuted || schedule.countInBeats > 0,
        accent_pattern: schedule.score.meter_map[0]?.accent_pattern,
        beat_schedule: beatSchedule,
        beat_schedule_is_absolute_ms: true,
        events: refEvents.map((ev) => ({
          time_ms: ev.timeSec * 1000,
          duration_ms: ev.durationSec * 1000,
          voice: ev.voice,
          midi: ev.midi,
          velocity_norm: ev.velocityNorm,
          is_melodic: ev.isMelodic,
          accent: ev.accent,
        })),
      },
    }).catch(() => undefined);

    return {
      countInDurationRealMs: this.countInDurationRealMs,
      loopStartScoreMs: built.loopStartScoreMs,
      loopEndScoreMs: built.loopEndScoreMs,
      loopSpanScoreMs: built.loopEndScoreMs - built.loopStartScoreMs,
      loopSpanRealMs: built.loopSpanRealMs,
      scoreEndMs: schedule.score.total_duration_ms,
    };
  }

  async stopReferencePlayback(): Promise<void> {
    this.isPlaying = false;
    await invoke('audio_stop_reference_playback').catch(() => undefined);
    this.referenceEndedListeners.forEach((cb) => cb());
  }

  setWaitModePaused(paused: boolean, anchorScoreMs?: number): void {
    this.waitModePaused = paused;
    this.clockSync.setPaused(paused, performance.now());
    if (typeof anchorScoreMs === 'number' && Number.isFinite(anchorScoreMs)) {
      this.waitModeAnchorScoreMs = anchorScoreMs;
    }
    void invoke('audio_set_wait_paused', {
      paused,
      anchorScoreMs: anchorScoreMs ?? null,
    }).catch(() => undefined);
  }

  private ensureStudioWebEngine(): WebAudioEngine {
    if (!this.studioWebEngine) {
      const we = new WebAudioEngine();
      we.onPitchSample((sample) => {
        if (!this.isPlaying) {
          this.pitchListeners.forEach((cb) => cb(sample));
        }
      });
      we.onMicLevel((sample) => {
        if (!this.isPlaying) {
          this.micLevelListeners.forEach((cb) => cb(sample));
        }
      });
      we.onAnalysisWindow((payload) => {
        if (!this.isPlaying) {
          this.analysisWindowListeners.forEach((cb) => cb(payload));
        }
      });
      this.studioWebEngine = we;
    }
    return this.studioWebEngine;
  }

  getClockSnapshot(): ClockSnapshot {
    if (!this.isPlaying) {
      return {
        isPlaying: false,
        audioTimeMs: this.studioWebEngine
          ? this.studioWebEngine.getClockSnapshot().audioTimeMs
          : performance.now(),
        sessionRealTimeMs: 0,
        scoreTimeMs: this.loopEnabled ? this.loopStartScoreMs : 0,
        countInRemainingBeats: 0,
        inCountIn: false,
        loopIteration: 0,
        loopStartScoreMs: this.loopStartScoreMs,
        loopEndScoreMs: this.loopEndScoreMs,
        loopSpanRealMs: this.loopSpanRealMs,
        isWaitPaused: false,
      };
    }

    if (this.waitModePaused) {
      return {
        isPlaying: true,
        audioTimeMs: this.clockSync.getAnchorHardwareMs(),
        sessionRealTimeMs: (this.waitModeAnchorScoreMs - this.loopStartScoreMs) / this.speedFactor,
        scoreTimeMs: this.waitModeAnchorScoreMs,
        countInRemainingBeats: 0,
        inCountIn: false,
        loopIteration: 0,
        loopStartScoreMs: this.loopStartScoreMs,
        loopEndScoreMs: this.loopEndScoreMs,
        loopSpanRealMs: this.loopSpanRealMs,
        isWaitPaused: true,
      };
    }

    const nowPerfMs = performance.now();
    if (this.clockSync.shouldSync(nowPerfMs)) {
      this.syncClockSnapshotAsync(nowPerfMs);
    }

    const totalElapsedMs = this.clockSync.readElapsedMs(nowPerfMs);
    const rawElapsedRealMs = totalElapsedMs - this.countInDurationRealMs;
    const hasCountIn = this.countInBeatsTotal > 0 && this.countInDurationRealMs > 0;
    const inCountIn = hasCountIn && rawElapsedRealMs < 0;

    let sessionRealTimeMs = rawElapsedRealMs;
    let scoreTimeMs = this.loopStartScoreMs + rawElapsedRealMs * this.speedFactor;
    let loopIteration = 0;

    if (!inCountIn && this.loopEnabled && this.loopSpanRealMs > 0 && rawElapsedRealMs >= 0) {
      loopIteration = Math.floor(rawElapsedRealMs / this.loopSpanRealMs);
      sessionRealTimeMs = rawElapsedRealMs % this.loopSpanRealMs;
      scoreTimeMs = this.loopStartScoreMs + sessionRealTimeMs * this.speedFactor;
    }

    const countInRemainingBeats = inCountIn
      ? Math.max(
          1,
          Math.min(
            this.countInBeatsTotal,
            Math.ceil(
              ((-rawElapsedRealMs) / this.countInDurationRealMs) * this.countInBeatsTotal
            )
          )
        )
      : 0;

    return {
      isPlaying: true,
      audioTimeMs: totalElapsedMs,
      sessionRealTimeMs,
      scoreTimeMs,
      countInRemainingBeats,
      inCountIn,
      loopIteration,
      loopStartScoreMs: this.loopStartScoreMs,
      loopEndScoreMs: this.loopEndScoreMs,
      loopSpanRealMs: this.loopSpanRealMs,
      isWaitPaused: false,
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

  setTwoHandMode(enabled: boolean): void {
    this.twoHandMode = Boolean(enabled);
    void invoke('audio_set_two_hand_mode', { enabled: this.twoHandMode }).catch(() => undefined);
  }

  isTwoHandMode(): boolean {
    return this.twoHandMode;
  }

  setKeyboardRhythmEnabled(enabled: boolean): void {
    this.keyboardRhythmEnabled = Boolean(enabled);
  }

  setMelodicPitchEnabled(enabled: boolean): void {
    this.melodicPitchEnabled = Boolean(enabled);
    void invoke('audio_set_melodic_pitch', { enabled: this.melodicPitchEnabled }).catch(
      () => undefined
    );
    if (this.studioWebEngine || (!this.isPlaying && this.studioAnalysisActive)) {
      this.ensureStudioWebEngine().setMelodicPitchEnabled(this.melodicPitchEnabled);
    }
  }

  setEchoGateMs(ms: number): void {
    this.echoGateMs = Math.max(0, Math.min(120, Number.isFinite(ms) ? ms : DEFAULT_ECHO_GATE_MS));
    void invoke('audio_set_echo_gate_ms', { ms: this.echoGateMs }).catch(() => undefined);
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
    if (!this.isPlaying) {
      try {
        const we = this.ensureStudioWebEngine();
        const ok = await we.startMic();
        if (ok) {
          we.setMelodicPitchEnabled(this.melodicPitchEnabled);
          we.setAnalysisStreamEnabled(this.studioAnalysisActive);
          return true;
        }
      } catch {
        // Fallback to native cpal mic stream below
      }
    }
    try {
      await invoke('audio_start_mic');
      return true;
    } catch {
      return false;
    }
  }

  async stopMic(): Promise<void> {
    if (this.studioWebEngine) {
      await this.studioWebEngine.stopMic().catch(() => undefined);
    }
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
    if (this.teacherLocked) return;
    this.calibrationOffsetMs = Math.round(offsetMs * 10) / 10;
    saveStoredLatencyOffset(this.calibrationOffsetMs);
    await invoke('audio_set_calibration', {
      payload: {
        latency_offset_ms: this.calibrationOffsetMs,
        mic_pp_rms: this.micCalibration.ppRms,
        mic_ff_rms: this.micCalibration.ffRms,
        device_type: this.calibrationDeviceType,
      },
    }).catch(() => undefined);
  }

  setCalibrationDeviceType(deviceType: CalibrationDeviceType): void {
    this.calibrationDeviceType = deviceType;
    saveStoredDeviceType(deviceType);
    void invoke('audio_set_calibration_device_type', { deviceType }).catch(() => undefined);
  }

  getCalibrationDeviceType(): CalibrationDeviceType {
    return this.calibrationDeviceType;
  }

  getLastCalibrationResult(): CalibrationResultV2 | null {
    return this.lastCalibrationResult ? { ...this.lastCalibrationResult } : null;
  }

  isTeacherLocked(): boolean {
    return this.teacherLocked;
  }

  verifyTeacherPin(pin: string): boolean {
    return hashPin(pin.trim()) === getStoredTeacherPinHash();
  }

  setTeacherLock(locked: boolean, pin?: string): boolean {
    if (locked) {
      if (typeof pin === 'string' && pin.trim().length > 0) {
        safeLocalStorageSet(STORAGE_TEACHER_PIN_HASH_KEY, hashPin(pin.trim()));
      }
      this.teacherLocked = true;
      saveStoredTeacherLock(true);
      void invoke('audio_set_teacher_lock', { locked: true, pin: pin ?? null }).catch(
        () => undefined
      );
      return true;
    }
    if (typeof pin === 'string' && pin.length > 0 && !this.verifyTeacherPin(pin)) {
      return false;
    }
    this.teacherLocked = false;
    saveStoredTeacherLock(false);
    void invoke('audio_set_teacher_lock', { locked: false, pin: pin ?? null }).catch(
      () => undefined
    );
    return true;
  }

  async runLoopbackCalibration(): Promise<CalibrationResultV2> {
    if (this.calibratingLatency) {
      await this.stopLatencyCalibration();
    }
    try {
      const result = await invoke<CalibrationResultV2>('audio_run_loopback_calibration');
      this.lastCalibrationResult = result;
      saveStoredCalibrationResult(result);
      if (result.quality === 'valid' && !this.teacherLocked) {
        this.calibrationOffsetMs = Math.round(result.offset_ms * 10) / 10;
        saveStoredLatencyOffset(this.calibrationOffsetMs);
      }
      return result;
    } catch {
      const fallback: CalibrationResultV2 = {
        mode: 'loopback',
        offset_ms: this.calibrationOffsetMs,
        mad_ms: 0,
        iqr_ms: 0,
        std_dev_ms: 0,
        sample_count: 0,
        device_type: 'mic',
        quality: 'unstable',
        warning: 'Calibración loopback nativa no disponible en este dispositivo.',
        locked_by_teacher: this.teacherLocked,
        snr_db: 0,
        confidence: 0,
      };
      this.lastCalibrationResult = fallback;
      return fallback;
    }
  }

  async startLatencyCalibration(bpm = 100): Promise<void> {
    await this.stopLatencyCalibration();
    this.calibratingLatency = true;
    this.calibrationRawErrorsMs = [];
    try {
      await invoke('audio_start_latency_calibration', { payload: { bpm } });
    } catch (err) {
      this.calibratingLatency = false;
      throw err;
    }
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
      result_v2?: CalibrationResultV2 | null;
    }>('audio_tap_calibration');

    this.calibrationRawErrorsMs.push(res.delta_ms);
    let result: CalibrationResultV2 | null = null;
    if (res.completed) {
      this.calibratingLatency = false;
      result =
        res.result_v2 ??
        evaluateHumanCalibration(this.calibrationRawErrorsMs, this.calibrationDeviceType, {
          discardCount: CALIBRATION_DISCARD_TAPS,
          lockedByTeacher: this.teacherLocked,
        });
      this.lastCalibrationResult = result;
      saveStoredCalibrationResult(result);
      if (result.quality !== 'unstable' && !this.teacherLocked) {
        this.calibrationOffsetMs = result.offset_ms;
        saveStoredLatencyOffset(this.calibrationOffsetMs);
      }
      // Defense-in-depth: guarantee native metronome stops on BOTH accepted and rejected completions.
      await this.stopLatencyCalibration();
    }

    const totalTaps = Math.max(this.calibrationRawErrorsMs.length, res.tap_index);
    return {
      totalTaps,
      discardedTaps: Math.min(totalTaps, CALIBRATION_DISCARD_TAPS),
      targetTaps: res.total_beats || CALIBRATION_TARGET_TAPS,
      lastErrorMs: res.delta_ms,
      medianOffsetMs: res.current_median_ms,
      rawErrorsMs: [...this.calibrationRawErrorsMs],
      complete: res.completed,
      result,
    };
  }

  async stopLatencyCalibration(): Promise<void> {
    this.calibratingLatency = false;
    if (this.studioWebEngine) {
      await this.studioWebEngine.stopLatencyCalibration().catch(() => undefined);
    }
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

  onPitchSample(cb: (sample: DetectedPitchSample) => void): () => void {
    this.pitchListeners.add(cb);
    return () => this.pitchListeners.delete(cb);
  }

  onReferenceEnded(cb: () => void): () => void {
    this.referenceEndedListeners.add(cb);
    return () => this.referenceEndedListeners.delete(cb);
  }

  setAnalysisStreamEnabled(enabled: boolean): void {
    this.studioAnalysisActive = Boolean(enabled);
    if (this.studioWebEngine || this.studioAnalysisActive) {
      this.ensureStudioWebEngine().setAnalysisStreamEnabled(this.studioAnalysisActive);
    }
  }

  onAnalysisWindow(cb: (payload: AnalysisWindowPayload) => void): () => void {
    this.analysisWindowListeners.add(cb);
    return () => this.analysisWindowListeners.delete(cb);
  }

  setDroneFrequencies(frequenciesHz: number[], gain = 0.14): void {
    if (frequenciesHz.length === 0 && !this.studioWebEngine) return;
    const we = this.ensureStudioWebEngine();
    void we
      .init()
      .then(() => we.setDroneFrequencies(frequenciesHz, gain))
      .catch(() => undefined);
  }

  setBluetoothKeepAlive(enabled: boolean): void {
    if (!enabled && !this.studioWebEngine) return;
    const we = this.ensureStudioWebEngine();
    void we
      .init()
      .then(() => we.setBluetoothKeepAlive(enabled))
      .catch(() => undefined);
  }

  emitVirtualInput(params: {
    type: 'onset' | 'release';
    midiNote?: number;
    voice?: string;
    velocityNorm?: number;
  }): void {
    if (!this.isPlaying) return;
    const snap = this.getClockSnapshot();
    const hasMidi = typeof params.midiNote === 'number' && Number.isFinite(params.midiNote);
    const vel =
      params.type === 'onset'
        ? Math.max(0.05, Math.min(1, params.velocityNorm ?? 0.78))
        : 0;
    const event: UserInputEvent = {
      timestamp_ms: snap.sessionRealTimeMs,
      type: params.type,
      velocity_norm: vel,
      source: hasMidi ? 'midi' : 'keyboard',
      ...(hasMidi ? { midi_note: Math.round(params.midiNote!) } : {}),
      ...(params.voice ? { voice: params.voice } : {}),
    };
    if (params.type === 'onset' && hasMidi) {
      event.pitch_hz = 440 * Math.pow(2, (Math.round(params.midiNote!) - 69) / 12);
      event.pitch_cents_off = 0;
    }
    this.inputListeners.forEach((cb) => cb(event));
  }

  playPreviewNote(midiNote: number, velocityNorm = 0.78): void {
    const we = this.ensureStudioWebEngine();
    we.playPreviewNote(midiNote, velocityNorm);
  }

  dispose(): void {
    const shouldStopNative = this.calibratingLatency || this.isPlaying;
    this.isPlaying = false;
    this.waitModePaused = false;
    this.calibratingLatency = false;
    this.studioWebEngine?.dispose();
    this.studioWebEngine = null;
    if (shouldStopNative) {
      void invoke('audio_stop_session').catch(() => undefined);
    }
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
