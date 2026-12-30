import type { StorageLike } from '../classroom/storage';
import type {
  CurrentPitchPayload,
  DailyActivityTotals,
  DailyGoalsConfig,
  PitchListSortMode,
  PitchNoteActivityStat,
  PracticeStreakPayload,
  SmileyMoodState,
  TimedPerformancePassage,
} from '../contracts/v4StudioTypes';
import { ENGLISH_NAMES, mod12 } from '../engine/dsp/temperament';

export const STREAKS_STORAGE_KEY = 'rhythm_academy_streaks_v4';
export const ACTIVITY_STORAGE_KEY = 'rhythm_academy_activity_v4';

export type ActivityMetricCategory =
  | 'practice_time'
  | 'metronome'
  | 'recorder'
  | 'analysis'
  | 'te_sounds';

export interface PersistedStreaksState {
  current_streak_days: number;
  best_streak_days: number;
  last_active_date: string | null;
  goals: DailyGoalsConfig;
  by_date: Record<string, DailyActivityTotals>;
}

export const DEFAULT_DAILY_GOALS: DailyGoalsConfig = {
  practice_time_minutes: 30,
  metronome_minutes: 10,
  recorder_takes: 3,
  analysis_minutes: 10,
  te_sounds_minutes: 5,
  popup_frequency: 'once_a_day',
};

const memoryFallback = new Map<string, string>();
const fallbackStore: StorageLike = {
  getItem: (k) => (memoryFallback.has(k) ? (memoryFallback.get(k) ?? null) : null),
  setItem: (k, v) => {
    memoryFallback.set(k, v);
  },
  removeItem: (k) => {
    memoryFallback.delete(k);
  },
};

function resolveStore(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // fallback
  }
  return fallbackStore;
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getYesterdayDateKey(date: Date = new Date()): string {
  const prev = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  return getLocalDateKey(prev);
}

function emptyTotals(dateKey: string): DailyActivityTotals {
  return {
    date_key: dateKey,
    practice_time_sec: 0,
    metronome_sec: 0,
    recorder_takes: 0,
    analysis_sec: 0,
    te_sounds_sec: 0,
  };
}

export function loadStreaksState(storage?: StorageLike): PersistedStreaksState {
  const store = resolveStore(storage);
  try {
    const raw = store.getItem(STREAKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStreaksState>;
      return {
        current_streak_days: Number(parsed.current_streak_days) || 0,
        best_streak_days: Number(parsed.best_streak_days) || 0,
        last_active_date:
          typeof parsed.last_active_date === 'string' ? parsed.last_active_date : null,
        goals: { ...DEFAULT_DAILY_GOALS, ...(parsed.goals ?? {}) },
        by_date: parsed.by_date && typeof parsed.by_date === 'object' ? parsed.by_date : {},
      };
    }
  } catch {
    // ignore corrupt JSON
  }

  return {
    current_streak_days: 0,
    best_streak_days: 0,
    last_active_date: null,
    goals: { ...DEFAULT_DAILY_GOALS },
    by_date: {},
  };
}

export function saveStreaksState(
  state: PersistedStreaksState,
  storage?: StorageLike
): void {
  const store = resolveStore(storage);
  try {
    store.setItem(STREAKS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function registerDailySessionActivity(
  state: PersistedStreaksState,
  category: ActivityMetricCategory,
  amount: number,
  now: Date = new Date()
): PersistedStreaksState {
  if (!Number.isFinite(amount) || amount <= 0) return state;

  const todayKey = getLocalDateKey(now);
  const yesterdayKey = getYesterdayDateKey(now);
  const next: PersistedStreaksState = {
    ...state,
    by_date: { ...state.by_date },
  };

  if (next.last_active_date !== todayKey) {
    if (next.last_active_date === yesterdayKey) {
      next.current_streak_days += 1;
    } else {
      next.current_streak_days = 1;
    }
    next.best_streak_days = Math.max(next.best_streak_days, next.current_streak_days);
    next.last_active_date = todayKey;
  }

  const currentTotals = next.by_date[todayKey]
    ? { ...next.by_date[todayKey] }
    : emptyTotals(todayKey);

  switch (category) {
    case 'practice_time':
      currentTotals.practice_time_sec += amount;
      break;
    case 'metronome':
      currentTotals.metronome_sec += amount;
      currentTotals.practice_time_sec += amount;
      break;
    case 'recorder':
      currentTotals.recorder_takes += Math.round(amount);
      break;
    case 'analysis':
      currentTotals.analysis_sec += amount;
      currentTotals.practice_time_sec += amount;
      break;
    case 'te_sounds':
      currentTotals.te_sounds_sec += amount;
      currentTotals.practice_time_sec += amount;
      break;
  }

  next.by_date[todayKey] = currentTotals;
  return next;
}

function pct(actual: number, goal: number): number {
  if (goal <= 0) return 100;
  return Math.round(Math.min(100, (actual / goal) * 100) * 10) / 10;
}

export function buildPracticeStreakPayload(
  state: PersistedStreaksState,
  now: Date = new Date()
): PracticeStreakPayload {
  const todayKey = getLocalDateKey(now);
  const yesterdayKey = getYesterdayDateKey(now);
  const totalsToday = state.by_date[todayKey] ?? emptyTotals(todayKey);
  const totalsYesterday = state.by_date[yesterdayKey] ?? emptyTotals(yesterdayKey);

  const practiceGoalSec = Math.max(60, state.goals.practice_time_minutes * 60);
  const metroGoalSec = Math.max(60, state.goals.metronome_minutes * 60);
  const recGoal = Math.max(1, state.goals.recorder_takes);
  const analysisGoalSec = Math.max(60, state.goals.analysis_minutes * 60);
  const teSoundsGoalSec = Math.max(60, state.goals.te_sounds_minutes * 60);

  const rings = {
    practice_time: pct(totalsToday.practice_time_sec, practiceGoalSec),
    metronome: pct(totalsToday.metronome_sec, metroGoalSec),
    recorder: pct(totalsToday.recorder_takes, recGoal),
    analysis: pct(totalsToday.analysis_sec, analysisGoalSec),
    te_sounds: pct(totalsToday.te_sounds_sec, teSoundsGoalSec),
  };

  const smileyState: SmileyMoodState =
    rings.practice_time >= 100 ? 'open_big_smile' : 'line_smile';

  return {
    current_streak_days: state.current_streak_days,
    best_streak_days: state.best_streak_days,
    daily_goal_minutes: state.goals.practice_time_minutes,
    today_minutes: Math.round((totalsToday.practice_time_sec / 60) * 10) / 10,
    yesterday_minutes: Math.round((totalsYesterday.practice_time_sec / 60) * 10) / 10,
    smiley_state: smileyState,
    rings_completion_percentage: rings,
    totals_today: totalsToday,
  };
}

function badgeForInTunePct(inTunePct: number): PitchNoteActivityStat['badge'] {
  if (inTunePct >= 80) return 'bold_smile_green';
  if (inTunePct >= 50) return 'line_smile_green';
  if (inTunePct >= 30) return 'dot_green';
  return 'needs_work';
}

export class ActivityPitchAggregator {
  private noteStats = new Map<number, PitchNoteActivityStat>();
  private passages: TimedPerformancePassage[] = [];
  private activePassageStartSec: number | null = null;
  private activePassageLastActiveSec: number | null = null;
  private activePassageStats = new Map<number, PitchNoteActivityStat>();
  private activePassageSamples = 0;
  private activePassageInTune = 0;
  private activePassageAbsCentsSum = 0;
  private passageCounter = 0;

  recordSample(sample: CurrentPitchPayload, dtSec: number): void {
    const safeDt = Math.max(0, Math.min(0.5, dtSec));
    const midi = sample.midi;

    this.accumulateIntoMap(this.noteStats, midi, sample, safeDt);

    if (this.activePassageStartSec === null) {
      this.activePassageStartSec = sample.audio_time_sec;
    }
    this.activePassageLastActiveSec = sample.audio_time_sec;
    this.activePassageSamples += 1;
    if (sample.is_in_tune) this.activePassageInTune += 1;
    this.activePassageAbsCentsSum += Math.abs(sample.cents_deviation);
    this.accumulateIntoMap(this.activePassageStats, midi, sample, safeDt);
  }

  /**
   * Segmenta automáticamente un pasaje Timed Event cuando el silencio supera 1.5 s.
   */
  splitTimedPassageIfSilent(currentAudioSec: number, silenceThresholdSec = 1.5): TimedPerformancePassage | null {
    if (
      this.activePassageStartSec === null ||
      this.activePassageLastActiveSec === null ||
      this.activePassageSamples === 0
    ) {
      return null;
    }
    if (currentAudioSec - this.activePassageLastActiveSec <= silenceThresholdSec) {
      return null;
    }
    return this.finalizeActivePassage();
  }

  finalizeActivePassage(): TimedPerformancePassage | null {
    if (
      this.activePassageStartSec === null ||
      this.activePassageLastActiveSec === null ||
      this.activePassageSamples === 0
    ) {
      return null;
    }
    this.passageCounter += 1;
    const statsObj: Record<number, PitchNoteActivityStat> = {};
    this.activePassageStats.forEach((v, k) => {
      statsObj[k] = { ...v };
    });
    const passage: TimedPerformancePassage = {
      passage_id: `passage_${this.passageCounter}`,
      started_at_audio_sec: Math.round(this.activePassageStartSec * 100) / 100,
      ended_at_audio_sec: Math.round(this.activePassageLastActiveSec * 100) / 100,
      duration_sec:
        Math.round(
          Math.max(0.05, this.activePassageLastActiveSec - this.activePassageStartSec) * 100
        ) / 100,
      sample_count: this.activePassageSamples,
      in_tune_pct:
        Math.round((this.activePassageInTune / this.activePassageSamples) * 1000) / 10,
      avg_abs_cents:
        Math.round((this.activePassageAbsCentsSum / this.activePassageSamples) * 10) / 10,
      note_stats: statsObj,
    };
    this.passages.unshift(passage);
    if (this.passages.length > 40) this.passages.pop();

    this.activePassageStartSec = null;
    this.activePassageLastActiveSec = null;
    this.activePassageStats.clear();
    this.activePassageSamples = 0;
    this.activePassageInTune = 0;
    this.activePassageAbsCentsSum = 0;

    return passage;
  }

  getAllStats(): PitchNoteActivityStat[] {
    return Array.from(this.noteStats.values()).map((s) => ({ ...s }));
  }

  getTimedPassages(): TimedPerformancePassage[] {
    return this.passages.map((p) => ({ ...p }));
  }

  reset(): void {
    this.noteStats.clear();
    this.passages = [];
    this.activePassageStartSec = null;
    this.activePassageLastActiveSec = null;
    this.activePassageStats.clear();
    this.activePassageSamples = 0;
    this.activePassageInTune = 0;
    this.activePassageAbsCentsSum = 0;
  }

  private accumulateIntoMap(
    map: Map<number, PitchNoteActivityStat>,
    midi: number,
    sample: CurrentPitchPayload,
    dtSec: number
  ): void {
    const existing = map.get(midi);
    const stat: PitchNoteActivityStat = existing
      ? { ...existing }
      : {
          midi,
          note_label: `${ENGLISH_NAMES[mod12(midi)]}${Math.floor(midi / 12) - 1}`,
          octave: Math.floor(midi / 12) - 1,
          total_samples: 0,
          in_tune_samples: 0,
          flat_samples: 0,
          sharp_samples: 0,
          in_tune_pct: 0,
          flat_pct: 0,
          sharp_pct: 0,
          sustained_sec: 0,
          badge: 'needs_work',
        };

    stat.total_samples += 1;
    stat.sustained_sec = Math.round((stat.sustained_sec + dtSec) * 1000) / 1000;
    if (sample.is_in_tune) {
      stat.in_tune_samples += 1;
    } else if (sample.cents_deviation < 0) {
      stat.flat_samples += 1;
    } else {
      stat.sharp_samples += 1;
    }

    stat.in_tune_pct = Math.round((stat.in_tune_samples / stat.total_samples) * 1000) / 10;
    stat.flat_pct = Math.round((stat.flat_samples / stat.total_samples) * 1000) / 10;
    stat.sharp_pct = Math.round((stat.sharp_samples / stat.total_samples) * 1000) / 10;
    stat.badge = badgeForInTunePct(stat.in_tune_pct);
    map.set(midi, stat);
  }
}

export function sortPitchActivityList(
  stats: readonly PitchNoteActivityStat[],
  mode: PitchListSortMode,
  hideVeryShortNotes = false
): PitchNoteActivityStat[] {
  const filtered = hideVeryShortNotes
    ? stats.filter((s) => s.sustained_sec >= 0.25)
    : [...stats];

  switch (mode) {
    case 'note_asc':
      return filtered.sort((a, b) => a.midi - b.midi);
    case 'note_desc':
      return filtered.sort((a, b) => b.midi - a.midi);
    case 'octave_group':
      return filtered.sort((a, b) =>
        a.octave !== b.octave ? a.octave - b.octave : a.midi - b.midi
      );
    case 'tuning_desc':
      return filtered.sort((a, b) => b.in_tune_pct - a.in_tune_pct);
    case 'time_desc':
      return filtered.sort((a, b) => b.sustained_sec - a.sustained_sec);
    case 'time_asc':
      return filtered.sort((a, b) => a.sustained_sec - b.sustained_sec);
    default:
      return filtered;
  }
}

/**
 * Cronómetro regresivo de práctica gobernado exclusivamente por `audioTimeSec`
 * (cero setInterval / setTimeout).
 */
export class PracticeCountdownTimer {
  private running = false;
  private startAudioSec = 0;
  private targetDurationSec = 0;
  private remainingSec = 0;
  private expiredEmitted = false;

  start(durationSec: number, currentAudioSec: number): void {
    this.targetDurationSec = Math.max(1, durationSec);
    this.startAudioSec = currentAudioSec;
    this.remainingSec = this.targetDurationSec;
    this.running = true;
    this.expiredEmitted = false;
  }

  stop(): void {
    this.running = false;
  }

  /**
   * Actualiza el tiempo restante a partir del reloj de hardware de audio.
   * Devuelve `{ remainingSec, justExpired }`.
   */
  tick(currentAudioSec: number): { remainingSec: number; justExpired: boolean; running: boolean } {
    if (!this.running) {
      return { remainingSec: this.remainingSec, justExpired: false, running: false };
    }
    const elapsed = Math.max(0, currentAudioSec - this.startAudioSec);
    this.remainingSec = Math.max(0, this.targetDurationSec - elapsed);
    if (this.remainingSec <= 0 && !this.expiredEmitted) {
      this.expiredEmitted = true;
      this.running = false;
      return { remainingSec: 0, justExpired: true, running: false };
    }
    return { remainingSec: this.remainingSec, justExpired: false, running: this.running };
  }

  getRemainingSec(): number {
    return this.remainingSec;
  }

  isRunning(): boolean {
    return this.running;
  }
}
