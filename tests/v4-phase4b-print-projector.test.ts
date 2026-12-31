import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PedagogicalReport } from '@rhythm-academy/judge-core';
import { describe, expect, it } from 'vitest';
import {
  buildEditorialReportHTML,
  buildGradebookSummaryHTML,
} from '../src/classroom/exporters';
import { LILYPOND_SCORES } from '../src/lilypond/lilypondCatalog';
import {
  PROJECTOR_LEVEL_FILTERS,
  PROJECTOR_SHORTCUT_LEGEND,
  countScoresByProjectorFilter,
  filterLilyPondScoresByLevel,
  resolveProjectorShortcut,
} from '../src/lilypond/projectorHelpers';
import {
  DEFAULT_INSTITUTIONAL_PRINT_CONFIG,
  buildInstitutionalScorePrintHTML,
  normalizePrintConfig,
  sanitizeLilyPondSvgForPrint,
  sanitizePrintField,
} from '../src/print/institutionalPrint';

const ROOT_DIR = resolve(__dirname, '..');

function makeSampleEvent(
  eventId: string,
  measure: number,
  onsetMs: number,
  actualMs: number,
  offsetMs: number,
  centeredMs: number,
  rating: 'perfect' | 'good',
  expectedMidi: number,
  actualMidi: number
): PedagogicalReport['events'][number] {
  const pitchPassed = expectedMidi === actualMidi;
  return {
    event_id: eventId,
    xml_id: eventId,
    tied_xml_ids: [],
    voice: '1',
    measure,
    unrolled_measure: measure,
    expected_onset_ms: onsetMs,
    expected_release_ms: onsetMs + 450,
    expected_duration_ms: 450,
    actual_onset_ms: actualMs,
    actual_release_ms: actualMs + 440,
    actual_duration_ms: 440,
    timing_offset_ms: offsetMs,
    centered_offset_ms: centeredMs,
    timing_rating: rating,
    gate_ratio: 0.98,
    expected_gate_range: [0.6, 1.1],
    articulations: [],
    articulation_passed: true,
    expected_dynamic_level: 'mf',
    expected_dynamic_norm: 0.65,
    expected_ramp: 'none',
    actual_velocity_norm: 0.68,
    dynamics_passed: true,
    visual_status: rating === 'perfect' && pitchPassed ? 'green' : 'yellow',
    pitch_passed: pitchPassed,
    expected_midi: expectedMidi,
    actual_midi: actualMidi,
    pitch_offset_cents: (actualMidi - expectedMidi) * 100,
    errors: pitchPassed ? [] : ['pitch'],
  };
}

function makeSampleMelodicReport(overrides?: Partial<PedagogicalReport>): PedagogicalReport {
  return {
    profile: 'Académico',
    evaluate_dynamics: false,
    total_score: 78.5,
    centered_score: 86.0,
    total_events: 4,
    hit_events: 4,
    perfect_events: 3,
    good_events: 1,
    acceptable_events: 0,
    missed_events: 0,
    ghost_notes: [],
    mean_offset_ms: 9.2,
    std_dev_ms: 14.3,
    pure_consistency_sd_ms: 12.1,
    tendency: 'dragging',
    diagnostic_summary:
      'Buen pulso general. Precisión tonal: 3/4 (error absoluto medio 100.0 cents).',
    error_counts: {
      timing: 1,
      articulation_duration: 0,
      dynamics: 0,
      pitch: 1,
      ghost_note: 0,
    },
    structural_errors: [
      {
        event_id: 'ra_note_2',
        measure: 1,
        unrolled_measure: 1,
        type: 'subdivision_stretched',
        expected_ioi_ms: 500,
        actual_ioi_ms: 690,
        ratio: 1.38,
        description: 'Corchea estirada respecto al pulso esperado.',
      },
    ],
    pitch_summary: {
      evaluated_events: 4,
      pitch_hit_events: 3,
      pitch_accuracy_pct: 75,
      mean_cents_error: -25.0,
      abs_cents_error: 100.0,
    },
    voice_breakdown: {
      '1': {
        voice: '1',
        label: 'Mano Derecha',
        total_events: 4,
        hit_events: 4,
        perfect_events: 3,
        accuracy_pct: 75,
        score: 78.5,
        mean_offset_ms: 9.2,
        std_dev_ms: 14.3,
      },
    },
    measure_breakdown: [
      {
        measure: 1,
        unrolled_measure: 1,
        total_events: 2,
        hit_events: 2,
        perfect_events: 1,
        ghost_notes: 0,
        accuracy_pct: 50,
        mean_offset_ms: 14.0,
      },
      {
        measure: 2,
        unrolled_measure: 2,
        total_events: 2,
        hit_events: 2,
        perfect_events: 2,
        ghost_notes: 0,
        accuracy_pct: 100,
        mean_offset_ms: 4.4,
      },
    ],
    events: [
      makeSampleEvent('ra_note_1', 1, 0, 5, 5, -4.2, 'perfect', 60, 60),
      makeSampleEvent('ra_note_2', 1, 500, 523, 23, 13.8, 'good', 62, 63),
      makeSampleEvent('ra_note_3', 2, 1000, 1004, 4, -5.2, 'perfect', 64, 64),
      makeSampleEvent('ra_note_4', 2, 1500, 1505, 5, -4.2, 'perfect', 67, 67),
    ],
    ...overrides,
  };
}

describe('Phase 4B — Institutional US Letter Print, Proyector Aula & Unified Editorial Reports', () => {
  it('filters all 18 LilyPond AOT scores cleanly in Proyector Aula without missing works', () => {
    expect(PROJECTOR_LEVEL_FILTERS.map((f) => f.label)).toEqual([
      'Todos',
      '7° Básico',
      '8° Básico',
      'I°–IV° Medio',
      'Currículo Base',
    ]);

    const counts = countScoresByProjectorFilter(LILYPOND_SCORES);
    expect(counts.all).toBe(18);
    expect(counts['7b']).toBe(6);
    expect(counts['8b']).toBe(6);
    expect(counts.media).toBe(6);
    expect(counts.curriculo).toBe(6);

    const unionGradeIds = new Set([
      ...filterLilyPondScoresByLevel(LILYPOND_SCORES, '7b').map((s) => s.id),
      ...filterLilyPondScoresByLevel(LILYPOND_SCORES, '8b').map((s) => s.id),
      ...filterLilyPondScoresByLevel(LILYPOND_SCORES, 'media').map((s) => s.id),
    ]);
    expect(unionGradeIds.size).toBe(18);
    expect(PROJECTOR_SHORTCUT_LEGEND.map((s) => s.key)).toEqual([
      'Espacio',
      'R',
      'M',
      'G',
      'L',
      'F',
    ]);
  });

  it('resolves Proyector Aula keyboard shortcuts without colliding with metallophone or inputs', () => {
    const base = {
      classroomMode: true,
      modalOpen: false,
      isPlaying: false,
      isReferencePlayback: false,
      rhythmKeysEnabled: true,
      metallophoneKeysEnabled: false,
      isAssessmentMode: false,
    };

    expect(resolveProjectorShortcut({ ...base, code: 'Space' })).toBe('toggle_play');
    expect(resolveProjectorShortcut({ ...base, code: 'KeyR' })).toBe('reset');
    expect(resolveProjectorShortcut({ ...base, code: 'KeyM' })).toBe('toggle_metronome');
    expect(resolveProjectorShortcut({ ...base, code: 'KeyG' })).toBe('toggle_gap_click');
    expect(resolveProjectorShortcut({ ...base, code: 'KeyL' })).toBe('toggle_loop');
    expect(resolveProjectorShortcut({ ...base, code: 'KeyF' })).toBe('toggle_fullscreen');

    // Never collide with Virtual Metallophone (F=Fa4, G=Sol4)
    expect(
      resolveProjectorShortcut({ ...base, code: 'KeyF', metallophoneKeysEnabled: true })
    ).toBeNull();
    expect(
      resolveProjectorShortcut({ ...base, code: 'KeyG', metallophoneKeysEnabled: true })
    ).toBeNull();

    // Never steal Space during live judged rhythm performance
    expect(
      resolveProjectorShortcut({
        ...base,
        code: 'Space',
        isPlaying: true,
        isReferencePlayback: false,
        rhythmKeysEnabled: true,
      })
    ).toBeNull();
    // Allow Space to stop reference playback
    expect(
      resolveProjectorShortcut({
        ...base,
        code: 'Space',
        isPlaying: true,
        isReferencePlayback: true,
      })
    ).toBe('toggle_play');

    // Assessment mode blocks loop toggle
    expect(
      resolveProjectorShortcut({ ...base, code: 'KeyL', isAssessmentMode: true })
    ).toBeNull();

    // Editable fields & modals & non-projector mode return null
    expect(resolveProjectorShortcut({ ...base, code: 'KeyR', targetTagName: 'INPUT' })).toBeNull();
    expect(resolveProjectorShortcut({ ...base, code: 'Space', modalOpen: true })).toBeNull();
    expect(resolveProjectorShortcut({ ...base, code: 'KeyF', classroomMode: false })).toBeNull();
  });

  it('sanitizes institutional print headers, SVG DOM states, and builds valid US Letter HTML', () => {
    expect(sanitizePrintField('  Colegio\n\t<b>San Juan</b>   2027  ', 200)).toBe(
      'Colegio <b>San Juan</b> 2027'
    );
    expect(sanitizePrintField('A'.repeat(300), 40)).toHaveLength(40);

    const entry = LILYPOND_SCORES[0];
    const normalized = normalizePrintConfig(
      {
        institution: '   ',
        subject: 'Artes Musicales',
        course: '7° Básico A',
        footerMotto: 'Lema <script>alert(1)</script>',
      },
      entry
    );
    expect(normalized.institution).toBe(DEFAULT_INSTITUTIONAL_PRINT_CONFIG.institution);
    expect(normalized.subject).toBe('Artes Musicales');

    const dirtySvg =
      '<svg viewBox="0 0 100 50" onclick="evil()"><script>alert(1)</script>' +
      '<g data-ra-id="ra_note_1" data-ra-active="true" data-ra-masked="true" data-judgment="green"><circle r="4"/></g></svg>';
    const cleanSvg = sanitizeLilyPondSvgForPrint(dirtySvg);
    expect(cleanSvg).not.toContain('<script');
    expect(cleanSvg).not.toContain('onclick=');
    expect(cleanSvg).not.toContain('data-ra-active');
    expect(cleanSvg).not.toContain('data-ra-masked');
    expect(cleanSvg).not.toContain('data-judgment');
    expect(cleanSvg).toContain('viewBox="0 0 100 50"');
    expect(cleanSvg).toContain('class="print-lilypond-svg"');

    const html = buildInstitutionalScorePrintHTML(entry, normalized);
    expect(html).toContain('@page { size: letter portrait; margin: 14mm; }');
    expect(html).toContain('Escala 2,0–7,0 · 60% exigencia');
    expect(html).toContain('7° Básico A');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('print-lilypond-svg');
  });

  it('builds unified US Letter ReportView print HTML with 0 cents for discrete input and continuous cents for mic', () => {
    const report = makeSampleMelodicReport();

    const discreteHtml = buildEditorialReportHTML(report, {
      scoreTitle: 'L-MEL-01 Solfeo Básico en Do Mayor',
      studentName: 'Ana Pérez',
      studentCourse: '8° Básico B',
      speedFactor: 1,
      inputSource: 'keyboard',
      hasMelodicPitch: true,
    });
    expect(discreteHtml).toContain('@page { size: letter portrait; margin: 14mm; }');
    expect(discreteHtml).toContain('Nota 5,4 · 60% exig.');
    expect(discreteHtml).toContain('Desvíos de nota / semitono');
    expect(discreteHtml).toContain('Subdivisión alargada');
    expect(discreteHtml).toContain('C. 1');
    expect(discreteHtml).toContain('C. 2');
    expect(discreteHtml.toLowerCase()).not.toContain('cents');
    expect(discreteHtml).not.toContain('¢');
    expect(discreteHtml).toContain('<svg');

    const micHtml = buildEditorialReportHTML(report, {
      scoreTitle: 'L-MEL-01 Solfeo Básico en Do Mayor',
      inputSource: 'microphone',
      hasMelodicPitch: true,
    });
    expect(micHtml).toContain('Entrada continua (Micrófono / YIN)');
    expect(micHtml).toContain('¢');
  });

  it('builds clean US Letter gradebook summary HTML for TeacherDashboard without modal chrome', () => {
    const html = buildGradebookSummaryHTML({
      course: {
        name: '8° Básico Música',
        academic_year: '2027',
        join_code: 'DEMO-2026',
        teacher_email: 'docente@ejemplo.cl',
      },
      analytics: {
        course_id: 'c1',
        course_name: '8° Básico Música',
        enrolled_students: 24,
        total_assignments: 2,
        published_assignments: 2,
        total_submissions: 1,
        overall_submission_rate_pct: 92,
        avg_total_score: 75,
        avg_centered_score: 84,
        weakest_measures: [{ unrolled_measure: 2, avg_accuracy_pct: 58, occurrences: 12 }],
        by_unit: [],
        by_assignment: [],
        generated_at_iso: '2027-04-10T14:30:00.000Z',
      },
      submissions: [
        {
          submission_id: 's1',
          client_submission_uuid: 'uuid-1',
          receipt_code: 'RA-2027-ABCD-1234',
          course_id: 'c1',
          unit_id: 'u1',
          assignment_id: 'a1',
          student_email: 'est@ejemplo.cl',
          student_name: 'Carlos <Soto>',
          attempt_number: 1,
          total_score: 75,
          centered_score: 84,
          mean_offset_ms: 8.5,
          std_dev_ms: 12.1,
          tendency: 'dragging',
          structural_error_count: 1,
          pitch_accuracy_pct: 90,
          client_app_version: '4.2.1',
          server_timestamp_iso: '2027-04-10T14:30:00.000Z',
          email_status: 'sent',
          hmac_signature: 'sig',
          weakest_measures_json: '[]',
          summary_json: '{}',
        },
      ],
      assignmentTitleById: new Map([['a1', 'Control L1-01']]),
      filterLabel: 'Unidad 1',
    });

    expect(html).toContain('@page { size: letter portrait; margin: 14mm; }');
    expect(html).toContain('Carlos &lt;Soto&gt;');
    expect(html).not.toContain('Carlos <Soto>');
    expect(html).toContain('RA-2027-ABCD-1234');
    expect(html).toContain('Nota 5,1');
    expect(html).toContain('C. 2');
    expect(html).toContain('Control L1-01');
  });

  it('enforces pure LF in ra_print_sheet.ily, gitignores dist-print/, and passes score:pdf --self-test without LilyPond', () => {
    const gitignore = readFileSync(resolve(ROOT_DIR, '.gitignore'), 'utf8');
    expect(gitignore).toContain('dist-print/');

    const styles = readFileSync(resolve(ROOT_DIR, 'src/styles.css'), 'utf8');
    expect(styles).toMatch(/@page\s*\{\s*size:\s*letter;/);
    expect(styles).toContain('overflow: visible !important;');

    const ilyBytes = readFileSync(resolve(ROOT_DIR, 'assets/lilypond/includes/ra_print_sheet.ily'));
    expect(ilyBytes.includes(Buffer.from('\r\n'))).toBe(false);
    const ilyText = ilyBytes.toString('utf8');
    expect(ilyText).toContain('set-paper-size "letter"');
    expect(ilyText).toContain('bookTitleMarkup');
    expect(ilyText).toContain('oddFooterMarkup');

    const cleanEnv = { ...process.env };
    delete cleanEnv.LILYPOND_BIN;
    const output = execFileSync(
      'python',
      [resolve(ROOT_DIR, 'scripts/build_lilypond_pdfs.py'), '--self-test'],
      { cwd: ROOT_DIR, env: cleanEnv, encoding: 'utf8' }
    );
    expect(output).toContain('SELF-TEST OK');
  });
});
