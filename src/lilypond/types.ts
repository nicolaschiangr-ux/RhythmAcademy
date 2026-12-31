import type { ScoreIR } from '@rhythm-academy/score-compiler';

export interface RaManifestPitch {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  alter: number;
  octave: number;
  midi: number;
  label: string;
}

export interface RaManifestEvent {
  data_ra_id: string;
  kind: 'note' | 'rest';
  measure: number;
  beat: number;
  voice: string;
  is_rest: boolean;
  is_grace: boolean;
  onset_rational_whole: string;
  duration_rational_whole: string;
  onset_quarter_rational: [number, number];
  duration_quarter_rational: [number, number];
  onset_sec: number;
  duration_sec: number;
  onset_ms: number;
  release_ms: number;
  pitch: RaManifestPitch | null;
  is_tie_stop?: boolean;
}

export interface RaManifestTempoSegment {
  q_start: [number, number];
  q_end: [number, number];
  bpm_start: number;
  bpm_end: number;
  curve: 'step' | 'linear' | 'fermata';
}

export interface RaManifestMeterEntry {
  measure: number;
  q_start: [number, number];
  numerator: number;
  denominator: number;
  grouping: number[];
  accent_pattern: Array<'strong' | 'medium' | 'weak'>;
}

export interface RaScoreManifest {
  schema_version: string;
  id: string;
  order: number;
  title: string;
  subtitle: string;
  composer: string;
  grade: string;
  trimester: string;
  curriculum_stage: number;
  level_tag: string;
  short_label: string;
  lilypond_version: string;
  cli_flags: string[];
  source_file: string;
  source_hash_sha256: string;
  generated_at_iso: string;
  assets: {
    svg_file: string;
    svg_bytes: number;
    svg_sha256: string;
    midi_file: string;
    midi_bytes: number;
    midi_sha256: string;
    textedit_links: number;
    svg_dimensions: {
      width: string;
      height: string;
      viewBox: string;
    };
  };
  pedagogy: {
    focus: string;
    competencies: string[];
    instrument_floor: string;
    forbids_6_8: boolean;
    default_untimed_training: boolean;
    has_melodic_pitch: boolean;
  };
  score_meta: {
    initial_bpm: number;
    initial_meter: {
      numerator: number;
      denominator: number;
    };
    total_measures: number;
    total_beats_rational: [number, number];
    total_duration_sec: number;
    total_duration_ms: number;
    voices: string[];
    has_melodic_pitch: boolean;
    note_event_count: number;
    rest_event_count: number;
    total_event_count: number;
  };
  midi_verification: {
    ticks_per_beat: number;
    midi_note_count: number;
    svg_note_count: number;
    matched_midi_notes: number;
    unmatched_midi_notes: number;
    max_onset_diff_ms: number;
    midi_duration_sec: number;
  };
  tempo_map: RaManifestTempoSegment[];
  meter_map: RaManifestMeterEntry[];
  events: RaManifestEvent[];
  unroll_measures?: number[];
  navigation_map?: Array<{ type: string; measure: number; label: string }>;
}

export interface RaCatalogScoreSummary {
  id: string;
  order: number;
  title: string;
  subtitle: string;
  grade: string;
  trimester: string;
  level_tag: string;
  short_label: string;
  svg_file: string;
  midi_file: string;
  manifest_file: string;
  source_hash_sha256: string;
  svg_bytes: number;
  midi_bytes: number;
  total_event_count: number;
  note_event_count: number;
  total_duration_sec: number;
  voices: string[];
  max_onset_diff_ms: number;
  textedit_links: number;
}

export interface RaCatalog {
  schema_version: string;
  lilypond_version: string;
  cli_flags: string[];
  score_count: number;
  scores: RaCatalogScoreSummary[];
}

export interface LilyPondScoreEntry {
  optionId: string; // "lp:<id>"
  id: string;
  label: string;
  shortLabel: string;
  level: string;
  svgMarkup: string;
  manifest: RaScoreManifest;
  scoreIr: ScoreIR;
}
