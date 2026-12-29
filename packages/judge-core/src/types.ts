import type {
  ArticulationType,
  DynamicLevel,
  DynamicRamp,
} from '@rhythm-academy/score-compiler';

export type DifficultyProfile = 'Estudiante' | 'Académico' | 'Conservatorio';

export type FermataMode = 'strict' | 'expressive';

export type TimingRating = 'perfect' | 'good' | 'acceptable' | 'miss';

export type VisualFeedbackStatus = 'green' | 'yellow' | 'red';

export type ErrorCategory =
  | 'timing'
  | 'articulation_duration'
  | 'dynamics'
  | 'ghost_note'
  | 'pitch';

export interface TimingWindow {
  perfect_ms: number;
  good_ms: number;
  acceptable_ms: number;
}

export interface UserInputEvent {
  timestamp_ms: number;
  type: 'onset' | 'release';
  velocity_norm: number;
  midi_note?: number;
  source?: 'keyboard' | 'midi' | 'microphone';
  voice?: string;
  pitch_hz?: number;
  pitch_cents_off?: number;
}

export interface JudgeConfig {
  profile: DifficultyProfile;
  evaluateDynamics: boolean;
  fermataMode?: FermataMode;
  fermataMultiplier?: number;
  loopStartMeasure?: number;
  loopEndMeasure?: number;
  twoHandMode?: boolean;
  evaluatePitch?: boolean;
  octaveAgnostic?: boolean;
  pitchPerfectCents?: number;
  pitchAcceptableCents?: number;
}

export interface EventJudgment {
  event_id: string;
  xml_id: string;
  tied_xml_ids: string[];
  measure: number;
  unrolled_measure: number;
  expected_onset_ms: number;
  expected_release_ms: number;
  expected_duration_ms: number;
  actual_onset_ms: number | null;
  actual_release_ms: number | null;
  actual_duration_ms: number | null;
  timing_offset_ms: number | null;
  timing_rating: TimingRating;
  gate_ratio: number | null;
  expected_gate_range: [number, number] | null;
  articulations: ArticulationType[];
  articulation_passed: boolean;
  expected_dynamic_level: DynamicLevel;
  expected_dynamic_norm: number;
  expected_ramp: DynamicRamp;
  actual_velocity_norm: number | null;
  dynamics_passed: boolean;
  visual_status: VisualFeedbackStatus;
  errors: ErrorCategory[];
  note?: string;
  voice?: string;
  centered_offset_ms?: number | null;
  pitch_passed?: boolean;
  expected_midi?: number | null;
  actual_midi?: number | null;
  pitch_offset_cents?: number | null;
}

export interface GhostNoteEvent {
  timestamp_ms: number;
  measure: number;
  velocity_norm: number;
  nearest_event_id: string | null;
  reason: 'during_rest' | 'extra_attack';
}

export interface MeasureAccuracy {
  measure: number;
  unrolled_measure: number;
  total_events: number;
  hit_events: number;
  perfect_events: number;
  accuracy_pct: number;
  mean_offset_ms: number;
  ghost_notes: number;
}

export type StructuralErrorType =
  | 'subdivision_stretched'
  | 'subdivision_compressed'
  | 'rushed_rest'
  | 'omitted_figure';

export interface StructuralError {
  type: StructuralErrorType;
  measure: number;
  unrolled_measure: number;
  event_id: string;
  expected_ioi_ms: number;
  actual_ioi_ms: number;
  ratio: number;
  description: string;
}

export interface VoiceBreakdown {
  voice: string;
  label: string;
  total_events: number;
  hit_events: number;
  perfect_events: number;
  accuracy_pct: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  score: number;
}

export interface PitchSummary {
  evaluated_events: number;
  pitch_hit_events: number;
  pitch_accuracy_pct: number;
  mean_cents_error: number;
  abs_cents_error: number;
}

export interface WaitStepOptions {
  twoHandMode?: boolean;
  evaluatePitch?: boolean;
  octaveAgnostic?: boolean;
  pitchAcceptableCents?: number;
}

export interface WaitStepResult {
  passed: boolean;
  matched_event_id: string | null;
  reason: 'ok' | 'wrong_voice' | 'wrong_pitch' | 'not_onset' | 'no_expected_event';
  pitch_offset_cents: number | null;
}

export interface PedagogicalReport {
  profile: DifficultyProfile;
  evaluate_dynamics: boolean;
  total_events: number;
  hit_events: number;
  missed_events: number;
  perfect_events: number;
  good_events: number;
  acceptable_events: number;
  total_score: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  tendency: 'rushing' | 'dragging' | 'balanced';
  measure_breakdown: MeasureAccuracy[];
  error_counts: Record<ErrorCategory, number>;
  events: EventJudgment[];
  ghost_notes: GhostNoteEvent[];
  centered_score: number;
  pure_consistency_sd_ms: number;
  diagnostic_summary: string;
  structural_errors: StructuralError[];
  voice_breakdown: Record<string, VoiceBreakdown>;
  pitch_summary: PitchSummary | null;
}

export interface LiveJudgeUpdate {
  judgments: EventJudgment[];
  ghost_notes: GhostNoteEvent[];
  latest_judgment: EventJudgment | null;
}

export interface LiveJudge {
  pushInput(input: UserInputEvent): LiveJudgeUpdate;
  advanceClock(nowMs: number): LiveJudgeUpdate;
  finalize(): PedagogicalReport;
  reset(): void;
}
