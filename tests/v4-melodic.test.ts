import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  compileMXL,
  compileMusicXML,
} from '@rhythm-academy/score-compiler';
import {
  evaluatePerformance,
  evaluateWaitStep,
  type UserInputEvent,
} from '@rhythm-academy/judge-core';
import { detectMelodicEventsFromBuffer } from '../src/engine/dsp/yinPitch';
import { getMidiForPianoKeyCode } from '../src/components/VirtualPianoKeyboard';

const TWO_PART_CLARINET_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Dúo Flauta y Clarinete en Sib</work-title></work>
  <part-list>
    <score-part id="P1">
      <part-name>Flauta en Do</part-name>
    </score-part>
    <score-part id="P2">
      <part-name>Clarinete en Sib</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="fl_1"><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="fl_2"><pitch><step>D</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="fl_3"><pitch><step>E</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="fl_4"><pitch><step>F</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>2</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
        <transpose>
          <chromatic>-2</chromatic>
        </transpose>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="cl_1"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="cl_2"><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="cl_3"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="cl_4"><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const OCTAVE_CHANGE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Guitarra Transposición de Octava</work-title></work>
  <part-list>
    <score-part id="G1"><part-name>Guitarra</part-name></score-part>
  </part-list>
  <part id="G1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>2</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
        <transpose>
          <diatonic>0</diatonic>
          <chromatic>0</chromatic>
          <octave-change>-1</octave-change>
        </transpose>
      </attributes>
      <direction><sound tempo="100"/></direction>
      <note id="gt_1"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="gt_2"><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const LEGATO_A4_C5_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Legato A4-C5</work-title></work>
  <part-list><score-part id="P1"><part-name>Voz</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>2</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="150"/></direction>
      <note id="lg_1"><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="lg_2"><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const CHORD_C_MAJOR_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Acorde Do Mayor</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="ch_c"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <note id="ch_e"><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
      <note id="ch_g"><chord/><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

const SINGLE_C4_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Do Central</work-title></work>
  <part-list><score-part id="P1"><part-name>Voz</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>2</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="oc_1"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="oc_2"><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

function packMxl(xml: string): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`;
  return zipSync({
    'META-INF/container.xml': strToU8(containerXml),
    'score.musicxml': strToU8(xml),
  });
}

function makeContinuousLegatoWave(
  sampleRate: number,
  segments: Array<{ freqHz: number; durationMs: number; amp?: number }>
): Float32Array {
  const totalSamples = segments.reduce(
    (acc, seg) => acc + Math.round((sampleRate * seg.durationMs) / 1000),
    0
  );
  const out = new Float32Array(totalSamples);
  let phase = 0;
  let cursor = 0;
  for (const seg of segments) {
    const len = Math.round((sampleRate * seg.durationMs) / 1000);
    const amp = seg.amp ?? 0.45;
    const phaseInc = (2 * Math.PI * seg.freqHz) / sampleRate;
    for (let i = 0; i < len && cursor < totalSamples; i++) {
      out[cursor++] = Math.sin(phase) * amp;
      phase += phaseInc;
    }
  }
  return out;
}

describe('v4.0 — Real Melodic Engine', () => {
  it('compiles 2-part MusicXML/MXL, extracts key fifths, and transposes Bb Clarinet (<chromatic>-2</chromatic>)', () => {
    const irP1 = compileMusicXML(TWO_PART_CLARINET_XML);
    expect(irP1.parts_metadata).toEqual([
      { id: 'P1', name: 'Flauta en Do', index: 0 },
      { id: 'P2', name: 'Clarinete en Sib', index: 1 },
    ]);
    expect(irP1.selected_part_id).toBe('P1');
    expect(irP1.key_fifths).toBe(0);
    expect(irP1.transpose?.chromatic).toBe(0);
    expect(irP1.events.map((e) => e.pitch?.midi)).toEqual([72, 74, 76, 77]);

    // Select Bb Clarinet by partIndex
    const irP2ByIndex = compileMusicXML(TWO_PART_CLARINET_XML, { partIndex: 1 });
    expect(irP2ByIndex.selected_part_id).toBe('P2');
    expect(irP2ByIndex.key_fifths).toBe(2);
    expect(irP2ByIndex.transpose).toEqual({
      diatonic: null,
      chromatic: -2,
      octave_change: 0,
      semitones: -2,
    });
    // Written C4 (60), D4 (62), E4 (64), F#4 (66) -> Sounding Bb3 (58), C4 (60), D4 (62), E4 (64)
    expect(irP2ByIndex.events.map((e) => e.pitch?.midi)).toEqual([58, 60, 62, 64]);
    expect(irP2ByIndex.events[0].pitch).toEqual({
      step: 'B',
      alter: -1,
      octave: 3,
      midi: 58,
    });

    // Select Bb Clarinet by partId through .mxl
    const mxlBytes = packMxl(TWO_PART_CLARINET_XML);
    const irP2Mxl = compileMXL(mxlBytes, { partId: 'P2' });
    expect(irP2Mxl.selected_part_id).toBe('P2');
    expect(irP2Mxl.events.map((e) => e.pitch?.midi)).toEqual([58, 60, 62, 64]);

    // Un-transposed option returns written pitches
    const irP2Written = compileMusicXML(TWO_PART_CLARINET_XML, {
      partId: 'P2',
      applyTranspose: false,
    });
    expect(irP2Written.events.map((e) => e.pitch?.midi)).toEqual([60, 62, 64, 66]);

    // Octave transposition (<octave-change>-1</octave-change>)
    const irGuitar = compileMusicXML(OCTAVE_CHANGE_XML);
    expect(irGuitar.transpose?.octave_change).toBe(-1);
    expect(irGuitar.transpose?.semitones).toBe(-12);
    expect(irGuitar.events.map((e) => e.pitch?.midi)).toEqual([48, 55]);

    // Invalid partId / partIndex fail loudly
    expect(() => compileMusicXML(TWO_PART_CLARINET_XML, { partId: 'NOPE' })).toThrow();
    expect(() => compileMusicXML(TWO_PART_CLARINET_XML, { partIndex: 5 })).toThrow();

    // Retrocompatibility check: rhythmic unpitched curriculum score stays pitch: null
    const rhythmicXml = readFileSync(
      resolve(__dirname, '../assets/curriculum/L1_01_pulso_negras_corcheas.musicxml'),
      'utf8'
    );
    const rhythmicIr = compileMusicXML(rhythmicXml);
    expect(rhythmicIr.has_melodic_pitch).toBe(false);
    expect(rhythmicIr.events.every((e) => e.pitch === null)).toBe(true);
    expect(rhythmicIr.parts_metadata).toHaveLength(1);
  });

  it('detects synthetic legato pitch-driven onset (440 Hz A4 -> 523.25 Hz C5) without silence and stabilizes median cents', () => {
    const sr = 48000;
    const wave = makeContinuousLegatoWave(sr, [
      { freqHz: 440.0, durationMs: 400 },
      { freqHz: 523.25113, durationMs: 400 },
    ]);

    const detectedEvents = detectMelodicEventsFromBuffer(wave, sr, {
      ppRms: 0.015,
      ffRms: 0.25,
      startTimestampMs: 0,
    });

    const onsets = detectedEvents.filter((e) => e.type === 'onset');
    const releases = detectedEvents.filter((e) => e.type === 'release');

    expect(onsets).toHaveLength(2);
    expect(releases).toHaveLength(2);
    expect(onsets[0].midi_note).toBe(69); // A4
    expect(releases[0].midi_note).toBe(69);
    expect(onsets[1].midi_note).toBe(72); // C5
    expect(releases[1].midi_note).toBe(72);
    expect(Math.abs(onsets[0].pitch_cents_off ?? 99)).toBeLessThan(2);
    expect(Math.abs(onsets[1].pitch_cents_off ?? 99)).toBeLessThan(2);
    expect(onsets[1].timestamp_ms).toBeGreaterThanOrEqual(390);
    expect(onsets[1].timestamp_ms).toBeLessThanOrEqual(455);

    // Feed detected events directly into evaluatePerformance
    const score = compileMusicXML(LEGATO_A4_C5_XML); // 150 BPM -> quarter = 400 ms
    const report = evaluatePerformance(score, detectedEvents, {
      profile: 'Estudiante',
      evaluateDynamics: false,
      evaluatePitch: true,
    });
    expect(report.hit_events).toBe(2);
    expect(report.pitch_summary?.pitch_hit_events).toBe(2);
    expect(report.pitch_summary?.pitch_accuracy_pct).toBe(100);
    expect(report.total_score).toBe(100);

    // Median stabilization ignores initial -45 cents vocal scoop
    const scoopHz = 440.0 * Math.pow(2, -45 / 1200);
    const scoopedWave = makeContinuousLegatoWave(sr, [
      { freqHz: scoopHz, durationMs: 35 },
      { freqHz: 440.0, durationMs: 320 },
      { freqHz: 0, durationMs: 120, amp: 0 },
    ]);
    const scoopEvents = detectMelodicEventsFromBuffer(scoopedWave, sr, {
      ppRms: 0.015,
      ffRms: 0.25,
    });
    const scoopRelease = scoopEvents.find((e) => e.type === 'release');
    expect(scoopRelease).toBeDefined();
    expect(scoopRelease?.midi_note).toBe(69);
    expect(Math.abs(scoopRelease?.pitch_cents_off ?? 99)).toBeLessThan(5);
  });

  it('supports octaveAgnostic grading (C3 vs C4 = pass) in both evaluatePerformance and evaluateWaitStep', () => {
    const score = compileMusicXML(SINGLE_C4_XML);
    const inputs: UserInputEvent[] = [
      {
        timestamp_ms: 0,
        type: 'onset',
        velocity_norm: 0.75,
        midi_note: 48, // C3 instead of C4 (60)
        pitch_hz: 130.81278,
        source: 'microphone',
      },
      {
        timestamp_ms: 420,
        type: 'release',
        velocity_norm: 0,
        midi_note: 48,
        pitch_hz: 130.81278,
        source: 'microphone',
      },
      {
        timestamp_ms: 500,
        type: 'onset',
        velocity_norm: 0.75,
        midi_note: 55, // G3 instead of G4 (67)
        source: 'midi',
      },
      {
        timestamp_ms: 920,
        type: 'release',
        velocity_norm: 0,
        midi_note: 55,
        source: 'midi',
      },
    ];

    // Strict octave fails
    const strictReport = evaluatePerformance(score, inputs, {
      profile: 'Académico',
      evaluateDynamics: false,
      evaluatePitch: true,
      octaveAgnostic: false,
    });
    expect(strictReport.pitch_summary?.pitch_hit_events).toBe(0);
    expect(strictReport.error_counts.pitch).toBe(2);

    // Octave-agnostic passes with 100% pitch accuracy and 100 total score
    const freeReport = evaluatePerformance(score, inputs, {
      profile: 'Académico',
      evaluateDynamics: false,
      evaluatePitch: true,
      octaveAgnostic: true,
    });
    expect(freeReport.pitch_summary?.pitch_hit_events).toBe(2);
    expect(freeReport.pitch_summary?.pitch_accuracy_pct).toBe(100);
    expect(freeReport.error_counts.pitch).toBe(0);
    expect(freeReport.total_score).toBe(100);
    expect(freeReport.events.every((e) => e.visual_status === 'green')).toBe(true);

    // Wait mode check: C3 against C4
    const c4Event = score.events[0];
    expect(
      evaluateWaitStep(c4Event, inputs[0], {
        evaluatePitch: true,
        octaveAgnostic: false,
      }).passed
    ).toBe(false);
    expect(
      evaluateWaitStep(c4Event, inputs[0], {
        evaluatePitch: true,
        octaveAgnostic: true,
      }).passed
    ).toBe(true);
  });

  it('matches simultaneous MIDI chord C4-E4-G4 by exact midi_note before temporal proximity', () => {
    const score = compileMusicXML(CHORD_C_MAJOR_XML);
    expect(score.events.filter((e) => !e.is_rest)).toHaveLength(3);
    expect(score.events.map((e) => e.pitch?.midi)).toEqual([60, 64, 67]);

    // Arrive in reverse pitch order with human micro-spread (+3 ms, +9 ms, +14 ms)
    const chordInputs: UserInputEvent[] = [
      { timestamp_ms: 3, type: 'onset', velocity_norm: 0.78, midi_note: 67, source: 'midi' },
      { timestamp_ms: 9, type: 'onset', velocity_norm: 0.75, midi_note: 64, source: 'midi' },
      { timestamp_ms: 14, type: 'onset', velocity_norm: 0.80, midi_note: 60, source: 'midi' },
      { timestamp_ms: 1900, type: 'release', velocity_norm: 0, midi_note: 60, source: 'midi' },
      { timestamp_ms: 1910, type: 'release', velocity_norm: 0, midi_note: 64, source: 'midi' },
      { timestamp_ms: 1920, type: 'release', velocity_norm: 0, midi_note: 67, source: 'midi' },
    ];

    const report = evaluatePerformance(score, chordInputs, {
      profile: 'Conservatorio',
      evaluateDynamics: false,
      evaluatePitch: true,
    });

    expect(report.total_events).toBe(3);
    expect(report.hit_events).toBe(3);
    expect(report.error_counts.pitch).toBe(0);
    expect(report.pitch_summary?.pitch_hit_events).toBe(3);
    expect(report.pitch_summary?.pitch_accuracy_pct).toBe(100);
    expect(report.total_score).toBe(100);

    const byXmlId = new Map(report.events.map((j) => [j.xml_id, j]));
    expect(byXmlId.get('ch_c')?.actual_midi).toBe(60);
    expect(byXmlId.get('ch_c')?.timing_offset_ms).toBe(14);
    expect(byXmlId.get('ch_e')?.actual_midi).toBe(64);
    expect(byXmlId.get('ch_e')?.timing_offset_ms).toBe(9);
    expect(byXmlId.get('ch_g')?.actual_midi).toBe(67);
    expect(byXmlId.get('ch_g')?.timing_offset_ms).toBe(3);
  });

  it('maps PC keyboard keys A–K and W/E/T/Y/U to Do4–Do5 on VirtualPianoKeyboard', () => {
    expect(getMidiForPianoKeyCode('KeyA')).toBe(60); // Do4
    expect(getMidiForPianoKeyCode('KeyW')).toBe(61); // Do#4
    expect(getMidiForPianoKeyCode('KeyS')).toBe(62); // Re4
    expect(getMidiForPianoKeyCode('KeyE')).toBe(63); // Re#4
    expect(getMidiForPianoKeyCode('KeyD')).toBe(64); // Mi4
    expect(getMidiForPianoKeyCode('KeyF')).toBe(65); // Fa4
    expect(getMidiForPianoKeyCode('KeyT')).toBe(66); // Fa#4
    expect(getMidiForPianoKeyCode('KeyG')).toBe(67); // Sol4
    expect(getMidiForPianoKeyCode('KeyY')).toBe(68); // Sol#4
    expect(getMidiForPianoKeyCode('KeyH')).toBe(69); // La4
    expect(getMidiForPianoKeyCode('KeyU')).toBe(70); // La#4
    expect(getMidiForPianoKeyCode('KeyJ')).toBe(71); // Si4
    expect(getMidiForPianoKeyCode('KeyK')).toBe(72); // Do5
    expect(getMidiForPianoKeyCode('Space')).toBeNull();
    expect(getMidiForPianoKeyCode('KeyR')).toBeNull();
  });

  it('guards both Rust and Web AudioWorklet against legato flux re-triggers during continuous melodic notes', () => {
    const workletPath = resolve(__dirname, '../public/rhythm-audio-worklet.js');
    const rustPath = resolve(__dirname, '../src-tauri/src/input/mic_onset.rs');
    const workletSrc = readFileSync(workletPath, 'utf8');
    const rustSrc = readFileSync(rustPath, 'utf8');

    expect(workletSrc).toContain('const suppressLegatoFlux');
    expect(workletSrc).toContain('!suppressLegatoFlux');
    expect(rustSrc).toContain('let suppress_legato_flux');
    expect(rustSrc).toContain('&& !suppress_legato_flux');
  });
});
