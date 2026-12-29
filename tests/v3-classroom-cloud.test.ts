import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  SHEET_COLUMNS,
  type AssignmentRecord,
  type IClassroomBackend,
  type SubmissionPayload,
  type SubmissionRecord,
  type SubmissionReceipt,
} from '../src/contracts/classroomTypes';
import {
  RECEIPT_ALPHABET,
  buildCanonicalReceiptPayload,
  computeHmacSha256Hex,
  computeIntegrityHash,
  constantTimeEqual,
  deriveReceiptCode,
  generateClientSubmissionUuid,
  maskStudentInitials,
  verifyReceiptSignature,
} from '../src/classroom/receiptCrypto';
import {
  AppsScriptBackend,
  ClassroomBackendError,
  DEMO_JOIN_CODE,
  DEMO_TEACHER_API_KEY,
  LocalMockBackend,
} from '../src/classroom/backendClient';
import {
  GZIP_PACK_PREFIX,
  MAX_SHEETS_PACK_CHARS,
  compressPackJson,
  decompressPackJson,
  parseRhythmPack,
  serializeRhythmPack,
} from '../src/classroom/rhythmpack';
import {
  STORAGE_KEYS,
  hashTeacherPin,
  loadCloudSettings,
  loadTeacherLockState,
  saveCloudSettings,
  saveTeacherLockState,
  verifyTeacherLockPin,
  type StorageLike,
} from '../src/classroom/storage';
import {
  enqueueOfflineSubmission,
  flushSyncQueue,
  loadSyncQueue,
  verifyQueuedSubmissionIntegrity,
} from '../src/classroom/syncQueue';
import { compileMusicXML } from '@rhythm-academy/score-compiler';
import {
  SHOWCASE_CURATED_WORKS,
  getAppRole,
  getConfiguredApiUrl,
  getRoleCapabilities,
} from '../src/classroom/roleConfig';
import {
  buildCertificationReceiptHTML,
  gradebookToCSV,
} from '../src/classroom/exporters';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const APPS_SCRIPT_DIR = path.join(REPO_ROOT, 'backend', 'apps-script');

function createMemoryStorage(): StorageLike & { rawMap: Map<string, string> } {
  const rawMap = new Map<string, string>();
  return {
    rawMap,
    getItem(key: string): string | null {
      return rawMap.has(key) ? (rawMap.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      rawMap.set(key, value);
    },
    removeItem(key: string): void {
      rawMap.delete(key);
    },
  };
}

function makeSubmissionPayload(
  overrides: Partial<SubmissionPayload> = {}
): SubmissionPayload {
  return {
    client_submission_uuid: generateClientSubmissionUuid(),
    join_code: DEMO_JOIN_CODE,
    assignment_id: 'asg_demo_2',
    student_email: 'Maria.Gonzalez@Conservatorio.edu',
    student_name: 'María González',
    total_score: 91.5,
    centered_score: 95.25,
    mean_offset_ms: -4.2,
    std_dev_ms: 11.8,
    tendency: 'rushing',
    structural_error_count: 1,
    pitch_accuracy_pct: 96.4,
    weakest_measures: [
      {
        measure: 2,
        unrolled_measure: 2,
        accuracy_pct: 75,
        hit_events: 3,
        total_events: 4,
        mean_offset_ms: -14.5,
      },
    ],
    summary: { note: 'Evaluación completada' },
    client_app_version: '3.0.0',
    ...overrides,
  };
}

function makeAssignment(
  overrides: Partial<AssignmentRecord> = {}
): AssignmentRecord {
  return {
    assignment_id: 'asg_test_1',
    course_id: 'crs_test_1',
    unit_id: 'unit_test_1',
    title: 'Evaluación Test',
    instructions: 'Instrucciones',
    pack_json: '{}',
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
    ...overrides,
  };
}

function createAppsScriptCryptoSandbox() {
  const source = fs.readFileSync(
    path.join(APPS_SCRIPT_DIR, 'CryptoReceipt.gs'),
    'utf8'
  );
  const context = vm.createContext({
    Utilities: {
      Charset: { UTF_8: 'UTF_8' },
      computeHmacSha256Signature(
        payload: string,
        secret: string,
        _charset: string
      ): number[] {
        const buf = crypto
          .createHmac('sha256', Buffer.from(String(secret), 'utf8'))
          .update(Buffer.from(String(payload), 'utf8'))
          .digest();
        // Match Apps Script signed byte array (-128..127)
        return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
      },
    },
  });
  vm.runInContext(source, context, { filename: 'CryptoReceipt.gs' });
  return context;
}

describe('Phase 3 — Frozen Relational Schema Sync', () => {
  it('SchemaSetup.gs SCHEMA_SHEETS matches SHEET_COLUMNS verbatim in names and column order', () => {
    const schemaSource = fs.readFileSync(
      path.join(APPS_SCRIPT_DIR, 'SchemaSetup.gs'),
      'utf8'
    );
    const ctx = vm.createContext({});
    vm.runInContext(schemaSource, ctx, { filename: 'SchemaSetup.gs' });

    const schemaSheets = vm.runInContext(
      'JSON.parse(JSON.stringify(SCHEMA_SHEETS))',
      ctx
    ) as Record<string, string[]>;

    const expectedSheetNames = [
      'Courses',
      'Units',
      'Assignments',
      'Students',
      'Submissions',
      'AuditLog',
    ] as const;

    expect(Object.keys(schemaSheets)).toEqual(expectedSheetNames);
    expect(Object.keys(SHEET_COLUMNS)).toEqual(expectedSheetNames);

    for (const sheetName of expectedSheetNames) {
      expect(schemaSheets[sheetName]).toEqual([...SHEET_COLUMNS[sheetName]]);
    }
  });
});

describe('Phase 3 — Receipt Crypto & HMAC-SHA256', () => {
  const sampleFields = {
    submission_id: 'sub_abc123',
    assignment_id: 'asg_demo_2',
    course_id: 'crs_demo_2026',
    student_email: '  Maria.Gonzalez@Conservatorio.EDU ',
    attempt_number: 2,
    total_score: 88.5,
    centered_score: 94.125,
    server_timestamp_iso: '2026-12-28T02:45:10.000Z',
  };
  const secret = 'super-secret-hmac-key-v3-éñ';
  const codePattern =
    /^RA-\d{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

  it('builds exact canonical v3 payload string', () => {
    const payload = buildCanonicalReceiptPayload(sampleFields);
    expect(payload).toBe(
      'v3|sub_abc123|asg_demo_2|crs_demo_2026|maria.gonzalez@conservatorio.edu|2|88.50|94.13|2026-12-28T02:45:10.000Z'
    );
  });

  it('computeHmacSha256Hex matches Node crypto.createHmac("sha256") byte-for-byte', async () => {
    const payload = buildCanonicalReceiptPayload(sampleFields);
    const tsHex = await computeHmacSha256Hex(payload, secret);
    const nodeHex = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(Buffer.from(payload, 'utf8'))
      .digest('hex');

    expect(tsHex).toBe(nodeHex);
    expect(tsHex).toMatch(/^[0-9a-f]{64}$/);
  });

  it('deriveReceiptCode produces valid ambiguity-free RA-YYYY-XXXX-XXXX format', async () => {
    const payload = buildCanonicalReceiptPayload(sampleFields);
    const hmacHex = await computeHmacSha256Hex(payload, secret);
    const code = deriveReceiptCode(hmacHex, sampleFields.server_timestamp_iso);

    expect(code).toMatch(codePattern);
    expect(code.startsWith('RA-2026-')).toBe(true);
    expect(RECEIPT_ALPHABET).toHaveLength(32);
    expect(RECEIPT_ALPHABET).not.toMatch(/[IO01]/);
  });

  it('verifyReceiptSignature accepts valid record and rejects tampered fields', async () => {
    const payload = buildCanonicalReceiptPayload(sampleFields);
    const hmac_signature = await computeHmacSha256Hex(payload, secret);
    const receipt_code = deriveReceiptCode(
      hmac_signature,
      sampleFields.server_timestamp_iso
    );
    const validRecord = {
      ...sampleFields,
      hmac_signature,
      receipt_code,
    };

    expect(await verifyReceiptSignature(validRecord, secret)).toBe(true);
    expect(
      await verifyReceiptSignature({ ...validRecord, total_score: 99.0 }, secret)
    ).toBe(false);
    expect(
      await verifyReceiptSignature(
        { ...validRecord, centered_score: 100 },
        secret
      )
    ).toBe(false);
    expect(
      await verifyReceiptSignature(
        { ...validRecord, student_email: 'other@conservatorio.edu' },
        secret
      )
    ).toBe(false);
    expect(await verifyReceiptSignature(validRecord, 'wrong-secret')).toBe(false);
  });

  it('constantTimeEqual handles equal, different, and differing-length strings', () => {
    expect(constantTimeEqual('RA-KEY-1234', 'RA-KEY-1234')).toBe(true);
    expect(constantTimeEqual('RA-KEY-1234', 'RA-KEY-1235')).toBe(false);
    expect(constantTimeEqual('short', 'much-longer-string')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
  });

  it('maskStudentInitials returns privacy-safe uppercase initials', () => {
    expect(maskStudentInitials('María González')).toBe('M. G.');
    expect(maskStudentInitials('  juan   pablo  soto ')).toBe('J. P. S.');
    expect(maskStudentInitials('Ana')).toBe('A.');
  });
});

describe('Phase 3 — Backend Rules (LocalMockBackend & Exporters)', () => {
  it('enforces teacher API key authentication (UNAUTHORIZED on wrong key)', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });

    await expect(backend.listCourses('wrong-key')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(
      backend.upsertCourse('', {
        name: 'X',
        academic_year: '2026',
        teacher_email: 't@edu.cl',
      })
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(
      backend.getCourseAnalytics('bad-key', 'crs_demo_2026')
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(backend.listAuditLog('bad-key')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('supports Course/Unit/Assignment CRUD and case-insensitive joinCourse', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });

    await expect(
      backend.joinCourse({
        joinCode: 'NO-SUCH-CODE',
        studentEmail: 'stu@edu.cl',
        studentName: 'Estudiante Uno',
      })
    ).rejects.toMatchObject({
      code: 'INVALID_JOIN_CODE',
    });

    const course = await backend.upsertCourse(DEMO_TEACHER_API_KEY, {
      name: 'Rítmica II',
      academic_year: '2026',
      join_code: 'ritmo-2026',
      teacher_email: 'Docente@Edu.CL',
    });
    expect(course.join_code).toBe('RITMO-2026');
    expect(course.teacher_email).toBe('docente@edu.cl');

    const unit = await backend.upsertUnit(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      title: 'Unidad 1 — Polirritmia',
      order_index: 1,
      visible: true,
    });
    const hiddenUnit = await backend.upsertUnit(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      title: 'Unidad Oculta',
      order_index: 2,
      visible: false,
    });

    await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: unit.unit_id,
      title: 'Evaluación 3 contra 2',
      pack_json: '{}',
      status: 'published',
      max_attempts: 2,
    });
    await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: unit.unit_id,
      title: 'Borrador interno',
      pack_json: '{}',
      status: 'draft',
    });
    await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: hiddenUnit.unit_id,
      title: 'Tarea en unidad oculta',
      pack_json: '{}',
      status: 'published',
    });

    const view = await backend.joinCourse({
      joinCode: '  ritmo-2026  ',
      studentEmail: 'Ana.Perez@Edu.CL',
      studentName: 'Ana Pérez',
    });
    expect(view.course.course_id).toBe(course.course_id);
    expect(view.student.email).toBe('ana.perez@edu.cl');
    expect(view.units.map((u) => u.unit_id)).toEqual([unit.unit_id]);
    expect(view.assignments.map((a) => a.title)).toEqual([
      'Evaluación 3 contra 2',
    ]);
  });

  it('submitAttempt issues server timestamp + HMAC + RA code and enforces idempotency', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });
    const uuid = generateClientSubmissionUuid();
    const payload = makeSubmissionPayload({ client_submission_uuid: uuid });

    const first = await backend.submitAttempt(payload);
    expect(first.idempotent_replay).toBe(false);
    expect(first.attempt_number).toBe(1);
    expect(first.hmac_signature).toMatch(/^[0-9a-f]{64}$/);
    expect(first.receipt_code).toMatch(
      /^RA-\d{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/
    );
    expect(Number.isNaN(Date.parse(first.server_timestamp_iso))).toBe(false);

    const replay = await backend.submitAttempt(payload);
    expect(replay.idempotent_replay).toBe(true);
    expect(replay.submission_id).toBe(first.submission_id);
    expect(replay.receipt_code).toBe(first.receipt_code);
    expect(replay.attempt_number).toBe(1);

    const allSubs = await backend.listSubmissions(DEMO_TEACHER_API_KEY, {
      assignment_id: 'asg_demo_2',
    });
    expect(allSubs).toHaveLength(1);
  });

  it('enforces max_attempts, due_at_iso (past due), and closed status', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });

    const course = await backend.upsertCourse(DEMO_TEACHER_API_KEY, {
      name: 'Reglas Curso',
      academic_year: '2026',
      join_code: 'RULES-26',
      teacher_email: 'doc@edu.cl',
    });
    const unit = await backend.upsertUnit(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      title: 'U1',
      visible: true,
    });

    const cappedAsg = await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: unit.unit_id,
      title: 'Tope 2 intentos',
      pack_json: '{}',
      max_attempts: 2,
      status: 'published',
    });
    const pastDueAsg = await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: unit.unit_id,
      title: 'Vencida',
      pack_json: '{}',
      due_at_iso: '2020-01-01T00:00:00.000Z',
      status: 'published',
    });
    const closedAsg = await backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
      course_id: course.course_id,
      unit_id: unit.unit_id,
      title: 'Cerrada',
      pack_json: '{}',
      status: 'closed',
    });

    const r1 = await backend.submitAttempt(
      makeSubmissionPayload({
        join_code: 'RULES-26',
        assignment_id: cappedAsg.assignment_id,
      })
    );
    const r2 = await backend.submitAttempt(
      makeSubmissionPayload({
        join_code: 'RULES-26',
        assignment_id: cappedAsg.assignment_id,
      })
    );
    expect(r1.attempt_number).toBe(1);
    expect(r2.attempt_number).toBe(2);

    await expect(
      backend.submitAttempt(
        makeSubmissionPayload({
          join_code: 'RULES-26',
          assignment_id: cappedAsg.assignment_id,
        })
      )
    ).rejects.toMatchObject({ code: 'MAX_ATTEMPTS_EXCEEDED' });

    await expect(
      backend.submitAttempt(
        makeSubmissionPayload({
          join_code: 'RULES-26',
          assignment_id: pastDueAsg.assignment_id,
        })
      )
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_PAST_DUE' });

    await expect(
      backend.submitAttempt(
        makeSubmissionPayload({
          join_code: 'RULES-26',
          assignment_id: closedAsg.assignment_id,
        })
      )
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_CLOSED' });
  });

  it('verifyReceipt validates authentic receipts, reports missing/tampered, and leaks no PII', async () => {
    const storage = createMemoryStorage();
    const storageKey = 'verify_receipt_test_db';
    const backend = new LocalMockBackend({ storage, storageKey });

    const receipt = await backend.submitAttempt(
      makeSubmissionPayload({
        student_email: 'secreto.alumno@instituto.cl',
        student_name: 'Carlos Muñoz',
      })
    );

    const validRes = await backend.verifyReceipt(
      `  ${receipt.receipt_code.toLowerCase()} `
    );
    expect(validRes.valid).toBe(true);
    expect(validRes.found).toBe(true);
    expect(validRes.tampered).toBe(false);
    expect(validRes.student_initials).toBe('C. M.');
    expect(validRes.total_score).toBe(receipt.total_score);
    const serializedValid = JSON.stringify(validRes);
    expect(serializedValid).not.toContain('secreto.alumno@instituto.cl');
    expect(serializedValid).not.toContain('Carlos Muñoz');

    const missingRes = await backend.verifyReceipt('RA-2026-AAAA-BBBB');
    expect(missingRes.found).toBe(false);
    expect(missingRes.valid).toBe(false);
    expect(missingRes.tampered).toBe(false);

    // Tamper directly with persisted DB record to test real HMAC mismatch detection
    const persistedRaw = storage.getItem(storageKey);
    expect(persistedRaw).not.toBeNull();
    const persistedDb = JSON.parse(persistedRaw!) as {
      submissions: SubmissionRecord[];
    };
    persistedDb.submissions[0].total_score = 100;
    storage.setItem(storageKey, JSON.stringify(persistedDb));

    const reloadedBackend = new LocalMockBackend({ storage, storageKey });
    const tamperedRes = await reloadedBackend.verifyReceipt(receipt.receipt_code);
    expect(tamperedRes.found).toBe(true);
    expect(tamperedRes.tampered).toBe(true);
    expect(tamperedRes.valid).toBe(false);
    expect(tamperedRes.total_score).toBeNull();
    const serializedTampered = JSON.stringify(tamperedRes);
    expect(serializedTampered).not.toContain('secreto.alumno@instituto.cl');
    expect(serializedTampered).not.toContain('Carlos Muñoz');
  });

  it('getCourseAnalytics aggregates averages, submission rate, and weakest measures', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });

    await backend.joinCourse({
      joinCode: DEMO_JOIN_CODE,
      studentEmail: 'a@edu.cl',
      studentName: 'Alumno A',
    });
    await backend.joinCourse({
      joinCode: DEMO_JOIN_CODE,
      studentEmail: 'b@edu.cl',
      studentName: 'Alumno B',
    });

    await backend.submitAttempt(
      makeSubmissionPayload({
        assignment_id: 'asg_demo_2',
        student_email: 'a@edu.cl',
        student_name: 'Alumno A',
        total_score: 80,
        centered_score: 90,
        structural_error_count: 2,
        weakest_measures: [
          {
            measure: 3,
            unrolled_measure: 3,
            accuracy_pct: 50,
            hit_events: 2,
            total_events: 4,
            mean_offset_ms: -18,
          },
          {
            measure: 1,
            unrolled_measure: 1,
            accuracy_pct: 90,
            hit_events: 4,
            total_events: 4,
            mean_offset_ms: -2,
          },
        ],
      })
    );
    await backend.submitAttempt(
      makeSubmissionPayload({
        assignment_id: 'asg_demo_2',
        student_email: 'b@edu.cl',
        student_name: 'Alumno B',
        total_score: 100,
        centered_score: 100,
        structural_error_count: 0,
        weakest_measures: [
          {
            measure: 3,
            unrolled_measure: 3,
            accuracy_pct: 70,
            hit_events: 3,
            total_events: 4,
            mean_offset_ms: -8,
          },
        ],
      })
    );

    const analytics = await backend.getCourseAnalytics(
      DEMO_TEACHER_API_KEY,
      'crs_demo_2026'
    );
    expect(analytics.enrolled_students).toBe(2);
    expect(analytics.published_assignments).toBe(2);
    expect(analytics.total_submissions).toBe(2);
    expect(analytics.overall_submission_rate_pct).toBe(50); // 2 of 4 student-assignment pairs
    expect(analytics.avg_total_score).toBe(90);
    expect(analytics.avg_centered_score).toBe(95);
    expect(analytics.weakest_measures[0]).toEqual({
      unrolled_measure: 3,
      avg_accuracy_pct: 60,
      occurrences: 2,
    });

    const asg2 = analytics.by_assignment.find(
      (a) => a.assignment_id === 'asg_demo_2'
    );
    expect(asg2?.submission_rate_pct).toBe(100);
    expect(asg2?.total_structural_errors).toBe(2);
  });

  it('gradebookToCSV formats both standard and google_classroom with RFC-4180 escaping', async () => {
    const backend = new LocalMockBackend({ storage: createMemoryStorage() });
    await backend.submitAttempt(
      makeSubmissionPayload({
        student_email: 'quoted@edu.cl',
        student_name: 'González, María "Mimi"',
        total_score: 84.5,
        centered_score: 91.2,
      })
    );

    const subs = await backend.listSubmissions(DEMO_TEACHER_API_KEY);
    expect(subs).toHaveLength(1);

    const stdCsv = gradebookToCSV(subs, 'standard');
    const stdLines = stdCsv.split('\n');
    expect(stdLines[0]).toContain('submission_id,receipt_code,course_id');
    expect(stdLines[0]).toContain('mean_offset_ms,std_dev_ms,tendency');
    expect(stdLines[1]).toContain('"González, María ""Mimi"""');
    expect(stdLines[1]).toContain('84.50,91.20');

    const gcCsv = gradebookToCSV(subs, 'google_classroom');
    const gcLines = gcCsv.split('\n');
    expect(gcLines[0]).toBe(
      'student_email,student_name,assignment_id,total_score,centered_score,receipt_code,server_timestamp_iso'
    );
    expect(gcLines[1]).toContain(
      'quoted@edu.cl,"González, María ""Mimi""",asg_demo_2,84.50,91.20,'
    );
  });

  it('buildCertificationReceiptHTML renders receipt details and escapes HTML safely', () => {
    const receipt: SubmissionReceipt = {
      submission_id: 'sub_html_1',
      client_submission_uuid: 'uuid-html-1',
      receipt_code: 'RA-2026-ABCD-EFGH',
      hmac_signature: 'a'.repeat(64),
      assignment_id: 'asg_demo_2',
      assignment_title: 'Prueba <script>alert("x")</script>',
      course_id: 'crs_demo_2026',
      course_name: 'Rítmica & Solfeo',
      unit_id: 'unit_demo_2',
      student_email: 'user@edu.cl',
      student_name: '<b>Ana</b> "A"',
      attempt_number: 2,
      max_attempts: 3,
      total_score: 89.4,
      centered_score: 94.8,
      mean_offset_ms: -3.2,
      std_dev_ms: 9.7,
      tendency: 'balanced',
      structural_error_count: 0,
      pitch_accuracy_pct: 97.5,
      weakest_measures: [
        {
          measure: 4,
          unrolled_measure: 4,
          accuracy_pct: 80,
          hit_events: 4,
          total_events: 5,
          mean_offset_ms: -5.1,
        },
      ],
      server_timestamp_iso: '2026-12-28T02:00:00.000Z',
      email_status: 'sent',
      idempotent_replay: false,
    };

    const html = buildCertificationReceiptHTML(receipt);
    expect(html).toContain('RA-2026-ABCD-EFGH');
    expect(html).toContain('89.4');
    expect(html).toContain('94.8');
    expect(html).toContain('97.5%');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Ana</b>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('Rítmica &amp; Solfeo');
    expect(html).toContain('&lt;b&gt;Ana&lt;/b&gt; &quot;A&quot;');
  });
});

describe('Phase 3 — Offline syncQueue', () => {
  it('enqueues with SHA-256 integrity hash and detects tampered payloads', async () => {
    const storage = createMemoryStorage();
    const payload = makeSubmissionPayload();

    const entry = await enqueueOfflineSubmission(
      {
        payload,
        assignmentTitle: 'Evaluación 1',
        courseName: 'Curso Demo',
      },
      storage
    );
    expect(entry.integrity_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.integrity_hash).toBe(await computeIntegrityHash(payload));
    expect(await verifyQueuedSubmissionIntegrity(entry)).toBe(true);

    const tampered = {
      ...entry,
      payload: { ...entry.payload, total_score: 100 },
    };
    expect(await verifyQueuedSubmissionIntegrity(tampered)).toBe(false);

    // Deduplicates by client_submission_uuid
    const duplicate = await enqueueOfflineSubmission(
      {
        payload,
        assignmentTitle: 'Evaluación 1',
        courseName: 'Curso Demo',
      },
      storage
    );
    expect(duplicate.queue_id).toBe(entry.queue_id);
    expect(loadSyncQueue(storage)).toHaveLength(1);
  });

  it('flushSyncQueue syncs pending, replays idempotently, keeps NETWORK_ERROR pending, fails permanent errors, and skips tampered items', async () => {
    const backendStorage = createMemoryStorage();
    const realBackend = new LocalMockBackend({ storage: backendStorage });
    const queueStorage = createMemoryStorage();

    // 1. Normal pending submission
    const normalPayload = makeSubmissionPayload({
      student_email: 'normal@edu.cl',
      student_name: 'Normal User',
    });
    await enqueueOfflineSubmission(
      {
        payload: normalPayload,
        assignmentTitle: 'Eval Demo',
        courseName: 'Demo',
      },
      queueStorage
    );

    // 2. Idempotent replay submission (already exists on server)
    const preSubmittedPayload = makeSubmissionPayload({
      student_email: 'replay@edu.cl',
      student_name: 'Replay User',
    });
    const serverReceipt = await realBackend.submitAttempt(preSubmittedPayload);
    await enqueueOfflineSubmission(
      {
        payload: preSubmittedPayload,
        assignmentTitle: 'Eval Demo',
        courseName: 'Demo',
      },
      queueStorage
    );

    // 3. Permanent rejection (MAX_ATTEMPTS_EXCEEDED on asg_demo_2, max_attempts = 3)
    for (let i = 0; i < 3; i++) {
      await realBackend.submitAttempt(
        makeSubmissionPayload({
          student_email: 'capped@edu.cl',
          student_name: 'Capped User',
        })
      );
    }
    const cappedEntry = await enqueueOfflineSubmission(
      {
        payload: makeSubmissionPayload({
          student_email: 'capped@edu.cl',
          student_name: 'Capped User',
        }),
        assignmentTitle: 'Eval Demo',
        courseName: 'Demo',
      },
      queueStorage
    );

    // 4. NETWORK_ERROR submission (simulated transport failure wrapping real backend)
    const networkPayload = makeSubmissionPayload({
      student_email: 'offline@edu.cl',
      student_name: 'Offline User',
    });
    const networkEntry = await enqueueOfflineSubmission(
      {
        payload: networkPayload,
        assignmentTitle: 'Eval Demo',
        courseName: 'Demo',
      },
      queueStorage
    );

    // 5. Tampered local entry
    const tamperedPayload = makeSubmissionPayload({
      student_email: 'tamper@edu.cl',
      student_name: 'Tamper User',
      total_score: 55,
    });
    const tamperedEntry = await enqueueOfflineSubmission(
      {
        payload: tamperedPayload,
        assignmentTitle: 'Eval Demo',
        courseName: 'Demo',
      },
      queueStorage
    );
    const queuedRaw = loadSyncQueue(queueStorage);
    const mutatedQueue = queuedRaw.map((item) =>
      item.queue_id === tamperedEntry.queue_id
        ? { ...item, payload: { ...item.payload, total_score: 99 } }
        : item
    );
    queueStorage.setItem(
      'rhythm_academy_offline_sync_queue_v3',
      JSON.stringify(mutatedQueue)
    );

    const flakyNetworkBackend: IClassroomBackend = {
      mode: realBackend.mode,
      joinCourse: realBackend.joinCourse.bind(realBackend),
      verifyReceipt: realBackend.verifyReceipt.bind(realBackend),
      listCourses: realBackend.listCourses.bind(realBackend),
      upsertCourse: realBackend.upsertCourse.bind(realBackend),
      listUnits: realBackend.listUnits.bind(realBackend),
      upsertUnit: realBackend.upsertUnit.bind(realBackend),
      listAssignments: realBackend.listAssignments.bind(realBackend),
      upsertAssignment: realBackend.upsertAssignment.bind(realBackend),
      listSubmissions: realBackend.listSubmissions.bind(realBackend),
      getCourseAnalytics: realBackend.getCourseAnalytics.bind(realBackend),
      listAuditLog: realBackend.listAuditLog.bind(realBackend),
      async submitAttempt(payload) {
        if (payload.client_submission_uuid === networkPayload.client_submission_uuid) {
          throw new ClassroomBackendError('NETWORK_ERROR', 'Sin conexión');
        }
        return realBackend.submitAttempt(payload);
      },
    };

    const result = await flushSyncQueue(flakyNetworkBackend, queueStorage);

    expect(result.syncedReceipts).toHaveLength(2);
    const replayReceipt = result.syncedReceipts.find(
      (r) => r.client_submission_uuid === preSubmittedPayload.client_submission_uuid
    );
    expect(replayReceipt?.idempotent_replay).toBe(true);
    expect(replayReceipt?.receipt_code).toBe(serverReceipt.receipt_code);

    expect(result.skippedTamperedIds).toEqual([tamperedEntry.queue_id]);
    expect(result.failedIds).toContain(cappedEntry.queue_id);
    expect(result.failedIds).toContain(tamperedEntry.queue_id);
    expect(result.pendingCount).toBe(1);

    const remaining = loadSyncQueue(queueStorage);
    const netRemaining = remaining.find(
      (i) => i.queue_id === networkEntry.queue_id
    );
    expect(netRemaining?.status).toBe('pending');
    expect(netRemaining?.retry_count).toBe(1);

    const capRemaining = remaining.find(
      (i) => i.queue_id === cappedEntry.queue_id
    );
    expect(capRemaining?.status).toBe('failed');
    expect(capRemaining?.retry_count).toBe(1);

    const tampRemaining = remaining.find(
      (i) => i.queue_id === tamperedEntry.queue_id
    );
    expect(tampRemaining?.status).toBe('failed');

    // Confirm no duplicate row for replay user and tampered row never reached backend
    const replaySubs = await realBackend.listSubmissions(DEMO_TEACHER_API_KEY, {
      student_email: 'replay@edu.cl',
    });
    expect(replaySubs).toHaveLength(1);
    const tamperSubs = await realBackend.listSubmissions(DEMO_TEACHER_API_KEY, {
      student_email: 'tamper@edu.cl',
    });
    expect(tamperSubs).toHaveLength(0);
  });

  it('syncQueue.ts contains zero setInterval( calls', () => {
    const source = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'classroom', 'syncQueue.ts'),
      'utf8'
    );
    expect(source).not.toContain('setInterval(');
  });
});

describe('Phase 3 — Role Capabilities (getRoleCapabilities)', () => {
  it('teacher has full capabilities and cannot switch role', () => {
    expect(getRoleCapabilities('teacher')).toEqual({
      role: 'teacher',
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
    });
  });

  it('hybrid has full capabilities and can switch role', () => {
    expect(getRoleCapabilities('hybrid')).toEqual({
      role: 'hybrid',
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
    });
  });

  it('student without active assignment gets locked classroom defaults', () => {
    expect(getRoleCapabilities('student', null)).toEqual({
      role: 'student',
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
    });
  });

  it('student with assessment assignment obeys allow_* flags and locks study tools', () => {
    const strict = makeAssignment({
      role_mode: 'assessment',
      allow_listen_example: false,
      allow_wait_mode: false,
      allow_calibration_edit: false,
    });
    expect(getRoleCapabilities('student', strict)).toEqual({
      role: 'student',
      canSwitchRole: false,
      canOpenTeacherDashboard: false,
      canUploadFreeScore: false,
      canUsePackBuilder: false,
      canUseProjectorMode: false,
      canEditTeacherPin: false,
      canEditCalibration: false,
      canListenExample: false,
      canUseWaitMode: false,
      canChangeProfile: false,
      canChangeSpeed: false,
      canToggleTwoHand: false,
      canToggleMelodic: false,
      canToggleDynamics: false,
      canUseLoop: false,
      canUseMuteBars: false,
      canUseSubdivision: false,
      canExportRawFiles: false,
    });

    const permissive = makeAssignment({
      role_mode: 'assessment',
      allow_listen_example: true,
      allow_wait_mode: false,
      allow_calibration_edit: true,
    });
    const caps = getRoleCapabilities('student', permissive);
    expect(caps.canListenExample).toBe(true);
    expect(caps.canUseWaitMode).toBe(false);
    expect(caps.canEditCalibration).toBe(true);
    expect(caps.canChangeSpeed).toBe(false);
    expect(caps.canUseLoop).toBe(false);
    expect(caps.canUseSubdivision).toBe(false);
  });

  it('student with practice assignment enables speed, loop, and subdivision while honoring allow_* flags', () => {
    const practice = makeAssignment({
      role_mode: 'practice',
      allow_listen_example: true,
      allow_wait_mode: true,
      allow_calibration_edit: false,
    });
    expect(getRoleCapabilities('student', practice)).toEqual({
      role: 'student',
      canSwitchRole: false,
      canOpenTeacherDashboard: false,
      canUploadFreeScore: false,
      canUsePackBuilder: false,
      canUseProjectorMode: false,
      canEditTeacherPin: false,
      canEditCalibration: false,
      canListenExample: true,
      canUseWaitMode: true,
      canChangeProfile: false,
      canChangeSpeed: true,
      canToggleTwoHand: false,
      canToggleMelodic: false,
      canToggleDynamics: false,
      canUseLoop: true,
      canUseMuteBars: false,
      canUseSubdivision: true,
      canExportRawFiles: false,
    });
  });

  it('showcase role disables all teacher/auth/upload/raw-export controls while enabling interactive demo tools', () => {
    expect(getAppRole('showcase')).toBe('showcase');
    expect(getRoleCapabilities('showcase')).toEqual({
      role: 'showcase',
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
    });

    const storage = createMemoryStorage();
    saveCloudSettings(
      { apiUrl: 'https://example.workers.dev/api', teacherApiKey: '', useLocalMock: false },
      storage
    );
    expect(getConfiguredApiUrl(storage, 'showcase')).toBe('');
  });

  it('curates the 3 showcase demo works (L3, L4, L-MEL-01) and compiles each MusicXML cleanly', () => {
    expect(SHOWCASE_CURATED_WORKS.map((w) => w.file)).toEqual([
      'L3_01_dinamicas_articulaciones.musicxml',
      'L4_01_polirritmia_dos_manos.musicxml',
      'L_MEL_01_solfeo_do_mayor.musicxml',
    ]);

    for (const work of SHOWCASE_CURATED_WORKS) {
      const fullPath = path.join(REPO_ROOT, 'assets', 'curriculum', work.file);
      expect(fs.existsSync(fullPath), `Missing showcase work ${work.file}`).toBe(true);
      const xml = fs.readFileSync(fullPath, 'utf8');
      const ir = compileMusicXML(xml);
      expect(ir.events.filter((e) => !e.is_rest).length).toBeGreaterThan(0);
    }
  });
});

describe('Phase 3 — Apps Script Syntax & Byte-for-Byte Crypto Parity', () => {
  it('compiles all backend/apps-script/*.gs files with vm.Script without syntax errors', () => {
    const gsFiles = fs
      .readdirSync(APPS_SCRIPT_DIR)
      .filter((f) => f.endsWith('.gs'))
      .sort();

    expect(gsFiles).toEqual([
      'Code.gs',
      'CryptoReceipt.gs',
      'EmailTemplates.gs',
      'SchemaSetup.gs',
    ]);

    let combined = '';
    for (const file of gsFiles) {
      const code = fs.readFileSync(path.join(APPS_SCRIPT_DIR, file), 'utf8');
      expect(() => new vm.Script(code, { filename: file })).not.toThrow();
      combined += `\n${code}`;
    }

    const requiredFunctions = [
      'setupDatabase',
      'doGet',
      'doPost',
      'computeHmacHex_',
      'generateReceiptCode_',
      'buildVerificationEmailHtml_',
      'sendVerificationEmail_',
    ];
    for (const fn of requiredFunctions) {
      expect(combined).toMatch(new RegExp(`function\\s+${fn}\\s*\\(`));
    }
  });

  it('CryptoReceipt.gs matches TypeScript receiptCrypto.ts byte-for-byte', async () => {
    const ctx = createAppsScriptCryptoSandbox();
    const vectors = [
      {
        fields: {
          submission_id: 'sub_001',
          assignment_id: 'asg_demo_2',
          course_id: 'crs_demo_2026',
          student_email: '  Alumno.Uno@Conservatorio.CL ',
          attempt_number: 1,
          total_score: 92.345,
          centered_score: 98.1,
          server_timestamp_iso: '2026-12-28T02:48:00.123Z',
        },
        secret: 'ra-hmac-secret-2026-αβγ',
      },
      {
        fields: {
          submission_id: 'sub_002',
          assignment_id: 'asg_final',
          course_id: 'crs_2027',
          student_email: 'Ñandú@Música.edu',
          attempt_number: 3,
          total_score: 0,
          centered_score: 100,
          server_timestamp_iso: '2027-01-15T18:30:00Z',
        },
        secret: 'another-key-with-bytes-🔥',
      },
    ];

    expect(vm.runInContext('RECEIPT_ALPHABET', ctx)).toBe(RECEIPT_ALPHABET);

    for (const vec of vectors) {
      const tsPayload = buildCanonicalReceiptPayload(vec.fields);
      const gsPayload = vm.runInContext(
        `buildCanonicalReceiptPayload_(${JSON.stringify(vec.fields)})`,
        ctx
      ) as string;
      expect(gsPayload).toBe(tsPayload);

      const tsHmac = await computeHmacSha256Hex(tsPayload, vec.secret);
      const gsHmac = vm.runInContext(
        `computeHmacHex_(${JSON.stringify(gsPayload)}, ${JSON.stringify(vec.secret)})`,
        ctx
      ) as string;
      expect(gsHmac).toBe(tsHmac);

      const tsCode = deriveReceiptCode(
        tsHmac,
        vec.fields.server_timestamp_iso
      );
      const gsCode = vm.runInContext(
        `generateReceiptCode_(${JSON.stringify(gsHmac)}, ${JSON.stringify(vec.fields.server_timestamp_iso)})`,
        ctx
      ) as string;
      expect(gsCode).toBe(tsCode);
    }
  });
});

describe('Phase 3 — CI/CD Workflows & Build Scripts', () => {
  it('verifies required build scripts, workflows, and deploy guide exist with expected directives', () => {
    const buildRolePath = path.join(REPO_ROOT, 'scripts', 'build-role.mjs');
    const pagesWfPath = path.join(
      REPO_ROOT,
      '.github',
      'workflows',
      'deploy-pages.yml'
    );
    const desktopWfPath = path.join(
      REPO_ROOT,
      '.github',
      'workflows',
      'release-desktop.yml'
    );
    const guidePath = path.join(REPO_ROOT, 'docs', 'DEPLOY_CLASSROOM_GUIDE.md');

    expect(fs.existsSync(buildRolePath)).toBe(true);
    expect(fs.existsSync(pagesWfPath)).toBe(true);
    expect(fs.existsSync(desktopWfPath)).toBe(true);
    expect(fs.existsSync(guidePath)).toBe(true);

    const buildRoleSrc = fs.readFileSync(buildRolePath, 'utf8');
    expect(buildRoleSrc).toContain('VITE_APP_ROLE');

    const pagesWf = fs.readFileSync(pagesWfPath, 'utf8');
    expect(pagesWf).toContain('build:student');
    expect(pagesWf).toContain('build:teacher');
    expect(pagesWf).toContain('build:showcase');
    expect(pagesWf).toContain('/docente/');
    expect(pagesWf).toContain('/demo/');

    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
    ) as { scripts?: Record<string, string> };
    expect(pkgJson.scripts?.['build:showcase']).toBe('node scripts/build-role.mjs showcase');

    const desktopWf = fs.readFileSync(desktopWfPath, 'utf8');
    expect(desktopWf).toContain('--features tauri/custom-protocol');
    expect(desktopWf).toMatch(/VITE_APP_ROLE|build:\$\{\{\s*matrix\.role\s*\}\}/);
  });
});

function createAppsScriptRouterSandbox(options: {
  teacherApiKey: string;
  hmacSecret: string;
  tables: Record<string, unknown[][]>;
}) {
  const schemaSrc = fs.readFileSync(path.join(APPS_SCRIPT_DIR, 'SchemaSetup.gs'), 'utf8');
  const cryptoSrc = fs.readFileSync(path.join(APPS_SCRIPT_DIR, 'CryptoReceipt.gs'), 'utf8');
  const codeSrc = fs.readFileSync(path.join(APPS_SCRIPT_DIR, 'Code.gs'), 'utf8');

  const props = new Map<string, string>([
    ['TEACHER_API_KEY', options.teacherApiKey],
    ['HMAC_SECRET', options.hmacSecret],
  ]);

  const makeSheet = (name: string) => {
    const getRows = () => {
      if (!options.tables[name]) options.tables[name] = [];
      return options.tables[name];
    };
    return {
      getLastRow: () => getRows().length,
      getMaxRows: () => Math.max(getRows().length + 10, 100),
      insertRowAfter: () => undefined,
      getRange(row: number, col: number, numRows = 1, numCols = 1) {
        const rows = getRows();
        return {
          setNumberFormat() {
            return this;
          },
          getValues() {
            const out: unknown[][] = [];
            for (let r = 0; r < numRows; r += 1) {
              const srcRow = rows[row - 1 + r] ?? [];
              const sliced: unknown[] = [];
              for (let c = 0; c < numCols; c += 1) {
                sliced.push(srcRow[col - 1 + c] ?? '');
              }
              out.push(sliced);
            }
            return out;
          },
          setValues(vals: unknown[][]) {
            for (let r = 0; r < vals.length; r += 1) {
              const targetIdx = row - 1 + r;
              while (rows.length <= targetIdx) rows.push([]);
              for (let c = 0; c < vals[r].length; c += 1) {
                rows[targetIdx][col - 1 + c] = vals[r][c];
              }
            }
          },
        };
      },
    };
  };

  const context = vm.createContext({
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props.get(k) ?? null,
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name: string) => (options.tables[name] ? makeSheet(name) : null),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => undefined,
        releaseLock: () => undefined,
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    Utilities: {
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature(payload: string, secret: string): number[] {
        const buf = crypto
          .createHmac('sha256', Buffer.from(String(secret), 'utf8'))
          .update(Buffer.from(String(payload), 'utf8'))
          .digest();
        return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
      },
    },
    Logger: { log: () => undefined },
  });

  vm.runInContext(schemaSrc, context, { filename: 'SchemaSetup.gs' });
  vm.runInContext(cryptoSrc, context, { filename: 'CryptoReceipt.gs' });
  vm.runInContext(codeSrc, context, { filename: 'Code.gs' });

  return {
    doPost(rawJson: string) {
      const out = context.doPost({ postData: { contents: rawJson } }) as {
        getContent(): string;
      };
      return JSON.parse(out.getContent()) as {
        ok: boolean;
        data?: unknown;
        error?: { code: string; message: string };
      };
    },
    doGet(parameter: Record<string, string>) {
      const out = context.doGet({ parameter }) as {
        getContent(): string;
      };
      return JSON.parse(out.getContent()) as {
        ok: boolean;
        data?: unknown;
        error?: { code: string; message: string };
      };
    },
  };
}

describe('v3.1 Fixes — listSubmissions Filter, Sheets Compression & Shared-PC Security', () => {
  it('AppsScriptBackend.listSubmissions sends root-level filters that Code.gs doPost filters accurately (plus legacy filter compatibility)', async () => {
    const apiKey = 'teacher-secret-key-v31';
    const subCols = [...SHEET_COLUMNS.Submissions];
    const rowFromObj = (obj: Record<string, unknown>) =>
      subCols.map((col) => (obj[col] === undefined ? '' : obj[col]));

    const seededRows: unknown[][] = [
      subCols,
      rowFromObj({
        submission_id: 'sub_1',
        client_submission_uuid: 'uuid-1',
        receipt_code: 'RA-2026-AAAA-1111',
        hmac_signature: 'a'.repeat(64),
        assignment_id: 'asg_A',
        course_id: 'crs_1',
        unit_id: 'unit_1',
        student_email: 'ana@edu.cl',
        student_name: 'Ana Uno',
        attempt_number: 1,
        total_score: 90,
        centered_score: 95,
        mean_offset_ms: -2,
        std_dev_ms: 8,
        tendency: 'balanced',
        structural_error_count: 0,
        pitch_accuracy_pct: 98,
        weakest_measures_json: '[]',
        summary_json: '{}',
        client_app_version: '3.0.0',
        server_timestamp_iso: '2026-12-28T10:00:00.000Z',
        email_status: 'sent',
      }),
      rowFromObj({
        submission_id: 'sub_2',
        client_submission_uuid: 'uuid-2',
        receipt_code: 'RA-2026-BBBB-2222',
        hmac_signature: 'b'.repeat(64),
        assignment_id: 'asg_B',
        course_id: 'crs_1',
        unit_id: 'unit_2',
        student_email: 'luis@edu.cl',
        student_name: 'Luis Dos',
        attempt_number: 1,
        total_score: 82,
        centered_score: 88,
        mean_offset_ms: 5,
        std_dev_ms: 12,
        tendency: 'dragging',
        structural_error_count: 1,
        pitch_accuracy_pct: null,
        weakest_measures_json: '[]',
        summary_json: '{}',
        client_app_version: '3.0.0',
        server_timestamp_iso: '2026-12-28T11:00:00.000Z',
        email_status: 'sent',
      }),
      rowFromObj({
        submission_id: 'sub_3',
        client_submission_uuid: 'uuid-3',
        receipt_code: 'RA-2026-CCCC-3333',
        hmac_signature: 'c'.repeat(64),
        assignment_id: 'asg_C',
        course_id: 'crs_2',
        unit_id: 'unit_9',
        student_email: 'ana@edu.cl',
        student_name: 'Ana Uno',
        attempt_number: 1,
        total_score: 94,
        centered_score: 97,
        mean_offset_ms: -1,
        std_dev_ms: 6,
        tendency: 'balanced',
        structural_error_count: 0,
        pitch_accuracy_pct: 99,
        weakest_measures_json: '[]',
        summary_json: '{}',
        client_app_version: '3.0.0',
        server_timestamp_iso: '2026-12-28T12:00:00.000Z',
        email_status: 'sent',
      }),
    ];

    const sandbox = createAppsScriptRouterSandbox({
      teacherApiKey: apiKey,
      hmacSecret: 'hmac-secret-v31',
      tables: {
        Courses: [[...SHEET_COLUMNS.Courses]],
        Units: [[...SHEET_COLUMNS.Units]],
        Assignments: [[...SHEET_COLUMNS.Assignments]],
        Students: [[...SHEET_COLUMNS.Students]],
        Submissions: seededRows,
        AuditLog: [[...SHEET_COLUMNS.AuditLog]],
      },
    });

    const capturedBodies: Record<string, unknown>[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const rawBody = String(init?.body ?? '{}');
      capturedBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
      const envelope = sandbox.doPost(rawBody);
      return new Response(JSON.stringify(envelope), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const client = new AppsScriptBackend('https://script.google.com/macros/s/demo/exec');

      const byCourse = await client.listSubmissions(apiKey, { course_id: 'crs_1' });
      expect(byCourse.map((s) => s.submission_id)).toEqual(['sub_2', 'sub_1']);
      expect(capturedBodies[0].course_id).toBe('crs_1');
      expect(capturedBodies[0].filter).toBeUndefined();

      const byAssignment = await client.listSubmissions(apiKey, { assignment_id: 'asg_B' });
      expect(byAssignment.map((s) => s.submission_id)).toEqual(['sub_2']);

      const byEmail = await client.listSubmissions(apiKey, {
        student_email: '  ANA@EDU.CL ',
      });
      expect(byEmail.map((s) => s.submission_id)).toEqual(['sub_3', 'sub_1']);

      const byReceipt = await client.listSubmissions(apiKey, {
        receipt_code: 'ra-2026-bbbb-2222',
      });
      expect(byReceipt.map((s) => s.submission_id)).toEqual(['sub_2']);

      const combined = await client.listSubmissions(apiKey, {
        course_id: 'crs_1',
        student_email: 'ana@edu.cl',
      });
      expect(combined.map((s) => s.submission_id)).toEqual(['sub_1']);

      // Legacy nested `{ filter: { ... } }` format remains supported
      const legacyResp = sandbox.doPost(
        JSON.stringify({
          action: 'list_submissions',
          api_key: apiKey,
          filter: { assignment_id: 'asg_C' },
        })
      );
      expect(legacyResp.ok).toBe(true);
      expect((legacyResp.data as SubmissionRecord[]).map((s) => s.submission_id)).toEqual([
        'sub_3',
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('Code.gs doGet only allows health and verify and contains no api_key handling', () => {
    const codeSrc = fs.readFileSync(path.join(APPS_SCRIPT_DIR, 'Code.gs'), 'utf8');
    const doGetMatch = codeSrc.match(/function\s+doGet\s*\([^)]*\)\s*\{[\s\S]*?\n\}/);
    expect(doGetMatch).not.toBeNull();
    expect(doGetMatch![0]).not.toContain('api_key');

    const sandbox = createAppsScriptRouterSandbox({
      teacherApiKey: 'secret-key',
      hmacSecret: 'hmac-secret',
      tables: {
        Courses: [[...SHEET_COLUMNS.Courses]],
        Units: [[...SHEET_COLUMNS.Units]],
        Assignments: [[...SHEET_COLUMNS.Assignments]],
        Students: [[...SHEET_COLUMNS.Students]],
        Submissions: [[...SHEET_COLUMNS.Submissions]],
        AuditLog: [[...SHEET_COLUMNS.AuditLog]],
      },
    });

    expect(sandbox.doGet({ action: 'health' }).ok).toBe(true);
    expect(sandbox.doGet({ action: 'verify', code: 'RA-2026-AAAA-BBBB' }).ok).toBe(true);

    for (const forbiddenAction of [
      'list_courses',
      'list_units',
      'list_assignments',
      'list_submissions',
      'course_analytics',
      'list_audit_log',
    ]) {
      const resp = sandbox.doGet({ action: forbiddenAction, api_key: 'secret-key' });
      expect(resp.ok).toBe(false);
      expect(resp.error?.code).toBe('INVALID_PAYLOAD');
    }
  });

  it('compressPackJson/decompressPackJson handle gz: round-trip, plain JSON compatibility, and >48,000 char limit', async () => {
    const samplePackJson = serializeRhythmPack({
      schema_version: '1.0',
      pack_id: 'pack_compress_test',
      title: 'Partitura Compresión Gzip',
      author: 'Docente',
      role_mode: 'assessment',
      locked_profile: 'Académico',
      locked_tempo_pct: 100,
      max_attempts: 2,
      scoring_rule: 'best_of_n',
      items: [
        {
          id: 'item_1',
          title: 'Ejercicio Largo',
          level: 'Intermedio',
          musicxml_path_or_inline: '<score-partwise>'.repeat(2500) + '</score-partwise>',
        },
      ],
    });

    expect(samplePackJson.length).toBeGreaterThan(20_000);
    const compressed = compressPackJson(samplePackJson);
    expect(compressed.startsWith(GZIP_PACK_PREFIX)).toBe(true);
    expect(compressed.length).toBeLessThan(samplePackJson.length / 5);
    expect(decompressPackJson(compressed)).toBe(samplePackJson);

    // Idempotent when already compressed
    expect(compressPackJson(compressed)).toBe(compressed);

    // parseRhythmPack transparently supports both gz: and plain JSON
    expect(parseRhythmPack(compressed).pack_id).toBe('pack_compress_test');
    expect(parseRhythmPack(samplePackJson).pack_id).toBe('pack_compress_test');
    expect(decompressPackJson(samplePackJson)).toBe(samplePackJson);

    // Incompressible pseudo-random payload exceeding 48,000 chars even after gzip must throw clearly
    const oversizedBytes = crypto.randomBytes(40_000).toString('base64');
    expect(() => compressPackJson(oversizedBytes)).toThrow(
      new RegExp(MAX_SHEETS_PACK_CHARS.toLocaleString('es-CL'))
    );

    const backend = new LocalMockBackend({ storage: createMemoryStorage() });
    await expect(
      backend.upsertAssignment(DEMO_TEACHER_API_KEY, {
        course_id: 'crs_demo_2026',
        unit_id: 'unit_demo_1',
        title: 'Demasiado grande',
        pack_json: oversizedBytes,
      })
    ).rejects.toMatchObject({
      code: 'INVALID_PAYLOAD',
    });
  });

  it('storage.ts isolates teacherApiKey to sessionStorage by default and hashes teacher PIN with SHA-256', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();

    // Default: sessionStorage only (safe for shared lab PCs)
    saveCloudSettings(
      {
        apiUrl: 'https://script.google.com/macros/s/test/exec',
        teacherApiKey: 'ephemeral-teacher-key',
        useLocalMock: false,
      },
      local,
      session
    );
    expect(session.getItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION)).toBe(
      'ephemeral-teacher-key'
    );
    const storedLocalDefault = JSON.parse(
      local.getItem(STORAGE_KEYS.CLOUD_SETTINGS) ?? '{}'
    ) as { teacherApiKey?: string; rememberApiKey?: boolean };
    expect(storedLocalDefault.teacherApiKey).toBe('');
    expect(storedLocalDefault.rememberApiKey).toBe(false);
    expect(loadCloudSettings(local, session).teacherApiKey).toBe('ephemeral-teacher-key');

    // Simulating tab/session close clears sessionStorage
    session.removeItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION);
    expect(loadCloudSettings(local, session).teacherApiKey).toBe('');

    // Explicit rememberApiKey: persists in localStorage
    saveCloudSettings(
      {
        apiUrl: 'https://script.google.com/macros/s/test/exec',
        teacherApiKey: 'personal-pc-key',
        useLocalMock: false,
        rememberApiKey: true,
      },
      local,
      session
    );
    expect(session.getItem(STORAGE_KEYS.TEACHER_API_KEY_SESSION)).toBeNull();
    const storedLocalRemember = JSON.parse(
      local.getItem(STORAGE_KEYS.CLOUD_SETTINGS) ?? '{}'
    ) as { teacherApiKey?: string; rememberApiKey?: boolean };
    expect(storedLocalRemember.teacherApiKey).toBe('personal-pc-key');
    expect(storedLocalRemember.rememberApiKey).toBe(true);
    expect(loadCloudSettings(local, session).teacherApiKey).toBe('personal-pc-key');

    // Teacher lock PIN stored exclusively as SHA-256 hash matching Node crypto byte-for-byte
    const pin = '4829-Rhythm!';
    const expectedHash = `sha256:${crypto.createHash('sha256').update(pin, 'utf8').digest('hex')}`;
    expect(hashTeacherPin(pin)).toBe(expectedHash);

    const lockStore = createMemoryStorage();
    const savedLock = saveTeacherLockState({ locked: true, pin }, lockStore);
    expect(savedLock.pin).toBeNull();
    expect(savedLock.pinHash).toBe(expectedHash);

    const rawPersisted = lockStore.getItem(STORAGE_KEYS.TEACHER_LOCK) ?? '';
    expect(rawPersisted).not.toContain(pin);
    expect(rawPersisted).toContain(expectedHash);

    expect(loadTeacherLockState(lockStore)).toEqual({
      locked: true,
      pin: null,
      pinHash: expectedHash,
    });
    expect(verifyTeacherLockPin(pin, lockStore)).toBe(true);
    expect(verifyTeacherLockPin('wrong-pin', lockStore)).toBe(false);
  });
});
