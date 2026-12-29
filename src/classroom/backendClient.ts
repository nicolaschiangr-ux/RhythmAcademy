import type {
  AssignmentAnalytics,
  AssignmentRecord,
  AuditActorRole,
  AuditLogRecord,
  ClassroomBackendErrorCode,
  CourseAnalyticsResponse,
  CourseRecord,
  IClassroomBackend,
  MeasureWeaknessAggregate,
  ReceiptVerificationResult,
  StudentAssignmentProgress,
  StudentCourseView,
  StudentRecord,
  SubmissionFilter,
  SubmissionPayload,
  SubmissionReceipt,
  SubmissionRecord,
  UnitAnalytics,
  UnitRecord,
  WeakMeasureSummary,
} from '../contracts/classroomTypes';
import {
  computeHmacSha256Hex,
  constantTimeEqual,
  deriveReceiptCode,
  maskStudentInitials,
  verifyReceiptSignature,
  buildCanonicalReceiptPayload,
} from './receiptCrypto';
import { compressPackJson, serializeRhythmPack } from './rhythmpack';
import type { StorageLike } from './storage';

export const DEMO_JOIN_CODE = 'DEMO-2026';
export const DEMO_TEACHER_API_KEY = 'demo-teacher-key';
const DEFAULT_MOCK_HMAC_SECRET = 'rhythm-academy-local-mock-hmac-v3';
const DEFAULT_MOCK_DB_KEY = 'rhythm_academy_local_mock_db_v3';

export class ClassroomBackendError extends Error {
  readonly code: ClassroomBackendErrorCode;

  constructor(code: ClassroomBackendErrorCode, message: string) {
    super(message);
    this.name = 'ClassroomBackendError';
    this.code = code;
  }
}

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: {
    code?: ClassroomBackendErrorCode;
    message?: string;
  };
}

const KNOWN_ERROR_CODES = new Set<ClassroomBackendErrorCode>([
  'UNAUTHORIZED',
  'INVALID_JOIN_CODE',
  'COURSE_INACTIVE',
  'ASSIGNMENT_NOT_FOUND',
  'ASSIGNMENT_CLOSED',
  'ASSIGNMENT_PAST_DUE',
  'MAX_ATTEMPTS_EXCEEDED',
  'INVALID_PAYLOAD',
  'RECEIPT_NOT_FOUND',
  'SERVER_MISCONFIGURED',
  'NETWORK_ERROR',
  'INTERNAL_ERROR',
]);

function normalizeErrorCode(code: unknown): ClassroomBackendErrorCode {
  if (typeof code === 'string' && KNOWN_ERROR_CODES.has(code as ClassroomBackendErrorCode)) {
    return code as ClassroomBackendErrorCode;
  }
  return 'INTERNAL_ERROR';
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function safeParseWeakMeasures(json: string): WeakMeasureSummary[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as WeakMeasureSummary[]) : [];
  } catch {
    return [];
  }
}

function aggregateWeakestMeasures(
  submissions: SubmissionRecord[],
  limit = 5
): MeasureWeaknessAggregate[] {
  const buckets = new Map<number, { sumPct: number; count: number }>();
  for (const sub of submissions) {
    const list = safeParseWeakMeasures(sub.weakest_measures_json);
    for (const item of list) {
      if (typeof item?.unrolled_measure !== 'number' || typeof item?.accuracy_pct !== 'number') {
        continue;
      }
      const prev = buckets.get(item.unrolled_measure) ?? { sumPct: 0, count: 0 };
      prev.sumPct += item.accuracy_pct;
      prev.count += 1;
      buckets.set(item.unrolled_measure, prev);
    }
  }
  const aggregates: MeasureWeaknessAggregate[] = [];
  for (const [unrolled_measure, stats] of buckets.entries()) {
    aggregates.push({
      unrolled_measure,
      avg_accuracy_pct: round2(stats.sumPct / stats.count),
      occurrences: stats.count,
    });
  }
  return aggregates
    .sort((a, b) => a.avg_accuracy_pct - b.avg_accuracy_pct || b.occurrences - a.occurrences)
    .slice(0, limit);
}

/**
 * Valid MusicXML 4.0 fallback used when LocalMockBackend seeds demo assignments
 * without external library scores.
 */
const FALLBACK_DEMO_MUSICXML_4_4 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work>
    <work-title>Pulso Base 4/4</work-title>
  </work>
  <identification>
    <creator type="composer">RhythmAcademy</creator>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Percussion</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type>
          <metronome><beat-unit>quarter</beat-unit><per-minute>100</per-minute></metronome>
        </direction-type>
        <sound tempo="100"/>
      </direction>
      <direction placement="below">
        <direction-type><dynamics><mf/></dynamics></direction-type>
      </direction>
      <note id="demo1_n1"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo1_n2"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo1_n3"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo1_n4"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note id="demo1_n5"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo1_n6"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><beam number="1">begin</beam></note>
      <note id="demo1_n7"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><beam number="1">end</beam></note>
      <note id="demo1_n8"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
      <barline location="right"><bar-style>light-heavy</bar-style></barline>
    </measure>
  </part>
</score-partwise>`;

const FALLBACK_DEMO_MUSICXML_3_4 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work>
    <work-title>Vals de Precisión 3/4</work-title>
  </work>
  <identification>
    <creator type="composer">RhythmAcademy</creator>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Percussion</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>3</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type>
          <metronome><beat-unit>quarter</beat-unit><per-minute>108</per-minute></metronome>
        </direction-type>
        <sound tempo="108"/>
      </direction>
      <direction placement="below">
        <direction-type><dynamics><f/></dynamics></direction-type>
      </direction>
      <note id="demo2_n1"><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo2_n2"><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo2_n3"><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note id="demo2_n4"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><beam number="1">begin</beam></note>
      <note id="demo2_n5"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><beam number="1">end</beam></note>
      <note id="demo2_n6"><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <note id="demo2_n7"><rest/><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <barline location="right"><bar-style>light-heavy</bar-style></barline>
    </measure>
  </part>
</score-partwise>`;

export interface LibraryScoreSeed {
  id: string;
  title: string;
  level?: string;
  musicxml_path_or_inline: string;
}

/**
 * HTTP client for Google Apps Script Web App backend.
 * Uses text/plain POST payloads to avoid unsupported CORS OPTIONS preflight requests.
 */
export class AppsScriptBackend implements IClassroomBackend {
  readonly mode = 'apps-script' as const;
  private readonly apiUrl: string;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl.trim();
  }

  private assertConfigured(): string {
    if (!this.apiUrl) {
      throw new ClassroomBackendError(
        'SERVER_MISCONFIGURED',
        'No se ha configurado la URL del servidor Google Apps Script.'
      );
    }
    return this.apiUrl;
  }

  private async requestPost<T>(body: Record<string, unknown>): Promise<T> {
    const url = this.assertConfigured();
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo de red';
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `No se pudo conectar con el servidor de aula: ${detail}`
      );
    }

    let envelope: ApiEnvelope<T>;
    try {
      envelope = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Respuesta inválida del servidor (HTTP ${response.status}).`
      );
    }

    if (!response.ok || !envelope || typeof envelope !== 'object') {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Error HTTP ${response.status} al comunicarse con el servidor de aula.`
      );
    }

    if (!envelope.ok) {
      const code = normalizeErrorCode(envelope.error?.code);
      const message =
        envelope.error?.message || `Error del servidor (${code}).`;
      throw new ClassroomBackendError(code, message);
    }

    return envelope.data as T;
  }

  private async requestGet<T>(params: Record<string, string>): Promise<T> {
    const base = this.assertConfigured();
    const qs = new URLSearchParams(params).toString();
    const sep = base.includes('?') ? '&' : '?';
    let response: Response;
    try {
      response = await fetch(`${base}${sep}${qs}`, {
        method: 'GET',
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo de red';
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `No se pudo conectar con el servidor de aula: ${detail}`
      );
    }

    let envelope: ApiEnvelope<T>;
    try {
      envelope = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Respuesta inválida del servidor (HTTP ${response.status}).`
      );
    }

    if (!response.ok || !envelope || typeof envelope !== 'object') {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Error HTTP ${response.status} al consultar el servidor de aula.`
      );
    }

    if (!envelope.ok) {
      const code = normalizeErrorCode(envelope.error?.code);
      const message =
        envelope.error?.message || `Error del servidor (${code}).`;
      throw new ClassroomBackendError(code, message);
    }

    return envelope.data as T;
  }

  joinCourse(params: {
    joinCode: string;
    studentEmail: string;
    studentName: string;
  }): Promise<StudentCourseView> {
    return this.requestPost<StudentCourseView>({
      action: 'join_course',
      join_code: params.joinCode,
      student_email: params.studentEmail,
      student_name: params.studentName,
    });
  }

  submitAttempt(payload: SubmissionPayload): Promise<SubmissionReceipt> {
    return this.requestPost<SubmissionReceipt>({
      action: 'submit',
      ...payload,
    });
  }

  verifyReceipt(receiptCode: string): Promise<ReceiptVerificationResult> {
    return this.requestGet<ReceiptVerificationResult>({
      action: 'verify',
      code: receiptCode.trim().toUpperCase(),
    });
  }

  listCourses(apiKey: string): Promise<CourseRecord[]> {
    return this.requestPost<CourseRecord[]>({
      action: 'list_courses',
      api_key: apiKey,
    });
  }

  upsertCourse(
    apiKey: string,
    course: Partial<CourseRecord> &
      Pick<CourseRecord, 'name' | 'academic_year' | 'teacher_email'>
  ): Promise<CourseRecord> {
    return this.requestPost<CourseRecord>({
      action: 'upsert_course',
      api_key: apiKey,
      course,
    });
  }

  listUnits(apiKey: string, courseId: string): Promise<UnitRecord[]> {
    return this.requestPost<UnitRecord[]>({
      action: 'list_units',
      api_key: apiKey,
      course_id: courseId,
    });
  }

  upsertUnit(
    apiKey: string,
    unit: Partial<UnitRecord> & Pick<UnitRecord, 'course_id' | 'title'>
  ): Promise<UnitRecord> {
    return this.requestPost<UnitRecord>({
      action: 'upsert_unit',
      api_key: apiKey,
      unit,
    });
  }

  listAssignments(apiKey: string, courseId: string): Promise<AssignmentRecord[]> {
    return this.requestPost<AssignmentRecord[]>({
      action: 'list_assignments',
      api_key: apiKey,
      course_id: courseId,
    });
  }

  upsertAssignment(
    apiKey: string,
    assignment: Partial<AssignmentRecord> &
      Pick<AssignmentRecord, 'course_id' | 'unit_id' | 'title' | 'pack_json'>
  ): Promise<AssignmentRecord> {
    let packedJson: string;
    try {
      packedJson = compressPackJson(assignment.pack_json);
    } catch (err) {
      return Promise.reject(
        new ClassroomBackendError(
          'INVALID_PAYLOAD',
          err instanceof Error ? err.message : 'pack_json excede el límite permitido.'
        )
      );
    }
    return this.requestPost<AssignmentRecord>({
      action: 'upsert_assignment',
      api_key: apiKey,
      assignment: {
        ...assignment,
        pack_json: packedJson,
      },
    });
  }

  listSubmissions(
    apiKey: string,
    filter?: SubmissionFilter
  ): Promise<SubmissionRecord[]> {
    return this.requestPost<SubmissionRecord[]>({
      action: 'list_submissions',
      api_key: apiKey,
      ...(filter ?? {}),
    });
  }

  getCourseAnalytics(
    apiKey: string,
    courseId: string
  ): Promise<CourseAnalyticsResponse> {
    return this.requestPost<CourseAnalyticsResponse>({
      action: 'course_analytics',
      api_key: apiKey,
      course_id: courseId,
    });
  }

  listAuditLog(apiKey: string, limit = 100): Promise<AuditLogRecord[]> {
    return this.requestPost<AuditLogRecord[]>({
      action: 'list_audit_log',
      api_key: apiKey,
      limit,
    });
  }
}

interface MockDatabase {
  courses: CourseRecord[];
  units: UnitRecord[];
  assignments: AssignmentRecord[];
  students: StudentRecord[];
  submissions: SubmissionRecord[];
  audit_log: AuditLogRecord[];
}

export interface LocalMockBackendOptions {
  storage?: StorageLike;
  storageKey?: string;
  mockHmacSecret?: string;
  mockTeacherApiKey?: string;
  seedDemo?: boolean;
  libraryScores?: LibraryScoreSeed[];
}

function emptyDb(): MockDatabase {
  return {
    courses: [],
    units: [],
    assignments: [],
    students: [],
    submissions: [],
    audit_log: [],
  };
}

/**
 * Complete relational in-memory classroom backend (optionally persisted to StorageLike)
 * with real HMAC-SHA256 receipt signing, idempotency, attempt caps, and analytics.
 */
export class LocalMockBackend implements IClassroomBackend {
  readonly mode = 'local-mock' as const;
  private readonly storage?: StorageLike;
  private readonly storageKey: string;
  private readonly hmacSecret: string;
  private readonly teacherApiKey: string;
  private db: MockDatabase;

  constructor(options?: LocalMockBackendOptions) {
    this.storage = options?.storage;
    this.storageKey = options?.storageKey ?? DEFAULT_MOCK_DB_KEY;
    this.hmacSecret = options?.mockHmacSecret ?? DEFAULT_MOCK_HMAC_SECRET;
    this.teacherApiKey = options?.mockTeacherApiKey ?? DEMO_TEACHER_API_KEY;
    this.db = this.loadDb();

    if (options?.seedDemo !== false && this.db.courses.length === 0) {
      this.seedDemoData(options?.libraryScores);
    }
  }

  private loadDb(): MockDatabase {
    if (!this.storage) return emptyDb();
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return emptyDb();
      const parsed = JSON.parse(raw) as Partial<MockDatabase>;
      return {
        courses: Array.isArray(parsed.courses) ? parsed.courses : [],
        units: Array.isArray(parsed.units) ? parsed.units : [],
        assignments: Array.isArray(parsed.assignments) ? parsed.assignments : [],
        students: Array.isArray(parsed.students) ? parsed.students : [],
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
        audit_log: Array.isArray(parsed.audit_log) ? parsed.audit_log : [],
      };
    } catch {
      return emptyDb();
    }
  }

  private persistDb(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.db));
    } catch {
      // Ignore storage quota errors
    }
  }

  private appendAudit(
    actor_role: AuditActorRole,
    actor_id: string,
    action: string,
    target_id: string,
    detail: string
  ): void {
    this.db.audit_log.push({
      log_id: makeId('log'),
      actor_role,
      actor_id,
      action,
      target_id,
      timestamp_iso: new Date().toISOString(),
      detail,
    });
  }

  private assertTeacherKey(apiKey: string): void {
    if (!apiKey || !constantTimeEqual(apiKey.trim(), this.teacherApiKey)) {
      throw new ClassroomBackendError(
        'UNAUTHORIZED',
        'TEACHER_API_KEY inválida o ausente.'
      );
    }
  }

  private findCourseByJoinCode(joinCode: string): CourseRecord | undefined {
    const normalized = joinCode.trim().toUpperCase();
    return this.db.courses.find(
      (c) => c.join_code.trim().toUpperCase() === normalized
    );
  }

  /**
   * Seeds a realistic demo course with 2 visible units and 2 published assignments.
   * Idempotent: does nothing if DEMO-2026 already exists.
   */
  seedDemoData(libraryScores?: LibraryScoreSeed[]): CourseRecord {
    const existing = this.findCourseByJoinCode(DEMO_JOIN_CODE);
    if (existing) return existing;

    const nowIso = new Date().toISOString();
    const course: CourseRecord = {
      course_id: 'crs_demo_2026',
      name: 'Rítmica Aplicada I (Demo)',
      academic_year: '2026',
      join_code: DEMO_JOIN_CODE,
      teacher_email: 'docente@rhythmacademy.demo',
      default_calibration_preset_json: JSON.stringify({
        device_type: 'usb_keyboard',
        offset_ms: 0,
      }),
      active: true,
      created_at_iso: nowIso,
    };

    const unit1: UnitRecord = {
      unit_id: 'unit_demo_1',
      course_id: course.course_id,
      order_index: 1,
      title: 'Unidad 1 — Pulso y subdivisiones',
      description: 'Consolidación de pulso constante y figuras binarias básicas.',
      visible: true,
    };

    const unit2: UnitRecord = {
      unit_id: 'unit_demo_2',
      course_id: course.course_id,
      order_index: 2,
      title: 'Unidad 2 — Métrica ternaria y evaluación',
      description: 'Control de compás 3/4 bajo condiciones de evaluación certificada.',
      visible: true,
    };

    const score1 = libraryScores?.[0];
    const score2 = libraryScores?.[1];

    const pack1 = serializeRhythmPack({
      schema_version: '1.0',
      pack_id: 'pack_demo_pulso',
      title: 'Práctica: Pulso Base 4/4',
      author: 'Cátedra Rítmica',
      role_mode: 'practice',
      locked_profile: 'Estudiante',
      locked_tempo_pct: 100,
      max_attempts: 5,
      scoring_rule: 'best_of_n',
      items: [
        {
          id: score1?.id ?? 'demo_item_1',
          title: score1?.title ?? 'Pulso Base 4/4',
          level: score1?.level ?? 'Inicial',
          musicxml_path_or_inline:
            score1?.musicxml_path_or_inline ?? FALLBACK_DEMO_MUSICXML_4_4,
        },
      ],
    });

    const pack2 = serializeRhythmPack({
      schema_version: '1.0',
      pack_id: 'pack_demo_eval_1',
      title: 'Evaluación 1: Precisión Métrica',
      author: 'Cátedra Rítmica',
      role_mode: 'assessment',
      locked_profile: 'Académico',
      locked_tempo_pct: 100,
      max_attempts: 3,
      scoring_rule: 'best_of_n',
      items: [
        {
          id: score2?.id ?? 'demo_item_2',
          title: score2?.title ?? 'Vals de Precisión 3/4',
          level: score2?.level ?? 'Intermedio',
          musicxml_path_or_inline:
            score2?.musicxml_path_or_inline ?? FALLBACK_DEMO_MUSICXML_3_4,
        },
      ],
    });

    const asg1: AssignmentRecord = {
      assignment_id: 'asg_demo_1',
      course_id: course.course_id,
      unit_id: unit1.unit_id,
      title: 'Práctica guiada — Pulso Base',
      instructions:
        'Mantén el pulso constante escuchando la referencia si lo necesitas. Puedes repetir y usar bucle de estudio.',
      pack_json: pack1,
      role_mode: 'practice',
      locked_profile: 'Estudiante',
      locked_tempo_pct: 100,
      max_attempts: 5,
      scoring_rule: 'best_of_n',
      allow_listen_example: true,
      allow_wait_mode: true,
      allow_calibration_edit: true,
      due_at_iso: null,
      status: 'published',
    };

    const asg2: AssignmentRecord = {
      assignment_id: 'asg_demo_2',
      course_id: course.course_id,
      unit_id: unit2.unit_id,
      title: 'Evaluación certificada — Control 3/4',
      instructions:
        'Evaluación oficial con perfil Académico a tempo real. Al finalizar recibirás tu comprobante RA verifiable.',
      pack_json: pack2,
      role_mode: 'assessment',
      locked_profile: 'Académico',
      locked_tempo_pct: 100,
      max_attempts: 3,
      scoring_rule: 'best_of_n',
      allow_listen_example: false,
      allow_wait_mode: false,
      allow_calibration_edit: true,
      due_at_iso: null,
      status: 'published',
    };

    this.db.courses.push(course);
    this.db.units.push(unit1, unit2);
    this.db.assignments.push(asg1, asg2);
    this.appendAudit(
      'system',
      'system',
      'seed_demo_data',
      course.course_id,
      `Curso demo ${DEMO_JOIN_CODE} inicializado con 2 unidades y 2 asignaciones.`
    );
    this.persistDb();
    return course;
  }

  private buildReceipt(
    sub: SubmissionRecord,
    assignment: AssignmentRecord,
    course: CourseRecord,
    idempotentReplay: boolean
  ): SubmissionReceipt {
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

  async joinCourse(params: {
    joinCode: string;
    studentEmail: string;
    studentName: string;
  }): Promise<StudentCourseView> {
    const email = params.studentEmail.trim().toLowerCase();
    const fullName = params.studentName.trim();
    const joinCode = params.joinCode.trim().toUpperCase();

    if (!joinCode || !email || !fullName) {
      throw new ClassroomBackendError(
        'INVALID_PAYLOAD',
        'Debes indicar código del curso, nombre completo y correo institucional.'
      );
    }

    const course = this.findCourseByJoinCode(joinCode);
    if (!course) {
      throw new ClassroomBackendError(
        'INVALID_JOIN_CODE',
        `No existe ningún curso con el código "${joinCode}".`
      );
    }
    if (!course.active) {
      throw new ClassroomBackendError(
        'COURSE_INACTIVE',
        `El curso "${course.name}" no está activo actualmente.`
      );
    }

    let student = this.db.students.find(
      (s) => s.course_id === course.course_id && s.email === email
    );
    if (!student) {
      student = {
        student_id: makeId('stu'),
        course_id: course.course_id,
        email,
        full_name: fullName,
        registered_at_iso: new Date().toISOString(),
      };
      this.db.students.push(student);
      this.appendAudit(
        'student',
        email,
        'join_course',
        course.course_id,
        `Estudiante inscrito en ${course.name}`
      );
      this.persistDb();
    } else if (student.full_name !== fullName) {
      student.full_name = fullName;
      this.persistDb();
    }

    const units = this.db.units
      .filter((u) => u.course_id === course.course_id && u.visible)
      .sort((a, b) => a.order_index - b.order_index);
    const visibleUnitIds = new Set(units.map((u) => u.unit_id));

    const assignments = this.db.assignments.filter(
      (a) =>
        a.course_id === course.course_id &&
        visibleUnitIds.has(a.unit_id) &&
        a.status !== 'draft'
    );

    const nowMs = Date.now();
    const progress_by_assignment: Record<string, StudentAssignmentProgress> = {};
    for (const asg of assignments) {
      const attempts = this.db.submissions
        .filter(
          (s) => s.assignment_id === asg.assignment_id && s.student_email === email
        )
        .sort((a, b) => a.attempt_number - b.attempt_number);

      const latest = attempts.length > 0 ? attempts[attempts.length - 1] : null;
      const bestScore =
        attempts.length > 0
          ? Math.max(...attempts.map((a) => a.total_score))
          : null;
      const bestCenteredScore =
        attempts.length > 0
          ? Math.max(...attempts.map((a) => a.centered_score))
          : null;
      const pastDue = Boolean(
        asg.due_at_iso && !Number.isNaN(Date.parse(asg.due_at_iso)) && nowMs > Date.parse(asg.due_at_iso)
      );

      progress_by_assignment[asg.assignment_id] = {
        assignment_id: asg.assignment_id,
        attempts_used: attempts.length,
        best_score: bestScore,
        best_centered_score: bestCenteredScore,
        latest_receipt_code: latest?.receipt_code ?? null,
        latest_server_timestamp_iso: latest?.server_timestamp_iso ?? null,
        latest_email_status: latest?.email_status ?? null,
        past_due: pastDue,
      };
    }

    return {
      course: { ...course },
      student: { ...student },
      units: units.map((u) => ({ ...u })),
      assignments: assignments.map((a) => ({ ...a })),
      progress_by_assignment,
    };
  }

  async submitAttempt(payload: SubmissionPayload): Promise<SubmissionReceipt> {
    const email = (payload.student_email ?? '').trim().toLowerCase();
    const studentName = (payload.student_name ?? '').trim();
    const joinCode = (payload.join_code ?? '').trim().toUpperCase();
    const uuid = (payload.client_submission_uuid ?? '').trim();

    if (!uuid || !joinCode || !payload.assignment_id || !email || !studentName) {
      throw new ClassroomBackendError(
        'INVALID_PAYLOAD',
        'Faltan campos obligatorios en la entrega.'
      );
    }

    const course = this.findCourseByJoinCode(joinCode);
    if (!course) {
      throw new ClassroomBackendError(
        'INVALID_JOIN_CODE',
        `Código de curso inválido: "${joinCode}".`
      );
    }
    if (!course.active) {
      throw new ClassroomBackendError(
        'COURSE_INACTIVE',
        `El curso "${course.name}" está inactivo.`
      );
    }

    const assignment = this.db.assignments.find(
      (a) =>
        a.assignment_id === payload.assignment_id &&
        a.course_id === course.course_id
    );
    if (!assignment) {
      throw new ClassroomBackendError(
        'ASSIGNMENT_NOT_FOUND',
        'La asignación indicada no existe en este curso.'
      );
    }

    // Idempotency replay check before status/due/max_attempts checks
    const existingReplay = this.db.submissions.find(
      (s) => s.client_submission_uuid === uuid
    );
    if (existingReplay) {
      return this.buildReceipt(existingReplay, assignment, course, true);
    }

    if (assignment.status === 'closed') {
      throw new ClassroomBackendError(
        'ASSIGNMENT_CLOSED',
        'Esta asignación está cerrada y ya no acepta entregas.'
      );
    }

    if (assignment.due_at_iso) {
      const dueMs = Date.parse(assignment.due_at_iso);
      if (!Number.isNaN(dueMs) && Date.now() > dueMs) {
        throw new ClassroomBackendError(
          'ASSIGNMENT_PAST_DUE',
          'La fecha límite de esta asignación ya venció.'
        );
      }
    }

    const previousAttempts = this.db.submissions.filter(
      (s) =>
        s.assignment_id === assignment.assignment_id &&
        s.student_email === email
    );
    if (previousAttempts.length >= assignment.max_attempts) {
      throw new ClassroomBackendError(
        'MAX_ATTEMPTS_EXCEEDED',
        `Se alcanzó el límite de ${assignment.max_attempts} intento(s) para esta asignación.`
      );
    }

    let student = this.db.students.find(
      (s) => s.course_id === course.course_id && s.email === email
    );
    if (!student) {
      student = {
        student_id: makeId('stu'),
        course_id: course.course_id,
        email,
        full_name: studentName,
        registered_at_iso: new Date().toISOString(),
      };
      this.db.students.push(student);
    }

    const submissionId = makeId('sub');
    const attemptNumber = previousAttempts.length + 1;
    const serverTimestampIso = new Date().toISOString();
    const totalScore = round2(payload.total_score);
    const centeredScore = round2(payload.centered_score);

    const canonical = buildCanonicalReceiptPayload({
      submission_id: submissionId,
      assignment_id: assignment.assignment_id,
      course_id: course.course_id,
      student_email: email,
      attempt_number: attemptNumber,
      total_score: totalScore,
      centered_score: centeredScore,
      server_timestamp_iso: serverTimestampIso,
    });
    const hmacSignature = await computeHmacSha256Hex(canonical, this.hmacSecret);
    const receiptCode = deriveReceiptCode(hmacSignature, serverTimestampIso);

    const record: SubmissionRecord = {
      submission_id: submissionId,
      client_submission_uuid: uuid,
      receipt_code: receiptCode,
      hmac_signature: hmacSignature,
      assignment_id: assignment.assignment_id,
      course_id: course.course_id,
      unit_id: assignment.unit_id,
      student_email: email,
      student_name: studentName,
      attempt_number: attemptNumber,
      total_score: totalScore,
      centered_score: centeredScore,
      mean_offset_ms: round2(payload.mean_offset_ms),
      std_dev_ms: round2(payload.std_dev_ms),
      tendency: payload.tendency,
      structural_error_count: Math.max(0, Math.round(payload.structural_error_count)),
      pitch_accuracy_pct:
        payload.pitch_accuracy_pct !== null && payload.pitch_accuracy_pct !== undefined
          ? round2(payload.pitch_accuracy_pct)
          : null,
      weakest_measures_json: JSON.stringify(payload.weakest_measures ?? []),
      summary_json: JSON.stringify(payload.summary ?? {}),
      client_app_version: payload.client_app_version || '3.0.0',
      server_timestamp_iso: serverTimestampIso,
      email_status: 'skipped',
    };

    this.db.submissions.push(record);
    this.appendAudit(
      'student',
      email,
      'submit',
      record.submission_id,
      `Entrega ${receiptCode} (intento ${attemptNumber}/${assignment.max_attempts})`
    );
    this.persistDb();

    return this.buildReceipt(record, assignment, course, false);
  }

  async verifyReceipt(receiptCode: string): Promise<ReceiptVerificationResult> {
    const code = receiptCode.trim().toUpperCase();
    const record = this.db.submissions.find(
      (s) => s.receipt_code.trim().toUpperCase() === code
    );

    if (!record) {
      return {
        valid: false,
        found: false,
        tampered: false,
        receipt_code: code,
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

    const course = this.db.courses.find((c) => c.course_id === record.course_id);
    const assignment = this.db.assignments.find(
      (a) => a.assignment_id === record.assignment_id
    );
    const signatureOk = await verifyReceiptSignature(record, this.hmacSecret);

    if (!signatureOk) {
      return {
        valid: false,
        found: true,
        tampered: true,
        receipt_code: record.receipt_code,
        student_initials: maskStudentInitials(record.student_name),
        course_name: course?.name ?? null,
        assignment_title: assignment?.title ?? null,
        attempt_number: record.attempt_number,
        total_score: null,
        centered_score: null,
        tendency: null,
        server_timestamp_iso: record.server_timestamp_iso,
        message: 'ALERTA: la firma criptográfica HMAC-SHA256 no coincide (registro alterado).',
      };
    }

    return {
      valid: true,
      found: true,
      tampered: false,
      receipt_code: record.receipt_code,
      student_initials: maskStudentInitials(record.student_name),
      course_name: course?.name ?? null,
      assignment_title: assignment?.title ?? null,
      attempt_number: record.attempt_number,
      total_score: record.total_score,
      centered_score: record.centered_score,
      tendency: record.tendency,
      server_timestamp_iso: record.server_timestamp_iso,
      message: 'Comprobante auténtico verificado con HMAC-SHA256.',
    };
  }

  async listCourses(apiKey: string): Promise<CourseRecord[]> {
    this.assertTeacherKey(apiKey);
    return this.db.courses.map((c) => ({ ...c }));
  }

  async upsertCourse(
    apiKey: string,
    course: Partial<CourseRecord> &
      Pick<CourseRecord, 'name' | 'academic_year' | 'teacher_email'>
  ): Promise<CourseRecord> {
    this.assertTeacherKey(apiKey);
    const nowIso = new Date().toISOString();
    const joinCode = (
      course.join_code?.trim() ||
      `RA-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
    ).toUpperCase();

    const existingIdx = course.course_id
      ? this.db.courses.findIndex((c) => c.course_id === course.course_id)
      : -1;

    const record: CourseRecord = {
      course_id:
        existingIdx >= 0
          ? this.db.courses[existingIdx].course_id
          : course.course_id?.trim() || makeId('crs'),
      name: course.name.trim(),
      academic_year: course.academic_year.trim(),
      join_code: joinCode,
      teacher_email: course.teacher_email.trim().toLowerCase(),
      default_calibration_preset_json:
        course.default_calibration_preset_json ?? '{}',
      active: course.active ?? true,
      created_at_iso:
        existingIdx >= 0
          ? this.db.courses[existingIdx].created_at_iso
          : course.created_at_iso ?? nowIso,
    };

    if (existingIdx >= 0) {
      this.db.courses[existingIdx] = record;
    } else {
      this.db.courses.push(record);
    }

    this.appendAudit(
      'teacher',
      record.teacher_email,
      'upsert_course',
      record.course_id,
      `Curso ${record.name} (${record.join_code})`
    );
    this.persistDb();
    return { ...record };
  }

  async listUnits(apiKey: string, courseId: string): Promise<UnitRecord[]> {
    this.assertTeacherKey(apiKey);
    return this.db.units
      .filter((u) => u.course_id === courseId)
      .sort((a, b) => a.order_index - b.order_index)
      .map((u) => ({ ...u }));
  }

  async upsertUnit(
    apiKey: string,
    unit: Partial<UnitRecord> & Pick<UnitRecord, 'course_id' | 'title'>
  ): Promise<UnitRecord> {
    this.assertTeacherKey(apiKey);
    const existingIdx = unit.unit_id
      ? this.db.units.findIndex((u) => u.unit_id === unit.unit_id)
      : -1;

    const siblingCount = this.db.units.filter(
      (u) => u.course_id === unit.course_id
    ).length;

    const record: UnitRecord = {
      unit_id:
        existingIdx >= 0
          ? this.db.units[existingIdx].unit_id
          : unit.unit_id?.trim() || makeId('unit'),
      course_id: unit.course_id,
      order_index:
        typeof unit.order_index === 'number'
          ? unit.order_index
          : existingIdx >= 0
            ? this.db.units[existingIdx].order_index
            : siblingCount + 1,
      title: unit.title.trim(),
      description: (unit.description ?? '').trim(),
      visible: unit.visible ?? true,
    };

    if (existingIdx >= 0) {
      this.db.units[existingIdx] = record;
    } else {
      this.db.units.push(record);
    }

    this.appendAudit(
      'teacher',
      'teacher',
      'upsert_unit',
      record.unit_id,
      `Unidad "${record.title}"`
    );
    this.persistDb();
    return { ...record };
  }

  async listAssignments(
    apiKey: string,
    courseId: string
  ): Promise<AssignmentRecord[]> {
    this.assertTeacherKey(apiKey);
    return this.db.assignments
      .filter((a) => a.course_id === courseId)
      .map((a) => ({ ...a }));
  }

  async upsertAssignment(
    apiKey: string,
    assignment: Partial<AssignmentRecord> &
      Pick<AssignmentRecord, 'course_id' | 'unit_id' | 'title' | 'pack_json'>
  ): Promise<AssignmentRecord> {
    this.assertTeacherKey(apiKey);
    const existingIdx = assignment.assignment_id
      ? this.db.assignments.findIndex(
          (a) => a.assignment_id === assignment.assignment_id
        )
      : -1;

    let packedJson: string;
    try {
      packedJson = compressPackJson(assignment.pack_json);
    } catch (err) {
      throw new ClassroomBackendError(
        'INVALID_PAYLOAD',
        err instanceof Error ? err.message : 'pack_json excede el límite permitido.'
      );
    }

    const record: AssignmentRecord = {
      assignment_id:
        existingIdx >= 0
          ? this.db.assignments[existingIdx].assignment_id
          : assignment.assignment_id?.trim() || makeId('asg'),
      course_id: assignment.course_id,
      unit_id: assignment.unit_id,
      title: assignment.title.trim(),
      instructions: (assignment.instructions ?? '').trim(),
      pack_json: packedJson,
      role_mode: assignment.role_mode ?? 'assessment',
      locked_profile: assignment.locked_profile ?? 'Académico',
      locked_tempo_pct: Math.max(
        40,
        Math.min(120, Math.round(assignment.locked_tempo_pct ?? 100))
      ),
      max_attempts: Math.max(1, Math.round(assignment.max_attempts ?? 3)),
      scoring_rule: assignment.scoring_rule ?? 'best_of_n',
      allow_listen_example: assignment.allow_listen_example ?? false,
      allow_wait_mode: assignment.allow_wait_mode ?? false,
      allow_calibration_edit: assignment.allow_calibration_edit ?? true,
      due_at_iso: assignment.due_at_iso || null,
      status: assignment.status ?? 'draft',
    };

    if (existingIdx >= 0) {
      this.db.assignments[existingIdx] = record;
    } else {
      this.db.assignments.push(record);
    }

    this.appendAudit(
      'teacher',
      'teacher',
      'upsert_assignment',
      record.assignment_id,
      `Asignación "${record.title}" (${record.status})`
    );
    this.persistDb();
    return { ...record };
  }

  async listSubmissions(
    apiKey: string,
    filter?: SubmissionFilter
  ): Promise<SubmissionRecord[]> {
    this.assertTeacherKey(apiKey);
    return this.db.submissions
      .filter((s) => {
        if (filter?.course_id && s.course_id !== filter.course_id) return false;
        if (filter?.unit_id && s.unit_id !== filter.unit_id) return false;
        if (filter?.assignment_id && s.assignment_id !== filter.assignment_id) {
          return false;
        }
        if (
          filter?.student_email &&
          !s.student_email
            .toLowerCase()
            .includes(filter.student_email.trim().toLowerCase())
        ) {
          return false;
        }
        if (
          filter?.receipt_code &&
          s.receipt_code.trim().toUpperCase() !==
            filter.receipt_code.trim().toUpperCase()
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        b.server_timestamp_iso.localeCompare(a.server_timestamp_iso)
      )
      .map((s) => ({ ...s }));
  }

  async getCourseAnalytics(
    apiKey: string,
    courseId: string
  ): Promise<CourseAnalyticsResponse> {
    this.assertTeacherKey(apiKey);
    const course = this.db.courses.find((c) => c.course_id === courseId);
    if (!course) {
      throw new ClassroomBackendError(
        'ASSIGNMENT_NOT_FOUND',
        `Curso no encontrado: "${courseId}".`
      );
    }

    const students = this.db.students.filter((s) => s.course_id === courseId);
    const units = this.db.units
      .filter((u) => u.course_id === courseId)
      .sort((a, b) => a.order_index - b.order_index);
    const assignments = this.db.assignments.filter(
      (a) => a.course_id === courseId
    );
    const submissions = this.db.submissions.filter(
      (s) => s.course_id === courseId
    );

    const enrolledCount = students.length;
    const publishedAssignments = assignments.filter(
      (a) => a.status === 'published'
    );

    const by_assignment: AssignmentAnalytics[] = assignments.map((asg) => {
      const subs = submissions.filter(
        (s) => s.assignment_id === asg.assignment_id
      );
      const uniqueStudents = new Set(subs.map((s) => s.student_email)).size;
      const rate =
        enrolledCount > 0 ? round2((uniqueStudents / enrolledCount) * 100) : 0;
      return {
        assignment_id: asg.assignment_id,
        unit_id: asg.unit_id,
        title: asg.title,
        status: asg.status,
        submission_count: subs.length,
        unique_students: uniqueStudents,
        submission_rate_pct: rate,
        avg_total_score:
          subs.length > 0
            ? round2(
                subs.reduce((acc, s) => acc + s.total_score, 0) / subs.length
              )
            : 0,
        avg_centered_score:
          subs.length > 0
            ? round2(
                subs.reduce((acc, s) => acc + s.centered_score, 0) / subs.length
              )
            : 0,
        avg_std_dev_ms:
          subs.length > 0
            ? round2(
                subs.reduce((acc, s) => acc + s.std_dev_ms, 0) / subs.length
              )
            : 0,
        total_structural_errors: subs.reduce(
          (acc, s) => acc + s.structural_error_count,
          0
        ),
        weakest_measures: aggregateWeakestMeasures(subs, 5),
      };
    });

    const by_unit: UnitAnalytics[] = units.map((unit) => {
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
        .filter((s) =>
          publishedAssignments.some((a) => a.assignment_id === s.assignment_id)
        )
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

  async listAuditLog(apiKey: string, limit = 100): Promise<AuditLogRecord[]> {
    this.assertTeacherKey(apiKey);
    const maxItems = Math.max(1, Math.min(500, Math.round(limit)));
    return [...this.db.audit_log]
      .sort((a, b) => b.timestamp_iso.localeCompare(a.timestamp_iso))
      .slice(0, maxItems)
      .map((l) => ({ ...l }));
  }
}

export type ClassroomBackendProvider = 'auto' | 'apps-script' | 'cloudflare-d1';

/**
 * Detects whether an endpoint URL targets a Cloudflare Workers + D1 + R2 backend.
 */
export function isCloudflareBackendUrl(apiUrl: string): boolean {
  const trimmed = apiUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'script.google.com' ||
      host.endsWith('.script.google.com') ||
      host === 'script.googleusercontent.com' ||
      host.endsWith('.script.googleusercontent.com')
    ) {
      return false;
    }
    if (host.endsWith('.workers.dev') || host.startsWith('cf-') || host.includes('.r2.') || host.includes('cloudflare')) {
      return true;
    }
    const backendParam = (parsed.searchParams.get('backend') ?? '').toLowerCase();
    const providerParam = (parsed.searchParams.get('provider') ?? '').toLowerCase();
    if (
      backendParam === 'cloudflare' ||
      backendParam === 'cloudflare-d1' ||
      providerParam === 'cloudflare' ||
      providerParam === 'cloudflare-d1'
    ) {
      return true;
    }
    return false;
  } catch {
    return /\.workers\.dev(?:\/|\?|$)/i.test(trimmed);
  }
}

/**
 * HTTP client for the free-tier Cloudflare Workers + D1 (SQLite) + R2 backend.
 * Uses JSON POST payloads with explicit CORS and X-Teacher-Api-Key headers.
 * `.rhythmpack` assets are stored in R2 (no Google Sheets 48k cell size limit).
 */
export class CloudflareD1Backend implements IClassroomBackend {
  readonly mode = 'cloudflare-d1' as const;
  private readonly apiUrl: string;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl.trim().replace(/\/+$/, '');
  }

  private assertConfigured(): string {
    if (!this.apiUrl) {
      throw new ClassroomBackendError(
        'SERVER_MISCONFIGURED',
        'No se ha configurado la URL del Worker de Cloudflare.'
      );
    }
    return this.apiUrl;
  }

  private async requestPost<T>(
    body: Record<string, unknown>,
    apiKey?: string
  ): Promise<T> {
    const url = this.assertConfigured();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (apiKey && apiKey.trim().length > 0) {
      headers['X-Teacher-Api-Key'] = apiKey.trim();
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo de red';
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `No se pudo conectar con el servidor Cloudflare: ${detail}`
      );
    }

    let envelope: ApiEnvelope<T>;
    try {
      envelope = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Respuesta inválida del Worker Cloudflare (HTTP ${response.status}).`
      );
    }

    if (!envelope || typeof envelope !== 'object') {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Error HTTP ${response.status} al comunicarse con el Worker Cloudflare.`
      );
    }

    if (!envelope.ok) {
      const code = normalizeErrorCode(envelope.error?.code);
      const message =
        envelope.error?.message || `Error del servidor Cloudflare (${code}).`;
      throw new ClassroomBackendError(code, message);
    }

    return envelope.data as T;
  }

  private async requestGet<T>(params: Record<string, string>): Promise<T> {
    const base = this.assertConfigured();
    const qs = new URLSearchParams(params).toString();
    const sep = base.includes('?') ? '&' : '?';

    let response: Response;
    try {
      response = await fetch(`${base}${sep}${qs}`, {
        method: 'GET',
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo de red';
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `No se pudo conectar con el servidor Cloudflare: ${detail}`
      );
    }

    let envelope: ApiEnvelope<T>;
    try {
      envelope = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Respuesta inválida del Worker Cloudflare (HTTP ${response.status}).`
      );
    }

    if (!envelope || typeof envelope !== 'object') {
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `Error HTTP ${response.status} al consultar el Worker Cloudflare.`
      );
    }

    if (!envelope.ok) {
      const code = normalizeErrorCode(envelope.error?.code);
      const message =
        envelope.error?.message || `Error del servidor Cloudflare (${code}).`;
      throw new ClassroomBackendError(code, message);
    }

    return envelope.data as T;
  }

  joinCourse(params: {
    joinCode: string;
    studentEmail: string;
    studentName: string;
  }): Promise<StudentCourseView> {
    return this.requestPost<StudentCourseView>({
      action: 'join_course',
      join_code: params.joinCode,
      student_email: params.studentEmail,
      student_name: params.studentName,
    });
  }

  submitAttempt(payload: SubmissionPayload): Promise<SubmissionReceipt> {
    return this.requestPost<SubmissionReceipt>({
      action: 'submit',
      ...payload,
    });
  }

  verifyReceipt(receiptCode: string): Promise<ReceiptVerificationResult> {
    return this.requestGet<ReceiptVerificationResult>({
      action: 'verify',
      code: receiptCode.trim().toUpperCase(),
    });
  }

  listCourses(apiKey: string): Promise<CourseRecord[]> {
    return this.requestPost<CourseRecord[]>(
      { action: 'list_courses' },
      apiKey
    );
  }

  upsertCourse(
    apiKey: string,
    course: Partial<CourseRecord> &
      Pick<CourseRecord, 'name' | 'academic_year' | 'teacher_email'>
  ): Promise<CourseRecord> {
    return this.requestPost<CourseRecord>(
      { action: 'upsert_course', course },
      apiKey
    );
  }

  listUnits(apiKey: string, courseId: string): Promise<UnitRecord[]> {
    return this.requestPost<UnitRecord[]>(
      { action: 'list_units', course_id: courseId },
      apiKey
    );
  }

  upsertUnit(
    apiKey: string,
    unit: Partial<UnitRecord> & Pick<UnitRecord, 'course_id' | 'title'>
  ): Promise<UnitRecord> {
    return this.requestPost<UnitRecord>(
      { action: 'upsert_unit', unit },
      apiKey
    );
  }

  listAssignments(apiKey: string, courseId: string): Promise<AssignmentRecord[]> {
    return this.requestPost<AssignmentRecord[]>(
      { action: 'list_assignments', course_id: courseId },
      apiKey
    );
  }

  upsertAssignment(
    apiKey: string,
    assignment: Partial<AssignmentRecord> &
      Pick<AssignmentRecord, 'course_id' | 'unit_id' | 'title' | 'pack_json'>
  ): Promise<AssignmentRecord> {
    if (!assignment.pack_json || assignment.pack_json.trim().length === 0) {
      return Promise.reject(
        new ClassroomBackendError(
          'INVALID_PAYLOAD',
          'pack_json no puede estar vacío.'
        )
      );
    }
    return this.requestPost<AssignmentRecord>(
      { action: 'upsert_assignment', assignment },
      apiKey
    );
  }

  uploadPack(
    apiKey: string,
    courseId: string,
    assignmentId: string,
    packJson: string
  ): Promise<{ pack_r2_key: string; size_bytes: number }> {
    return this.requestPost<{ pack_r2_key: string; size_bytes: number }>(
      {
        action: 'upload_pack',
        course_id: courseId,
        assignment_id: assignmentId,
        pack_json: packJson,
      },
      apiKey
    );
  }

  async downloadPack(packR2Key: string): Promise<string> {
    const base = this.assertConfigured();
    const qs = new URLSearchParams({
      action: 'download_pack',
      key: packR2Key,
    }).toString();
    const sep = base.includes('?') ? '&' : '?';

    let response: Response;
    try {
      response = await fetch(`${base}${sep}${qs}`, { method: 'GET' });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo de red';
      throw new ClassroomBackendError(
        'NETWORK_ERROR',
        `No se pudo descargar el paquete desde R2: ${detail}`
      );
    }

    if (!response.ok) {
      let message = `Error HTTP ${response.status} al descargar el paquete desde R2.`;
      let code: ClassroomBackendErrorCode = 'NETWORK_ERROR';
      try {
        const envelope = (await response.json()) as ApiEnvelope<unknown>;
        if (envelope && envelope.ok === false) {
          code = normalizeErrorCode(envelope.error?.code);
          message = envelope.error?.message || message;
        }
      } catch {
        // Keep HTTP fallback message
      }
      throw new ClassroomBackendError(code, message);
    }

    return response.text();
  }

  listSubmissions(
    apiKey: string,
    filter?: SubmissionFilter
  ): Promise<SubmissionRecord[]> {
    return this.requestPost<SubmissionRecord[]>(
      { action: 'list_submissions', ...(filter ?? {}) },
      apiKey
    );
  }

  getCourseAnalytics(
    apiKey: string,
    courseId: string
  ): Promise<CourseAnalyticsResponse> {
    return this.requestPost<CourseAnalyticsResponse>(
      { action: 'course_analytics', course_id: courseId },
      apiKey
    );
  }

  listAuditLog(apiKey: string, limit = 100): Promise<AuditLogRecord[]> {
    return this.requestPost<AuditLogRecord[]>(
      { action: 'list_audit_log', limit },
      apiKey
    );
  }
}

export interface CreateClassroomBackendOptions {
  apiUrl?: string;
  useLocalMock?: boolean;
  backendProvider?: ClassroomBackendProvider;
  storage?: StorageLike;
  mockHmacSecret?: string;
  mockTeacherApiKey?: string;
  libraryScores?: LibraryScoreSeed[];
}

/**
 * Factory selecting cleanly between LocalMockBackend, CloudflareD1Backend, and AppsScriptBackend.
 */
export function createClassroomBackend(
  options?: CreateClassroomBackendOptions
): IClassroomBackend {
  const apiUrl = (options?.apiUrl ?? '').trim();
  if (options?.useLocalMock || apiUrl.length === 0) {
    return new LocalMockBackend({
      storage: options?.storage,
      mockHmacSecret: options?.mockHmacSecret,
      mockTeacherApiKey: options?.mockTeacherApiKey,
      libraryScores: options?.libraryScores,
    });
  }
  const provider = options?.backendProvider ?? 'auto';
  if (
    provider === 'cloudflare-d1' ||
    (provider === 'auto' && isCloudflareBackendUrl(apiUrl))
  ) {
    return new CloudflareD1Backend(apiUrl);
  }
  return new AppsScriptBackend(apiUrl);
}
