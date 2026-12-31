import type { EventJudgment } from '@rhythm-academy/judge-core';
import {
  gcd,
  type NavigationMarker,
  type Rational,
  type ScoreEvent,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import type { EloDomainAxis } from '../contracts/v4GamificationTypes';
import type { LilyPondScoreEntry, RaManifestEvent, RaScoreManifest } from './types';

export type LilyPondFeedbackKind = 'exact' | 'early' | 'late' | 'wrong-pitch' | 'missed';
export type DictationMaskPreset = 'odd' | 'even_measures' | 'cadence' | 'manual';
export type AuditMarkKind = 'pulse' | 'pitch' | 'reading';
export type DiagnosticMode = 'off' | 'dictation' | 'audit';

export interface DiagnosticModeState {
  mode: DiagnosticMode;
  maskedIds: Set<string>;
  initialMaskedCount: number;
}

const EMPTY_MASK_SET: ReadonlySet<string> = new Set();

export function resolveDiagnosticModeTransition(
  prev: DiagnosticModeState,
  nextMode: DiagnosticMode
): DiagnosticModeState {
  if (nextMode !== 'dictation') {
    return {
      mode: nextMode,
      maskedIds: new Set<string>(),
      initialMaskedCount: 0,
    };
  }
  return {
    mode: 'dictation',
    maskedIds: new Set(prev.maskedIds),
    initialMaskedCount: prev.initialMaskedCount,
  };
}

export function getEffectiveMaskedIds(
  mode: DiagnosticMode,
  maskedIds: ReadonlySet<string>
): ReadonlySet<string> {
  return mode === 'dictation' ? maskedIds : EMPTY_MASK_SET;
}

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

function addRationals(a: Rational, b: Rational): Rational {
  return reduceRational(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
}

function subRationals(a: Rational, b: Rational): Rational {
  return reduceRational(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
}

function rationalToFloat(r: Rational): number {
  return r[0] / r[1];
}

function quarterToSec(
  qTarget: number,
  tempoMap: Array<{ q_start: Rational; q_end: Rational; bpm_start: number }>
): number {
  let acc = 0;
  for (let i = 0; i < tempoMap.length; i++) {
    const seg = tempoMap[i];
    const qSeg = rationalToFloat(seg.q_start);
    if (qTarget <= qSeg) break;
    const qNext = i + 1 < tempoMap.length ? rationalToFloat(tempoMap[i + 1].q_start) : qTarget;
    const spanEnd = Math.min(qTarget, qNext);
    if (spanEnd > qSeg) {
      acc += ((spanEnd - qSeg) * 60) / seg.bpm_start;
    }
  }
  return acc;
}

/**
 * Projects a sidecar LilyPond `.ra-manifest.json` cleanly into the frozen
 * `ScoreIR v1.1` contract without adding non-standard properties.
 */
export function lilypondManifestToScoreIR(manifest: RaScoreManifest): ScoreIR {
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

  const hasMelodic = Boolean(manifest.score_meta.has_melodic_pitch);
  const hasTieStop = manifest.events.some((ev) => ev.is_tie_stop);
  const unrollMeasures = manifest.unroll_measures;
  const needsUnrollOrTieMerge = Boolean((unrollMeasures && unrollMeasures.length > 0) || hasTieStop);

  let events: ScoreEvent[];
  let totalBeatsRational = reduceRational(
    manifest.score_meta.total_beats_rational[0],
    manifest.score_meta.total_beats_rational[1]
  );
  let totalDurationMs = manifest.score_meta.total_duration_ms;

  if (!needsUnrollOrTieMerge) {
    events = manifest.events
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
          pitch:
            hasMelodic && ev.pitch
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
        const af = rationalToFloat(a.onset_rational);
        const bf = rationalToFloat(b.onset_rational);
        return af - bf || a.voice.localeCompare(b.voice) || a.id.localeCompare(b.id);
      });
  } else {
    const meterForMeasure = (measureNum: number) => {
      let chosen = meterMap[0];
      for (const m of meterMap) {
        if (m.measure <= measureNum) chosen = m;
        else break;
      }
      return chosen;
    };

    const measureStartQ = (measureNum: number): Rational => {
      let acc: Rational = [0, 1];
      for (let m = 1; m < measureNum; m++) {
        const entry = meterForMeasure(m);
        acc = addRationals(acc, reduceRational(entry.numerator * 4, entry.denominator));
      }
      return acc;
    };

    const measureLengthQ = (measureNum: number): Rational => {
      const entry = meterForMeasure(measureNum);
      return reduceRational(entry.numerator * 4, entry.denominator);
    };

    const byMeasure = new Map<number, RaManifestEvent[]>();
    let maxSrcMeasure = 1;
    for (const ev of manifest.events) {
      maxSrcMeasure = Math.max(maxSrcMeasure, ev.measure);
      const list = byMeasure.get(ev.measure) ?? [];
      list.push(ev);
      byMeasure.set(ev.measure, list);
    }

    const sequence =
      unrollMeasures && unrollMeasures.length > 0
        ? unrollMeasures
        : Array.from({ length: maxSrcMeasure }, (_, i) => i + 1);

    const occCountByRaId = new Map<string, number>();
    const lastAttackByVoice = new Map<string, ScoreEvent>();
    const builtEvents: ScoreEvent[] = [];
    let qOffset: Rational = [0, 1];

    for (let idx = 0; idx < sequence.length; idx++) {
      const srcM = sequence[idx];
      const unrolledM = idx + 1;
      const srcStartQ = measureStartQ(srcM);
      const mEvents = [...(byMeasure.get(srcM) ?? [])].sort((a, b) => {
        const af = a.onset_quarter_rational[0] / a.onset_quarter_rational[1];
        const bf = b.onset_quarter_rational[0] / b.onset_quarter_rational[1];
        return af - bf || a.voice.localeCompare(b.voice) || a.data_ra_id.localeCompare(b.data_ra_id);
      });

      for (const ev of mEvents) {
        const voice = ev.voice || '1';
        const evOnsetQ = reduceRational(ev.onset_quarter_rational[0], ev.onset_quarter_rational[1]);
        const evDurQ = reduceRational(ev.duration_quarter_rational[0], ev.duration_quarter_rational[1]);
        const relOnsetQ = subRationals(evOnsetQ, srcStartQ);
        const absOnsetQ = addRationals(qOffset, relOnsetQ);
        const absEndQ = addRationals(absOnsetQ, evDurQ);
        const onsetMs = Math.round(quarterToSec(rationalToFloat(absOnsetQ), tempoMap) * 1000000) / 1000;
        const releaseMs = Math.round(quarterToSec(rationalToFloat(absEndQ), tempoMap) * 1000000) / 1000;

        if (ev.is_tie_stop && !ev.is_rest) {
          const prev = lastAttackByVoice.get(voice);
          if (prev) {
            prev.duration_rational = addRationals(prev.duration_rational, evDurQ);
            prev.release_ms = Math.max(prev.release_ms, releaseMs);
            prev.tie_merged = true;
            prev.tied_xml_ids = [...(prev.tied_xml_ids ?? []), ev.data_ra_id];
            continue;
          }
        }

        const occ = (occCountByRaId.get(ev.data_ra_id) ?? 0) + 1;
        occCountByRaId.set(ev.data_ra_id, occ);
        const uniqueId = occ > 1 ? `${ev.data_ra_id}__p${occ}` : ev.data_ra_id;

        const scoreEvent: ScoreEvent = {
          id: uniqueId,
          xml_id: ev.data_ra_id,
          voice,
          measure: ev.measure,
          unrolled_measure: unrolledM,
          is_rest: ev.is_rest,
          is_grace: ev.is_grace,
          onset_rational: absOnsetQ,
          duration_rational: evDurQ,
          onset_ms: onsetMs,
          release_ms: Math.max(onsetMs, releaseMs),
          tie_merged: false,
          expected_dynamic: {
            level: 'mf' as const,
            norm: 0.65,
            ramp: 'none' as const,
            ramp_target_norm: null,
          },
          articulations: [],
          pitch:
            hasMelodic && ev.pitch
              ? {
                  step: ev.pitch.step,
                  alter: ev.pitch.alter,
                  octave: ev.pitch.octave,
                  midi: ev.pitch.midi,
                }
              : null,
        };
        builtEvents.push(scoreEvent);
        if (!ev.is_rest && !ev.is_grace) {
          lastAttackByVoice.set(voice, scoreEvent);
        }
      }

      qOffset = addRationals(qOffset, measureLengthQ(srcM));
    }

    events = builtEvents.sort((a, b) => {
      const af = rationalToFloat(a.onset_rational);
      const bf = rationalToFloat(b.onset_rational);
      return af - bf || a.voice.localeCompare(b.voice) || a.id.localeCompare(b.id);
    });
    totalBeatsRational = qOffset;
    totalDurationMs = Math.round(quarterToSec(rationalToFloat(qOffset), tempoMap) * 1000000) / 1000;
  }

  const navigationMap: NavigationMarker[] | undefined = manifest.navigation_map
    ? manifest.navigation_map.map((n) => ({
        type: n.type as NavigationMarker['type'],
        measure: n.measure,
        label: n.label,
      }))
    : undefined;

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
    total_duration_ms: totalDurationMs,
    total_beats_rational: totalBeatsRational,
    ...(navigationMap ? { navigation_map: navigationMap } : {}),
    voices: [...manifest.score_meta.voices],
    has_melodic_pitch: hasMelodic,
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

/**
 * Maps an EventJudgment into the 5 sober WCAG 2.1 visual states drawn on
 * LilyPond `data-ra-id` glyphs.
 */
export function classifyLilyPondFeedback(judgment: EventJudgment): LilyPondFeedbackKind {
  if (judgment.timing_rating === 'miss' || judgment.actual_onset_ms === null) {
    return 'missed';
  }
  if (judgment.errors.includes('pitch') || judgment.pitch_passed === false) {
    return 'wrong-pitch';
  }
  if (judgment.visual_status === 'green') {
    return 'exact';
  }
  if (judgment.timing_offset_ms !== null && judgment.timing_offset_ms < 0) {
    return 'early';
  }
  return 'late';
}

/**
 * Resolves the orthogonal 7-axis Elo domain corresponding to a compiled
 * LilyPond 2027 AOT score.
 */
export function resolveLilyPondEloDomain(entry: LilyPondScoreEntry): EloDomainAxis {
  const id = entry.id;
  if (id.startsWith('01_')) return 'pulse';
  if (id.startsWith('02_')) return 'subdivision';
  if (id.startsWith('03_')) return 'polyphony';
  if (id.startsWith('04_')) return 'intonation';
  if (id.startsWith('05_')) return 'polyphony';
  if (id.startsWith('06_')) return 'sight_reading';
  if (id.startsWith('07_')) return 'sight_reading';
  if (id.startsWith('08_')) return 'dynamics';
  if (id.startsWith('09_')) return 'subdivision';
  if (id.startsWith('10_')) return 'pulse';
  if (id.startsWith('11_')) return 'subdivision';
  if (id.startsWith('12_')) return 'articulation';
  if (id.startsWith('13_')) return 'polyphony';
  if (id.startsWith('14_')) return 'subdivision';
  if (id.startsWith('15_')) return 'sight_reading';
  if (id.startsWith('16_')) return 'subdivision';
  if (id.startsWith('17_')) return 'polyphony';
  if (id.startsWith('18_')) return 'sight_reading';
  return 'sight_reading';
}

/**
 * Computes which `data-ra-id` note events should be masked in Diagnostic /
 * Dictation mode without recompiling the `.ly` source.
 */
export function computeDictationMaskIds(
  events: RaManifestEvent[],
  preset: DictationMaskPreset
): Set<string> {
  const notes = events.filter((ev) => !ev.is_rest && !ev.is_grace);
  const masked = new Set<string>();
  if (preset === 'manual' || notes.length === 0) {
    return masked;
  }

  if (preset === 'odd') {
    notes.forEach((ev, idx) => {
      if (idx % 2 === 1) {
        masked.add(ev.data_ra_id);
      }
    });
    return masked;
  }

  if (preset === 'even_measures') {
    for (const ev of notes) {
      if (ev.measure % 2 === 0) {
        masked.add(ev.data_ra_id);
      }
    }
    return masked;
  }

  if (preset === 'cadence') {
    const maxMeasure = notes.reduce((acc, ev) => Math.max(acc, ev.measure), 1);
    const startMeasure = Math.max(1, maxMeasure - 1);
    for (const ev of notes) {
      if (ev.measure >= startMeasure) {
        masked.add(ev.data_ra_id);
      }
    }
    return masked;
  }

  return masked;
}
