import { describe, expect, it } from 'vitest';
import type { PedagogicalReport } from '@rhythm-academy/judge-core';
import {
  computeBestAttempt,
  createStudentSubmission,
  parseRhythmPack,
  serializeRhythmPack,
} from '../src/classroom/rhythmpack';
import {
  reportToCSV,
  reportToJSON,
  submissionToCSV,
  submissionToJSON,
} from '../src/classroom/exporters';
import type { RhythmPackV1 } from '../src/contracts/v2Types';

function makeMockReport(overrides: Partial<PedagogicalReport> = {}): PedagogicalReport {
  return {
    profile: 'Académico',
    evaluate_dynamics: false,
    total_events: 4,
    hit_events: 4,
    missed_events: 0,
    perfect_events: 4,
    good_events: 0,
    acceptable_events: 0,
    total_score: 92,
    mean_offset_ms: 4.5,
    std_dev_ms: 7.2,
    tendency: 'balanced',
    measure_breakdown: [
      {
        measure: 1,
        unrolled_measure: 1,
        total_events: 4,
        hit_events: 4,
        perfect_events: 4,
        accuracy_pct: 100,
        mean_offset_ms: 4.5,
        ghost_notes: 0,
      },
    ],
    error_counts: {
      timing: 0,
      articulation_duration: 0,
      dynamics: 0,
      ghost_note: 0,
      pitch: 0,
    },
    events: [
      {
        event_id: 'n1',
        xml_id: 'n1',
        tied_xml_ids: ['n1'],
        measure: 1,
        unrolled_measure: 1,
        expected_onset_ms: 0,
        expected_release_ms: 500,
        expected_duration_ms: 500,
        actual_onset_ms: 4.5,
        actual_release_ms: 430,
        actual_duration_ms: 425.5,
        timing_offset_ms: 4.5,
        timing_rating: 'perfect',
        gate_ratio: 0.85,
        expected_gate_range: null,
        articulations: [],
        articulation_passed: true,
        expected_dynamic_level: 'mf',
        expected_dynamic_norm: 0.6,
        expected_ramp: 'none',
        actual_velocity_norm: 0.6,
        dynamics_passed: true,
        visual_status: 'green',
        errors: [],
        voice: '1',
        centered_offset_ms: 0,
        pitch_passed: true,
        expected_midi: 60,
        actual_midi: 60,
        pitch_offset_cents: 0,
      },
    ],
    ghost_notes: [],
    centered_score: 96,
    pure_consistency_sd_ms: 7.2,
    diagnostic_summary: 'Ejecución equilibrada y sólida.',
    structural_errors: [],
    voice_breakdown: {
      '1': {
        voice: '1',
        label: 'Voz 1 (Mano Derecha)',
        total_events: 4,
        hit_events: 4,
        perfect_events: 4,
        accuracy_pct: 100,
        mean_offset_ms: 4.5,
        std_dev_ms: 7.2,
        score: 92,
      },
    },
    pitch_summary: null,
    ...overrides,
  };
}

describe('classroom-export v2 — RhythmPack, Attempt Selection & Exporters', () => {
  it('round-trips .rhythmpack serialization and strict parsing', () => {
    const pack: RhythmPackV1 = {
      pack_id: 'pack_nivel_1',
      title: 'Evaluación Unidad 1',
      author: 'Prof. Demo',
      role_mode: 'assessment',
      locked_profile: 'Académico',
      locked_tempo_pct: 90,
      max_attempts: 3,
      scoring_rule: 'best_of_n',
      evaluate_dynamics: false,
      evaluate_pitch: false,
      two_hand_mode: false,
      items: [
        {
          id: 'item_1',
          title: 'Pulso y Corcheas',
          level: 'Nivel 1',
          musicxml_path_or_inline: 'assets/curriculum/L1_01_pulso_negras_corcheas.musicxml',
        },
        {
          id: 'item_2',
          title: 'Síncopa y D.C.',
          level: 'Nivel 2',
          musicxml_path_or_inline: 'assets/curriculum/L2_01_sincopa_ligaduras_dc.musicxml',
        },
      ],
    };

    const raw = serializeRhythmPack(pack);
    const parsed = parseRhythmPack(raw);

    expect(parsed.schema_version).toBe('1.0');
    expect(parsed.pack_id).toBe(pack.pack_id);
    expect(parsed.title).toBe(pack.title);
    expect(parsed.role_mode).toBe('assessment');
    expect(parsed.locked_profile).toBe('Académico');
    expect(parsed.locked_tempo_pct).toBe(90);
    expect(parsed.max_attempts).toBe(3);
    expect(parsed.scoring_rule).toBe('best_of_n');
    expect(parsed.items).toHaveLength(2);

    // Reject invalid payloads cleanly
    expect(() => parseRhythmPack('')).toThrow();
    expect(() => parseRhythmPack('{not-json')).toThrow();
    expect(() =>
      parseRhythmPack(JSON.stringify({ ...pack, items: [] }))
    ).toThrow();
    expect(() =>
      parseRhythmPack(JSON.stringify({ ...pack, locked_tempo_pct: 250 }))
    ).toThrow();
  });

  it('selects best_of_n (with centered_score / std_dev tie-breakers) vs single attempt', () => {
    const a1 = makeMockReport({ total_score: 78, centered_score: 84, std_dev_ms: 14 });
    const a2 = makeMockReport({ total_score: 94, centered_score: 95, std_dev_ms: 9 });
    const a3 = makeMockReport({ total_score: 94, centered_score: 98, std_dev_ms: 6 });

    const single = computeBestAttempt([a1, a2, a3], 'single', 3);
    expect(single.selected_index).toBe(0);
    expect(single.selected_report.total_score).toBe(78);

    const best = computeBestAttempt([a1, a2, a3], 'best_of_n', 3);
    expect(best.selected_index).toBe(2); // tie on total_score=94 broken by centered_score=98
    expect(best.selected_report.centered_score).toBe(98);
    expect(best.considered_attempts).toHaveLength(3);

    const bestCapped = computeBestAttempt([a1, a2, a3], 'best_of_n', 2);
    expect(bestCapped.selected_index).toBe(1);
    expect(bestCapped.considered_attempts).toHaveLength(2);
  });

  it('builds StudentSubmissionJSON and exports valid JSON and CSV for reports and submissions', () => {
    const pack: RhythmPackV1 = {
      pack_id: 'pack_eval',
      title: 'Control Trimestral',
      author: 'Cátedra Ritmo',
      role_mode: 'assessment',
      locked_profile: 'Conservatorio',
      locked_tempo_pct: 100,
      max_attempts: 2,
      scoring_rule: 'best_of_n',
      items: [
        {
          id: 'ex1',
          title: 'Ejercicio 1',
          level: 'L1',
          musicxml_path_or_inline: 'assets/curriculum/L1_01_pulso_negras_corcheas.musicxml',
        },
        {
          id: 'ex2',
          title: 'Ejercicio 2',
          level: 'L2',
          musicxml_path_or_inline: 'assets/curriculum/L2_01_sincopa_ligaduras_dc.musicxml',
        },
      ],
    };

    const r1a = makeMockReport({ total_score: 70, centered_score: 82 });
    const r1b = makeMockReport({ total_score: 90, centered_score: 96 });
    const r2a = makeMockReport({
      total_score: 80,
      centered_score: 88,
      diagnostic_summary: 'Sesgo leve, revisar coma, y pulso',
    });

    const submission = createStudentSubmission({
      pack,
      studentName: 'Ana Pérez',
      studentCourse: '2° Medio A',
      attemptsByItemId: {
        ex1: [r1a, r1b],
        ex2: [r2a],
      },
      submittedAtIso: '2026-12-28T00:00:00.000Z',
    });

    expect(submission.submission_version).toBe('1.0');
    expect(submission.student_name).toBe('Ana Pérez');
    expect(submission.student_course).toBe('2° Medio A');
    expect(submission.overall_score).toBeCloseTo(85, 1); // (90 + 80) / 2
    expect(submission.overall_centered_score).toBeCloseTo(92, 1); // (96 + 88) / 2
    expect(submission.items).toHaveLength(2);
    expect(submission.items[0].best_attempt_index).toBe(1);
    expect(submission.items[0].attempts_used).toBe(2);

    // reportToJSON
    const repJsonRaw = reportToJSON(r1b, {
      scoreTitle: 'Ejercicio 1',
      studentName: 'Ana Pérez',
      studentCourse: '2° Medio A',
      speedFactor: 0.9,
      exportedAtIso: '2026-12-28T00:00:00.000Z',
    });
    const repJson = JSON.parse(repJsonRaw);
    expect(repJson.export_version).toBe('2.0');
    expect(repJson.speed_pct).toBe(90);
    expect(repJson.report.total_score).toBe(90);

    // reportToCSV
    const repCsv = reportToCSV(r1b, {
      scoreTitle: 'Ejercicio 1',
      studentName: 'Ana Pérez',
      studentCourse: '2° Medio A',
    });
    const repLines = repCsv.trim().split('\n');
    expect(repLines.length).toBe(1 + r1b.events.length);
    expect(repLines[0]).toContain('centered_score');
    expect(repLines[0]).toContain('timing_offset_ms');
    expect(repLines[1]).toContain('Ana Pérez');

    // submissionToJSON
    const subJson = JSON.parse(submissionToJSON(submission));
    expect(subJson.pack_id).toBe('pack_eval');
    expect(subJson.items).toHaveLength(2);

    // submissionToCSV
    const subCsv = submissionToCSV(submission);
    const subLines = subCsv.trim().split('\n');
    expect(subLines.length).toBe(3); // header + 2 items
    expect(subLines[0]).toContain('overall_centered_score');
    expect(subLines[0]).toContain('diagnostic_summary');
    // Commas inside diagnostic_summary must be properly CSV-quoted
    expect(subLines[2]).toContain('"Sesgo leve, revisar coma, y pulso"');
  });
});
