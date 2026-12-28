/**
 * RhythmAcademy Classroom Cloud v3.0 — Schema Setup
 *
 * Idempotently initializes the 6 normalized relational sheets, header styles,
 * frozen header rows, data validation dropdowns/checkboxes, column widths,
 * and required Script Properties (without overwriting existing secrets).
 *
 * Column order MUST match SHEET_COLUMNS in src/contracts/classroomTypes.ts verbatim.
 */

const SCHEMA_SHEETS = Object.freeze({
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
});

const SCHEMA_COLUMN_WIDTHS = Object.freeze({
  Courses: [160, 240, 120, 140, 220, 260, 90, 200],
  Units: [160, 160, 100, 240, 280, 90],
  Assignments: [160, 160, 160, 240, 260, 260, 120, 140, 130, 120, 120, 140, 130, 150, 200, 120],
  Students: [160, 160, 240, 220, 200],
  Submissions: [160, 240, 180, 260, 160, 160, 160, 220, 200, 120, 110, 120, 120, 110, 120, 160, 140, 240, 240, 130, 200, 120],
  AuditLog: [160, 110, 200, 170, 180, 200, 340],
});

const SCHEMA_ENUM_VALIDATIONS = Object.freeze({
  Assignments: {
    role_mode: ['practice', 'assessment'],
    locked_profile: ['Estudiante', 'Académico', 'Conservatorio'],
    scoring_rule: ['single', 'best_of_n'],
    status: ['draft', 'published', 'closed'],
  },
  Submissions: {
    tendency: ['rushing', 'dragging', 'balanced'],
    email_status: ['sent', 'failed', 'skipped'],
  },
  AuditLog: {
    actor_role: ['teacher', 'student', 'system'],
  },
});

const SCHEMA_BOOLEAN_COLUMNS = Object.freeze({
  Courses: ['active'],
  Units: ['visible'],
  Assignments: ['allow_listen_example', 'allow_wait_mode', 'allow_calibration_edit'],
});

const SCHEMA_PLAIN_TEXT_COLUMNS = Object.freeze({
  Courses: ['join_code', 'created_at_iso'],
  Assignments: ['due_at_iso'],
  Students: ['registered_at_iso'],
  Submissions: ['client_submission_uuid', 'receipt_code', 'hmac_signature', 'server_timestamp_iso'],
  AuditLog: ['timestamp_iso'],
});

/**
 * Adds a simple custom menu to the spreadsheet UI for one-click database setup.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('RhythmAcademy')
    .addItem('Configurar base de datos (setupDatabase)', 'setupDatabase')
    .addToUi();
}

/**
 * Idempotently creates or updates all 6 relational tabs, applies editorial
 * header styling, configures data validations, initializes missing Script
 * Properties without overwriting existing secrets, and records an AuditLog entry.
 *
 * @returns {Object} Summary of actions performed.
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('setupDatabase debe ejecutarse desde un Google Sheet vinculado.');
  }

  const sheetsCreated = [];
  const sheetsUpdated = [];
  const sheetNames = Object.keys(SCHEMA_SHEETS);

  for (let i = 0; i < sheetNames.length; i += 1) {
    const sheetName = sheetNames[i];
    const headers = SCHEMA_SHEETS[sheetName];
    let sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheetsCreated.push(sheetName);
    } else {
      sheetsUpdated.push(sheetName);
    }

    ensureSheetColumns_(sheet, headers.length);
    applySheetHeaders_(sheet, headers);
    applySheetColumnWidths_(sheet, SCHEMA_COLUMN_WIDTHS[sheetName] || []);
    applyPlainTextFormats_(sheet, headers, SCHEMA_PLAIN_TEXT_COLUMNS[sheetName] || []);
    applyEnumValidations_(sheet, headers, SCHEMA_ENUM_VALIDATIONS[sheetName] || {});
    applyBooleanValidations_(sheet, headers, SCHEMA_BOOLEAN_COLUMNS[sheetName] || []);
  }

  const propertiesGenerated = ensureScriptProperties_();

  const auditSheet = ss.getSheetByName('AuditLog');
  if (auditSheet) {
    const logId = 'log_' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    const nowIso = new Date().toISOString();
    const detail =
      'Creadas: ' +
      (sheetsCreated.length ? sheetsCreated.join(', ') : 'ninguna') +
      ' | Actualizadas: ' +
      (sheetsUpdated.length ? sheetsUpdated.join(', ') : 'ninguna') +
      ' | Secretos generados: ' +
      (propertiesGenerated.length ? propertiesGenerated.join(', ') : 'ninguno (existentes preservados)');

    auditSheet.appendRow([
      logId,
      'system',
      'system',
      'setup_database',
      ss.getId(),
      nowIso,
      detail,
    ]);
  }

  const summary = {
    ok: true,
    spreadsheet_id: ss.getId(),
    sheets_created: sheetsCreated,
    sheets_updated: sheetsUpdated,
    properties_generated: propertiesGenerated,
  };
  Logger.log('RhythmAcademy setupDatabase completado: ' + JSON.stringify(summary));
  return summary;
}

/**
 * Ensures the sheet has at least the required number of columns.
 */
function ensureSheetColumns_(sheet, requiredColumns) {
  const currentMax = sheet.getMaxColumns();
  if (currentMax < requiredColumns) {
    sheet.insertColumnsAfter(currentMax, requiredColumns - currentMax);
  }
}

/**
 * Writes and styles row 1 headers (#111111 background, #FFFFFF bold) and freezes row 1.
 */
function applySheetHeaders_(sheet, headers) {
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange
    .setBackground('#111111')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setFontFamily('Arial')
    .setFontSize(10)
    .setVerticalAlignment('middle')
    .setHorizontalAlignment('left')
    .setWrap(false);

  sheet.setRowHeight(1, 30);
  sheet.setFrozenRows(1);
}

/**
 * Applies explicit column widths so headers and records remain readable.
 */
function applySheetColumnWidths_(sheet, widths) {
  for (let i = 0; i < widths.length; i += 1) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

/**
 * Marks ISO timestamp and cryptographic code columns as plain text ('@')
 * to prevent Google Sheets from coercing ISO strings into locale Date cells.
 */
function applyPlainTextFormats_(sheet, headers, textColumns) {
  const numRows = Math.max(sheet.getMaxRows() - 1, 1);
  for (let i = 0; i < textColumns.length; i += 1) {
    const colIdx = headers.indexOf(textColumns[i]);
    if (colIdx !== -1) {
      sheet.getRange(2, colIdx + 1, numRows, 1).setNumberFormat('@');
    }
  }
}

/**
 * Configures dropdown DataValidation rules for enum columns.
 */
function applyEnumValidations_(sheet, headers, enumMap) {
  const numRows = Math.max(sheet.getMaxRows() - 1, 1);
  const colNames = Object.keys(enumMap);

  for (let i = 0; i < colNames.length; i += 1) {
    const colName = colNames[i];
    const colIdx = headers.indexOf(colName);
    if (colIdx === -1) continue;

    const allowedValues = enumMap[colName];
    const rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(allowedValues, true)
      .setAllowInvalid(false)
      .build();
    sheet.getRange(2, colIdx + 1, numRows, 1).setDataValidation(rule);
  }
}

/**
 * Configures checkbox DataValidation rules for boolean columns.
 */
function applyBooleanValidations_(sheet, headers, boolColumns) {
  const numRows = Math.max(sheet.getMaxRows() - 1, 1);
  for (let i = 0; i < boolColumns.length; i += 1) {
    const colIdx = headers.indexOf(boolColumns[i]);
    if (colIdx === -1) continue;

    const rule = SpreadsheetApp.newDataValidation()
      .requireCheckbox()
      .setAllowInvalid(true)
      .build();
    sheet.getRange(2, colIdx + 1, numRows, 1).setDataValidation(rule);
  }
}

/**
 * Generates missing HMAC_SECRET and TEACHER_API_KEY Script Properties.
 * Never overwrites existing non-empty values.
 *
 * @returns {string[]} Names of properties that were newly generated.
 */
function ensureScriptProperties_() {
  const props = PropertiesService.getScriptProperties();
  const generated = [];

  const existingHmac = String(props.getProperty('HMAC_SECRET') || '').trim();
  if (!existingHmac) {
    const newHmac = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty('HMAC_SECRET', newHmac);
    generated.push('HMAC_SECRET');
    Logger.log(
      'AVISO: Se generó un nuevo HMAC_SECRET automáticamente. Guarde una copia segura en Propiedades del secuencia de comandos.'
    );
  } else {
    Logger.log('HMAC_SECRET existente detectado y preservado.');
  }

  const existingTeacherKey = String(props.getProperty('TEACHER_API_KEY') || '').trim();
  if (!existingTeacherKey) {
    const token = Utilities.getUuid().replace(/-/g, '').slice(0, 24).toUpperCase();
    const newTeacherKey = 'RA-KEY-' + token;
    props.setProperty('TEACHER_API_KEY', newTeacherKey);
    generated.push('TEACHER_API_KEY');
    Logger.log(
      'AVISO: Se generó TEACHER_API_KEY automáticamente para configuración inicial: ' +
        newTeacherKey +
        ' — Cámbielo si lo desea en Propiedades de la secuencia de comandos.'
    );
  } else {
    Logger.log('TEACHER_API_KEY existente detectado y preservado.');
  }

  return generated;
}
