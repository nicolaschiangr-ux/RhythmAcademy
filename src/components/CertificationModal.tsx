import { useMemo } from 'react';
import type { PedagogicalReport } from '@rhythm-academy/judge-core';
import type {
  AssignmentRecord,
  EmailDeliveryStatus,
  OfflineQueuedSubmission,
  SubmissionReceipt,
  WeakMeasureSummary,
} from '../contracts/classroomTypes';
import { printCertificationReceipt } from '../classroom/exporters';

export interface CertificationModalProps {
  open: boolean;
  report: PedagogicalReport;
  assignment: AssignmentRecord;
  courseName: string;
  attemptNumberPreview: number;
  maxAttempts: number;
  studentName: string;
  studentEmail: string;
  isSubmitting: boolean;
  receipt: SubmissionReceipt | null;
  queuedOffline: OfflineQueuedSubmission | null;
  errorMessage: string | null;
  onSubmitAndCertify: () => void;
  onRetrySync?: () => void;
  onPrintReceipt?: (receipt: SubmissionReceipt) => void;
  onBackToUnits: () => void;
  onPracticeAgain: () => void;
  onClose: () => void;
}

const TENDENCY_LABELS: Record<'rushing' | 'dragging' | 'balanced', string> = {
  rushing: 'Apurado (temprano)',
  dragging: 'Atrasado (tarde)',
  balanced: 'Equilibrado',
};

const EMAIL_STATUS_META: Record<
  EmailDeliveryStatus,
  { label: string; className: string }
> = {
  sent: {
    label: 'Correo verificador enviado',
    className: 'status-green',
  },
  skipped: {
    label: 'Correo omitido (sin cuota/modo local)',
    className: 'status-amber',
  },
  failed: {
    label: 'No se pudo enviar correo',
    className: 'status-red',
  },
};

function formatDateEsCL(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('es-CL', {
    dateStyle: 'full',
    timeStyle: 'medium',
  });
}

function scoreColorClass(score: number): string {
  if (score >= 85) return 'accent-green';
  if (score >= 60) return 'accent-yellow';
  return 'accent-red';
}

export function CertificationModal({
  open,
  report,
  assignment,
  courseName,
  attemptNumberPreview,
  maxAttempts,
  studentName,
  studentEmail,
  isSubmitting,
  receipt,
  queuedOffline,
  errorMessage,
  onSubmitAndCertify,
  onRetrySync,
  onPrintReceipt,
  onBackToUnits,
  onPracticeAgain,
  onClose,
}: CertificationModalProps) {
  const weakestMeasures: WeakMeasureSummary[] = useMemo(() => {
    if (receipt && receipt.weakest_measures.length > 0) {
      return receipt.weakest_measures;
    }
    return [...report.measure_breakdown]
      .sort((a, b) => a.accuracy_pct - b.accuracy_pct)
      .slice(0, 5)
      .map((m) => ({
        measure: m.measure,
        unrolled_measure: m.unrolled_measure,
        accuracy_pct: m.accuracy_pct,
        hit_events: m.hit_events,
        total_events: m.total_events,
        mean_offset_ms: m.mean_offset_ms,
      }));
  }, [receipt, report.measure_breakdown]);

  if (!open) return null;

  const centeredScore = receipt
    ? receipt.centered_score
    : (report.centered_score ?? report.total_score);
  const totalScore = receipt ? receipt.total_score : report.total_score;
  const meanOffsetMs = receipt ? receipt.mean_offset_ms : report.mean_offset_ms;
  const stdDevMs = receipt
    ? receipt.std_dev_ms
    : (report.pure_consistency_sd_ms ?? report.std_dev_ms);
  const tendency = receipt ? receipt.tendency : report.tendency;
  const structuralCount = receipt
    ? receipt.structural_error_count
    : (report.structural_errors?.length ?? 0);

  const handlePrint = () => {
    if (!receipt) return;
    if (onPrintReceipt) {
      onPrintReceipt(receipt);
    } else {
      printCertificationReceipt(receipt);
    }
  };

  const emailMeta = receipt ? EMAIL_STATUS_META[receipt.email_status] : null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cert-modal-title"
    >
      <div className="modal-panel modal-panel-cert">
        <header className="modal-header">
          <div>
            <p className="report-eyebrow">
              {courseName} · {assignment.title}
            </p>
            <h2 id="cert-modal-title">
              {receipt
                ? 'Entrega certificada'
                : queuedOffline
                  ? 'Entrega guardada sin conexión'
                  : 'Certificar entrega oficial'}
            </h2>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Cerrar certificación"
          >
            ✕
          </button>
        </header>

        <div className="modal-body">
          {receipt && (
            <div className="cert-card">
              <div className="cert-card-top">
                <div>
                  <span className="report-eyebrow">Comprobante verificable HMAC-SHA256</span>
                  <div className="cert-code tabular">{receipt.receipt_code}</div>
                </div>
                {emailMeta && (
                  <span className={`status-pill ${emailMeta.className}`}>{emailMeta.label}</span>
                )}
              </div>

              <div className="cert-meta-grid">
                <div>
                  <span className="metric-label">Estudiante</span>
                  <strong>{receipt.student_name}</strong>
                  <div className="cal-hint">{receipt.student_email}</div>
                </div>
                <div>
                  <span className="metric-label">Intento registrado</span>
                  <strong className="tabular">
                    {receipt.attempt_number} de {receipt.max_attempts}
                  </strong>
                </div>
                <div>
                  <span className="metric-label">Sello de servidor</span>
                  <strong className="tabular">{formatDateEsCL(receipt.server_timestamp_iso)}</strong>
                </div>
              </div>

              {receipt.idempotent_replay && (
                <div className="inline-note">
                  Entrega ya registrada previamente (protección idempotente): no se duplicó el
                  intento ni el comprobante.
                </div>
              )}

              <div className="cert-actions-inline">
                <button type="button" className="btn-primary btn-sm" onClick={handlePrint}>
                  Imprimir / Descargar PDF
                </button>
              </div>
            </div>
          )}

          {!receipt && queuedOffline && (
            <div className="cert-card cert-card-offline" role="status">
              <div className="cert-card-top">
                <div>
                  <span className="status-pill status-amber">Pendiente de envío</span>
                  <h3 className="cert-offline-title">
                    Tu evaluación quedó resguardada localmente
                  </h3>
                </div>
              </div>
              <p className="cal-desc">
                No fue posible conectar con el servidor de aula. Tu intento se sincronizará
                automáticamente apenas regrese la conexión a internet, manteniendo su número de
                identidad único sin duplicarse.
              </p>
              <div className="cert-seal-row">
                <span className="metric-label">Sello local de integridad (SHA-256)</span>
                <code className="mono-inline tabular">
                  {queuedOffline.integrity_hash.slice(0, 20)}…
                </code>
              </div>
              {onRetrySync && (
                <div className="cert-actions-inline">
                  <button type="button" className="btn-hairline btn-sm" onClick={onRetrySync}>
                    Reintentar sincronización
                  </button>
                </div>
              )}
            </div>
          )}

          {!receipt && !queuedOffline && (
            <div className="cert-pre-header">
              <div>
                <span className="metric-label">Estudiante</span>
                <div>
                  <strong>{studentName}</strong> · <span className="cal-hint">{studentEmail}</span>
                </div>
              </div>
              <span className="status-pill status-neutral tabular">
                Intento {attemptNumberPreview} de {maxAttempts}
              </span>
            </div>
          )}

          {errorMessage && (
            <div className="cal-error" role="alert">
              {errorMessage}
            </div>
          )}

          {/* Summary KPI strip */}
          <div className="report-kpi-grid cert-kpi-grid">
            <div className="kpi-card">
              <span className="metric-label">Puntaje Absoluto</span>
              <span className={`kpi-number tabular ${scoreColorClass(totalScore)}`}>
                {totalScore.toFixed(1)}
                <small>/100</small>
              </span>
            </div>
            <div className="kpi-card">
              <span className="metric-label">Precisión Centrada</span>
              <span className={`kpi-number tabular ${scoreColorClass(centeredScore)}`}>
                {centeredScore.toFixed(1)}
                <small>/100</small>
              </span>
            </div>
            <div className="kpi-card">
              <span className="metric-label">Desvío medio</span>
              <span className="kpi-number tabular">
                {meanOffsetMs > 0 ? '+' : ''}
                {meanOffsetMs.toFixed(1)}
                <small> ms</small>
              </span>
              <span className="kpi-sub">{TENDENCY_LABELS[tendency]}</span>
            </div>
            <div className="kpi-card">
              <span className="metric-label">SD · Estructurales</span>
              <span className="kpi-number tabular">
                {stdDevMs.toFixed(1)}
                <small> ms</small>
              </span>
              <span className="kpi-sub tabular">
                {structuralCount}{' '}
                {structuralCount === 1 ? 'error estructural' : 'errores estructurales'}
              </span>
            </div>
          </div>

          {weakestMeasures.length > 0 && (
            <section className="report-section">
              <h3>Compases más débiles</h3>
              <div className="table-scroll">
                <table className="editorial-table">
                  <thead>
                    <tr>
                      <th>Compás</th>
                      <th>Aciertos</th>
                      <th>Precisión</th>
                      <th>Desvío medio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weakestMeasures.map((m) => (
                      <tr
                        key={`${m.unrolled_measure}-${m.measure}`}
                        className={m.accuracy_pct < 75 ? 'row-weak' : undefined}
                      >
                        <td className="tabular strong">C. {m.unrolled_measure}</td>
                        <td className="tabular">
                          {m.hit_events}/{m.total_events}
                        </td>
                        <td className="tabular">{m.accuracy_pct.toFixed(0)}%</td>
                        <td className="tabular">
                          {m.mean_offset_ms > 0 ? '+' : ''}
                          {m.mean_offset_ms.toFixed(1)} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {!receipt && !queuedOffline && (
            <div className="cert-cta-block">
              <button
                type="button"
                className="btn-primary cert-submit-btn"
                disabled={isSubmitting}
                onClick={onSubmitAndCertify}
              >
                {isSubmitting ? 'Certificando en servidor…' : 'Enviar y certificar entrega'}
              </button>
              <span className="cal-hint">
                Si pierdes conexión, la entrega se guardará en cola local segura para enviarse
                después.
              </span>
            </div>
          )}
        </div>

        <footer className="modal-footer modal-footer-split">
          <div className="footer-left-actions">
            {!receipt && !queuedOffline && (
              <button type="button" className="btn-hairline" onClick={onClose}>
                Cerrar
              </button>
            )}
          </div>
          <div className="footer-right-actions">
            <button type="button" className="btn-hairline" onClick={onPracticeAgain}>
              Practicar de nuevo
            </button>
            <button
              type="button"
              className={receipt || queuedOffline ? 'btn-primary' : 'btn-hairline'}
              onClick={onBackToUnits}
            >
              Volver a unidades
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
