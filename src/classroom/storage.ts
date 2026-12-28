import type {
  CalibrationDeviceType,
  PracticeHistoryEntry,
  TeacherPreset,
} from '../contracts/v2Types';

export interface StudentProfile {
  studentName: string;
  studentCourse: string;
}

export interface TeacherLockState {
  locked: boolean;
  pin: string | null;
}

export interface CloudSettings {
  apiUrl: string;
  teacherApiKey: string;
  useLocalMock: boolean;
}

export interface StudentCloudSession {
  joinCode: string;
  studentEmail: string;
  studentName: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const STORAGE_KEYS = {
  HISTORY: 'rhythm_academy_practice_history_v2',
  PROFILE: 'rhythm_academy_student_profile_v2',
  TEACHER_LOCK: 'rhythm_academy_teacher_lock_v2',
  TEACHER_PRESETS: 'rhythm_academy_teacher_presets_v2',
  CLOUD_SETTINGS: 'rhythm_academy_cloud_settings_v3',
  STUDENT_CLOUD_SESSION: 'rhythm_academy_student_session_v3',
  OFFLINE_SYNC_QUEUE: 'rhythm_academy_offline_sync_queue_v3',
} as const;

const MAX_HISTORY_ENTRIES = 200;

const memoryFallback = new Map<string, string>();

const fallbackStorage: StorageLike = {
  getItem(key: string): string | null {
    return memoryFallback.has(key) ? (memoryFallback.get(key) ?? null) : null;
  },
  setItem(key: string, value: string): void {
    memoryFallback.set(key, value);
  },
  removeItem(key: string): void {
    memoryFallback.delete(key);
  },
};

function getSafeStorage(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked or unavailable localStorage
  }
  return fallbackStorage;
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadStudentProfile(storage?: StorageLike): StudentProfile {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<Partial<StudentProfile>>(
    store.getItem(STORAGE_KEYS.PROFILE),
    {}
  );
  return {
    studentName: typeof parsed.studentName === 'string' ? parsed.studentName : '',
    studentCourse: typeof parsed.studentCourse === 'string' ? parsed.studentCourse : '',
  };
}

export function saveStudentProfile(
  profile: StudentProfile,
  storage?: StorageLike
): StudentProfile {
  const normalized: StudentProfile = {
    studentName: profile.studentName.trim(),
    studentCourse: profile.studentCourse.trim(),
  };
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(normalized));
  } catch {
    // ignore quota errors
  }
  return normalized;
}

export function loadPracticeHistory(storage?: StorageLike): PracticeHistoryEntry[] {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<unknown>(store.getItem(STORAGE_KEYS.HISTORY), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is PracticeHistoryEntry =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as PracticeHistoryEntry).id === 'string' &&
      typeof (entry as PracticeHistoryEntry).score_title === 'string' &&
      typeof (entry as PracticeHistoryEntry).total_score === 'number'
  );
}

export function appendPracticeHistory(
  entry: PracticeHistoryEntry,
  storage?: StorageLike
): PracticeHistoryEntry[] {
  const current = loadPracticeHistory(storage);
  const next = [entry, ...current].slice(0, MAX_HISTORY_ENTRIES);
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function clearPracticeHistory(storage?: StorageLike): void {
  const store = getSafeStorage(storage);
  try {
    store.removeItem(STORAGE_KEYS.HISTORY);
  } catch {
    // ignore
  }
}

export function loadTeacherLockState(storage?: StorageLike): TeacherLockState {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<Partial<TeacherLockState>>(
    store.getItem(STORAGE_KEYS.TEACHER_LOCK),
    {}
  );
  return {
    locked: Boolean(parsed.locked),
    pin: typeof parsed.pin === 'string' && parsed.pin.length > 0 ? parsed.pin : null,
  };
}

export function saveTeacherLockState(
  state: TeacherLockState,
  storage?: StorageLike
): TeacherLockState {
  const normalized: TeacherLockState = {
    locked: Boolean(state.locked),
    pin: state.pin && state.pin.trim().length > 0 ? state.pin.trim() : null,
  };
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.TEACHER_LOCK, JSON.stringify(normalized));
  } catch {
    // ignore
  }
  return normalized;
}

export function verifyTeacherLockPin(
  pin: string,
  storage?: StorageLike
): boolean {
  const state = loadTeacherLockState(storage);
  if (!state.pin) return true;
  return state.pin === pin.trim();
}

export function loadTeacherPresets(storage?: StorageLike): TeacherPreset[] {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<unknown>(store.getItem(STORAGE_KEYS.TEACHER_PRESETS), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is TeacherPreset =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as TeacherPreset).id === 'string' &&
      typeof (item as TeacherPreset).label === 'string' &&
      typeof (item as TeacherPreset).offset_ms === 'number'
  );
}

export function saveTeacherPreset(
  preset: {
    id?: string;
    label: string;
    device_type: CalibrationDeviceType;
    offset_ms: number;
  },
  storage?: StorageLike
): TeacherPreset[] {
  const current = loadTeacherPresets(storage);
  const id =
    preset.id && preset.id.trim().length > 0
      ? preset.id.trim()
      : `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const entry: TeacherPreset = {
    id,
    label: preset.label.trim() || 'Equipo sin nombre',
    device_type: preset.device_type,
    offset_ms: Math.round(preset.offset_ms * 10) / 10,
    saved_at_iso: new Date().toISOString(),
  };
  const existingIdx = current.findIndex((p) => p.id === id);
  const next =
    existingIdx >= 0
      ? current.map((p, i) => (i === existingIdx ? entry : p))
      : [entry, ...current];
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.TEACHER_PRESETS, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function deleteTeacherPreset(
  presetId: string,
  storage?: StorageLike
): TeacherPreset[] {
  const current = loadTeacherPresets(storage);
  const next = current.filter((p) => p.id !== presetId);
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.TEACHER_PRESETS, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function resetMemoryStorageFallback(): void {
  memoryFallback.clear();
}

export function loadCloudSettings(storage?: StorageLike): CloudSettings {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<Partial<CloudSettings>>(
    store.getItem(STORAGE_KEYS.CLOUD_SETTINGS),
    {}
  );
  const apiUrl = typeof parsed.apiUrl === 'string' ? parsed.apiUrl.trim() : '';
  const teacherApiKey =
    typeof parsed.teacherApiKey === 'string' ? parsed.teacherApiKey.trim() : '';
  const useLocalMock =
    typeof parsed.useLocalMock === 'boolean' ? parsed.useLocalMock : apiUrl.length === 0;
  return {
    apiUrl,
    teacherApiKey,
    useLocalMock,
  };
}

export function saveCloudSettings(
  settings: CloudSettings,
  storage?: StorageLike
): CloudSettings {
  const normalized: CloudSettings = {
    apiUrl: settings.apiUrl.trim(),
    teacherApiKey: settings.teacherApiKey.trim(),
    useLocalMock: Boolean(settings.useLocalMock),
  };
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.CLOUD_SETTINGS, JSON.stringify(normalized));
  } catch {
    // ignore quota errors
  }
  return normalized;
}

export function loadStudentCloudSession(
  storage?: StorageLike
): StudentCloudSession {
  const store = getSafeStorage(storage);
  const parsed = safeJsonParse<Partial<StudentCloudSession>>(
    store.getItem(STORAGE_KEYS.STUDENT_CLOUD_SESSION),
    {}
  );
  return {
    joinCode:
      typeof parsed.joinCode === 'string' ? parsed.joinCode.trim().toUpperCase() : '',
    studentEmail:
      typeof parsed.studentEmail === 'string'
        ? parsed.studentEmail.trim().toLowerCase()
        : '',
    studentName:
      typeof parsed.studentName === 'string' ? parsed.studentName.trim() : '',
  };
}

export function saveStudentCloudSession(
  session: StudentCloudSession,
  storage?: StorageLike
): StudentCloudSession {
  const normalized: StudentCloudSession = {
    joinCode: session.joinCode.trim().toUpperCase(),
    studentEmail: session.studentEmail.trim().toLowerCase(),
    studentName: session.studentName.trim(),
  };
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.STUDENT_CLOUD_SESSION, JSON.stringify(normalized));
  } catch {
    // ignore quota errors
  }
  return normalized;
}

export function clearStudentCloudSession(storage?: StorageLike): void {
  const store = getSafeStorage(storage);
  try {
    store.removeItem(STORAGE_KEYS.STUDENT_CLOUD_SESSION);
  } catch {
    // ignore
  }
}
