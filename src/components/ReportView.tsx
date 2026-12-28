import {
  PROFILE_WINDOWS,
  type ErrorCategory,
  type PedagogicalReport,
  type VisualFeedbackStatus,
} from '@rhythm-academy/judge-core';

interface ReportViewProps {
  report: PedagogicalReport;
  scoreTitle: string;
  speedFactor: number;
  onPracticeAgain: () => void;
  onClose: () => void;
}

const TENDENCY_LABELS: Record<PedagogicalReport['tendency'], string> = {
  rushing: 'Apurado (temprano)',
  dragging: 'Atrasado (tarde)',
  balanced: 'Equilibrado',
};

const ERROR_LABELS: Record<ErrorCategory, string> = {
  timing: 'Tiempo',
  articulation_duration: 'Articulación / duración',
  dynamics: 'Dinámica',
  ghost_note: 'Notas fantasma',
};

const STATUS_COLORS: Record<VisualFeedbackStatus, string> = {
  green: '#15803D',
  yellow: '#B45309',
  red: '#B91C1C',
};

function TimingScatterPlot({ report }: { report: PedagogicalReport }) {
  const windowCfg = PROFILE_WINDOWS[report.profile];
  const width = 760;
  const height = 240;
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

  // Measure tick positions (deduplicated)
  const measureTicks: { idx: number; measure: number }[] = [];
  let prevMeasure = -1;
  report.events.forEach((ev, idx) => {
    if (ev.unrolled_measure !== prevMeasure) {
      measureTicks.push({ idx, measure: ev.unrolled_measure });
      prevMeasure = ev.unrolled_measure;
    }
  });

  return (
    <div className="scatter-wrapper">
      <div className="scatter-header">
        <h3>Dispersión de timing (ms por evento)</h3>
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

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="scatter-svg"
        role="img"
        aria-label="Gráfico de dispersión de precisión temporal en milisegundos"
      >
        {/* Tolerance bands */}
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

        {/* Acceptable boundary dashed lines */}
        <line
          x1={padLeft}
          y1={accTop}
          x2={padLeft + plotW}
          y2={accTop}
          stroke="#B91C1C"
          strokeOpacity="0.35"
          strokeDasharray="4 4"
        />
        <line
          x1={padLeft}
          y1={accBot}
          x2={padLeft + plotW}
          y2={accBot}
          stroke="#B91C1C"
          strokeOpacity="0.35"
          strokeDasharray="4 4"
        />

        {/* Zero center line */}
        <line
          x1={padLeft}
          y1={zeroY}
          x2={padLeft + plotW}
          y2={zeroY}
          stroke="#111111"
          strokeWidth="1"
          strokeOpacity="0.55"
        />

        {/* Y axis labels */}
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

        {/* Subtle orientation tags */}
        <text x={padLeft + 6} y={padTop + 12} className="svg-zone-hint">
          Tarde (+)
        </text>
        <text x={padLeft + 6} y={padTop + plotH - 5} className="svg-zone-hint">
          Temprano (−)
        </text>

        {/* Measure vertical guides */}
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
              <text
                x={x}
                y={height - 14}
                textAnchor="middle"
                className="svg-axis-label"
              >
                C.{tick.measure}
              </text>
            </g>
          );
        })}

        {/* Data points */}
        {report.events.map((ev, idx) => {
          const x = xToSvg(idx);
          const isMiss = ev.timing_offset_ms === null;
          const y = isMiss ? padTop + plotH - 4 : yToSvg(ev.timing_offset_ms ?? 0);
          const fill = STATUS_COLORS[ev.visual_status];
          const label = isMiss
            ? `Compás ${ev.unrolled_measure} · Perdida`
            : `Compás ${ev.unrolled_measure} · ${ev.timing_offset_ms! > 0 ? '+' : ''}${ev.timing_offset_ms!.toFixed(1)} ms (${ev.timing_rating})`;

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
    </div>
  );
}

export function ReportView({
  report,
  scoreTitle,
  speedFactor,
  onPracticeAgain,
  onClose,
}: ReportViewProps) {
  const meanSign = report.mean_offset_ms > 0 ? '+' : '';
  const speedPct = Math.round(speedFactor * 100);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="report-title">
      <div className="modal-panel modal-panel-wide">
        <header className="modal-header">
          <div>
            <p className="report-eyebrow">
              Reporte Pedagógico · Perfil {report.profile} · {speedPct}%
              {!report.evaluate_dynamics ? ' · Sin dinámicas' : ''}
            </p>
            <h2 id="report-title">{scoreTitle}</h2>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Cerrar reporte"
          >
            ✕
          </button>
        </header>

        <div className="report-body">
          {/* Headline metrics strip */}
          <div className="report-kpi-grid">
            <div className="kpi-card">
              <span className="metric-label">Puntaje total</span>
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
              <span className="metric-label">Desviación estándar</span>
              <span className="kpi-number tabular">
                {report.std_dev_ms.toFixed(1)}
                <small> ms</small>
              </span>
              <span className="kpi-sub">Consistencia rítmica</span>
            </div>

            <div className="kpi-card">
              <span className="metric-label">Notas acertadas</span>
              <span className="kpi-number tabular">
                {report.hit_events}
                <small>/{report.total_events}</small>
              </span>
              <span className="kpi-sub">
                {report.perfect_events} exactas · {report.missed_events} perdidas
              </span>
            </div>
          </div>

          {/* Editorial Timing Scatter Plot */}
          <TimingScatterPlot report={report} />

          {/* Error breakdown */}
          <section className="report-section">
            <h3>Errores por categoría</h3>
            <div className="error-category-grid">
              {(Object.keys(ERROR_LABELS) as ErrorCategory[]).map((cat) => (
                <div key={cat} className="error-category-card">
                  <span className="metric-label">{ERROR_LABELS[cat]}</span>
                  <span
                    className={`error-count tabular ${
                      report.error_counts[cat] > 0 ? 'accent-red' : 'accent-green'
                    }`}
                  >
                    {report.error_counts[cat]}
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
                    <th>Eventos</th>
                    <th>Exactas</th>
                    <th>Precisión</th>
                    <th>Desvío medio</th>
                    <th>Fantasmas</th>
                  </tr>
                </thead>
                <tbody>
                  {report.measure_breakdown.map((m) => (
                    <tr key={`${m.unrolled_measure}-${m.measure}`}>
                      <td className="tabular strong">C. {m.unrolled_measure}</td>
                      <td className="tabular">
                        {m.hit_events}/{m.total_events}
                      </td>
                      <td className="tabular">{m.perfect_events}</td>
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

        <footer className="modal-footer">
          <button type="button" className="btn-hairline" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn-primary" onClick={onPracticeAgain}>
            Volver a practicar
          </button>
        </footer>
      </div>
    </div>
  );
}
