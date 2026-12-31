import type { ScoreIR } from '@rhythm-academy/score-compiler';
import type { InputSource } from '../engine/AudioBridge';
import type { PracticeMode, RhythmPackItem } from '../contracts/v2Types';
import type { LibraryScoreOption } from '../components/RhythmPackModal';
import { LILYPOND_SCORES, findLilyPondScoreById } from './lilypondCatalog';
import type { LilyPondScoreEntry } from './types';

export type ActiveRendererKind = 'lilypond' | 'verovio';
export type MutePresetKey = 'off' | '1_1' | '2_2' | '4_2' | 'random';

export function resolveMissionMutePreset(missionMutePreset?: MutePresetKey): MutePresetKey {
  return missionMutePreset ?? 'off';
}

export function formatMutePresetLabel(preset: MutePresetKey): string {
  switch (preset) {
    case '1_1':
      return '1+1 (Gap-Click)';
    case '2_2':
      return '2+2';
    case '4_2':
      return '4+2';
    case 'random':
      return 'Aleatorio';
    case 'off':
    default:
      return 'Off';
  }
}

export interface MuteBarsBadgeState {
  text: string;
  title: string;
  pausedForReference: boolean;
}

export function resolveMuteBarsBadgeState(params: {
  isAssessmentMode: boolean;
  isReferencePlaying: boolean;
  mutePreset: MutePresetKey;
}): MuteBarsBadgeState | null {
  if (params.isAssessmentMode || params.mutePreset === 'off') {
    return null;
  }
  const label = formatMutePresetLabel(params.mutePreset);
  if (params.isReferencePlaying) {
    return {
      text: `Mute Bars (${label}) · pausado en ejemplo`,
      title: 'En Escuchar ejemplo el metrónomo suena continuo; Mute Bars aplica solo al practicar.',
      pausedForReference: true,
    };
  }
  return {
    text: `Mute Bars activo: ${label}`,
    title: 'Modo de pulso interno activo: algunos compases silencian el metrónomo intencionalmente.',
    pausedForReference: false,
  };
}

/**
 * Resolves a RhythmPack / Classroom Cloud assignment item to a precompiled
 * GNU LilyPond 2.26.0 AOT score when available; returns null for dynamic
 * MusicXML / .mxl / AEC / Golden Score items (which render via Verovio WASM).
 */
export function findLilyPondScoreByPackItem(
  item: Pick<RhythmPackItem, 'id' | 'musicxml_path_or_inline'>
): LilyPondScoreEntry | null {
  const payload = (item.musicxml_path_or_inline ?? '').trim();
  if (payload.startsWith('lp:')) {
    const found = findLilyPondScoreById(payload);
    if (found) return found;
  }
  const id = (item.id ?? '').trim();
  if (id.startsWith('lp:') && !payload.startsWith('<')) {
    const found = findLilyPondScoreById(id);
    if (found) return found;
  }
  return null;
}

/**
 * Builds the canonical LIBRARY_OPTIONS bank exposed to both Student and Teacher
 * consoles: all 18 GNU LilyPond 2.26.0 AOT scores followed by the 5 Golden Scores
 * (Verovio WASM, per ADR-001).
 */
export function buildClassroomLibraryOptions(
  goldenScores: readonly LibraryScoreOption[]
): LibraryScoreOption[] {
  const lilyOptions: LibraryScoreOption[] = LILYPOND_SCORES.map((lp) => ({
    id: lp.optionId,
    label: lp.label,
    level: lp.level,
    xml: lp.optionId,
    engine: 'lilypond',
    hasMelodicPitch: Boolean(lp.scoreIr.has_melodic_pitch),
  }));
  const goldenOptions: LibraryScoreOption[] = goldenScores.map((s) => ({
    ...s,
    engine: 'verovio',
  }));
  return [...lilyOptions, ...goldenOptions];
}

export interface ActiveExerciseState {
  rendererKind: ActiveRendererKind;
  scoreIr: ScoreIR;
  rawXml: string;
  lilyPondEntry: LilyPondScoreEntry | null;
  title: string;
  composer: string;
  meterLabel: string;
  baseBpm: number;
  playableEventCount: number;
  hasMelodicPitch: boolean;
  voiceCount: number;
}

export function countPlayableEvents(score: ScoreIR): number {
  let count = 0;
  for (const ev of score.events) {
    if (!ev.is_rest) count += 1;
  }
  return count;
}

export function formatMeterSummary(score: ScoreIR): string {
  const uniqueMeters: string[] = [];
  for (const m of score.meter_map) {
    const label = `${m.numerator}/${m.denominator}`;
    if (uniqueMeters[uniqueMeters.length - 1] !== label && !uniqueMeters.includes(label)) {
      uniqueMeters.push(label);
    }
  }
  if (uniqueMeters.length > 0) {
    return uniqueMeters.join(', ');
  }
  return `${score.metadata.initial_meter.numerator}/${score.metadata.initial_meter.denominator}`;
}

export function createLilyPondExercise(entry: LilyPondScoreEntry): ActiveExerciseState {
  const scoreIr = entry.scoreIr;
  return {
    rendererKind: 'lilypond',
    scoreIr,
    rawXml: '',
    lilyPondEntry: entry,
    title: scoreIr.metadata.title || entry.manifest.title,
    composer: scoreIr.metadata.composer || entry.manifest.composer,
    meterLabel: formatMeterSummary(scoreIr),
    baseBpm: scoreIr.metadata.initial_bpm,
    playableEventCount: countPlayableEvents(scoreIr),
    hasMelodicPitch: Boolean(scoreIr.has_melodic_pitch),
    voiceCount: scoreIr.voices?.length ?? 1,
  };
}

export function createMusicXmlExercise(
  compiled: ScoreIR,
  xmlFallback: string
): ActiveExerciseState {
  return {
    rendererKind: 'verovio',
    scoreIr: compiled,
    rawXml: compiled.normalized_musicxml ?? xmlFallback,
    lilyPondEntry: null,
    title: compiled.metadata.title || 'Partitura sin título',
    composer: compiled.metadata.composer || '',
    meterLabel: formatMeterSummary(compiled),
    baseBpm: compiled.metadata.initial_bpm,
    playableEventCount: countPlayableEvents(compiled),
    hasMelodicPitch: Boolean(compiled.has_melodic_pitch),
    voiceCount: compiled.voices?.length ?? 1,
  };
}

export interface SessionExecutionPolicyInput {
  isAssessmentMode: boolean;
  practiceMode: PracticeMode;
  untimedTrainingMode: boolean;
  countInEnabled: boolean;
  metronomeMuted: boolean;
}

export interface SessionExecutionPolicy {
  effectiveWaitMode: boolean;
  effectiveUntimedTraining: boolean;
  hideTrainingControls: boolean;
  useCountIn: boolean;
  effectiveMetronomeMuted: boolean;
}

/**
 * Single source of truth for transport execution policy across Practice
 * (A Tempo / Wait Mode) and Certified Assessment modes.
 *
 * - In Certified Assessment mode, untimed/wait training is strictly disabled
 *   and hidden; A Tempo evaluation with count-in (when enabled) and live judge
 *   always runs.
 * - In Practice mode, Wait Mode is active strictly when explicitly selected
 *   (practiceMode === 'wait_mode' or untimedTrainingMode === true, kept synced
 *   by the UI).
 */
export function resolveSessionExecutionPolicy(
  input: SessionExecutionPolicyInput
): SessionExecutionPolicy {
  if (input.isAssessmentMode) {
    return {
      effectiveWaitMode: false,
      effectiveUntimedTraining: false,
      hideTrainingControls: true,
      useCountIn: input.countInEnabled,
      effectiveMetronomeMuted: input.metronomeMuted,
    };
  }

  const effectiveWaitMode =
    input.practiceMode === 'wait_mode' || input.untimedTrainingMode;

  return {
    effectiveWaitMode,
    effectiveUntimedTraining: effectiveWaitMode,
    hideTrainingControls: false,
    useCountIn: !effectiveWaitMode && input.countInEnabled,
    effectiveMetronomeMuted: effectiveWaitMode ? true : input.metronomeMuted,
  };
}

export type ActiveKeyboardMode =
  | 'melodic_metallophone'
  | 'melodic_pointer'
  | 'rhythmic_two_hand'
  | 'rhythmic_single'
  | 'midi'
  | 'microphone';

export interface KeyboardBindingResolution {
  mode: ActiveKeyboardMode;
  rhythmKeysEnabled: boolean;
  metallophoneKeysEnabled: boolean;
  exerciseKindLabel: 'Melódico' | 'Rítmico';
  shortHint: string;
}

/**
 * Resolves mutually exclusive PC keyboard shortcuts to eliminate collisions
 * between rhythm keys (Space / J / F) and the chromatic metallophone (A–K).
 */
export function resolveKeyboardBindingMode(params: {
  inputSource: InputSource;
  hasMelodicPitch: boolean;
  melodicMode: boolean;
  metallophoneOpen: boolean;
  metallophoneKeyboardEnabled: boolean;
  twoHandMode: boolean;
}): KeyboardBindingResolution {
  const isMelodicExercise = Boolean(params.hasMelodicPitch && params.melodicMode);
  const exerciseKindLabel: 'Melódico' | 'Rítmico' = isMelodicExercise
    ? 'Melódico'
    : 'Rítmico';

  if (params.inputSource === 'midi') {
    return {
      mode: 'midi',
      rhythmKeysEnabled: false,
      metallophoneKeysEnabled: false,
      exerciseKindLabel,
      shortHint: isMelodicExercise
        ? 'Entrada MIDI (alturas + ritmo) · Metalófono clicable disponible'
        : 'Entrada MIDI (ritmo)',
    };
  }

  if (params.inputSource === 'microphone') {
    return {
      mode: 'microphone',
      rhythmKeysEnabled: false,
      metallophoneKeysEnabled: false,
      exerciseKindLabel,
      shortHint: isMelodicExercise
        ? 'Entrada Micrófono (afinación YIN + ritmo)'
        : 'Entrada Micrófono (ataques rítmicos)',
    };
  }

  // PC Keyboard input: strictly mutually exclusive binding between melodic and rhythmic modes
  if (isMelodicExercise) {
    const metallophoneKeysActive =
      params.metallophoneOpen && params.metallophoneKeyboardEnabled;
    if (metallophoneKeysActive) {
      return {
        mode: 'melodic_metallophone',
        rhythmKeysEnabled: false,
        metallophoneKeysEnabled: true,
        exerciseKindLabel: 'Melódico',
        shortHint: 'Teclas A–K = Metalófono (Do4–Do5) · Espacio/F/J ritmo en pausa',
      };
    }
    return {
      mode: 'melodic_pointer',
      rhythmKeysEnabled: false,
      metallophoneKeysEnabled: false,
      exerciseKindLabel: 'Melódico',
      shortHint: params.metallophoneOpen
        ? 'Metalófono por clic/táctil (activa A–K para teclado PC)'
        : 'Abre el Metalófono 25 placas (clic o teclas A–K) para alturas',
    };
  }

  if (params.twoHandMode) {
    return {
      mode: 'rhythmic_two_hand',
      rhythmKeysEnabled: true,
      metallophoneKeysEnabled: false,
      exerciseKindLabel,
      shortHint: 'F = Mano Izq (Voz 2) · J = Mano Der (Voz 1)',
    };
  }

  return {
    mode: 'rhythmic_single',
    rhythmKeysEnabled: true,
    metallophoneKeysEnabled: false,
    exerciseKindLabel,
    shortHint: 'Espacio / J / F = Pulso rítmico',
  };
}
