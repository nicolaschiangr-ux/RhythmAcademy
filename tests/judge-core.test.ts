import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compileMusicXML,
  type ScoreEvent,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  createLiveJudge,
  evaluatePerformance,
  PROFILE_WINDOWS,
  type DifficultyProfile,
  type UserInputEvent,
} from '@rhythm-academy/judge-core';

const FIXTURES_DIR = resolve(__dirname, 'fixtures');
const FIXTURE_FILES = [
  '01_basic_4_4.musicxml',
  '02_ties_tuplets.musicxml',
  '03_mixed_meters.musicxml',
  '04_dynamics_articulations.musicxml',
  '05_variable_bpm.musicxml',
] as const;

const PROFILES: DifficultyProfile[] = [
  'Conservatorio',
  'Académico',
  'Estudiante',
];

function loadCompiled(name: string): ScoreIR {
  const xml = readFileSync(resolve(FIXTURES_DIR, name), 'utf8');
  return compileMusicXML(xml);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function targetGateForEvent(ev: ScoreEvent): number {
  if (ev.articulations.includes('staccatissimo')) return 0.25;
  if (ev.articulations.includes('staccato')) return 0.45;
  if (ev.articulations.includes('marcato')) return 0.7;
  if (ev.articulations.includes('legato')) return 1.0;
  if (ev.articulations.includes('tenuto')) return 0.95;
  if (ev.articulations.includes('fermata')) return 1.0;
  return 0.85;
}

function buildPerfectInputs(
  score: ScoreIR,
  options: {
    timingOffsetMs?: number;
    gateOverride?: (ev: ScoreEvent) => number | undefined;
    velocityOverride?: (ev: ScoreEvent) => number | undefined;
    omitFlamGrace?: boolean;
    source?: 'keyboard' | 'midi' | 'microphone';
  } = {}
): UserInputEvent[] {
  const shift = options.timingOffsetMs ?? 0;
  const source = options.source ?? 'midi';
  const inputs: UserInputEvent[] = [];

  // Identify contiguous ramp groups so generated velocities have unambiguous positive/negative slope
  const rampGroups = new Map<string, number>();
  const nonRestMain = score.events.filter((e) => !e.is_rest && !e.is_grace);

  let idx = 0;
  while (idx < nonRestMain.length) {
    const ev = nonRestMain[idx];
    const ramp = ev.expected_dynamic.ramp;
    if (ramp === 'cresc' || ramp === 'dim') {
      let end = idx;
      while (
        end + 1 < nonRestMain.length &&
        nonRestMain[end + 1].expected_dynamic.ramp === ramp
      ) {
        end++;
      }
      const count = end - idx + 1;
      for (let k = 0; k < count; k++) {
        const t = count > 1 ? k / (count - 1) : 0.5;
        const startNorm = nonRestMain[idx].expected_dynamic.norm;
        const targetNorm =
          nonRestMain[end].expected_dynamic.ramp_target_norm ??
          nonRestMain[idx].expected_dynamic.ramp_target_norm ??
          (ramp === 'cresc'
            ? clamp01(startNorm + 0.35)
            : clamp01(startNorm - 0.35));
        const lo = Math.min(startNorm, targetNorm);
        const hi = Math.max(startNorm, targetNorm);
        const vel =
          ramp === 'cresc'
            ? lo + t * Math.max(0.25, hi - lo)
            : hi - t * Math.max(0.25, hi - lo);
        rampGroups.set(nonRestMain[idx + k].id, clamp01(vel));
      }
      idx = end + 1;
    } else {
      idx++;
    }
  }

  for (const ev of nonRestMain) {
    const dur = Math.max(20, ev.release_ms - ev.onset_ms);
    const gate = options.gateOverride?.(ev) ?? targetGateForEvent(ev);
    const actualOnset = ev.onset_ms + shift;
    const actualRelease = actualOnset + Math.max(10, dur * gate);

    let vel = rampGroups.get(ev.id) ?? ev.expected_dynamic.norm;
    if (ev.expected_dynamic.level === 'sfz' || ev.expected_dynamic.level === 'fp') {
      vel = Math.max(vel, 0.85);
    } else if (ev.articulations.includes('marcato')) {
      vel = clamp01(Math.max(vel, ev.expected_dynamic.norm * 1.35 + 0.02));
    } else if (ev.articulations.includes('accent')) {
      vel = clamp01(Math.max(vel, ev.expected_dynamic.norm * 1.2 + 0.02));
    }
    const overriddenVel = options.velocityOverride?.(ev);
    if (overriddenVel !== undefined) {
      vel = overriddenVel;
    }

    if (ev.articulations.includes('flam') && !options.omitFlamGrace) {
      const graceOnset = Math.max(0, actualOnset - 40);
      inputs.push({
        timestamp_ms: graceOnset,
        type: 'onset',
        velocity_norm: clamp01(vel * 0.7),
        midi_note: ev.pitch?.midi,
        source,
      });
      inputs.push({
        timestamp_ms: graceOnset + 25,
        type: 'release',
        velocity_norm: 0,
        midi_note: ev.pitch?.midi,
        source,
      });
    }

    if (ev.articulations.includes('tremolo')) {
      const strokes = 4;
      const step = dur / strokes;
      for (let s = 0; s < strokes; s++) {
        const sOn = actualOnset + s * step;
        const sOff = sOn + step * 0.6;
        inputs.push({
          timestamp_ms: sOn,
          type: 'onset',
          velocity_norm: vel,
          midi_note: ev.pitch?.midi,
          source,
        });
        inputs.push({
          timestamp_ms: sOff,
          type: 'release',
          velocity_norm: 0,
          midi_note: ev.pitch?.midi,
          source,
        });
      }
      continue;
    }

    inputs.push({
      timestamp_ms: actualOnset,
      type: 'onset',
      velocity_norm: vel,
      midi_note: ev.pitch?.midi,
      source,
    });
    inputs.push({
      timestamp_ms: actualRelease,
      type: 'release',
      velocity_norm: 0,
      midi_note: ev.pitch?.midi,
      source,
    });
  }

  return inputs.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
}

describe('judge-core — Golden Score Evaluations', () => {
  it('scores 100 pts (all green) for perfect deterministic performance across all 5 scores and 3 profiles', () => {
    for (const file of FIXTURE_FILES) {
      const score = loadCompiled(file);
      const inputs = buildPerfectInputs(score);

      for (const profile of PROFILES) {
        const report = evaluatePerformance(score, inputs, {
          profile,
          evaluateDynamics: true,
        });

        expect(report.total_score, `${file}/${profile}`).toBe(100);
        expect(report.missed_events, `${file}/${profile}`).toBe(0);
        expect(report.ghost_notes.length, `${file}/${profile}`).toBe(0);
        expect(report.error_counts.timing, `${file}/${profile}`).toBe(0);
        expect(
          report.error_counts.articulation_duration,
          `${file}/${profile}`
        ).toBe(0);
        expect(report.error_counts.dynamics, `${file}/${profile}`).toBe(0);
        expect(report.tendency, `${file}/${profile}`).toBe('balanced');
        expect(
          report.events.every((e) => e.visual_status === 'green'),
          `${file}/${profile}`
        ).toBe(true);
      }
    }
  });

  it('tracks signed offsets (- early / + late) and rushing/dragging tendency across profiles', () => {
    const score = loadCompiled('01_basic_4_4.musicxml');

    // -18 ms (early / rushing): good in Conservatorio (15ms), perfect in Estudiante (40ms)
    const earlyInputs = buildPerfectInputs(score, { timingOffsetMs: -18 });
    const consEarly = evaluatePerformance(score, earlyInputs, {
      profile: 'Conservatorio',
      evaluateDynamics: true,
    });
    expect(consEarly.mean_offset_ms).toBeCloseTo(-18, 1);
    expect(consEarly.tendency).toBe('rushing');
    expect(consEarly.events.every((e) => (e.timing_offset_ms ?? 0) < 0)).toBe(
      true
    );
    expect(consEarly.events.every((e) => e.visual_status === 'yellow')).toBe(
      true
    );

    const estEarly = evaluatePerformance(score, earlyInputs, {
      profile: 'Estudiante',
      evaluateDynamics: true,
    });
    expect(estEarly.mean_offset_ms).toBeCloseTo(-18, 1);
    expect(estEarly.tendency).toBe('rushing');
    expect(estEarly.events.every((e) => e.visual_status === 'green')).toBe(true);

    // +28 ms (late / dragging): good in Académico (25ms), perfect in Estudiante (40ms)
    const lateInputs = buildPerfectInputs(score, { timingOffsetMs: 28 });
    const acadLate = evaluatePerformance(score, lateInputs, {
      profile: 'Académico',
      evaluateDynamics: true,
    });
    expect(acadLate.mean_offset_ms).toBeCloseTo(28, 1);
    expect(acadLate.tendency).toBe('dragging');
    expect(acadLate.events.every((e) => (e.timing_offset_ms ?? 0) > 0)).toBe(
      true
    );
    expect(acadLate.events.every((e) => e.visual_status === 'yellow')).toBe(
      true
    );

    // Verify profile window constants
    expect(PROFILE_WINDOWS.Conservatorio.perfect_ms).toBeLessThan(
      PROFILE_WINDOWS.Académico.perfect_ms
    );
    expect(PROFILE_WINDOWS.Académico.perfect_ms).toBeLessThan(
      PROFILE_WINDOWS.Estudiante.perfect_ms
    );
  });

  it('fails staccato played as tenuto (~0.95) and tenuto played as staccato (~0.35)', () => {
    const score = loadCompiled('04_dynamics_articulations.musicxml');

    const badArtInputs = buildPerfectInputs(score, {
      gateOverride: (ev) => {
        if (ev.xml_id === 'd1_n1') return 0.95; // staccato held like tenuto
        if (ev.xml_id === 'd1_n3') return 0.35; // tenuto clipped like staccato
        return undefined;
      },
    });

    const report = evaluatePerformance(score, badArtInputs, {
      profile: 'Conservatorio',
      evaluateDynamics: true,
    });

    const staccatoJ = report.events.find((e) => e.xml_id === 'd1_n1');
    const tenutoJ = report.events.find((e) => e.xml_id === 'd1_n3');

    expect(staccatoJ?.articulation_passed).toBe(false);
    expect(staccatoJ?.visual_status).toBe('yellow');
    expect(staccatoJ?.errors).toContain('articulation_duration');

    expect(tenutoJ?.articulation_passed).toBe(false);
    expect(tenutoJ?.visual_status).toBe('yellow');
    expect(tenutoJ?.errors).toContain('articulation_duration');

    expect(report.error_counts.articulation_duration).toBeGreaterThanOrEqual(2);
  });

  it('evaluates accent (+20%), marcato (+35%), sfz, crescendo/diminuendo slopes, and PC keyboard bypass', () => {
    const score = loadCompiled('04_dynamics_articulations.musicxml');

    // Fail accent, marcato, sfz, and play flat dynamics during cresc/dim ramps
    const flatDynamicInputs = buildPerfectInputs(score, {
      velocityOverride: (ev) => {
        if (ev.xml_id === 'd1_n4') return Math.max(0.05, ev.expected_dynamic.norm * 0.6); // fail accent
        if (ev.xml_id === 'd3_n1') return Math.max(0.1, ev.expected_dynamic.norm * 0.9); // fail marcato (+35%)
        if (ev.xml_id === 'd3_n4') return 0.3; // fail sfz
        if (ev.expected_dynamic.ramp === 'cresc') return 0.5; // flat crescendo
        if (ev.expected_dynamic.ramp === 'dim') return 0.7; // flat diminuendo
        return undefined;
      },
    });

    const report = evaluatePerformance(score, flatDynamicInputs, {
      profile: 'Conservatorio',
      evaluateDynamics: true,
    });

    const accentJ = report.events.find((e) => e.xml_id === 'd1_n4');
    const marcatoJ = report.events.find((e) => e.xml_id === 'd3_n1');
    const sfzJ = report.events.find((e) => e.xml_id === 'd3_n4');
    const crescJs = report.events.filter((e) => e.expected_ramp === 'cresc');
    const dimJs = report.events.filter((e) => e.expected_ramp === 'dim');

    expect(accentJ?.dynamics_passed).toBe(false);
    expect(accentJ?.errors).toContain('dynamics');
    expect(marcatoJ?.dynamics_passed).toBe(false);
    expect(marcatoJ?.errors).toContain('dynamics');
    expect(sfzJ?.dynamics_passed).toBe(false);
    expect(sfzJ?.errors).toContain('dynamics');
    expect(crescJs.length).toBeGreaterThanOrEqual(2);
    expect(crescJs.some((e) => !e.dynamics_passed)).toBe(true);
    expect(dimJs.length).toBeGreaterThanOrEqual(2);
    expect(dimJs.some((e) => !e.dynamics_passed)).toBe(true);
    expect(report.error_counts.dynamics).toBeGreaterThanOrEqual(5);

    // PC keyboard bypass (evaluateDynamics: false) must pass all dynamics with flat velocity
    const keyboardFlat = buildPerfectInputs(score, {
      velocityOverride: () => 0.5,
      source: 'keyboard',
    });
    const kbReport = evaluatePerformance(score, keyboardFlat, {
      profile: 'Académico',
      evaluateDynamics: false,
    });
    expect(kbReport.error_counts.dynamics).toBe(0);
    expect(kbReport.events.every((e) => e.dynamics_passed)).toBe(true);
  });

  it('requires two strokes for flam (grace pre-hit + main hit)', () => {
    const score = loadCompiled('04_dynamics_articulations.musicxml');

    const withTwoHits = evaluatePerformance(score, buildPerfectInputs(score), {
      profile: 'Conservatorio',
      evaluateDynamics: true,
    });
    const flamPass = withTwoHits.events.find((e) => e.xml_id === 'd5_n1');
    expect(flamPass?.articulation_passed).toBe(true);
    expect(flamPass?.visual_status).toBe('green');

    const singleHitInputs = buildPerfectInputs(score, { omitFlamGrace: true });
    const withOneHit = evaluatePerformance(score, singleHitInputs, {
      profile: 'Conservatorio',
      evaluateDynamics: true,
    });
    const flamFail = withOneHit.events.find((e) => e.xml_id === 'd5_n1');
    expect(flamFail?.timing_rating).toBe('perfect');
    expect(flamFail?.articulation_passed).toBe(false);
    expect(flamFail?.visual_status).toBe('yellow');
    expect(flamFail?.errors).toContain('articulation_duration');
    expect(withOneHit.error_counts.articulation_duration).toBeGreaterThanOrEqual(1);
  });

  it('detects ghost notes during rests and extra attacks between notes', () => {
    const score = loadCompiled('01_basic_4_4.musicxml');
    const restEvent = score.events.find((e) => e.xml_id === 'b3_r1'); // half rest (1200ms)
    expect(restEvent).toBeDefined();

    const inputs = buildPerfectInputs(score);
    const restMidMs = (restEvent!.onset_ms + restEvent!.release_ms) / 2;
    const extraBetweenNotesMs = score.events[0].onset_ms + 250; // halfway between beat 1 (0ms) and beat 2 (600ms)

    inputs.push(
      { timestamp_ms: extraBetweenNotesMs, type: 'onset', velocity_norm: 0.6, source: 'midi' },
      { timestamp_ms: extraBetweenNotesMs + 40, type: 'release', velocity_norm: 0, source: 'midi' },
      { timestamp_ms: restMidMs, type: 'onset', velocity_norm: 0.6, source: 'midi' },
      { timestamp_ms: restMidMs + 40, type: 'release', velocity_norm: 0, source: 'midi' }
    );
    inputs.sort((a, b) => a.timestamp_ms - b.timestamp_ms);

    const report = evaluatePerformance(score, inputs, {
      profile: 'Académico',
      evaluateDynamics: true,
    });

    expect(report.error_counts.ghost_note).toBeGreaterThanOrEqual(2);
    expect(report.ghost_notes.some((g) => g.reason === 'during_rest')).toBe(true);
    expect(report.ghost_notes.some((g) => g.reason === 'extra_attack')).toBe(true);
    expect(report.total_score).toBeLessThan(100);
  });

  it('matches batch evaluatePerformance when streaming through createLiveJudge', () => {
    const score = loadCompiled('02_ties_tuplets.musicxml');
    const inputs = buildPerfectInputs(score);
    const config = { profile: 'Académico' as const, evaluateDynamics: true };

    const batch = evaluatePerformance(score, inputs, config);
    const live = createLiveJudge(score, config);
    for (const input of inputs) {
      live.pushInput(input);
    }
    live.advanceClock(score.total_duration_ms + 500);
    const streamed = live.finalize();

    expect(streamed.total_score).toBe(batch.total_score);
    expect(streamed.hit_events).toBe(batch.hit_events);
    expect(streamed.missed_events).toBe(batch.missed_events);
    expect(streamed.events.length).toBe(batch.events.length);
  });
});
