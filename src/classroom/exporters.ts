import {
  PROFILE_WINDOWS,
  type ErrorCategory,
  type PedagogicalReport,
} from '@rhythm-academy/judge-core';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import { formatChileanGrade } from '../lilypond/lilypondCatalog';
import {
  ERROR_CATEGORY_LABELS_ES,
  STRUCTURAL_ERROR_LABELS_ES,
  TENDENCY_LABELS_ES,
} from '../i18n/esMusicGlossary';
import {
  buildPitchSummaryViewModel,
  formatDiagnosticSummaryForInput,
  formatVoiceBreakdownStats,
  resolveVoiceDisplayLabel,
} from '../components/reportFormatting';
import type { InputSource } from '../engine/AudioBridge';
import type { StudentSubmissionJSON } from '../contracts/v2Types';
import {
  buildCourseEloSparklineSVG,
  type CourseEloSummary,
} from './courseEloAnalytics';
import type {
  CourseAnalyticsResponse,
  CourseRecord,
  SubmissionReceipt,
  SubmissionRecord,
} from '../contracts/classroomTypes';

export interface ReportExportMeta {
  scoreTitle: string;
  studentName?: string;
  studentCourse?: string;
  speedFactor?: number;
  exportedAtIso?: string;
  inputSource?: InputSource;
  twoHandMode?: boolean;
  hasMelodicPitch?: boolean;
  untimedTrainingMode?: boolean;
  useCenteredScatter?: boolean;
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

  const statusColor = { green: '#0E6027', yellow: '#005A8D', red: '#B24600' } as const;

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
 * Generates a standalone US Letter editorial HTML document ready for `@media print` / PDF export.
 * Enforces identical academic rigor as ReportView:
 *   - Chilean grade `2,0–7,0` at `60%` (`ROUND_HALF_UP`)
 *   - Zero `cents` / `¢` for discrete inputs (`keyboard` / `midi`)
 *   - Consistent fractions & percentages across voices and measures
 *   - Zero scrollbars or modal chrome in print output
 */
export function buildEditorialReportHTML(
  report: PedagogicalReport,
  meta: ReportExportMeta
): string {
  const speedPct = meta.speedFactor !== undefined ? Math.round(meta.speedFactor * 100) : 100;
  const studentLabel = meta.studentName?.trim() || 'No especificado';
  const courseLabel = meta.studentCourse?.trim() || 'No especificado';
  const dateLabel = new Date(meta.exportedAtIso ?? Date.now()).toLocaleString('es-CL');
  const inputSource: InputSource = meta.inputSource ?? 'keyboard';
  const useCentered = Boolean(meta.useCenteredScatter);
  const scatterSvg = buildScatterPlotSVG(report, useCentered);
  const chileanGrade = scorePctToChileanGrade(report.total_score, 0.6);
  const exactPct =
    report.total_events > 0
      ? Math.round((report.perfect_events / report.total_events) * 100)
      : 0;
  const tendencyLabel = TENDENCY_LABELS_ES[report.tendency] ?? report.tendency;
  const diagnosticProse = formatDiagnosticSummaryForInput(
    report.diagnostic_summary || 'Evaluación completada.',
    inputSource,
    report.pitch_summary
  );
  const isMelodicReport = meta.hasMelodicPitch ?? Boolean(report.pitch_summary);
  const totalGradablePitchEvents =
    report.events.filter((ev) => ev.expected_midi !== null && ev.expected_midi !== undefined)
      .length || report.total_events;
  const pitchVm = report.pitch_summary
    ? buildPitchSummaryViewModel(report.pitch_summary, totalGradablePitchEvents, inputSource)
    : null;
  const voiceEntries = Object.values(report.voice_breakdown ?? {});

  const voiceSectionHtml =
    voiceEntries.length > 0
      ? `<div class="box sans">
    <h3>Desglose por voz</h3>
    <table>
      <thead><tr><th>Voz</th><th>Puntaje</th><th>Respondidas</th><th>Exactas en tiempo</th><th>Desvío medio</th><th>SD</th></tr></thead>
      <tbody>
        ${voiceEntries
          .map((vb) => {
            const st = formatVoiceBreakdownStats(vb);
            const lbl = resolveVoiceDisplayLabel(vb.voice, vb.label, {
              twoHandMode: meta.twoHandMode,
              hasMelodicPitch: isMelodicReport,
              totalVoices: voiceEntries.length,
              scoreTitle: meta.scoreTitle,
            });
            return `<tr><td><strong>${escapeHtml(lbl)}</strong></td><td>${vb.score.toFixed(1)}/100</td><td>${st.respondedEvents}/${st.totalEvents} (${st.respondedPct}%)</td><td>${st.exactEvents}/${st.totalEvents} (${st.exactPct}%)</td><td>${vb.mean_offset_ms > 0 ? '+' : ''}${vb.mean_offset_ms.toFixed(1)} ms</td><td>${vb.std_dev_ms.toFixed(1)} ms</td></tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>`
      : '';

  const pitchSectionHtml = pitchVm
    ? `<div class="box sans">
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;">
      <h3 style="margin:0;">Resumen de altura (afinación)</h3>
      <span style="font-size:10px;color:#333333;border:1px solid #000000;padding:2px 6px;">${escapeHtml(pitchVm.captureModeLabel)}</span>
    </div>
    ${
      pitchVm.showCents
        ? `<div class="kpis-4">
      <div class="kpi"><div class="kpi-label">Notas evaluadas</div><div class="kpi-val-sm">${pitchVm.evaluatedEvents}/${pitchVm.totalGradablePitchEvents}</div></div>
      <div class="kpi"><div class="kpi-label">Alturas correctas</div><div class="kpi-val-sm" style="color:#0E6027">${pitchVm.correctPitchEvents}/${pitchVm.evaluatedEvents} (${pitchVm.accuracyPct.toFixed(1)}%)</div></div>
      <div class="kpi"><div class="kpi-label">Error medio</div><div class="kpi-val-sm">${(pitchVm.meanCentsError ?? 0) > 0 ? '+' : ''}${(pitchVm.meanCentsError ?? 0).toFixed(1)} ¢</div></div>
      <div class="kpi"><div class="kpi-label">Error abs. medio</div><div class="kpi-val-sm">${(pitchVm.absCentsError ?? 0).toFixed(1)} ¢</div></div>
    </div>`
        : `<div class="kpis-4">
      <div class="kpi"><div class="kpi-label">Notas evaluadas</div><div class="kpi-val-sm">${pitchVm.evaluatedEvents}/${pitchVm.totalGradablePitchEvents}</div></div>
      <div class="kpi"><div class="kpi-label">Alturas correctas</div><div class="kpi-val-sm" style="color:#0E6027">${pitchVm.correctPitchEvents}/${pitchVm.evaluatedEvents}</div></div>
      <div class="kpi"><div class="kpi-label">Desvíos de nota / semitono</div><div class="kpi-val-sm" style="color:${pitchVm.pitchErrors > 0 ? '#B24600' : '#0E6027'}">${pitchVm.pitchErrors}</div></div>
      <div class="kpi"><div class="kpi-label">Precisión tonal</div><div class="kpi-val-sm">${pitchVm.accuracyPct.toFixed(1)}%</div></div>
    </div>`
    }
  </div>`
    : '';

  const errorCategoryCells = (Object.keys(ERROR_CATEGORY_LABELS_ES) as ErrorCategory[])
    .map(
      (cat) =>
        `<div class="err-cell"><div class="kpi-label">${escapeHtml(ERROR_CATEGORY_LABELS_ES[cat])}</div><div style="font-size:14px;font-weight:700;color:${(report.error_counts[cat] ?? 0) > 0 ? '#B24600' : '#0E6027'}">${report.error_counts[cat] ?? 0}</div></div>`
    )
    .join('');

  const structuralRows = (report.structural_errors ?? [])
    .map(
      (se) =>
        `<tr><td><strong>C. ${se.unrolled_measure}</strong></td><td>${escapeHtml(STRUCTURAL_ERROR_LABELS_ES[se.type] ?? se.type)}</td><td>${se.ratio.toFixed(2)}×</td><td>${escapeHtml(se.description)}</td></tr>`
    )
    .join('');

  const measureRows = report.measure_breakdown
    .map(
      (m) =>
        `<tr><td><strong>C. ${m.unrolled_measure}</strong></td><td>${m.hit_events}/${m.total_events} notas</td><td>${m.perfect_events}/${m.total_events}</td><td>${m.accuracy_pct.toFixed(0)}%</td><td>${m.mean_offset_ms > 0 ? '+' : ''}${m.mean_offset_ms.toFixed(1)} ms</td><td>${m.ghost_notes}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Reporte Pedagógico v2 — ${escapeHtml(meta.scoreTitle)}</title>
<style>
  @page { size: letter portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000000; background: #FFFFFF; margin: 0; padding: 14px 20px; line-height: 1.38; font-size: 9.5pt; }
  .print-actions { display: flex; justify-content: flex-end; gap: 8px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1px solid #d4d4d4; }
  .print-actions button { font-size: 12px; padding: 6px 12px; border: 1px solid #000000; background: #FFFFFF; color: #000000; cursor: pointer; }
  .print-actions button.primary { background: #000000; color: #FFFFFF; }
  h1 { margin: 2px 0 4px; font-size: 16pt; }
  h3 { margin: 0 0 6px; font-size: 9pt; text-transform: uppercase; letter-spacing: 0.05em; color: #111111; }
  .sans { font-family: Arial, Helvetica, sans-serif; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5pt solid #000000; padding-bottom: 8px; margin-bottom: 12px; gap: 12px; }
  .meta { font-size: 8.5pt; color: #222222; text-align: right; }
  .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; break-inside: avoid; }
  .kpis-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .err-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .kpi, .err-cell { border: 1pt solid #000000; padding: 7px 9px; background: #FFFFFF; }
  .kpi-label { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.04em; color: #444444; }
  .kpi-val { font-size: 16pt; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .kpi-val-sm { font-size: 12pt; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .kpi-sub { font-size: 7.5pt; color: #333333; margin-top: 2px; }
  .box { border: 1pt solid #000000; padding: 9px 11px; margin-bottom: 10px; break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin-top: 4px; }
  th, td { border-bottom: 0.75pt solid #d4d4d4; padding: 4px 6px; text-align: left; font-variant-numeric: tabular-nums; }
  th { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.04em; color: #222222; border-bottom: 1pt solid #000000; background: #F5F5F5; }
  .footer { margin-top: 10px; padding-top: 6px; border-top: 1pt solid #000000; display: flex; justify-content: space-between; font-size: 7.5pt; color: #333333; }
  @media print { body { padding: 0; } .no-print { display: none !important; } }
</style>
</head>
<body>
  <div class="print-actions no-print">
    <button type="button" onclick="window.close()">Cerrar</button>
    <button type="button" class="primary" onclick="window.print()">Imprimir / Guardar PDF (Carta)</button>
  </div>
  <div class="header">
    <div>
      <div style="font-size:8pt;text-transform:uppercase;letter-spacing:0.06em;color:#444444;">RhythmAcademy · Reporte Pedagógico v2${meta.untimedTrainingMode ? ' · Entrenamiento sin cronómetro' : ''}</div>
      <h1>${escapeHtml(meta.scoreTitle)}</h1>
      <div style="font-size:9pt;color:#222222;">Estudiante: <strong>${escapeHtml(studentLabel)}</strong> · Curso: <strong>${escapeHtml(courseLabel)}</strong></div>
    </div>
    <div class="meta">
      <div>Perfil: <strong>${escapeHtml(report.profile)}</strong> · ${speedPct}%</div>
      <div>Entrada: <strong>${escapeHtml(inputSource === 'microphone' ? 'Micrófono / YIN' : inputSource === 'midi' ? 'MIDI' : 'Teclado PC / Metalófono')}</strong></div>
      <div>Fecha: ${escapeHtml(dateLabel)}</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">Puntaje Absoluto</div>
      <div class="kpi-val">${report.total_score.toFixed(1)}<span style="font-size:9pt;color:#555555">/100</span></div>
      <div class="kpi-sub" style="color:${chileanGrade >= 4.0 ? '#0E6027' : '#B24600'};font-weight:700;">Nota ${formatChileanGrade(chileanGrade)} · 60% exig.</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Precisión Centrada</div>
      <div class="kpi-val" style="color:#0E6027">${(report.centered_score ?? report.total_score).toFixed(1)}<span style="font-size:9pt;color:#555555">/100</span></div>
      <div class="kpi-sub">Consistencia pura</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Desvío Medio</div>
      <div class="kpi-val">${report.mean_offset_ms > 0 ? '+' : ''}${report.mean_offset_ms.toFixed(1)} ms</div>
      <div class="kpi-sub">${escapeHtml(tendencyLabel)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">SD (dispersión)</div>
      <div class="kpi-val">${(report.pure_consistency_sd_ms ?? report.std_dev_ms).toFixed(1)} ms</div>
      <div class="kpi-sub">Estabilidad interna</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Notas respondidas</div>
      <div class="kpi-val">${report.hit_events}<span style="font-size:9pt;color:#555555">/${report.total_events}</span></div>
      <div class="kpi-sub">${report.perfect_events}/${report.total_events} exactas (${exactPct}%) · ${report.missed_events} omitidas</div>
    </div>
  </div>

  <div class="box sans">
    <h3>Diagnóstico Pedagógico</h3>
    <p style="margin:3px 0 0;font-size:9.5pt;">${escapeHtml(diagnosticProse)}</p>
  </div>

  <div class="box sans">
    <h3>Dispersión temporal (${useCentered ? 'Centrado' : 'Absoluto'} · ms por evento)</h3>
    ${scatterSvg}
  </div>

  ${pitchSectionHtml}
  ${voiceSectionHtml}

  <div class="box sans">
    <h3>Errores por categoría</h3>
    <div class="err-grid">${errorCategoryCells}</div>
  </div>

  <div class="box sans">
    <h3>Precisión por compás</h3>
    <table>
      <thead><tr><th>Compás</th><th>Respondidas (notas)</th><th>Exactas en tiempo</th><th>% Exactas</th><th>Desvío medio</th><th>Fantasmas</th></tr></thead>
      <tbody>${measureRows}</tbody>
    </table>
  </div>

  ${
    structuralRows
      ? `<div class="box sans">
    <h3>Errores estructurales (${(report.structural_errors ?? []).length})</h3>
    <table>
      <thead><tr><th>Compás</th><th>Tipo</th><th>Ratio IOI</th><th>Descripción</th></tr></thead>
      <tbody>${structuralRows}</tbody>
    </table>
  </div>`
      : ''
  }

  <div class="footer">
    <span>RhythmAcademy · Informe editorial Carta (US Letter)</span>
    <span>Escala chilena 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP)</span>
  </div>
</body>
</html>`;
}

export interface GradebookSummaryPrintParams {
  course: Pick<CourseRecord, 'name' | 'academic_year' | 'join_code' | 'teacher_email'> | null;
  analytics: CourseAnalyticsResponse | null;
  submissions: SubmissionRecord[];
  assignmentTitleById: Map<string, string>;
  eloSummary?: CourseEloSummary | null;
  filterLabel?: string;
  exportedAtIso?: string;
}

/**
 * Generates a standalone US Letter editorial HTML summary of the Teacher Console
 * gradebook (KPIs, weakest measures, and filtered submissions with Chilean grades 2,0–7,0).
 */
export function buildGradebookSummaryHTML(params: GradebookSummaryPrintParams): string {
  const { course, analytics, submissions, assignmentTitleById } = params;
  const courseName = course?.name?.trim() || 'Curso sin nombre';
  const year = course?.academic_year?.trim() || '2027';
  const joinCode = course?.join_code?.trim() || '—';
  const teacherEmail = course?.teacher_email?.trim() || '—';
  const filterLabel = params.filterLabel?.trim() || 'Todas las unidades y asignaciones';
  const dateLabel = new Date(params.exportedAtIso ?? Date.now()).toLocaleString('es-CL');

  const enrolled = analytics?.enrolled_students ?? 0;
  const totalSubs = analytics?.total_submissions ?? submissions.length;
  const submissionRate = analytics?.overall_submission_rate_pct ?? 0;
  const avgTotal =
    analytics?.avg_total_score ??
    (submissions.length > 0
      ? submissions.reduce((acc, s) => acc + s.total_score, 0) / submissions.length
      : 0);
  const avgCentered =
    analytics?.avg_centered_score ??
    (submissions.length > 0
      ? submissions.reduce((acc, s) => acc + s.centered_score, 0) / submissions.length
      : 0);
  const avgGrade = scorePctToChileanGrade(avgTotal, 0.6);

  const weakRows = (analytics?.weakest_measures ?? [])
    .slice(0, 8)
    .map(
      (wm) =>
        `<tr><td><strong>C. ${wm.unrolled_measure}</strong></td><td>${wm.avg_accuracy_pct.toFixed(0)}%</td><td>${wm.occurrences}</td></tr>`
    )
    .join('');

  const elo = params.eloSummary ?? null;
  const eloSectionHtml =
    elo && elo.submissionCount > 0
      ? `<div class="box" style="break-inside:avoid;">
    <h3>Evolución ELO del curso (7 ejes · Escala 2,0–7,0 al 60%)</h3>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:8.2pt;">
      <span><strong>ELO global promedio:</strong> ${elo.courseAvgGlobalElo} (${escapeHtml(elo.courseLeague.title)})</span>
      <span><strong>Promedio curso:</strong> ${elo.courseAvgScorePct.toFixed(1)}% · <strong style="color:${elo.courseAvgChileanGrade >= 4.0 ? '#0E6027' : '#B24600'}">Nota ${formatChileanGrade(elo.courseAvgChileanGrade)}</strong></span>
    </div>
    ${buildCourseEloSparklineSVG(elo.courseTimeline)}
    <table style="margin-top:8px;">
      <thead><tr><th>Eje ELO</th><th>Competencia 2027</th><th>ELO promedio</th><th>Variación</th></tr></thead>
      <tbody>
        ${elo.axes
          .map(
            (ax) =>
              `<tr><td><strong>${escapeHtml(ax.label)}</strong></td><td>${escapeHtml(ax.competencyLabel)}</td><td>${ax.avgElo}</td><td style="color:${ax.deltaFromBase > 0 ? '#0E6027' : ax.deltaFromBase < 0 ? '#B24600' : '#5C5C5C'}">${ax.deltaFromBase > 0 ? '+' : ''}${ax.deltaFromBase}</td></tr>`
          )
          .join('')}
      </tbody>
    </table>
    <table style="margin-top:8px;">
      <thead><tr><th>Estudiante</th><th>Ent.</th><th>ELO</th><th>Δ</th><th>Banda</th><th>Prom. %</th><th>Nota 60%</th><th>Tend.</th></tr></thead>
      <tbody>
        ${elo.students
          .map(
            (st) =>
              `<tr><td><strong>${escapeHtml(st.studentName)}</strong></td><td>${st.submissionsCount}</td><td><strong>${st.globalElo}</strong></td><td>${st.eloDelta > 0 ? '+' : ''}${st.eloDelta}</td><td>${escapeHtml(st.league.title)}</td><td>${st.avgScorePct.toFixed(1)}%</td><td style="font-weight:700;color:${st.chileanGrade >= 4.0 ? '#0E6027' : '#B24600'}">${formatChileanGrade(st.chileanGrade)}</td><td>${st.trend === 'up' ? '↑ Sube' : st.trend === 'down' ? '↓ Baja' : '→ Estable'}</td></tr>`
          )
          .join('')}
      </tbody>
    </table>
  </div>`
      : '';

  const subRows = submissions
    .map((sub) => {
      const asgTitle = assignmentTitleById.get(sub.assignment_id) ?? sub.assignment_id;
      const grade = scorePctToChileanGrade(sub.total_score, 0.6);
      const tLabel = TENDENCY_LABELS_ES[sub.tendency] ?? sub.tendency;
      const subDate = new Date(sub.server_timestamp_iso);
      const subDateLabel = Number.isNaN(subDate.getTime())
        ? sub.server_timestamp_iso
        : subDate.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
      return `<tr>
        <td><strong>${escapeHtml(sub.student_name)}</strong><br/><span style="font-size:7pt;color:#444444;">${escapeHtml(sub.student_email)}</span></td>
        <td>${escapeHtml(asgTitle)}</td>
        <td>${sub.attempt_number}</td>
        <td><strong>${sub.total_score.toFixed(1)}</strong></td>
        <td style="font-weight:700;color:${grade >= 4.0 ? '#0E6027' : '#B24600'}">${formatChileanGrade(grade)}</td>
        <td>${sub.centered_score.toFixed(1)}</td>
        <td>${sub.mean_offset_ms > 0 ? '+' : ''}${sub.mean_offset_ms.toFixed(1)} ms</td>
        <td>${escapeHtml(tLabel)}</td>
        <td>${sub.structural_error_count}</td>
        <td class="mono">${escapeHtml(sub.receipt_code)}</td>
        <td>${escapeHtml(subDateLabel)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Resumen Docente — ${escapeHtml(courseName)}</title>
<style>
  @page { size: letter portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000000; background: #FFFFFF; margin: 0; padding: 14px 20px; line-height: 1.35; font-size: 9pt; }
  .print-actions { display: flex; justify-content: flex-end; gap: 8px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1px solid #d4d4d4; }
  .print-actions button { font-size: 12px; padding: 6px 12px; border: 1px solid #000000; background: #FFFFFF; color: #000000; cursor: pointer; }
  .print-actions button.primary { background: #000000; color: #FFFFFF; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 7.5pt; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5pt solid #000000; padding-bottom: 8px; margin-bottom: 12px; gap: 12px; }
  h1 { margin: 2px 0 3px; font-size: 15pt; }
  h3 { margin: 0 0 6px; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.05em; }
  .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; break-inside: avoid; }
  .kpi { border: 1pt solid #000000; padding: 7px 9px; }
  .kpi-label { font-size: 7pt; text-transform: uppercase; letter-spacing: 0.04em; color: #444444; }
  .kpi-val { font-size: 15pt; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .kpi-sub { font-size: 7.5pt; color: #333333; margin-top: 2px; }
  .box { border: 1pt solid #000000; padding: 9px 11px; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 7.8pt; }
  th, td { border-bottom: 0.6pt solid #d4d4d4; padding: 4px 5px; text-align: left; vertical-align: top; font-variant-numeric: tabular-nums; }
  th { font-size: 7pt; text-transform: uppercase; letter-spacing: 0.03em; background: #F5F5F5; border-bottom: 1pt solid #000000; }
  .footer { margin-top: 10px; padding-top: 6px; border-top: 1pt solid #000000; display: flex; justify-content: space-between; font-size: 7.5pt; color: #333333; }
  @media print { body { padding: 0; } .no-print { display: none !important; } }
</style>
</head>
<body>
  <div class="print-actions no-print">
    <button type="button" onclick="window.close()">Cerrar</button>
    <button type="button" class="primary" onclick="window.print()">Imprimir / Guardar PDF (Carta)</button>
  </div>
  <header class="header">
    <div>
      <div style="font-size:7.5pt;text-transform:uppercase;letter-spacing:0.06em;color:#444444;">RhythmAcademy Classroom Cloud · Resumen Docente de Calificaciones</div>
      <h1>${escapeHtml(courseName)} (${escapeHtml(year)})</h1>
      <div style="font-size:8.5pt;color:#222222;">Código: <strong class="mono">${escapeHtml(joinCode)}</strong> · Docente: <strong>${escapeHtml(teacherEmail)}</strong></div>
    </div>
    <div style="text-align:right;font-size:8pt;color:#222222;">
      <div>Filtro: <strong>${escapeHtml(filterLabel)}</strong></div>
      <div>Emitido: ${escapeHtml(dateLabel)}</div>
    </div>
  </header>

  <div class="kpis">
    <div class="kpi"><div class="kpi-label">Inscritos</div><div class="kpi-val">${enrolled}</div></div>
    <div class="kpi"><div class="kpi-label">Entregas</div><div class="kpi-val">${totalSubs}</div></div>
    <div class="kpi"><div class="kpi-label">Tasa entrega</div><div class="kpi-val">${submissionRate.toFixed(0)}%</div></div>
    <div class="kpi">
      <div class="kpi-label">Promedio absoluto</div>
      <div class="kpi-val">${avgTotal.toFixed(1)}<span style="font-size:8.5pt;color:#555555">/100</span></div>
      <div class="kpi-sub" style="font-weight:700;color:${avgGrade >= 4.0 ? '#0E6027' : '#B24600'}">Nota ${formatChileanGrade(avgGrade)} · 60% exig.</div>
    </div>
    <div class="kpi"><div class="kpi-label">Promedio centrado</div><div class="kpi-val" style="color:#0E6027">${avgCentered.toFixed(1)}<span style="font-size:8.5pt;color:#555555">/100</span></div></div>
  </div>

  ${
    weakRows
      ? `<div class="box" style="break-inside:avoid;">
    <h3>Compases más débiles del curso</h3>
    <table>
      <thead><tr><th>Compás</th><th>Precisión promedio</th><th>Ocurrencias</th></tr></thead>
      <tbody>${weakRows}</tbody>
    </table>
  </div>`
      : ''
  }

  ${eloSectionHtml}

  <div class="box">
    <h3>Entregas y calificaciones (${submissions.length})</h3>
    <table>
      <thead>
        <tr>
          <th>Estudiante</th>
          <th>Asignación</th>
          <th>Int.</th>
          <th>Abs.</th>
          <th>Nota</th>
          <th>Cent.</th>
          <th>Desvío</th>
          <th>Tendencia</th>
          <th>Est.</th>
          <th>Comprobante</th>
          <th>Fecha</th>
        </tr>
      </thead>
      <tbody>
        ${subRows || '<tr><td colspan="11" style="text-align:center;padding:12px;">No hay entregas para los filtros actuales.</td></tr>'}
      </tbody>
    </table>
  </div>

  <footer class="footer">
    <span>RhythmAcademy · Resumen imprimible Carta (US Letter)</span>
    <span>Escala chilena 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP)</span>
  </footer>
</body>
</html>`;
}

/**
 * Opens an isolated US Letter print preview window with the teacher gradebook summary.
 */
export function printGradebookSummary(params: GradebookSummaryPrintParams): boolean {
  if (typeof window === 'undefined') return false;
  const html = buildGradebookSummaryHTML(params);
  const popup = window.open('', '_blank', 'width=980,height=780');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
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

/**
 * Serializes course & student 7-axis ELO evolution (with Chilean 2,0–7,0 grade at 60%
 * ROUND_HALF_UP) to RFC-4180 CSV.
 */
export function courseEloToCSV(summary: CourseEloSummary): string {
  const headers = [
    'student_name',
    'student_email',
    'submissions_count',
    'global_elo',
    'elo_delta',
    'band',
    'avg_score_pct',
    'best_score_pct',
    'chilean_grade_60',
    'trend',
    'elo_pulse',
    'elo_subdivision',
    'elo_articulation',
    'elo_dynamics',
    'elo_intonation',
    'elo_polyphony',
    'elo_sight_reading',
    'last_submission_iso',
  ];
  const rows: string[] = [headers.join(',')];
  for (const st of summary.students) {
    rows.push(
      [
        st.studentName,
        st.studentEmail,
        st.submissionsCount,
        st.globalElo,
        st.eloDelta,
        st.league.title,
        st.avgScorePct.toFixed(1),
        st.bestScorePct.toFixed(1),
        formatChileanGrade(st.chileanGrade),
        st.trend,
        st.domainElo.pulse,
        st.domainElo.subdivision,
        st.domainElo.articulation,
        st.domainElo.dynamics,
        st.domainElo.intonation,
        st.domainElo.polyphony,
        st.domainElo.sight_reading,
        st.lastSubmissionIso ?? '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\n');
}
