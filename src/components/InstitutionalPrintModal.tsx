import { useCallback, useEffect, useMemo, useState } from 'react';
import { LILYPOND_SCORES, findLilyPondScoreById } from '../lilypond/lilypondCatalog';
import {
  detectLocalLilyPond,
  formatLocalLilyPondBadge,
  type LocalLilyPondStatus,
} from '../lilypond/localLilyPondBridge';
import {
  DEFAULT_INSTITUTIONAL_PRINT_CONFIG,
  loadSavedPrintConfig,
  normalizePrintConfig,
  printInstitutionalScoreSheet,
  sanitizeLilyPondSvgForPrint,
  savePrintConfig,
  type InstitutionalPrintConfig,
} from '../print/institutionalPrint';

export interface InstitutionalPrintModalProps {
  open: boolean;
  initialScoreId?: string | null;
  defaultCourse?: string;
  onClose: () => void;
}

export function InstitutionalPrintModal({
  open,
  initialScoreId,
  defaultCourse,
  onClose,
}: InstitutionalPrintModalProps) {
  const [selectedId, setSelectedId] = useState<string>(() => {
    const found = initialScoreId ? findLilyPondScoreById(initialScoreId) : null;
    return found?.id ?? LILYPOND_SCORES[0]?.id ?? '';
  });
  const [draftConfig, setDraftConfig] = useState<Partial<InstitutionalPrintConfig>>(() => ({
    ...DEFAULT_INSTITUTIONAL_PRINT_CONFIG,
    ...loadSavedPrintConfig(),
    ...(defaultCourse ? { course: defaultCourse } : {}),
  }));
  const [customObjective, setCustomObjective] = useState<string>('');
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);
  const [localLpStatus, setLocalLpStatus] = useState<LocalLilyPondStatus | null>(null);

  const refreshLocalLilyPond = useCallback(() => {
    void detectLocalLilyPond().then((status) => setLocalLpStatus(status));
  }, []);

  useEffect(() => {
    if (!open) return;
    refreshLocalLilyPond();
  }, [open, refreshLocalLilyPond]);

  useEffect(() => {
    if (!open) return;
    const found = initialScoreId ? findLilyPondScoreById(initialScoreId) : null;
    if (found) {
      setSelectedId(found.id);
    } else if (!selectedId && LILYPOND_SCORES[0]) {
      setSelectedId(LILYPOND_SCORES[0].id);
    }
    setDraftConfig((prev) => ({
      ...prev,
      ...loadSavedPrintConfig(),
      ...(defaultCourse ? { course: defaultCourse } : {}),
    }));
    setPrintFeedback(null);
  }, [open, initialScoreId, defaultCourse, selectedId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activeEntry = useMemo(() => {
    return findLilyPondScoreById(selectedId) ?? LILYPOND_SCORES[0] ?? null;
  }, [selectedId]);

  const effectiveConfig = useMemo<InstitutionalPrintConfig>(() => {
    return normalizePrintConfig(
      {
        ...draftConfig,
        objective: customObjective.trim()
          ? customObjective
          : activeEntry?.manifest.pedagogy.focus ?? draftConfig.objective,
      },
      activeEntry
    );
  }, [draftConfig, customObjective, activeEntry]);

  const previewSvgMarkup = useMemo(() => {
    if (!activeEntry) return '';
    return sanitizeLilyPondSvgForPrint(activeEntry.svgMarkup);
  }, [activeEntry]);

  if (!open || !activeEntry) return null;

  const meterLabel = `${activeEntry.manifest.score_meta.initial_meter.numerator}/${activeEntry.manifest.score_meta.initial_meter.denominator}`;
  const bpm = Math.round(activeEntry.manifest.score_meta.initial_bpm);
  const measures = activeEntry.manifest.score_meta.total_measures;
  const voicesLabel =
    activeEntry.manifest.score_meta.voices.length >= 2
      ? `${activeEntry.manifest.score_meta.voices.length} voces`
      : '1 voz';

  const handlePrint = () => {
    savePrintConfig({
      ...effectiveConfig,
      objective: '',
    });
    const ok = printInstitutionalScoreSheet(activeEntry, effectiveConfig);
    setPrintFeedback(
      ok
        ? 'Se abrió la hoja Carta lista para imprimir o guardar como PDF.'
        : 'El navegador bloqueó la ventana emergente. Permite ventanas emergentes o imprime desde esta vista previa.'
    );
  };

  return (
    <div
      className="modal-backdrop institutional-print-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inst-print-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel modal-panel-wide institutional-print-modal">
        <header className="modal-header no-print">
          <div>
            <p className="report-eyebrow">
              Hoja Imprimible Carta (US Letter) · GNU LilyPond {activeEntry.manifest.lilypond_version} AOT
            </p>
            <h2 id="inst-print-title">Imprimir / PDF Guía Institucional</h2>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Cerrar guía imprimible"
          >
            ✕
          </button>
        </header>

        <div className="modal-body inst-print-layout">
          <aside className="inst-print-controls no-print" aria-label="Configuración editorial">
            <div className="form-field">
              <label htmlFor="ip-score-select" className="field-label">
                Partitura LilyPond AOT ({LILYPOND_SCORES.length} obras)
              </label>
              <select
                id="ip-score-select"
                className="select-editorial"
                value={activeEntry.id}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setCustomObjective('');
                  setPrintFeedback(null);
                }}
              >
                {LILYPOND_SCORES.map((lp) => (
                  <option key={lp.id} value={lp.id}>
                    [{lp.shortLabel}] {lp.manifest.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="ip-institution" className="field-label">
                Institución / Encabezado
              </label>
              <input
                id="ip-institution"
                type="text"
                className="input-editorial"
                value={draftConfig.institution ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.institution}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, institution: e.target.value }))
                }
              />
            </div>

            <div className="td-form-row-2">
              <div className="form-field">
                <label htmlFor="ip-subject" className="field-label">
                  Asignatura
                </label>
                <input
                  id="ip-subject"
                  type="text"
                  className="input-editorial"
                  value={draftConfig.subject ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.subject}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, subject: e.target.value }))
                  }
                />
              </div>
              <div className="form-field">
                <label htmlFor="ip-course" className="field-label">
                  Curso
                </label>
                <input
                  id="ip-course"
                  type="text"
                  className="input-editorial"
                  placeholder={activeEntry.manifest.grade}
                  value={draftConfig.course ?? ''}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, course: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="td-form-row-2">
              <div className="form-field">
                <label htmlFor="ip-trimester" className="field-label">
                  Periodo / Trimestre
                </label>
                <input
                  id="ip-trimester"
                  type="text"
                  className="input-editorial"
                  placeholder={`${activeEntry.manifest.trimester} · 2027`}
                  value={draftConfig.trimester ?? ''}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, trimester: e.target.value }))
                  }
                />
              </div>
              <div className="form-field">
                <label htmlFor="ip-scale" className="field-label">
                  Escala / Exigencia
                </label>
                <input
                  id="ip-scale"
                  type="text"
                  className="input-editorial"
                  value={
                    draftConfig.gradingScaleLabel ??
                    DEFAULT_INSTITUTIONAL_PRINT_CONFIG.gradingScaleLabel
                  }
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, gradingScaleLabel: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="ip-objective" className="field-label">
                Objetivo pedagógico (opcional)
              </label>
              <textarea
                id="ip-objective"
                rows={2}
                className="input-editorial"
                placeholder={activeEntry.manifest.pedagogy.focus}
                value={customObjective}
                onChange={(e) => setCustomObjective(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="ip-footer" className="field-label">
                Pie de página editorial
              </label>
              <input
                id="ip-footer"
                type="text"
                className="input-editorial"
                value={draftConfig.footerMotto ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.footerMotto}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, footerMotto: e.target.value }))
                }
              />
            </div>

            <div className="inst-print-checks">
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={effectiveConfig.includeStudentBox}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, includeStudentBox: e.target.checked }))
                  }
                />
                <span>Tabla Nombre / Curso / Fecha</span>
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={effectiveConfig.includeGradeBox}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, includeGradeBox: e.target.checked }))
                  }
                />
                <span>Recuadro de puntaje y nota 2,0–7,0 (60%)</span>
              </label>
              <label className="checkbox-editorial">
                <input
                  type="checkbox"
                  checked={effectiveConfig.showPedagogicalFocus}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, showPedagogicalFocus: e.target.checked }))
                  }
                />
                <span>Mostrar objetivo pedagógico</span>
              </label>
            </div>

            {printFeedback && <div className="inline-note success">{printFeedback}</div>}

            <div className="cal-actions-row">
              <button type="button" className="btn-primary" onClick={handlePrint}>
                Imprimir / Guardar PDF
              </button>
              <button
                type="button"
                className="btn-hairline btn-sm"
                onClick={() => {
                  setDraftConfig({ ...DEFAULT_INSTITUTIONAL_PRINT_CONFIG });
                  setCustomObjective('');
                  setPrintFeedback(null);
                }}
              >
                Restaurar preset
              </button>
            </div>

            {localLpStatus && (() => {
              const badge = formatLocalLilyPondBadge(localLpStatus);
              return (
                <div className={`lp-detect-badge ${badge.tone}`} title={badge.detail}>
                  <span className="lp-detect-text">{badge.label}</span>
                  {localLpStatus.runtime === 'tauri' && (
                    <button
                      type="button"
                      className="lp-detect-retry"
                      onClick={refreshLocalLilyPond}
                    >
                      Reverificar
                    </button>
                  )}
                </div>
              );
            })()}
          </aside>

          <section
            className="print-sheet-preview-stage"
            aria-label="Vista previa hoja Carta (US Letter)"
          >
            <div className="print-sheet-preview-canvas">
              <header className="ps-inst-header">
                <strong>{effectiveConfig.institution}</strong>
                <span>
                  {effectiveConfig.subject}
                  {effectiveConfig.trimester ? ` · ${effectiveConfig.trimester}` : ''}
                </span>
              </header>

              {(effectiveConfig.includeStudentBox || effectiveConfig.includeGradeBox) && (
                <table className="ps-student-box">
                  <tbody>
                    {effectiveConfig.includeStudentBox && (
                      <tr>
                        <td style={{ width: '48%' }}>
                          <strong>Nombre:</strong> <span className="ps-blank-line" />
                        </td>
                        <td style={{ width: '26%' }}>
                          <strong>Curso:</strong>{' '}
                          {effectiveConfig.course ? (
                            effectiveConfig.course
                          ) : (
                            <span className="ps-blank-line-short" />
                          )}
                        </td>
                        <td style={{ width: '26%' }}>
                          <strong>Fecha:</strong> ____/____/2027
                        </td>
                      </tr>
                    )}
                    {effectiveConfig.includeGradeBox && (
                      <tr>
                        <td>
                          <strong>Nivel:</strong> {activeEntry.level}
                          {effectiveConfig.trimester ? ` · ${effectiveConfig.trimester}` : ''}
                        </td>
                        <td>
                          <strong>Puntaje:</strong> ____ / 100 pts
                        </td>
                        <td>
                          <strong>Nota ({effectiveConfig.gradingScaleLabel}):</strong> _____
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              <div className="ps-title-block">
                <h3>{activeEntry.manifest.title}</h3>
                <p>{activeEntry.manifest.subtitle}</p>
                <div className="ps-meta-row tabular">
                  Compás: <strong>{meterLabel}</strong> · ♩ = <strong>{bpm}</strong> ·{' '}
                  <strong>{measures}</strong> compases · <strong>{voicesLabel}</strong> · Emmentaler/Feta
                </div>
              </div>

              {effectiveConfig.showPedagogicalFocus && effectiveConfig.objective && (
                <div className="ps-objective-box">
                  <strong>Objetivo pedagógico:</strong> {effectiveConfig.objective}
                </div>
              )}

              <div
                className="ps-svg-frame"
                aria-label="SVG vectorial Emmentaler/Feta para impresión"
                dangerouslySetInnerHTML={{ __html: previewSvgMarkup }}
              />

              <div className="ps-notes-box">
                <strong>Observaciones / Autoevaluación de pulso y lectura:</strong>
                <div className="ps-notes-line" />
                <div className="ps-notes-line" />
              </div>

              <footer className="ps-footer">
                <span>{effectiveConfig.footerMotto}</span>
                <span>{effectiveConfig.gradingScaleLabel}</span>
              </footer>
            </div>
          </section>
        </div>

        <footer className="modal-footer modal-footer-split no-print">
          <span className="cal-hint">
            Tipografía vectorial Emmentaler/Feta AOT · 0 KB adicionales en repositorio · Formato Carta (215,9 × 279,4 mm)
          </span>
          <div className="footer-right-actions">
            <button type="button" className="btn-hairline" onClick={onClose}>
              Cerrar
            </button>
            <button type="button" className="btn-primary" onClick={handlePrint}>
              Imprimir / Guardar PDF
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
