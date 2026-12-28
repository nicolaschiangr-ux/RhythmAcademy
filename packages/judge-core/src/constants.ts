import type { ArticulationType } from '@rhythm-academy/score-compiler';
import type { DifficultyProfile, TimingWindow } from './types';

export const PROFILE_WINDOWS: Record<DifficultyProfile, TimingWindow> = {
  Conservatorio: { perfect_ms: 15, good_ms: 35, acceptable_ms: 65 },
  Académico: { perfect_ms: 25, good_ms: 55, acceptable_ms: 95 },
  Estudiante: { perfect_ms: 40, good_ms: 80, acceptable_ms: 135 },
};

export interface ArticulationSpec {
  target_gate: number;
  gate_range: [number, number];
  dynamic_multiplier?: number;
}

export const ARTICULATION_SPECS: Partial<Record<ArticulationType, ArticulationSpec>> & {
  staccatissimo: ArticulationSpec;
  staccato: ArticulationSpec;
  marcato: ArticulationSpec;
  tenuto: ArticulationSpec;
  legato: ArticulationSpec;
} = {
  staccatissimo: { target_gate: 0.25, gate_range: [0.08, 0.36] },
  staccato: { target_gate: 0.45, gate_range: [0.32, 0.60] },
  marcato: { target_gate: 0.70, gate_range: [0.52, 0.86], dynamic_multiplier: 1.35 },
  tenuto: { target_gate: 0.95, gate_range: [0.88, 1.20] },
  legato: { target_gate: 1.00, gate_range: [0.93, 1.20] },
};

/** Gate-controlling articulations ordered from most restrictive to least restrictive. */
export const GATE_ARTICULATION_PRIORITY: readonly ArticulationType[] = [
  'staccatissimo',
  'staccato',
  'marcato',
  'legato',
  'tenuto',
];

export const FLAM_MIN_PRE_MS = 15;
export const FLAM_MAX_PRE_MS = 85;
export const TREMOLO_MIN_ATTACKS = 2;

export const FERMATA_MIN_GATE = 0.85;
export const FERMATA_STRICT_MAX_GATE = 1.35;
export const FERMATA_EXPRESSIVE_MAX_GATE = 3.0;

export const DYNAMIC_BASE_TOLERANCE = 0.16;
export const ACCENT_MULTIPLIER = 1.20;
export const MARCATO_DYNAMIC_MULTIPLIER = 1.35;
export const DYNAMIC_JUMP_MARGIN = 0.03;
export const SFZ_FP_MIN_VELOCITY = 0.72;
export const RAMP_MIN_DELTA = 0.02;

export const TENDENCY_THRESHOLD_MS = 5;
export const GHOST_NOTE_PENALTY = 2;

// Pitch evaluation defaults (cents relative to expected MIDI pitch)
export const PITCH_PERFECT_CENTS_DEFAULT = 35;
export const PITCH_ACCEPTABLE_CENTS_DEFAULT = 50;
export const PITCH_YELLOW_MAX_CENTS = 75;
export const PITCH_SEMITONE_YELLOW_MAX_CENTS = 115;
export const PITCH_PENALTY = 0.25;

// Structural error detection thresholds (IOI ratios and figure omissions)
export const STRUCTURAL_STRETCH_RATIO = 1.65;
export const STRUCTURAL_COMPRESS_RATIO = 0.62;
export const STRUCTURAL_MIN_DELTA_MULTIPLIER = 1.35;
export const OMITTED_FIGURE_MIN_RUN = 2;

// Pedagogical diagnostic summary thresholds
export const DIAGNOSTIC_STABLE_SD_MS = 20;
export const DIAGNOSTIC_CONSTANT_BIAS_MS = 15;
export const DIAGNOSTIC_HIGH_SD_MS = 25;

// Default human-readable labels for standard voices
export const VOICE_LABELS: Readonly<Record<string, string>> = {
  '1': 'Voz 1 (Mano Derecha)',
  '2': 'Voz 2 (Mano Izquierda)',
};
