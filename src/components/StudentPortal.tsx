import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  AssignmentRecord,
  IClassroomBackend,
  ReceiptVerificationResult,
  StudentCourseView,
} from '../contracts/classroomTypes';
import type { CloudSettings, StudentCloudSession } from '../classroom/storage';
import { ClassroomBackendError } from '../classroom/backendClient';

export interface StudentPortalProps {
  backend: IClassroomBackend;
  cloudSettings: CloudSettings;
  onCloudSettingsChange: (next: CloudSettings) => void;
  courseView: StudentCourseView | null;
  session: StudentCloudSession;
  onJoinedCourse: (view: StudentCourseView, session: StudentCloudSession) => void;
  onLeaveCourse: () => void;
  onStartAssignment: (assignment: AssignmentRecord) => void;
  pendingQueueCount: number;
  failedQueueCount: number;
  isSyncingQueue: boolean;
  onSyncQueueNow: () => void;
  onOpenCalibration: () => void;
}

const TENDENCY_LABELS: Record<'rushing' | 'dragging' | 'balanced', string> = {
  rushing: 'Apurado',
  dragging: 'Atrasado',
  balanced: 'Equilibrado',
};

function formatDateEsCL(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('es-CL', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function getFriendlyErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ClassroomBackendError) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

function ReceiptVerifierPanel({ backend }: { backend: IClassroomBackend }) {
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReceiptVerificationResult | null>(null);

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!cleaned) {
      setError('Ingresa un código de comprobante (ej. RA-2026-ABCD-EFGH).');
      return;
    }
    setError(null);
    setResult(null);
    setVerifying(true);
    try {
      const res = await backend.verifyReceipt(cleaned);
      setResult(res);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, 'No se pudo verificar el comprobante.'));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="verifier-box">
      <form className="verifier-form" onSubmit={(e) => void handleVerify(e)}>
        <input
          type="text"
          className="input-editorial mono-upper"
          placeholder="RA-2026-XXXX-XXXX"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          aria-label="Código de comprobante a verificar"
        />
        <button type="submit" className="btn-hairline btn-sm" disabled={verifying}>
          {verifying ? 'Verificando…' : 'Verificar'}
        </button>
      </form>

      {error && <div className="cal-error">{error}</div>}

      {result && (
        <div
          className={`verifier-result ${
            result.valid ? 'valid' : result.tampered ? 'tampered' : 'missing'
          }`}
        >
          <div className="verifier-result-header">
            <span
              className={`status-pill ${
                result.valid ? 'status-green' : result.tampered ? 'status-red' : 'status-amber'
              }`}
            >
              {result.valid
                ? 'Firma válida'
                : result.tampered
                  ? 'Alterado / Firma inválida'
                  : 'No encontrado'}
            </span>
            <span className="mono-code tabular">{result.receipt_code}</span>
          </div>
          <p className="verifier-message">{result.message}</p>
          {result.found && (
            <div className="verifier-meta tabular">
              <span>Iniciales: <strong>{result.student_initials ?? '—'}</strong></span>
              <span>Curso: <strong>{result.course_name ?? '—'}</strong></span>
              <span>Asignación: <strong>{result.assignment_title ?? '—'}</strong></span>
              <span>Intento: <strong>{result.attempt_number ?? '—'}</strong></span>
              <span>
                Absoluto:{' '}
                <strong>{result.total_score !== null ? `${result.total_score.toFixed(1)}/100` : '—'}</strong>
              </span>
              <span>
                Centrado:{' '}
                <strong>
                  {result.centered_score !== null ? `${result.centered_score.toFixed(1)}/100` : '—'}
                </strong>
              </span>
              <span>
                Tendencia: <strong>{result.tendency ? TENDENCY_LABELS[result.tendency] : '—'}</strong>
              </span>
              <span>Fecha servidor: <strong>{formatDateEsCL(result.server_timestamp_iso)}</strong></span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function StudentPortal({
  backend,
  cloudSettings,
  onCloudSettingsChange,
  courseView,
  session,
  onJoinedCourse,
  onLeaveCourse,
  onStartAssignment,
  pendingQueueCount,
  failedQueueCount,
  isSyncingQueue,
  onSyncQueueNow,
  onOpenCalibration,
}: StudentPortalProps) {
  const [joinCode, setJoinCode] = useState(session.joinCode || (cloudSettings.useLocalMock ? 'DEMO-2026' : ''));
  const [studentName, setStudentName] = useState(session.studentName || '');
  const [studentEmail, setStudentEmail] = useState(session.studentEmail || '');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [showVerifier, setShowVerifier] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [draftUseMock, setDraftUseMock] = useState(cloudSettings.useLocalMock);
  const [draftApiUrl, setDraftApiUrl] = useState(cloudSettings.apiUrl);
  const [serverSavedNote, setServerSavedNote] = useState<string | null>(null);

  useEffect(() => {
    setDraftUseMock(cloudSettings.useLocalMock);
    setDraftApiUrl(cloudSettings.apiUrl);
  }, [cloudSettings]);

  useEffect(() => {
    if (session.joinCode) setJoinCode(session.joinCode);
    if (session.studentName) setStudentName(session.studentName);
    if (session.studentEmail) setStudentEmail(session.studentEmail);
  }, [session.joinCode, session.studentName, session.studentEmail]);

  const sortedUnits = useMemo(() => {
    if (!courseView) return [];
    return [...courseView.units]
      .filter((u) => u.visible)
      .sort((a, b) => a.order_index - b.order_index);
  }, [courseView]);

  const assignmentsByUnit = useMemo(() => {
    const map = new Map<string, AssignmentRecord[]>();
    if (!courseView) return map;
    for (const asg of courseView.assignments) {
      if (asg.status === 'draft') continue;
      const list = map.get(asg.unit_id) ?? [];
      list.push(asg);
      map.set(asg.unit_id, list);
    }
    return map;
  }, [courseView]);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const code = joinCode.trim().toUpperCase();
    const name = studentName.trim();
    const email = studentEmail.trim().toLowerCase();

    if (!code) {
      setJoinError('Ingresa el código del curso.');
      return;
    }
    if (!name) {
      setJoinError('Ingresa tu nombre completo.');
      return;
    }
    if (!email || !email.includes('@')) {
      setJoinError('Ingresa un correo institucional válido.');
      return;
    }

    setJoining(true);
    try {
      const view = await backend.joinCourse({
        joinCode: code,
        studentEmail: email,
        studentName: name,
      });
      onJoinedCourse(view, {
        joinCode: view.course.join_code,
        studentEmail: view.student.email,
        studentName: view.student.full_name,
      });
    } catch (err) {
      setJoinError(getFriendlyErrorMessage(err, 'No se pudo ingresar al curso. Verifica tus datos.'));
    } finally {
      setJoining(false);
    }
  };

  const handleSaveServerSettings = (e: FormEvent) => {
    e.preventDefault();
    setServerSavedNote(null);
    const trimmedUrl = draftApiUrl.trim();
    if (!draftUseMock && !trimmedUrl) {
      setServerSavedNote('Ingresa la URL de la Aplicación Web de Google Apps Script.');
      return;
    }
    onCloudSettingsChange({
      ...cloudSettings,
      useLocalMock: draftUseMock,
      apiUrl: trimmedUrl,
    });
    setServerSavedNote(
      draftUseMock
        ? 'Modo Demo Local activado. Código de prueba: DEMO-2026.'
        : 'Servidor de aula configurado.'
    );
  };

  const totalPendingAlerts = pendingQueueCount + failedQueueCount;

  if (!courseView) {
    return (
      <section className="student-portal student-portal-join">
        <div className="join-card">
          <div className="join-card-header">
            <span className="report-eyebrow">RhythmAcademy · Portal del Estudiante</span>
            <h2 className="editorial-heading">Ingreso a Aula Virtual</h2>
            <p className="modal-subtitle">
              Accede a tus unidades, prácticas y evaluaciones certificadas con tu código de curso.
            </p>
          </div>

          {totalPendingAlerts > 0 && (
            <div className="offline-banner" role="status">
              <div className="offline-banner-text">
                <strong>Pendiente de envío</strong>
                <span>
                  {pendingQueueCount > 0 ? `${pendingQueueCount} en cola` : ''}
                  {pendingQueueCount > 0 && failedQueueCount > 0 ? ' · ' : ''}
                  {failedQueueCount > 0 ? `${failedQueueCount} con error` : ''}
                </span>
              </div>
              <button
                type="button"
                className="btn-hairline btn-sm"
                disabled={isSyncingQueue}
                onClick={onSyncQueueNow}
              >
                {isSyncingQueue ? 'Sincronizando…' : 'Sincronizar ahora'}
              </button>
            </div>
          )}

          <form className="join-form" onSubmit={(e) => void handleJoinSubmit(e)}>
            <div className="form-field">
              <label htmlFor="sp-join-code" className="field-label">
                Código del curso
              </label>
              <input
                id="sp-join-code"
                type="text"
                className="input-editorial mono-upper"
                placeholder="EJ: DEMO-2026"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                autoComplete="off"
              />
            </div>

            <div className="form-field">
              <label htmlFor="sp-student-name" className="field-label">
                Nombre completo
              </label>
              <input
                id="sp-student-name"
                type="text"
                className="input-editorial"
                placeholder="María González"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                autoComplete="name"
              />
            </div>

            <div className="form-field">
              <label htmlFor="sp-student-email" className="field-label">
                Correo institucional
              </label>
              <input
                id="sp-student-email"
                type="email"
                className="input-editorial"
                placeholder="estudiante@institucion.edu"
                value={studentEmail}
                onChange={(e) => setStudentEmail(e.target.value)}
                autoComplete="email"
              />
            </div>

            {joinError && (
              <div className="cal-error" role="alert">
                {joinError}
              </div>
            )}

            <button type="submit" className="btn-primary join-submit-btn" disabled={joining}>
              {joining ? 'Ingresando…' : 'Ingresar al curso'}
            </button>
          </form>

          {cloudSettings.useLocalMock && (
            <div className="inline-note">
              <strong>Modo Demo Local activo:</strong> prueba el flujo completo sin servidor externo
              usando el código <code className="mono-inline">DEMO-2026</code>.
            </div>
          )}

          <div className="join-collapsibles">
            <div className="collapsible-item">
              <button
                type="button"
                className="collapsible-trigger"
                aria-expanded={showVerifier}
                onClick={() => setShowVerifier((prev) => !prev)}
              >
                <span>Verificar comprobante (<code>RA-...</code>)</span>
                <span aria-hidden="true">{showVerifier ? '−' : '+'}</span>
              </button>
              {showVerifier && (
                <div className="collapsible-content">
                  <ReceiptVerifierPanel backend={backend} />
                </div>
              )}
            </div>

            <div className="collapsible-item">
              <button
                type="button"
                className="collapsible-trigger"
                aria-expanded={showServerConfig}
                onClick={() => setShowServerConfig((prev) => !prev)}
              >
                <span>Configurar servidor de aula</span>
                <span aria-hidden="true">{showServerConfig ? '−' : '+'}</span>
              </button>
              {showServerConfig && (
                <div className="collapsible-content">
                  <form className="server-config-form" onSubmit={handleSaveServerSettings}>
                    <div className="segmented segmented-compact">
                      <button
                        type="button"
                        className={`seg-btn ${draftUseMock ? 'active' : ''}`}
                        onClick={() => setDraftUseMock(true)}
                      >
                        Modo Demo Local
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${!draftUseMock ? 'active' : ''}`}
                        onClick={() => setDraftUseMock(false)}
                      >
                        Google Apps Script URL
                      </button>
                    </div>

                    {!draftUseMock && (
                      <div className="form-field">
                        <label htmlFor="sp-api-url" className="field-label">
                          Web App URL
                        </label>
                        <input
                          id="sp-api-url"
                          type="url"
                          className="input-editorial"
                          placeholder="https://script.google.com/macros/s/.../exec"
                          value={draftApiUrl}
                          onChange={(e) => setDraftApiUrl(e.target.value)}
                        />
                      </div>
                    )}

                    <div className="cal-actions-row">
                      <button type="submit" className="btn-hairline btn-sm">
                        Guardar configuración
                      </button>
                      {serverSavedNote && <span className="cal-hint">{serverSavedNote}</span>}
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="student-portal">
      <header className="student-course-header">
        <div className="student-course-meta">
          <span className="report-eyebrow">
            {courseView.course.academic_year} · Código{' '}
            <span className="mono-inline">{courseView.course.join_code}</span>
            {backend.mode === 'local-mock' ? ' · Demo Local' : ''}
          </span>
          <h2 className="editorial-heading">{courseView.course.name}</h2>
          <div className="student-identity-row">
            <span className="student-badge">
              <strong>{courseView.student.full_name}</strong> · {courseView.student.email}
            </span>
          </div>
        </div>

        <div className="student-header-actions">
          <button
            type="button"
            className="btn-hairline btn-sm"
            onClick={() => setShowVerifier((prev) => !prev)}
          >
            Verificar RA-...
          </button>
          <button type="button" className="btn-hairline btn-sm" onClick={onOpenCalibration}>
            Calibración
          </button>
          <button type="button" className="btn-hairline btn-sm" onClick={onLeaveCourse}>
            Cambiar curso
          </button>
        </div>
      </header>

      {totalPendingAlerts > 0 && (
        <div className="offline-banner" role="status">
          <div className="offline-banner-text">
            <strong>Pendiente de envío</strong>
            <span>
              Tienes{' '}
              {pendingQueueCount > 0 ? `${pendingQueueCount} entrega(s) esperando conexión` : ''}
              {pendingQueueCount > 0 && failedQueueCount > 0 ? ' y ' : ''}
              {failedQueueCount > 0 ? `${failedQueueCount} entrega(s) con error de envío` : ''}.
            </span>
          </div>
          <button
            type="button"
            className="btn-hairline btn-sm"
            disabled={isSyncingQueue}
            onClick={onSyncQueueNow}
          >
            {isSyncingQueue ? 'Sincronizando…' : 'Sincronizar ahora'}
          </button>
        </div>
      )}

      {showVerifier && (
        <div className="student-verifier-drawer">
          <div className="student-verifier-drawer-head">
            <span className="field-label">Verificador público de comprobantes</span>
            <button
              type="button"
              className="btn-icon"
              aria-label="Cerrar verificador"
              onClick={() => setShowVerifier(false)}
            >
              ✕
            </button>
          </div>
          <ReceiptVerifierPanel backend={backend} />
        </div>
      )}

      {sortedUnits.length === 0 ? (
        <div className="empty-state-editorial">
          Este curso aún no tiene unidades visibles publicadas por el docente.
        </div>
      ) : (
        <div className="units-stack">
          {sortedUnits.map((unit) => {
            const unitAssignments = assignmentsByUnit.get(unit.unit_id) ?? [];
            return (
              <section key={unit.unit_id} className="unit-section">
                <div className="unit-section-header">
                  <div>
                    <span className="unit-index-label tabular">Unidad {unit.order_index}</span>
                    <h3 className="unit-title">{unit.title}</h3>
                  </div>
                  <span className="unit-count tabular">
                    {unitAssignments.length}{' '}
                    {unitAssignments.length === 1 ? 'asignación' : 'asignaciones'}
                  </span>
                </div>
                {unit.description && <p className="unit-description">{unit.description}</p>}

                {unitAssignments.length === 0 ? (
                  <div className="inline-note">No hay tareas publicadas en esta unidad.</div>
                ) : (
                  <div className="assignment-grid">
                    {unitAssignments.map((asg) => {
                      const progress = courseView.progress_by_assignment[asg.assignment_id];
                      const attemptsUsed = progress?.attempts_used ?? 0;
                      const isClosed = asg.status === 'closed';
                      const isPastDue = Boolean(
                        progress?.past_due ||
                          (asg.due_at_iso && new Date(asg.due_at_iso).getTime() < Date.now())
                      );
                      const isExhausted = attemptsUsed >= asg.max_attempts;
                      const canStart = !isClosed && !isPastDue && !isExhausted;
                      const isCertified = Boolean(progress?.latest_receipt_code);

                      let primaryStatusClass = 'status-neutral';
                      let primaryStatusLabel = 'Pendiente';
                      if (isClosed) {
                        primaryStatusClass = 'status-muted';
                        primaryStatusLabel = 'Cerrada';
                      } else if (isCertified && progress?.latest_receipt_code) {
                        primaryStatusClass = 'status-green';
                        primaryStatusLabel = `Certificada ${progress.latest_receipt_code}`;
                      } else if (isPastDue) {
                        primaryStatusClass = 'status-red';
                        primaryStatusLabel = 'Vencida';
                      } else if (attemptsUsed > 0) {
                        primaryStatusClass = 'status-amber';
                        primaryStatusLabel = `Intentos ${attemptsUsed}/${asg.max_attempts}`;
                      }

                      const ctaLabel =
                        asg.role_mode === 'assessment' ? 'Iniciar evaluación' : 'Practicar';

                      let disabledReason: string | undefined;
                      if (isClosed) disabledReason = 'Esta asignación está cerrada.';
                      else if (isPastDue) disabledReason = 'El plazo de entrega ha vencido.';
                      else if (isExhausted) disabledReason = 'Alcanzaste el máximo de intentos.';

                      return (
                        <article key={asg.assignment_id} className="assignment-card">
                          <div className="assignment-card-top">
                            <span
                              className={`mode-pill ${
                                asg.role_mode === 'assessment' ? 'mode-assessment' : 'mode-practice'
                              }`}
                            >
                              {asg.role_mode === 'assessment' ? 'Evaluación' : 'Práctica'}
                            </span>
                            <div className="assignment-status-group">
                              <span className={`status-pill ${primaryStatusClass}`}>
                                {primaryStatusLabel}
                              </span>
                              {(isCertified || isClosed || isPastDue) && (
                                <span className="status-pill status-neutral tabular">
                                  Intentos {attemptsUsed}/{asg.max_attempts}
                                </span>
                              )}
                              {isPastDue && !isClosed && isCertified && (
                                <span className="status-pill status-red">Vencida</span>
                              )}
                            </div>
                          </div>

                          <h4 className="assignment-title">{asg.title}</h4>

                          {asg.instructions && (
                            <p className="assignment-instructions">{asg.instructions}</p>
                          )}

                          <div className="assignment-pills">
                            <span className="meta-pill">{asg.locked_profile}</span>
                            <span className="meta-pill tabular">{asg.locked_tempo_pct}% tempo</span>
                            <span className="meta-pill">
                              {asg.scoring_rule === 'best_of_n' ? 'Mejor intento' : 'Intento único'}
                            </span>
                            {asg.allow_listen_example && (
                              <span className="meta-pill meta-pill-feature">Escuchar ejemplo</span>
                            )}
                            {asg.allow_wait_mode && (
                              <span className="meta-pill meta-pill-feature">Paso a paso</span>
                            )}
                          </div>

                          <div className="assignment-card-footer">
                            <div className="assignment-footer-meta tabular">
                              {asg.due_at_iso ? (
                                <span>Límite: {formatDateEsCL(asg.due_at_iso)}</span>
                              ) : (
                                <span>Sin fecha límite</span>
                              )}
                              {progress?.best_score !== null && progress?.best_score !== undefined && (
                                <span className="assignment-best-score">
                                  Mejor puntaje: <strong>{progress.best_score.toFixed(1)}/100</strong>
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className={asg.role_mode === 'assessment' ? 'btn-primary btn-sm' : 'btn-hairline btn-sm'}
                              disabled={!canStart}
                              title={disabledReason}
                              onClick={() => onStartAssignment(asg)}
                            >
                              {ctaLabel}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
