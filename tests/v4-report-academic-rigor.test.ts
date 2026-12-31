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

    // Ensure demo "Práctica: Pulso Base 4/4" binds L1_01 instead of locale-sorted L_MEL_01
    const backendSrc = readFileSync(resolve(ROOT_DIR, 'src/classroom/backendClient.ts'), 'utf8');
    expect(backendSrc).toContain("libraryScores?.find((s) => s.id.includes('L1_01'))");
  });
});
