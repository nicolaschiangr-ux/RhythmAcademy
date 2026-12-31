import type { LilyPondScoreEntry } from './types';

export type ProjectorLevelFilter = 'all' | '7b' | '8b' | 'media' | 'curriculo';

export interface ProjectorLevelFilterOption {
  id: ProjectorLevelFilter;
  label: string;
  shortLabel: string;
}

export const PROJECTOR_LEVEL_FILTERS: readonly ProjectorLevelFilterOption[] = [
  { id: 'all', label: 'Todos', shortLabel: 'Todos' },
  { id: '7b', label: '7° Básico', shortLabel: '7° Básico' },
  { id: '8b', label: '8° Básico', shortLabel: '8° Básico' },
  { id: 'media', label: 'I°–IV° Medio', shortLabel: 'I°–IV° Medio' },
  { id: 'curriculo', label: 'Currículo Base', shortLabel: 'Currículo Base' },
] as const;

export type ProjectorStandPreset = 'standard' | 'high_contrast' | 'large_stand';

export const PROJECTOR_STAND_PRESETS: ReadonlyArray<{
  id: ProjectorStandPreset;
  label: string;
  title: string;
}> = [
  { id: 'standard', label: 'Estándar', title: 'Contraste editorial estándar para pantalla' },
  {
    id: 'high_contrast',
    label: 'Alto contraste',
    title: 'Tinta negra pura y bordes reforzados para proyección en sala iluminada',
  },
  {
    id: 'large_stand',
    label: 'Atril grande',
    title: 'Escala ampliada de lectura para distancia de aula (sin desborde)',
  },
] as const;

export function matchesProjectorLevelFilter(
  entry: Pick<LilyPondScoreEntry, 'manifest'>,
  filter: ProjectorLevelFilter
): boolean {
  if (filter === 'all') return true;
  const grade = (entry.manifest.grade ?? '').trim();
  const composer = (entry.manifest.composer ?? '').trim();
  switch (filter) {
    case '7b':
      return grade.startsWith('7°');
    case '8b':
      return grade.startsWith('8°');
    case 'media':
      return /Medio/i.test(grade);
    case 'curriculo':
      return entry.manifest.order >= 10 || /Currículo AOT/i.test(composer);
    default:
      return true;
  }
}

export function filterLilyPondScoresByLevel(
  scores: readonly LilyPondScoreEntry[],
  filter: ProjectorLevelFilter
): LilyPondScoreEntry[] {
  return scores.filter((entry) => matchesProjectorLevelFilter(entry, filter));
}

export function countScoresByProjectorFilter(
  scores: readonly LilyPondScoreEntry[]
): Record<ProjectorLevelFilter, number> {
  return {
    all: scores.length,
    '7b': filterLilyPondScoresByLevel(scores, '7b').length,
    '8b': filterLilyPondScoresByLevel(scores, '8b').length,
    media: filterLilyPondScoresByLevel(scores, 'media').length,
    curriculo: filterLilyPondScoresByLevel(scores, 'curriculo').length,
  };
}

export type ProjectorShortcutAction =
  | 'toggle_play'
  | 'reset'
  | 'toggle_metronome'
  | 'toggle_gap_click'
  | 'toggle_loop'
  | 'toggle_fullscreen';

export interface ProjectorShortcutInput {
  code: string;
  defaultPrevented?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  targetTagName?: string | null;
  targetIsContentEditable?: boolean;
  classroomMode: boolean;
  modalOpen: boolean;
  isPlaying: boolean;
  isReferencePlayback: boolean;
  rhythmKeysEnabled: boolean;
  metallophoneKeysEnabled: boolean;
  isAssessmentMode: boolean;
}

const EDITABLE_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

/**
 * Pure, collision-free keyboard shortcut resolver for `Proyector Aula`.
 * Guarantees zero interference with:
 *   - form controls and open modals
 *   - PC metallophone keys A–K (specifically `F` = Fa4 and `G` = Sol4)
 *   - live rhythm tapping on `Space` during an active judged performance
 *   - certified assessment mode (blocks loop toggle `L`)
 */
export function resolveProjectorShortcut(
  input: ProjectorShortcutInput
): ProjectorShortcutAction | null {
  if (!input.classroomMode || input.modalOpen || input.defaultPrevented) {
    return null;
  }
  if (input.ctrlKey || input.metaKey || input.altKey) {
    return null;
  }
  if (input.targetIsContentEditable) {
    return null;
  }
  if (input.targetTagName && EDITABLE_TAGS.has(input.targetTagName.toUpperCase())) {
    return null;
  }

  switch (input.code) {
    case 'Space':
      // During live student rhythm performance (non-reference), Space taps the beat.
      if (input.rhythmKeysEnabled && input.isPlaying && !input.isReferencePlayback) {
        return null;
      }
      return 'toggle_play';
    case 'KeyR':
      return 'reset';
    case 'KeyM':
      return 'toggle_metronome';
    case 'KeyG':
      // Never collide with Virtual Metallophone Sol4 (KeyG).
      if (input.metallophoneKeysEnabled) return null;
      return 'toggle_gap_click';
    case 'KeyL':
      if (input.isAssessmentMode) return null;
      return 'toggle_loop';
    case 'KeyF':
      // Never collide with Virtual Metallophone Fa4 (KeyF).
      if (input.metallophoneKeysEnabled) return null;
      return 'toggle_fullscreen';
    default:
      return null;
  }
}

export const PROJECTOR_SHORTCUT_LEGEND: ReadonlyArray<{
  key: string;
  label: string;
  collidesWithMetallophone?: boolean;
}> = [
  { key: 'Espacio', label: 'Reproducir / Pausar' },
  { key: 'R', label: 'Reiniciar' },
  { key: 'M', label: 'Metrónomo' },
  { key: 'G', label: 'Gap-Click', collidesWithMetallophone: true },
  { key: 'L', label: 'Bucle A–B' },
  { key: 'F', label: 'Pantalla completa', collidesWithMetallophone: true },
] as const;
