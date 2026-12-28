# RhythmAcademy Classroom Cloud — Frozen Specification v3.0

Este documento congela el modelo de datos relacional v3, el protocolo criptográfico de certificación HMAC-SHA256, el contrato HTTP de Google Apps Script, la interfaz desacoplada `IClassroomBackend` y la propiedad exclusiva de archivos del equipo de desarrollo.

## 1. Modelo relacional normalizado (6 hojas en un único Google Sheet)

Todas las hojas viven en el mismo Spreadsheet y preservan exactamente el orden de columnas definido en `SHEET_COLUMNS` (`src/contracts/classroomTypes.ts`) y `SCHEMA_SHEETS` (`backend/apps-script/SchemaSetup.gs`).

### `Courses`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `course_id` | string (PK) | Identificador estable (ej. `crs_...`) |
| `name` | string | Nombre del curso |
| `academic_year` | string | Año académico (ej. `2026`) |
| `join_code` | string (UNIQUE) | Código corto de ingreso en mayúsculas (ej. `DEMO-2026`) |
| `teacher_email` | string | Correo institucional del docente |
| `default_calibration_preset_json` | string (JSON) | Preset de calibración por defecto |
| `active` | boolean | `true` / `false` |
| `created_at_iso` | string (ISO 8601) | Fecha de creación |

### `Units`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `unit_id` | string (PK) | Identificador estable (ej. `unit_...`) |
| `course_id` | string (FK -> `Courses.course_id`) | Curso propietario |
| `order_index` | number | Orden pedagógico ascendente (`1, 2, 3...`) |
| `title` | string | Título de la unidad |
| `description` | string | Descripción breve |
| `visible` | boolean | Visibilidad para estudiantes |

### `Assignments`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `assignment_id` | string (PK) | Identificador estable (ej. `asg_...`) |
| `course_id` | string (FK -> `Courses.course_id`) | Curso propietario |
| `unit_id` | string (FK -> `Units.unit_id`) | Unidad pedagógica |
| `title` | string | Título de la evaluación o práctica |
| `instructions` | string | Instrucciones al estudiante |
| `pack_json` | string (JSON) | Paquete `.rhythmpack v1.0` inline |
| `role_mode` | enum | `practice` \| `assessment` |
| `locked_profile` | enum | `Estudiante` \| `Académico` \| `Conservatorio` |
| `locked_tempo_pct` | number | `40` – `120` |
| `max_attempts` | number | Entero `>= 1` |
| `scoring_rule` | enum | `single` \| `best_of_n` |
| `allow_listen_example` | boolean | Permite escuchar síntesis de referencia |
| `allow_wait_mode` | boolean | Permite modo paso a paso |
| `allow_calibration_edit` | boolean | Permite editar calibración |
| `due_at_iso` | string \| empty | Fecha límite ISO 8601 opcional |
| `status` | enum | `draft` \| `published` \| `closed` |

### `Students`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `student_id` | string (PK) | Identificador estable (ej. `stu_...`) |
| `course_id` | string (FK -> `Courses.course_id`) | Curso inscrito |
| `email` | string | Correo normalizado en minúsculas |
| `full_name` | string | Nombre completo |
| `registered_at_iso` | string (ISO 8601) | Fecha de registro |

### `Submissions`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `submission_id` | string (PK) | Identificador estable (ej. `sub_...`) |
| `client_submission_uuid` | string (UNIQUE) | Clave de idempotencia generada por cliente |
| `receipt_code` | string (UNIQUE) | Código verificable `RA-YYYY-XXXX-XXXX` |
| `hmac_signature` | string | HMAC-SHA256 hex en minúsculas (64 chars) |
| `assignment_id` | string (FK -> `Assignments.assignment_id`) | Asignación |
| `course_id` | string (FK -> `Courses.course_id`) | Curso |
| `unit_id` | string (FK -> `Units.unit_id`) | Unidad |
| `student_email` | string | Correo en minúsculas |
| `student_name` | string | Nombre completo |
| `attempt_number` | number | Número secuencial real asignado por servidor (`1..max_attempts`) |
| `total_score` | number | Puntaje absoluto `0..100` |
| `centered_score` | number | Precisión centrada `0..100` |
| `mean_offset_ms` | number | Desvío medio en ms (con signo) |
| `std_dev_ms` | number | Desviación estándar en ms |
| `tendency` | enum | `rushing` \| `dragging` \| `balanced` |
| `structural_error_count` | number | Cantidad de errores estructurales |
| `pitch_accuracy_pct` | number \| empty | Precisión tonal % o vacío si es solo rítmico |
| `weakest_measures_json` | string (JSON) | Array de `WeakMeasureSummary` |
| `summary_json` | string (JSON) | Resumen pedagógico compacto |
| `client_app_version` | string | Versión de cliente (ej. `3.0.0`) |
| `server_timestamp_iso` | string (ISO 8601) | Sello de tiempo autoritativo del servidor |
| `email_status` | enum | `sent` \| `failed` \| `skipped` |

### `AuditLog`
| Columna | Tipo | Descripción / Restricción |
| :--- | :--- | :--- |
| `log_id` | string (PK) | Identificador estable (ej. `log_...`) |
| `actor_role` | enum | `teacher` \| `student` \| `system` |
| `actor_id` | string | Email, ID o `system` |
| `action` | string | Acción ejecutada (ej. `setup_database`, `submit`, `upsert_course`) |
| `target_id` | string | ID del recurso afectado |
| `timestamp_iso` | string (ISO 8601) | Sello temporal |
| `detail` | string | Detalle legible |

---

## 2. Protocolo criptográfico de recibos verificables (`RA-YYYY-XXXX-XXXX`)

Tanto el backend en Google Apps Script (`CryptoReceipt.gs`) como la implementación local/tests (`src/classroom/receiptCrypto.ts`) DEBEN producir resultados byte-a-byte idénticos.

- **Alfabeto sin ambigüedad:** `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (32 caracteres; sin `I`, `O`, `0`, `1`).
- **Payload canónico HMAC:**
  ```text
  v3|{submission_id}|{assignment_id}|{course_id}|{student_email.trim().toLowerCase()}|{attempt_number}|{Number(total_score).toFixed(2)}|{Number(centered_score).toFixed(2)}|{server_timestamp_iso}
  ```
- **Firma:** `hmac_signature = HMAC_SHA256(payload, HMAC_SECRET)` en hexadecimal minúscula (64 caracteres).
- **Código verificable:**
  - `YYYY` = año UTC de 4 dígitos extraído de `server_timestamp_iso` (primeros 4 chars si es ISO válido).
  - Tomar los primeros 8 bytes de `hmac_signature` (pares hex `0..15`), calcular `RECEIPT_ALPHABET[byte % 32]` para cada uno.
  - Formatear como `RA-{YYYY}-{chars[0..3]}-{chars[4..7]}`.
- **Comparación en tiempo constante:** usar `constantTimeEqual` para validar tanto `TEACHER_API_KEY` como `hmac_signature`.
- **Privacidad en verificación pública (`verify`):** nunca exponer `student_email`, ni datos de otros estudiantes. Devolver únicamente iniciales (`"M. G."`) vía `maskStudentInitials`.

---

## 3. Contrato HTTP de Google Apps Script (sin preflight CORS)

Google Apps Script no soporta peticiones `OPTIONS` de preflight CORS. Por lo tanto:
- **Todas las peticiones `POST`** se envían con `Content-Type: text/plain;charset=utf-8` y cuerpo JSON serializado.
- **`GET`** soporta:
  - `?action=health`
  - `?action=verify&code=RA-YYYY-XXXX-XXXX` (público)
  - `?action=course_analytics&course_id=...&api_key=...` (docente)
  - `?action=list_courses&api_key=...` (docente)
  - `?action=list_units&course_id=...&api_key=...` (docente)
  - `?action=list_assignments&course_id=...&api_key=...` (docente)
  - `?action=list_submissions&course_id=...&unit_id=...&assignment_id=...&api_key=...` (docente)
  - `?action=list_audit_log&limit=100&api_key=...` (docente)
- **`POST`** enruta según `body.action`:
  - Público / estudiante (validado por `join_code` + `student_email`): `join_course`, `submit`, `verify`.
  - Docente (validado por `body.api_key` contra `TEACHER_API_KEY` en `PropertiesService`): `list_courses`, `upsert_course`, `list_units`, `upsert_unit`, `list_assignments`, `upsert_assignment`, `list_submissions`, `course_analytics`, `list_audit_log`.
- **Concurrencia:** todas las escrituras (`submit`, `join_course`, `upsert_*`) deben adquirir `LockService.getScriptLock().waitLock(15000)` y liberarlo en `finally`.
- **Respuesta JSON unificada:**
  - Éxito: `{ ok: true, data: ... }`
  - Error: `{ ok: false, error: { code: ClassroomBackendErrorCode, message: string } }`

### Códigos de error congelados (`ClassroomBackendErrorCode`)
- `UNAUTHORIZED`
- `INVALID_JOIN_CODE`
- `COURSE_INACTIVE`
- `ASSIGNMENT_NOT_FOUND`
- `ASSIGNMENT_CLOSED`
- `ASSIGNMENT_PAST_DUE`
- `MAX_ATTEMPTS_EXCEEDED`
- `INVALID_PAYLOAD`
- `RECEIPT_NOT_FOUND`
- `SERVER_MISCONFIGURED`
- `NETWORK_ERROR`
- `INTERNAL_ERROR`

---

## 4. Interfaz desacoplada `IClassroomBackend`

Definida en `src/contracts/classroomTypes.ts` para permitir migración futura a Supabase sin reescribir la UI:
- `joinCourse(params: { joinCode: string; studentEmail: string; studentName: string }): Promise<StudentCourseView>`
- `submitAttempt(payload: SubmissionPayload): Promise<SubmissionReceipt>`
- `verifyReceipt(receiptCode: string): Promise<ReceiptVerificationResult>`
- `listCourses(apiKey: string): Promise<CourseRecord[]>`
- `upsertCourse(apiKey: string, course: Partial<CourseRecord> & Pick<CourseRecord, 'name' | 'academic_year' | 'teacher_email'>): Promise<CourseRecord>`
- `listUnits(apiKey: string, courseId: string): Promise<UnitRecord[]>`
- `upsertUnit(apiKey: string, unit: Partial<UnitRecord> & Pick<UnitRecord, 'course_id' | 'title'>): Promise<UnitRecord>`
- `listAssignments(apiKey: string, courseId: string): Promise<AssignmentRecord[]>`
- `upsertAssignment(apiKey: string, assignment: Partial<AssignmentRecord> & Pick<AssignmentRecord, 'course_id' | 'unit_id' | 'title' | 'pack_json'>): Promise<AssignmentRecord>`
- `listSubmissions(apiKey: string, filter?: SubmissionFilter): Promise<SubmissionRecord[]>`
- `getCourseAnalytics(apiKey: string, courseId: string): Promise<CourseAnalyticsResponse>`
- `listAuditLog(apiKey: string, limit?: number): Promise<AuditLogRecord[]>`

---

## 5. Propiedad exclusiva de archivos (Fase 3 Swarm)

| Worker | Archivos exclusivos |
| :--- | :--- |
| `apps-script` | `backend/apps-script/{SchemaSetup.gs,CryptoReceipt.gs,EmailTemplates.gs,Code.gs,README_DEPLOY.md}` |
| `cloud-client` | `src/classroom/{roleConfig.ts,receiptCrypto.ts,backendClient.ts,syncQueue.ts,storage.ts,exporters.ts}` |
| `ui-student-teacher` | `src/components/{StudentPortal.tsx,CertificationModal.tsx,TeacherDashboard.tsx,CalibrationModal.tsx,ReportView.tsx}`, `src/styles.css` |
| `devops-docs` | `scripts/build-role.mjs`, `vite.config.ts`, `package.json`, `src/engine/AudioBridge.ts` (solo URL de worklet), `.github/workflows/{deploy-pages.yml,release-desktop.yml}`, `docs/DEPLOY_CLASSROOM_GUIDE.md` |
| `coordinator` | `docs/CLASSROOM_CLOUD_SPEC.md`, `src/contracts/classroomTypes.ts`, `src/vite-env.d.ts`, `src/App.tsx`, `docs/ROADMAP.md` |
| `qa-verifier` | `tests/v3-classroom-cloud.test.ts` |

### Reglas inviolables durante Fase 3
- **PROHIBIDO** usar `setInterval(` en `packages/`, `src/` o `public/` (la cola offline usa eventos `online` / `visibilitychange` y botón explícito).
- **PROHIBIDO** romper cualquiera de los `34/34` tests TS o `22/22` tests Rust existentes.
- Mantener estética editorial de alto contraste blanco/negro + `#15803D` / `#B45309` / `#B91C1C`.
