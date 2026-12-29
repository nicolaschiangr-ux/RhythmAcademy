import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type {
  DifficultyProfile,
  PedagogicalReport,
} from '@rhythm-academy/judge-core';
import type {
  RhythmPackItem,
  RhythmPackV1,
  StudentItemResult,
  StudentSubmissionJSON,
} from '../contracts/v2Types';

/** Safe upper bound per Google Sheets cell (actual Sheets limit is 50,000 chars). */
export const MAX_SHEETS_PACK_CHARS = 48_000;
/** Prefix marking gzip+Base64 encoded RhythmPack payloads. */
export const GZIP_PACK_PREFIX = 'gz:';

const BASE64_CHUNK_SIZE = 32_768;

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

function base64ToUint8(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Compresses a serialized RhythmPack JSON string using gzip (level 9) + Base64
 * with the `gz:` prefix so it fits comfortably inside Google Sheets' 50,000-char cell limit.
 *
 * Throws an explicit error if the resulting string still exceeds `MAX_SHEETS_PACK_CHARS` (48,000).
 */
export function compressPackJson(raw: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('El contenido pack_json está vacío.');
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith(GZIP_PACK_PREFIX)) {
    if (trimmed.length > MAX_SHEETS_PACK_CHARS) {
      throw new Error(
        `El paquete comprimido pesa ${trimmed.length.toLocaleString('es-CL')} caracteres y supera el límite seguro de ${MAX_SHEETS_PACK_CHARS.toLocaleString('es-CL')} caracteres por celda en Google Sheets. Divide la obra o reduce el número de ejercicios.`
      );
    }
    return trimmed;
  }

  const compressedBytes = gzipSync(strToU8(raw), { level: 9 });
  const encoded = `${GZIP_PACK_PREFIX}${uint8ToBase64(compressedBytes)}`;
  if (encoded.length > MAX_SHEETS_PACK_CHARS) {
    throw new Error(
      `La partitura/paquete aún comprimido pesa ${encoded.length.toLocaleString('es-CL')} caracteres y supera el límite seguro de ${MAX_SHEETS_PACK_CHARS.toLocaleString('es-CL')} caracteres por celda en Google Sheets. Divide la obra o reduce el número de ejercicios.`
    );
  }
  return encoded;
}

/**
 * Decompresses a `gz:`-prefixed RhythmPack payload back to JSON text.
 * Plain JSON strings pass through unchanged for backward compatibility.
 */
export function decompressPackJson(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('El contenido pack_json debe ser una cadena de texto.');
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith(GZIP_PACK_PREFIX)) {
    return raw;
  }
  const b64 = trimmed.slice(GZIP_PACK_PREFIX.length);
  if (!b64) {
    throw new Error('El paquete pack_json comprimido está vacío o dañado.');
  }
  try {
    const bytes = base64ToUint8(b64);
    return strFromU8(gunzipSync(bytes));
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Base64/gzip inválido';
    throw new Error(`No se pudo descomprimir el paquete .rhythmpack: ${detail}`);
  }
}

const VALID_PROFILES = new Set<DifficultyProfile>([
  'Estudiante',
  'Académico',
  'Conservatorio',
]);
const VALID_ROLE_MODES = new Set<'practice' | 'assessment'>(['practice', 'assessment']);
const VALID_SCORING_RULES = new Set<'single' | 'best_of_n'>(['single', 'best_of_n']);

function assertNonEmptyString(val: unknown, field: string): string {
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`Campo inválido o vacío en .rhythmpack: "${field}"`);
  }
  return val.trim();
}

function validatePackItem(raw: unknown, idx: number): RhythmPackItem {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Ítem ${idx + 1} inválido en .rhythmpack.`);
  }
  const obj = raw as Record<string, unknown>;
  return {
    id: assertNonEmptyString(obj.id, `items[${idx}].id`),
    title: assertNonEmptyString(obj.title, `items[${idx}].title`),
    level: typeof obj.level === 'string' && obj.level.trim().length > 0
      ? obj.level.trim()
      : 'General',
    musicxml_path_or_inline: assertNonEmptyString(
      obj.musicxml_path_or_inline,
      `items[${idx}].musicxml_path_or_inline`
    ),
  };
}

/**
 * Serializes a RhythmPack v1.0 definition to formatted JSON text (.rhythmpack).
 */
export function serializeRhythmPack(pack: RhythmPackV1): string {
  const normalized: RhythmPackV1 = {
    schema_version: '1.0',
    pack_id: assertNonEmptyString(pack.pack_id, 'pack_id'),
    title: assertNonEmptyString(pack.title, 'title'),
    author: typeof pack.author === 'string' && pack.author.trim().length > 0
      ? pack.author.trim()
      : 'Docente',
    role_mode: VALID_ROLE_MODES.has(pack.role_mode) ? pack.role_mode : 'practice',
    locked_profile: VALID_PROFILES.has(pack.locked_profile)
      ? pack.locked_profile
      : 'Académico',
    locked_tempo_pct: Math.max(40, Math.min(120, Math.round(pack.locked_tempo_pct || 100))),
    max_attempts: Math.max(1, Math.min(50, Math.round(pack.max_attempts || 1))),
    scoring_rule: VALID_SCORING_RULES.has(pack.scoring_rule)
      ? pack.scoring_rule
      : 'single',
    ...(typeof pack.evaluate_dynamics === 'boolean'
      ? { evaluate_dynamics: pack.evaluate_dynamics }
      : {}),
    ...(typeof pack.evaluate_pitch === 'boolean'
      ? { evaluate_pitch: pack.evaluate_pitch }
      : {}),
    ...(typeof pack.two_hand_mode === 'boolean'
      ? { two_hand_mode: pack.two_hand_mode }
      : {}),
    items: (pack.items ?? []).map((item, idx) => validatePackItem(item, idx)),
  };

  if (normalized.items.length === 0) {
    throw new Error('Un archivo .rhythmpack debe contener al menos un ejercicio.');
  }

  return JSON.stringify(normalized, null, 2);
}

/**
 * Parses and strictly validates a .rhythmpack v1.0 JSON string.
 */
export function parseRhythmPack(raw: string): RhythmPackV1 {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('El archivo .rhythmpack está vacío.');
  }

  const decompressed = decompressPackJson(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(decompressed);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'JSON inválido';
    throw new Error(`No se pudo parsear el archivo .rhythmpack: ${detail}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Formato .rhythmpack inválido: se esperaba un objeto JSON.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schema_version !== undefined && obj.schema_version !== '1.0') {
    throw new Error(`Versión de .rhythmpack no soportada: "${String(obj.schema_version)}"`);
  }

  const roleMode = obj.role_mode;
  if (typeof roleMode !== 'string' || !VALID_ROLE_MODES.has(roleMode as 'practice' | 'assessment')) {
    throw new Error(`role_mode inválido en .rhythmpack: "${String(roleMode)}"`);
  }

  const profile = obj.locked_profile;
  if (typeof profile !== 'string' || !VALID_PROFILES.has(profile as DifficultyProfile)) {
    throw new Error(`locked_profile inválido en .rhythmpack: "${String(profile)}"`);
  }

  const scoringRule = obj.scoring_rule;
  if (
    typeof scoringRule !== 'string' ||
    !VALID_SCORING_RULES.has(scoringRule as 'single' | 'best_of_n')
  ) {
    throw new Error(`scoring_rule inválido en .rhythmpack: "${String(scoringRule)}"`);
  }

  const tempoPct = Number(obj.locked_tempo_pct);
  if (!Number.isFinite(tempoPct) || tempoPct < 40 || tempoPct > 120) {
    throw new Error('locked_tempo_pct debe estar entre 40 y 120.');
  }

  const maxAttempts = Number(obj.max_attempts);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('max_attempts debe ser un entero mayor o igual a 1.');
  }

  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    throw new Error('El .rhythmpack debe incluir al menos un ítem en "items".');
  }

  const items = obj.items.map((item, idx) => validatePackItem(item, idx));
  const uniqueIds = new Set<string>();
  for (const item of items) {
    if (uniqueIds.has(item.id)) {
      throw new Error(`ID de ítem duplicado en .rhythmpack: "${item.id}"`);
    }
    uniqueIds.add(item.id);
  }

  return {
    schema_version: '1.0',
    pack_id: assertNonEmptyString(obj.pack_id, 'pack_id'),
    title: assertNonEmptyString(obj.title, 'title'),
    author:
      typeof obj.author === 'string' && obj.author.trim().length > 0
        ? obj.author.trim()
        : 'Docente',
    role_mode: roleMode as 'practice' | 'assessment',
    locked_profile: profile as DifficultyProfile,
    locked_tempo_pct: tempoPct,
    max_attempts: maxAttempts,
    scoring_rule: scoringRule as 'single' | 'best_of_n',
    ...(typeof obj.evaluate_dynamics === 'boolean'
      ? { evaluate_dynamics: obj.evaluate_dynamics }
      : {}),
    ...(typeof obj.evaluate_pitch === 'boolean'
      ? { evaluate_pitch: obj.evaluate_pitch }
      : {}),
    ...(typeof obj.two_hand_mode === 'boolean'
      ? { two_hand_mode: obj.two_hand_mode }
      : {}),
    items,
  };
}

export interface BestAttemptSelection {
  selected_index: number;
  selected_report: PedagogicalReport;
  considered_attempts: PedagogicalReport[];
}

/**
 * Selects the official attempt according to scoring rule:
 * - 'single': always uses the first attempt (index 0)
 * - 'best_of_n': picks the highest total_score within the first maxAttempts
 *   (tie-breaker: higher centered_score, then lower std_dev_ms)
 */
export function computeBestAttempt(
  attempts: PedagogicalReport[],
  rule: 'single' | 'best_of_n',
  maxAttempts: number
): BestAttemptSelection {
  if (attempts.length === 0) {
    throw new Error('No hay intentos registrados para seleccionar.');
  }

  const limit = Math.max(1, Math.min(attempts.length, Math.round(maxAttempts || 1)));
  const considered = attempts.slice(0, limit);

  if (rule === 'single' || considered.length === 1) {
    return {
      selected_index: 0,
      selected_report: considered[0],
      considered_attempts: considered,
    };
  }

  let bestIdx = 0;
  for (let i = 1; i < considered.length; i++) {
    const curr = considered[i];
    const best = considered[bestIdx];
    if (curr.total_score > best.total_score + 1e-9) {
      bestIdx = i;
    } else if (Math.abs(curr.total_score - best.total_score) <= 1e-9) {
      const currCentered = curr.centered_score ?? curr.total_score;
      const bestCentered = best.centered_score ?? best.total_score;
      if (currCentered > bestCentered + 1e-9) {
        bestIdx = i;
      } else if (
        Math.abs(currCentered - bestCentered) <= 1e-9 &&
        curr.std_dev_ms < best.std_dev_ms
      ) {
        bestIdx = i;
      }
    }
  }

  return {
    selected_index: bestIdx,
    selected_report: considered[bestIdx],
    considered_attempts: considered,
  };
}

export interface CreateSubmissionInput {
  pack: RhythmPackV1;
  studentName: string;
  studentCourse: string;
  attemptsByItemId: Record<string, PedagogicalReport[]>;
  submittedAtIso?: string;
}

/**
 * Builds a consolidated StudentSubmissionJSON payload from a RhythmPack and
 * recorded attempts per item ID.
 */
export function createStudentSubmission(
  input: CreateSubmissionInput
): StudentSubmissionJSON {
  const { pack, studentName, studentCourse, attemptsByItemId } = input;
  const items: StudentItemResult[] = [];

  for (const item of pack.items) {
    const rawAttempts = attemptsByItemId[item.id] ?? [];
    if (rawAttempts.length === 0) continue;

    const effectiveMax = pack.scoring_rule === 'single' ? 1 : Math.max(1, pack.max_attempts);
    const selection = computeBestAttempt(rawAttempts, pack.scoring_rule, effectiveMax);
    const selectedReport = selection.selected_report;

    items.push({
      item_id: item.id,
      item_title: item.title,
      attempts_used: selection.considered_attempts.length,
      max_attempts: pack.max_attempts,
      selected_score: Math.round(selectedReport.total_score * 10) / 10,
      selected_centered_score:
        Math.round((selectedReport.centered_score ?? selectedReport.total_score) * 10) / 10,
      best_attempt_index: selection.selected_index,
      selected_report: selectedReport,
      all_attempts: selection.considered_attempts,
    });
  }

  const overallScore =
    items.length > 0
      ? Math.round(
          (items.reduce((acc, it) => acc + it.selected_score, 0) / items.length) * 10
        ) / 10
      : 0;

  const overallCenteredScore =
    items.length > 0
      ? Math.round(
          (items.reduce((acc, it) => acc + it.selected_centered_score, 0) / items.length) * 10
        ) / 10
      : 0;

  return {
    submission_version: '1.0',
    submitted_at_iso: input.submittedAtIso ?? new Date().toISOString(),
    student_name: studentName.trim() || 'Estudiante sin nombre',
    student_course: studentCourse.trim() || 'Sin curso',
    pack_id: pack.pack_id,
    pack_title: pack.title,
    role_mode: pack.role_mode,
    scoring_rule: pack.scoring_rule,
    overall_score: overallScore,
    overall_centered_score: overallCenteredScore,
    items,
  };
}
