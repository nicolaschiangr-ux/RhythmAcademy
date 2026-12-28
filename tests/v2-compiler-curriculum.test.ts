import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import {
  compileMusicXML,
  gcd,
  type Rational,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import type { CurriculumIndexItem } from '../src/contracts/v2Types';

const CURRICULUM_DIR = resolve(__dirname, '../assets/curriculum');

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

function assertReducedRational(r: Rational, label: string): void {
  expect(Array.isArray(r), `${label} array`).toBe(true);
  expect(r.length, `${label} len`).toBe(2);
  expect(Number.isInteger(r[0]), `${label} num`).toBe(true);
  expect(Number.isInteger(r[1]), `${label} den`).toBe(true);
  expect(r[1], `${label} den >= 1`).toBeGreaterThanOrEqual(1);
  expect(gcd(Math.abs(r[0]), r[1]), `${label} gcd`).toBe(1);
}

function unrolledMeasureSequence(ir: ScoreIR): number[] {
  return Array.from(
    new Map(ir.events.map((e) => [e.unrolled_measure, e.measure])).entries()
  )
    .sort((a, b) => a[0] - b[0])
    .map(([, srcMeasure]) => srcMeasure);
}

const DC_AL_FINE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>D.C. al Fine Test</work-title></work>
  <part-list><score-part id="P1"><part-name>Test</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="m1_n1"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
    </measure>
    <measure number="2">
      <note id="m2_n1"><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <direction><direction-type><words>Fine</words></direction-type><sound fine="yes"/></direction>
    </measure>
    <measure number="3">
      <note id="m3_n1"><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction>
    </measure>
  </part>
</score-partwise>`;

const DS_AL_CODA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>D.S. al Coda Test</work-title></work>
  <part-list><score-part id="P1"><part-name>Test</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="ds1_n1"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
    </measure>
    <measure number="2">
      <direction><direction-type><segno/></direction-type><sound segno="S"/></direction>
      <note id="ds2_n1"><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
    </measure>
    <measure number="3">
      <note id="ds3_n1"><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <direction><direction-type><words>To Coda</words></direction-type><sound tocoda="C"/></direction>
    </measure>
    <measure number="4">
      <note id="ds4_n1"><pitch><step>F</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <direction><direction-type><words>D.S. al Coda</words></direction-type><sound dalsegno="S"/></direction>
    </measure>
    <measure number="5">
      <direction><direction-type><coda/></direction-type><sound coda="C"/></direction>
      <note id="ds5_n1"><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

const PEDAGOGICAL_TWO_VOICE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Pedagogical Two-Voice</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="100"/></direction>
      <direction><direction-type><rehearsal>A</rehearsal></direction-type></direction>
      <note id="p1_v1_n1">
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>half</type>
        <notations><technical><fingering>1</fingering></technical></notations>
        <lyric number="1"><text>Do</text></lyric>
      </note>
      <note id="p1_v1_n2">
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>half</type>
        <notations><technical><fingering>3</fingering></technical></notations>
        <lyric number="1"><text>Mi</text></lyric>
      </note>
      <backup><duration>8</duration></backup>
      <note id="p1_v2_n1">
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>8</duration>
        <voice>2</voice>
        <type>whole</type>
      </note>
    </measure>
    <measure number="2">
      <direction><direction-type><rehearsal>B</rehearsal></direction-type></direction>
      <note id="p2_v1_n1">
        <pitch><step>G</step><octave>4</octave></pitch>
        <duration>8</duration>
        <voice>1</voice>
        <type>whole</type>
        <notations><technical><fingering>5</fingering></technical></notations>
        <lyric number="1"><text>Sol</text></lyric>
      </note>
      <backup><duration>8</duration></backup>
      <note id="p2_v2_n1">
        <pitch><step>G</step><octave>2</octave></pitch>
        <duration>8</duration>
        <voice>2</voice>
        <type>whole</type>
      </note>
    </measure>
  </part>
</score-partwise>`;

describe('score-compiler v2 — Navigation, Pedagogical Metadata & Curriculum', () => {
  it('unrolls D.C. al Fine exactly with unique ev.id per pass and original xml_id', () => {
    const ir = compileMusicXML(DC_AL_FINE_XML);

    expect(ir.schema_version).toBe('1.1');
    // M1 -> M2 -> M3 -> (D.C.) -> M1 -> M2 (Fine)
    expect(unrolledMeasureSequence(ir)).toEqual([1, 2, 3, 1, 2]);
    expect(ir.total_beats_rational).toEqual([20, 1]);

    const ids = ir.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    const m1Occurrences = ir.events.filter((e) => e.xml_id === 'm1_n1');
    expect(m1Occurrences).toHaveLength(2);
    expect(m1Occurrences[0].id).toBe('m1_n1');
    expect(m1Occurrences[1].id).not.toBe(m1Occurrences[0].id);
    expect(m1Occurrences[1].xml_id).toBe('m1_n1');

    const m2Occurrences = ir.events.filter((e) => e.xml_id === 'm2_n1');
    expect(m2Occurrences).toHaveLength(2);

    const m3Occurrences = ir.events.filter((e) => e.xml_id === 'm3_n1');
    expect(m3Occurrences).toHaveLength(1);

    expect(ir.navigation_map).toBeDefined();
    expect(ir.navigation_map!.some((n) => n.type === 'fine')).toBe(true);
    expect(ir.navigation_map!.some((n) => n.type === 'dc_al_fine')).toBe(true);
  });

  it('unrolls D.S. al Coda (Segno -> To Coda -> Coda) with unique ev.id and original xml_id', () => {
    const ir = compileMusicXML(DS_AL_CODA_XML);

    expect(ir.schema_version).toBe('1.1');
    // M1 -> M2 (Segno) -> M3 (To Coda) -> M4 (D.S. al Coda) -> M2 -> M3 (jump to Coda) -> M5 (Coda)
    expect(unrolledMeasureSequence(ir)).toEqual([1, 2, 3, 4, 2, 3, 5]);
    expect(ir.total_beats_rational).toEqual([28, 1]);

    const ids = ir.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    const ds2 = ir.events.filter((e) => e.xml_id === 'ds2_n1');
    expect(ds2).toHaveLength(2);
    expect(ds2[0].id).not.toBe(ds2[1].id);
    expect(ds2[1].xml_id).toBe('ds2_n1');

    expect(ir.events.filter((e) => e.xml_id === 'ds4_n1')).toHaveLength(1);
    expect(ir.events.filter((e) => e.xml_id === 'ds5_n1')).toHaveLength(1);

    const navTypes = new Set((ir.navigation_map ?? []).map((n) => n.type));
    expect(navTypes.has('segno')).toBe(true);
    expect(navTypes.has('to_coda')).toBe(true);
    expect(navTypes.has('ds_al_coda')).toBe(true);
    expect(navTypes.has('coda')).toBe(true);
  });

  it('extracts rehearsal_marks, lyrics, fingering, two voices, and has_melodic_pitch', () => {
    const ir = compileMusicXML(PEDAGOGICAL_TWO_VOICE_XML);

    expect(ir.schema_version).toBe('1.1');
    expect(ir.voices).toEqual(['1', '2']);
    expect(ir.has_melodic_pitch).toBe(true);

    expect(ir.rehearsal_marks).toBeDefined();
    expect(ir.rehearsal_marks!.map((r) => r.label)).toEqual(['A', 'B']);
    expect(ir.rehearsal_marks![0].measure).toBe(1);
    expect(ir.rehearsal_marks![1].measure).toBe(2);

    const c4 = ir.events.find((e) => e.xml_id === 'p1_v1_n1');
    const e4 = ir.events.find((e) => e.xml_id === 'p1_v1_n2');
    const g4 = ir.events.find((e) => e.xml_id === 'p2_v1_n1');

    expect(c4?.lyrics).toEqual(['Do']);
    expect(c4?.fingering).toBe('1');
    expect(e4?.lyrics).toEqual(['Mi']);
    expect(e4?.fingering).toBe('3');
    expect(g4?.lyrics).toEqual(['Sol']);
    expect(g4?.fingering).toBe('5');
  });

  it('compiles and validates all 6 curriculum scores and curriculum_index.json against ScoreIR v1.1', () => {
    const indexRaw = readFileSync(
      resolve(CURRICULUM_DIR, 'curriculum_index.json'),
      'utf8'
    );
    const indexItems: CurriculumIndexItem[] = JSON.parse(indexRaw);
    expect(indexItems).toHaveLength(6);

    for (const item of indexItems) {
      const xml = readFileSync(resolve(CURRICULUM_DIR, item.file), 'utf8');

      // Validate MusicXML 4.0 DOM well-formedness & unique note IDs
      const xmlErrors: string[] = [];
      const doc = new DOMParser({
        errorHandler: {
          warning: () => {},
          error: (msg) => xmlErrors.push(String(msg)),
          fatalError: (msg) => xmlErrors.push(String(msg)),
        },
      }).parseFromString(xml, 'text/xml');
      expect(xmlErrors, `${item.file} XML errors`).toEqual([]);
      expect(doc.documentElement.tagName, item.file).toBe('score-partwise');
      expect(doc.documentElement.getAttribute('version'), item.file).toBe('4.0');

      const ir = compileMusicXML(xml);
      expect(ir.schema_version, item.file).toBe('1.1');
      expect(ir.events.length, item.file).toBeGreaterThan(0);
      expect(ir.tempo_map.length, item.file).toBeGreaterThan(0);
      expect(ir.meter_map.length, item.file).toBeGreaterThan(0);
      expect(ir.total_duration_ms, item.file).toBeGreaterThan(0);
      assertReducedRational(ir.total_beats_rational, `${item.file}.total_beats`);
      assertReducedRational(ir.metadata.pickup_beats, `${item.file}.pickup`);

      // Unique event IDs even after repeats/D.C./D.S. unrolling
      const eventIds = ir.events.map((e) => e.id);
      expect(new Set(eventIds).size, `${item.file} unique ev.id`).toBe(eventIds.length);

      for (const nav of ir.navigation_map ?? []) {
        expect(VALID_NAV_TYPES.has(nav.type), `${item.file} nav ${nav.type}`).toBe(true);
      }

      expect(ir.voices?.length ?? 0, `${item.file} voices`).toBeGreaterThanOrEqual(1);
      if (item.voices >= 2) {
        expect(ir.voices?.length, `${item.file} multi-voice`).toBeGreaterThanOrEqual(2);
      }
      if (item.has_melodic_pitch) {
        expect(ir.has_melodic_pitch, `${item.file} melodic`).toBe(true);
      }
    }

    // Spot-check specific curricular features across the 6 scores
    const byFile = new Map(indexItems.map((i) => [i.file, i]));
    expect(byFile.has('L1_01_pulso_negras_corcheas.musicxml')).toBe(true);
    expect(byFile.has('L2_01_sincopa_ligaduras_dc.musicxml')).toBe(true);
    expect(byFile.has('L3_01_dinamicas_articulaciones.musicxml')).toBe(true);
    expect(byFile.has('L4_01_polirritmia_dos_manos.musicxml')).toBe(true);
    expect(byFile.has('L5_01_metricas_irregulares.musicxml')).toBe(true);
    expect(byFile.has('L_MEL_01_solfeo_do_mayor.musicxml')).toBe(true);

    const l1 = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L1_01_pulso_negras_corcheas.musicxml'), 'utf8')
    );
    expect(l1.events.some((e) => (e.lyrics?.length ?? 0) > 0)).toBe(true);

    const l2 = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L2_01_sincopa_ligaduras_dc.musicxml'), 'utf8')
    );
    expect(l2.navigation_map?.some((n) => n.type === 'dc_al_fine')).toBe(true);
    expect(l2.navigation_map?.some((n) => n.type === 'fine')).toBe(true);
    expect(l2.events.some((e) => e.tie_merged)).toBe(true);

    const l3 = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L3_01_dinamicas_articulaciones.musicxml'), 'utf8')
    );
    expect((l3.rehearsal_marks?.length ?? 0) >= 2).toBe(true);
    expect(l3.events.some((e) => e.fingering !== undefined && e.fingering !== null)).toBe(true);

    const l4 = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L4_01_polirritmia_dos_manos.musicxml'), 'utf8')
    );
    expect(l4.voices).toEqual(['1', '2']);

    const l5 = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L5_01_metricas_irregulares.musicxml'), 'utf8')
    );
    expect(l5.meter_map.some((m) => m.numerator === 5 && m.denominator === 8)).toBe(true);
    expect(l5.meter_map.some((m) => m.numerator === 7 && m.denominator === 8)).toBe(true);

    const mel = compileMusicXML(
      readFileSync(resolve(CURRICULUM_DIR, 'L_MEL_01_solfeo_do_mayor.musicxml'), 'utf8')
    );
    expect(mel.has_melodic_pitch).toBe(true);
    expect(mel.events.some((e) => (e.lyrics?.length ?? 0) > 0)).toBe(true);
  });
});
