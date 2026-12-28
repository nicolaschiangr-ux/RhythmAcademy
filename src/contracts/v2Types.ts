import type {
  DifficultyProfile,
  PedagogicalReport,
} from '@rhythm-academy/judge-core';

/**
 * Frozen v2 cross-module contracts shared between @audio-dsp, @notation-ui,
 * and @qa-verifier. Do NOT edit inside Fase 1 parallel worker turns.
 */

export type CalibrationDeviceType =
  | 'usb_keyboard'
  | 'usb_midi'
  | 'mic'
  | 'bluetooth'
  | 'unknown';

export type CalibrationQuality = 'valid' | 'unstable' | 'out_of_range';

export interface CalibrationResultV2 {
  mode: 'loopback' | 'audio_only';
  offset_ms: number;
  mad_ms: number;
  iqr_ms: number;
  std_dev_ms: number;
  sample_count: number;
  device_type: CalibrationDeviceType;
  quality: CalibrationQuality;
  warning: string | null;
  locked_by_teacher: boolean;
  snr_db?: number;
  confidence?: number;
  raw_errors_ms?: number[];
}

export type SubdivisionMode = 'off' | 'eighth' | 'sixteenth' | 'triplet';

export type MuteBarsMode = 'off' | 'periodic' | 'random';

export interface MuteBarsConfig {
  mode: MuteBarsMode;
  playBars: number;
  muteBars: number;
  randomProbability?: number;
  seed?: number;
}

export type PracticeMode = 'a_tempo' | 'wait_mode';

export interface DetectedPitchSample {
  frequencyHz: number;
  midiNote: number;
  centsOff: number;
  clarity: number;
  audioTimeSec: number;
}

export interface RhythmPackItem {
  id: string;
  title: string;
  level: string;
  musicxml_path_or_inline: string;
}

export interface RhythmPackV1 {
  schema_version?: '1.0';
  pack_id: string;
  title: string;
  author: string;
  role_mode: 'practice' | 'assessment';
  locked_profile: DifficultyProfile;
  locked_tempo_pct: number;
  max_attempts: number;
  scoring_rule: 'single' | 'best_of_n';
  evaluate_dynamics?: boolean;
  evaluate_pitch?: boolean;
  two_hand_mode?: boolean;
  items: RhythmPackItem[];
}

export interface StudentItemResult {
  item_id: string;
  item_title: string;
  attempts_used: number;
  max_attempts: number;
  selected_score: number;
  selected_centered_score: number;
  best_attempt_index: number;
  selected_report: PedagogicalReport;
  all_attempts: PedagogicalReport[];
}

export interface StudentSubmissionJSON {
  submission_version: '1.0';
  submitted_at_iso: string;
  student_name: string;
  student_course: string;
  pack_id: string;
  pack_title: string;
  role_mode: 'practice' | 'assessment';
  scoring_rule: 'single' | 'best_of_n';
  overall_score: number;
  overall_centered_score: number;
  items: StudentItemResult[];
}

export interface CurriculumIndexItem {
  id: string;
  file: string;
  title: string;
  level: string;
  category: 'rhythm' | 'polyrhythm' | 'irregular' | 'melodic';
  voices: number;
  has_melodic_pitch: boolean;
  description: string;
}

export interface PracticeHistoryEntry {
  id: string;
  timestamp_iso: string;
  student_name: string;
  student_course: string;
  score_title: string;
  profile: DifficultyProfile;
  speed_pct: number;
  total_score: number;
  centered_score: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  tendency: 'rushing' | 'dragging' | 'balanced';
  structural_error_count: number;
  pitch_accuracy_pct: number | null;
}

export interface TeacherPreset {
  id: string;
  label: string;
  device_type: CalibrationDeviceType;
  offset_ms: number;
  saved_at_iso: string;
}
