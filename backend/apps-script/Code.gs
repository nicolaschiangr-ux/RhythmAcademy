/**
 * RhythmAcademy Classroom Cloud v3.0 — Google Apps Script HTTP Router
 *
 * Implements the frozen HTTP JSON contract defined in docs/CLASSROOM_CLOUD_SPEC.md.
 * POST requests arrive as `Content-Type: text/plain;charset=utf-8` to avoid
 * CORS OPTIONS preflight failures on Google Apps Script Web Apps.
 */

const APP_VERSION_SERVER = '3.0.0';
const VALID_ROLE_MODES = ['practice', 'assessment'];
const VALID_PROFILES = ['Estudiante', 'Académico', 'Conservatorio'];
const VALID_SCORING_RULES = ['single', 'best_of_n'];
const VALID_ASSIGNMENT_STATUSES = ['draft', 'published', 'closed'];
const VALID_TENDENCIES = ['rushing', 'dragging', 'balanced'];

/**
 * Typed backend error carrying a frozen ClassroomBackendErrorCode.
 */
class ApiError_ extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * HTTP GET handler.
 *
 * Supported actions:
 * - health
 * - verify (public)
 * - course_analytics (teacher)
 * - list_courses (teacher)
 * - list_units (teacher)
 * - list_assignments (teacher)
 * - list_submissions (teacher)
 * - list_audit_log (teacher)
 *
 * @param {GoogleAppsScript.Events.DoGet} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doGet(e) {
  try {
    const params = e && e.parameter ? e.parameter : {};
    const action = String(params.action || 'health').trim();

    switch (action) {
      case 'health':
        return ok_(handleHealth_());
      case 'verify':
        return ok_(handleVerify_(params.code || params.receipt_code || ''));
      case 'list_courses':
        requireTeacherAuth_(params.api_key);
        return ok_(handleListCourses_());
      case 'list_units':
        requireTeacherAuth_(params.api_key);
        return ok_(handleListUnits_(params.course_id));
      case 'list_assignments':
        requireTeacherAuth_(params.api_key);
        return ok_(handleListAssignments_(params.course_id));
      case 'list_submissions':
        requireTeacherAuth_(params.api_key);
        return ok_(
          handleListSubmissions_({
            course_id: params.course_id,
            unit_id: params.unit_id,
            assignment_id: params.assignment_id,
            student_email: params.student_email,
            receipt_code: params.receipt_code,
          })
        );
      case 'course_analytics':
        requireTeacherAuth_(params.api_key);
        return ok_(handleCourseAnalytics_(params.course_id));
      case 'list_audit_log':
        requireTeacherAuth_(params.api_key);
        return ok_(handleListAuditLog_(params.limit));
      default:
        throw new ApiError_('INVALID_PAYLOAD', 'Acción GET no soportada: ' + action);
    }
  } catch (err) {
    return handleError_(err);
  }
}

/**
 * HTTP POST handler. Parses JSON from e.postData.contents (supports text/plain).
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody.trim()) {
      throw new ApiError_('INVALID_PAYLOAD', 'El cuerpo de la petición POST está vacío.');
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch (_parseErr) {
      throw new ApiError_('INVALID_PAYLOAD', 'El cuerpo de la petición no es JSON válido.');
    }

    if (!body || typeof body !== 'object') {
      throw new ApiError_('INVALID_PAYLOAD', 'Se esperaba un objeto JSON.');
    }

    const action = String(body.action || '').trim();
    if (!action) {
      throw new ApiError_('INVALID_PAYLOAD', 'Falta el campo obligatorio "action".');
    }

    switch (action) {
      case 'health':
        return ok_(handleHealth_());
      case 'join_course':
        return ok_(withScriptLock_(function () { return handleJoinCourse_(body); }));
      case 'submit':
        return ok_(withScriptLock_(function () { return handleSubmit_(body); }));
      case 'verify':
        return ok_(handleVerify_(body.receipt_code || body.code || ''));
      case 'list_courses':
        requireTeacherAuth_(body.api_key);
        return ok_(handleListCourses_());
      case 'upsert_course':
        requireTeacherAuth_(body.api_key);
        return ok_(withScriptLock_(function () { return handleUpsertCourse_(body); }));
      case 'list_units':
        requireTeacherAuth_(body.api_key);
        return ok_(handleListUnits_(body.course_id));
      case 'upsert_unit':
        requireTeacherAuth_(body.api_key);
        return ok_(withScriptLock_(function () { return handleUpsertUnit_(body); }));
      case 'list_assignments':
        requireTeacherAuth_(body.api_key);
        return ok_(handleListAssignments_(body.course_id));
      case 'upsert_assignment':
        requireTeacherAuth_(body.api_key);
        return ok_(withScriptLock_(function () { return handleUpsertAssignment_(body); }));
      case 'list_submissions':
        requireTeacherAuth_(body.api_key);
        {
          const subFilter = body.filter && typeof body.filter === 'object' ? body.filter : body;
          return ok_(
            handleListSubmissions_({
              course_id: subFilter.course_id !== undefined ? subFilter.course_id : body.course_id,
              unit_id: subFilter.unit_id !== undefined ? subFilter.unit_id : body.unit_id,
              assignment_id:
                subFilter.assignment_id !== undefined
                  ? subFilter.assignment_id
                  : body.assignment_id,
              student_email:
                subFilter.student_email !== undefined
                  ? subFilter.student_email
                  : body.student_email,
              receipt_code:
                subFilter.receipt_code !== undefined
                  ? subFilter.receipt_code
                  : body.receipt_code,
            })
          );
        }
      case 'course_analytics':
        requireTeacherAuth_(body.api_key);
        return ok_(handleCourseAnalytics_(body.course_id));
      case 'list_audit_log':
        requireTeacherAuth_(body.api_key);
        return ok_(handleListAuditLog_(body.limit));
      default:
        throw new ApiError_('INVALID_PAYLOAD', 'Acción POST no soportada: ' + action);
    }
  } catch (err) {
    return handleError_(err);
  }
}

/* -------------------------------------------------------------------------- */
/*                                  Handlers                                  */
/* -------------------------------------------------------------------------- */

function handleHealth_() {
  const props = PropertiesService.getScriptProperties();
  const hasHmac = Boolean(String(props.getProperty('HMAC_SECRET') || '').trim());
  const hasTeacherKey = Boolean(String(props.getProperty('TEACHER_API_KEY') || '').trim());

  const requiredSheets =
    typeof SCHEMA_SHEETS === 'object' && SCHEMA_SHEETS ? Object.keys(SCHEMA_SHEETS) : [];
  const missingSheets = [];
  let sheetsReady = false;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) {
      for (let i = 0; i < requiredSheets.length; i += 1) {
        if (!ss.getSheetByName(requiredSheets[i])) {
          missingSheets.push(requiredSheets[i]);
        }
      }
      sheetsReady = missingSheets.length === 0;
    } else {
      for (let i = 0; i < requiredSheets.length; i += 1) {
        missingSheets.push(requiredSheets[i]);
      }
    }
  } catch (_sheetErr) {
    sheetsReady = false;
  }

  let remainingEmailQuota = null;
  try {
    remainingEmailQuota = MailApp.getRemainingDailyQuota();
  } catch (_quotaErr) {
    remainingEmailQuota = null;
  }

  return {
    status: 'ok',
    version: APP_VERSION_SERVER,
    timestamp_iso: new Date().toISOString(),
    configured: hasHmac && hasTeacherKey,
    hmac_configured: hasHmac,
    teacher_key_configured: hasTeacherKey,
    sheets_ready: sheetsReady,
    missing_sheets: missingSheets,
    remaining_email_quota: remainingEmailQuota,
  };
}

function handleJoinCourse_(body) {
  const joinCode = normalizeJoinCode_(body.join_code);
  const studentEmail = normalizeEmail_(body.student_email);
  const studentName = String(body.student_name || '').trim();

  if (!joinCode) {
    throw new ApiError_('INVALID_JOIN_CODE', 'Debe ingresar un código de curso válido.');
  }
  if (!isValidEmail_(studentEmail)) {
    throw new ApiError_('INVALID_PAYLOAD', 'Debe ingresar un correo electrónico válido.');
  }
  if (!studentName) {
    throw new ApiError_('INVALID_PAYLOAD', 'Debe ingresar su nombre completo.');
  }

  const course = findCourseByJoinCode_(joinCode);
  if (!course) {
    throw new ApiError_('INVALID_JOIN_CODE', 'No existe ningún curso con el código ' + joinCode + '.');
  }
  if (!course.active) {
    throw new ApiError_('COURSE_INACTIVE', 'El curso "' + course.name + '" no está activo.');
  }

  const nowIso = new Date().toISOString();
  const student = upsertStudent_(course.course_id, studentEmail, studentName, nowIso);

  const visibleUnits = readTable_('Units')
    .filter(function (entry) {
      return entry.record.course_id === course.course_id && entry.record.visible === true;
    })
    .map(function (entry) {
      return entry.record;
    })
    .sort(function (a, b) {
      return a.order_index - b.order_index;
    });

  const visibleUnitMap = {};
  for (let i = 0; i < visibleUnits.length; i += 1) {
    visibleUnitMap[visibleUnits[i].unit_id] = true;
  }

  const assignments = readTable_('Assignments')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (a) {
      return (
        a.course_id === course.course_id &&
        visibleUnitMap[a.unit_id] === true &&
        (a.status === 'published' || a.status === 'closed')
      );
    });

  const studentSubmissions = readTable_('Submissions')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (s) {
      return s.course_id === course.course_id && normalizeEmail_(s.student_email) === studentEmail;
    });

  const progressByAssignment = {};
  for (let i = 0; i < assignments.length; i += 1) {
    const asg = assignments[i];
    const subs = studentSubmissions
      .filter(function (s) {
        return s.assignment_id === asg.assignment_id;
      })
      .sort(function (a, b) {
        if (a.attempt_number !== b.attempt_number) {
          return a.attempt_number - b.attempt_number;
        }
        return String(a.server_timestamp_iso).localeCompare(String(b.server_timestamp_iso));
      });

    let bestScore = null;
    let bestCenteredScore = null;
    for (let j = 0; j < subs.length; j += 1) {
      if (bestScore === null || subs[j].total_score > bestScore) {
        bestScore = subs[j].total_score;
      }
      if (bestCenteredScore === null || subs[j].centered_score > bestCenteredScore) {
        bestCenteredScore = subs[j].centered_score;
      }
    }

    const latest = subs.length > 0 ? subs[subs.length - 1] : null;
    progressByAssignment[asg.assignment_id] = {
      assignment_id: asg.assignment_id,
      attempts_used: subs.length,
      best_score: bestScore,
      best_centered_score: bestCenteredScore,
      latest_receipt_code: latest ? latest.receipt_code : null,
      latest_server_timestamp_iso: latest ? latest.server_timestamp_iso : null,
      latest_email_status: latest ? latest.email_status : null,
      past_due: isPastDue_(asg.due_at_iso, nowIso),
    };
  }

  return {
    course: course,
    student: student,
    units: visibleUnits,
    assignments: assignments,
    progress_by_assignment: progressByAssignment,
  };
}

function handleSubmit_(body) {
  const hmacSecret = getRequiredProperty_('HMAC_SECRET');

  const clientUuid = String(body.client_submission_uuid || '').trim();
  const joinCode = normalizeJoinCode_(body.join_code);
  const assignmentId = String(body.assignment_id || '').trim();
  const studentEmail = normalizeEmail_(body.student_email);
  const studentName = String(body.student_name || '').trim();
  const tendency = String(body.tendency || '').trim();

  if (!clientUuid) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta client_submission_uuid.');
  }
  if (!joinCode) {
    throw new ApiError_('INVALID_JOIN_CODE', 'Falta join_code.');
  }
  if (!assignmentId) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta assignment_id.');
  }
  if (!isValidEmail_(studentEmail)) {
    throw new ApiError_('INVALID_PAYLOAD', 'student_email inválido.');
  }
  if (!studentName) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta student_name.');
  }
  if (VALID_TENDENCIES.indexOf(tendency) === -1) {
    throw new ApiError_('INVALID_PAYLOAD', 'tendency debe ser rushing, dragging o balanced.');
  }

  const totalScore = requireFiniteNumber_(body.total_score, 'total_score');
  const centeredScore = requireFiniteNumber_(body.centered_score, 'centered_score');
  const meanOffsetMs = requireFiniteNumber_(body.mean_offset_ms, 'mean_offset_ms');
  const stdDevMs = requireFiniteNumber_(body.std_dev_ms, 'std_dev_ms');
  const structuralErrorCount = Math.max(
    0,
    Math.round(requireFiniteNumber_(body.structural_error_count, 'structural_error_count'))
  );
  const pitchAccuracyPct =
    body.pitch_accuracy_pct === null || body.pitch_accuracy_pct === undefined || body.pitch_accuracy_pct === ''
      ? null
      : requireFiniteNumber_(body.pitch_accuracy_pct, 'pitch_accuracy_pct');
  const weakestMeasures = Array.isArray(body.weakest_measures) ? body.weakest_measures : [];
  const summaryObj =
    body.summary && typeof body.summary === 'object' && !Array.isArray(body.summary)
      ? body.summary
      : {};
  const clientAppVersion = String(body.client_app_version || APP_VERSION_SERVER).trim() || APP_VERSION_SERVER;

  const course = findCourseByJoinCode_(joinCode);
  if (!course) {
    throw new ApiError_('INVALID_JOIN_CODE', 'No existe ningún curso con el código ' + joinCode + '.');
  }
  if (!course.active) {
    throw new ApiError_('COURSE_INACTIVE', 'El curso "' + course.name + '" está inactivo.');
  }

  const assignmentEntry = readTable_('Assignments').find(function (entry) {
    return entry.record.assignment_id === assignmentId && entry.record.course_id === course.course_id;
  });
  if (!assignmentEntry) {
    throw new ApiError_('ASSIGNMENT_NOT_FOUND', 'La asignación no existe en este curso.');
  }
  const assignment = assignmentEntry.record;

  const allSubmissions = readTable_('Submissions').map(function (entry) {
    return entry.record;
  });

  // Idempotency check BEFORE deadline/attempt guards so retried confirmed submissions return cleanly.
  const existingByUuid = allSubmissions.find(function (s) {
    return s.client_submission_uuid === clientUuid;
  });
  if (existingByUuid) {
    if (
      existingByUuid.course_id !== course.course_id ||
      existingByUuid.assignment_id !== assignment.assignment_id ||
      normalizeEmail_(existingByUuid.student_email) !== studentEmail
    ) {
      throw new ApiError_(
        'INVALID_PAYLOAD',
        'client_submission_uuid ya fue utilizado con otra entrega.'
      );
    }
    return buildReceiptFromRecord_(existingByUuid, assignment, course, true);
  }

  if (assignment.status === 'closed') {
    throw new ApiError_('ASSIGNMENT_CLOSED', 'Esta asignación está cerrada y no acepta nuevas entregas.');
  }
  if (assignment.status !== 'published') {
    throw new ApiError_('ASSIGNMENT_NOT_FOUND', 'La asignación no está publicada.');
  }

  const nowIso = new Date().toISOString();
  if (isPastDue_(assignment.due_at_iso, nowIso)) {
    throw new ApiError_(
      'ASSIGNMENT_PAST_DUE',
      'La fecha límite de entrega venció el ' + assignment.due_at_iso + '.'
    );
  }

  const priorAttempts = allSubmissions.filter(function (s) {
    return (
      s.course_id === course.course_id &&
      s.assignment_id === assignment.assignment_id &&
      normalizeEmail_(s.student_email) === studentEmail
    );
  });

  if (priorAttempts.length >= assignment.max_attempts) {
    throw new ApiError_(
      'MAX_ATTEMPTS_EXCEEDED',
      'Se alcanzó el máximo de ' + assignment.max_attempts + ' intentos permitidos.'
    );
  }

  let maxAttemptNum = 0;
  for (let i = 0; i < priorAttempts.length; i += 1) {
    if (priorAttempts[i].attempt_number > maxAttemptNum) {
      maxAttemptNum = priorAttempts[i].attempt_number;
    }
  }
  const attemptNumber = Math.max(priorAttempts.length, maxAttemptNum) + 1;

  upsertStudent_(course.course_id, studentEmail, studentName, nowIso);

  const submissionId = makeId_('sub');
  const canonicalPayload = buildCanonicalReceiptPayload_({
    submission_id: submissionId,
    assignment_id: assignment.assignment_id,
    course_id: course.course_id,
    student_email: studentEmail,
    attempt_number: attemptNumber,
    total_score: totalScore,
    centered_score: centeredScore,
    server_timestamp_iso: nowIso,
  });
  const hmacSignature = computeHmacHex_(canonicalPayload, hmacSecret);
  const receiptCode = generateReceiptCode_(hmacSignature, nowIso);

  const emailStatus = sendVerificationEmail_({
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
    tendency: tendency,
    structural_error_count: structuralErrorCount,
    pitch_accuracy_pct: pitchAccuracyPct,
    weakest_measures: weakestMeasures,
    server_timestamp_iso: nowIso,
  });

  const record = {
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
    total_score: Number(totalScore.toFixed(2)),
    centered_score: Number(centeredScore.toFixed(2)),
    mean_offset_ms: Number(meanOffsetMs.toFixed(2)),
    std_dev_ms: Number(stdDevMs.toFixed(2)),
    tendency: tendency,
    structural_error_count: structuralErrorCount,
    pitch_accuracy_pct: pitchAccuracyPct === null ? null : Number(pitchAccuracyPct.toFixed(2)),
    weakest_measures_json: JSON.stringify(weakestMeasures),
    summary_json: JSON.stringify(summaryObj),
    client_app_version: clientAppVersion,
    server_timestamp_iso: nowIso,
    email_status: emailStatus,
  };

  appendRecord_('Submissions', record);
  appendAuditLog_(
    'student',
    studentEmail,
    'submit',
    submissionId,
    'Entrega ' +
      receiptCode +
      ' para "' +
      assignment.title +
      '" (intento ' +
      attemptNumber +
      '/' +
      assignment.max_attempts +
      ', puntaje ' +
      record.total_score.toFixed(2) +
      '%, email=' +
      emailStatus +
      ')'
  );

  return buildReceiptFromRecord_(record, assignment, course, false);
}

function handleVerify_(rawCode) {
  const hmacSecret = getRequiredProperty_('HMAC_SECRET');
  const receiptCode = String(rawCode || '').trim().toUpperCase();

  if (!receiptCode) {
    throw new ApiError_('INVALID_PAYLOAD', 'Debe proporcionar un código de verificación.');
  }

  const entry = readTable_('Submissions').find(function (row) {
    return String(row.record.receipt_code || '').trim().toUpperCase() === receiptCode;
  });

  if (!entry) {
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
      message: 'No se encontró ningún comprobante con el código indicado.',
    };
  }

  const sub = entry.record;
  const sigValid = verifySubmissionSignature_(sub, hmacSecret);
  const courseEntry = readTable_('Courses').find(function (c) {
    return c.record.course_id === sub.course_id;
  });
  const assignmentEntry = readTable_('Assignments').find(function (a) {
    return a.record.assignment_id === sub.assignment_id;
  });

  return {
    valid: sigValid,
    found: true,
    tampered: !sigValid,
    receipt_code: sub.receipt_code,
    student_initials: maskStudentInitials_(sub.student_name),
    course_name: courseEntry ? courseEntry.record.name : null,
    assignment_title: assignmentEntry ? assignmentEntry.record.title : null,
    attempt_number: sub.attempt_number,
    total_score: sub.total_score,
    centered_score: sub.centered_score,
    tendency: sub.tendency,
    server_timestamp_iso: sub.server_timestamp_iso,
    message: sigValid
      ? 'Comprobante auténtico verificado criptográficamente (HMAC-SHA256).'
      : 'ALERTA DE INTEGRIDAD: La firma criptográfica no coincide con los datos almacenados.',
  };
}

function handleListCourses_() {
  return readTable_('Courses')
    .map(function (entry) {
      return entry.record;
    })
    .sort(function (a, b) {
      return String(b.created_at_iso).localeCompare(String(a.created_at_iso));
    });
}

function handleUpsertCourse_(body) {
  const input = body.course && typeof body.course === 'object' ? body.course : body;
  const name = String(input.name || '').trim();
  const academicYear = String(input.academic_year || '').trim();
  const teacherEmail = normalizeEmail_(input.teacher_email);

  if (!name) {
    throw new ApiError_('INVALID_PAYLOAD', 'El nombre del curso es obligatorio.');
  }
  if (!academicYear) {
    throw new ApiError_('INVALID_PAYLOAD', 'El año académico es obligatorio.');
  }
  if (!isValidEmail_(teacherEmail)) {
    throw new ApiError_('INVALID_PAYLOAD', 'teacher_email debe ser un correo válido.');
  }

  const rows = readTable_('Courses');
  const requestedId = String(input.course_id || '').trim();
  const existing = requestedId
    ? rows.find(function (entry) {
        return entry.record.course_id === requestedId;
      })
    : null;

  let joinCode = input.join_code ? normalizeJoinCode_(input.join_code) : '';
  if (!joinCode) {
    joinCode = existing ? existing.record.join_code : generateUniqueJoinCode_(academicYear, rows);
  }

  const joinCollision = rows.find(function (entry) {
    return (
      normalizeJoinCode_(entry.record.join_code) === joinCode &&
      (!existing || entry.record.course_id !== existing.record.course_id)
    );
  });
  if (joinCollision) {
    throw new ApiError_('INVALID_PAYLOAD', 'El código de curso ' + joinCode + ' ya está en uso.');
  }

  const presetJson =
    typeof input.default_calibration_preset_json === 'string'
      ? input.default_calibration_preset_json
      : existing
        ? existing.record.default_calibration_preset_json
        : '{}';

  const record = {
    course_id: existing ? existing.record.course_id : requestedId || makeId_('crs'),
    name: name,
    academic_year: academicYear,
    join_code: joinCode,
    teacher_email: teacherEmail,
    default_calibration_preset_json: presetJson,
    active: input.active !== undefined ? toBool_(input.active, true) : existing ? existing.record.active : true,
    created_at_iso: existing ? existing.record.created_at_iso : new Date().toISOString(),
  };

  if (existing) {
    updateRecordByRowIndex_('Courses', existing.rowIndex, record);
  } else {
    appendRecord_('Courses', record);
  }

  appendAuditLog_(
    'teacher',
    teacherEmail,
    'upsert_course',
    record.course_id,
    (existing ? 'Actualizado' : 'Creado') + ' curso "' + record.name + '" (' + record.join_code + ')'
  );

  return record;
}

function handleListUnits_(courseIdRaw) {
  const courseId = String(courseIdRaw || '').trim();
  if (!courseId) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta course_id.');
  }

  return readTable_('Units')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (u) {
      return u.course_id === courseId;
    })
    .sort(function (a, b) {
      return a.order_index - b.order_index;
    });
}

function handleUpsertUnit_(body) {
  const input = body.unit && typeof body.unit === 'object' ? body.unit : body;
  const courseId = String(input.course_id || '').trim();
  const title = String(input.title || '').trim();

  if (!courseId) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta course_id.');
  }
  if (!title) {
    throw new ApiError_('INVALID_PAYLOAD', 'El título de la unidad es obligatorio.');
  }

  const courseExists = readTable_('Courses').some(function (entry) {
    return entry.record.course_id === courseId;
  });
  if (!courseExists) {
    throw new ApiError_('INVALID_PAYLOAD', 'El curso especificado no existe.');
  }

  const rows = readTable_('Units');
  const requestedId = String(input.unit_id || '').trim();
  const existing = requestedId
    ? rows.find(function (entry) {
        return entry.record.unit_id === requestedId;
      })
    : null;

  let orderIndex = existing ? existing.record.order_index : 1;
  if (input.order_index !== undefined && input.order_index !== null && input.order_index !== '') {
    orderIndex = Math.max(1, Math.round(requireFiniteNumber_(input.order_index, 'order_index')));
  } else if (!existing) {
    const siblings = rows.filter(function (entry) {
      return entry.record.course_id === courseId;
    });
    let maxOrder = 0;
    for (let i = 0; i < siblings.length; i += 1) {
      if (siblings[i].record.order_index > maxOrder) {
        maxOrder = siblings[i].record.order_index;
      }
    }
    orderIndex = maxOrder + 1;
  }

  const record = {
    unit_id: existing ? existing.record.unit_id : requestedId || makeId_('unit'),
    course_id: courseId,
    order_index: orderIndex,
    title: title,
    description:
      input.description !== undefined
        ? String(input.description || '')
        : existing
          ? existing.record.description
          : '',
    visible:
      input.visible !== undefined ? toBool_(input.visible, true) : existing ? existing.record.visible : true,
  };

  if (existing) {
    updateRecordByRowIndex_('Units', existing.rowIndex, record);
  } else {
    appendRecord_('Units', record);
  }

  appendAuditLog_(
    'teacher',
    'teacher',
    'upsert_unit',
    record.unit_id,
    (existing ? 'Actualizada' : 'Creada') + ' unidad "' + record.title + '" en curso ' + courseId
  );

  return record;
}

function handleListAssignments_(courseIdRaw) {
  const courseId = String(courseIdRaw || '').trim();
  if (!courseId) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta course_id.');
  }

  return readTable_('Assignments')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (a) {
      return a.course_id === courseId;
    });
}

function handleUpsertAssignment_(body) {
  const input = body.assignment && typeof body.assignment === 'object' ? body.assignment : body;
  const courseId = String(input.course_id || '').trim();
  const unitId = String(input.unit_id || '').trim();
  const title = String(input.title || '').trim();
  const packJson = typeof input.pack_json === 'string' ? input.pack_json : '';

  if (!courseId || !unitId || !title || !packJson) {
    throw new ApiError_(
      'INVALID_PAYLOAD',
      'course_id, unit_id, title y pack_json son obligatorios.'
    );
  }

  const rows = readTable_('Assignments');
  const requestedId = String(input.assignment_id || '').trim();
  const existing = requestedId
    ? rows.find(function (entry) {
        return entry.record.assignment_id === requestedId;
      })
    : null;

  const roleMode = input.role_mode
    ? String(input.role_mode)
    : existing
      ? existing.record.role_mode
      : 'assessment';
  if (VALID_ROLE_MODES.indexOf(roleMode) === -1) {
    throw new ApiError_('INVALID_PAYLOAD', 'role_mode inválido: ' + roleMode);
  }

  const lockedProfile = input.locked_profile
    ? String(input.locked_profile)
    : existing
      ? existing.record.locked_profile
      : 'Académico';
  if (VALID_PROFILES.indexOf(lockedProfile) === -1) {
    throw new ApiError_('INVALID_PAYLOAD', 'locked_profile inválido: ' + lockedProfile);
  }

  const scoringRule = input.scoring_rule
    ? String(input.scoring_rule)
    : existing
      ? existing.record.scoring_rule
      : 'best_of_n';
  if (VALID_SCORING_RULES.indexOf(scoringRule) === -1) {
    throw new ApiError_('INVALID_PAYLOAD', 'scoring_rule inválido: ' + scoringRule);
  }

  const status = input.status
    ? String(input.status)
    : existing
      ? existing.record.status
      : 'draft';
  if (VALID_ASSIGNMENT_STATUSES.indexOf(status) === -1) {
    throw new ApiError_('INVALID_PAYLOAD', 'status inválido: ' + status);
  }

  const rawTempo =
    input.locked_tempo_pct !== undefined
      ? requireFiniteNumber_(input.locked_tempo_pct, 'locked_tempo_pct')
      : existing
        ? existing.record.locked_tempo_pct
        : 100;
  const lockedTempoPct = Math.max(40, Math.min(120, Math.round(rawTempo)));

  const rawMaxAttempts =
    input.max_attempts !== undefined
      ? requireFiniteNumber_(input.max_attempts, 'max_attempts')
      : existing
        ? existing.record.max_attempts
        : 3;
  const maxAttempts = Math.max(1, Math.round(rawMaxAttempts));

  const dueAtIso =
    input.due_at_iso === null || input.due_at_iso === ''
      ? null
      : input.due_at_iso !== undefined
        ? String(input.due_at_iso).trim()
        : existing
          ? existing.record.due_at_iso
          : null;

  const record = {
    assignment_id: existing ? existing.record.assignment_id : requestedId || makeId_('asg'),
    course_id: courseId,
    unit_id: unitId,
    title: title,
    instructions:
      input.instructions !== undefined
        ? String(input.instructions || '')
        : existing
          ? existing.record.instructions
          : '',
    pack_json: packJson,
    role_mode: roleMode,
    locked_profile: lockedProfile,
    locked_tempo_pct: lockedTempoPct,
    max_attempts: maxAttempts,
    scoring_rule: scoringRule,
    allow_listen_example:
      input.allow_listen_example !== undefined
        ? toBool_(input.allow_listen_example, true)
        : existing
          ? existing.record.allow_listen_example
          : true,
    allow_wait_mode:
      input.allow_wait_mode !== undefined
        ? toBool_(input.allow_wait_mode, false)
        : existing
          ? existing.record.allow_wait_mode
          : false,
    allow_calibration_edit:
      input.allow_calibration_edit !== undefined
        ? toBool_(input.allow_calibration_edit, true)
        : existing
          ? existing.record.allow_calibration_edit
          : true,
    due_at_iso: dueAtIso,
    status: status,
  };

  if (existing) {
    updateRecordByRowIndex_('Assignments', existing.rowIndex, record);
  } else {
    appendRecord_('Assignments', record);
  }

  appendAuditLog_(
    'teacher',
    'teacher',
    'upsert_assignment',
    record.assignment_id,
    (existing ? 'Actualizada' : 'Creada') +
      ' asignación "' +
      record.title +
      '" [' +
      record.status +
      ']'
  );

  return record;
}

function handleListSubmissions_(filter) {
  const f = filter || {};
  const courseId = String(f.course_id || '').trim();
  const unitId = String(f.unit_id || '').trim();
  const assignmentId = String(f.assignment_id || '').trim();
  const studentEmail = f.student_email ? normalizeEmail_(f.student_email) : '';
  const receiptCode = f.receipt_code ? String(f.receipt_code).trim().toUpperCase() : '';

  return readTable_('Submissions')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (s) {
      if (courseId && s.course_id !== courseId) return false;
      if (unitId && s.unit_id !== unitId) return false;
      if (assignmentId && s.assignment_id !== assignmentId) return false;
      if (studentEmail && normalizeEmail_(s.student_email) !== studentEmail) return false;
      if (receiptCode && String(s.receipt_code || '').trim().toUpperCase() !== receiptCode) {
        return false;
      }
      return true;
    })
    .sort(function (a, b) {
      return String(b.server_timestamp_iso).localeCompare(String(a.server_timestamp_iso));
    });
}

function handleCourseAnalytics_(courseIdRaw) {
  const courseId = String(courseIdRaw || '').trim();
  if (!courseId) {
    throw new ApiError_('INVALID_PAYLOAD', 'Falta course_id.');
  }

  const courseEntry = readTable_('Courses').find(function (entry) {
    return entry.record.course_id === courseId;
  });
  if (!courseEntry) {
    throw new ApiError_('INVALID_PAYLOAD', 'No existe el curso especificado.');
  }
  const course = courseEntry.record;

  const units = readTable_('Units')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (u) {
      return u.course_id === courseId;
    })
    .sort(function (a, b) {
      return a.order_index - b.order_index;
    });

  const assignments = readTable_('Assignments')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (a) {
      return a.course_id === courseId;
    });

  const students = readTable_('Students')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (st) {
      return st.course_id === courseId;
    });

  const submissions = readTable_('Submissions')
    .map(function (entry) {
      return entry.record;
    })
    .filter(function (s) {
      return s.course_id === courseId;
    });

  const enrolledCount = students.length;
  const publishedAssignments = assignments.filter(function (a) {
    return a.status === 'published' || a.status === 'closed';
  });
  const publishedMap = {};
  for (let i = 0; i < publishedAssignments.length; i += 1) {
    publishedMap[publishedAssignments[i].assignment_id] = true;
  }

  const submittedPairs = {};
  for (let i = 0; i < submissions.length; i += 1) {
    const s = submissions[i];
    if (publishedMap[s.assignment_id]) {
      submittedPairs[normalizeEmail_(s.student_email) + '::' + s.assignment_id] = true;
    }
  }
  const totalPossiblePairs = enrolledCount * publishedAssignments.length;
  const overallSubmissionRate =
    totalPossiblePairs > 0
      ? Math.min(100, (Object.keys(submittedPairs).length / totalPossiblePairs) * 100)
      : 0;

  const byAssignment = assignments.map(function (asg) {
    const subs = submissions.filter(function (s) {
      return s.assignment_id === asg.assignment_id;
    });
    const uniqueStudentSet = {};
    let sumTotal = 0;
    let sumCentered = 0;
    let sumSd = 0;
    let sumErrors = 0;

    for (let i = 0; i < subs.length; i += 1) {
      uniqueStudentSet[normalizeEmail_(subs[i].student_email)] = true;
      sumTotal += subs[i].total_score;
      sumCentered += subs[i].centered_score;
      sumSd += subs[i].std_dev_ms;
      sumErrors += subs[i].structural_error_count;
    }

    const uniqueCount = Object.keys(uniqueStudentSet).length;
    const ratePct = enrolledCount > 0 ? Math.min(100, (uniqueCount / enrolledCount) * 100) : 0;

    return {
      assignment_id: asg.assignment_id,
      unit_id: asg.unit_id,
      title: asg.title,
      status: asg.status,
      submission_count: subs.length,
      unique_students: uniqueCount,
      submission_rate_pct: round2_(ratePct),
      avg_total_score: subs.length > 0 ? round2_(sumTotal / subs.length) : 0,
      avg_centered_score: subs.length > 0 ? round2_(sumCentered / subs.length) : 0,
      avg_std_dev_ms: subs.length > 0 ? round2_(sumSd / subs.length) : 0,
      total_structural_errors: sumErrors,
      weakest_measures: aggregateWeakestMeasures_(subs),
    };
  });

  const byUnit = units.map(function (unit) {
    const unitAsgs = assignments.filter(function (a) {
      return a.unit_id === unit.unit_id;
    });
    const unitSubs = submissions.filter(function (s) {
      return s.unit_id === unit.unit_id;
    });

    let sumTotal = 0;
    let sumCentered = 0;
    for (let i = 0; i < unitSubs.length; i += 1) {
      sumTotal += unitSubs[i].total_score;
      sumCentered += unitSubs[i].centered_score;
    }

    return {
      unit_id: unit.unit_id,
      order_index: unit.order_index,
      title: unit.title,
      assignment_count: unitAsgs.length,
      submission_count: unitSubs.length,
      avg_total_score: unitSubs.length > 0 ? round2_(sumTotal / unitSubs.length) : 0,
      avg_centered_score: unitSubs.length > 0 ? round2_(sumCentered / unitSubs.length) : 0,
    };
  });

  let courseSumTotal = 0;
  let courseSumCentered = 0;
  for (let i = 0; i < submissions.length; i += 1) {
    courseSumTotal += submissions[i].total_score;
    courseSumCentered += submissions[i].centered_score;
  }

  return {
    course_id: course.course_id,
    course_name: course.name,
    enrolled_students: enrolledCount,
    total_assignments: assignments.length,
    published_assignments: publishedAssignments.length,
    total_submissions: submissions.length,
    overall_submission_rate_pct: round2_(overallSubmissionRate),
    avg_total_score: submissions.length > 0 ? round2_(courseSumTotal / submissions.length) : 0,
    avg_centered_score:
      submissions.length > 0 ? round2_(courseSumCentered / submissions.length) : 0,
    weakest_measures: aggregateWeakestMeasures_(submissions),
    by_unit: byUnit,
    by_assignment: byAssignment,
    generated_at_iso: new Date().toISOString(),
  };
}

function handleListAuditLog_(limitRaw) {
  const parsed = Number(limitRaw);
  const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.round(parsed)) : 100;

  return readTable_('AuditLog')
    .map(function (entry) {
      return entry.record;
    })
    .sort(function (a, b) {
      return String(b.timestamp_iso).localeCompare(String(a.timestamp_iso));
    })
    .slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/*                               Data & Helpers                               */
/* -------------------------------------------------------------------------- */

function buildReceiptFromRecord_(sub, assignment, course, idempotentReplay) {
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
    weakest_measures: safeJsonParse_(sub.weakest_measures_json, []),
    server_timestamp_iso: sub.server_timestamp_iso,
    email_status: sub.email_status,
    idempotent_replay: Boolean(idempotentReplay),
  };
}

function aggregateWeakestMeasures_(submissions) {
  const buckets = {};
  for (let i = 0; i < submissions.length; i += 1) {
    const measures = safeJsonParse_(submissions[i].weakest_measures_json, []);
    if (!Array.isArray(measures)) continue;

    for (let j = 0; j < measures.length; j += 1) {
      const m = measures[j];
      if (!m || typeof m !== 'object') continue;
      const key = Number(m.unrolled_measure !== undefined ? m.unrolled_measure : m.measure);
      if (!Number.isFinite(key)) continue;
      const acc = Number(m.accuracy_pct);
      if (!Number.isFinite(acc)) continue;

      if (!buckets[key]) {
        buckets[key] = { unrolled_measure: key, sumAcc: 0, occurrences: 0 };
      }
      buckets[key].sumAcc += acc;
      buckets[key].occurrences += 1;
    }
  }

  return Object.keys(buckets)
    .map(function (k) {
      const b = buckets[k];
      return {
        unrolled_measure: b.unrolled_measure,
        avg_accuracy_pct: round2_(b.sumAcc / b.occurrences),
        occurrences: b.occurrences,
      };
    })
    .sort(function (a, b) {
      if (a.avg_accuracy_pct !== b.avg_accuracy_pct) {
        return a.avg_accuracy_pct - b.avg_accuracy_pct;
      }
      return b.occurrences - a.occurrences;
    })
    .slice(0, 10);
}

function findCourseByJoinCode_(joinCode) {
  const normalized = normalizeJoinCode_(joinCode);
  const entry = readTable_('Courses').find(function (row) {
    return normalizeJoinCode_(row.record.join_code) === normalized;
  });
  return entry ? entry.record : null;
}

function upsertStudent_(courseId, email, fullName, nowIso) {
  const normalizedEmail = normalizeEmail_(email);
  const existing = readTable_('Students').find(function (entry) {
    return (
      entry.record.course_id === courseId &&
      normalizeEmail_(entry.record.email) === normalizedEmail
    );
  });

  if (existing) {
    if (fullName && existing.record.full_name !== fullName) {
      const updated = {
        student_id: existing.record.student_id,
        course_id: existing.record.course_id,
        email: normalizedEmail,
        full_name: fullName,
        registered_at_iso: existing.record.registered_at_iso,
      };
      updateRecordByRowIndex_('Students', existing.rowIndex, updated);
      return updated;
    }
    return existing.record;
  }

  const record = {
    student_id: makeId_('stu'),
    course_id: courseId,
    email: normalizedEmail,
    full_name: fullName,
    registered_at_iso: nowIso,
  };
  appendRecord_('Students', record);
  appendAuditLog_(
    'student',
    normalizedEmail,
    'register_student',
    record.student_id,
    'Estudiante inscrito en curso ' + courseId
  );
  return record;
}

function generateUniqueJoinCode_(academicYear, existingCourseRows) {
  const used = {};
  for (let i = 0; i < existingCourseRows.length; i += 1) {
    used[normalizeJoinCode_(existingCourseRows[i].record.join_code)] = true;
  }

  const yearSuffix = String(academicYear || new Date().getUTCFullYear()).replace(/\D/g, '').slice(0, 4) || '2026';
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const rawHex = computeHmacHex_(Utilities.getUuid(), String(Date.now()) + '-' + attempt);
    let prefix = '';
    for (let i = 0; i < 4; i += 1) {
      const byteVal = parseInt(rawHex.slice(i * 2, i * 2 + 2), 16);
      prefix += RECEIPT_ALPHABET.charAt(byteVal % 32);
    }
    const candidate = prefix + '-' + yearSuffix;
    if (!used[candidate]) return candidate;
  }

  return 'RA-' + Utilities.getUuid().slice(0, 6).toUpperCase();
}

function getRequiredProperty_(key) {
  const value = String(PropertiesService.getScriptProperties().getProperty(key) || '').trim();
  if (!value) {
    throw new ApiError_(
      'SERVER_MISCONFIGURED',
      'Falta la propiedad de servidor "' + key + '". Ejecute setupDatabase() primero.'
    );
  }
  return value;
}

function requireTeacherAuth_(apiKeyRaw) {
  const expectedKey = getRequiredProperty_('TEACHER_API_KEY');
  const providedKey = String(apiKeyRaw || '').trim();
  if (!providedKey || !constantTimeEqual_(providedKey, expectedKey)) {
    throw new ApiError_('UNAUTHORIZED', 'Clave API docente inválida o ausente.');
  }
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function getSheetOrThrow_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new ApiError_('SERVER_MISCONFIGURED', 'No hay un Google Sheet activo vinculado.');
  }
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    throw new ApiError_(
      'SERVER_MISCONFIGURED',
      'Falta la hoja "' + sheetName + '". Ejecute setupDatabase() primero.'
    );
  }
  return sheet;
}

function readTable_(sheetName) {
  const sheet = getSheetOrThrow_(sheetName);
  const columns = SCHEMA_SHEETS[sheetName];
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, columns.length).getValues();
  const rows = [];

  for (let r = 0; r < values.length; r += 1) {
    const rawRow = values[r];
    const hasData = rawRow.some(function (cell) {
      return cell !== '' && cell !== null && cell !== undefined;
    });
    if (!hasData) continue;

    const rawObj = {};
    for (let c = 0; c < columns.length; c += 1) {
      rawObj[columns[c]] = rawRow[c];
    }

    rows.push({
      rowIndex: r + 2,
      record: normalizeRecord_(sheetName, rawObj),
    });
  }

  return rows;
}

function normalizeRecord_(sheetName, raw) {
  switch (sheetName) {
    case 'Courses':
      return {
        course_id: String(raw.course_id || ''),
        name: String(raw.name || ''),
        academic_year: String(raw.academic_year || ''),
        join_code: String(raw.join_code || ''),
        teacher_email: normalizeEmail_(raw.teacher_email),
        default_calibration_preset_json: String(raw.default_calibration_preset_json || '{}'),
        active: toBool_(raw.active, true),
        created_at_iso: toIsoString_(raw.created_at_iso),
      };
    case 'Units':
      return {
        unit_id: String(raw.unit_id || ''),
        course_id: String(raw.course_id || ''),
        order_index: toNum_(raw.order_index, 1),
        title: String(raw.title || ''),
        description: String(raw.description || ''),
        visible: toBool_(raw.visible, true),
      };
    case 'Assignments':
      return {
        assignment_id: String(raw.assignment_id || ''),
        course_id: String(raw.course_id || ''),
        unit_id: String(raw.unit_id || ''),
        title: String(raw.title || ''),
        instructions: String(raw.instructions || ''),
        pack_json: String(raw.pack_json || ''),
        role_mode: String(raw.role_mode || 'assessment'),
        locked_profile: String(raw.locked_profile || 'Académico'),
        locked_tempo_pct: toNum_(raw.locked_tempo_pct, 100),
        max_attempts: toNum_(raw.max_attempts, 3),
        scoring_rule: String(raw.scoring_rule || 'best_of_n'),
        allow_listen_example: toBool_(raw.allow_listen_example, true),
        allow_wait_mode: toBool_(raw.allow_wait_mode, false),
        allow_calibration_edit: toBool_(raw.allow_calibration_edit, true),
        due_at_iso: raw.due_at_iso ? toIsoString_(raw.due_at_iso) : null,
        status: String(raw.status || 'draft'),
      };
    case 'Students':
      return {
        student_id: String(raw.student_id || ''),
        course_id: String(raw.course_id || ''),
        email: normalizeEmail_(raw.email),
        full_name: String(raw.full_name || ''),
        registered_at_iso: toIsoString_(raw.registered_at_iso),
      };
    case 'Submissions':
      return {
        submission_id: String(raw.submission_id || ''),
        client_submission_uuid: String(raw.client_submission_uuid || ''),
        receipt_code: String(raw.receipt_code || ''),
        hmac_signature: String(raw.hmac_signature || ''),
        assignment_id: String(raw.assignment_id || ''),
        course_id: String(raw.course_id || ''),
        unit_id: String(raw.unit_id || ''),
        student_email: normalizeEmail_(raw.student_email),
        student_name: String(raw.student_name || ''),
        attempt_number: toNum_(raw.attempt_number, 1),
        total_score: toNum_(raw.total_score, 0),
        centered_score: toNum_(raw.centered_score, 0),
        mean_offset_ms: toNum_(raw.mean_offset_ms, 0),
        std_dev_ms: toNum_(raw.std_dev_ms, 0),
        tendency: String(raw.tendency || 'balanced'),
        structural_error_count: toNum_(raw.structural_error_count, 0),
        pitch_accuracy_pct: toNullableNum_(raw.pitch_accuracy_pct),
        weakest_measures_json: String(raw.weakest_measures_json || '[]'),
        summary_json: String(raw.summary_json || '{}'),
        client_app_version: String(raw.client_app_version || APP_VERSION_SERVER),
        server_timestamp_iso: toIsoString_(raw.server_timestamp_iso),
        email_status: String(raw.email_status || 'skipped'),
      };
    case 'AuditLog':
      return {
        log_id: String(raw.log_id || ''),
        actor_role: String(raw.actor_role || 'system'),
        actor_id: String(raw.actor_id || 'system'),
        action: String(raw.action || ''),
        target_id: String(raw.target_id || ''),
        timestamp_iso: toIsoString_(raw.timestamp_iso),
        detail: String(raw.detail || ''),
      };
    default:
      return raw;
  }
}

function recordToRowValues_(sheetName, record) {
  const columns = SCHEMA_SHEETS[sheetName];
  return columns.map(function (col) {
    const val = record[col];
    return val === null || val === undefined ? '' : val;
  });
}

function appendRecord_(sheetName, record) {
  const sheet = getSheetOrThrow_(sheetName);
  const columns = SCHEMA_SHEETS[sheetName];
  const values = recordToRowValues_(sheetName, record);
  const nextRow = Math.max(sheet.getLastRow() + 1, 2);

  if (nextRow > sheet.getMaxRows()) {
    sheet.insertRowAfter(sheet.getMaxRows());
  }

  const textCols = SCHEMA_PLAIN_TEXT_COLUMNS[sheetName] || [];
  for (let i = 0; i < textCols.length; i += 1) {
    const colIdx = columns.indexOf(textCols[i]);
    if (colIdx !== -1) {
      sheet.getRange(nextRow, colIdx + 1).setNumberFormat('@');
    }
  }

  sheet.getRange(nextRow, 1, 1, columns.length).setValues([values]);
}

function updateRecordByRowIndex_(sheetName, rowIndex, record) {
  const sheet = getSheetOrThrow_(sheetName);
  const columns = SCHEMA_SHEETS[sheetName];
  const values = recordToRowValues_(sheetName, record);

  const textCols = SCHEMA_PLAIN_TEXT_COLUMNS[sheetName] || [];
  for (let i = 0; i < textCols.length; i += 1) {
    const colIdx = columns.indexOf(textCols[i]);
    if (colIdx !== -1) {
      sheet.getRange(rowIndex, colIdx + 1).setNumberFormat('@');
    }
  }

  sheet.getRange(rowIndex, 1, 1, columns.length).setValues([values]);
}

function appendAuditLog_(actorRole, actorId, action, targetId, detail) {
  appendRecord_('AuditLog', {
    log_id: makeId_('log'),
    actor_role: actorRole,
    actor_id: String(actorId || 'system'),
    action: String(action || ''),
    target_id: String(targetId || ''),
    timestamp_iso: new Date().toISOString(),
    detail: String(detail || ''),
  });
}

function makeId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
}

function normalizeEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeJoinCode_(code) {
  return String(code || '').trim().toUpperCase();
}

function isValidEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

function toIsoString_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

function toBool_(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes' || s === 'sí' || s === 'si') return true;
    if (s === 'false' || s === '0' || s === 'no') return false;
  }
  return fallback;
}

function toNum_(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum_(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function requireFiniteNumber_(val, fieldName) {
  if (val === '' || val === null || val === undefined) {
    throw new ApiError_('INVALID_PAYLOAD', 'El campo "' + fieldName + '" es obligatorio.');
  }
  const n = Number(val);
  if (!Number.isFinite(n)) {
    throw new ApiError_('INVALID_PAYLOAD', 'El campo "' + fieldName + '" debe ser un número válido.');
  }
  return n;
}

function safeJsonParse_(str, fallback) {
  try {
    return JSON.parse(String(str || ''));
  } catch (_err) {
    return fallback;
  }
}

function isPastDue_(dueAtIso, nowIso) {
  if (!dueAtIso) return false;
  const dueMs = Date.parse(dueAtIso);
  if (isNaN(dueMs)) return false;
  const nowMs = Date.parse(nowIso || new Date().toISOString());
  return dueMs < nowMs;
}

function round2_(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function ok_(data) {
  return jsonResponse_({ ok: true, data: data });
}

function err_(code, message) {
  return jsonResponse_({
    ok: false,
    error: {
      code: String(code || 'INTERNAL_ERROR'),
      message: String(message || 'Error interno.'),
    },
  });
}

function handleError_(err) {
  if (err && err.code) {
    return err_(err.code, err.message);
  }
  const msg = err && err.message ? err.message : String(err);
  Logger.log('ERROR interno no controlado: ' + msg);
  return err_('INTERNAL_ERROR', msg);
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}
