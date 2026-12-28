/**
 * RhythmAcademy Classroom Cloud v3.0 — Verification Email Templates
 *
 * Minimalist high-contrast editorial HTML and plain-text receipts.
 * Palette: white #FFFFFF, ink #111111, hairline #E5E5E5,
 * semantic green #15803D, amber #B45309, red #B91C1C.
 */

/**
 * Escapes HTML special characters to prevent XSS or malformed email markup.
 *
 * @param {*} value
 * @returns {string}
 */
function escapeHtml_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Maps timing tendency enum to a concise Spanish label.
 *
 * @param {string} tendency
 * @returns {string}
 */
function formatTendencyLabel_(tendency) {
  if (tendency === 'rushing') return 'Adelantando';
  if (tendency === 'dragging') return 'Atrasando';
  return 'Equilibrado';
}

/**
 * Returns editorial semantic color for a percentage score.
 *
 * @param {number} score
 * @returns {string}
 */
function getScoreColor_(score) {
  const n = Number(score);
  if (n >= 85) return '#15803D';
  if (n >= 65) return '#B45309';
  return '#B91C1C';
}

/**
 * Formats a signed millisecond offset for display (e.g., "+4.2 ms", "-6.0 ms").
 *
 * @param {number} value
 * @returns {string}
 */
function formatSignedMs_(value) {
  const n = Number(value || 0);
  const sign = n > 0 ? '+' : '';
  return sign + n.toFixed(1) + ' ms';
}

/**
 * Builds the minimalist high-contrast editorial HTML verification email.
 *
 * @param {Object} data
 * @returns {string}
 */
function buildVerificationEmailHtml_(data) {
  const receiptCode = escapeHtml_(data.receipt_code || '');
  const courseName = escapeHtml_(data.course_name || '');
  const assignmentTitle = escapeHtml_(data.assignment_title || '');
  const studentName = escapeHtml_(data.student_name || '');
  const attemptNumber = Number(data.attempt_number || 1);
  const maxAttempts = Number(data.max_attempts || attemptNumber);
  const totalScore = Number(data.total_score || 0);
  const centeredScore = Number(data.centered_score || 0);
  const meanOffsetMs = Number(data.mean_offset_ms || 0);
  const stdDevMs = Number(data.std_dev_ms || 0);
  const tendencyLabel = escapeHtml_(formatTendencyLabel_(data.tendency));
  const structuralErrors = Number(data.structural_error_count || 0);
  const pitchAccuracyPct =
    data.pitch_accuracy_pct === null || data.pitch_accuracy_pct === undefined || data.pitch_accuracy_pct === ''
      ? null
      : Number(data.pitch_accuracy_pct);
  const serverTimestampIso = escapeHtml_(data.server_timestamp_iso || '');
  const weakestMeasures = Array.isArray(data.weakest_measures) ? data.weakest_measures.slice(0, 5) : [];

  const totalColor = getScoreColor_(totalScore);
  const centeredColor = getScoreColor_(centeredScore);

  let weakestRowsHtml = '';
  if (weakestMeasures.length > 0) {
    for (let i = 0; i < weakestMeasures.length; i += 1) {
      const m = weakestMeasures[i] || {};
      const mAcc = Number(m.accuracy_pct || 0);
      const mColor = getScoreColor_(mAcc);
      weakestRowsHtml +=
        '<tr>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;">' +
        escapeHtml_(m.measure !== undefined ? m.measure : m.unrolled_measure) +
        '</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:' +
        mColor +
        ';text-align:right;">' +
        mAcc.toFixed(1) +
        '%</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;text-align:right;">' +
        escapeHtml_(Number(m.hit_events || 0) + '/' + Number(m.total_events || 0)) +
        '</td>' +
        '<td style="padding:8px 10px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;text-align:right;">' +
        escapeHtml_(formatSignedMs_(m.mean_offset_ms)) +
        '</td>' +
        '</tr>';
    }
  }

  const weakestSectionHtml =
    weakestMeasures.length > 0
      ? '<div style="margin-top:24px;">' +
        '<p style="margin:0 0 8px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#525252;">Compases a reforzar</p>' +
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border-top:2px solid #111111;">' +
        '<thead><tr>' +
        '<th style="padding:8px 10px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#111111;text-align:left;">Compás</th>' +
        '<th style="padding:8px 10px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#111111;text-align:right;">Precisión</th>' +
        '<th style="padding:8px 10px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#111111;text-align:right;">Aciertos</th>' +
        '<th style="padding:8px 10px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:#111111;text-align:right;">Desvío</th>' +
        '</tr></thead>' +
        '<tbody>' +
        weakestRowsHtml +
        '</tbody></table></div>'
      : '';

  const pitchRowHtml =
    pitchAccuracyPct !== null
      ? '<tr>' +
        '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Precisión tonal</td>' +
        '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:' +
        getScoreColor_(pitchAccuracyPct) +
        ';text-align:right;">' +
        pitchAccuracyPct.toFixed(1) +
        '%</td>' +
        '</tr>'
      : '';

  return (
    '<!DOCTYPE html>' +
    '<html lang="es"><head><meta charset="utf-8"><title>Comprobante RhythmAcademy</title></head>' +
    '<body style="margin:0;padding:24px;background-color:#FFFFFF;color:#111111;font-family:Arial,Helvetica,sans-serif;">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;border-collapse:collapse;border:1px solid #111111;background-color:#FFFFFF;">' +
    '<tr><td style="padding:20px 28px;background-color:#111111;color:#FFFFFF;">' +
    '<p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;">RhythmAcademy Classroom</p>' +
    '<h1 style="margin:6px 0 0 0;font-size:20px;font-weight:700;letter-spacing:-0.01em;color:#FFFFFF;">Comprobante de Entrega Certificado</h1>' +
    '</td></tr>' +
    '<tr><td style="padding:28px;">' +
    '<div style="border:2px solid #111111;padding:16px 20px;text-align:center;margin-bottom:24px;">' +
    '<p style="margin:0 0 6px 0;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#525252;">Código de verificación</p>' +
    '<p style="margin:0;font-family:\'Courier New\',Courier,monospace;font-size:24px;font-weight:700;letter-spacing:0.08em;color:#111111;">' +
    receiptCode +
    '</p>' +
    '</div>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:24px;">' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Curso</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    courseName +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Asignación</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    assignmentTitle +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Estudiante</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;text-align:right;">' +
    studentName +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Intento</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    attemptNumber +
    ' / ' +
    maxAttempts +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Fecha del servidor (UTC)</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-family:\'Courier New\',Courier,monospace;font-size:12px;color:#111111;text-align:right;">' +
    serverTimestampIso +
    '</td>' +
    '</tr>' +
    '</table>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:24px;border:1px solid #E5E5E5;">' +
    '<tr>' +
    '<td width="50%" style="padding:16px;text-align:center;border-right:1px solid #E5E5E5;">' +
    '<p style="margin:0 0 4px 0;font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#525252;">Puntaje absoluto</p>' +
    '<p style="margin:0;font-size:28px;font-weight:700;color:' +
    totalColor +
    ';">' +
    totalScore.toFixed(1) +
    '%</p>' +
    '</td>' +
    '<td width="50%" style="padding:16px;text-align:center;">' +
    '<p style="margin:0 0 4px 0;font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#525252;">Precisión centrada</p>' +
    '<p style="margin:0;font-size:28px;font-weight:700;color:' +
    centeredColor +
    ';">' +
    centeredScore.toFixed(1) +
    '%</p>' +
    '</td>' +
    '</tr>' +
    '</table>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Desvío medio</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    escapeHtml_(formatSignedMs_(meanOffsetMs)) +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Desviación estándar (SD)</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    stdDevMs.toFixed(1) +
    ' ms</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Tendencia</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:#111111;text-align:right;">' +
    tendencyLabel +
    '</td>' +
    '</tr>' +
    '<tr>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;color:#525252;">Errores estructurales</td>' +
    '<td style="padding:8px 0;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:700;color:' +
    (structuralErrors > 0 ? '#B91C1C' : '#15803D') +
    ';text-align:right;">' +
    structuralErrors +
    '</td>' +
    '</tr>' +
    pitchRowHtml +
    '</table>' +
    weakestSectionHtml +
    '</td></tr>' +
    '<tr><td style="padding:16px 28px;border-top:1px solid #E5E5E5;font-size:11px;color:#525252;line-height:1.5;">' +
    'Este comprobante está firmado criptográficamente con HMAC-SHA256 y sello temporal autoritativo del servidor. ' +
    'Conserva el código <strong>' +
    receiptCode +
    '</strong> para verificación pública de autenticidad.' +
    '</td></tr>' +
    '</table>' +
    '</body></html>'
  );
}

/**
 * Builds the plain-text verification email fallback.
 *
 * @param {Object} data
 * @returns {string}
 */
function buildVerificationEmailText_(data) {
  const attemptNumber = Number(data.attempt_number || 1);
  const maxAttempts = Number(data.max_attempts || attemptNumber);
  const lines = [
    'RHYTHMACADEMY CLASSROOM — COMPROBANTE DE ENTREGA CERTIFICADO',
    '================================================================',
    'Código de verificación: ' + String(data.receipt_code || ''),
    'Curso: ' + String(data.course_name || ''),
    'Asignación: ' + String(data.assignment_title || ''),
    'Estudiante: ' + String(data.student_name || ''),
    'Intento: ' + attemptNumber + ' / ' + maxAttempts,
    'Fecha del servidor (UTC): ' + String(data.server_timestamp_iso || ''),
    '',
    'Puntaje absoluto: ' + Number(data.total_score || 0).toFixed(1) + '%',
    'Precisión centrada: ' + Number(data.centered_score || 0).toFixed(1) + '%',
    'Desvío medio: ' + formatSignedMs_(data.mean_offset_ms),
    'Desviación estándar (SD): ' + Number(data.std_dev_ms || 0).toFixed(1) + ' ms',
    'Tendencia: ' + formatTendencyLabel_(data.tendency),
    'Errores estructurales: ' + Number(data.structural_error_count || 0),
  ];

  if (
    data.pitch_accuracy_pct !== null &&
    data.pitch_accuracy_pct !== undefined &&
    data.pitch_accuracy_pct !== ''
  ) {
    lines.push('Precisión tonal: ' + Number(data.pitch_accuracy_pct).toFixed(1) + '%');
  }

  const weakestMeasures = Array.isArray(data.weakest_measures) ? data.weakest_measures.slice(0, 5) : [];
  if (weakestMeasures.length > 0) {
    lines.push('');
    lines.push('Compases a reforzar:');
    for (let i = 0; i < weakestMeasures.length; i += 1) {
      const m = weakestMeasures[i] || {};
      lines.push(
        '  - Compás ' +
          String(m.measure !== undefined ? m.measure : m.unrolled_measure) +
          ': ' +
          Number(m.accuracy_pct || 0).toFixed(1) +
          '% (' +
          Number(m.hit_events || 0) +
          '/' +
          Number(m.total_events || 0) +
          ', ' +
          formatSignedMs_(m.mean_offset_ms) +
          ')'
      );
    }
  }

  lines.push('');
  lines.push(
    'Comprobante firmado criptográficamente con HMAC-SHA256. Conserve el código para verificación pública.'
  );
  return lines.join('\n');
}

/**
 * Sends a verification receipt email via MailApp if quota permits.
 * Never throws so submission recording remains resilient.
 *
 * @param {Object} data
 * @returns {'sent'|'failed'|'skipped'}
 */
function sendVerificationEmail_(data) {
  try {
    const recipient = String(data && data.student_email ? data.student_email : '').trim().toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      return 'skipped';
    }

    if (MailApp.getRemainingDailyQuota() <= 0) {
      Logger.log('Cuota diaria de MailApp agotada; se omite envío de recibo ' + data.receipt_code);
      return 'skipped';
    }

    const subject =
      'RhythmAcademy · Comprobante ' +
      String(data.receipt_code || '') +
      ' — ' +
      String(data.assignment_title || '');
    const htmlBody = buildVerificationEmailHtml_(data);
    const textBody = buildVerificationEmailText_(data);

    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      body: textBody,
      htmlBody: htmlBody,
      name: 'RhythmAcademy Classroom',
    });

    return 'sent';
  } catch (err) {
    Logger.log('Error enviando email de verificación: ' + (err && err.message ? err.message : String(err)));
    return 'failed';
  }
}
