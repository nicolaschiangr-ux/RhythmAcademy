import {
  PROFILE_WINDOWS,
  type PedagogicalReport,
} from '@rhythm-academy/judge-core';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import { formatChileanGrade } from '../lilypond/lilypondCatalog';
import type { StudentSubmissionJSON } from '../contracts/v2Types';
import type {
  SubmissionReceipt,
  SubmissionRecord,
} from '../contracts/classroomTypes';

export interface ReportExportMeta {
  scoreTitle: string;
  studentName?: string;
  studentCourse?: string;
  speedFactor?: number;
  exportedAtIso?: string;
}

function csvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Pure JSON serializer for a PedagogicalReport with optional classroom metadata.
 */
export function reportToJSON(
  report: PedagogicalReport,
  meta?: ReportExportMeta
): string {
  const payload = {
    export_version: '2.0',
    exported_at_iso: meta?.exportedAtIso ?? new Date().toISOString(),
    score_title: meta?.scoreTitle ?? 'Sesión de práctica',
    student_name: meta?.studentName?.trim() ?? '',
    student_course: meta?.studentCourse?.trim() ?? '',
    speed_pct: meta?.speedFactor !== undefined ? Math.round(meta.speedFactor * 100) : 100,
    chilean_grade_60: scorePctToChileanGrade(report.total_score, 0.6),
    report,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Pure CSV serializer containing event-level detail and summary columns.
 */
export function reportToCSV(
  report: PedagogicalReport,
  meta?: ReportExportMeta
): string {
  const headers = [
    'score_title',
    'student_name',
    'student_course',
    'profile',
    'speed_pct',
    'total_score',
    'centered_score',
    'mean_offset_ms',
    'std_dev_ms',
    'event_id',
    'xml_id',
    'voice',
    'measure',
    'unrolled_measure',
    'expected_onset_ms',
    'actual_onset_ms',
    'timing_offset_ms',
    'centered_offset_ms',
    'timing_rating',
    'visual_status',
    'articulation_passed',
    'dynamics_passed',
    'pitch_passed',
    'expected_midi',
    'actual_midi',
    'pitch_offset_cents',
    'errors',
  ];

  const speedPct = meta?.speedFactor !== undefined ? Math.round(meta.speedFactor * 100) : 100;
  const rows: string[] = [headers.join(',')];

  for (const ev of report.events) {
    rows.push(
      [
        meta?.scoreTitle ?? '',
        meta?.studentName ?? '',
        meta?.studentCourse ?? '',
        report.profile,
        speedPct,
        report.total_score.toFixed(2),
        (report.centered_score ?? report.total_score).toFixed(2),
        report.mean_offset_ms.toFixed(2),
        report.std_dev_ms.toFixed(2),
        ev.event_id,
        ev.xml_id,
        ev.voice ?? '1',
        ev.measure,
        ev.unrolled_measure,
        ev.expected_onset_ms.toFixed(2),
        ev.actual_onset_ms !== null ? ev.actual_onset_ms.toFixed(2) : '',
        ev.timing_offset_ms !== null ? ev.timing_offset_ms.toFixed(2) : '',
        ev.centered_offset_ms !== undefined && ev.centered_offset_ms !== null
          ? ev.centered_offset_ms.toFixed(2)
          : '',
        ev.timing_rating,
        ev.visual_status,
        ev.articulation_passed,
        ev.dynamics_passed,
        ev.pitch_passed ?? true,
        ev.expected_midi ?? '',
        ev.actual_midi ?? '',
        ev.pitch_offset_cents !== undefined && ev.pitch_offset_cents !== null
          ? ev.pitch_offset_cents.toFixed(2)
          : '',
        ev.errors.join('|'),
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return rows.join('\n');
}

/**
 * Pure JSON serializer for StudentSubmissionJSON.
 */
export function submissionToJSON(submission: StudentSubmissionJSON): string {
  return JSON.stringify(submission, null, 2);
}

/**
 * Pure CSV serializer summarizing each item inside a StudentSubmissionJSON.
 */
export function submissionToCSV(submission: StudentSubmissionJSON): string {
  const headers = [
    'submitted_at_iso',
    'student_name',
    'student_course',
    'pack_id',
    'pack_title',
    'role_mode',
    'scoring_rule',
    'overall_score',
    'overall_centered_score',
    'item_id',
    'item_title',
    'attempts_used',
    'max_attempts',
    'best_attempt_index',
    'selected_score',
    'selected_centered_score',
    'mean_offset_ms',
    'std_dev_ms',
    'tendency',
    'structural_error_count',
    'pitch_accuracy_pct',
    'diagnostic_summary',
  ];

  const rows: string[] = [headers.join(',')];

  for (const item of submission.items) {
    const rep = item.selected_report;
    rows.push(
      [
        submission.submitted_at_iso,
        submission.student_name,
        submission.student_course,
        submission.pack_id,
        submission.pack_title,
        submission.role_mode,
        submission.scoring_rule,
        submission.overall_score.toFixed(1),
        submission.overall_centered_score.toFixed(1),
        item.item_id,
        item.item_title,
        item.attempts_used,
        item.max_attempts,
        item.best_attempt_index + 1,
        item.selected_score.toFixed(1),
        item.selected_centered_score.toFixed(1),
        rep.mean_offset_ms.toFixed(1),
        rep.std_dev_ms.toFixed(1),
        rep.tendency,
        rep.structural_errors?.length ?? 0,
        rep.pitch_summary ? rep.pitch_summary.pitch_accuracy_pct.toFixed(1) : '',
        rep.diagnostic_summary ?? '',
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return rows.join('\n');
}

/**
 * Generates an embedded standalone SVG scatter plot for printable editorial reports.
 */
export function buildScatterPlotSVG(
  report: PedagogicalReport,
  useCentered = false
): string {
  const windowCfg = PROFILE_WINDOWS[report.profile];
  const width = 760;
  const height = 220;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 18;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const yMax = Math.max(windowCfg.acceptable_ms + 25, 110);

  const yToSvg = (ms: number) => {
    const clamped = Math.max(-yMax, Math.min(yMax, ms));
    return padTop + ((yMax - clamped) / (2 * yMax)) * plotH;
  };
  const count = Math.max(1, report.events.length);
  const xToSvg = (idx: number) =>
    count === 1 ? padLeft + plotW / 2 : padLeft + (idx / (count - 1)) * plotW;

  const zeroY = yToSvg(0);
  const perfTop = yToSvg(windowCfg.perfect_ms);
  const perfBot = yToSvg(-windowCfg.perfect_ms);
  const goodTop = yToSvg(windowCfg.good_ms);
  const goodBot = yToSvg(-windowCfg.good_ms);
  const accTop = yToSvg(windowCfg.acceptable_ms);
  const accBot = yToSvg(-windowCfg.acceptable_ms);

  const statusColor = { green: '#15803D', yellow: '#B45309', red: '#B91C1C' } as const;

  const points: string[] = [];
  const ticks: string[] = [];
  let prevMeasure = -1;

  report.events.forEach((ev, idx) => {
    const x = xToSvg(idx);
    if (ev.unrolled_measure !== prevMeasure) {
      ticks.push(
        `<line x1="${x.toFixed(1)}" y1="${padTop}" x2="${x.toFixed(1)}" y2="${padTop + plotH}" stroke="#E5E5E5" stroke-width="1"/>` +
          `<text x="${x.toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="10" fill="#5C5C5C">C.${ev.unrolled_measure}</text>`
      );
      prevMeasure = ev.unrolled_measure;
    }

    const offset = useCentered
      ? (ev.centered_offset_ms ??
        (ev.timing_offset_ms !== null ? ev.timing_offset_ms - report.mean_offset_ms : null))
      : ev.timing_offset_ms;

    if (offset === null) {
      const y = padTop + plotH - 4;
      points.push(
        `<path d="M ${(x - 3.5).toFixed(1)} ${(y - 3.5).toFixed(1)} L ${(x + 3.5).toFixed(1)} ${(y + 3.5).toFixed(1)} M ${(x + 3.5).toFixed(1)} ${(y - 3.5).toFixed(1)} L ${(x - 3.5).toFixed(1)} ${(y + 3.5).toFixed(1)}" stroke="#B91C1C" stroke-width="1.5"/>`
      );
    } else {
      const y = yToSvg(offset);
      const col = statusColor[ev.visual_status];
      points.push(
        `<line x1="${x.toFixed(1)}" y1="${zeroY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${col}" stroke-opacity="0.25" stroke-width="1"/>` +
          `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${col}" stroke="#FFFFFF" stroke-width="0.9"/>`
      );
    }
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="max-width:760px;height:auto;display:block;font-family:Inter,Arial,sans-serif">`,
    `<rect x="${padLeft}" y="${accTop.toFixed(1)}" width="${plotW}" height="${(accBot - accTop).toFixed(1)}" fill="#F9FAFB" stroke="#E5E5E5" stroke-width="1"/>`,
    `<rect x="${padLeft}" y="${goodTop.toFixed(1)}" width="${plotW}" height="${(goodBot - goodTop).toFixed(1)}" fill="rgba(180,83,9,0.08)"/>`,
    `<rect x="${padLeft}" y="${perfTop.toFixed(1)}" width="${plotW}" height="${(perfBot - perfTop).toFixed(1)}" fill="rgba(21,128,61,0.12)"/>`,
    `<line x1="${padLeft}" y1="${zeroY.toFixed(1)}" x2="${padLeft + plotW}" y2="${zeroY.toFixed(1)}" stroke="#111111" stroke-opacity="0.6" stroke-width="1"/>`,
    `<text x="${padLeft - 8}" y="${(accTop + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#5C5C5C">+${windowCfg.acceptable_ms}</text>`,
    `<text x="${padLeft - 8}" y="${(perfTop + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#5C5C5C">+${windowCfg.perfect_ms}</text>`,
    `<text x="${padLeft - 8}" y="${(zeroY + 4).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#111111">0 ms</text>`,
    `<text x="${padLeft - 8}" y="${(perfBot + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#5C5C5C">-${windowCfg.perfect_ms}</text>`,
    `<text x="${padLeft - 8}" y="${(accBot + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#5C5C5C">-${windowCfg.acceptable_ms}</text>`,
    ticks.join(''),
    points.join(''),
    `</svg>`,
  ].join('');
}

/**
 * Generates a standalone editorial HTML document ready for `@media print` / PDF export.
 */
export function buildEditorialReportHTML(
  report: PedagogicalReport,
  meta: ReportExportMeta
): string {
  const speedPct = meta.speedFactor !== undefined ? Math.round(meta.speedFactor * 100) : 100;
  const studentLabel = meta.studentName?.trim() || 'No especificado';
  const courseLabel = meta.studentCourse?.trim() || 'No especificado';
  const dateLabel = new Date(meta.exportedAtIso ?? Date.now()).toLocaleString('es-CL');
  const weakMeasures = [...report.measure_breakdown]
    .sort((a, b) => a.accuracy_pct - b.accuracy_pct)
    .slice(0, 5);
  const scatterSvg = buildScatterPlotSVG(report, false);
  const structuralRows = (report.structural_errors ?? [])
    .map(
      (se) =>
        `<tr><td>C. ${se.unrolled_measure}</td><td>${escapeHtml(se.type)}</td><td>${se.ratio.toFixed(2)}×</td><td>${escapeHtml(se.description)}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Reporte RhythmAcademy — ${escapeHtml(meta.scoreTitle)}</title>
<style>
  @page { margin: 16mm; }
  body { font-family: Georgia, serif; color: #111111; background: #FFFFFF; margin: 0; padding: 24px; line-height: 1.45; }
  h1, h2, h3 { margin: 0 0 6px; }
  .sans { font-family: Inter, -apple-system, 'Segoe UI', Arial, sans-serif; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111111; padding-bottom: 12px; margin-bottom: 18px; }
  .meta { font-size: 12px; color: #444444; text-align: right; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
  .kpi { border: 1px solid #E5E5E5; padding: 10px 12px; border-radius: 4px; }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #5C5C5C; }
  .kpi-val { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .box { border: 1px solid #E5E5E5; padding: 12px 14px; border-radius: 4px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { border-bottom: 1px solid #E5E5E5; padding: 6px 8px; text-align: left; }
  th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #5C5C5C; background: #FAFAFA; }
  @media print { body { padding: 0; } .no-print { display: none; } }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="sans" style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#5C5C5C;">RhythmAcademy · Informe Pedagógico</div>
      <h1>${escapeHtml(meta.scoreTitle)}</h1>
      <div class="sans" style="font-size:12px;color:#444444;">Estudiante: <strong>${escapeHtml(studentLabel)}</strong> · Curso: <strong>${escapeHtml(courseLabel)}</strong></div>
    </div>
    <div class="meta sans">
      <div>Perfil: <strong>${escapeHtml(report.profile)}</strong> · ${speedPct}%</div>
      <div>Fecha: ${escapeHtml(dateLabel)}</div>
    </div>
  </div>

  <div class="kpis sans">
    <div class="kpi">
      <div class="kpi-label">Puntaje Absoluto</div>
      <div class="kpi-val">${report.total_score.toFixed(1)}<span style="font-size:12px;color:#5C5C5C">/100</span></div>
      <div style="font-size:11px;color:#5C5C5C;margin-top:2px;">Nota (60%): ${formatChileanGrade(scorePctToChileanGrade(report.total_score, 0.6))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Precisión Centrada</div>
      <div class="kpi-val" style="color:#15803D">${(report.centered_score ?? report.total_score).toFixed(1)}<span style="font-size:12px;color:#5C5C5C">/100</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Desvío Medio</div>
      <div class="kpi-val">${report.mean_offset_ms > 0 ? '+' : ''}${report.mean_offset_ms.toFixed(1)} ms</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Consistencia (SD)</div>
      <div class="kpi-val">${(report.pure_consistency_sd_ms ?? report.std_dev_ms).toFixed(1)} ms</div>
    </div>
  </div>

  <div class="box sans">
    <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;">Diagnóstico Pedagógico</h3>
    <p style="margin:6px 0 0;font-size:13px;">${escapeHtml(report.diagnostic_summary || 'Evaluación completada.')}</p>
  </div>

  <div class="box sans">
    <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:8px;">Dispersión temporal (ms por evento)</h3>
    ${scatterSvg}
  </div>

  <div class="box sans">
    <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;">Compases más débiles</h3>
    <table>
      <thead><tr><th>Compás</th><th>Aciertos</th><th>Exactas</th><th>Precisión</th><th>Desvío medio</th><th>Fantasmas</th></tr></thead>
      <tbody>
        ${weakMeasures
          .map(
            (m) =>
              `<tr><td>C. ${m.unrolled_measure}</td><td>${m.hit_events}/${m.total_events}</td><td>${m.perfect_events}</td><td>${m.accuracy_pct.toFixed(0)}%</td><td>${m.mean_offset_ms > 0 ? '+' : ''}${m.mean_offset_ms.toFixed(1)} ms</td><td>${m.ghost_notes}</td></tr>`
          )
          .join('')}
      </tbody>
    </table>
  </div>

  ${
    structuralRows
      ? `<div class="box sans">
    <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;">Errores Estructurales</h3>
    <table>
      <thead><tr><th>Compás</th><th>Tipo</th><th>Ratio IOI</th><th>Descripción</th></tr></thead>
      <tbody>${structuralRows}</tbody>
    </table>
  </div>`
      : ''
  }
</body>
</html>`;
}

/**
 * Triggers a browser download for plain-text data (JSON/CSV/rhythmpack).
 */
export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Opens an isolated print view containing the editorial report HTML with embedded SVG.
 */
export function printEditorialReport(
  report: PedagogicalReport,
  meta: ReportExportMeta
): boolean {
  if (typeof window === 'undefined') return false;
  const html = buildEditorialReportHTML(report, meta);
  const popup = window.open('', '_blank', 'width=900,height=720');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}

function formatEmailStatusLabel(status: SubmissionReceipt['email_status']): string {
  switch (status) {
    case 'sent':
      return 'Correo verificador enviado';
    case 'failed':
      return 'No se pudo enviar el correo';
    case 'skipped':
    default:
      return 'Correo omitido (modo local / sin cuota)';
  }
}

/**
 * Generates a standalone printable editorial certification receipt HTML document.
 */
export function buildCertificationReceiptHTML(receipt: SubmissionReceipt): string {
  const serverDate = new Date(receipt.server_timestamp_iso);
  const serverDateLabel = Number.isNaN(serverDate.getTime())
    ? receipt.server_timestamp_iso
    : serverDate.toLocaleString('es-CL');
  const emailLabel = formatEmailStatusLabel(receipt.email_status);
  const emailColor =
    receipt.email_status === 'sent'
      ? '#15803D'
      : receipt.email_status === 'failed'
        ? '#B91C1C'
        : '#B45309';
  const weakRows = (receipt.weakest_measures ?? [])
    .map(
      (m) =>
        `<tr><td>C. ${m.unrolled_measure}</td><td>${m.hit_events}/${m.total_events}</td><td>${m.accuracy_pct.toFixed(0)}%</td><td>${m.mean_offset_ms > 0 ? '+' : ''}${m.mean_offset_ms.toFixed(1)} ms</td></tr>`
    )
    .join('');
  const signaturePreview = receipt.hmac_signature
    ? `${receipt.hmac_signature.slice(0, 16)}…${receipt.hmac_signature.slice(-16)}`
    : '—';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Comprobante RhythmAcademy — ${escapeHtml(receipt.receipt_code)}</title>
<style>
  @page { margin: 16mm; }
  body { font-family: Georgia, serif; color: #111111; background: #FFFFFF; margin: 0; padding: 24px; line-height: 1.45; }
  .sans { font-family: Inter, -apple-system, 'Segoe UI', Arial, sans-serif; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111111; padding-bottom: 12px; margin-bottom: 18px; }
  .code-box { border: 2px solid #111111; background: #FAFAFA; padding: 14px 16px; border-radius: 4px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; }
  .code-val { font-size: 24px; font-weight: 700; letter-spacing: 0.08em; }
  .badge { font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 999px; border: 1px solid ${emailColor}; color: ${emailColor}; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
  .kpi { border: 1px solid #E5E5E5; padding: 10px 12px; border-radius: 4px; }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #5C5C5C; }
  .kpi-val { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .box { border: 1px solid #E5E5E5; padding: 12px 14px; border-radius: 4px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
  th, td { border-bottom: 1px solid #E5E5E5; padding: 6px 8px; text-align: left; }
  th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #5C5C5C; background: #FAFAFA; }
  .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #E5E5E5; font-size: 11px; color: #5C5C5C; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="sans" style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#5C5C5C;">RhythmAcademy · Comprobante Certificado</div>
      <h1 style="margin:4px 0 4px;">${escapeHtml(receipt.assignment_title)}</h1>
      <div class="sans" style="font-size:12px;color:#444444;">Curso: <strong>${escapeHtml(receipt.course_name)}</strong> · Estudiante: <strong>${escapeHtml(receipt.student_name)}</strong> (${escapeHtml(receipt.student_email)})</div>
    </div>
    <div class="sans" style="font-size:12px;color:#444444;text-align:right;">
      <div>Intento: <strong>${receipt.attempt_number}/${receipt.max_attempts}</strong></div>
      <div>Servidor: ${escapeHtml(serverDateLabel)}</div>
    </div>
  </div>

  <div class="code-box">
    <div>
      <div class="sans" style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#5C5C5C;">Código de verificación HMAC-SHA256</div>
      <div class="mono code-val">${escapeHtml(receipt.receipt_code)}</div>
    </div>
    <div class="sans badge">${escapeHtml(emailLabel)}</div>
  </div>

  <div class="kpis sans">
    <div class="kpi">
      <div class="kpi-label">Puntaje Absoluto</div>
      <div class="kpi-val">${receipt.total_score.toFixed(1)}<span style="font-size:12px;color:#5C5C5C">/100</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Precisión Centrada</div>
      <div class="kpi-val" style="color:#15803D">${receipt.centered_score.toFixed(1)}<span style="font-size:12px;color:#5C5C5C">/100</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Desvío Medio</div>
      <div class="kpi-val">${receipt.mean_offset_ms > 0 ? '+' : ''}${receipt.mean_offset_ms.toFixed(1)} ms</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Consistencia (SD)</div>
      <div class="kpi-val">${receipt.std_dev_ms.toFixed(1)} ms</div>
    </div>
  </div>

  <div class="box sans" style="font-size:12px;">
    <strong>Tendencia:</strong> ${escapeHtml(receipt.tendency)} ·
    <strong>Errores estructurales:</strong> ${receipt.structural_error_count}${
      receipt.pitch_accuracy_pct !== null
        ? ` · <strong>Precisión tonal:</strong> ${receipt.pitch_accuracy_pct.toFixed(1)}%`
        : ''
    }${
      receipt.idempotent_replay
        ? ' · <em>Entrega idempotente recuperada (sin duplicar intento)</em>'
        : ''
    }
  </div>

  ${
    weakRows
      ? `<div class="box sans">
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;font-weight:700;">Compases más débiles</div>
    <table>
      <thead><tr><th>Compás</th><th>Aciertos</th><th>Precisión</th><th>Desvío medio</th></tr></thead>
      <tbody>${weakRows}</tbody>
    </table>
  </div>`
      : ''
  }

  <div class="footer sans">
    <div>ID de entrega: <span class="mono">${escapeHtml(receipt.submission_id)}</span> · Sello temporal ISO: <span class="mono">${escapeHtml(receipt.server_timestamp_iso)}</span></div>
    <div>Firma HMAC-SHA256: <span class="mono">${escapeHtml(signaturePreview)}</span></div>
  </div>
</body>
</html>`;
}

/**
 * Opens an isolated print view containing the editorial certification receipt.
 */
export function printCertificationReceipt(receipt: SubmissionReceipt): boolean {
  if (typeof window === 'undefined') return false;
  const html = buildCertificationReceiptHTML(receipt);
  const popup = window.open('', '_blank', 'width=860,height=700');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}

/**
 * Serializes classroom gradebook submissions to RFC-4180 CSV.
 * Supports 'standard' (full analytics) and 'google_classroom' compact export formats.
 */
export function gradebookToCSV(
  submissions: SubmissionRecord[],
  format: 'standard' | 'google_classroom' = 'standard'
): string {
  if (format === 'google_classroom') {
    const headers = [
      'student_email',
      'student_name',
      'assignment_id',
      'total_score',
      'centered_score',
      'receipt_code',
      'server_timestamp_iso',
    ];
    const rows: string[] = [headers.join(',')];
    for (const sub of submissions) {
      rows.push(
        [
          sub.student_email,
          sub.student_name,
          sub.assignment_id,
          sub.total_score.toFixed(2),
          sub.centered_score.toFixed(2),
          sub.receipt_code,
          sub.server_timestamp_iso,
        ]
          .map(csvCell)
          .join(',')
      );
    }
    return rows.join('\n');
  }

  const headers = [
    'submission_id',
    'receipt_code',
    'course_id',
    'unit_id',
    'assignment_id',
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
    'client_app_version',
    'server_timestamp_iso',
    'email_status',
  ];
  const rows: string[] = [headers.join(',')];
  for (const sub of submissions) {
    rows.push(
      [
        sub.submission_id,
        sub.receipt_code,
        sub.course_id,
        sub.unit_id,
        sub.assignment_id,
        sub.student_email,
        sub.student_name,
        sub.attempt_number,
        sub.total_score.toFixed(2),
        sub.centered_score.toFixed(2),
        sub.mean_offset_ms.toFixed(2),
        sub.std_dev_ms.toFixed(2),
        sub.tendency,
        sub.structural_error_count,
        sub.pitch_accuracy_pct !== null ? sub.pitch_accuracy_pct.toFixed(2) : '',
        sub.client_app_version,
        sub.server_timestamp_iso,
        sub.email_status,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\n');
}
