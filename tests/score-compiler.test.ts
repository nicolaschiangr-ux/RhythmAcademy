import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  beat_to_ms,
  compileMXL,
  compileMusicXML,
  compileScore,
  ms_to_beat,
  rEquals,
  rToFloat,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';

const FIXTURES_DIR = resolve(__dirname, 'fixtures');
const FIXTURE_FILES = [
  '01_basic_4_4.musicxml',
  '02_ties_tuplets.musicxml',
  '03_mixed_meters.musicxml',
  '04_dynamics_articulations.musicxml',
  '05_variable_bpm.musicxml',
] as const;

function loadFixture(name: string): string {
  return readFileSync(resolve(FIXTURES_DIR, name), 'utf8');
}

function packMxl(xml: string, entryPath = 'score.musicxml'): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${entryPath}" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`;
  return zipSync({
    'META-INF/container.xml': strToU8(containerXml),
    [entryPath]: strToU8(xml),
  });
}

describe('score-compiler — Golden Scores', () => {
  it('compiles all 5 Golden Scores cleanly into ScoreIR v1.0', () => {
    for (const file of FIXTURE_FILES) {
      const xml = loadFixture(file);
      const ir: ScoreIR = compileMusicXML(xml);

      expect(['1.0', '1.1'], file).toContain(ir.schema_version);
      expect(ir.events.length, file).toBeGreaterThan(0);
      expect(ir.tempo_map.length, file).toBeGreaterThan(0);
      expect(ir.meter_map.length, file).toBeGreaterThan(0);
      expect(ir.total_duration_ms, file).toBeGreaterThan(0);
      expect(ir.normalized_musicxml, file).toBeTruthy();

      for (const ev of ir.events) {
        expect(ir.normalized_musicxml, `${file}:${ev.xml_id}`).toContain(
          `id="${ev.xml_id}"`
        );
      }

      const viaGeneric = compileScore(xml);
      expect(viaGeneric.events.length, file).toBe(ir.events.length);
      expect(viaGeneric.total_duration_ms, file).toBeCloseTo(
        ir.total_duration_ms,
        6
      );
    }
  });

  it('supports real .mxl ZIP compilation via fflate (compileMXL & compileScore)', () => {
    for (const file of ['01_basic_4_4.musicxml', '02_ties_tuplets.musicxml']) {
      const xml = loadFixture(file);
      const expected = compileMusicXML(xml);
      const mxlBytes = packMxl(xml, 'nested/partitura.musicxml');

      const actual = compileMXL(mxlBytes);
      expect(['1.0', '1.1']).toContain(actual.schema_version);
      expect(actual.metadata).toEqual(expected.metadata);
      expect(actual.total_beats_rational).toEqual(expected.total_beats_rational);
      expect(actual.total_duration_ms).toBeCloseTo(expected.total_duration_ms, 6);
      expect(actual.events.length).toBe(expected.events.length);

      const viaBuffer = compileScore(
        mxlBytes.buffer.slice(
          mxlBytes.byteOffset,
          mxlBytes.byteOffset + mxlBytes.byteLength
        ) as ArrayBuffer
      );
      expect(viaBuffer.events.length).toBe(expected.events.length);
      expect(viaBuffer.total_duration_ms).toBeCloseTo(
        expected.total_duration_ms,
        6
      );
    }
  });

  it('compiles 01_basic_4_4 with exact quarter, eighth, rests, and dotted half durations', () => {
    const ir = compileMusicXML(loadFixture('01_basic_4_4.musicxml'));

    expect(ir.metadata.initial_bpm).toBe(100);
    expect(ir.metadata.initial_meter).toEqual({ numerator: 4, denominator: 4 });
    expect(ir.metadata.pickup_beats).toEqual([0, 1]);
    expect(ir.total_beats_rational).toEqual([16, 1]);
    expect(ir.total_duration_ms).toBeCloseTo(9600, 3);

    const dottedHalf = ir.events.find((e) => e.xml_id === 'b4_n1');
    expect(dottedHalf).toBeDefined();
    expect(dottedHalf?.duration_rational).toEqual([3, 1]);
    expect(dottedHalf?.is_rest).toBe(false);

    const quarterRest = ir.events.find((e) => e.xml_id === 'b2_r1');
    expect(quarterRest?.is_rest).toBe(true);
    expect(quarterRest?.duration_rational).toEqual([1, 1]);
    expect(quarterRest?.pitch).toBeNull();

    const halfRest = ir.events.find((e) => e.xml_id === 'b3_r1');
    expect(halfRest?.is_rest).toBe(true);
    expect(halfRest?.duration_rational).toEqual([2, 1]);
    expect(halfRest?.pitch).toBeNull();
  });

  it('unrolls repeats/endings, merges cross-bar ties, and keeps exact tuplet rationals in 02_ties_tuplets', () => {
    const ir = compileMusicXML(loadFixture('02_ties_tuplets.musicxml'));

    expect(ir.metadata.initial_bpm).toBe(120);

    // Unrolled sequence must be M1 -> M2 -> M3 (ending 1) -> M1 -> M2 -> M4 (ending 2) = 6 measures
    const unrolledOrder = Array.from(
      new Map(ir.events.map((e) => [e.unrolled_measure, e.measure])).entries()
    )
      .sort((a, b) => a[0] - b[0])
      .map(([, srcMeasure]) => srcMeasure);

    expect(unrolledOrder).toHaveLength(6);
    expect(unrolledOrder).toEqual([1, 2, 3, 1, 2, 4]);

    // Total beats: 6 measures of 4/4 = 24 quarter notes -> 12000 ms at 120 BPM
    expect(ir.total_beats_rational).toEqual([24, 1]);
    expect(ir.total_duration_ms).toBeCloseTo(12000, 3);

    // Cross-bar tie t1_n5 -> t2_n1 must be merged into a single event in BOTH passes (no double attack)
    const tiedStarts = ir.events.filter((e) => e.xml_id === 't1_n5');
    expect(tiedStarts).toHaveLength(2);
    for (const tied of tiedStarts) {
      expect(tied.tie_merged).toBe(true);
      expect(tied.duration_rational).toEqual([1, 1]); // 1/2 + 1/2 = 1 quarter
      expect(tied.tied_xml_ids).toContain('t1_n5');
      expect(tied.tied_xml_ids).toContain('t2_n1');
      expect(tied.release_ms - tied.onset_ms).toBeCloseTo(500, 2);
    }
    const orphanTieStops = ir.events.filter((e) => e.xml_id === 't2_n1');
    expect(orphanTieStops).toHaveLength(0);

    // Triplet (3:2 eighths -> 1/3 quarter each)
    const tripletEvents = ir.events.filter((e) => e.xml_id === 't2_n4');
    expect(tripletEvents.length).toBe(2);
    for (const tri of tripletEvents) {
      expect(tri.duration_rational).toEqual([1, 3]);
    }

    // Quintuplet (5:4 sixteenths -> 1/5 quarter each)
    const quintEvents = ir.events.filter((e) => e.xml_id === 't3_n1');
    expect(quintEvents).toHaveLength(1);
    expect(quintEvents[0].duration_rational).toEqual([1, 5]);
  });

  it('detects pickup_beats [1, 1] and 7/8 [2, 2, 3] grouping in 03_mixed_meters', () => {
    const ir = compileMusicXML(loadFixture('03_mixed_meters.musicxml'));

    expect(ir.metadata.pickup_beats).toEqual([1, 1]);
    expect(ir.total_beats_rational).toEqual([29, 2]); // 1 + 4 + 3.5 + 3 + 3 = 14.5

    const meter44 = ir.meter_map.find(
      (m) => m.numerator === 4 && m.denominator === 4
    );
    const meter78 = ir.meter_map.find(
      (m) => m.numerator === 7 && m.denominator === 8
    );
    const meter68 = ir.meter_map.find(
      (m) => m.numerator === 6 && m.denominator === 8
    );
    const meter34 = ir.meter_map.find(
      (m) => m.numerator === 3 && m.denominator === 4
    );

    expect(meter44).toBeDefined();
    expect(meter78).toBeDefined();
    expect(meter78?.grouping).toEqual([2, 2, 3]);
    expect(meter78?.accent_pattern.length).toBeGreaterThanOrEqual(3);
    expect(meter78?.accent_pattern[0]).toBe('strong');
    expect(meter68).toBeDefined();
    expect(meter34).toBeDefined();
  });

  it('extracts dynamics, wedges, articulations, grace flam, tremolo, and pitch in 04_dynamics_articulations', () => {
    const ir = compileMusicXML(
      loadFixture('04_dynamics_articulations.musicxml')
    );

    const dynamicLevels = new Set(
      ir.events.map((e) => e.expected_dynamic.level)
    );
    for (const expectedLevel of ['pp', 'mp', 'f', 'ff', 'sfz'] as const) {
      expect(dynamicLevels.has(expectedLevel), expectedLevel).toBe(true);
    }

    const crescEvents = ir.events.filter(
      (e) => !e.is_rest && e.expected_dynamic.ramp === 'cresc'
    );
    const dimEvents = ir.events.filter(
      (e) => !e.is_rest && e.expected_dynamic.ramp === 'dim'
    );
    expect(crescEvents.length).toBeGreaterThanOrEqual(2);
    expect(dimEvents.length).toBeGreaterThanOrEqual(2);
    expect(crescEvents[0].expected_dynamic.ramp_target_norm).not.toBeNull();
    expect(dimEvents[0].expected_dynamic.ramp_target_norm).not.toBeNull();

    const allArticulations = new Set(ir.events.flatMap((e) => e.articulations));
    for (const art of [
      'staccato',
      'staccatissimo',
      'tenuto',
      'legato',
      'accent',
      'marcato',
      'flam',
      'tremolo',
    ] as const) {
      expect(allArticulations.has(art), art).toBe(true);
    }

    // Specific event mappings & pitch extraction
    const byId = new Map(ir.events.map((e) => [e.xml_id, e]));
    expect(byId.get('d1_n1')?.articulations).toContain('staccato');
    expect(byId.get('d1_n1')?.pitch).toEqual({
      step: 'C',
      alter: 0,
      octave: 4,
      midi: 60,
    });
    expect(byId.get('d1_n2')?.articulations).toContain('staccatissimo');
    expect(byId.get('d1_n3')?.articulations).toContain('tenuto');
    expect(byId.get('d1_n4')?.articulations).toContain('accent');
    expect(byId.get('d3_n1')?.articulations).toContain('marcato');
    expect(byId.get('d3_n2')?.articulations).toContain('legato');
    expect(byId.get('d3_n3')?.articulations).toContain('legato');
    expect(byId.get('d3_n4')?.expected_dynamic.level).toBe('sfz');
    expect(byId.get('d4_n1')?.pitch).toEqual({
      step: 'G',
      alter: 0,
      octave: 5,
      midi: 79,
    });

    const grace = byId.get('d5_g1');
    const flamMain = byId.get('d5_n1');
    expect(grace?.is_grace).toBe(true);
    expect(grace?.duration_rational).toEqual([0, 1]);
    expect(flamMain?.articulations).toContain('flam');
    expect(byId.get('d5_r1')?.pitch).toBeNull();
    expect(byId.get('d5_n2')?.articulations).toContain('tremolo');

    const graceIdx = ir.events.findIndex((e) => e.xml_id === 'd5_g1');
    const flamIdx = ir.events.findIndex((e) => e.xml_id === 'd5_n1');
    expect(graceIdx).toBeGreaterThanOrEqual(0);
    expect(graceIdx).toBeLessThan(flamIdx);
  });

  it('integrates variable BPM analytically with closed-form logarithmic formula and < 0.1 ms round-trip in 05_variable_bpm', () => {
    const ir = compileMusicXML(loadFixture('05_variable_bpm.musicxml'));

    const linearSegments = ir.tempo_map.filter((s) => s.curve === 'linear');
    expect(linearSegments.length).toBeGreaterThanOrEqual(2);

    const accelSeg = linearSegments.find(
      (s) => s.bpm_end > s.bpm_start && s.bpm_start === 90 && s.bpm_end === 130
    );
    const ritSeg = linearSegments.find(
      (s) => s.bpm_end < s.bpm_start && s.bpm_start === 72 && s.bpm_end === 54
    );
    expect(accelSeg).toBeDefined();
    expect(ritSeg).toBeDefined();

    // Closed-form exact check on every linear segment: Δt = (60000 * Δq / ΔB) * ln(B1 / B0)
    for (const seg of linearSegments) {
      const q0 = rToFloat(seg.q_start);
      const q1 = rToFloat(seg.q_end);
      const dq = q1 - q0;
      const dB = seg.bpm_end - seg.bpm_start;
      expect(dq).toBeGreaterThan(0);
      expect(dB).not.toBe(0);

      const expectedDeltaMs =
        ((60000 * dq) / dB) * Math.log(seg.bpm_end / seg.bpm_start);
      const actualDeltaMs =
        beat_to_ms(ir.tempo_map, q1) - beat_to_ms(ir.tempo_map, q0);
      expect(Math.abs(actualDeltaMs - expectedDeltaMs)).toBeLessThan(0.01);

      // Midpoint check
      const qMid = (q0 + q1) / 2;
      const bMid = (seg.bpm_start + seg.bpm_end) / 2;
      const expectedMidDeltaMs =
        ((60000 * (qMid - q0)) / (bMid - seg.bpm_start)) *
        Math.log(bMid / seg.bpm_start);
      const actualMidDeltaMs =
        beat_to_ms(ir.tempo_map, qMid) - beat_to_ms(ir.tempo_map, q0);
      expect(Math.abs(actualMidDeltaMs - expectedMidDeltaMs)).toBeLessThan(0.01);
    }

    // Fermata segment and event check
    const fermataSeg = ir.tempo_map.find((s) => s.curve === 'fermata');
    expect(fermataSeg).toBeDefined();
    const fermataEvent = ir.events.find((e) => e.xml_id === 'v3_n3');
    expect(fermataEvent?.articulations).toContain('fermata');
    // Half note (2 quarters) at 130 BPM doubled by fermata => 2 * (120000 / 130)
    expect(fermataEvent!.release_ms - fermataEvent!.onset_ms).toBeCloseTo(
      (2 * 120000) / 130,
      1
    );

    // Subito 72 step segment check
    const subitoSeg = ir.tempo_map.find(
      (s) => s.curve === 'step' && s.bpm_start === 72 && s.bpm_end === 72
    );
    expect(subitoSeg).toBeDefined();

    // Round-trip beat_to_ms <-> ms_to_beat across the entire piece (< 0.1 ms error)
    const totalBeats = rToFloat(ir.total_beats_rational);
    for (let q = 0; q <= totalBeats; q += 0.25) {
      const ms = beat_to_ms(ir.tempo_map, q);
      const backBeat = ms_to_beat(ir.tempo_map, ms);
      const backMs = beat_to_ms(ir.tempo_map, backBeat);
      expect(Math.abs(backMs - ms)).toBeLessThan(0.1);
    }

    // Verify contiguous tempo segments using exact rationals
    for (let i = 1; i < ir.tempo_map.length; i++) {
      expect(rEquals(ir.tempo_map[i].q_start, ir.tempo_map[i - 1].q_end)).toBe(
        true
      );
    }
  });
});
