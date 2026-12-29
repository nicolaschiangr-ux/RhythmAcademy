-- RhythmAcademy Classroom Cloud — D1 (SQLite) Normalized Schema v3.0 / v4 adapter
-- Equivalent to docs/CLASSROOM_CLOUD_SPEC.md (6 normalized tables).
-- Note: assignments stores `pack_r2_key` pointing to R2 object storage so SQLite rows
-- stay compact and well inside Cloudflare D1 Free Tier limits.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS courses (
  course_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  join_code TEXT NOT NULL UNIQUE,
  teacher_email TEXT NOT NULL,
  default_calibration_preset_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at_iso TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS units (
  unit_id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  FOREIGN KEY (course_id) REFERENCES courses(course_id)
);

CREATE TABLE IF NOT EXISTS assignments (
  assignment_id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  pack_json TEXT NOT NULL DEFAULT '',
  pack_r2_key TEXT,
  role_mode TEXT NOT NULL CHECK (role_mode IN ('practice', 'assessment')),
  locked_profile TEXT NOT NULL CHECK (locked_profile IN ('Estudiante', 'Académico', 'Conservatorio')),
  locked_tempo_pct INTEGER NOT NULL CHECK (locked_tempo_pct >= 40 AND locked_tempo_pct <= 120),
  max_attempts INTEGER NOT NULL CHECK (max_attempts >= 1),
  scoring_rule TEXT NOT NULL CHECK (scoring_rule IN ('single', 'best_of_n')),
  allow_listen_example INTEGER NOT NULL DEFAULT 0 CHECK (allow_listen_example IN (0, 1)),
  allow_wait_mode INTEGER NOT NULL DEFAULT 0 CHECK (allow_wait_mode IN (0, 1)),
  allow_calibration_edit INTEGER NOT NULL DEFAULT 1 CHECK (allow_calibration_edit IN (0, 1)),
  due_at_iso TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
  FOREIGN KEY (course_id) REFERENCES courses(course_id),
  FOREIGN KEY (unit_id) REFERENCES units(unit_id)
);

CREATE TABLE IF NOT EXISTS students (
  student_id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  registered_at_iso TEXT NOT NULL,
  UNIQUE (course_id, email),
  FOREIGN KEY (course_id) REFERENCES courses(course_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  submission_id TEXT PRIMARY KEY,
  client_submission_uuid TEXT NOT NULL UNIQUE,
  receipt_code TEXT NOT NULL UNIQUE,
  hmac_signature TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  student_email TEXT NOT NULL,
  student_name TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  total_score REAL NOT NULL,
  centered_score REAL NOT NULL,
  mean_offset_ms REAL NOT NULL,
  std_dev_ms REAL NOT NULL,
  tendency TEXT NOT NULL CHECK (tendency IN ('rushing', 'dragging', 'balanced')),
  structural_error_count INTEGER NOT NULL DEFAULT 0 CHECK (structural_error_count >= 0),
  pitch_accuracy_pct REAL,
  weakest_measures_json TEXT NOT NULL DEFAULT '[]',
  summary_json TEXT NOT NULL DEFAULT '{}',
  client_app_version TEXT NOT NULL DEFAULT '3.0.0',
  server_timestamp_iso TEXT NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('sent', 'failed', 'skipped')),
  FOREIGN KEY (assignment_id) REFERENCES assignments(assignment_id),
  FOREIGN KEY (course_id) REFERENCES courses(course_id),
  FOREIGN KEY (unit_id) REFERENCES units(unit_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  log_id TEXT PRIMARY KEY,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('teacher', 'student', 'system')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  timestamp_iso TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

-- Explicit indexes to avoid full table scans and protect D1 Free Tier 5M reads/day quota.
CREATE UNIQUE INDEX IF NOT EXISTS idx_courses_join_code
  ON courses(join_code);

CREATE INDEX IF NOT EXISTS idx_units_course_order
  ON units(course_id, order_index);

CREATE INDEX IF NOT EXISTS idx_assignments_course_unit
  ON assignments(course_id, unit_id);

CREATE INDEX IF NOT EXISTS idx_assignments_course_assignment
  ON assignments(course_id, assignment_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_course_email
  ON students(course_id, email);

CREATE INDEX IF NOT EXISTS idx_submissions_course_assignment
  ON submissions(course_id, assignment_id);

CREATE INDEX IF NOT EXISTS idx_submissions_student_email
  ON submissions(student_email);

CREATE INDEX IF NOT EXISTS idx_submissions_course_assignment_student
  ON submissions(course_id, assignment_id, student_email);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_receipt_code
  ON submissions(receipt_code);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_client_uuid
  ON submissions(client_submission_uuid);

CREATE INDEX IF NOT EXISTS idx_submissions_course_timestamp
  ON submissions(course_id, server_timestamp_iso DESC);

CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp
  ON audit_log(timestamp_iso DESC);
