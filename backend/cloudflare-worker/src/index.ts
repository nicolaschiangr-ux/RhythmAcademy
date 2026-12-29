/**
 * RhythmAcademy Classroom Cloud — Cloudflare Workers + D1 (SQLite) + R2 Adapter
 *
 * Pure TypeScript, zero external dependencies, Web Standard APIs only.
 * Designed for Cloudflare Free Tier (<= 10 ms CPU/invocation, indexed D1 queries,
 * `.rhythmpack` blobs offloaded to R2 with `pack_r2_key` stored in SQLite).
 *
 * Implements the frozen v3.0 HTTP & HMAC-SHA256 contract from docs/CLASSROOM_CLOUD_SPEC.md
 * with byte-for-byte parity against src/classroom/receiptCrypto.ts.
 */

/* -------------------------------------------------------------------------- */
/*                     Structural Cloudflare Runtime Types                    */
/* -------------------------------------------------------------------------- */

export interface D1Meta {
  changes?: number;
  last_row_id?: number;
  rows_read?: number;
  rows_written?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: D1Meta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<D1Result<T>[]>;
}

export interface R2ObjectBody {
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: {
    contentType?: string;
  };
}

export interface R2PutOptions {
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
  customMetadata?: Record<string, string>;
}

export interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | null,
    options?: R2PutOptions
  ): Promise<unknown>;
  delete?(key: string): Promise<void>;
}

export interface WorkerEnv {
  DB: D1Database;
  PACKS?: R2Bucket;
  HMAC_SECRET?: string;
  TEACHER_API_KEY?: string;
  CORS_ALLOWED_ORIGINS?: string;
  APP_VERSION?: string;
  EMAIL_RELAY_URL?: string;
  EMAIL_RELAY_SECRET?: string;
}

export interface ExecutionContextLike {
  waitUntil?(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

/* -------------------------------------------------------------------------- */
/*                           Frozen Contract Types                            */
/* -------------------------------------------------------------------------- */

export type ClassroomBackendErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_JOIN_CODE'
  | 'COURSE_INACTIVE'
  | 'ASSIGNMENT_NOT_FOUND'
  | 'ASSIGNMENT_CLOSED'
  | 'ASSIGNMENT_PAST_DUE'
  | 'MAX_ATTEMPTS_EXCEEDED'
  | 'INVALID_PAYLOAD'
  | 'RECEIPT_NOT_FOUND'
  | 'SERVER_MISCONFIGURED'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';

export type AssignmentRoleMode = 'practice' | 'assessment';
export type DifficultyProfile = 'Estudiante' | 'Académico' | 'Conservatorio';
export type AssignmentScoringRule = 'single' | 'best_of_n';
export type AssignmentStatus = 'draft' | 'published' | 'closed';
export type SubmissionTendency = 'rushing' | 'dragging' | 'balanced';
export type EmailDeliveryStatus = 'sent' | 'failed' | 'skipped';
export type AuditActorRole = 'teacher' | 'student' | 'system';

export interface CourseRecord {
  course_id: string;
  name: string;
  academic_year: string;
  join_code: string;
  teacher_email: string;
  default_calibration_preset_json: string;
  active: boolean;
  created_at_iso: string;
}

export interface UnitRecord {
  unit_id: string;
  course_id: string;
  order_index: number;
  title: string;
  description: string;
  visible: boolean;
}

export interface AssignmentRecord {
  assignment_id: string;
  course_id: string;
  unit_id: string;
  title: string;
  instructions: string;
  pack_json: string;
  pack_r2_key?: string | null;
  role_mode: AssignmentRoleMode;
  locked_profile: DifficultyProfile;
  locked_tempo_pct: number;
  max_attempts: number;
  scoring_rule: AssignmentScoringRule;
  allow_listen_example: boolean;
  allow_wait_mode: boolean;
  allow_calibration_edit: boolean;
  due_at_iso: string | null;
  status: AssignmentStatus;
}

export interface StudentRecord {
  student_id: string;
  course_id: string;
  email: string;
  full_name: string;
  registered_at_iso: string;
}

export interface WeakMeasureSummary {
  measure: number;
  unrolled_measure: number;
  accuracy_pct: number;
  hit_events: number;
  total_events: number;
  mean_offset_ms: number;
}

export interface SubmissionRecord {
  submission_id: string;
  client_submission_uuid: string;
  receipt_code: string;
  hmac_signature: string;
  assignment_id: string;
  course_id: string;
  unit_id: string;
  student_email: string;
  student_name: string;
  attempt_number: number;
  total_score: number;
  centered_score: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  tendency: SubmissionTendency;
  structural_error_count: number;
  pitch_accuracy_pct: number | null;
  weakest_measures_json: string;
  summary_json: string;
  client_app_version: string;
  server_timestamp_iso: string;
  email_status: EmailDeliveryStatus;
}

export interface AuditLogRecord {
  log_id: string;
  actor_role: AuditActorRole;
  actor_id: string;
  action: string;
  target_id: string;
  timestamp_iso: string;
  detail: string;
}

export interface SubmissionFilter {
  course_id?: string;
  unit_id?: string;
  assignment_id?: string;
  student_email?: string;
  receipt_code?: string;
}

export interface ReceiptCanonicalFields {
  submission_id: string;
  assignment_id: string;
  course_id: string;
  student_email: string;
  attempt_number: number;
  total_score: number;
  centered_score: number;
  server_timestamp_iso: string;
}

export interface ParameterizedQuery {
  sql: string;
  params: unknown[];
}

/* -------------------------------------------------------------------------- */
/*                                 Constants                                  */
/* -------------------------------------------------------------------------- */

export const DEFAULT_APP_VERSION = '3.0.0';

/**
 * Ambiguity-free Base32-like alphabet (32 symbols; excludes I, O, 0, 1).
 * Byte-for-byte identical to src/classroom/receiptCrypto.ts.
 */
export const RECEIPT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const VALID_ROLE_MODES = new Set<AssignmentRoleMode>(['practice', 'assessment']);
const VALID_PROFILES = new Set<DifficultyProfile>([
  'Estudiante',
  'Académico',
  'Conservatorio',
]);
const VALID_SCORING_RULES = new Set<AssignmentScoringRule>(['single', 'best_of_n']);
const VALID_ASSIGNMENT_STATUSES = new Set<AssignmentStatus>([
  'draft',
  'published',
  'closed',
]);
const VALID_TENDENCIES = new Set<SubmissionTendency>([
  'rushing',
  'dragging',
  'balanced',
]);

const utf8Encoder = new TextEncoder();

/* -------------------------------------------------------------------------- */
/*                                Error Class                                 */
/* -------------------------------------------------------------------------- */

class WorkerApiError extends Error {
  readonly code: ClassroomBackendErrorCode;
  readonly status: number;

  constructor(code: ClassroomBackendErrorCode, message: string, status = 400) {
    super(message);
    this.name = 'WorkerApiError';
    this.code = code;
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/*               Crypto & Verification (Receipt Parity with v3)               */
/* -------------------------------------------------------------------------- */

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new WorkerApiError(
      'SERVER_MISCONFIGURED',
      'Web Crypto SubtleCrypto API no está disponible en este runtime.',
      500
    );
  }
  return subtle;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Builds the canonical pipe-delimited payload signed by HMAC-SHA256.
 * Matches docs/CLASSROOM_CLOUD_SPEC.md section 2 and src/classroom/receiptCrypto.ts byte-for-byte.
 */
export function buildCanonicalReceiptPayload(fields: ReceiptCanonicalFields): string {
  return [
    'v3',
    fields.submission_id,
    fields.assignment_id,
    fields.course_id,
    fields.student_email.trim().toLowerCase(),
    String(fields.attempt_number),
    Number(fields.total_score).toFixed(2),
    Number(fields.centered_score).toFixed(2),
    fields.server_timestamp_iso,
  ].join('|');
}

/**
 * Computes lowercase 64-char hex HMAC-SHA256 signature via Web Crypto API.
 */
export async function computeHmacSha256Hex(
  payload: string,
  secret: string
): Promise<string> {
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey(
    'raw',
    utf8Encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, utf8Encoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Derives human-verifiable code RA-YYYY-XXXX-XXXX from the first 8 bytes of HMAC-SHA256.
 */
export function deriveReceiptCode(
  hmacHex: string,
  serverTimestampIso: string
): string {
  const normalizedHex = hmacHex.trim().toLowerCase();
  if (normalizedHex.length < 16 || !/^[0-9a-f]+$/.test(normalizedHex.slice(0, 16))) {
    throw new Error('Invalid HMAC hex provided to deriveReceiptCode.');
  }

  let year = '';
  const match = /^(\d{4})/.exec(serverTimestampIso.trim());
  if (match) {
    year = match[1];
  } else {
    const parsed = new Date(serverTimestampIso);
    year = Number.isNaN(parsed.getTime())
      ? String(new Date().getUTCFullYear())
      : String(parsed.getUTCFullYear());
  }

  let chars = '';
  for (let i = 0; i < 8; i++) {
    const byte = parseInt(normalizedHex.slice(i * 2, i * 2 + 2), 16);
    chars += RECEIPT_ALPHABET[byte % RECEIPT_ALPHABET.length];
  }

  return `RA-${year}-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/**
 * Constant-time string comparison to avoid timing leaks on API keys and signatures.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = utf8Encoder.encode(a);
  const bytesB = utf8Encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0;
    const byteB = i < bytesB.length ? bytesB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Verifies both HMAC signature and derived receipt code for a stored submission row.
 */
export async function verifyReceiptSignature(
  record: Pick<
    SubmissionRecord,
    | 'submission_id'
    | 'assignment_id'
    | 'course_id'
    | 'student_email'
    | 'attempt_number'
    | 'total_score'
    | 'centered_score'
    | 'server_timestamp_iso'
    | 'hmac_signature'
    | 'receipt_code'
  >,
  secret: string
): Promise<boolean> {
  if (!record.hmac_signature || !record.receipt_code || !secret) {
    return false;
  }
  const canonical = buildCanonicalReceiptPayload(record);
  const expectedHmac = await computeHmacSha256Hex(canonical, secret);
  const expectedCode = deriveReceiptCode(expectedHmac, record.server_timestamp_iso);
  return (
    constantTimeEqual(expectedHmac, record.hmac_signature.trim().toLowerCase()) &&
    constantTimeEqual(expectedCode, record.receipt_code.trim().toUpperCase())
  );
}

/**
 * Masks a student's full name to uppercase initials (e.g., "María González" -> "M. G.").
 */
export function maskStudentInitials(fullName: string): string {
  const tokens = fullName
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return 'E.';
  }
  return tokens
    .map((token) => {
      const firstChar = Array.from(token)[0] ?? '';
      return `${firstChar.toUpperCase()}.`;
    })
    .join(' ');
}

/* -------------------------------------------------------------------------- */
/*                       Parameterized SQL Query Builder                      */
/* -------------------------------------------------------------------------- */

/**
 * Builds an index-friendly, fully parameterized SQL query for `list_submissions`.
 * Matches spec filters (`course_id`, `unit_id`, `assignment_id`, `student_email`, `receipt_code`).
 * Never interpolates user input into SQL strings.
 */
export function buildSubmissionsFilterQuery(
  filter?: SubmissionFilter,
  limit = 500
): ParameterizedQuery {
  const clauses: string[] = [];
  const params: unknown[] = [];

  const courseId = typeof filter?.course_id === 'string' ? filter.course_id.trim() : '';
  const unitId = typeof filter?.unit_id === 'string' ? filter.unit_id.trim() : '';
  const assignmentId =
    typeof filter?.assignment_id === 'string' ? filter.assignment_id.trim() : '';
  const studentEmail =
    typeof filter?.student_email === 'string'
      ? filter.student_email.trim().toLowerCase()
      : '';
  const receiptCode =
    typeof filter?.receipt_code === 'string'
      ? filter.receipt_code.trim().toUpperCase()
      : '';

  if (courseId) {
    clauses.push('course_id = ?');
    params.push(courseId);
  }
  if (unitId) {
    clauses.push('unit_id = ?');
    params.push(unitId);
  }
  if (assignmentId) {
    clauses.push('assignment_id = ?');
    params.push(assignmentId);
  }
  if (studentEmail) {
    clauses.push('student_email = ?');
    params.push(studentEmail);
  }
  if (receiptCode) {
    clauses.push('receipt_code = ?');
    params.push(receiptCode);
  }

  const whereSql = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
  const boundedLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(2000, Math.round(limit)) : 500;
  params.push(boundedLimit);

  return {
    sql: `SELECT submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status FROM submissions${whereSql} ORDER BY server_timestamp_iso DESC LIMIT ?`,
    params,
  };
}

/* -------------------------------------------------------------------------- */
/*                               CORS & Responses                             */
/* -------------------------------------------------------------------------- */

function buildCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const configured = (env.CORS_ALLOWED_ORIGINS ?? '*').trim();
  const requestOrigin = (request.headers.get('Origin') ?? '').trim();

  let allowOrigin = '*';
  if (configured !== '*' && configured.length > 0) {
    const allowedList = configured
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (requestOrigin && allowedList.includes(requestOrigin)) {
      allowOrigin = requestOrigin;
    } else if (allowedList.length > 0) {
      allowOrigin = allowedList[0];
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Teacher-Api-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonOk(
  data: unknown,
  corsHeaders: Record<string, string>,
  status = 200
): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function jsonError(
  err: unknown,
  corsHeaders: Record<string, string>
): Response {
  if (err instanceof WorkerApiError) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: { code: err.code, message: err.message },
      }),
      {
        status: err.status,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }
  const message =
    err instanceof Error && err.message ? err.message : 'Error interno del servidor.';
  return new Response(
    JSON.stringify({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message },
    }),
    {
      status: 500,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Utilities                                  */
/* -------------------------------------------------------------------------- */

function makeId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    const short = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    return `${prefix}_${Date.now().toString(36)}_${short}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function normalizeJoinCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
  }
  return fallback;
}

function boolToInt(value: boolean): number {
  return value ? 1 : 0;
}

function requireFiniteNumber(value: unknown, field: string): number {
  const num = Number(value);
  if (value === '' || value === null || value === undefined || !Number.isFinite(num)) {
    throw new WorkerApiError('INVALID_PAYLOAD', `Campo numérico inválido: ${field}.`, 400);
  }
  return num;
}

function isPastDue(dueAtIso: string | null | undefined, nowIso: string): boolean {
  if (!dueAtIso) return false;
  const dueMs = Date.parse(dueAtIso);
  if (Number.isNaN(dueMs)) return false;
  return Date.parse(nowIso) > dueMs;
}

function safeParseWeakMeasures(json: string): WeakMeasureSummary[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as WeakMeasureSummary[]) : [];
  } catch {
    return [];
  }
}

function getRequiredSecret(
  env: WorkerEnv,
  key: 'HMAC_SECRET' | 'TEACHER_API_KEY'
): string {
  const val = String(env[key] ?? '').trim();
  if (!val) {
    throw new WorkerApiError(
      'SERVER_MISCONFIGURED',
      `El secreto "${key}" no está configurado en el Worker.`,
      500
    );
  }
  return val;
}

function extractTeacherKey(request: Request, bodyApiKey: unknown): string {
  const headerKey = (request.headers.get('X-Teacher-Api-Key') ?? '').trim();
  if (headerKey) return headerKey;

  const authHeader = (request.headers.get('Authorization') ?? '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  return typeof bodyApiKey === 'string' ? bodyApiKey.trim() : '';
}

function requireTeacherAuth(
  request: Request,
  bodyApiKey: unknown,
  env: WorkerEnv
): void {
  const expected = getRequiredSecret(env, 'TEACHER_API_KEY');
  const provided = extractTeacherKey(request, bodyApiKey);
  if (!provided || !constantTimeEqual(provided, expected)) {
    throw new WorkerApiError(
      'UNAUTHORIZED',
      'TEACHER_API_KEY inválida o ausente.',
      401
    );
  }
}

function sanitizePackSegment(segment: string): string {
  return segment.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
}

function buildPackR2Key(courseId: string, assignmentId: string): string {
  return `packs/${sanitizePackSegment(courseId)}/${sanitizePackSegment(assignmentId)}.rhythmpack`;
}

function isValidPackR2Key(key: string): boolean {
  const trimmed = key.trim();
  return (
    trimmed.startsWith('packs/') &&
    !trimmed.includes('..') &&
    !trimmed.includes('\\') &&
    trimmed.length > 'packs/'.length &&
    trimmed.length <= 256
  );
}

/* -------------------------------------------------------------------------- */
/*                            Row Mappers (SQLite)                            */
/* -------------------------------------------------------------------------- */

function mapCourseRow(row: Record<string, unknown>): CourseRecord {
  return {
    course_id: String(row.course_id ?? ''),
    name: String(row.name ?? ''),
    academic_year: String(row.academic_year ?? ''),
    join_code: String(row.join_code ?? ''),
    teacher_email: String(row.teacher_email ?? ''),
    default_calibration_preset_json: String(
      row.default_calibration_preset_json ?? '{}'
    ),
    active: toBool(row.active, true),
    created_at_iso: String(row.created_at_iso ?? ''),
  };
}

function mapUnitRow(row: Record<string, unknown>): UnitRecord {
  return {
    unit_id: String(row.unit_id ?? ''),
    course_id: String(row.course_id ?? ''),
    order_index: Number(row.order_index ?? 1),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    visible: toBool(row.visible, true),
  };
}

function mapAssignmentRow(row: Record<string, unknown>): AssignmentRecord {
  return {
    assignment_id: String(row.assignment_id ?? ''),
    course_id: String(row.course_id ?? ''),
    unit_id: String(row.unit_id ?? ''),
    title: String(row.title ?? ''),
    instructions: String(row.instructions ?? ''),
    pack_json: String(row.pack_json ?? ''),
    pack_r2_key:
      row.pack_r2_key === null || row.pack_r2_key === undefined || row.pack_r2_key === ''
        ? null
        : String(row.pack_r2_key),
    role_mode: (String(row.role_mode ?? 'assessment') as AssignmentRoleMode),
    locked_profile: (String(row.locked_profile ?? 'Académico') as DifficultyProfile),
    locked_tempo_pct: Number(row.locked_tempo_pct ?? 100),
    max_attempts: Number(row.max_attempts ?? 3),
    scoring_rule: (String(row.scoring_rule ?? 'best_of_n') as AssignmentScoringRule),
    allow_listen_example: toBool(row.allow_listen_example, false),
    allow_wait_mode: toBool(row.allow_wait_mode, false),
    allow_calibration_edit: toBool(row.allow_calibration_edit, true),
    due_at_iso:
      row.due_at_iso === null || row.due_at_iso === undefined || row.due_at_iso === ''
        ? null
        : String(row.due_at_iso),
    status: (String(row.status ?? 'draft') as AssignmentStatus),
  };
}

function mapStudentRow(row: Record<string, unknown>): StudentRecord {
  return {
    student_id: String(row.student_id ?? ''),
    course_id: String(row.course_id ?? ''),
    email: String(row.email ?? ''),
    full_name: String(row.full_name ?? ''),
    registered_at_iso: String(row.registered_at_iso ?? ''),
  };
}

function mapSubmissionRow(row: Record<string, unknown>): SubmissionRecord {
  return {
    submission_id: String(row.submission_id ?? ''),
    client_submission_uuid: String(row.client_submission_uuid ?? ''),
    receipt_code: String(row.receipt_code ?? ''),
    hmac_signature: String(row.hmac_signature ?? ''),
    assignment_id: String(row.assignment_id ?? ''),
    course_id: String(row.course_id ?? ''),
    unit_id: String(row.unit_id ?? ''),
    student_email: String(row.student_email ?? ''),
    student_name: String(row.student_name ?? ''),
    attempt_number: Number(row.attempt_number ?? 1),
    total_score: Number(row.total_score ?? 0),
    centered_score: Number(row.centered_score ?? 0),
    mean_offset_ms: Number(row.mean_offset_ms ?? 0),
    std_dev_ms: Number(row.std_dev_ms ?? 0),
    tendency: String(row.tendency ?? 'balanced') as SubmissionTendency,
    structural_error_count: Number(row.structural_error_count ?? 0),
    pitch_accuracy_pct:
      row.pitch_accuracy_pct === null ||
      row.pitch_accuracy_pct === undefined ||
      row.pitch_accuracy_pct === ''
        ? null
        : Number(row.pitch_accuracy_pct),
    weakest_measures_json: String(row.weakest_measures_json ?? '[]'),
    summary_json: String(row.summary_json ?? '{}'),
    client_app_version: String(row.client_app_version ?? DEFAULT_APP_VERSION),
    server_timestamp_iso: String(row.server_timestamp_iso ?? ''),
    email_status: String(row.email_status ?? 'skipped') as EmailDeliveryStatus,
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLogRecord {
  return {
    log_id: String(row.log_id ?? ''),
    actor_role: String(row.actor_role ?? 'system') as AuditActorRole,
    actor_id: String(row.actor_id ?? ''),
    action: String(row.action ?? ''),
    target_id: String(row.target_id ?? ''),
    timestamp_iso: String(row.timestamp_iso ?? ''),
    detail: String(row.detail ?? ''),
  };
}

function prepareAuditInsert(
  db: D1Database,
  actorRole: AuditActorRole,
  actorId: string,
  action: string,
  targetId: string,
  detail: string,
  timestampIso = new Date().toISOString()
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO audit_log (log_id, actor_role, actor_id, action, target_id, timestamp_iso, detail) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(makeId('log'), actorRole, actorId, action, targetId, timestampIso, detail);
}

async function hydrateAssignmentPacks(
  assignments: AssignmentRecord[],
  env: WorkerEnv
): Promise<AssignmentRecord[]> {
  if (!env.PACKS || assignments.length === 0) {
    return assignments;
  }
  return Promise.all(
    assignments.map(async (asg) => {
      if (!asg.pack_r2_key || asg.pack_json.trim().length > 0) {
        return asg;
      }
      const obj = await env.PACKS!.get(asg.pack_r2_key);
      if (!obj) {
        return asg;
      }
      const text = await obj.text();
      return {
        ...asg,
        pack_json: text,
      };
    })
  );
}

async function upsertStudent(
  db: D1Database,
  courseId: string,
  email: string,
  fullName: string,
  nowIso: string
): Promise<StudentRecord> {
  const existingRow = await db
    .prepare(
      'SELECT student_id, course_id, email, full_name, registered_at_iso FROM students WHERE course_id = ? AND email = ? LIMIT 1'
    )
    .bind(courseId, email)
    .first<Record<string, unknown>>();

  if (existingRow) {
    const existing = mapStudentRow(existingRow);
    if (fullName && existing.full_name !== fullName) {
      await db
        .prepare('UPDATE students SET full_name = ? WHERE student_id = ?')
        .bind(fullName, existing.student_id)
        .run();
      return { ...existing, full_name: fullName };
    }
    return existing;
  }

  const record: StudentRecord = {
    student_id: makeId('stu'),
    course_id: courseId,
    email,
    full_name: fullName,
    registered_at_iso: nowIso,
  };

  await db.batch([
    db
      .prepare(
        'INSERT INTO students (student_id, course_id, email, full_name, registered_at_iso) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(
        record.student_id,
        record.course_id,
        record.email,
        record.full_name,
        record.registered_at_iso
      ),
    prepareAuditInsert(
      db,
      'student',
      email,
      'join_course',
      courseId,
      `Estudiante inscrito en curso ${courseId}`,
      nowIso
    ),
  ]);

  return record;
}

function buildReceiptFromRecord(
  sub: SubmissionRecord,
  assignment: AssignmentRecord,
  course: CourseRecord,
  idempotentReplay: boolean
) {
  return {
    submission_id: sub.submission_id,
    client_submission_uuid: sub.client_submission_uuid,
    receipt_code: sub.receipt_code,
    hmac_signature: sub.hmac_signature,
    assignment_id: sub.assignment_id,
    assignment_title: assignment.title,
    course_id: sub.course_id,
    course_name: course.name,
    unit_id: sub.unit_id,
    student_email: sub.student_email,
    student_name: sub.student_name,
    attempt_number: sub.attempt_number,
    max_attempts: assignment.max_attempts,
    total_score: sub.total_score,
    centered_score: sub.centered_score,
    mean_offset_ms: sub.mean_offset_ms,
    std_dev_ms: sub.std_dev_ms,
    tendency: sub.tendency,
    structural_error_count: sub.structural_error_count,
    pitch_accuracy_pct: sub.pitch_accuracy_pct,
    weakest_measures: safeParseWeakMeasures(sub.weakest_measures_json),
    server_timestamp_iso: sub.server_timestamp_iso,
    email_status: sub.email_status,
    idempotent_replay: idempotentReplay,
  };
}

function aggregateWeakestMeasures(submissions: SubmissionRecord[], limit = 5) {
  const buckets = new Map<number, { sumPct: number; count: number }>();
  for (const sub of submissions) {
    const list = safeParseWeakMeasures(sub.weakest_measures_json);
    for (const item of list) {
      if (
        typeof item?.unrolled_measure !== 'number' ||
        typeof item?.accuracy_pct !== 'number'
      ) {
        continue;
      }
      const prev = buckets.get(item.unrolled_measure) ?? { sumPct: 0, count: 0 };
      prev.sumPct += item.accuracy_pct;
      prev.count += 1;
      buckets.set(item.unrolled_measure, prev);
    }
  }
  const aggregates: Array<{
    unrolled_measure: number;
    avg_accuracy_pct: number;
    occurrences: number;
  }> = [];
  for (const [unrolled_measure, stats] of buckets.entries()) {
    aggregates.push({
      unrolled_measure,
      avg_accuracy_pct: round2(stats.sumPct / stats.count),
      occurrences: stats.count,
    });
  }
  return aggregates
    .sort(
      (a, b) =>
        a.avg_accuracy_pct - b.avg_accuracy_pct || b.occurrences - a.occurrences
    )
    .slice(0, limit);
}

async function generateUniqueJoinCode(
  db: D1Database,
  academicYear: string
): Promise<string> {
  const yearSuffix =
    academicYear.replace(/\D/g, '').slice(0, 4) ||
    String(new Date().getUTCFullYear());

  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = new Uint8Array(4);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 4; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    let prefix = '';
    for (let i = 0; i < 4; i++) {
      prefix += RECEIPT_ALPHABET[bytes[i] % RECEIPT_ALPHABET.length];
    }
    const candidate = `${prefix}-${yearSuffix}`;
    const existing = await db
      .prepare('SELECT course_id FROM courses WHERE join_code = ? LIMIT 1')
      .bind(candidate)
      .first();
    if (!existing) {
      return candidate;
    }
  }

  return `RA${Date.now().toString(36).slice(-4).toUpperCase()}-${yearSuffix}`;
}

async function sendOptionalEmailRelay(
  env: WorkerEnv,
  payload: Record<string, unknown>
): Promise<EmailDeliveryStatus> {
  const relayUrl = String(env.EMAIL_RELAY_URL ?? '').trim();
  if (!relayUrl) {
    return 'skipped';
  }
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    const relaySecret = String(env.EMAIL_RELAY_SECRET ?? '').trim();
    if (relaySecret) {
      headers['X-Relay-Secret'] = relaySecret;
    }
    const res = await fetch(relayUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

/* -------------------------------------------------------------------------- */
/*                                  Handlers                                  */
/* -------------------------------------------------------------------------- */

function handleHealth(env: WorkerEnv) {
  const hasHmac = Boolean(String(env.HMAC_SECRET ?? '').trim());
  const hasTeacherKey = Boolean(String(env.TEACHER_API_KEY ?? '').trim());
  return {
    status: 'ok',
    provider: 'cloudflare-d1',
    version: String(env.APP_VERSION ?? DEFAULT_APP_VERSION),
    timestamp_iso: new Date().toISOString(),
    configured: hasHmac && hasTeacherKey,
    r2_enabled: Boolean(env.PACKS),
    email_relay_enabled: Boolean(String(env.EMAIL_RELAY_URL ?? '').trim()),
  };
}

async function handleJoinCourse(body: Record<string, unknown>, env: WorkerEnv) {
  const joinCode = normalizeJoinCode(body.join_code);
  const studentEmail = normalizeEmail(body.student_email);
  const studentName = String(body.student_name ?? '').trim();

  if (!joinCode) {
    throw new WorkerApiError(
      'INVALID_JOIN_CODE',
      'Debe ingresar un código de curso válido.',
      400
    );
  }
  if (!isValidEmail(studentEmail) || !studentName) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'Debes indicar nombre completo y correo institucional válido.',
      400
    );
  }

  const courseRow = await env.DB.prepare(
    'SELECT course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso FROM courses WHERE join_code = ? LIMIT 1'
  )
    .bind(joinCode)
    .first<Record<string, unknown>>();

  if (!courseRow) {
    throw new WorkerApiError(
      'INVALID_JOIN_CODE',
      `No existe ningún curso con el código "${joinCode}".`,
      404
    );
  }
  const course = mapCourseRow(courseRow);
  if (!course.active) {
    throw new WorkerApiError(
      'COURSE_INACTIVE',
      `El curso "${course.name}" no está activo actualmente.`,
      403
    );
  }

  const nowIso = new Date().toISOString();
  const student = await upsertStudent(
    env.DB,
    course.course_id,
    studentEmail,
    studentName,
    nowIso
  );

  const unitsRes = await env.DB.prepare(
    'SELECT unit_id, course_id, order_index, title, description, visible FROM units WHERE course_id = ? AND visible = 1 ORDER BY order_index ASC'
  )
    .bind(course.course_id)
    .all<Record<string, unknown>>();
  const units = unitsRes.results.map(mapUnitRow);
  const visibleUnitIds = new Set(units.map((u) => u.unit_id));

  const asgRes = await env.DB.prepare(
    "SELECT assignment_id, course_id, unit_id, title, instructions, pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status FROM assignments WHERE course_id = ? AND status IN ('published', 'closed')"
  )
    .bind(course.course_id)
    .all<Record<string, unknown>>();
  const rawAssignments = asgRes.results
    .map(mapAssignmentRow)
    .filter((a) => visibleUnitIds.has(a.unit_id));
  const assignments = await hydrateAssignmentPacks(rawAssignments, env);

  const subRes = await env.DB.prepare(
    'SELECT submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status FROM submissions WHERE course_id = ? AND student_email = ? ORDER BY attempt_number ASC'
  )
    .bind(course.course_id, studentEmail)
    .all<Record<string, unknown>>();
  const studentSubmissions = subRes.results.map(mapSubmissionRow);

  const progress_by_assignment: Record<string, unknown> = {};
  for (const asg of assignments) {
    const attempts = studentSubmissions
      .filter((s) => s.assignment_id === asg.assignment_id)
      .sort((a, b) => a.attempt_number - b.attempt_number);
    const latest = attempts.length > 0 ? attempts[attempts.length - 1] : null;
    const bestScore =
      attempts.length > 0 ? Math.max(...attempts.map((a) => a.total_score)) : null;
    const bestCenteredScore =
      attempts.length > 0
        ? Math.max(...attempts.map((a) => a.centered_score))
        : null;

    progress_by_assignment[asg.assignment_id] = {
      assignment_id: asg.assignment_id,
      attempts_used: attempts.length,
      best_score: bestScore,
      best_centered_score: bestCenteredScore,
      latest_receipt_code: latest?.receipt_code ?? null,
      latest_server_timestamp_iso: latest?.server_timestamp_iso ?? null,
      latest_email_status: latest?.email_status ?? null,
      past_due: isPastDue(asg.due_at_iso, nowIso),
    };
  }

  return {
    course,
    student,
    units,
    assignments,
    progress_by_assignment,
  };
}

async function handleSubmit(body: Record<string, unknown>, env: WorkerEnv) {
  const hmacSecret = getRequiredSecret(env, 'HMAC_SECRET');

  const clientUuid = String(body.client_submission_uuid ?? '').trim();
  const joinCode = normalizeJoinCode(body.join_code);
  const assignmentId = String(body.assignment_id ?? '').trim();
  const studentEmail = normalizeEmail(body.student_email);
  const studentName = String(body.student_name ?? '').trim();
  const tendency = String(body.tendency ?? '').trim() as SubmissionTendency;

  if (!clientUuid || !joinCode || !assignmentId || !isValidEmail(studentEmail) || !studentName) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'Faltan campos obligatorios o son inválidos en la entrega.',
      400
    );
  }
  if (!VALID_TENDENCIES.has(tendency)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'tendency debe ser rushing, dragging o balanced.',
      400
    );
  }

  const totalScore = round2(requireFiniteNumber(body.total_score, 'total_score'));
  const centeredScore = round2(
    requireFiniteNumber(body.centered_score, 'centered_score')
  );
  const meanOffsetMs = round2(
    requireFiniteNumber(body.mean_offset_ms, 'mean_offset_ms')
  );
  const stdDevMs = round2(requireFiniteNumber(body.std_dev_ms, 'std_dev_ms'));
  const structuralErrorCount = Math.max(
    0,
    Math.round(
      requireFiniteNumber(body.structural_error_count, 'structural_error_count')
    )
  );
  const pitchAccuracyPct =
    body.pitch_accuracy_pct === null ||
    body.pitch_accuracy_pct === undefined ||
    body.pitch_accuracy_pct === ''
      ? null
      : round2(requireFiniteNumber(body.pitch_accuracy_pct, 'pitch_accuracy_pct'));
  const weakestMeasures = Array.isArray(body.weakest_measures)
    ? body.weakest_measures
    : [];
  const summaryObj =
    body.summary && typeof body.summary === 'object' && !Array.isArray(body.summary)
      ? body.summary
      : {};
  const clientAppVersion =
    String(body.client_app_version ?? env.APP_VERSION ?? DEFAULT_APP_VERSION).trim() ||
    DEFAULT_APP_VERSION;

  const courseRow = await env.DB.prepare(
    'SELECT course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso FROM courses WHERE join_code = ? LIMIT 1'
  )
    .bind(joinCode)
    .first<Record<string, unknown>>();
  if (!courseRow) {
    throw new WorkerApiError(
      'INVALID_JOIN_CODE',
      `Código de curso inválido: "${joinCode}".`,
      404
    );
  }
  const course = mapCourseRow(courseRow);
  if (!course.active) {
    throw new WorkerApiError(
      'COURSE_INACTIVE',
      `El curso "${course.name}" está inactivo.`,
      403
    );
  }

  const asgRow = await env.DB.prepare(
    'SELECT assignment_id, course_id, unit_id, title, instructions, pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status FROM assignments WHERE course_id = ? AND assignment_id = ? LIMIT 1'
  )
    .bind(course.course_id, assignmentId)
    .first<Record<string, unknown>>();
  if (!asgRow) {
    throw new WorkerApiError(
      'ASSIGNMENT_NOT_FOUND',
      'La asignación indicada no existe en este curso.',
      404
    );
  }
  const assignment = mapAssignmentRow(asgRow);

  // Idempotency replay check via UNIQUE index on client_submission_uuid BEFORE status/due/max_attempts
  const existingRow = await env.DB.prepare(
    'SELECT submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status FROM submissions WHERE client_submission_uuid = ? LIMIT 1'
  )
    .bind(clientUuid)
    .first<Record<string, unknown>>();
  if (existingRow) {
    const existing = mapSubmissionRow(existingRow);
    if (
      existing.course_id !== course.course_id ||
      existing.assignment_id !== assignment.assignment_id ||
      existing.student_email !== studentEmail
    ) {
      throw new WorkerApiError(
        'INVALID_PAYLOAD',
        'client_submission_uuid ya fue utilizado con otra entrega.',
        409
      );
    }
    return buildReceiptFromRecord(existing, assignment, course, true);
  }

  if (assignment.status === 'closed') {
    throw new WorkerApiError(
      'ASSIGNMENT_CLOSED',
      'Esta asignación está cerrada y ya no acepta entregas.',
      403
    );
  }
  if (assignment.status !== 'published') {
    throw new WorkerApiError(
      'ASSIGNMENT_NOT_FOUND',
      'La asignación no está publicada.',
      404
    );
  }

  const nowIso = new Date().toISOString();
  if (isPastDue(assignment.due_at_iso, nowIso)) {
    throw new WorkerApiError(
      'ASSIGNMENT_PAST_DUE',
      `La fecha límite de entrega venció el ${assignment.due_at_iso}.`,
      403
    );
  }

  // Indexed count query on (course_id, assignment_id, student_email)
  const attemptStats = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt, COALESCE(MAX(attempt_number), 0) AS max_num FROM submissions WHERE course_id = ? AND assignment_id = ? AND student_email = ?'
  )
    .bind(course.course_id, assignment.assignment_id, studentEmail)
    .first<Record<string, unknown>>();

  const priorCount = Number(attemptStats?.cnt ?? 0);
  const maxAttemptNum = Number(attemptStats?.max_num ?? 0);
  if (priorCount >= assignment.max_attempts) {
    throw new WorkerApiError(
      'MAX_ATTEMPTS_EXCEEDED',
      `Se alcanzó el límite de ${assignment.max_attempts} intento(s) para esta asignación.`,
      403
    );
  }

  await upsertStudent(env.DB, course.course_id, studentEmail, studentName, nowIso);

  const submissionId = makeId('sub');
  const attemptNumber = Math.max(priorCount, maxAttemptNum) + 1;
  const canonical = buildCanonicalReceiptPayload({
    submission_id: submissionId,
    assignment_id: assignment.assignment_id,
    course_id: course.course_id,
    student_email: studentEmail,
    attempt_number: attemptNumber,
    total_score: totalScore,
    centered_score: centeredScore,
    server_timestamp_iso: nowIso,
  });
  const hmacSignature = await computeHmacSha256Hex(canonical, hmacSecret);
  const receiptCode = deriveReceiptCode(hmacSignature, nowIso);

  const emailStatus = await sendOptionalEmailRelay(env, {
    receipt_code: receiptCode,
    course_name: course.name,
    assignment_title: assignment.title,
    student_email: studentEmail,
    student_name: studentName,
    attempt_number: attemptNumber,
    max_attempts: assignment.max_attempts,
    total_score: totalScore,
    centered_score: centeredScore,
    mean_offset_ms: meanOffsetMs,
    std_dev_ms: stdDevMs,
    tendency,
    structural_error_count: structuralErrorCount,
    pitch_accuracy_pct: pitchAccuracyPct,
    weakest_measures: weakestMeasures,
    server_timestamp_iso: nowIso,
  });

  const record: SubmissionRecord = {
    submission_id: submissionId,
    client_submission_uuid: clientUuid,
    receipt_code: receiptCode,
    hmac_signature: hmacSignature,
    assignment_id: assignment.assignment_id,
    course_id: course.course_id,
    unit_id: assignment.unit_id,
    student_email: studentEmail,
    student_name: studentName,
    attempt_number: attemptNumber,
    total_score: totalScore,
    centered_score: centeredScore,
    mean_offset_ms: meanOffsetMs,
    std_dev_ms: stdDevMs,
    tendency,
    structural_error_count: structuralErrorCount,
    pitch_accuracy_pct: pitchAccuracyPct,
    weakest_measures_json: JSON.stringify(weakestMeasures),
    summary_json: JSON.stringify(summaryObj),
    client_app_version: clientAppVersion,
    server_timestamp_iso: nowIso,
    email_status: emailStatus,
  };

  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO submissions (submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      record.submission_id,
      record.client_submission_uuid,
      record.receipt_code,
      record.hmac_signature,
      record.assignment_id,
      record.course_id,
      record.unit_id,
      record.student_email,
      record.student_name,
      record.attempt_number,
      record.total_score,
      record.centered_score,
      record.mean_offset_ms,
      record.std_dev_ms,
      record.tendency,
      record.structural_error_count,
      record.pitch_accuracy_pct,
      record.weakest_measures_json,
      record.summary_json,
      record.client_app_version,
      record.server_timestamp_iso,
      record.email_status
    ),
    prepareAuditInsert(
      env.DB,
      'student',
      studentEmail,
      'submit',
      record.submission_id,
      `Entrega ${receiptCode} (intento ${attemptNumber}/${assignment.max_attempts}, email=${emailStatus})`,
      nowIso
    ),
  ]);

  return buildReceiptFromRecord(record, assignment, course, false);
}

async function handleVerify(rawCode: unknown, env: WorkerEnv) {
  const hmacSecret = getRequiredSecret(env, 'HMAC_SECRET');
  const receiptCode = String(rawCode ?? '').trim().toUpperCase();
  if (!receiptCode) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'Debe proporcionar un código de verificación.',
      400
    );
  }

  const row = await env.DB.prepare(
    'SELECT submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status FROM submissions WHERE receipt_code = ? LIMIT 1'
  )
    .bind(receiptCode)
    .first<Record<string, unknown>>();

  if (!row) {
    return {
      valid: false,
      found: false,
      tampered: false,
      receipt_code: receiptCode,
      student_initials: null,
      course_name: null,
      assignment_title: null,
      attempt_number: null,
      total_score: null,
      centered_score: null,
      tendency: null,
      server_timestamp_iso: null,
      message: 'No se encontró ningún comprobante registrado con ese código.',
    };
  }

  const record = mapSubmissionRow(row);
  const [courseRow, asgRow, signatureOk] = await Promise.all([
    env.DB.prepare('SELECT name FROM courses WHERE course_id = ? LIMIT 1')
      .bind(record.course_id)
      .first<Record<string, unknown>>(),
    env.DB.prepare('SELECT title FROM assignments WHERE assignment_id = ? LIMIT 1')
      .bind(record.assignment_id)
      .first<Record<string, unknown>>(),
    verifyReceiptSignature(record, hmacSecret),
  ]);

  if (!signatureOk) {
    return {
      valid: false,
      found: true,
      tampered: true,
      receipt_code: record.receipt_code,
      student_initials: maskStudentInitials(record.student_name),
      course_name: courseRow ? String(courseRow.name) : null,
      assignment_title: asgRow ? String(asgRow.title) : null,
      attempt_number: record.attempt_number,
      total_score: null,
      centered_score: null,
      tendency: null,
      server_timestamp_iso: record.server_timestamp_iso,
      message:
        'ALERTA: la firma criptográfica HMAC-SHA256 no coincide (registro alterado).',
    };
  }

  // Public verification NEVER exposes student_email.
  return {
    valid: true,
    found: true,
    tampered: false,
    receipt_code: record.receipt_code,
    student_initials: maskStudentInitials(record.student_name),
    course_name: courseRow ? String(courseRow.name) : null,
    assignment_title: asgRow ? String(asgRow.title) : null,
    attempt_number: record.attempt_number,
    total_score: record.total_score,
    centered_score: record.centered_score,
    tendency: record.tendency,
    server_timestamp_iso: record.server_timestamp_iso,
    message: 'Comprobante auténtico verificado con HMAC-SHA256.',
  };
}

async function handleListCourses(env: WorkerEnv): Promise<CourseRecord[]> {
  const res = await env.DB.prepare(
    'SELECT course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso FROM courses ORDER BY created_at_iso DESC LIMIT 500'
  ).all<Record<string, unknown>>();
  return res.results.map(mapCourseRow);
}

async function handleUpsertCourse(
  body: Record<string, unknown>,
  env: WorkerEnv
): Promise<CourseRecord> {
  const input =
    body.course && typeof body.course === 'object'
      ? (body.course as Record<string, unknown>)
      : body;
  const name = String(input.name ?? '').trim();
  const academicYear = String(input.academic_year ?? '').trim();
  const teacherEmail = normalizeEmail(input.teacher_email);

  if (!name || !academicYear || !isValidEmail(teacherEmail)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'name, academic_year y teacher_email válido son obligatorios.',
      400
    );
  }

  const requestedId = String(input.course_id ?? '').trim();
  const existingRow = requestedId
    ? await env.DB.prepare(
        'SELECT course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso FROM courses WHERE course_id = ? LIMIT 1'
      )
        .bind(requestedId)
        .first<Record<string, unknown>>()
    : null;
  const existing = existingRow ? mapCourseRow(existingRow) : null;

  let joinCode = input.join_code ? normalizeJoinCode(input.join_code) : '';
  if (!joinCode) {
    joinCode = existing
      ? existing.join_code
      : await generateUniqueJoinCode(env.DB, academicYear);
  }

  const collision = await env.DB.prepare(
    'SELECT course_id FROM courses WHERE join_code = ? LIMIT 1'
  )
    .bind(joinCode)
    .first<Record<string, unknown>>();
  if (collision && (!existing || String(collision.course_id) !== existing.course_id)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      `El código de curso "${joinCode}" ya está en uso.`,
      409
    );
  }

  const nowIso = new Date().toISOString();
  const record: CourseRecord = {
    course_id: existing ? existing.course_id : requestedId || makeId('crs'),
    name,
    academic_year: academicYear,
    join_code: joinCode,
    teacher_email: teacherEmail,
    default_calibration_preset_json:
      typeof input.default_calibration_preset_json === 'string'
        ? input.default_calibration_preset_json
        : existing
          ? existing.default_calibration_preset_json
          : '{}',
    active:
      input.active !== undefined
        ? toBool(input.active, true)
        : existing
          ? existing.active
          : true,
    created_at_iso: existing ? existing.created_at_iso : nowIso,
  };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO courses (course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(course_id) DO UPDATE SET
         name = excluded.name,
         academic_year = excluded.academic_year,
         join_code = excluded.join_code,
         teacher_email = excluded.teacher_email,
         default_calibration_preset_json = excluded.default_calibration_preset_json,
         active = excluded.active`
    ).bind(
      record.course_id,
      record.name,
      record.academic_year,
      record.join_code,
      record.teacher_email,
      record.default_calibration_preset_json,
      boolToInt(record.active),
      record.created_at_iso
    ),
    prepareAuditInsert(
      env.DB,
      'teacher',
      teacherEmail,
      'upsert_course',
      record.course_id,
      `${existing ? 'Actualizado' : 'Creado'} curso "${record.name}" (${record.join_code})`,
      nowIso
    ),
  ]);

  return record;
}

async function handleListUnits(
  courseIdRaw: unknown,
  env: WorkerEnv
): Promise<UnitRecord[]> {
  const courseId = String(courseIdRaw ?? '').trim();
  if (!courseId) {
    throw new WorkerApiError('INVALID_PAYLOAD', 'Falta course_id.', 400);
  }
  const res = await env.DB.prepare(
    'SELECT unit_id, course_id, order_index, title, description, visible FROM units WHERE course_id = ? ORDER BY order_index ASC'
  )
    .bind(courseId)
    .all<Record<string, unknown>>();
  return res.results.map(mapUnitRow);
}

async function handleUpsertUnit(
  body: Record<string, unknown>,
  env: WorkerEnv
): Promise<UnitRecord> {
  const input =
    body.unit && typeof body.unit === 'object'
      ? (body.unit as Record<string, unknown>)
      : body;
  const courseId = String(input.course_id ?? '').trim();
  const title = String(input.title ?? '').trim();
  if (!courseId || !title) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'course_id y title son obligatorios.',
      400
    );
  }

  const courseExists = await env.DB.prepare(
    'SELECT course_id FROM courses WHERE course_id = ? LIMIT 1'
  )
    .bind(courseId)
    .first();
  if (!courseExists) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'El curso especificado no existe.',
      404
    );
  }

  const requestedId = String(input.unit_id ?? '').trim();
  const existingRow = requestedId
    ? await env.DB.prepare(
        'SELECT unit_id, course_id, order_index, title, description, visible FROM units WHERE unit_id = ? LIMIT 1'
      )
        .bind(requestedId)
        .first<Record<string, unknown>>()
    : null;
  const existing = existingRow ? mapUnitRow(existingRow) : null;

  let orderIndex = existing ? existing.order_index : 1;
  if (
    input.order_index !== undefined &&
    input.order_index !== null &&
    input.order_index !== ''
  ) {
    orderIndex = Math.max(
      1,
      Math.round(requireFiniteNumber(input.order_index, 'order_index'))
    );
  } else if (!existing) {
    const maxRow = await env.DB.prepare(
      'SELECT COALESCE(MAX(order_index), 0) AS max_order FROM units WHERE course_id = ?'
    )
      .bind(courseId)
      .first<Record<string, unknown>>();
    orderIndex = Number(maxRow?.max_order ?? 0) + 1;
  }

  const record: UnitRecord = {
    unit_id: existing ? existing.unit_id : requestedId || makeId('unit'),
    course_id: courseId,
    order_index: orderIndex,
    title,
    description:
      input.description !== undefined
        ? String(input.description ?? '')
        : existing
          ? existing.description
          : '',
    visible:
      input.visible !== undefined
        ? toBool(input.visible, true)
        : existing
          ? existing.visible
          : true,
  };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO units (unit_id, course_id, order_index, title, description, visible)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(unit_id) DO UPDATE SET
         course_id = excluded.course_id,
         order_index = excluded.order_index,
         title = excluded.title,
         description = excluded.description,
         visible = excluded.visible`
    ).bind(
      record.unit_id,
      record.course_id,
      record.order_index,
      record.title,
      record.description,
      boolToInt(record.visible)
    ),
    prepareAuditInsert(
      env.DB,
      'teacher',
      'teacher',
      'upsert_unit',
      record.unit_id,
      `${existing ? 'Actualizada' : 'Creada'} unidad "${record.title}" en curso ${courseId}`
    ),
  ]);

  return record;
}

async function handleListAssignments(
  courseIdRaw: unknown,
  env: WorkerEnv
): Promise<AssignmentRecord[]> {
  const courseId = String(courseIdRaw ?? '').trim();
  if (!courseId) {
    throw new WorkerApiError('INVALID_PAYLOAD', 'Falta course_id.', 400);
  }
  const res = await env.DB.prepare(
    'SELECT assignment_id, course_id, unit_id, title, instructions, pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status FROM assignments WHERE course_id = ?'
  )
    .bind(courseId)
    .all<Record<string, unknown>>();
  return hydrateAssignmentPacks(res.results.map(mapAssignmentRow), env);
}

async function handleUpsertAssignment(
  body: Record<string, unknown>,
  env: WorkerEnv
): Promise<AssignmentRecord> {
  const input =
    body.assignment && typeof body.assignment === 'object'
      ? (body.assignment as Record<string, unknown>)
      : body;
  const courseId = String(input.course_id ?? '').trim();
  const unitId = String(input.unit_id ?? '').trim();
  const title = String(input.title ?? '').trim();
  const packJson = typeof input.pack_json === 'string' ? input.pack_json : '';
  const explicitR2Key =
    typeof input.pack_r2_key === 'string' ? input.pack_r2_key.trim() : '';

  if (!courseId || !unitId || !title || (!packJson && !explicitR2Key)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'course_id, unit_id, title y pack_json (o pack_r2_key) son obligatorios.',
      400
    );
  }

  const requestedId = String(input.assignment_id ?? '').trim();
  const existingRow = requestedId
    ? await env.DB.prepare(
        'SELECT assignment_id, course_id, unit_id, title, instructions, pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status FROM assignments WHERE assignment_id = ? LIMIT 1'
      )
        .bind(requestedId)
        .first<Record<string, unknown>>()
    : null;
  const existing = existingRow ? mapAssignmentRow(existingRow) : null;

  const roleMode = (
    input.role_mode
      ? String(input.role_mode)
      : existing
        ? existing.role_mode
        : 'assessment'
  ) as AssignmentRoleMode;
  if (!VALID_ROLE_MODES.has(roleMode)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      `role_mode inválido: ${roleMode}`,
      400
    );
  }

  const lockedProfile = (
    input.locked_profile
      ? String(input.locked_profile)
      : existing
        ? existing.locked_profile
        : 'Académico'
  ) as DifficultyProfile;
  if (!VALID_PROFILES.has(lockedProfile)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      `locked_profile inválido: ${lockedProfile}`,
      400
    );
  }

  const scoringRule = (
    input.scoring_rule
      ? String(input.scoring_rule)
      : existing
        ? existing.scoring_rule
        : 'best_of_n'
  ) as AssignmentScoringRule;
  if (!VALID_SCORING_RULES.has(scoringRule)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      `scoring_rule inválido: ${scoringRule}`,
      400
    );
  }

  const status = (
    input.status
      ? String(input.status)
      : existing
        ? existing.status
        : 'draft'
  ) as AssignmentStatus;
  if (!VALID_ASSIGNMENT_STATUSES.has(status)) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      `status inválido: ${status}`,
      400
    );
  }

  const rawTempo =
    input.locked_tempo_pct !== undefined
      ? requireFiniteNumber(input.locked_tempo_pct, 'locked_tempo_pct')
      : existing
        ? existing.locked_tempo_pct
        : 100;
  const lockedTempoPct = Math.max(40, Math.min(120, Math.round(rawTempo)));

  const rawMaxAttempts =
    input.max_attempts !== undefined
      ? requireFiniteNumber(input.max_attempts, 'max_attempts')
      : existing
        ? existing.max_attempts
        : 3;
  const maxAttempts = Math.max(1, Math.round(rawMaxAttempts));

  const dueAtIso =
    input.due_at_iso === null || input.due_at_iso === ''
      ? null
      : input.due_at_iso !== undefined
        ? String(input.due_at_iso).trim()
        : existing
          ? existing.due_at_iso
          : null;

  const assignmentId = existing
    ? existing.assignment_id
    : requestedId || makeId('asg');

  // Offload .rhythmpack payload to R2 when available to keep D1 rows tiny.
  let packR2Key: string | null = existing?.pack_r2_key ?? null;
  let packJsonForDb = packJson;
  let packJsonResponse = packJson;

  if (env.PACKS && packJson) {
    packR2Key =
      explicitR2Key && isValidPackR2Key(explicitR2Key)
        ? explicitR2Key
        : buildPackR2Key(courseId, assignmentId);
    await env.PACKS.put(packR2Key, packJson, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      customMetadata: { course_id: courseId, assignment_id: assignmentId },
    });
    packJsonForDb = '';
  } else if (explicitR2Key) {
    if (!isValidPackR2Key(explicitR2Key)) {
      throw new WorkerApiError('INVALID_PAYLOAD', 'pack_r2_key inválido.', 400);
    }
    packR2Key = explicitR2Key;
    packJsonForDb = '';
  }

  const record: AssignmentRecord = {
    assignment_id: assignmentId,
    course_id: courseId,
    unit_id: unitId,
    title,
    instructions:
      input.instructions !== undefined
        ? String(input.instructions ?? '')
        : existing
          ? existing.instructions
          : '',
    pack_json: packJsonResponse,
    pack_r2_key: packR2Key,
    role_mode: roleMode,
    locked_profile: lockedProfile,
    locked_tempo_pct: lockedTempoPct,
    max_attempts: maxAttempts,
    scoring_rule: scoringRule,
    allow_listen_example:
      input.allow_listen_example !== undefined
        ? toBool(input.allow_listen_example, false)
        : existing
          ? existing.allow_listen_example
          : false,
    allow_wait_mode:
      input.allow_wait_mode !== undefined
        ? toBool(input.allow_wait_mode, false)
        : existing
          ? existing.allow_wait_mode
          : false,
    allow_calibration_edit:
      input.allow_calibration_edit !== undefined
        ? toBool(input.allow_calibration_edit, true)
        : existing
          ? existing.allow_calibration_edit
          : true,
    due_at_iso: dueAtIso,
    status,
  };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO assignments (assignment_id, course_id, unit_id, title, instructions, pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(assignment_id) DO UPDATE SET
         course_id = excluded.course_id,
         unit_id = excluded.unit_id,
         title = excluded.title,
         instructions = excluded.instructions,
         pack_json = excluded.pack_json,
         pack_r2_key = excluded.pack_r2_key,
         role_mode = excluded.role_mode,
         locked_profile = excluded.locked_profile,
         locked_tempo_pct = excluded.locked_tempo_pct,
         max_attempts = excluded.max_attempts,
         scoring_rule = excluded.scoring_rule,
         allow_listen_example = excluded.allow_listen_example,
         allow_wait_mode = excluded.allow_wait_mode,
         allow_calibration_edit = excluded.allow_calibration_edit,
         due_at_iso = excluded.due_at_iso,
         status = excluded.status`
    ).bind(
      record.assignment_id,
      record.course_id,
      record.unit_id,
      record.title,
      record.instructions,
      packJsonForDb,
      record.pack_r2_key ?? null,
      record.role_mode,
      record.locked_profile,
      record.locked_tempo_pct,
      record.max_attempts,
      record.scoring_rule,
      boolToInt(record.allow_listen_example),
      boolToInt(record.allow_wait_mode),
      boolToInt(record.allow_calibration_edit),
      record.due_at_iso,
      record.status
    ),
    prepareAuditInsert(
      env.DB,
      'teacher',
      'teacher',
      'upsert_assignment',
      record.assignment_id,
      `${existing ? 'Actualizada' : 'Creada'} asignación "${record.title}" [${record.status}]${packR2Key ? ` (r2:${packR2Key})` : ''}`
    ),
  ]);

  return record;
}

async function handleUploadPack(body: Record<string, unknown>, env: WorkerEnv) {
  if (!env.PACKS) {
    throw new WorkerApiError(
      'SERVER_MISCONFIGURED',
      'El binding R2 "PACKS" no está configurado.',
      500
    );
  }
  const courseId = String(body.course_id ?? '').trim();
  const assignmentId = String(body.assignment_id ?? '').trim();
  const packJson = typeof body.pack_json === 'string' ? body.pack_json : '';
  if (!courseId || !assignmentId || !packJson) {
    throw new WorkerApiError(
      'INVALID_PAYLOAD',
      'course_id, assignment_id y pack_json son obligatorios.',
      400
    );
  }
  const key = buildPackR2Key(courseId, assignmentId);
  await env.PACKS.put(key, packJson, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { course_id: courseId, assignment_id: assignmentId },
  });
  await env.DB.prepare(
    "UPDATE assignments SET pack_r2_key = ?, pack_json = '' WHERE course_id = ? AND assignment_id = ?"
  )
    .bind(key, courseId, assignmentId)
    .run();
  return { pack_r2_key: key, size_bytes: utf8Encoder.encode(packJson).byteLength };
}

async function handleDownloadPack(
  rawKey: string,
  env: WorkerEnv,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (!env.PACKS) {
    throw new WorkerApiError(
      'SERVER_MISCONFIGURED',
      'El binding R2 "PACKS" no está configurado.',
      500
    );
  }
  const key = rawKey.trim();
  if (!isValidPackR2Key(key)) {
    throw new WorkerApiError('INVALID_PAYLOAD', 'Clave R2 inválida.', 400);
  }
  const obj = await env.PACKS.get(key);
  if (!obj) {
    throw new WorkerApiError(
      'ASSIGNMENT_NOT_FOUND',
      'Paquete .rhythmpack no encontrado en R2.',
      404
    );
  }
  const content = await obj.text();
  return new Response(content, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}

async function handleListSubmissions(
  filter: SubmissionFilter,
  env: WorkerEnv
): Promise<SubmissionRecord[]> {
  const query = buildSubmissionsFilterQuery(filter);
  const res = await env.DB.prepare(query.sql)
    .bind(...query.params)
    .all<Record<string, unknown>>();
  return res.results.map(mapSubmissionRow);
}

async function handleCourseAnalytics(courseIdRaw: unknown, env: WorkerEnv) {
  const courseId = String(courseIdRaw ?? '').trim();
  if (!courseId) {
    throw new WorkerApiError('INVALID_PAYLOAD', 'Falta course_id.', 400);
  }

  const courseRow = await env.DB.prepare(
    'SELECT course_id, name, academic_year, join_code, teacher_email, default_calibration_preset_json, active, created_at_iso FROM courses WHERE course_id = ? LIMIT 1'
  )
    .bind(courseId)
    .first<Record<string, unknown>>();
  if (!courseRow) {
    throw new WorkerApiError(
      'ASSIGNMENT_NOT_FOUND',
      `Curso no encontrado: "${courseId}".`,
      404
    );
  }
  const course = mapCourseRow(courseRow);

  const [studentsCountRow, unitsRes, asgRes, subRes] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM students WHERE course_id = ?')
      .bind(courseId)
      .first<Record<string, unknown>>(),
    env.DB.prepare(
      'SELECT unit_id, course_id, order_index, title, description, visible FROM units WHERE course_id = ? ORDER BY order_index ASC'
    )
      .bind(courseId)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT assignment_id, course_id, unit_id, title, instructions, '' AS pack_json, pack_r2_key, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, allow_listen_example, allow_wait_mode, allow_calibration_edit, due_at_iso, status FROM assignments WHERE course_id = ?"
    )
      .bind(courseId)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      'SELECT submission_id, client_submission_uuid, receipt_code, hmac_signature, assignment_id, course_id, unit_id, student_email, student_name, attempt_number, total_score, centered_score, mean_offset_ms, std_dev_ms, tendency, structural_error_count, pitch_accuracy_pct, weakest_measures_json, summary_json, client_app_version, server_timestamp_iso, email_status FROM submissions WHERE course_id = ?'
    )
      .bind(courseId)
      .all<Record<string, unknown>>(),
  ]);

  const enrolledCount = Number(studentsCountRow?.cnt ?? 0);
  const units = unitsRes.results.map(mapUnitRow);
  const assignments = asgRes.results.map(mapAssignmentRow);
  const submissions = subRes.results.map(mapSubmissionRow);

  const publishedAssignments = assignments.filter(
    (a) => a.status === 'published'
  );
  const publishedIds = new Set(publishedAssignments.map((a) => a.assignment_id));

  const by_assignment = assignments.map((asg) => {
    const subs = submissions.filter((s) => s.assignment_id === asg.assignment_id);
    const uniqueStudents = new Set(subs.map((s) => s.student_email)).size;
    return {
      assignment_id: asg.assignment_id,
      unit_id: asg.unit_id,
      title: asg.title,
      status: asg.status,
      submission_count: subs.length,
      unique_students: uniqueStudents,
      submission_rate_pct:
        enrolledCount > 0 ? round2((uniqueStudents / enrolledCount) * 100) : 0,
      avg_total_score:
        subs.length > 0
          ? round2(subs.reduce((acc, s) => acc + s.total_score, 0) / subs.length)
          : 0,
      avg_centered_score:
        subs.length > 0
          ? round2(
              subs.reduce((acc, s) => acc + s.centered_score, 0) / subs.length
            )
          : 0,
      avg_std_dev_ms:
        subs.length > 0
          ? round2(subs.reduce((acc, s) => acc + s.std_dev_ms, 0) / subs.length)
          : 0,
      total_structural_errors: subs.reduce(
        (acc, s) => acc + s.structural_error_count,
        0
      ),
      weakest_measures: aggregateWeakestMeasures(subs, 5),
    };
  });

  const by_unit = units.map((unit) => {
    const unitAsgs = assignments.filter((a) => a.unit_id === unit.unit_id);
    const unitSubs = submissions.filter((s) => s.unit_id === unit.unit_id);
    return {
      unit_id: unit.unit_id,
      order_index: unit.order_index,
      title: unit.title,
      assignment_count: unitAsgs.length,
      submission_count: unitSubs.length,
      avg_total_score:
        unitSubs.length > 0
          ? round2(
              unitSubs.reduce((acc, s) => acc + s.total_score, 0) /
                unitSubs.length
            )
          : 0,
      avg_centered_score:
        unitSubs.length > 0
          ? round2(
              unitSubs.reduce((acc, s) => acc + s.centered_score, 0) /
                unitSubs.length
            )
          : 0,
    };
  });

  const expectedPairs = enrolledCount * publishedAssignments.length;
  const completedPairs = new Set(
    submissions
      .filter((s) => publishedIds.has(s.assignment_id))
      .map((s) => `${s.assignment_id}::${s.student_email}`)
  ).size;

  return {
    course_id: course.course_id,
    course_name: course.name,
    enrolled_students: enrolledCount,
    total_assignments: assignments.length,
    published_assignments: publishedAssignments.length,
    total_submissions: submissions.length,
    overall_submission_rate_pct:
      expectedPairs > 0 ? round2((completedPairs / expectedPairs) * 100) : 0,
    avg_total_score:
      submissions.length > 0
        ? round2(
            submissions.reduce((acc, s) => acc + s.total_score, 0) /
              submissions.length
          )
        : 0,
    avg_centered_score:
      submissions.length > 0
        ? round2(
            submissions.reduce((acc, s) => acc + s.centered_score, 0) /
              submissions.length
          )
        : 0,
    weakest_measures: aggregateWeakestMeasures(submissions, 5),
    by_unit,
    by_assignment,
    generated_at_iso: new Date().toISOString(),
  };
}

async function handleListAuditLog(
  limitRaw: unknown,
  env: WorkerEnv
): Promise<AuditLogRecord[]> {
  const parsed = Number(limitRaw);
  const limit =
    Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.round(parsed)) : 100;
  const res = await env.DB.prepare(
    'SELECT log_id, actor_role, actor_id, action, target_id, timestamp_iso, detail FROM audit_log ORDER BY timestamp_iso DESC LIMIT ?'
  )
    .bind(limit)
    .all<Record<string, unknown>>();
  return res.results.map(mapAuditRow);
}

/* -------------------------------------------------------------------------- */
/*                                HTTP Router                                 */
/* -------------------------------------------------------------------------- */

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  _ctx?: ExecutionContextLike
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    const url = new URL(request.url);

    if (request.method === 'GET') {
      if (url.pathname.startsWith('/packs/')) {
        const key = decodeURIComponent(url.pathname.slice(1));
        return await handleDownloadPack(key, env, corsHeaders);
      }
      const action = (url.searchParams.get('action') ?? 'health').trim();
      switch (action) {
        case 'health':
          return jsonOk(handleHealth(env), corsHeaders);
        case 'verify':
          return jsonOk(
            await handleVerify(
              url.searchParams.get('code') ?? url.searchParams.get('receipt_code') ?? '',
              env
            ),
            corsHeaders
          );
        case 'download_pack':
          return await handleDownloadPack(
            url.searchParams.get('key') ?? '',
            env,
            corsHeaders
          );
        default:
          throw new WorkerApiError(
            'INVALID_PAYLOAD',
            `Acción GET no soportada: ${action}`,
            400
          );
      }
    }

    if (request.method !== 'POST') {
      throw new WorkerApiError(
        'INVALID_PAYLOAD',
        `Método HTTP no soportado: ${request.method}`,
        405
      );
    }

    const rawBody = await request.text();
    if (!rawBody.trim()) {
      throw new WorkerApiError(
        'INVALID_PAYLOAD',
        'El cuerpo de la petición POST está vacío.',
        400
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Not an object');
      }
      body = parsed as Record<string, unknown>;
    } catch {
      throw new WorkerApiError(
        'INVALID_PAYLOAD',
        'El cuerpo de la petición no es un objeto JSON válido.',
        400
      );
    }

    const action = String(body.action ?? '').trim();
    if (!action) {
      throw new WorkerApiError(
        'INVALID_PAYLOAD',
        'Falta el campo obligatorio "action".',
        400
      );
    }

    switch (action) {
      case 'join_course':
        return jsonOk(await handleJoinCourse(body, env), corsHeaders);
      case 'submit':
        return jsonOk(await handleSubmit(body, env), corsHeaders);
      case 'verify':
        return jsonOk(
          await handleVerify(body.receipt_code ?? body.code ?? '', env),
          corsHeaders
        );
      case 'list_courses':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleListCourses(env), corsHeaders);
      case 'upsert_course':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleUpsertCourse(body, env), corsHeaders);
      case 'list_units':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleListUnits(body.course_id, env), corsHeaders);
      case 'upsert_unit':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleUpsertUnit(body, env), corsHeaders);
      case 'list_assignments':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(
          await handleListAssignments(body.course_id, env),
          corsHeaders
        );
      case 'upsert_assignment':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleUpsertAssignment(body, env), corsHeaders);
      case 'upload_pack':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleUploadPack(body, env), corsHeaders);
      case 'list_submissions': {
        requireTeacherAuth(request, body.api_key, env);
        const f =
          body.filter && typeof body.filter === 'object'
            ? (body.filter as SubmissionFilter)
            : (body as SubmissionFilter);
        return jsonOk(
          await handleListSubmissions(
            {
              course_id: f.course_id,
              unit_id: f.unit_id,
              assignment_id: f.assignment_id,
              student_email: f.student_email,
              receipt_code: f.receipt_code,
            },
            env
          ),
          corsHeaders
        );
      }
      case 'course_analytics':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(
          await handleCourseAnalytics(body.course_id, env),
          corsHeaders
        );
      case 'list_audit_log':
        requireTeacherAuth(request, body.api_key, env);
        return jsonOk(await handleListAuditLog(body.limit, env), corsHeaders);
      default:
        throw new WorkerApiError(
          'INVALID_PAYLOAD',
          `Acción POST no soportada: ${action}`,
          400
        );
    }
  } catch (err) {
    return jsonError(err, corsHeaders);
  }
}

export default {
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContextLike
  ): Promise<Response> {
    return handleRequest(request, env, ctx);
  },
};
