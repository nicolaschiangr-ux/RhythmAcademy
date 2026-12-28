/**
 * Frozen ScoreIR v1.0 contract matching docs/score_ir_schema.json.
 * All musical positions and durations use exact reduced rationals [num, den]
 * expressed in quarter notes before analytical projection via TempoMap.
 */

export type Rational = readonly [numerator: number, denominator: number];

export type TempoCurve = 'step' | 'linear' | 'fermata';

export type DynamicLevel =
  | 'ppp'
  | 'pp'
  | 'p'
  | 'mp'
  | 'mf'
  | 'f'
  | 'ff'
  | 'fff'
  | 'fp'
  | 'sfz';

export type DynamicRamp = 'cresc' | 'dim' | 'none';

export type ArticulationType =
  | 'staccato'
  | 'staccatissimo'
  | 'tenuto'
  | 'legato'
  | 'accent'
  | 'marcato'
  | 'fermata'
  | 'flam'
  | 'tremolo';

export type AccentWeight = 'strong' | 'medium' | 'weak';

export interface PitchInfo {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  alter: number;
  octave: number;
  midi: number;
}

export interface ExpectedDynamic {
  level: DynamicLevel;
  norm: number;
  ramp: DynamicRamp;
  ramp_target_norm: number | null;
}

export interface TempoSegment {
  q_start: Rational;
  q_end: Rational;
  bpm_start: number;
  bpm_end: number;
  curve: TempoCurve;
}

export interface MeterEntry {
  measure: number;
  q_start: Rational;
  numerator: number;
  denominator: number;
  grouping: number[];
  accent_pattern: AccentWeight[];
}

export interface ScoreMetadata {
  title: string;
  composer: string;
  initial_bpm: number;
  initial_meter: {
    numerator: number;
    denominator: number;
  };
  pickup_beats: Rational;
}

export interface ScoreEvent {
  id: string;
  xml_id: string;
  tied_xml_ids?: string[];
  voice: string;
  measure: number;
  unrolled_measure: number;
  is_rest: boolean;
  is_grace: boolean;
  onset_rational: Rational;
  duration_rational: Rational;
  onset_ms: number;
  release_ms: number;
  tie_merged: boolean;
  expected_dynamic: ExpectedDynamic;
  articulations: ArticulationType[];
  pitch: PitchInfo | null;
}

export interface ScoreIR {
  schema_version: '1.0';
  metadata: ScoreMetadata;
  tempo_map: TempoSegment[];
  meter_map: MeterEntry[];
  events: ScoreEvent[];
  total_duration_ms: number;
  total_beats_rational: Rational;
  normalized_musicxml?: string;
}
