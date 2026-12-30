import { gcd, type Rational, type ScoreEvent, type ScoreIR } from '@rhythm-academy/score-compiler';
import type { LilyPondScoreEntry, RaScoreManifest } from './types';

const SVG_MODULES = import.meta.glob<string>('../../assets/lilypond/compiled/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const MANIFEST_MODULES = import.meta.glob<RaScoreManifest>(
  '../../assets/lilypond/compiled/*.ra-manifest.json',
  {
    import: 'default',
    eager: true,
  }
);

function reduceRational(num: number, den: number): Rational {
  if (den === 0) return [0, 1];
  const sign = den < 0 ? -1 : 1;
  const n = num * sign;
  const d = Math.abs(den);
  const g = gcd(Math.abs(n), d) || 1;
  return [n / g, d / g];
}

/**
 * Projects a sidecar LilyPond `.ra-manifest.json` cleanly into the frozen
 * `ScoreIR v1.1` contract without adding non-standard properties.
 */
export function lilypondManifestToScoreIR(manifest: RaScoreManifest): ScoreIR {
  const events: ScoreEvent[] = manifest.events
    .map((ev) => {
      const onsetR = reduceRational(ev.onset_quarter_rational[0], ev.onset_quarter_rational[1]);
      const durR = reduceRational(ev.duration_quarter_rational[0], ev.duration_quarter_rational[1]);
      return {
        id: ev.data_ra_id,
        xml_id: ev.data_ra_id,
        voice: ev.voice || '1',
        measure: ev.measure,
        unrolled_measure: ev.measure,
        is_rest: ev.is_rest,
        is_grace: ev.is_grace,
        onset_rational: onsetR,
        duration_rational: durR,
        onset_ms: ev.onset_ms,
        release_ms: Math.max(ev.onset_ms, ev.release_ms),
        tie_merged: false,
        expected_dynamic: {
          level: 'mf' as const,
          norm: 0.65,
          ramp: 'none' as const,
          ramp_target_norm: null,
        },
        articulations: [],
        pitch: ev.pitch
          ? {
              step: ev.pitch.step,
              alter: ev.pitch.alter,
              octave: ev.pitch.octave,
              midi: ev.pitch.midi,
            }
          : null,
      };
    })
    .sort((a, b) => {
      const af = a.onset_rational[0] / a.onset_rational[1];
      const bf = b.onset_rational[0] / b.onset_rational[1];
      return af - bf || a.voice.localeCompare(b.voice) || a.id.localeCompare(b.id);
    });

  const tempoMap = manifest.tempo_map.map((seg) => ({
    q_start: reduceRational(seg.q_start[0], seg.q_start[1]),
    q_end: reduceRational(seg.q_end[0], seg.q_end[1]),
    bpm_start: seg.bpm_start,
    bpm_end: seg.bpm_end,
    curve: seg.curve,
  }));

  const meterMap = manifest.meter_map.map((m) => ({
    measure: m.measure,
    q_start: reduceRational(m.q_start[0], m.q_start[1]),
    numerator: m.numerator,
    denominator: m.denominator,
    grouping: [...m.grouping],
    accent_pattern: [...m.accent_pattern],
  }));

  return {
    schema_version: '1.1',
    metadata: {
      title: manifest.title,
      composer: manifest.composer,
      initial_bpm: manifest.score_meta.initial_bpm,
      initial_meter: {
        numerator: manifest.score_meta.initial_meter.numerator,
        denominator: manifest.score_meta.initial_meter.denominator,
      },
      pickup_beats: [0, 1],
    },
    tempo_map: tempoMap,
    meter_map: meterMap,
    events,
    total_duration_ms: manifest.score_meta.total_duration_ms,
    total_beats_rational: reduceRational(
      manifest.score_meta.total_beats_rational[0],
      manifest.score_meta.total_beats_rational[1]
    ),
    voices: [...manifest.score_meta.voices],
    has_melodic_pitch: manifest.score_meta.has_melodic_pitch,
  };
}

function buildCatalogEntries(): LilyPondScoreEntry[] {
  const svgById = new Map<string, string>();
  for (const [path, markup] of Object.entries(SVG_MODULES)) {
    const file = path.split('/').pop() ?? '';
    const id = file.replace(/\.svg$/i, '');
    if (id) svgById.set(id, markup);
  }

  const entries: LilyPondScoreEntry[] = [];
  for (const manifest of Object.values(MANIFEST_MODULES)) {
    const svgMarkup = svgById.get(manifest.id);
    if (!svgMarkup) continue;
    entries.push({
      optionId: `lp:${manifest.id}`,
      id: manifest.id,
      label: `${manifest.short_label} · ${manifest.title}`,
      shortLabel: manifest.short_label,
      level: manifest.level_tag,
      svgMarkup,
      manifest,
      scoreIr: lilypondManifestToScoreIR(manifest),
    });
  }

  return entries.sort((a, b) => a.manifest.order - b.manifest.order);
}

export const LILYPOND_SCORES: readonly LilyPondScoreEntry[] = buildCatalogEntries();

export function findLilyPondScoreById(optionId: string): LilyPondScoreEntry | null {
  return LILYPOND_SCORES.find((entry) => entry.optionId === optionId || entry.id === optionId) ?? null;
}

export function formatChileanGrade(grade: number): string {
  return grade.toFixed(1).replace('.', ',');
}
