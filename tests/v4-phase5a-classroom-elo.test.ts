import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCourseEloSparklineSVG,
  computeCourseEloAnalytics,
} from '../src/classroom/courseEloAnalytics';
import {
  diagnoseClassroomEndpoint,
  validateAppsScriptUrl,
} from '../src/classroom/endpointDiagnostics';
import {
  buildGradebookSummaryHTML,
  courseEloToCSV,
} from '../src/classroom/exporters';
import {
  DEMO_JOIN_CODE,
  DEMO_TEACHER_API_KEY,
  LocalMockBackend,
} from '../src/classroom/backendClient';
import type {
  AssignmentRecord,
  SubmissionRecord,
} from '../src/contracts/classroomTypes';

const APPS_SCRIPT_DIR = path.resolve(__dirname, '../backend/apps-script');

function createFullAppsScriptHarness(initialEmailQuota = 50) {
  const sheets = new Map<string, unknown[][]>();
  const props = new Map<string, string>();
  let remainingQuota = initialEmailQuota;
  const sentEmails: Array<Record<string, unknown>> = [];

  const makeRange = (rows: unknown[][], r: number, c: number, numRows: number, numCols: number) => ({
    setValues(values: unknown[][]) {
      for (let i = 0; i < values.length; i++) {
        const rowIdx = r - 1 + i;
        while (rows.length <= rowIdx) rows.push([]);
        for (let j = 0; j < values[i].length; j++) {
          rows[rowIdx][c - 1 + j] = values[i][j];
        }
      }
      return this;
    },
    getValues() {
      const out: unknown[][] = [];
      for (let i = 0; i < numRows; i++) {
        const rowIdx = r - 1 + i;
        const src = rows[rowIdx] ?? [];
        const slice: unknown[] = [];
        for (let j = 0; j < numCols; j++) {
          slice.push(src[c - 1 + j] ?? '');
        }
        out.push(slice);
      }
      return out;
    },
    setBackground() { return this; },
    setFontColor() { return this; },
    setFontWeight() { return this; },
    setFontFamily() { return this; },
    setFontSize() { return this; },
    setVerticalAlignment() { return this; },
    setHorizontalAlignment() { return this; },
    setWrap() { return this; },
    setNumberFormat() { return this; },
    setDataValidation() { return this; },
  });

  const makeSheet = (name: string) => {
    const rows: unknown[][] = [];
    sheets.set(name, rows);
    let maxCols = 30;
    let maxRows = 50;
    return {
      getMaxColumns: () => maxCols,
      getMaxRows: () => maxRows,
      insertColumnsAfter(_pos: number, count: number) { maxCols += count; },
      insertRowAfter() { maxRows += 1; },
      setRowHeight() {},
      setFrozenRows() {},
      setColumnWidth() {},
      getLastRow: () => rows.length,
      getRange: (r: number, c: number, numRows = 1, numCols = 1) =>
        makeRange(rows, r, c, numRows, numCols),
      appendRow(row: unknown[]) { rows.push([...row]); },
    };
  };

  const sheetObjects = new Map<string, ReturnType<typeof makeSheet>>();
  const spreadsheet = {
    getId: () => 'sheet_test_1',
    getSheetByName: (name: string) => sheetObjects.get(name) ?? null,
    insertSheet: (name: string) => {
      const sh = makeSheet(name);
      sheetObjects.set(name, sh);
      return sh;
    },
  };

  const sandbox = vm.createContext({
    Logger: { log: () => {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      getUi: () => ({
        createMenu: () => ({ addItem() { return this; }, addToUi() {} }),
      }),
      newDataValidation: () => ({
        requireValueInList() { return this; },
        requireCheckbox() { return this; },
        setAllowInvalid() { return this; },
        build: () => ({}),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props.get(k) ?? null,
        setProperty: (k: string, v: string) => { props.set(k, String(v)); },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => remainingQuota,
      sendEmail: (msg: Record<string, unknown>) => {
        remainingQuota = Math.max(0, remainingQuota - 1);
        sentEmails.push(msg);
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        _text: text,
        setMimeType() { return this; },
        getContent() { return text; },
      }),
    },
    Utilities: {
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature(payload: string, secret: string) {
        const buf = crypto
          .createHmac('sha256', Buffer.from(String(secret), 'utf8'))
          .update(Buffer.from(String(payload), 'utf8'))
          .digest();
        return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
      },
    },
  });

  for (const file of ['SchemaSetup.gs', 'CryptoReceipt.gs', 'EmailTemplates.gs', 'Code.gs']) {
    const src = fs.readFileSync(path.join(APPS_SCRIPT_DIR, file), 'utf8');
    vm.runInContext(src, sandbox, { filename: file });
  }

  return {
    sandbox,
    props,
    sentEmails,
    callGet(parameter: Record<string, string>) {
      const out = (sandbox.doGet as (e: unknown) => { getContent: () => string })({ parameter });
      return JSON.parse(out.getContent()) as { ok: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } };
    },
    callPost(body: Record<string, unknown>) {
      const out = (sandbox.doPost as (e: unknown) => { getContent: () => string })({
        postData: { contents: JSON.stringify(body) },
      });
      return JSON.parse(out.getContent()) as { ok: boolean; data?: unknown; error?: { code: string; message: string } };
    },
    setup() {
      return (sandbox.setupDatabase as () => { ok: boolean; sheets_created: string[] })();
    },
  };
}

describe('Phase 5A — Apps Script production audit, live diagnostics & Course ELO analytics', () => {
  it('fixes doPost list_submissions nested filter bug, enriches health telemetry, and signs/verifies HMAC receipts', () => {
    const harness = createFullAppsScriptHarness(10);
    const setupRes = harness.setup();
    expect(setupRes.ok).toBe(true);
    expect(setupRes.sheets_created).toHaveLength(6);

    const apiKey = harness.props.get('TEACHER_API_KEY')!;
    const healthGet = harness.callGet({ action: 'health' });
    expect(healthGet.ok).toBe(true);
    expect(healthGet.data?.configured).toBe(true);
    expect(healthGet.data?.sheets_ready).toBe(true);
    expect(healthGet.data?.missing_sheets).toEqual([]);
    expect(healthGet.data?.remaining_email_quota).toBe(10);

    const healthPost = harness.callPost({ action: 'health' });
    expect(healthPost.ok).toBe(true);
    expect((healthPost.data as Record<string, unknown>).sheets_ready).toBe(true);

    // Create 2 courses, units, and published assignments
    const c1 = (harness.callPost({
      action: 'upsert_course',
      api_key: apiKey,
      course: { name: 'Curso 1', academic_year: '2027', join_code: 'CRS-1', teacher_email: 'doc@edu.cl', active: true },
    }).data as { course_id: string }).course_id;
    const c2 = (harness.callPost({
      action: 'upsert_course',
      api_key: apiKey,
      course: { name: 'Curso 2', academic_year: '2027', join_code: 'CRS-2', teacher_email: 'doc@edu.cl', active: true },
    }).data as { course_id: string }).course_id;

    const u1 = (harness.callPost({
      action: 'upsert_unit',
      api_key: apiKey,
      unit: { course_id: c1, title: 'U1', order_index: 1, visible: true },
    }).data as { unit_id: string }).unit_id;
    const u2 = (harness.callPost({
      action: 'upsert_unit',
      api_key: apiKey,
      unit: { course_id: c2, title: 'U2', order_index: 1, visible: true },
    }).data as { unit_id: string }).unit_id;

    const a1 = (harness.callPost({
      action: 'upsert_assignment',
      api_key: apiKey,
      assignment: { course_id: c1, unit_id: u1, title: 'A1', pack_json: '{}', status: 'published' },
    }).data as { assignment_id: string }).assignment_id;
    const a2 = (harness.callPost({
      action: 'upsert_assignment',
      api_key: apiKey,
      assignment: { course_id: c2, unit_id: u2, title: 'A2', pack_json: '{}', status: 'published' },
    }).data as { assignment_id: string }).assignment_id;

    const sub1 = harness.callPost({
      action: 'submit',
      client_submission_uuid: 'uuid-c1',
      join_code: 'CRS-1',
      assignment_id: a1,
      student_email: 'ana@edu.cl',
      student_name: 'Ana Pérez',
      total_score: 88,
      centered_score: 92,
      mean_offset_ms: 4.5,
      std_dev_ms: 9.1,
      tendency: 'balanced',
      structural_error_count: 0,
      pitch_accuracy_pct: null,
      weakest_measures: [],
      summary: {},
      client_app_version: '4.4.0',
    }).data as { receipt_code: string; email_status: string };
    expect(sub1.receipt_code).toMatch(/^RA-\d{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(sub1.email_status).toBe('sent');
    expect(harness.sentEmails).toHaveLength(1);

    harness.callPost({
      action: 'submit',
      client_submission_uuid: 'uuid-c2',
      join_code: 'CRS-2',
      assignment_id: a2,
      student_email: 'luis@edu.cl',
      student_name: 'Luis Soto',
      total_score: 72,
      centered_score: 78,
      mean_offset_ms: -10,
      std_dev_ms: 15,
      tendency: 'rushing',
      structural_error_count: 1,
      pitch_accuracy_pct: null,
      weakest_measures: [],
      summary: {},
      client_app_version: '4.4.0',
    });

    // Regression: nested filter.course_id sent by AppsScriptBackend MUST isolate courses
    const nestedFiltered = harness.callPost({
      action: 'list_submissions',
      api_key: apiKey,
      filter: { course_id: c1 },
    }).data as SubmissionRecord[];
    expect(nestedFiltered).toHaveLength(1);
    expect(nestedFiltered[0].student_email).toBe('ana@edu.cl');

    // Public verification check
    const verifyRes = harness.callGet({ action: 'verify', code: sub1.receipt_code });
    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.data?.valid).toBe(true);
    expect(verifyRes.data?.student_initials).toBe('A. P.');
  });

  it('validates Apps Script URLs and runs live endpoint diagnostics with clean DEMO-2026 fallback', async () => {
    expect(validateAppsScriptUrl('').valid).toBe(false);
    expect(validateAppsScriptUrl('http://script.google.com/macros/s/abc/exec').valid).toBe(false);
    expect(validateAppsScriptUrl('https://script.google.com/macros/s/abc/dev').warning).toContain('/dev');
    expect(validateAppsScriptUrl('https://script.google.com/macros/s/abc/exec')).toEqual({
      valid: true,
      normalizedUrl: 'https://script.google.com/macros/s/abc/exec',
    });

    // Clean degradation when URL is empty
    const mockReport = await diagnoseClassroomEndpoint({
      apiUrl: '',
      teacherApiKey: DEMO_TEACHER_API_KEY,
      useLocalMock: false,
      backend: new LocalMockBackend(),
    });
    expect(mockReport.ok).toBe(true);
    expect(mockReport.mode).toBe('local-mock');
    expect(mockReport.summary).toContain(DEMO_JOIN_CODE);

    // Real Apps Script diagnostic OK
    const fetchOk = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: [{ course_id: 'c1' }, { course_id: 'c2' }] }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            data: {
              status: 'ok',
              version: '3.0.0',
              timestamp_iso: '2026-12-31T00:00:00.000Z',
              configured: true,
              sheets_ready: true,
              missing_sheets: [],
              remaining_email_quota: 87,
            },
          }),
      } as unknown as Response;
    });

    const liveOk = await diagnoseClassroomEndpoint({
      apiUrl: 'https://script.google.com/macros/s/test123/exec',
      teacherApiKey: 'RA-KEY-OK',
      useLocalMock: false,
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(liveOk.ok).toBe(true);
    expect(liveOk.mode).toBe('apps-script');
    expect(liveOk.coursesCount).toBe(2);
    expect(liveOk.checks.some((c) => c.id === 'email_quota' && c.detail.includes('87'))).toBe(true);

    // Unauthorized teacher key
    const fetch401 = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Clave inválida.' } }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            ok: true,
            data: { status: 'ok', version: '3.0.0', timestamp_iso: '2026-12-31T00:00:00.000Z', configured: true },
          }),
      } as unknown as Response;
    });
    const liveBadKey = await diagnoseClassroomEndpoint({
      apiUrl: 'https://script.google.com/macros/s/test123/exec',
      teacherApiKey: 'WRONG',
      useLocalMock: false,
      fetchImpl: fetch401 as unknown as typeof fetch,
    });
    expect(liveBadKey.ok).toBe(false);
    expect(liveBadKey.checks.some((c) => c.id === 'auth_post' && c.status === 'fail')).toBe(true);
  });

  it('computes 7-axis course/student ELO evolution, Chilean grades 2,0–7,0 (60%), CSV & Carta HTML', () => {
    const assignments: AssignmentRecord[] = [
      {
        assignment_id: 'a1',
        course_id: 'c1',
        unit_id: 'u1',
        title: 'L1-01 Pulso',
        instructions: '',
        pack_json: JSON.stringify({
          items: [{ id: 'lp:10_L1_01_pulso_negras_corcheas', musicxml_path_or_inline: 'lp:10_L1_01_pulso_negras_corcheas' }],
        }),
        role_mode: 'assessment',
        locked_profile: 'Estudiante',
        locked_tempo_pct: 100,
        max_attempts: 3,
        scoring_rule: 'best_of_n',
        allow_listen_example: false,
        allow_wait_mode: false,
        allow_calibration_edit: true,
        due_at_iso: null,
        status: 'published',
      },
      {
        assignment_id: 'a2',
        course_id: 'c1',
        unit_id: 'u1',
        title: 'L-MEL-01 Solfeo',
        instructions: '',
        pack_json: JSON.stringify({
          items: [{ id: 'lp:15_L_MEL_01_solfeo_do_mayor', musicxml_path_or_inline: 'lp:15_L_MEL_01_solfeo_do_mayor' }],
        }),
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
      },
    ];

    const baseSub: Omit<SubmissionRecord, 'submission_id' | 'client_submission_uuid' | 'receipt_code' | 'assignment_id' | 'student_email' | 'student_name' | 'attempt_number' | 'total_score' | 'centered_score' | 'server_timestamp_iso'> = {
      hmac_signature: 'sig',
      course_id: 'c1',
      unit_id: 'u1',
      mean_offset_ms: 5,
      std_dev_ms: 10,
      tendency: 'balanced',
      structural_error_count: 0,
      pitch_accuracy_pct: null,
      weakest_measures_json: '[]',
      summary_json: '{}',
      client_app_version: '4.4.0',
      email_status: 'skipped',
    };

    const submissions: SubmissionRecord[] = [
      {
        ...baseSub,
        submission_id: 's1',
        client_submission_uuid: 'u1',
        receipt_code: 'RA-2026-AAAA-1111',
        assignment_id: 'a1',
        student_email: 'valentina@demo.cl',
        student_name: 'Valentina Rojas',
        attempt_number: 1,
        total_score: 80,
        centered_score: 86,
        server_timestamp_iso: '2026-12-01T10:00:00.000Z',
      },
      {
        ...baseSub,
        submission_id: 's2',
        client_submission_uuid: 'u2',
        receipt_code: 'RA-2026-BBBB-2222',
        assignment_id: 'a2',
        student_email: 'valentina@demo.cl',
        student_name: 'Valentina Rojas',
        attempt_number: 1,
        total_score: 90,
        centered_score: 94,
        server_timestamp_iso: '2026-12-05T10:00:00.000Z',
      },
      {
        ...baseSub,
        submission_id: 's3',
        client_submission_uuid: 'u3',
        receipt_code: 'RA-2026-CCCC-3333',
        assignment_id: 'a1',
        student_email: 'tomas@demo.cl',
        student_name: 'Tomás Herrera',
        attempt_number: 1,
        total_score: 40,
        centered_score: 50,
        server_timestamp_iso: '2026-12-06T10:00:00.000Z',
      },
    ];

    const summary = computeCourseEloAnalytics({
      courseName: '8° Básico Música',
      assignments,
      submissions,
    });
    expect(summary.studentCount).toBe(2);
    expect(summary.submissionCount).toBe(3);
    expect(summary.axes).toHaveLength(7);
    expect(summary.courseTimeline).toHaveLength(3);

    const val = summary.students.find((s) => s.studentEmail === 'valentina@demo.cl')!;
    const tom = summary.students.find((s) => s.studentEmail === 'tomas@demo.cl')!;
    expect(val.domainElo.pulse).toBeGreaterThan(1000);
    expect(val.domainElo.sight_reading).toBeGreaterThan(1000);
    expect(val.avgScorePct).toBe(85);
    expect(val.chileanGrade).toBe(5.9); // 4.0 + 3.0 * (0.25/0.40) = 5.875 -> 5.9 ROUND_HALF_UP
    expect(tom.domainElo.pulse).toBeLessThan(1000); // NO inflationary floor
    expect(tom.trend).toBe('down');
    expect(tom.chileanGrade).toBe(3.3); // 2.0 + 2.0 * (0.40/0.60) = 3.333... -> 3.3

    const csv = courseEloToCSV(summary);
    expect(csv).toContain('elo_pulse,elo_subdivision,elo_articulation,elo_dynamics,elo_intonation,elo_polyphony,elo_sight_reading');
    expect(csv).toContain('"5,9"');
    expect(csv).toContain('"3,3"');

    const spark = buildCourseEloSparklineSVG(summary.courseTimeline);
    expect(spark).toContain('<svg');
    expect(spark).toContain('<path d="M ');

    const html = buildGradebookSummaryHTML({
      course: { name: '8° Básico Música', academic_year: '2027', join_code: 'DEMO-2026', teacher_email: 'doc@edu.cl' },
      analytics: null,
      submissions,
      assignmentTitleById: new Map([['a1', 'L1-01'], ['a2', 'L-MEL-01']]),
      eloSummary: summary,
    });
    expect(html).toContain('Evolución ELO del curso (7 ejes · Escala 2,0–7,0 al 60%)');
    expect(html).toContain('Nota 4,8');
    expect(html).toContain('>5,9</td>');
    expect(html).toContain('>3,3</td>');
  });
});
