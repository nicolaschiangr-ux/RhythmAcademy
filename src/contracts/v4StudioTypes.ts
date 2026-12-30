/**
 * RhythmAcademy v4.0.0 — Contratos tipados del Núcleo TonalEnergy Studio
 * y la FSM Pedagógica Orchestrator Neon.
 *
 * Aditivo y retrocompatible con ScoreIR v1.1 y Classroom Cloud v3.
 */

export type InstrumentFamilyMode = 'Wind' | 'Strings' | 'Voice';

export type TunerToleranceRange = 'Wide' | 'Medium' | 'Fine' | 'Ultra-Fine';

export type TunerDampingMode = 'Slow' | 'Normal' | 'Fast';

export type TemperamentType = 'Equal' | 'Just' | 'OrchestralStrings' | 'Custom';

export type NotationSystem =
  | 'english'
  | 'fixed_solfege'
  | 'movable_solfege'
  | 'germanic';

export type TranspositionPreset = 'concert' | 'bb' | 'eb' | 'f' | 'metallophone_dua';

export interface TunerConfig {
  mode: InstrumentFamilyMode;
  range: TunerToleranceRange;
  damping: TunerDampingMode;
  temperament: TemperamentType;
  key_center_pc: number; // 0 = C .. 11 = B
  a4_hz: number;
  notation: NotationSystem;
  transposition: TranspositionPreset;
  custom_offsets_cents: number[]; // length 12, relative to key_center_pc
  auto_key_detect: boolean;
}

export const TOLERANCE_RANGE_CENTS: Record<TunerToleranceRange, number> = {
  Wide: 20,
  Medium: 10,
  Fine: 5,
  'Ultra-Fine': 2,
};

export const DAMPING_TAU_SEC: Record<TunerDampingMode, number> = {
  Slow: 0.45,
  Normal: 0.18,
  Fast: 0.06,
};

export const TRANSPOSITION_SEMITONES: Record<TranspositionPreset, number> = {
  concert: 0,
  bb: 2, // Trompeta / Clarinete / Saxo Tenor: escrito +2 st sobre concierto
  eb: 9, // Saxo Alto / Barítono: escrito +9 st (o -3 st) sobre concierto
  f: 7, // Corno Francés: escrito +7 st sobre concierto
  metallophone_dua: 0, // Metalófono cromático C4-C6 / altura real
};

export const TRANSPOSITION_LABELS: Record<TranspositionPreset, string> = {
  concert: 'Concierto (Do)',
  bb: 'Si♭ (Trompeta/Clarinete)',
  eb: 'Mi♭ (Saxo Alto)',
  f: 'Fa (Corno Francés)',
  metallophone_dua: 'Metalófono DUA (25 placas)',
};

export interface TriadDetectionResult {
  rootPitchClass: number;
  rootName: string;
  quality: 'major' | 'minor';
  inversion: 0 | 1 | 2;
}

export type PitchZone = 'in_tune' | 'flat_ok' | 'sharp_ok' | 'out_of_range' | 'silence';

/**
 * Payload compatible con el handle @current_pitch (Sección 8.2).
 */
export interface CurrentPitchPayload {
  note: string;
  display_note: string;
  octave: number;
  midi: number;
  written_note: string;
  written_octave: number;
  frequency_hz: number;
  target_hz: number;
  cents_deviation: number;
  is_in_tune: boolean;
  pitch_zone: PitchZone;
  temperament: TemperamentType;
  key_center: string;
  clarity: number;
  rms_amplitude: number;
  tone_brightness: number;
  tone_consistency: number;
  in_tune_sustain_sec: number;
  note_start_cents: number | null;
  last_interval_semitones: number | null;
  last_interval_cents: number | null;
  audio_time_sec: number;
}

export interface HarmonicPartialEntry {
  partial: number; // 1..8
  note: string;
  frequency_hz: number;
  amplitude_db: number; // relativo al parcial 1 = 0.0 dB cuando f0 > -90 dBFS
  cents_offset: number;
}

/**
 * Payload compatible con el handle @harmonic_partials (Sección 8.2).
 */
export interface HarmonicPartialsPayload {
  fundamental_hz: number;
  partials: HarmonicPartialEntry[];
  spectral_centroid_hz: number;
  fundamental_dominance_ok: boolean;
  tone_brightness: number;
  tone_consistency: number;
}

export interface SpectrumSnapshot {
  freqs_hz: number[];
  magnitudes_db: number[];
  fundamental_hz: number | null;
  captured_at_audio_sec: number;
}

export interface SpectralAnalysisResult {
  spectrum: SpectrumSnapshot;
  harmonics: HarmonicPartialsPayload;
}

export interface WaveformPoint {
  audio_time_sec: number;
  rms_amplitude: number;
  cents_deviation: number | null;
  pitch_zone: PitchZone;
  midi: number | null;
}

/**
 * Payload compatible con el handle @audio_buffer (Sección 8.2).
 */
export interface AudioBufferAnalysisPayload {
  timespan_ms: number;
  rms_amplitude: number;
  pitch_stability_score: number;
  legato_gaps_count: number;
  out_of_tune_events: number;
  dynamic_slope_linearity: number; // R² en [0, 1]
}

export type StreakPopupFrequency =
  | 'every_launch'
  | 'once_a_day'
  | 'once_a_week'
  | 'never';

export type SmileyMoodState = 'line_smile' | 'open_big_smile';

export interface DailyGoalsConfig {
  practice_time_minutes: number;
  metronome_minutes: number;
  recorder_takes: number;
  analysis_minutes: number;
  te_sounds_minutes: number;
  popup_frequency: StreakPopupFrequency;
}

export interface DailyActivityTotals {
  date_key: string; // YYYY-MM-DD local
  practice_time_sec: number;
  metronome_sec: number;
  recorder_takes: number;
  analysis_sec: number;
  te_sounds_sec: number;
}

export interface DailyRingsCompletion {
  practice_time: number; // 0..100+
  metronome: number;
  recorder: number;
  analysis: number;
  te_sounds: number;
}

/**
 * Payload compatible con el handle @practice_streak (Sección 8.2).
 */
export interface PracticeStreakPayload {
  current_streak_days: number;
  best_streak_days: number;
  daily_goal_minutes: number;
  today_minutes: number;
  yesterday_minutes: number;
  smiley_state: SmileyMoodState;
  rings_completion_percentage: DailyRingsCompletion;
  totals_today: DailyActivityTotals;
}

export interface PitchNoteActivityStat {
  midi: number;
  note_label: string;
  octave: number;
  total_samples: number;
  in_tune_samples: number;
  flat_samples: number;
  sharp_samples: number;
  in_tune_pct: number;
  flat_pct: number;
  sharp_pct: number;
  sustained_sec: number;
  badge: 'dot_green' | 'line_smile_green' | 'bold_smile_green' | 'needs_work';
}

export type PitchListSortMode =
  | 'note_asc'
  | 'note_desc'
  | 'octave_group'
  | 'tuning_desc'
  | 'time_desc'
  | 'time_asc';

export interface TimedPerformancePassage {
  passage_id: string;
  started_at_audio_sec: number;
  ended_at_audio_sec: number;
  duration_sec: number;
  sample_count: number;
  in_tune_pct: number;
  avg_abs_cents: number;
  note_stats: Record<number, PitchNoteActivityStat>;
}

/**
 * Payload compatible con el handle @metronome_preset (Sección 8.2).
 */
export interface MetronomePresetPayload {
  preset_name: string;
  bpm: number;
  meter: string;
  subdivision: string;
  polyrhythm_active: boolean;
  bar_silencing: {
    mode: 'Off' | 'Consistent' | 'Random';
    audible: number;
    silent: number;
  };
}

export type PedagogicalFsmState =
  | 'DIAGNOSTIC_STATE'
  | 'REMEDIATION_STATE'
  | 'EVALUATION_STATE'
  | 'LOGGING_STATE';

export interface FsmCommandLogEntry {
  command: string;
  reason: string;
  state: PedagogicalFsmState;
  audio_time_sec: number;
}

export interface PedagogicalFsmSnapshot {
  state: PedagogicalFsmState;
  previous_state: PedagogicalFsmState | null;
  out_of_tune_duration_sec: number;
  stable_duration_sec: number;
  evaluated_duration_sec: number;
  in_tune_pct_window: number;
  last_reason: string;
  emitted_commands: string[];
  command_log: FsmCommandLogEntry[];
}

export interface StudioMutableConfig {
  tuner: TunerConfig;
  metronome_bpm: number;
  metronome_meter: string;
  metronome_accent: boolean;
  bar_silencing: {
    mode: 'Off' | 'Consistent' | 'Random';
    audible: number;
    silent: number;
  };
  random_beat_silencing_pct: number;
  active_exercise: {
    type: 'Interval' | 'Scale' | 'Harmonic Series';
    direction: 'Up' | 'Down' | 'Up/Down' | 'Down/Up';
    rules: string[];
  } | null;
  spectral_freeze_requested: boolean;
  record_internal_action: 'idle' | 'start' | 'stop_and_save';
}

export type AgentCommandName =
  | '/set-temperament'
  | '/configure-tuner'
  | '/start-metronome'
  | '/run-assistant'
  | '/generate-exercise'
  | '/analyze-spectral'
  | '/record-internal';

export interface AgentCommandExecutionResult {
  ok: boolean;
  command: AgentCommandName | string;
  message: string;
  config: StudioMutableConfig;
}
