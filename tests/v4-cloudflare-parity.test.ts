import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  RECEIPT_ALPHABET as CLIENT_ALPHABET,
  buildCanonicalReceiptPayload as clientBuildCanonical,
  computeHmacSha256Hex as clientComputeHmac,
  constantTimeEqual as clientConstantTimeEqual,
  deriveReceiptCode as clientDeriveReceiptCode,
  maskStudentInitials as clientMaskInitials,
  verifyReceiptSignature as clientVerifySignature,
} from '../src/classroom/receiptCrypto';
import {
  AppsScriptBackend,
  ClassroomBackendError,
  CloudflareD1Backend,
  LocalMockBackend,
  createClassroomBackend,
  isCloudflareBackendUrl,
} from '../src/classroom/backendClient';
import type { SubmissionPayload } from '../src/contracts/classroomTypes';
import {
  RECEIPT_ALPHABET as WORKER_ALPHABET,
  buildCanonicalReceiptPayload as workerBuildCanonical,
  buildSubmissionsFilterQuery,
  computeHmacSha256Hex as workerComputeHmac,
  constantTimeEqual as workerConstantTimeEqual,
  deriveReceiptCode as workerDeriveReceiptCode,
  handleRequest,
  maskStudentInitials as workerMaskInitials,
  verifyReceiptSignature as workerVerifySignature,
  type D1Database,
  type D1PreparedStatement,
  type D1Result,
  type R2Bucket,
  type R2ObjectBody,
  type WorkerEnv,
} from '../backend/cloudflare-worker/src/index';
import {
  generateMigrationSql,
  parseCsv,
} from '../backend/cloudflare-worker/scripts/migrate-sheets-csv-to-d1.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const WORKER_DIR = path.join(REPO_ROOT, 'backend', 'cloudflare-worker');

/* -------------------------------------------------------------------------- */
/*                     In-Memory D1 & R2 Test Harness                         */
/* -------------------------------------------------------------------------- */

interface MockStore {
  courses: Map<string, Record<string, unknown>>;
  units: Map<string, Record<string, unknown>>;
  assignments: Map<string, Record<string, unknown>>;
  students: Map<string, Record<string, unknown>>;
  submissions: Map<string, Record<string, unknown>>;
  audit_log: Array<Record<string, unknown>>;
  r2: Map<string, { text: string; contentType?: string }>;
}

function createInMemoryEnv(overrides: Partial<WorkerEnv> = {}) {
  const store: MockStore = {
    courses: new Map(),
    units: new Map(),
    assignments: new Map(),
    students: new Map(),
    submissions: new Map(),
    audit_log: [],
    r2: new Map(),
  };

  function execQuery(sql: string, params: unknown[]): Record<string, unknown>[] {
    const q = sql.replace(/\s+/g, ' ').trim();

    // COURSES
    if (q.startsWith('INSERT INTO courses')) {
      const [
        course_id,
        name,
        academic_year,
        join_code,
        teacher_email,
        default_calibration_preset_json,
        active,
        created_at_iso,
      ] = params;
      const existing = store.courses.get(String(course_id));
      store.courses.set(String(course_id), {
        course_id,
        name,
        academic_year,
        join_code,
        teacher_email,
        default_calibration_preset_json,
        active,
        created_at_iso: existing ? existing.created_at_iso : created_at_iso,
      });
      return [];
    }
    if (q.includes('FROM courses WHERE join_code = ?')) {
      const target = String(params[0]);
      const match = [...store.courses.values()].find(
        (c) => String(c.join_code) === target
      );
      return match ? [{ ...match }] : [];
    }
    if (q.includes('FROM courses WHERE course_id = ?')) {
      const row = store.courses.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (q.includes('FROM courses ORDER BY created_at_iso DESC')) {
      return [...store.courses.values()]
        .sort((a, b) =>
          String(b.created_at_iso).localeCompare(String(a.created_at_iso))
        )
        .map((r) => ({ ...r }));
    }

    // UNITS
    if (q.startsWith('INSERT INTO units')) {
      const [unit_id, course_id, order_index, title, description, visible] = params;
      store.units.set(String(unit_id), {
        unit_id,
        course_id,
        order_index,
        title,
        description,
        visible,
      });
      return [];
    }
    if (q.includes('MAX(order_index)')) {
      const courseId = String(params[0]);
      const vals = [...store.units.values()]
        .filter((u) => String(u.course_id) === courseId)
        .map((u) => Number(u.order_index));
      return [{ max_order: vals.length > 0 ? Math.max(...vals) : 0 }];
    }
    if (q.includes('FROM units WHERE unit_id = ?')) {
      const row = store.units.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (q.includes('FROM units WHERE course_id = ? AND visible = 1')) {
      const courseId = String(params[0]);
      return [...store.units.values()]
        .filter((u) => String(u.course_id) === courseId && Number(u.visible) === 1)
        .sort((a, b) => Number(a.order_index) - Number(b.order_index))
        .map((r) => ({ ...r }));
    }
    if (q.includes('FROM units WHERE course_id = ?')) {
      const courseId = String(params[0]);
      return [...store.units.values()]
        .filter((u) => String(u.course_id) === courseId)
        .sort((a, b) => Number(a.order_index) - Number(b.order_index))
        .map((r) => ({ ...r }));
    }

    // ASSIGNMENTS
    if (q.startsWith('INSERT INTO assignments')) {
      const [
        assignment_id,
        course_id,
        unit_id,
        title,
        instructions,
        pack_json,
        pack_r2_key,
        role_mode,
        locked_profile,
        locked_tempo_pct,
        max_attempts,
        scoring_rule,
        allow_listen_example,
        allow_wait_mode,
        allow_calibration_edit,
        due_at_iso,
        status,
      ] = params;
      store.assignments.set(String(assignment_id), {
        assignment_id,
        course_id,
        unit_id,
        title,
        instructions,
        pack_json,
        pack_r2_key,
        role_mode,
        locked_profile,
        locked_tempo_pct,
        max_attempts,
        scoring_rule,
        allow_listen_example,
        allow_wait_mode,
        allow_calibration_edit,
        due_at_iso,
        status,
      });
      return [];
    }
    if (q.startsWith("UPDATE assignments SET pack_r2_key = ?, pack_json = ''")) {
      const [key, courseId, assignmentId] = params;
      const row = store.assignments.get(String(assignmentId));
      if (row && String(row.course_id) === String(courseId)) {
        row.pack_r2_key = key;
        row.pack_json = '';
      }
      return [];
    }
    if (q.includes('FROM assignments WHERE assignment_id = ?')) {
      const row = store.assignments.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }
    if (q.includes('FROM assignments WHERE course_id = ? AND assignment_id = ?')) {
      const [courseId, assignmentId] = params;
      const row = store.assignments.get(String(assignmentId));
      if (!row || String(row.course_id) !== String(courseId)) return [];
      return [{ ...row }];
    }
    if (
      q.includes("FROM assignments WHERE course_id = ? AND status IN ('published', 'closed')")
    ) {
      const courseId = String(params[0]);
      return [...store.assignments.values()]
        .filter(
          (a) =>
            String(a.course_id) === courseId &&
            (a.status === 'published' || a.status === 'closed')
        )
        .map((r) => ({ ...r }));
    }
    if (q.includes('FROM assignments WHERE course_id = ?')) {
      const courseId = String(params[0]);
      return [...store.assignments.values()]
        .filter((a) => String(a.course_id) === courseId)
        .map((r) => ({ ...r }));
    }

    // STUDENTS
    if (q.startsWith('INSERT INTO students')) {
      const [student_id, course_id, email, full_name, registered_at_iso] = params;
      store.students.set(String(student_id), {
        student_id,
        course_id,
        email,
        full_name,
        registered_at_iso,
      });
      return [];
    }
    if (q.startsWith('UPDATE students SET full_name = ? WHERE student_id = ?')) {
      const [fullName, studentId] = params;
      const row = store.students.get(String(studentId));
      if (row) row.full_name = fullName;
      return [];
    }
    if (q.includes('SELECT COUNT(*) AS cnt FROM students WHERE course_id = ?')) {
      const courseId = String(params[0]);
      const cnt = [...store.students.values()].filter(
        (s) => String(s.course_id) === courseId
      ).length;
      return [{ cnt }];
    }
    if (q.includes('FROM students WHERE course_id = ? AND email = ?')) {
      const [courseId, email] = params;
      const match = [...store.students.values()].find(
        (s) =>
          String(s.course_id) === String(courseId) &&
          String(s.email) === String(email)
      );
      return match ? [{ ...match }] : [];
    }

    // SUBMISSIONS
    if (q.startsWith('INSERT INTO submissions')) {
      const [
        submission_id,
        client_submission_uuid,
        receipt_code,
        hmac_signature,
        assignment_id,
        course_id,
        unit_id,
        student_email,
        student_name,
        attempt_number,
        total_score,
        centered_score,
        mean_offset_ms,
        std_dev_ms,
        tendency,
        structural_error_count,
        pitch_accuracy_pct,
        weakest_measures_json,
        summary_json,
        client_app_version,
        server_timestamp_iso,
        email_status,
      ] = params;
      store.submissions.set(String(submission_id), {
        submission_id,
        client_submission_uuid,
        receipt_code,
        hmac_signature,
        assignment_id,
        course_id,
        unit_id,
        student_email,
        student_name,
        attempt_number,
        total_score,
        centered_score,
        mean_offset_ms,
        std_dev_ms,
        tendency,
        structural_error_count,
        pitch_accuracy_pct,
        weakest_measures_json,
        summary_json,
        client_app_version,
        server_timestamp_iso,
        email_status,
      });
      return [];
    }
    if (q.includes('FROM submissions WHERE client_submission_uuid = ?')) {
      const uuid = String(params[0]);
      const match = [...store.submissions.values()].find(
        (s) => String(s.client_submission_uuid) === uuid
      );
      return match ? [{ ...match }] : [];
    }
    if (q.includes('FROM submissions WHERE receipt_code = ?')) {
      const code = String(params[0]);
      const match = [...store.submissions.values()].find(
        (s) => String(s.receipt_code) === code
      );
      return match ? [{ ...match }] : [];
    }
    if (q.includes('SELECT COUNT(*) AS cnt, COALESCE(MAX(attempt_number), 0) AS max_num FROM submissions')) {
      const [courseId, assignmentId, email] = params;
      const matches = [...store.submissions.values()].filter(
        (s) =>
          String(s.course_id) === String(courseId) &&
          String(s.assignment_id) === String(assignmentId) &&
          String(s.student_email) === String(email)
      );
      const maxNum = matches.reduce(
        (acc, m) => Math.max(acc, Number(m.attempt_number)),
        0
      );
      return [{ cnt: matches.length, max_num: maxNum }];
    }
    if (q.includes('FROM submissions WHERE course_id = ? AND student_email = ? ORDER BY attempt_number ASC')) {
      const [courseId, email] = params;
      return [...store.submissions.values()]
        .filter(
          (s) =>
            String(s.course_id) === String(courseId) &&
            String(s.student_email) === String(email)
        )
        .sort((a, b) => Number(a.attempt_number) - Number(b.attempt_number))
        .map((r) => ({ ...r }));
    }
    if (q.includes('FROM submissions') && q.includes('ORDER BY server_timestamp_iso DESC LIMIT ?')) {
      const whereMatch = /WHERE (.+) ORDER BY/.exec(q);
      const limit = Number(params[params.length - 1] ?? 500);
      const filterParams = params.slice(0, params.length - 1);
      let rows = [...store.submissions.values()];
      if (whereMatch) {
        const conds = whereMatch[1].split(' AND ').map((c) => c.trim());
        conds.forEach((cond, idx) => {
          const col = cond.split('=')[0].trim();
          const val = String(filterParams[idx]);
          rows = rows.filter((r) => String(r[col]) === val);
        });
      }
      return rows
        .sort((a, b) =>
          String(b.server_timestamp_iso).localeCompare(
            String(a.server_timestamp_iso)
          )
        )
        .slice(0, limit)
        .map((r) => ({ ...r }));
    }
    if (q.includes('FROM submissions WHERE course_id = ?')) {
      const courseId = String(params[0]);
      return [...store.submissions.values()]
        .filter((s) => String(s.course_id) === courseId)
        .map((r) => ({ ...r }));
    }

    // AUDIT LOG
    if (q.startsWith('INSERT INTO audit_log')) {
      const [log_id, actor_role, actor_id, action, target_id, timestamp_iso, detail] =
        params;
      store.audit_log.push({
        log_id,
        actor_role,
        actor_id,
        action,
        target_id,
        timestamp_iso,
        detail,
      });
      return [];
    }
    if (q.includes('FROM audit_log ORDER BY timestamp_iso DESC LIMIT ?')) {
      const limit = Number(params[0] ?? 100);
      return [...store.audit_log]
        .sort((a, b) =>
          String(b.timestamp_iso).localeCompare(String(a.timestamp_iso))
        )
        .slice(0, limit)
        .map((r) => ({ ...r }));
    }

    throw new Error(`Unsupported mock D1 query: ${q}`);
  }

  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    return {
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        const rows = execQuery(sql, params);
        return rows.length > 0 ? (rows[0] as T) : null;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return { results: execQuery(sql, params) as T[], success: true };
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return { results: execQuery(sql, params) as T[], success: true };
      },
    };
  }

  const db: D1Database = {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]) {
      const out: D1Result<T>[] = [];
      for (const stmt of statements) {
        out.push(await stmt.run<T>());
      }
      return out;
    },
  };

  const packs: R2Bucket = {
    async get(key: string): Promise<R2ObjectBody | null> {
      const entry = store.r2.get(key);
      if (!entry) return null;
      return {
        async text() {
          return entry.text;
        },
        async arrayBuffer() {
          return new TextEncoder().encode(entry.text).buffer;
        },
        httpMetadata: { contentType: entry.contentType },
      };
    },
    async put(key: string, value, options) {
      const text =
        typeof value === 'string'
          ? value
          : new TextDecoder().decode(value as ArrayBuffer);
      store.r2.set(key, {
        text,
        contentType: options?.httpMetadata?.contentType,
      });
    },
    async delete(key: string) {
      store.r2.delete(key);
    },
  };

  const env: WorkerEnv = {
    DB: db,
    PACKS: packs,
    HMAC_SECRET: 'cf-test-hmac-secret-v4-ñé',
    TEACHER_API_KEY: 'cf-test-teacher-key',
    CORS_ALLOWED_ORIGINS: 'https://app.rhythmacademy.test',
    APP_VERSION: '3.0.0',
    ...overrides,
  };

  return { env, store };
}

function makePayload(overrides: Partial<SubmissionPayload> = {}): SubmissionPayload {
  return {
    client_submission_uuid: crypto.randomUUID(),
    join_code: 'CF-2026',
    assignment_id: 'asg_cf_1',
    student_email: 'Ana.Perez@Conservatorio.edu',
    student_name: 'Ana Pérez',
    total_score: 92.5,
    centered_score: 96.0,
    mean_offset_ms: -3.2,
    std_dev_ms: 10.4,
    tendency: 'balanced',
    structural_error_count: 0,
    pitch_accuracy_pct: 98.2,
    weakest_measures: [
      {
        measure: 3,
        unrolled_measure: 3,
        accuracy_pct: 80,
        hit_events: 4,
        total_events: 5,
        mean_offset_ms: -8.5,
      },
    ],
    summary: { note: 'Intento Cloudflare' },
    client_app_version: '3.0.0',
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*                                Test Suites                                 */
/* -------------------------------------------------------------------------- */

describe('Cloudflare Free Tier — wrangler.toml & schema.sql', () => {
  it('defines DB (D1) and PACKS (R2) bindings without plaintext secrets', () => {
    const toml = fs.readFileSync(path.join(WORKER_DIR, 'wrangler.toml'), 'utf8');
    expect(toml).toContain('[[d1_databases]]');
    expect(toml).toContain('binding = "DB"');
    expect(toml).toContain('[[r2_buckets]]');
    expect(toml).toContain('binding = "PACKS"');
    // Ensure secrets are NOT assigned in TOML
    expect(toml).not.toMatch(/^\s*HMAC_SECRET\s*=/m);
    expect(toml).not.toMatch(/^\s*TEACHER_API_KEY\s*=/m);
    expect(toml).not.toMatch(/^\s*EMAIL_RELAY_URL\s*=/m);
  });

  it('defines all 6 normalized tables, pack_r2_key, and all required explicit indexes', () => {
    const sql = fs.readFileSync(path.join(WORKER_DIR, 'schema.sql'), 'utf8');
    for (const table of [
      'courses',
      'units',
      'assignments',
      'students',
      'submissions',
      'audit_log',
    ]) {
      expect(sql).toMatch(
        new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\b`, 'i')
      );
    }

    expect(sql).toMatch(/pack_r2_key\s+TEXT/i);

    // Crucial explicit indexes to protect D1 5M reads/day free quota
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+courses\s*\(\s*join_code\s*\)/i
    );
    expect(sql).toMatch(
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+submissions\s*\(\s*course_id\s*,\s*assignment_id\s*\)/i
    );
    expect(sql).toMatch(
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+submissions\s*\(\s*student_email\s*\)/i
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+submissions\s*\(\s*receipt_code\s*\)/i
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+submissions\s*\(\s*client_submission_uuid\s*\)/i
    );
  });
});

describe('Cloudflare Free Tier — Byte-for-Byte HMAC-SHA256 Parity', () => {
  const fields = {
    submission_id: 'sub_cf_parity_01',
    assignment_id: 'asg_demo_2',
    course_id: 'crs_demo_2026',
    student_email: '  Maria.Gonzalez@Conservatorio.EDU ',
    attempt_number: 2,
    total_score: 88.5,
    centered_score: 94.125,
    server_timestamp_iso: '2026-12-29T12:00:00.000Z',
  };
  const secret = 'parity-secret-v4-éñ-漢字';

  it('matches src/classroom/receiptCrypto.ts and Node crypto byte-for-byte', async () => {
    expect(WORKER_ALPHABET).toBe(CLIENT_ALPHABET);

    const clientCanonical = clientBuildCanonical(fields);
    const workerCanonical = workerBuildCanonical(fields);
    expect(workerCanonical).toBe(clientCanonical);

    const nodeHex = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(Buffer.from(workerCanonical, 'utf8'))
      .digest('hex');
    const clientHex = await clientComputeHmac(clientCanonical, secret);
    const workerHex = await workerComputeHmac(workerCanonical, secret);

    expect(workerHex).toBe(nodeHex);
    expect(workerHex).toBe(clientHex);

    const clientCode = clientDeriveReceiptCode(clientHex, fields.server_timestamp_iso);
    const workerCode = workerDeriveReceiptCode(workerHex, fields.server_timestamp_iso);
    expect(workerCode).toBe(clientCode);

    const record = {
      ...fields,
      hmac_signature: workerHex,
      receipt_code: workerCode,
    };
    expect(await workerVerifySignature(record, secret)).toBe(true);
    expect(await clientVerifySignature(record, secret)).toBe(true);
    expect(
      await workerVerifySignature({ ...record, total_score: 99.0 }, secret)
    ).toBe(false);

    expect(workerConstantTimeEqual('abc', 'abc')).toBe(
      clientConstantTimeEqual('abc', 'abc')
    );
    expect(workerConstantTimeEqual('abc', 'abd')).toBe(false);
    expect(workerMaskInitials('María José González')).toBe(
      clientMaskInitials('María José González')
    );
  });
});

describe('Cloudflare Free Tier — Parameterized SQL Filter Builder', () => {
  it('builds safe parameterized queries with normalized email/receipt filters', () => {
    const empty = buildSubmissionsFilterQuery();
    expect(empty.sql).not.toContain('WHERE');
    expect(empty.sql).toContain('ORDER BY server_timestamp_iso DESC LIMIT ?');
    expect(empty.params).toEqual([500]);

    const filtered = buildSubmissionsFilterQuery(
      {
        course_id: 'crs_1',
        unit_id: 'unit_2',
        assignment_id: 'asg_3',
        student_email: "  DropTable'@Test.EDU ",
        receipt_code: "ra-2026-abcd-efgh'; --",
      },
      150
    );
    expect(filtered.sql).toContain(
      'WHERE course_id = ? AND unit_id = ? AND assignment_id = ? AND student_email = ? AND receipt_code = ?'
    );
    // Must NEVER interpolate raw user strings into SQL
    expect(filtered.sql).not.toContain('DropTable');
    expect(filtered.sql).not.toContain('RA-2026');
    expect(filtered.params).toEqual([
      'crs_1',
      'unit_2',
      'asg_3',
      "droptable'@test.edu",
      "RA-2026-ABCD-EFGH'; --",
      150,
    ]);
  });
});

describe('Cloudflare Free Tier — End-to-End Worker + CloudflareD1Backend', () => {
  it('handles backend factory routing cleanly without breaking AppsScript/LocalMock', () => {
    expect(
      isCloudflareBackendUrl(
        'https://rhythm-academy-classroom.demo.workers.dev'
      )
    ).toBe(true);
    expect(
      isCloudflareBackendUrl(
        'https://script.google.com/macros/s/AKfycb/exec'
      )
    ).toBe(false);
    expect(
      isCloudflareBackendUrl('https://custom.edu/api?backend=cloudflare')
    ).toBe(true);

    expect(createClassroomBackend().mode).toBe('local-mock');
    expect(
      createClassroomBackend({
        apiUrl: 'https://script.google.com/macros/s/AKfycb/exec',
      })
    ).toBeInstanceOf(AppsScriptBackend);
    expect(
      createClassroomBackend({
        apiUrl: 'https://rhythm-academy-classroom.demo.workers.dev',
      })
    ).toBeInstanceOf(CloudflareD1Backend);
    expect(
      createClassroomBackend({
        apiUrl: 'https://api.mi-conservatorio.edu',
        backendProvider: 'cloudflare-d1',
      })
    ).toBeInstanceOf(CloudflareD1Backend);
    expect(
      createClassroomBackend({ useLocalMock: true })
    ).toBeInstanceOf(LocalMockBackend);
  });

  it('serves CORS preflight, health, R2 pack storage, idempotent submit, verify, analytics, and audit log', async () => {
    const { env, store } = createInMemoryEnv();
    const workerUrl = 'https://rhythm-academy-classroom.test.workers.dev';

    // CORS preflight
    const preflight = await handleRequest(
      new Request(workerUrl, {
        method: 'OPTIONS',
        headers: { Origin: 'https://app.rhythmacademy.test' },
      }),
      env
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://app.rhythmacademy.test'
    );

    // Health
    const healthRes = await handleRequest(
      new Request(`${workerUrl}?action=health`),
      env
    );
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      data: { provider: string; configured: boolean; r2_enabled: boolean; email_relay_enabled: boolean };
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.data.provider).toBe('cloudflare-d1');
    expect(healthJson.data.configured).toBe(true);
    expect(healthJson.data.r2_enabled).toBe(true);
    expect(healthJson.data.email_relay_enabled).toBe(false);

    // Route fetch() through Worker handler for CloudflareD1Backend integration test
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const req =
          input instanceof Request
            ? input
            : new Request(String(input), init);
        return handleRequest(req, env);
      });

    try {
      const client = new CloudflareD1Backend(workerUrl);

      // Unauthorized teacher action
      await expect(client.listCourses('wrong-key')).rejects.toMatchObject({
        name: 'ClassroomBackendError',
        code: 'UNAUTHORIZED',
      });

      const apiKey = env.TEACHER_API_KEY!;
      const course = await client.upsertCourse(apiKey, {
        course_id: 'crs_cf_1',
        name: 'Armonía y Ritmo CF',
        academic_year: '2026',
        join_code: 'CF-2026',
        teacher_email: 'docente@cf.edu',
      });
      expect(course.join_code).toBe('CF-2026');

      const unit = await client.upsertUnit(apiKey, {
        unit_id: 'unit_cf_1',
        course_id: course.course_id,
        title: 'Unidad 1',
        visible: true,
      });

      // Store a large (>48k chars) .rhythmpack to verify R2 offload bypasses Sheets limit
      const largePack = JSON.stringify({
        schema_version: '1.0',
        pack_id: 'pack_large',
        padding: 'X'.repeat(55_000),
      });
      const asg = await client.upsertAssignment(apiKey, {
        assignment_id: 'asg_cf_1',
        course_id: course.course_id,
        unit_id: unit.unit_id,
        title: 'Evaluación R2',
        pack_json: largePack,
        role_mode: 'assessment',
        locked_profile: 'Académico',
        locked_tempo_pct: 100,
        max_attempts: 2,
        scoring_rule: 'best_of_n',
        status: 'published',
      });

      // Verify D1 holds pack_r2_key and empty pack_json (no large blob in SQLite!)
      const dbAsg = store.assignments.get(asg.assignment_id)!;
      expect(dbAsg.pack_json).toBe('');
      expect(String(dbAsg.pack_r2_key)).toBe(
        'packs/crs_cf_1/asg_cf_1.rhythmpack'
      );
      expect(store.r2.get(String(dbAsg.pack_r2_key))?.text).toBe(largePack);

      // Direct download from R2
      const downloaded = await client.downloadPack(String(dbAsg.pack_r2_key));
      expect(downloaded).toBe(largePack);

      // Student joins & gets hydrated pack_json from R2
      const joined = await client.joinCourse({
        joinCode: 'cf-2026',
        studentEmail: 'Ana.Perez@Conservatorio.edu',
        studentName: 'Ana Pérez',
      });
      expect(joined.assignments).toHaveLength(1);
      expect(joined.assignments[0].pack_json).toBe(largePack);

      // Submit attempt #1 (email_status must default to 'skipped')
      const payload1 = makePayload();
      const receipt1 = await client.submitAttempt(payload1);
      expect(receipt1.attempt_number).toBe(1);
      expect(receipt1.email_status).toBe('skipped');
      expect(receipt1.idempotent_replay).toBe(false);

      // Idempotent replay with same UUID
      const replay = await client.submitAttempt(payload1);
      expect(replay.idempotent_replay).toBe(true);
      expect(replay.receipt_code).toBe(receipt1.receipt_code);

      // Attempt #2 succeeds; Attempt #3 fails with MAX_ATTEMPTS_EXCEEDED
      const receipt2 = await client.submitAttempt(
        makePayload({ total_score: 95, centered_score: 97 })
      );
      expect(receipt2.attempt_number).toBe(2);
      await expect(client.submitAttempt(makePayload())).rejects.toThrow(
        ClassroomBackendError
      );
      await expect(client.submitAttempt(makePayload())).rejects.toMatchObject({
        code: 'MAX_ATTEMPTS_EXCEEDED',
      });

      // Public verify must succeed AND never leak student_email
      const verified = await client.verifyReceipt(receipt1.receipt_code);
      expect(verified.valid).toBe(true);
      expect(verified.found).toBe(true);
      expect(verified.tampered).toBe(false);
      expect(verified.student_initials).toBe('A. P.');
      expect(JSON.stringify(verified)).not.toContain('ana.perez@conservatorio.edu');

      // Tampered row detection
      const storedSub = store.submissions.get(receipt1.submission_id)!;
      storedSub.total_score = 100;
      const tampered = await client.verifyReceipt(receipt1.receipt_code);
      expect(tampered.valid).toBe(false);
      expect(tampered.tampered).toBe(true);
      expect(tampered.total_score).toBeNull();

      // List submissions + analytics + audit log
      const subs = await client.listSubmissions(apiKey, {
        course_id: course.course_id,
        assignment_id: asg.assignment_id,
        student_email: 'ANA.PEREZ@CONSERVATORIO.EDU',
      });
      expect(subs).toHaveLength(2);

      const analytics = await client.getCourseAnalytics(apiKey, course.course_id);
      expect(analytics.enrolled_students).toBe(1);
      expect(analytics.total_submissions).toBe(2);
      expect(analytics.overall_submission_rate_pct).toBe(100);

      const logs = await client.listAuditLog(apiKey, 20);
      expect(logs.length).toBeGreaterThanOrEqual(4);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('invokes optional EMAIL_RELAY_URL hook when configured and never blocks submission', async () => {
    const { env } = createInMemoryEnv({
      EMAIL_RELAY_URL: 'https://relay.example.test/send',
      EMAIL_RELAY_SECRET: 'relay-secret-123',
    });
    const workerUrl = 'https://rhythm-academy-classroom.test.workers.dev';

    // Seed course, unit, assignment
    const seedPost = (body: Record<string, unknown>) =>
      handleRequest(
        new Request(workerUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Teacher-Api-Key': env.TEACHER_API_KEY!,
          },
          body: JSON.stringify(body),
        }),
        env
      );

    await seedPost({
      action: 'upsert_course',
      course: {
        course_id: 'crs_cf_1',
        name: 'Curso Relay',
        academic_year: '2026',
        join_code: 'CF-2026',
        teacher_email: 'docente@cf.edu',
      },
    });
    await seedPost({
      action: 'upsert_unit',
      unit: { unit_id: 'unit_cf_1', course_id: 'crs_cf_1', title: 'U1' },
    });
    await seedPost({
      action: 'upsert_assignment',
      assignment: {
        assignment_id: 'asg_cf_1',
        course_id: 'crs_cf_1',
        unit_id: 'unit_cf_1',
        title: 'A1',
        pack_json: '{"schema_version":"1.0"}',
        status: 'published',
        max_attempts: 5,
      },
    });

    const relayFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
      .mockRejectedValueOnce(new Error('relay offline'));

    try {
      const okRes = await handleRequest(
        new Request(workerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'submit', ...makePayload() }),
        }),
        env
      );
      const okJson = (await okRes.json()) as {
        data: { email_status: string };
      };
      expect(okJson.data.email_status).toBe('sent');
      expect(relayFetch).toHaveBeenCalledTimes(1);

      const failRes = await handleRequest(
        new Request(workerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'submit', ...makePayload() }),
        }),
        env
      );
      const failJson = (await failRes.json()) as {
        ok: boolean;
        data: { email_status: string; attempt_number: number };
      };
      expect(failJson.ok).toBe(true);
      expect(failJson.data.attempt_number).toBe(2);
      expect(failJson.data.email_status).toBe('failed');
    } finally {
      relayFetch.mockRestore();
    }
  });
});

describe('Cloudflare Free Tier — Sheets CSV -> D1 Migration Script', () => {
  it('parses RFC 4180 CSV and emits idempotent SQL in FK dependency order', () => {
    const parsed = parseCsv(
      '\uFEFFcourse_id,name,active\r\ncrs_1,"Rítmica ""I"", 2026",TRUE\r\n'
    );
    expect(parsed).toEqual([
      { course_id: 'crs_1', name: 'Rítmica "I", 2026', active: 'TRUE' },
    ]);

    const { sql, counts } = generateMigrationSql({
      'Courses.csv':
        'course_id,name,academic_year,join_code,teacher_email,default_calibration_preset_json,active,created_at_iso\n' +
        'crs_1,"O\'Brien Rhythm",2026,demo-2026,Docente@Edu.CL,{},TRUE,2026-01-01T00:00:00.000Z\n',
      'Submissions.csv':
        'submission_id,client_submission_uuid,receipt_code,hmac_signature,assignment_id,course_id,unit_id,student_email,student_name,attempt_number,total_score,centered_score,mean_offset_ms,std_dev_ms,tendency,structural_error_count,pitch_accuracy_pct,weakest_measures_json,summary_json,client_app_version,server_timestamp_iso,email_status\n' +
        'sub_1,uuid-1,ra-2026-abcd-efgh,deadbeef,asg_1,crs_1,unit_1,Stu@Edu.CL,Stu One,1,90.5,95,0,5,balanced,0,,[],{},3.0.0,2026-01-02T00:00:00.000Z,skipped\n',
    });

    expect(counts.courses).toBe(1);
    expect(counts.submissions).toBe(1);
    expect(sql).toContain("INSERT OR IGNORE INTO courses");
    expect(sql).toContain("'O''Brien Rhythm'");
    expect(sql).toContain("'DEMO-2026'");
    expect(sql).toContain("'docente@edu.cl'");
    expect(sql).toContain("'stu@edu.cl'");
    expect(sql).toContain("'RA-2026-ABCD-EFGH'");
    expect(sql).toContain(', NULL, '); // empty pitch_accuracy_pct -> NULL
    expect(sql.indexOf('INTO courses')).toBeLessThan(
      sql.indexOf('INTO submissions')
    );
  });
});
