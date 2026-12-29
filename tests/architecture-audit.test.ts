import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import {
  compileMusicXML,
  gcd,
  type Rational,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';

const ROOT_DIR = resolve(__dirname, '..');
const FIXTURES_DIR = resolve(__dirname, 'fixtures');
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);

const VALID_CURVES = new Set(['step', 'linear', 'fermata']);
const VALID_ACCENTS = new Set(['strong', 'medium', 'weak']);
const VALID_DYNAMIC_LEVELS = new Set([
  'ppp',
  'pp',
  'p',
  'mp',
  'mf',
  'f',
  'ff',
  'fff',
  'fp',
  'sfz',
]);
const VALID_RAMPS = new Set(['cresc', 'dim', 'none']);
const VALID_ARTICULATIONS = new Set([
  'staccato',
  'staccatissimo',
  'tenuto',
  'legato',
  'accent',
  'marcato',
  'fermata',
  'flam',
  'tremolo',
]);
const VALID_STEPS = new Set(['C', 'D', 'E', 'F', 'G', 'A', 'B']);

const ALLOWED_TOP_KEYS = new Set([
  'schema_version',
  'metadata',
  'tempo_map',
  'meter_map',
  'events',
  'total_duration_ms',
  'total_beats_rational',
  'normalized_musicxml',
  'rehearsal_marks',
  'navigation_map',
  'voices',
  'has_melodic_pitch',
  'parts_metadata',
  'selected_part_id',
  'key_fifths',
  'transpose',
]);
const ALLOWED_EVENT_KEYS = new Set([
  'id',
  'xml_id',
  'tied_xml_ids',
  'voice',
  'measure',
  'unrolled_measure',
  'is_rest',
  'is_grace',
  'onset_rational',
  'duration_rational',
  'onset_ms',
  'release_ms',
  'tie_merged',
  'expected_dynamic',
  'articulations',
  'pitch',
  'lyrics',
  'fingering',
]);
const VALID_NAV_TYPES = new Set([
  'segno',
  'coda',
  'to_coda',
  'fine',
  'dc',
  'dc_al_fine',
  'dc_al_coda',
  'ds',
  'ds_al_fine',
  'ds_al_coda',
]);

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (CODE_EXTS.has(extname(full))) {
      results.push(full);
    }
  }
  return results;
}

function stripComments(source: string): string {
  // Remove block comments and single-line comments while preserving line count
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function assertReducedRational(r: Rational, label: string): void {
  expect(Array.isArray(r), `${label} must be array`).toBe(true);
  expect(r.length, `${label} must have length 2`).toBe(2);
  const [num, den] = r;
  expect(Number.isInteger(num), `${label} num integer`).toBe(true);
  expect(Number.isInteger(den), `${label} den integer`).toBe(true);
  expect(den, `${label} den >= 1`).toBeGreaterThanOrEqual(1);
  expect(gcd(Math.abs(num), den), `${label} reduced (${num}/${den})`).toBe(1);
}

describe('architecture-audit — RhythmAcademy Rules & Schema v1.0/v1.1', () => {
  it('ensures VerovioRenderer.tsx does NOT contain seenXmlIds (repeat cursor fix)', () => {
    const rendererPath = resolve(ROOT_DIR, 'src/verovio/VerovioRenderer.tsx');
    expect(existsSync(rendererPath)).toBe(true);
    const code = stripComments(readFileSync(rendererPath, 'utf8'));
    expect(code).not.toContain('seenXmlIds');
  });

  it('forbids setInterval( in packages/, src/, and public/ runtime code', () => {
    const files = [
      ...walkFiles(resolve(ROOT_DIR, 'packages')),
      ...walkFiles(resolve(ROOT_DIR, 'src')),
      ...walkFiles(resolve(ROOT_DIR, 'public')),
    ];
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (/\bsetInterval\s*\(/.test(code)) {
        violations.push(file);
      }
    }
    expect(violations, `Forbidden setInterval found in: ${violations.join(', ')}`).toEqual([]);
  });

  it('forbids regex-based XML tag parsing inside packages/score-compiler/', () => {
    const files = walkFiles(resolve(ROOT_DIR, 'packages/score-compiler/src'));
    expect(files.length).toBeGreaterThan(0);

    const xmlTagRegexPatterns = [
      /\/<\\?\/?[a-zA-Z]/, // regex literal matching XML open/close tag e.g. /<note/, /<\/measure>/
      /new\s+RegExp\s*\([^)]*<\\?\/?[a-zA-Z]/, // dynamic RegExp matching XML tag
    ];

    const violations: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const pattern of xmlTagRegexPatterns) {
        if (pattern.test(code)) {
          violations.push(`${file} matched ${pattern}`);
        }
      }
    }
    expect(violations, `Regex XML tag parsing found: ${violations.join('; ')}`).toEqual([]);
  });

  it('ensures all 5 fixtures are valid MusicXML 4.0 with explicit unique <note id="..."> attributes', () => {
    const fixtureNames = readdirSync(FIXTURES_DIR).filter((f) =>
      f.endsWith('.musicxml')
    );
    expect(fixtureNames.length).toBeGreaterThanOrEqual(5);

    for (const name of fixtureNames) {
      const xml = readFileSync(resolve(FIXTURES_DIR, name), 'utf8');
      const errors: string[] = [];
      const doc = new DOMParser({
        errorHandler: {
          warning: () => {},
          error: (msg) => errors.push(String(msg)),
          fatalError: (msg) => errors.push(String(msg)),
        },
      }).parseFromString(xml, 'text/xml');

      expect(errors, `${name} XML errors`).toEqual([]);
      const root = doc.documentElement;
      expect(root.tagName, name).toBe('score-partwise');
      expect(root.getAttribute('version'), name).toBe('4.0');

      const notes = doc.getElementsByTagName('note');
      expect(notes.length, name).toBeGreaterThan(0);
      const ids = new Set<string>();
      for (let i = 0; i < notes.length; i++) {
        const id = notes[i].getAttribute('id') ?? '';
        expect(id, `${name} note[${i}] missing id`).toBeTruthy();
        expect(ids.has(id), `${name} duplicate id ${id}`).toBe(false);
        ids.add(id);
      }
    }
  });

  it('validates every compiled Golden Score strictly against docs/score_ir_schema.json rules', () => {
    const fixtureNames = readdirSync(FIXTURES_DIR)
      .filter((f) => f.endsWith('.musicxml'))
      .sort();
    expect(fixtureNames.length).toBe(5);

    for (const name of fixtureNames) {
      const xml = readFileSync(resolve(FIXTURES_DIR, name), 'utf8');
      const ir: ScoreIR = compileMusicXML(xml);

      expect(['1.0', '1.1'], name).toContain(ir.schema_version);
      for (const key of Object.keys(ir)) {
        expect(ALLOWED_TOP_KEYS.has(key), `${name}: unexpected key ${key}`).toBe(
          true
        );
      }

      // optional v1.1 top-level fields
      if (ir.rehearsal_marks !== undefined) {
        expect(Array.isArray(ir.rehearsal_marks), `${name}.rehearsal_marks`).toBe(true);
        for (let i = 0; i < ir.rehearsal_marks.length; i++) {
          const rm = ir.rehearsal_marks[i];
          expect(rm.measure).toBeGreaterThanOrEqual(0);
          expect(rm.unrolled_measure).toBeGreaterThanOrEqual(0);
          assertReducedRational(rm.q_position, `${name}.rehearsal_marks[${i}].q_position`);
          expect(rm.time_ms).toBeGreaterThanOrEqual(0);
          expect(rm.label.length).toBeGreaterThan(0);
        }
      }
      if (ir.navigation_map !== undefined) {
        expect(Array.isArray(ir.navigation_map), `${name}.navigation_map`).toBe(true);
        for (const nav of ir.navigation_map) {
          expect(VALID_NAV_TYPES.has(nav.type), `${name}.nav=${nav.type}`).toBe(true);
          expect(nav.measure).toBeGreaterThanOrEqual(0);
          expect(typeof nav.label).toBe('string');
        }
      }
      if (ir.voices !== undefined) {
        expect(Array.isArray(ir.voices), `${name}.voices`).toBe(true);
        expect(ir.voices.every((v) => typeof v === 'string' && v.length > 0)).toBe(true);
      }
      if (ir.has_melodic_pitch !== undefined) {
        expect(typeof ir.has_melodic_pitch, `${name}.has_melodic_pitch`).toBe('boolean');
      }
      if (ir.parts_metadata !== undefined) {
        expect(Array.isArray(ir.parts_metadata), `${name}.parts_metadata`).toBe(true);
        for (const pm of ir.parts_metadata) {
          expect(typeof pm.id).toBe('string');
          expect(pm.id.length).toBeGreaterThan(0);
          expect(typeof pm.name).toBe('string');
          expect(Number.isInteger(pm.index) && pm.index >= 0).toBe(true);
        }
      }
      if (ir.selected_part_id !== undefined) {
        expect(typeof ir.selected_part_id, `${name}.selected_part_id`).toBe('string');
        expect(ir.selected_part_id.length).toBeGreaterThan(0);
      }
      if (ir.key_fifths !== undefined) {
        expect(Number.isInteger(ir.key_fifths), `${name}.key_fifths`).toBe(true);
      }
      if (ir.transpose !== undefined) {
        expect(
          ir.transpose.diatonic === null || Number.isInteger(ir.transpose.diatonic),
          `${name}.transpose.diatonic`
        ).toBe(true);
        expect(Number.isInteger(ir.transpose.chromatic), `${name}.transpose.chromatic`).toBe(true);
        expect(Number.isInteger(ir.transpose.octave_change), `${name}.transpose.octave_change`).toBe(true);
        expect(Number.isInteger(ir.transpose.semitones), `${name}.transpose.semitones`).toBe(true);
      }

      // metadata
      expect(typeof ir.metadata.title).toBe('string');
      expect(typeof ir.metadata.composer).toBe('string');
      expect(ir.metadata.initial_bpm).toBeGreaterThan(0);
      expect(ir.metadata.initial_meter.numerator).toBeGreaterThanOrEqual(1);
      expect(ir.metadata.initial_meter.denominator).toBeGreaterThanOrEqual(1);
      assertReducedRational(ir.metadata.pickup_beats, `${name}.pickup_beats`);
      assertReducedRational(
        ir.total_beats_rational,
        `${name}.total_beats_rational`
      );
      expect(ir.total_duration_ms).toBeGreaterThanOrEqual(0);

      // tempo_map
      expect(ir.tempo_map.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < ir.tempo_map.length; i++) {
        const seg = ir.tempo_map[i];
        assertReducedRational(seg.q_start, `${name}.tempo_map[${i}].q_start`);
        assertReducedRational(seg.q_end, `${name}.tempo_map[${i}].q_end`);
        expect(seg.bpm_start).toBeGreaterThan(0);
        expect(seg.bpm_end).toBeGreaterThan(0);
        expect(VALID_CURVES.has(seg.curve)).toBe(true);
        if (i > 0) {
          expect(seg.q_start).toEqual(ir.tempo_map[i - 1].q_end);
        }
      }

      // meter_map
      expect(ir.meter_map.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < ir.meter_map.length; i++) {
        const m = ir.meter_map[i];
        assertReducedRational(m.q_start, `${name}.meter_map[${i}].q_start`);
        expect(m.measure).toBeGreaterThanOrEqual(0);
        expect(m.numerator).toBeGreaterThanOrEqual(1);
        expect(m.denominator).toBeGreaterThanOrEqual(1);
        expect(m.grouping.length).toBeGreaterThanOrEqual(1);
        expect(m.grouping.every((g) => Number.isInteger(g) && g >= 1)).toBe(
          true
        );
        expect(m.accent_pattern.length).toBeGreaterThanOrEqual(1);
        expect(m.accent_pattern.every((a) => VALID_ACCENTS.has(a))).toBe(true);
      }

      // events
      let prevOnsetFloat = -Infinity;
      for (let i = 0; i < ir.events.length; i++) {
        const ev = ir.events[i];
        const label = `${name}.events[${i}](${ev.xml_id})`;

        for (const key of Object.keys(ev)) {
          expect(ALLOWED_EVENT_KEYS.has(key), `${label}: extra key ${key}`).toBe(
            true
          );
        }

        expect(ev.id.length, label).toBeGreaterThan(0);
        expect(ev.xml_id.length, label).toBeGreaterThan(0);
        expect(ev.voice.length, label).toBeGreaterThan(0);
        expect(Number.isInteger(ev.measure) && ev.measure >= 0, label).toBe(true);
        expect(
          Number.isInteger(ev.unrolled_measure) && ev.unrolled_measure >= 0,
          label
        ).toBe(true);
        expect(typeof ev.is_rest, label).toBe('boolean');
        expect(typeof ev.is_grace, label).toBe('boolean');
        expect(typeof ev.tie_merged, label).toBe('boolean');

        assertReducedRational(ev.onset_rational, `${label}.onset_rational`);
        assertReducedRational(
          ev.duration_rational,
          `${label}.duration_rational`
        );

        const onsetFloat = ev.onset_rational[0] / ev.onset_rational[1];
        expect(onsetFloat, `${label} chronological`).toBeGreaterThanOrEqual(
          prevOnsetFloat - 1e-12
        );
        prevOnsetFloat = onsetFloat;

        expect(ev.onset_ms, label).toBeGreaterThanOrEqual(0);
        expect(ev.release_ms, label).toBeGreaterThanOrEqual(ev.onset_ms);

        // expected_dynamic
        expect(VALID_DYNAMIC_LEVELS.has(ev.expected_dynamic.level), label).toBe(
          true
        );
        expect(ev.expected_dynamic.norm, label).toBeGreaterThanOrEqual(0);
        expect(ev.expected_dynamic.norm, label).toBeLessThanOrEqual(1);
        expect(VALID_RAMPS.has(ev.expected_dynamic.ramp), label).toBe(true);
        if (ev.expected_dynamic.ramp_target_norm !== null) {
          expect(
            ev.expected_dynamic.ramp_target_norm,
            label
          ).toBeGreaterThanOrEqual(0);
          expect(
            ev.expected_dynamic.ramp_target_norm,
            label
          ).toBeLessThanOrEqual(1);
        }

        // articulations
        for (const art of ev.articulations) {
          expect(VALID_ARTICULATIONS.has(art), `${label} art=${art}`).toBe(true);
        }

        // pitch must ALWAYS be present (object or null)
        expect('pitch' in ev, `${label} missing pitch field`).toBe(true);
        if (ev.pitch !== null) {
          expect(VALID_STEPS.has(ev.pitch.step), label).toBe(true);
          expect(typeof ev.pitch.alter, label).toBe('number');
          expect(Number.isInteger(ev.pitch.octave), label).toBe(true);
          expect(
            Number.isInteger(ev.pitch.midi) &&
              ev.pitch.midi >= 0 &&
              ev.pitch.midi <= 127,
            label
          ).toBe(true);
        }

        // optional v1.1 event fields
        if (ev.lyrics !== undefined) {
          expect(Array.isArray(ev.lyrics), `${label}.lyrics`).toBe(true);
          expect(ev.lyrics.every((l) => typeof l === 'string')).toBe(true);
        }
        if (ev.fingering !== undefined && ev.fingering !== null) {
          expect(typeof ev.fingering, `${label}.fingering`).toBe('string');
        }
      }
    }
  });
});
