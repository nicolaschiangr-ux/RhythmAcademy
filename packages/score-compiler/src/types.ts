/**
 * Frozen ScoreIR v1.1 contract matching docs/score_ir_schema.json.
 * Backward-compatible with v1.0. All musical positions and durations use exact
 * reduced rationals [num, den] expressed in quarter notes before analytical
 * projection via TempoMap.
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

export type NavigationMarkerType =
  | 'segno'
  | 'coda'
  | 'to_coda'
  | 'fine'
  | 'dc'
  | 'dc_al_fine'
  | 'dc_al_coda'
  | 'ds'
  | 'ds_al_fine'
  | 'ds_al_coda';

export interface NavigationMarker {
  type: NavigationMarkerType;
  measure: number;
  label: string;
}

export interface RehearsalMark {
  measure: number;
  unrolled_measure: number;
  q_position: Rational;
  time_ms: number;
  label: string;
}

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
  lyrics?: string[];
  fingering?: string | null;
}

export interface PartMetadata {
  id: string;
  name: string;
  index: number;
}

export interface TransposeInfo {
  diatonic: number | null;
  chromatic: number;
  octave_change: number;
  semitones: number;
}

export interface CompileOptions {
  partIndex?: number;
  partId?: string;
  /** Por defecto true: aplica <transpose> a pitch sonoro real. */
  applyTranspose?: boolean;
}

export interface ScoreIR {
  schema_version: '1.0' | '1.1';
  metadata: ScoreMetadata;
  tempo_map: TempoSegment[];
  meter_map: MeterEntry[];
  events: ScoreEvent[];
  total_duration_ms: number;
  total_beats_rational: Rational;
  normalized_musicxml?: string;
  rehearsal_marks?: RehearsalMark[];
  navigation_map?: NavigationMarker[];
  voices?: string[];
  has_melodic_pitch?: boolean;
  parts_metadata?: PartMetadata[];
  selected_part_id?: string;
  key_fifths?: number;
  transpose?: TransposeInfo;
}
