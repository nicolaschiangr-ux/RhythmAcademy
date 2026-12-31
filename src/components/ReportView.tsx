import { useState } from 'react';
import {
  PROFILE_WINDOWS,
  type ErrorCategory,
  type PedagogicalReport,
  type VisualFeedbackStatus,
} from '@rhythm-academy/judge-core';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import { formatChileanGrade } from '../lilypond/lilypondCatalog';
import {
  ERROR_CATEGORY_LABELS_ES,
  STRUCTURAL_ERROR_LABELS_ES,
  TENDENCY_LABELS_ES,
} from '../i18n/esMusicGlossary';
import {
  downloadTextFile,
  printEditorialReport,
  reportToCSV,
  reportToJSON,
} from '../classroom/exporters';
import type { InputSource } from '../engine/AudioBridge';
import {
  buildPitchSummaryViewModel,
  formatDiagnosticSummaryForInput,
  formatVoiceBreakdownStats,
  resolveVoiceDisplayLabel,
} from './reportFormatting';

interface ReportViewProps {
  report: PedagogicalReport;
  scoreTitle: string;
  speedFactor: number;
  studentName?: string;
  studentCourse?: string;
  onPracticeAgain: () => void;
  onClose: () => void;
  onCertifySubmission?: () => void;
  certifyLabel?: string;
  hideRawExports?: boolean;
  initialChileanGradeScale?: boolean;
  untimedTrainingMode?: boolean;
  inputSource?: InputSource;
  twoHandMode?: boolean;
  hasMelodicPitch?: boolean;
}

const TENDENCY_LABELS = TENDENCY_LABELS_ES;

const ERROR_LABELS = ERROR_CATEGORY_LABELS_ES;

const STRUCTURAL_LABELS = STRUCTURAL_ERROR_LABELS_ES;

const STATUS_COLORS: Record<VisualFeedbackStatus, string> = {
  green: '#0E6027',
  yellow: '#005A8D',
  red: '#B24600',
};

function sanitizeFilename(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_').replace(/^_+|_+$/g, '') || 'reporte';
}

function TimingScatterPlot({
  report,
  useCentered,
}: {
  report: PedagogicalReport;
  useCentered: boolean;
}) {
  const windowCfg = PROFILE_WINDOWS[report.profile];
  const width = 760;
  const height = 236;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 38;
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

  const measureTicks: { idx: number; measure: number }[] = [];
  let prevMeasure = -1;
  report.events.forEach((ev, idx) => {
    if (ev.unrolled_measure !== prevMeasure) {
      measureTicks.push({ idx, measure: ev.unrolled_measure });
      prevMeasure = ev.unrolled_measure;
    }
  });

  const pointColor = (ms: number | null, fallback: VisualFeedbackStatus): string => {
    if (ms === null) return STATUS_COLORS.red;
    if (!useCentered) return STATUS_COLORS[fallback];
    const abs = Math.abs(ms);
    if (abs <= windowCfg.perfect_ms) return STATUS_COLORS.green;
    if (abs <= windowCfg.good_ms) return STATUS_COLORS.yellow;
    return STATUS_COLORS.red;
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="scatter-svg"
      role="img"
      aria-label="Gráfico de dispersión de precisión temporal en milisegundos"
    >
      <rect
        x={padLeft}
        y={accTop}
        width={plotW}
        height={accBot - accTop}
        fill="#F9FAFB"
        stroke="#E5E5E5"
        strokeWidth="1"
      />
      <rect
        x={padLeft}
        y={goodTop}
        width={plotW}
        height={goodBot - goodTop}
        fill="rgba(180, 83, 9, 0.08)"
      />
      <rect
        x={padLeft}
        y={perfTop}
        width={plotW}
        height={perfBot - perfTop}
        fill="rgba(21, 128, 61, 0.11)"
      />

      <line
        x1={padLeft}
        y1={accTop}
        x2={padLeft + plotW}
        y2={accTop}
        stroke="#B24600"
        strokeOpacity="0.35"
        strokeDasharray="4 4"
      />
      <line
        x1={padLeft}
        y1={accBot}
        x2={padLeft + plotW}
        y2={accBot}
        stroke="#B24600"
        strokeOpacity="0.35"
        strokeDasharray="4 4"
      />

      <line
        x1={padLeft}
        y1={zeroY}
        x2={padLeft + plotW}
        y2={zeroY}
        stroke="#111111"
        strokeWidth="1"
        strokeOpacity="0.55"
      />

      <text x={padLeft - 8} y={accTop + 4} textAnchor="end" className="svg-axis-label">
        +{windowCfg.acceptable_ms}
      </text>
      <text x={padLeft - 8} y={perfTop + 4} textAnchor="end" className="svg-axis-label">
        +{windowCfg.perfect_ms}
      </text>
      <text x={padLeft - 8} y={zeroY + 4} textAnchor="end" className="svg-axis-label strong">
        0 ms
      </text>
      <text x={padLeft - 8} y={perfBot + 4} textAnchor="end" className="svg-axis-label">
        −{windowCfg.perfect_ms}
      </text>
      <text x={padLeft - 8} y={accBot + 4} textAnchor="end" className="svg-axis-label">
        −{windowCfg.acceptable_ms}
      </text>

      <text x={padLeft + 6} y={padTop + 12} className="svg-zone-hint">
        Tarde (+)
      </text>
      <text x={padLeft + 6} y={padTop + plotH - 5} className="svg-zone-hint">
        Temprano (−)
      </text>

      {measureTicks.map((tick) => {
        const x = xToSvg(tick.idx);
        return (
          <g key={`m-${tick.measure}-${tick.idx}`}>
            <line
              x1={x}
              y1={padTop}
              x2={x}
              y2={padTop + plotH}
              stroke="#E5E5E5"
              strokeWidth="1"
            />
            <text x={x} y={height - 14} textAnchor="middle" className="svg-axis-label">
              C.{tick.measure}
            </text>
          </g>
        );
      })}

      {report.events.map((ev, idx) => {
        const x = xToSvg(idx);
        const offset = useCentered
          ? (ev.centered_offset_ms ??
            (ev.timing_offset_ms !== null
              ? ev.timing_offset_ms - report.mean_offset_ms
              : null))
          : ev.timing_offset_ms;
        const isMiss = offset === null;
        const y = isMiss ? padTop + plotH - 4 : yToSvg(offset);
        const fill = pointColor(offset, ev.visual_status);
        const label = isMiss
          ? `Compás ${ev.unrolled_measure} · Perdida`
          : `Compás ${ev.unrolled_measure} · ${offset > 0 ? '+' : ''}${offset.toFixed(1)} ms${
              useCentered ? ' (centrado)' : ` (${ev.timing_rating})`
            }`;

        return (
          <g key={ev.event_id}>
            {!isMiss && (
              <line
                x1={x}
                y1={zeroY}
                x2={x}
                y2={y}
                stroke={fill}
                strokeOpacity="0.22"
                strokeWidth="1"
              />
            )}
            {isMiss ? (
              <path
                d={`M ${x - 3.5} ${y - 3.5} L ${x + 3.5} ${y + 3.5} M ${x + 3.5} ${y - 3.5} L ${x - 3.5} ${y + 3.5}`}
                stroke={fill}
                strokeWidth="1.6"
              >
                <title>{label}</title>
              </path>
            ) : (
              <circle cx={x} cy={y} r="3.8" fill={fill} stroke="#FFFFFF" strokeWidth="1">
                <title>{label}</title>
              </circle>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function ReportView({
  report,
  scoreTitle,
  speedFactor,
  studentName,
  studentCourse,
  onPracticeAgain,
  onClose,
  onCertifySubmission,
  certifyLabel,
  hideRawExports = false,
  initialChileanGradeScale = false,
  untimedTrainingMode = false,
  inputSource = 'keyboard',
  twoHandMode = false,
  hasMelodicPitch,
}: ReportViewProps) {
  const [scatterCentered, setScatterCentered] = useState(false);
  const [showChileanGrade, setShowChileanGrade] = useState(initialChileanGradeScale);
  const chileanGrade = scorePctToChileanGrade(report.total_score, 0.6);

  const meanSign = report.mean_offset_ms > 0 ? '+' : '';
  const speedPct = Math.round(speedFactor * 100);
  const centeredScore = report.centered_score ?? report.total_score;
  const consistencySd = report.pure_consistency_sd_ms ?? report.std_dev_ms;
  const voiceEntries = Object.values(report.voice_breakdown ?? {});
  const structuralErrors = report.structural_errors ?? [];
  const windowCfg = PROFILE_WINDOWS[report.profile];
  const exportMeta = {
    scoreTitle,
    studentName,
    studentCourse,
    speedFactor,
    inputSource,
    twoHandMode,
    hasMelodicPitch,
    untimedTrainingMode,
    useCenteredScatter: scatterCentered,
  };
  const isMelodicReport = hasMelodicPitch ?? Boolean(report.pitch_summary);
  const totalExactPct =
    report.total_events > 0
      ? Math.round((report.perfect_events / report.total_events) * 100)
      : 0;
  const totalGradablePitchEvents =
    report.events.filter((ev) => ev.expected_midi !== null && ev.expected_midi !== undefined)
      .length || report.total_events;
  const pitchVm = report.pitch_summary
    ? buildPitchSummaryViewModel(report.pitch_summary, totalGradablePitchEvents, inputSource)
    : null;
  const diagnosticProse = formatDiagnosticSummaryForInput(
    report.diagnostic_summary,
    inputSource,
    report.pitch_summary
  );

  const handleExportJSON = () => {
    const filename = `${sanitizeFilename(scoreTitle)}_reporte.json`;
    downloadTextFile(filename, reportToJSON(report, exportMeta), 'application/json;charset=utf-8');
  };

  const handleExportCSV = () => {
    const filename = `${sanitizeFilename(scoreTitle)}_reporte.csv`;
    downloadTextFile(filename, reportToCSV(report, exportMeta), 'text/csv;charset=utf-8');
  };

  const handlePrintPDF = () => {
    printEditorialReport(report, exportMeta);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="report-title">
      <div className="modal-panel modal-panel-wide">
        <header className="modal-header">
          <div>
            <p className="report-eyebrow">
              Reporte Pedagógico v2 · Perfil {report.profile} · {speedPct}%
              {!report.evaluate_dynamics ? ' · Sin dinámicas' : ''}
              {report.pitch_summary ? ' · Melódico' : ''}
              {studentName ? ` · ${studentName}` : ''}
              {studentCourse ? ` (${studentCourse})` : ''}
            </p>
            <h2 id="report-title">{scoreTitle}</h2>
          </div>
          <button
            type="button"
            className="btn-icon no-print"
            onClick={onClose}
            aria-label="Cerrar reporte"
          >
            ✕
          </button>
        </header>

        <div className="report-body">
          {untimedTrainingMode && (
            <div className="inline-note success">
              <strong>Modo Entrenamiento sin cronómetro:</strong> usa este resumen como guía formativa de lectura y percepción (sin presión evaluativa).
            </div>
          )}

          {/* Headline KPI Strip */}
          <div className={`report-kpi-grid ${showChileanGrade ? 'report-kpi-grid-5' : 'report-kpi-grid-5'}`}>
            <div className="kpi-card">
              <span className="metric-label">Puntaje Absoluto</span>
              <span
                className={`kpi-number tabular ${
                  report.total_score >= 85
                    ? 'accent-green'
                    : report.total_score >= 60
                      ? 'accent-yellow'
                      : 'accent-red'
                }`}
              >
                {report.total_score.toFixed(1)}
                <small>/100</small>
              </span>
              {showChileanGrade && (
                <span
                  className="kpi-sub tabular strong"
                  style={{ color: chileanGrade >= 4.0 ? '#0E6027' : '#B24600' }}
                >
                  Nota {formatChileanGrade(chileanGrade)} · 60% exig.
                </span>
              )}
            </div>

            <div className="kpi-card">
              <span className="metric-label">Precisión Centrada</span>
              <span
                className={`kpi-number tabular ${
                  centeredScore >= 85
                    ? 'accent-green'
                    : centeredScore >= 60
                      ? 'accent-yellow'
                      : 'accent-red'
                }`}
              >
                {centeredScore.toFixed(1)}
                <small>/100</small>
              </span>
              <span className="kpi-sub">Consistencia pura</span>
            </div>

            <div className="kpi-card">
              <span className="metric-label">Desvío medio</span>
              <span className="kpi-number tabular">
                {meanSign}
                {report.mean_offset_ms.toFixed(1)}
                <small> ms</small>
              </span>
              <span className="kpi-sub">{TENDENCY_LABELS[report.tendency]}</span>
            </div>

            <div className="kpi-card">
              <span className="metric-label">SD (dispersión)</span>
              <span className="kpi-number tabular">
                {consistencySd.toFixed(1)}
                <small> ms</small>
              </span>
              <span className="kpi-sub">Estabilidad interna</span>
            </div>

            <div className="kpi-card">
              <span className="metric-label">Notas respondidas</span>
              <span className="kpi-number tabular">
                {report.hit_events}
                <small>/{report.total_events}</small>
              </span>
              <span className="kpi-sub">
                {report.perfect_events}/{report.total_events} exactas ({totalExactPct}%) · {report.missed_events} omitidas
              </span>
            </div>
          </div>

          {/* Pedagogical Diagnostic Summary */}
          {diagnosticProse && (
            <div className="diagnostic-card">
              <span className="metric-label">Diagnóstico pedagógico</span>
              <p>{diagnosticProse}</p>
            </div>
          )}

          {/* Timing Scatter Plot with Absolute / Centered toggle */}
          <div className="scatter-wrapper">
            <div className="scatter-header">
              <div className="scatter-title-group">
                <h3>Dispersión de timing (ms por evento)</h3>
                <div className="segmented segmented-compact no-print">
                  <button
                    type="button"
                    className={`seg-btn ${!scatterCentered ? 'active' : ''}`}
                    onClick={() => setScatterCentered(false)}
                  >
                    Absoluto
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${scatterCentered ? 'active' : ''}`}
                    onClick={() => setScatterCentered(true)}
                  >
                    Centrado
                  </button>
                </div>
              </div>
              <div className="scatter-legend">
                <span>
                  <i className="dot" style={{ background: STATUS_COLORS.green }} />
                  ±{windowCfg.perfect_ms} ms
                </span>
                <span>
                  <i className="dot" style={{ background: STATUS_COLORS.yellow }} />
                  ±{windowCfg.good_ms} ms
                </span>
                <span>
                  <i className="dot" style={{ background: STATUS_COLORS.red }} />
                  &gt; ±{windowCfg.acceptable_ms} ms
                </span>
              </div>
            </div>
            <TimingScatterPlot report={report} useCentered={scatterCentered} />
          </div>

          {/* Structural Errors */}
          <section className="report-section">
            <h3>Errores estructurales ({structuralErrors.length})</h3>
            {structuralErrors.length === 0 ? (
              <div className="inline-note success">
                0 errores estructurales de subdivisión, silencios apurados ni figuras omitidas.
              </div>
            ) : (
              <div className="table-scroll">
                <table className="editorial-table">
                  <thead>
                    <tr>
                      <th>Compás</th>
                      <th>Tipo</th>
                      <th>Ratio IOI</th>
                      <th>Descripción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {structuralErrors.map((se, i) => (
                      <tr key={`${se.event_id}-${se.type}-${i}`}>
                        <td className="tabular strong">C. {se.unrolled_measure}</td>
                        <td>{STRUCTURAL_LABELS[se.type] ?? se.type}</td>
                        <td className="tabular">{se.ratio.toFixed(2)}×</td>
                        <td>{se.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Voice Breakdown */}
          {voiceEntries.length > 0 && (
            <section className="report-section">
              <h3>Desglose por voz</h3>
              <div className="voice-breakdown-grid">
                {voiceEntries.map((vb) => {
                  const stats = formatVoiceBreakdownStats(vb);
                  const voiceLabel = resolveVoiceDisplayLabel(vb.voice, vb.label, {
                    twoHandMode,
                    hasMelodicPitch: isMelodicReport,
                    totalVoices: voiceEntries.length,
                    scoreTitle,
                  });
                  return (
                    <div key={vb.voice} className="voice-card">
                      <div className="voice-card-header">
                        <strong>{voiceLabel}</strong>
                        <span
                          className={`tabular strong ${
                            vb.score >= 85
                              ? 'accent-green'
                              : vb.score >= 60
                                ? 'accent-yellow'
                                : 'accent-red'
                          }`}
                        >
                          {vb.score.toFixed(1)}/100
                        </span>
                      </div>
                      <div className="voice-card-stats tabular">
                        <span>
                          Respondidas: {stats.respondedEvents}/{stats.totalEvents} ({stats.respondedPct}%)
                        </span>
                        <span>
                          Exactas en tiempo: {stats.exactEvents}/{stats.totalEvents} ({stats.exactPct}%)
                        </span>
                        <span>
                          Aprobadas en tolerancia: {stats.approvedInToleranceEvents}/{stats.totalEvents} ({stats.approvedInTolerancePct}%)
                        </span>
                        <span>
                          Desvío: {vb.mean_offset_ms > 0 ? '+' : ''}
                          {vb.mean_offset_ms.toFixed(1)} ms
                        </span>
                        <span>SD: {vb.std_dev_ms.toFixed(1)} ms</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Pitch Summary (when melodic evaluation active) */}
          {pitchVm && (
            <section className="report-section">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <h3 style={{ margin: 0 }}>Resumen de altura (afinación)</h3>
                <span className="score-feature-pill">{pitchVm.captureModeLabel}</span>
              </div>
              {pitchVm.showCents ? (
                <div className="report-kpi-grid">
                  <div className="kpi-card">
                    <span className="metric-label">Notas evaluadas</span>
                    <span className="kpi-number tabular">
                      {pitchVm.evaluatedEvents}
                      <small>/{pitchVm.totalGradablePitchEvents}</small>
                    </span>
                    <span className="kpi-sub">Con altura registrada</span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Alturas correctas</span>
                    <span className="kpi-number tabular accent-green">
                      {pitchVm.correctPitchEvents}
                      <small>/{pitchVm.evaluatedEvents}</small>
                    </span>
                    <span className="kpi-sub">{pitchVm.accuracyPct.toFixed(1)}% exactas</span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Error medio</span>
                    <span className="kpi-number tabular">
                      {(pitchVm.meanCentsError ?? 0) > 0 ? '+' : ''}
                      {(pitchVm.meanCentsError ?? 0).toFixed(1)}
                      <small> ¢</small>
                    </span>
                    <span className="kpi-sub">Afinación continua</span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Error absoluto medio</span>
                    <span className="kpi-number tabular">
                      {(pitchVm.absCentsError ?? 0).toFixed(1)}
                      <small> ¢</small>
                    </span>
                    <span className="kpi-sub">Afinación continua</span>
                  </div>
                </div>
              ) : (
                <div className="report-kpi-grid">
                  <div className="kpi-card">
                    <span className="metric-label">Notas evaluadas</span>
                    <span className="kpi-number tabular">
                      {pitchVm.evaluatedEvents}
                      <small>/{pitchVm.totalGradablePitchEvents}</small>
                    </span>
                    <span className="kpi-sub">Con altura registrada</span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Alturas correctas</span>
                    <span className="kpi-number tabular accent-green">
                      {pitchVm.correctPitchEvents}
                      <small>/{pitchVm.evaluatedEvents}</small>
                    </span>
                    <span className="kpi-sub">{pitchVm.accuracyPct.toFixed(1)}% exactas</span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Desvíos de nota / semitono</span>
                    <span
                      className={`kpi-number tabular ${
                        pitchVm.pitchErrors > 0 ? 'accent-red' : 'accent-green'
                      }`}
                    >
                      {pitchVm.pitchErrors}
                    </span>
                    <span className="kpi-sub">
                      {pitchVm.pitchErrors === 1
                        ? '1 error de altura'
                        : `${pitchVm.pitchErrors} errores de altura`}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="metric-label">Precisión tonal</span>
                    <span
                      className={`kpi-number tabular ${
                        pitchVm.accuracyPct >= 85
                          ? 'accent-green'
                          : pitchVm.accuracyPct >= 60
                            ? 'accent-yellow'
                            : 'accent-red'
                      }`}
                    >
                      {pitchVm.accuracyPct.toFixed(1)}
                      <small>%</small>
                    </span>
                    <span className="kpi-sub">Captura discreta</span>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Error category breakdown */}
          <section className="report-section">
            <h3>Errores por categoría</h3>
            <div className="error-category-grid error-category-grid-5">
              {(Object.keys(ERROR_LABELS) as ErrorCategory[]).map((cat) => (
                <div key={cat} className="error-category-card">
                  <span className="metric-label">{ERROR_LABELS[cat]}</span>
                  <span
                    className={`error-count tabular ${
                      (report.error_counts[cat] ?? 0) > 0 ? 'accent-red' : 'accent-green'
                    }`}
                  >
                    {report.error_counts[cat] ?? 0}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Measure breakdown table */}
          <section className="report-section">
            <h3>Precisión por compás</h3>
            <div className="table-scroll">
              <table className="editorial-table">
                <thead>
                  <tr>
                    <th>Compás</th>
                    <th>Respondidas (notas)</th>
                    <th>Exactas en tiempo</th>
                    <th>% Exactas</th>
                    <th>Desvío medio</th>
                    <th>Fantasmas</th>
                  </tr>
                </thead>
                <tbody>
                  {report.measure_breakdown.map((m) => (
                    <tr
                      key={`${m.unrolled_measure}-${m.measure}`}
                      className={m.accuracy_pct < 75 ? 'row-weak' : undefined}
                    >
                      <td className="tabular strong">C. {m.unrolled_measure}</td>
                      <td className="tabular">
                        {m.hit_events}/{m.total_events} notas
                      </td>
                      <td className="tabular">
                        {m.perfect_events}/{m.total_events}
                      </td>
                      <td>
                        <div className="bar-cell">
                          <div className="bar-track">
                            <div
                              className="bar-fill"
                              style={{
                                width: `${Math.max(0, Math.min(100, m.accuracy_pct))}%`,
                                background:
                                  m.accuracy_pct >= 85
                                    ? STATUS_COLORS.green
                                    : m.accuracy_pct >= 60
                                      ? STATUS_COLORS.yellow
                                      : STATUS_COLORS.red,
                              }}
                            />
                          </div>
                          <span className="tabular">{m.accuracy_pct.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="tabular">
                        {m.mean_offset_ms > 0 ? '+' : ''}
                        {m.mean_offset_ms.toFixed(1)} ms
                      </td>
                      <td className="tabular">{m.ghost_notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <footer className="modal-footer modal-footer-split no-print">
          <div className="footer-left-actions">
            {!hideRawExports && (
              <>
                <button type="button" className="btn-hairline btn-sm" onClick={handleExportJSON}>
                  Exportar JSON
                </button>
                <button type="button" className="btn-hairline btn-sm" onClick={handleExportCSV}>
                  Exportar CSV
                </button>
              </>
            )}
            <button type="button" className="btn-hairline btn-sm" onClick={handlePrintPDF}>
              Imprimir PDF
            </button>
            <button
              type="button"
              className={`btn-hairline btn-sm ${showChileanGrade ? 'active-toggle' : ''}`}
              aria-pressed={showChileanGrade}
              onClick={() => setShowChileanGrade((v) => !v)}
              title="Escala chilena 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP)"
            >
              {showChileanGrade ? `Nota 2,0–7,0: ${formatChileanGrade(chileanGrade)}` : 'Ver nota 2,0–7,0 (60%)'}
            </button>
          </div>
          <div className="footer-right-actions">
            <button type="button" className="btn-hairline" onClick={onClose}>
              Cerrar
            </button>
            <button
              type="button"
              className={onCertifySubmission ? 'btn-hairline' : 'btn-primary'}
              onClick={onPracticeAgain}
            >
              Volver a practicar
            </button>
            {onCertifySubmission && (
              <button
                type="button"
                className="btn-primary"
                onClick={onCertifySubmission}
              >
                {certifyLabel ?? 'Enviar y certificar entrega'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
