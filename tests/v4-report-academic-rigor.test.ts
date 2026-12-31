import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PitchSummary, VoiceBreakdown } from '@rhythm-academy/judge-core';
import {
  buildPitchSummaryViewModel,
  formatDiagnosticSummaryForInput,
  formatVoiceBreakdownStats,
  resolveHeaderContextBadge,
  resolveVoiceDisplayLabel,
} from '../src/components/reportFormatting';
import {
  buildClassroomLibraryOptions,
  findLilyPondScoreByPackItem,
  resolveSessionExecutionPolicy,
} from '../src/lilypond/activeExercise';
import { DEMO_JOIN_CODE, LocalMockBackend } from '../src/classroom/backendClient';
import { parseRhythmPack } from '../src/classroom/rhythmpack';

const ROOT_DIR = resolve(__dirname, '..');

describe('Pedagogical Report v2 Academic Rigor & Header Context Sync', () => {
  it('separates responded, exact-in-time, and approved-in-tolerance fractions mathematically (never 9/9 (44%))', () => {
    const vb: VoiceBreakdown = {
      voice: '1',
      label: 'Voz 1 (Mano Derecha)',
      total_events: 9,
      hit_events: 9,
      perfect_events: 4,
      accuracy_pct: 44.44, // legacy judge-core field computed from perfect_events/total_events
      mean_offset_ms: 12.5,
      std_dev_ms: 18.2,
      score: 79.4,
    };

    const stats = formatVoiceBreakdownStats(vb);
    expect(stats.totalEvents).toBe(9);
    expect(stats.respondedEvents).toBe(9);
    expect(stats.respondedPct).toBe(100);
    expect(stats.exactEvents).toBe(4);
    expect(stats.exactPct).toBe(44);
    expect(stats.approvedInToleranceEvents).toBe(9);
    expect(stats.approvedInTolerancePct).toBe(100);
  });

  it('resolves contextual voice role labels instead of showing Mano Derecha for non-piano exercises', () => {
    expect(
      resolveVoiceDisplayLabel('1', 'Voz 1 (Mano Derecha)', {
        twoHandMode: false,
        hasMelodicPitch: true,
        totalVoices: 1,
        scoreTitle: 'L-MEL-01 Solfeo Básico en Do Mayor',
      })
    ).toBe('Voz 1 (Solfeo / Metalófono)');

    expect(
      resolveVoiceDisplayLabel('1', 'Voz 1 (Mano Derecha)', {
        twoHandMode: false,
        hasMelodicPitch: true,
        totalVoices: 1,
        scoreTitle: 'Lectura 1A: Compases Simples',
      })
    ).toBe('Voz 1 (Melodía)');

    expect(
      resolveVoiceDisplayLabel('1', 'Voz 1 (Mano Derecha)', {
        twoHandMode: false,
        hasMelodicPitch: false,
        totalVoices: 1,
        scoreTitle: 'L1-01 Pulso: Negras y Corcheas',
      })
    ).toBe('Voz 1 (Ritmo)');

    expect(
      resolveVoiceDisplayLabel('1', 'Voz 1 (Mano Derecha)', {
        twoHandMode: true,
        hasMelodicPitch: false,
        totalVoices: 2,
        scoreTitle: 'L4-01 Polirritmia a Dos Manos',
      })
    ).toBe('Voz 1 (Mano Derecha)');

    expect(
      resolveVoiceDisplayLabel('2', 'Voz 2 (Mano Izquierda)', {
        twoHandMode: true,
        hasMelodicPitch: false,
        totalVoices: 2,
        scoreTitle: 'L4-01 Polirritmia a Dos Manos',
      })
    ).toBe('Voz 2 (Mano Izquierda)');
  });

  it('distinguishes evaluated vs correct pitches and hides cents for discrete inputs (keyboard/MIDI), showing them only for microphone', () => {
    const pitchSummary: PitchSummary = {
      evaluated_events: 9,
      pitch_hit_events: 8,
      pitch_accuracy_pct: 88.9,
      mean_cents_error: 11.1,
      abs_cents_error: 11.1,
    };

    const kbVm = buildPitchSummaryViewModel(pitchSummary, 9, 'keyboard');
    expect(kbVm.showCents).toBe(false);
    expect(kbVm.evaluatedEvents).toBe(9);
    expect(kbVm.totalGradablePitchEvents).toBe(9);
    expect(kbVm.correctPitchEvents).toBe(8);
    expect(kbVm.pitchErrors).toBe(1);
    expect(kbVm.accuracyPct).toBeCloseTo(88.9, 1);
    expect(kbVm.meanCentsError).toBeNull();
    expect(kbVm.absCentsError).toBeNull();

    const midiVm = buildPitchSummaryViewModel(pitchSummary, 9, 'midi');
    expect(midiVm.showCents).toBe(false);
    expect(midiVm.meanCentsError).toBeNull();
    expect(midiVm.absCentsError).toBeNull();

    const micVm = buildPitchSummaryViewModel(pitchSummary, 9, 'microphone');
    expect(micVm.showCents).toBe(true);
    expect(micVm.meanCentsError).toBeCloseTo(11.1, 1);
    expect(micVm.absCentsError).toBeCloseTo(11.1, 1);

    const rawProse =
      'Ejecución equilibrada y sólida (media +3.0 ms, DE 12.0 ms). Precisión melódica: 88.9% (error absoluto medio 11 cents).';
    const discreteProse = formatDiagnosticSummaryForInput(rawProse, 'keyboard', pitchSummary);
    expect(discreteProse).not.toMatch(/cents|¢/i);
    expect(discreteProse).toContain('8/9 alturas correctas, 1 desvío de nota');

    const micProse = formatDiagnosticSummaryForInput(rawProse, 'microphone', pitchSummary);
    expect(micProse).toContain('error absoluto medio 11 cents');
  });

  it('synchronizes top-bar Pack pill and session subtitle with active exercise (prevents stale Pulso Base label on L-MEL-01)', () => {
    const stalePack = {
      title: 'Práctica: Pulso Base 4/4',
      items: [{ id: 'item_pulso_1', title: 'L1-01 Pulso: Negras y Corcheas' }],
    };

    const switched = resolveHeaderContextBadge({
      activePack: stalePack,
      activePackItemId: null,
      activeAssignmentTitle: 'Práctica guiada — Pulso Base',
      activeAssignmentRoleMode: 'practice',
      activeExerciseTitle: 'L-MEL-01 Solfeo Básico en Do Mayor',
      workspaceMode: 'score',
    });
    expect(switched.isPackAligned).toBe(false);
    expect(switched.packPillLabel).toBe('Pack: L-MEL-01 Solfeo Básico en Do Mayor');
    expect(switched.sessionSubtitle).toBe('Práctica guiada — L-MEL-01 Solfeo Básico en Do Mayor');

    const aligned = resolveHeaderContextBadge({
      activePack: stalePack,
      activePackItemId: 'item_pulso_1',
      activeAssignmentTitle: 'Práctica guiada — Pulso Base',
      activeAssignmentRoleMode: 'practice',
      activeExerciseTitle: 'L1-01 Pulso: Negras y Corcheas',
      workspaceMode: 'score',
    });
    expect(aligned.isPackAligned).toBe(true);
    expect(aligned.packPillLabel).toBe('Pack: Práctica: Pulso Base 4/4');
    expect(aligned.sessionSubtitle).toBe('Práctica guiada — Pulso Base');
  });

  it('wires academic rigor helpers cleanly inside ReportView.tsx and App.tsx', () => {
    const reportSrc = readFileSync(resolve(ROOT_DIR, 'src/components/ReportView.tsx'), 'utf8');
    expect(reportSrc).toContain('formatVoiceBreakdownStats');
    expect(reportSrc).toContain('resolveVoiceDisplayLabel');
    expect(reportSrc).toContain('buildPitchSummaryViewModel');
    expect(reportSrc).toContain('formatDiagnosticSummaryForInput');
    expect(reportSrc).toContain('Respondidas (notas)');
    expect(reportSrc).toContain('Exactas en tiempo');
    expect(reportSrc).not.toContain('Aciertos: {vb.hit_events}/{vb.total_events} ({vb.accuracy_pct');

    const appSrc = readFileSync(resolve(ROOT_DIR, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('resolveHeaderContextBadge');
    expect(appSrc).toContain('inputSource={reportInputSource}');
    expect(appSrc).toContain('twoHandMode={twoHandMode}');
    expect(appSrc).toContain('hasMelodicPitch={hasMelodicPitch}');

    // Ensure demo "Práctica: Pulso Base 4/4" prefers LilyPond AOT L1_01 over legacy curr: MusicXML
    const backendSrc = readFileSync(resolve(ROOT_DIR, 'src/classroom/backendClient.ts'), 'utf8');
    expect(backendSrc).toContain("libraryScores?.find((s) => s.id.startsWith('lp:') && s.id.includes('L1_01'))");
    expect(backendSrc).toContain("libraryScores?.find((s) => s.id.startsWith('lp:') && s.id.includes('L_MEL_01'))");
  });

  it('exposes all 15 LilyPond AOT scores in LIBRARY_OPTIONS, runs DEMO-2026 certified assessments natively on LilyPond AOT, and prevents popover overlap', async () => {
    const libraryOptions = buildClassroomLibraryOptions([
      { id: 'gold:01_basic_4_4.musicxml', label: '01 · Básico 4/4', level: 'Referencia', xml: '<score-partwise/>' },
      { id: 'gold:02_ties_tuplets.musicxml', label: '02 · Ligaduras', level: 'Referencia', xml: '<score-partwise/>' },
      { id: 'gold:03_mixed_meters.musicxml', label: '03 · Mixtas', level: 'Referencia', xml: '<score-partwise/>' },
      { id: 'gold:04_dynamics_articulations.musicxml', label: '04 · Dinámicas', level: 'Referencia', xml: '<score-partwise/>' },
      { id: 'gold:05_variable_bpm.musicxml', label: '05 · Variable', level: 'Referencia', xml: '<score-partwise/>' },
    ]);
    const lilyOpts = libraryOptions.filter((o) => o.engine === 'lilypond');
    const verovioOpts = libraryOptions.filter((o) => o.engine === 'verovio');
    expect(lilyOpts.length).toBe(18);
    expect(verovioOpts.length).toBe(5);
    expect(libraryOptions.some((o) => o.id.startsWith('curr:'))).toBe(false);

    const backend = new LocalMockBackend({
      libraryScores: libraryOptions.map((o) => ({
        id: o.id,
        title: o.label,
        level: o.level,
        musicxml_path_or_inline: o.xml,
      })),
    });
    const view = await backend.joinCourse({
      joinCode: DEMO_JOIN_CODE,
      studentEmail: 'qa@rhythmacademy.cl',
      studentName: 'QA Estudiante',
    });
    const asg1 = view.assignments.find((a) => a.assignment_id === 'asg_demo_1')!;
    const asg2 = view.assignments.find((a) => a.assignment_id === 'asg_demo_2')!;
    const pack1Item = parseRhythmPack(asg1.pack_json).items[0];
    const pack2Item = parseRhythmPack(asg2.pack_json).items[0];
    expect(findLilyPondScoreByPackItem(pack1Item)?.id).toBe('10_L1_01_pulso_negras_corcheas');
    expect(findLilyPondScoreByPackItem(pack2Item)?.id).toBe('15_L_MEL_01_solfeo_do_mayor');
    expect(asg2.role_mode).toBe('assessment');

    const policy = resolveSessionExecutionPolicy({
      isAssessmentMode: asg2.role_mode === 'assessment',
      practiceMode: 'wait_mode',
      untimedTrainingMode: true,
      countInEnabled: true,
      metronomeMuted: false,
    });
    expect(policy.effectiveUntimedTraining).toBe(false);
    expect(policy.effectiveWaitMode).toBe(false);
    expect(policy.hideTrainingControls).toBe(true);

    // Confirm Academy popover stacking fix (E2.1 never occluded by E2.2)
    const academySrc = readFileSync(
      resolve(ROOT_DIR, 'src/components/gamification/AcademyPathView.tsx'),
      'utf8'
    );
    expect(academySrc).toContain('has-open-popover');
    expect(academySrc).toContain('is-expanded');
    expect(academySrc).toContain("event.key === 'Escape'");
    expect(academySrc).toContain('aria-expanded={isExpanded}');

    const cssSrc = readFileSync(resolve(ROOT_DIR, 'src/styles.css'), 'utf8');
    expect(cssSrc).toMatch(/\.course-path-card\.has-open-popover\s*\{[^}]*z-index:\s*40/);
    expect(cssSrc).toMatch(/\.path-node-slot\.is-expanded\s*\{[^}]*z-index:\s*30/);
    expect(cssSrc).toMatch(/\.node-popover-card\s*\{[^}]*z-index:\s*50/);
  });
});
