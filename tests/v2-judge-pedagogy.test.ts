import { describe, expect, it } from 'vitest';
import {
  compileMusicXML,
  type ScoreEvent,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  evaluatePerformance,
  evaluateWaitStep,
  type UserInputEvent,
} from '@rhythm-academy/judge-core';

const EIGHT_QUARTERS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Steady Quarters</work-title></work>
  <part-list><score-part id="P1"><part-name>Test</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="q1"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q2"><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q3"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q4"><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note id="q5"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q6"><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q7"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="q8"><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const EIGHTHS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Eighth Subdivision</work-title></work>
  <part-list><score-part id="P1"><part-name>Test</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="200"/></direction>
      <note id="e1"><unpitched/><duration>1</duration><voice>1</voice><type>eighth</type></note>
      <note id="e2"><unpitched/><duration>1</duration><voice>1</voice><type>eighth</type></note>
      <note id="e3"><unpitched/><duration>1</duration><voice>1</voice><type>eighth</type></note>
      <note id="e4"><unpitched/><duration>1</duration><voice>1</voice><type>eighth</type></note>
      <note id="e5"><unpitched/><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="e6"><unpitched/><duration>2</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

const TWO_VOICES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Two Voices</work-title></work>
  <part-list><score-part id="P1"><part-name>Hands</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="v1_1"><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="v1_2"><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="v1_3"><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="v1_4"><pitch><step>F</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <backup><duration>8</duration></backup>
      <note id="v2_1"><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>half</type></note>
      <note id="v2_2"><pitch><step>G</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>half</type></note>
    </measure>
  </part>
</score-partwise>`;

function makeInputsFromScore(
  score: ScoreIR,
  opts: {
    shiftMs?: number;
    voice?: string;
    includePitch?: boolean;
    centsOffsetFor?: (ev: ScoreEvent) => number;
    midiOverrideFor?: (ev: ScoreEvent) => number | undefined;
  } = {}
): UserInputEvent[] {
  const shift = opts.shiftMs ?? 0;
  const out: UserInputEvent[] = [];
  for (const ev of score.events) {
    if (ev.is_rest || ev.is_grace) continue;
    const dur = Math.max(40, ev.release_ms - ev.onset_ms);
    const onset = ev.onset_ms + shift;
    const release = onset + dur * 0.85;
    const centsOff = opts.centsOffsetFor?.(ev) ?? 0;
    const baseMidi = opts.midiOverrideFor?.(ev) ?? ev.pitch?.midi;
    const freqHz =
      opts.includePitch && baseMidi !== undefined
        ? 440 * Math.pow(2, (baseMidi - 69 + centsOff / 100) / 12)
        : undefined;

    out.push({
      timestamp_ms: onset,
      type: 'onset',
      velocity_norm: 0.7,
      voice: opts.voice ?? ev.voice,
      midi_note: opts.includePitch ? baseMidi : undefined,
      pitch_hz: freqHz,
      pitch_cents_off: opts.includePitch ? centsOff : undefined,
      source: 'midi',
    });
    out.push({
      timestamp_ms: release,
      type: 'release',
      velocity_norm: 0,
      voice: opts.voice ?? ev.voice,
      midi_note: opts.includePitch ? baseMidi : undefined,
      source: 'midi',
    });
  }
  return out.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
}

describe('judge-core v2 — Pedagogy, Structural Errors, Two-Hand, Wait Mode & Pitch', () => {
  it('awards centered_score >= 95 with 0 structural errors and calibration diagnostic for constant +22 ms shift', () => {
    const score = compileMusicXML(EIGHT_QUARTERS_XML);
    const inputs = makeInputsFromScore(score, { shiftMs: 22 });

    const report = evaluatePerformance(score, inputs, {
      profile: 'Conservatorio',
      evaluateDynamics: false,
    });

    expect(report.mean_offset_ms).toBeCloseTo(22, 1);
    expect(report.centered_score).toBeGreaterThanOrEqual(95);
    expect(report.total_score).toBeLessThan(report.centered_score);
    expect(report.structural_errors).toHaveLength(0);
    expect(report.error_counts.pitch).toBe(0);
    expect(report.pitch_summary).toBeNull();
    expect(report.diagnostic_summary.toLowerCase()).toMatch(/sesgo|calibr/);
  });

  it('distinguishes structural subdivision_stretched (2x IOI) from constant +30 ms global bias', () => {
    const score = compileMusicXML(EIGHTHS_XML);

    // Case A: global +30 ms shift -> NO structural errors
    const shifted = evaluatePerformance(score, makeInputsFromScore(score, { shiftMs: 30 }), {
      profile: 'Académico',
      evaluateDynamics: false,
    });
    expect(shifted.structural_errors).toHaveLength(0);

    // Case B: two matched eighths (150 ms IOI at 200 BPM) stretched to quarter-note IOI (300 ms -> 2x)
    const nonRest = score.events.filter((e) => !e.is_rest);
    const stretchedInputs: UserInputEvent[] = [
      { timestamp_ms: -80, type: 'onset', velocity_norm: 0.7, source: 'keyboard' },
      { timestamp_ms: 20, type: 'release', velocity_norm: 0, source: 'keyboard' },
      { timestamp_ms: 220, type: 'onset', velocity_norm: 0.7, source: 'keyboard' }, // 300 ms IOI (2.0x of 150 ms)
      { timestamp_ms: 300, type: 'release', velocity_norm: 0, source: 'keyboard' },
    ];
    for (let i = 2; i < nonRest.length; i++) {
      stretchedInputs.push({
        timestamp_ms: nonRest[i].onset_ms + 70,
        type: 'onset',
        velocity_norm: 0.7,
        source: 'keyboard',
      });
      stretchedInputs.push({
        timestamp_ms: nonRest[i].release_ms,
        type: 'release',
        velocity_norm: 0,
        source: 'keyboard',
      });
    }

    const stretched = evaluatePerformance(score, stretchedInputs, {
      profile: 'Académico',
      evaluateDynamics: false,
    });
    expect(
      stretched.structural_errors.some((e) => e.type === 'subdivision_stretched')
    ).toBe(true);
  });

  it('evaluates two independent voices cleanly and populates voice_breakdown', () => {
    const score = compileMusicXML(TWO_VOICES_XML);
    const v1Events = score.events.filter((e) => e.voice === '1');
    const v2Events = score.events.filter((e) => e.voice === '2');

    const inputs: UserInputEvent[] = [];
    for (const ev of v1Events) {
      inputs.push({
        timestamp_ms: ev.onset_ms,
        type: 'onset',
        velocity_norm: 0.7,
        voice: '1',
        source: 'keyboard',
      });
      inputs.push({
        timestamp_ms: ev.release_ms - 30,
        type: 'release',
        velocity_norm: 0,
        voice: '1',
        source: 'keyboard',
      });
    }
    for (const ev of v2Events) {
      inputs.push({
        timestamp_ms: ev.onset_ms + 30,
        type: 'onset',
        velocity_norm: 0.7,
        voice: '2',
        source: 'keyboard',
      });
      inputs.push({
        timestamp_ms: ev.release_ms - 30,
        type: 'release',
        velocity_norm: 0,
        voice: '2',
        source: 'keyboard',
      });
    }
    inputs.sort((a, b) => a.timestamp_ms - b.timestamp_ms);

    const report = evaluatePerformance(score, inputs, {
      profile: 'Conservatorio',
      evaluateDynamics: false,
      twoHandMode: true,
    });

    expect(report.voice_breakdown['1']).toBeDefined();
    expect(report.voice_breakdown['2']).toBeDefined();
    expect(report.voice_breakdown['1'].total_events).toBe(4);
    expect(report.voice_breakdown['2'].total_events).toBe(2);
    expect(report.voice_breakdown['1'].score).toBe(100);
    expect(report.voice_breakdown['2'].mean_offset_ms).toBeCloseTo(30, 1);
    expect(report.voice_breakdown['2'].score).toBeLessThan(report.voice_breakdown['1'].score);
  });

  it('validates Wait Mode steps for voice and pitch matching via evaluateWaitStep', () => {
    const score = compileMusicXML(TWO_VOICES_XML);
    const v1First = score.events.find((e) => e.xml_id === 'v1_1')!; // C5 = 72, voice 1

    const okStep = evaluateWaitStep(
      v1First,
      { timestamp_ms: 100, type: 'onset', velocity_norm: 0.7, voice: '1', midi_note: 72 },
      { twoHandMode: true, evaluatePitch: true }
    );
    expect(okStep.passed).toBe(true);
    expect(okStep.reason).toBe('ok');

    const wrongVoice = evaluateWaitStep(
      v1First,
      { timestamp_ms: 100, type: 'onset', velocity_norm: 0.7, voice: '2', midi_note: 72 },
      { twoHandMode: true, evaluatePitch: true }
    );
    expect(wrongVoice.passed).toBe(false);
    expect(wrongVoice.reason).toBe('wrong_voice');

    const wrongPitch = evaluateWaitStep(
      v1First,
      { timestamp_ms: 100, type: 'onset', velocity_norm: 0.7, voice: '1', midi_note: 74 },
      { twoHandMode: true, evaluatePitch: true }
    );
    expect(wrongPitch.passed).toBe(false);
    expect(wrongPitch.reason).toBe('wrong_pitch');

    const nonOnset = evaluateWaitStep(
      v1First,
      { timestamp_ms: 100, type: 'release', velocity_norm: 0, voice: '1', midi_note: 72 },
      { twoHandMode: true, evaluatePitch: true }
    );
    expect(nonOnset.passed).toBe(false);
    expect(nonOnset.reason).toBe('not_onset');
  });

  it('evaluates joint melodic pitch (±15 cents pass, +80 cents or wrong semitone fails pitch) and populates pitch_summary', () => {
    const score = compileMusicXML(EIGHT_QUARTERS_XML);

    const mixedPitchInputs = makeInputsFromScore(score, {
      includePitch: true,
      centsOffsetFor: (ev) => {
        if (ev.xml_id === 'q1') return 15; // pass
        if (ev.xml_id === 'q2') return -15; // pass
        if (ev.xml_id === 'q3') return 80; // fail intonation
        return 0;
      },
      midiOverrideFor: (ev) => {
        if (ev.xml_id === 'q4' && ev.pitch) return ev.pitch.midi + 1; // wrong semitone
        return undefined;
      },
    });

    const report = evaluatePerformance(score, mixedPitchInputs, {
      profile: 'Académico',
      evaluateDynamics: false,
      evaluatePitch: true,
    });

    const j1 = report.events.find((e) => e.xml_id === 'q1');
    const j2 = report.events.find((e) => e.xml_id === 'q2');
    const j3 = report.events.find((e) => e.xml_id === 'q3');
    const j4 = report.events.find((e) => e.xml_id === 'q4');

    expect(j1?.pitch_passed).toBe(true);
    expect(j2?.pitch_passed).toBe(true);
    expect(j3?.pitch_passed).toBe(false);
    expect(j3?.errors).toContain('pitch');
    expect(j4?.pitch_passed).toBe(false);
    expect(j4?.errors).toContain('pitch');

    expect(report.error_counts.pitch).toBe(2);
    expect(report.pitch_summary).not.toBeNull();
    expect(report.pitch_summary!.evaluated_events).toBe(8);
    expect(report.pitch_summary!.pitch_hit_events).toBe(6);
    expect(report.pitch_summary!.pitch_accuracy_pct).toBeCloseTo(75, 1);
  });
});
