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
  /** Always `null` when loaded/persisted; plain-text PINs are never stored. */
  pin: string | null;
  pinHash?: string | null;
}

export interface CloudSettings {
  apiUrl: string;
  teacherApiKey: string;
  useLocalMock: boolean;
  rememberApiKey?: boolean;
  backendProvider?: 'auto' | 'apps-script' | 'cloudflare-d1';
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
  TEACHER_API_KEY_SESSION: 'rhythm_academy_teacher_api_key_session_v3',
  STUDENT_CLOUD_SESSION: 'rhythm_academy_student_session_v3',
  OFFLINE_SYNC_QUEUE: 'rhythm_academy_offline_sync_queue_v3',
} as const;

const MAX_HISTORY_ENTRIES = 200;
const SHA256_HASH_PREFIX = 'sha256:';
const SHA256_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

const memoryFallback = new Map<string, string>();
const sessionMemoryFallback = new Map<string, string>();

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

const fallbackSessionStorage: StorageLike = {
  getItem(key: string): string | null {
    return sessionMemoryFallback.has(key)
      ? (sessionMemoryFallback.get(key) ?? null)
      : null;
  },
  setItem(key: string, value: string): void {
    sessionMemoryFallback.set(key, value);
  },
  removeItem(key: string): void {
    sessionMemoryFallback.delete(key);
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

function getSafeSessionStorage(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Blocked or unavailable sessionStorage
  }
  return fallbackSessionStorage;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

/**
 * Pure synchronous FIPS 180-4 SHA-256 returning lowercase 64-char hex.
 */
export function sha256HexSync(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  }
  return diff === 0;
}

/**
 * Hashes a teacher lock PIN as `sha256:<64-char-hex>`.
 * Idempotent if the value is already hashed.
 */
export function hashTeacherPin(pin: string): string {
  const trimmed = pin.trim();
  if (SHA256_HASH_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return `${SHA256_HASH_PREFIX}${sha256HexSync(trimmed)}`;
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
  const parsed = safeJsonParse<{
    locked?: boolean;
    pin?: string | null;
    pinHash?: string | null;
  }>(store.getItem(STORAGE_KEYS.TEACHER_LOCK), {});

  let pinHash: string | null = null;
  if (typeof parsed.pinHash === 'string' && parsed.pinHash.trim().length > 0) {
    pinHash = hashTeacherPin(parsed.pinHash);
  } else if (typeof parsed.pin === 'string' && parsed.pin.trim().length > 0) {
    // Migrate legacy plain-text PIN into SHA-256 hash in memory
    pinHash = hashTeacherPin(parsed.pin);
  }

  return {
    locked: Boolean(parsed.locked),
    pin: null,
    pinHash,
  };
}

export function saveTeacherLockState(
  state: TeacherLockState,
  storage?: StorageLike
): TeacherLockState {
  const rawHash =
    typeof state.pinHash === 'string' && state.pinHash.trim().length > 0
      ? hashTeacherPin(state.pinHash)
      : typeof state.pin === 'string' && state.pin.trim().length > 0
        ? hashTeacherPin(state.pin)
        : null;

  const persisted = {
    locked: Boolean(state.locked),
    pinHash: rawHash,
  };
  const store = getSafeStorage(storage);
  try {
    store.setItem(STORAGE_KEYS.TEACHER_LOCK, JSON.stringify(persisted));
  } catch {
    // ignore
  }
  return {
    locked: persisted.locked,
    pin: null,
    pinHash: persisted.pinHash,
  };
}

export function verifyTeacherLockPin(
  pin: string,
  storage?: StorageLike
): boolean {
  const state = loadTeacherLockState(storage);
  if (!state.pinHash) return true;
  return constantTimeHexEqual(hashTeacherPin(pin.trim()), state.pinHash);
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
  sessionMemoryFallback.clear();
}

export function loadCloudSettings(
  storage?: StorageLike,
  sessionStorage?: StorageLike
): CloudSettings {
  const store = getSafeStorage(storage);
  const sessionStore = getSafeSessionStorage(sessionStorage);
  const parsed = safeJsonParse<Partial<CloudSettings>>(
    store.getItem(STORAGE_KEYS.CLOUD_SETTINGS),
    {}
  );
  const apiUrl = typeof parsed.apiUrl === 'string' ? parsed.apiUrl.trim() : '';
  const rememberApiKey = Boolean(parsed.rememberApiKey);
  const sessionKey = (sessionStore.getItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION) ?? '').trim();
  const localKey =
    typeof parsed.teacherApiKey === 'string' ? parsed.teacherApiKey.trim() : '';
  const teacherApiKey = sessionKey || localKey;
  const useLocalMock =
    typeof parsed.useLocalMock === 'boolean' ? parsed.useLocalMock : apiUrl.length === 0;
  const backendProvider =
    parsed.backendProvider === 'apps-script' ||
    parsed.backendProvider === 'cloudflare-d1' ||
    parsed.backendProvider === 'auto'
      ? parsed.backendProvider
      : undefined;
  return {
    apiUrl,
    teacherApiKey,
    useLocalMock,
    rememberApiKey,
    ...(backendProvider ? { backendProvider } : {}),
  };
}

export function saveCloudSettings(
  settings: CloudSettings,
  storage?: StorageLike,
  sessionStorage?: StorageLike
): CloudSettings {
  const rememberApiKey = Boolean(settings.rememberApiKey);
  const backendProvider =
    settings.backendProvider === 'apps-script' ||
    settings.backendProvider === 'cloudflare-d1' ||
    settings.backendProvider === 'auto'
      ? settings.backendProvider
      : undefined;
  const normalized: CloudSettings = {
    apiUrl: settings.apiUrl.trim(),
    teacherApiKey: settings.teacherApiKey.trim(),
    useLocalMock: Boolean(settings.useLocalMock),
    rememberApiKey,
    ...(backendProvider ? { backendProvider } : {}),
  };
  const store = getSafeStorage(storage);
  const sessionStore = getSafeSessionStorage(sessionStorage);
  const persistedLocal: CloudSettings = {
    apiUrl: normalized.apiUrl,
    teacherApiKey: rememberApiKey ? normalized.teacherApiKey : '',
    useLocalMock: normalized.useLocalMock,
    rememberApiKey,
    ...(backendProvider ? { backendProvider } : {}),
  };
  try {
    store.setItem(STORAGE_KEYS.CLOUD_SETTINGS, JSON.stringify(persistedLocal));
    if (rememberApiKey) {
      sessionStore.removeItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION);
    } else if (normalized.teacherApiKey) {
      sessionStore.setItem(
        STORAGE_KEYS.TEACHER_API_KEY_SESSION,
        normalized.teacherApiKey
      );
    } else {
      sessionStore.removeItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION);
    }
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
