import type { DifficultyProfile } from '@rhythm-academy/judge-core';

/**
 * Frozen v3 relational contracts for RhythmAcademy Classroom Cloud.
 * Matches docs/CLASSROOM_CLOUD_SPEC.md and backend/apps-script/SchemaSetup.gs verbatim.
 */

export type AppRole = 'teacher' | 'student' | 'hybrid';

export type AssignmentRoleMode = 'practice' | 'assessment';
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

/**
 * Exact Google Sheets header order for all 6 relational tabs.
 */
export const SHEET_COLUMNS = {
  Courses: [
    'course_id',
    'name',
    'academic_year',
    'join_code',
    'teacher_email',
    'default_calibration_preset_json',
    'active',
    'created_at_iso',
  ],
  Units: [
    'unit_id',
    'course_id',
    'order_index',
    'title',
    'description',
    'visible',
  ],
  Assignments: [
    'assignment_id',
    'course_id',
    'unit_id',
    'title',
    'instructions',
    'pack_json',
    'role_mode',
    'locked_profile',
    'locked_tempo_pct',
    'max_attempts',
    'scoring_rule',
    'allow_listen_example',
    'allow_wait_mode',
    'allow_calibration_edit',
    'due_at_iso',
    'status',
  ],
  Students: [
    'student_id',
    'course_id',
    'email',
    'full_name',
    'registered_at_iso',
  ],
  Submissions: [
    'submission_id',
    'client_submission_uuid',
    'receipt_code',
    'hmac_signature',
    'assignment_id',
    'course_id',
    'unit_id',
    'student_email',
    'student_name',
    'attempt_number',
    'total_score',
    'centered_score',
    'mean_offset_ms',
    'std_dev_ms',
    'tendency',
    'structural_error_count',
    'pitch_accuracy_pct',
    'weakest_measures_json',
    'summary_json',
    'client_app_version',
    'server_timestamp_iso',
    'email_status',
  ],
  AuditLog: [
    'log_id',
    'actor_role',
    'actor_id',
    'action',
    'target_id',
    'timestamp_iso',
    'detail',
  ],
} as const;

export type SheetName = keyof typeof SHEET_COLUMNS;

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

export interface SubmissionPayload {
  client_submission_uuid: string;
  join_code: string;
  assignment_id: string;
  student_email: string;
  student_name: string;
  total_score: number;
  centered_score: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  tendency: SubmissionTendency;
  structural_error_count: number;
  pitch_accuracy_pct: number | null;
  weakest_measures: WeakMeasureSummary[];
  summary: Record<string, unknown>;
  client_app_version: string;
}

export interface SubmissionReceipt {
  submission_id: string;
  client_submission_uuid: string;
  receipt_code: string;
  hmac_signature: string;
  assignment_id: string;
  assignment_title: string;
  course_id: string;
  course_name: string;
  unit_id: string;
  student_email: string;
  student_name: string;
  attempt_number: number;
  max_attempts: number;
  total_score: number;
  centered_score: number;
  mean_offset_ms: number;
  std_dev_ms: number;
  tendency: SubmissionTendency;
  structural_error_count: number;
  pitch_accuracy_pct: number | null;
  weakest_measures: WeakMeasureSummary[];
  server_timestamp_iso: string;
  email_status: EmailDeliveryStatus;
  idempotent_replay: boolean;
}

export interface ReceiptVerificationResult {
  valid: boolean;
  found: boolean;
  tampered: boolean;
  receipt_code: string;
  student_initials: string | null;
  course_name: string | null;
  assignment_title: string | null;
  attempt_number: number | null;
  total_score: number | null;
  centered_score: number | null;
  tendency: SubmissionTendency | null;
  server_timestamp_iso: string | null;
  message: string;
}

export interface StudentAssignmentProgress {
  assignment_id: string;
  attempts_used: number;
  best_score: number | null;
  best_centered_score: number | null;
  latest_receipt_code: string | null;
  latest_server_timestamp_iso: string | null;
  latest_email_status: EmailDeliveryStatus | null;
  past_due: boolean;
}

export interface StudentCourseView {
  course: CourseRecord;
  student: StudentRecord;
  units: UnitRecord[];
  assignments: AssignmentRecord[];
  progress_by_assignment: Record<string, StudentAssignmentProgress>;
}

export interface SubmissionFilter {
  course_id?: string;
  unit_id?: string;
  assignment_id?: string;
  student_email?: string;
  receipt_code?: string;
}

export interface MeasureWeaknessAggregate {
  unrolled_measure: number;
  avg_accuracy_pct: number;
  occurrences: number;
}

export interface AssignmentAnalytics {
  assignment_id: string;
  unit_id: string;
  title: string;
  status: AssignmentStatus;
  submission_count: number;
  unique_students: number;
  submission_rate_pct: number;
  avg_total_score: number;
  avg_centered_score: number;
  avg_std_dev_ms: number;
  total_structural_errors: number;
  weakest_measures: MeasureWeaknessAggregate[];
}

export interface UnitAnalytics {
  unit_id: string;
  order_index: number;
  title: string;
  assignment_count: number;
  submission_count: number;
  avg_total_score: number;
  avg_centered_score: number;
}

export interface CourseAnalyticsResponse {
  course_id: string;
  course_name: string;
  enrolled_students: number;
  total_assignments: number;
  published_assignments: number;
  total_submissions: number;
  overall_submission_rate_pct: number;
  avg_total_score: number;
  avg_centered_score: number;
  weakest_measures: MeasureWeaknessAggregate[];
  by_unit: UnitAnalytics[];
  by_assignment: AssignmentAnalytics[];
  generated_at_iso: string;
}

export type OfflineQueueStatus = 'pending' | 'failed';

export interface OfflineQueuedSubmission {
  queue_id: string;
  client_submission_uuid: string;
  assignment_title: string;
  course_name: string;
  payload: SubmissionPayload;
  integrity_hash: string;
  queued_at_iso: string;
  retry_count: number;
  status: OfflineQueueStatus;
  last_error: string | null;
}

export interface RoleCapabilities {
  role: AppRole;
  canSwitchRole: boolean;
  canOpenTeacherDashboard: boolean;
  canUploadFreeScore: boolean;
  canUsePackBuilder: boolean;
  canUseProjectorMode: boolean;
  canEditTeacherPin: boolean;
  canEditCalibration: boolean;
  canListenExample: boolean;
  canUseWaitMode: boolean;
  canChangeProfile: boolean;
  canChangeSpeed: boolean;
  canToggleTwoHand: boolean;
  canToggleMelodic: boolean;
  canToggleDynamics: boolean;
  canUseLoop: boolean;
  canUseMuteBars: boolean;
  canUseSubdivision: boolean;
  canExportRawFiles: boolean;
}

export interface IClassroomBackend {
  readonly mode: 'apps-script' | 'local-mock';
  joinCourse(params: {
    joinCode: string;
    studentEmail: string;
    studentName: string;
  }): Promise<StudentCourseView>;
  submitAttempt(payload: SubmissionPayload): Promise<SubmissionReceipt>;
  verifyReceipt(receiptCode: string): Promise<ReceiptVerificationResult>;
  listCourses(apiKey: string): Promise<CourseRecord[]>;
  upsertCourse(
    apiKey: string,
    course: Partial<CourseRecord> & Pick<CourseRecord, 'name' | 'academic_year' | 'teacher_email'>
  ): Promise<CourseRecord>;
  listUnits(apiKey: string, courseId: string): Promise<UnitRecord[]>;
  upsertUnit(
    apiKey: string,
    unit: Partial<UnitRecord> & Pick<UnitRecord, 'course_id' | 'title'>
  ): Promise<UnitRecord>;
  listAssignments(apiKey: string, courseId: string): Promise<AssignmentRecord[]>;
  upsertAssignment(
    apiKey: string,
    assignment: Partial<AssignmentRecord> &
      Pick<AssignmentRecord, 'course_id' | 'unit_id' | 'title' | 'pack_json'>
  ): Promise<AssignmentRecord>;
  listSubmissions(
    apiKey: string,
    filter?: SubmissionFilter
  ): Promise<SubmissionRecord[]>;
  getCourseAnalytics(
    apiKey: string,
    courseId: string
  ): Promise<CourseAnalyticsResponse>;
  listAuditLog(apiKey: string, limit?: number): Promise<AuditLogRecord[]>;
}

export interface ClassroomHealthStatus {
  status: string;
  version: string;
  timestamp_iso: string;
  configured: boolean;
  hmac_configured?: boolean;
  teacher_key_configured?: boolean;
  sheets_ready?: boolean;
  missing_sheets?: string[];
  remaining_email_quota?: number | null;
}

export type DiagnosticCheckStatus = 'pass' | 'warn' | 'fail';

export interface EndpointDiagnosticCheck {
  id: string;
  label: string;
  status: DiagnosticCheckStatus;
  detail: string;
}

export interface EndpointDiagnosticReport {
  ok: boolean;
  mode: 'apps-script' | 'local-mock';
  url: string;
  latencyMs: number;
  summary: string;
  checks: EndpointDiagnosticCheck[];
  health?: ClassroomHealthStatus;
  coursesCount?: number;
}
