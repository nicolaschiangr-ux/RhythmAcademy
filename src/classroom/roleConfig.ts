import type {
  AppRole,
  AssignmentRecord,
  RoleCapabilities,
} from '../contracts/classroomTypes';
import { loadCloudSettings, type StorageLike } from './storage';

const VALID_ROLES = new Set<AppRole>(['teacher', 'student', 'hybrid', 'showcase']);

export interface ShowcaseCuratedWork {
  readonly scoreId: string;
  readonly file: string;
  readonly badge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly hint: string;
}

export const SHOWCASE_CURATED_WORKS: readonly ShowcaseCuratedWork[] = [
  {
    scoreId: 'curr:L3_01_dinamicas_articulaciones.musicxml',
    file: 'L3_01_dinamicas_articulaciones.musicxml',
    badge: 'L3 · Expresión',
    title: 'Dinámicas y Articulaciones',
    subtitle: 'Crescendo/diminuendo, staccato, tenuto y marcato',
    hint: '1 voz · Espacio / J / F',
  },
  {
    scoreId: 'curr:L4_01_polirritmia_dos_manos.musicxml',
    file: 'L4_01_polirritmia_dos_manos.musicxml',
    badge: 'L4 · Polirritmia 3:2',
    title: 'Polirritmia a Dos Manos',
    subtitle: 'Tresillos contra corcheas en dos voces simultáneas',
    hint: '2 manos · F (Izq) · J (Der)',
  },
  {
    scoreId: 'curr:L_MEL_01_solfeo_do_mayor.musicxml',
    file: 'L_MEL_01_solfeo_do_mayor.musicxml',
    badge: 'L-MEL-01 · Melódico',
    title: 'Solfeo en Do Mayor',
    subtitle: 'Lectura tonal con afinador YIN y teclado virtual Do4–Do5',
    hint: 'Melódico · Teclado / MIDI / Mic',
  },
] as const;

function readViteEnv(key: 'VITE_APP_ROLE' | 'VITE_CLASSROOM_API_URL' | 'VITE_APP_VERSION'): string | undefined {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      const value = import.meta.env[key];
      return typeof value === 'string' ? value : undefined;
    }
  } catch {
    // Non-Vite runtime fallback
  }
  return undefined;
}

/**
 * Resolves the active application role from an explicit override or VITE_APP_ROLE.
 * Defaults to 'hybrid' when unset or unrecognized.
 */
export function getAppRole(envRole?: string): AppRole {
  const raw = (envRole ?? readViteEnv('VITE_APP_ROLE') ?? '').trim().toLowerCase();
  if (VALID_ROLES.has(raw as AppRole)) {
    return raw as AppRole;
  }
  return 'hybrid';
}

/**
 * Resolves the configured Classroom API endpoint URL from saved settings or build env.
 * Always returns empty string in static showcase mode.
 */
export function getConfiguredApiUrl(storage?: StorageLike, envRole?: string): string {
  if (getAppRole(envRole) === 'showcase') {
    return '';
  }
  const saved = loadCloudSettings(storage).apiUrl.trim();
  if (saved.length > 0) {
    return saved;
  }
  return (readViteEnv('VITE_CLASSROOM_API_URL') ?? '').trim();
}

/**
 * Returns the client application version used in submission audit metadata.
 */
export function getAppVersion(): string {
  const envVersion = (readViteEnv('VITE_APP_VERSION') ?? '').trim();
  return envVersion.length > 0 ? envVersion : '3.0.0';
}

/**
 * Computes exact UI and workflow permissions for the given role and active assignment.
 */
export function getRoleCapabilities(
  role: AppRole,
  activeAssignment?: AssignmentRecord | null
): RoleCapabilities {
  if (role === 'teacher') {
    return {
      role,
      canSwitchRole: false,
      canOpenTeacherDashboard: true,
      canUploadFreeScore: true,
      canUsePackBuilder: true,
      canUseProjectorMode: true,
      canEditTeacherPin: true,
      canEditCalibration: true,
      canListenExample: true,
      canUseWaitMode: true,
      canChangeProfile: true,
      canChangeSpeed: true,
      canToggleTwoHand: true,
      canToggleMelodic: true,
      canToggleDynamics: true,
      canUseLoop: true,
      canUseMuteBars: true,
      canUseSubdivision: true,
      canExportRawFiles: true,
    };
  }

  if (role === 'hybrid') {
    return {
      role,
      canSwitchRole: true,
      canOpenTeacherDashboard: true,
      canUploadFreeScore: true,
      canUsePackBuilder: true,
      canUseProjectorMode: true,
      canEditTeacherPin: true,
      canEditCalibration: true,
      canListenExample: true,
      canUseWaitMode: true,
      canChangeProfile: true,
      canChangeSpeed: true,
      canToggleTwoHand: true,
      canToggleMelodic: true,
      canToggleDynamics: true,
      canUseLoop: true,
      canUseMuteBars: true,
      canUseSubdivision: true,
      canExportRawFiles: true,
    };
  }

  if (role === 'showcase') {
    return {
      role,
      canSwitchRole: false,
      canOpenTeacherDashboard: false,
      canUploadFreeScore: false,
      canUsePackBuilder: false,
      canUseProjectorMode: false,
      canEditTeacherPin: false,
      canEditCalibration: true,
      canListenExample: true,
      canUseWaitMode: true,
      canChangeProfile: true,
      canChangeSpeed: true,
      canToggleTwoHand: true,
      canToggleMelodic: true,
      canToggleDynamics: true,
      canUseLoop: true,
      canUseMuteBars: true,
      canUseSubdivision: true,
      canExportRawFiles: false,
    };
  }

  // Student role
  if (!activeAssignment) {
    return {
      role,
      canSwitchRole: false,
      canOpenTeacherDashboard: false,
      canUploadFreeScore: false,
      canUsePackBuilder: false,
      canUseProjectorMode: false,
      canEditTeacherPin: false,
      canEditCalibration: true,
      canListenExample: true,
      canUseWaitMode: true,
      canChangeProfile: false,
      canChangeSpeed: false,
      canToggleTwoHand: false,
      canToggleMelodic: false,
      canToggleDynamics: false,
      canUseLoop: false,
      canUseMuteBars: false,
      canUseSubdivision: false,
      canExportRawFiles: false,
    };
  }

  const isPractice = activeAssignment.role_mode === 'practice';

  return {
    role,
    canSwitchRole: false,
    canOpenTeacherDashboard: false,
    canUploadFreeScore: false,
    canUsePackBuilder: false,
    canUseProjectorMode: false,
    canEditTeacherPin: false,
    canEditCalibration: Boolean(activeAssignment.allow_calibration_edit),
    canListenExample: Boolean(activeAssignment.allow_listen_example),
    canUseWaitMode: Boolean(activeAssignment.allow_wait_mode),
    canChangeProfile: false,
    canChangeSpeed: isPractice,
    canToggleTwoHand: false,
    canToggleMelodic: false,
    canToggleDynamics: false,
    canUseLoop: isPractice,
    canUseMuteBars: false,
    canUseSubdivision: isPractice,
    canExportRawFiles: false,
  };
}
