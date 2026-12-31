import type { PitchSummary, VoiceBreakdown } from '@rhythm-academy/judge-core';
import type { InputSource } from '../engine/AudioBridge';

export interface VoiceBreakdownDisplayStats {
  totalEvents: number;
  respondedEvents: number;
  respondedPct: number;
  approvedInToleranceEvents: number;
  approvedInTolerancePct: number;
  exactEvents: number;
  exactPct: number;
}

/**
 * Computes strictly consistent fractions and percentages for voice breakdown cards
 * so no percentage ever contradicts its adjacent fraction (e.g. never "9/9 (44%)").
 */
export function formatVoiceBreakdownStats(vb: VoiceBreakdown): VoiceBreakdownDisplayStats {
  const totalEvents = Math.max(0, vb.total_events);
  const respondedEvents = Math.max(0, Math.min(totalEvents, vb.hit_events));
  const exactEvents = Math.max(0, Math.min(totalEvents, vb.perfect_events));
  const respondedPct = totalEvents > 0 ? Math.round((respondedEvents / totalEvents) * 100) : 0;
  const exactPct = totalEvents > 0 ? Math.round((exactEvents / totalEvents) * 100) : 0;

  return {
    totalEvents,
    respondedEvents,
    respondedPct,
    approvedInToleranceEvents: respondedEvents,
    approvedInTolerancePct: respondedPct,
    exactEvents,
    exactPct,
  };
}

export interface VoiceLabelContext {
  twoHandMode?: boolean;
  hasMelodicPitch?: boolean;
  totalVoices?: number;
  scoreTitle?: string;
}

/**
 * Resolves a pedagogically accurate voice role label instead of defaulting
 * every single-voice melodic or rhythmic exercise to "Mano Derecha".
 */
export function resolveVoiceDisplayLabel(
  voice: string,
  fallbackLabel: string,
  context: VoiceLabelContext
): string {
  if (context.twoHandMode) {
    if (voice === '1') return 'Voz 1 (Mano Derecha)';
    if (voice === '2') return 'Voz 2 (Mano Izquierda)';
    return fallbackLabel || `Voz ${voice}`;
  }

  if (context.hasMelodicPitch) {
    if (voice === '1') {
      return /solfeo/i.test(context.scoreTitle ?? '')
        ? 'Voz 1 (Solfeo / Metalófono)'
        : 'Voz 1 (Melodía)';
    }
    if (voice === '2') return 'Voz 2 (Segunda voz)';
    return `Voz ${voice}`;
  }

  if ((context.totalVoices ?? 1) <= 1 && voice === '1') {
    return 'Voz 1 (Ritmo)';
  }
  if ((context.totalVoices ?? 1) >= 2) {
    if (voice === '1') return 'Voz 1 (Superior)';
    if (voice === '2') return 'Voz 2 (Inferior)';
  }
  return `Voz ${voice}`;
}

export interface PitchSummaryViewModel {
  isContinuousPitch: boolean;
  showCents: boolean;
  captureModeLabel: string;
  evaluatedEvents: number;
  totalGradablePitchEvents: number;
  correctPitchEvents: number;
  pitchErrors: number;
  accuracyPct: number;
  meanCentsError: number | null;
  absCentsError: number | null;
}

/**
 * Separates discrete pitch input (PC Keyboard, Virtual Metallophone, MIDI)
 * from continuous pitch tracking (Microphone / YIN) so cents are NEVER shown
 * as microtonal detuning for discrete semitone inputs.
 */
export function buildPitchSummaryViewModel(
  pitchSummary: PitchSummary,
  totalScorePitchEvents: number,
  inputSource: InputSource
): PitchSummaryViewModel {
  const isContinuousPitch = inputSource === 'microphone';
  const evaluatedEvents = Math.max(0, pitchSummary.evaluated_events);
  const totalGradablePitchEvents = Math.max(evaluatedEvents, totalScorePitchEvents);
  const correctPitchEvents = Math.max(0, Math.min(evaluatedEvents, pitchSummary.pitch_hit_events));
  const pitchErrors = Math.max(0, evaluatedEvents - correctPitchEvents);

  return {
    isContinuousPitch,
    showCents: isContinuousPitch,
    captureModeLabel: isContinuousPitch
      ? 'Entrada continua (Micrófono / YIN)'
      : inputSource === 'midi'
        ? 'Entrada discreta (MIDI)'
        : 'Entrada discreta (Teclado PC / Metalófono)',
    evaluatedEvents,
    totalGradablePitchEvents,
    correctPitchEvents,
    pitchErrors,
    accuracyPct: pitchSummary.pitch_accuracy_pct,
    meanCentsError: isContinuousPitch ? pitchSummary.mean_cents_error : null,
    absCentsError: isContinuousPitch ? pitchSummary.abs_cents_error : null,
  };
}

/**
 * Strips averaged cents claims from the diagnostic prose for discrete pitch inputs.
 */
export function formatDiagnosticSummaryForInput(
  summary: string,
  inputSource: InputSource,
  pitchSummary: PitchSummary | null
): string {
  if (!summary || inputSource === 'microphone' || !pitchSummary) {
    return summary;
  }
  const pitchErrors = Math.max(0, pitchSummary.evaluated_events - pitchSummary.pitch_hit_events);
  const replacement = `(${pitchSummary.pitch_hit_events}/${pitchSummary.evaluated_events} alturas correctas, ${pitchErrors} ${pitchErrors === 1 ? 'desvío de nota' : 'desvíos de nota'})`;
  return summary.replace(/\(error absoluto medio\s+\d+(?:\.\d+)?\s+cents\)/gi, replacement);
}

export interface HeaderContextBadgeParams {
  activePack: { title: string; items: Array<{ id: string; title: string }> } | null;
  activePackItemId: string | null;
  activeAssignmentTitle: string | null;
  activeAssignmentRoleMode: 'practice' | 'assessment' | null;
  activeExerciseTitle: string;
  workspaceMode: string;
}

export interface HeaderContextBadge {
  packPillLabel: string | null;
  sessionSubtitle: string | null;
  isPackAligned: boolean;
}

/**
 * Keeps the top-bar "Pack: ..." pill and session subtitle strictly synchronized
 * with the actually loaded exercise, avoiding stale labels such as
 * "Pack: Práctica: Pulso Base 4/4" while practicing "L-MEL-01".
 */
export function resolveHeaderContextBadge(
  params: HeaderContextBadgeParams
): HeaderContextBadge {
  const {
    activePack,
    activePackItemId,
    activeAssignmentTitle,
    activeExerciseTitle,
    workspaceMode,
  } = params;

  const packContainsActiveItem = Boolean(
    activePack &&
      activePackItemId &&
      activePack.items.some((item) => item.id === activePackItemId)
  );

  if (packContainsActiveItem && activePack) {
    return {
      packPillLabel: `Pack: ${activePack.title}`,
      sessionSubtitle: activeAssignmentTitle?.trim() || activePack.title,
      isPackAligned: true,
    };
  }

  const cleanTitle = activeExerciseTitle.trim();
  if (workspaceMode === 'score' && cleanTitle) {
    return {
      packPillLabel: `Pack: ${cleanTitle}`,
      sessionSubtitle: `Práctica guiada — ${cleanTitle}`,
      isPackAligned: false,
    };
  }

  return {
    packPillLabel: null,
    sessionSubtitle: null,
    isPackAligned: false,
  };
}
