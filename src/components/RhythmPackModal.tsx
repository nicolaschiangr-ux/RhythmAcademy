import { useRef, useState, type ChangeEvent } from 'react';
import type {
  DifficultyProfile,
  PedagogicalReport,
} from '@rhythm-academy/judge-core';
import type {
  PracticeHistoryEntry,
  RhythmPackItem,
  RhythmPackV1,
} from '../contracts/v2Types';
import {
  createStudentSubmission,
  parseRhythmPack,
  serializeRhythmPack,
} from '../classroom/rhythmpack';
import {
  downloadTextFile,
  submissionToCSV,
  submissionToJSON,
} from '../classroom/exporters';
import {
  saveStudentProfile,
  type StudentProfile,
} from '../classroom/storage';

export interface LibraryScoreOption {
  id: string;
  label: string;
  level: string;
  xml: string;
  engine?: 'lilypond' | 'verovio';
  hasMelodicPitch?: boolean;
}

interface RhythmPackModalProps {
  open: boolean;
  libraryScores: LibraryScoreOption[];
  studentProfile: StudentProfile;
  onProfileChange: (profile: StudentProfile) => void;
  activePack: RhythmPackV1 | null;
  activePackItemId: string | null;
  attemptsByItemId: Record<string, PedagogicalReport[]>;
  history: PracticeHistoryEntry[];
  onClearHistory: () => void;
  onLoadPack: (pack: RhythmPackV1) => void;
  onClearPack: () => void;
  onStartPackItem: (pack: RhythmPackV1, item: RhythmPackItem) => void;
  onClose: () => void;
}

type PackTab = 'student' | 'builder' | 'history';

const PROFILES: DifficultyProfile[] = ['Estudiante', 'Académico', 'Conservatorio'];

export function RhythmPackModal({
  open,
  libraryScores,
  studentProfile,
  onProfileChange,
  activePack,
  activePackItemId,
  attemptsByItemId,
  history,
  onClearHistory,
  onLoadPack,
  onClearPack,
  onStartPackItem,
  onClose,
}: RhythmPackModalProps) {
  const [tab, setTab] = useState<PackTab>('student');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Student profile draft
  const [draftName, setDraftName] = useState(studentProfile.studentName);
  const [draftCourse, setDraftCourse] = useState(studentProfile.studentCourse);

  // Builder state
  const [packTitle, setPackTitle] = useState('Evaluación Rítmica Nivel 1');
  const [packAuthor, setPackAuthor] = useState('Docente');
  const [roleMode, setRoleMode] = useState<'practice' | 'assessment'>('assessment');
  const [lockedProfile, setLockedProfile] = useState<DifficultyProfile>('Académico');
  const [lockedTempoPct, setLockedTempoPct] = useState<number>(100);
  const [maxAttempts, setMaxAttempts] = useState<number>(2);
  const [scoringRule, setScoringRule] = useState<'single' | 'best_of_n'>('best_of_n');
  const [evalDynamics, setEvalDynamics] = useState<boolean>(false);
  const [evalPitch, setEvalPitch] = useState<boolean>(false);
  const [twoHandMode, setTwoHandMode] = useState<boolean>(false);
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<string[]>(() =>
    libraryScores.slice(0, 2).map((s) => s.id)
  );

  if (!open) return null;

  const handleSaveProfile = () => {
    const saved = saveStudentProfile({ studentName: draftName, studentCourse: draftCourse });
    onProfileChange(saved);
    setSuccessMsg('Perfil del estudiante guardado.');
    setErrorMsg(null);
  };

  const handleImportPackFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const text = await file.text();
      const parsed = parseRhythmPack(text);
      onLoadPack(parsed);
      setSuccessMsg(`Paquete "${parsed.title}" cargado (${parsed.items.length} ítems).`);
      setTab('student');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el archivo .rhythmpack.');
    } finally {
      e.target.value = '';
    }
  };

  const toggleLibraryId = (id: string) => {
    setSelectedLibraryIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const buildPackFromForm = (): RhythmPackV1 => {
    const items: RhythmPackItem[] = selectedLibraryIds
      .map((id) => libraryScores.find((s) => s.id === id))
      .filter((s): s is LibraryScoreOption => Boolean(s))
      .map((score, idx) => ({
        id: `item_${idx + 1}_${score.id.replace(/[^a-z0-9_-]/gi, '_')}`,
        title: score.label,
        level: score.level,
        musicxml_path_or_inline: score.xml,
      }));

    if (items.length === 0) {
      throw new Error('Selecciona al menos una partitura para incluir en el paquete.');
    }

    return {
      schema_version: '1.0',
      pack_id: `pack_${Date.now()}`,
      title: packTitle.trim() || 'Paquete RhythmAcademy',
      author: packAuthor.trim() || 'Docente',
      role_mode: roleMode,
      locked_profile: lockedProfile,
      locked_tempo_pct: Math.max(40, Math.min(120, Math.round(lockedTempoPct))),
      max_attempts: Math.max(1, Math.round(maxAttempts)),
      scoring_rule: scoringRule,
      evaluate_dynamics: evalDynamics,
      evaluate_pitch: evalPitch,
      two_hand_mode: twoHandMode,
      items,
    };
  };

  const handleDownloadPack = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const pack = buildPackFromForm();
      const serialized = serializeRhythmPack(pack);
      const fname = `${pack.title.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_') || 'pack'}.rhythmpack`;
      downloadTextFile(fname, serialized, 'application/json;charset=utf-8');
      setSuccessMsg(`Paquete descargado como ${fname}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al generar el paquete.');
    }
  };

  const handleActivateBuiltPack = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const pack = buildPackFromForm();
      onLoadPack(pack);
      setTab('student');
      setSuccessMsg(`Paquete "${pack.title}" activado para ejecución.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al activar el paquete.');
    }
  };

  const handleExportSubmission = (format: 'json' | 'csv') => {
    if (!activePack) return;
    setErrorMsg(null);
    const submission = createStudentSubmission({
      pack: activePack,
      studentName: draftName || studentProfile.studentName,
      studentCourse: draftCourse || studentProfile.studentCourse,
      attemptsByItemId,
    });
    if (submission.items.length === 0) {
      setErrorMsg('Completa al menos un intento en el paquete antes de exportar la entrega.');
      return;
    }
    const base = `${activePack.pack_id}_${(submission.student_name || 'estudiante').replace(/[^a-z0-9_-]/gi, '_')}`;
    if (format === 'json') {
      downloadTextFile(`${base}_entrega.json`, submissionToJSON(submission), 'application/json;charset=utf-8');
    } else {
      downloadTextFile(`${base}_entrega.csv`, submissionToCSV(submission), 'text/csv;charset=utf-8');
    }
    setSuccessMsg(`Entrega exportada en formato ${format.toUpperCase()}.`);
  };

  const handleExportHistoryCSV = () => {
    if (history.length === 0) return;
    const headers = [
      'timestamp_iso',
      'student_name',
      'student_course',
      'score_title',
      'profile',
      'speed_pct',
      'total_score',
      'centered_score',
      'mean_offset_ms',
      'std_dev_ms',
      'tendency',
      'structural_error_count',
      'pitch_accuracy_pct',
    ];
    const rows = [
      headers.join(','),
      ...history.map((h) =>
        [
          h.timestamp_iso,
          `"${h.student_name.replace(/"/g, '""')}"`,
          `"${h.student_course.replace(/"/g, '""')}"`,
          `"${h.score_title.replace(/"/g, '""')}"`,
          h.profile,
          h.speed_pct,
          h.total_score.toFixed(1),
          h.centered_score.toFixed(1),
          h.mean_offset_ms.toFixed(1),
          h.std_dev_ms.toFixed(1),
          h.tendency,
          h.structural_error_count,
          h.pitch_accuracy_pct !== null ? h.pitch_accuracy_pct.toFixed(1) : '',
        ].join(',')
      ),
    ];
    downloadTextFile('rhythmacademy_historial.csv', rows.join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pack-title">
      <div className="modal-panel modal-panel-wide">
        <header className="modal-header">
          <div>
            <h2 id="pack-title">Aula y paquetes .rhythmpack</h2>
            <p className="modal-subtitle">
              Evaluaciones guiadas, perfil del estudiante, constructor docente e historial local
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Cerrar aula"
          >
            ✕
          </button>
        </header>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'student' ? 'active' : ''}`}
            onClick={() => {
              setErrorMsg(null);
              setTab('student');
            }}
          >
            Ejecución Estudiante
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'builder' ? 'active' : ''}`}
            onClick={() => {
              setErrorMsg(null);
              setTab('builder');
            }}
          >
            Constructor Docente
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'history' ? 'active' : ''}`}
            onClick={() => {
              setErrorMsg(null);
              setTab('history');
            }}
          >
            Historial ({history.length})
          </button>
        </div>

        <div className="modal-body">
          {errorMsg && <div className="cal-error">{errorMsg}</div>}
          {successMsg && <div className="inline-note success">{successMsg}</div>}

          {tab === 'student' && (
            <div className="cal-section">
              <div className="profile-form-row">
                <div className="form-field">
                  <label htmlFor="student-name-input" className="field-label">
                    Nombre estudiante
                  </label>
                  <input
                    id="student-name-input"
                    type="text"
                    className="input-editorial input-wide"
                    placeholder="Ej. Ana Torres"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="student-course-input" className="field-label">
                    Curso / Cátedra
                  </label>
                  <input
                    id="student-course-input"
                    type="text"
                    className="input-editorial input-wide"
                    placeholder="Ej. Lenguaje Musical II"
                    value={draftCourse}
                    onChange={(e) => setDraftCourse(e.target.value)}
                  />
                </div>
                <button type="button" className="btn-hairline" onClick={handleSaveProfile}>
                  Guardar perfil
                </button>
              </div>

              <div className="cal-actions-row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".rhythmpack,.json"
                  className="sr-only"
                  onChange={(e) => void handleImportPackFile(e)}
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Cargar archivo .rhythmpack
                </button>
                {activePack && (
                  <>
                    <button
                      type="button"
                      className="btn-hairline"
                      onClick={() => handleExportSubmission('json')}
                    >
                      Exportar entrega JSON
                    </button>
                    <button
                      type="button"
                      className="btn-hairline"
                      onClick={() => handleExportSubmission('csv')}
                    >
                      Exportar entrega CSV
                    </button>
                    <button type="button" className="btn-hairline" onClick={onClearPack}>
                      Salir del paquete
                    </button>
                  </>
                )}
              </div>

              {!activePack ? (
                <div className="inline-note">
                  No hay un paquete activo. Carga un archivo <code>.rhythmpack</code> o crea uno desde{' '}
                  <strong>Constructor Docente</strong>.
                </div>
              ) : (
                <div className="pack-active-card">
                  <div className="pack-active-header">
                    <div>
                      <h3>{activePack.title}</h3>
                      <p className="modal-subtitle">
                        Docente: {activePack.author} · Modo:{' '}
                        {activePack.role_mode === 'assessment' ? 'Evaluación' : 'Práctica'} ·
                        Regla: {activePack.scoring_rule === 'best_of_n' ? `Mejor de ${activePack.max_attempts}` : 'Intento único'}
                      </p>
                    </div>
                    <div className="pack-locks">
                      <span className="score-feature-pill">Perfil: {activePack.locked_profile}</span>
                      <span className="score-feature-pill tabular">
                        Tempo: {activePack.locked_tempo_pct}%
                      </span>
                    </div>
                  </div>

                  <div className="table-scroll">
                    <table className="editorial-table">
                      <thead>
                        <tr>
                          <th>Ejercicio</th>
                          <th>Nivel</th>
                          <th>Intentos</th>
                          <th>Mejor puntaje</th>
                          <th>Acción</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activePack.items.map((item) => {
                          const attempts = attemptsByItemId[item.id] ?? [];
                          const best =
                            attempts.length > 0
                              ? Math.max(...attempts.map((a) => a.total_score))
                              : null;
                          const exhausted =
                            activePack.role_mode === 'assessment' &&
                            attempts.length >= activePack.max_attempts;
                          const isCurrent = activePackItemId === item.id;
                          return (
                            <tr key={item.id}>
                              <td className="strong">
                                {item.title} {isCurrent ? '· (Activo)' : ''}
                              </td>
                              <td>{item.level}</td>
                              <td className="tabular">
                                {attempts.length} / {activePack.max_attempts}
                              </td>
                              <td className="tabular">
                                {best !== null ? `${best.toFixed(1)}/100` : '—'}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="btn-primary btn-sm"
                                  disabled={exhausted}
                                  onClick={() => {
                                    onStartPackItem(activePack, item);
                                    onClose();
                                  }}
                                >
                                  {exhausted ? 'Completado' : 'Abrir ejercicio'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'builder' && (
            <div className="cal-section">
              <div className="builder-grid">
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-title-input">
                    Título del paquete
                  </label>
                  <input
                    id="pack-title-input"
                    type="text"
                    className="input-editorial input-wide"
                    value={packTitle}
                    onChange={(e) => setPackTitle(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-author-input">
                    Docente / Autor
                  </label>
                  <input
                    id="pack-author-input"
                    type="text"
                    className="input-editorial input-wide"
                    value={packAuthor}
                    onChange={(e) => setPackAuthor(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-role-select">
                    Modo
                  </label>
                  <select
                    id="pack-role-select"
                    className="select-editorial"
                    value={roleMode}
                    onChange={(e) => setRoleMode(e.target.value as 'practice' | 'assessment')}
                  >
                    <option value="assessment">Evaluación (con bloqueo)</option>
                    <option value="practice">Práctica guiada</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-profile-select">
                    Perfil bloqueado
                  </label>
                  <select
                    id="pack-profile-select"
                    className="select-editorial"
                    value={lockedProfile}
                    onChange={(e) => setLockedProfile(e.target.value as DifficultyProfile)}
                  >
                    {PROFILES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-tempo-input">
                    Velocidad (%)
                  </label>
                  <input
                    id="pack-tempo-input"
                    type="number"
                    min={40}
                    max={120}
                    step={5}
                    className="input-editorial tabular"
                    value={lockedTempoPct}
                    onChange={(e) => setLockedTempoPct(Number(e.target.value) || 100)}
                  />
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-rule-select">
                    Regla de puntaje
                  </label>
                  <select
                    id="pack-rule-select"
                    className="select-editorial"
                    value={scoringRule}
                    onChange={(e) => setScoringRule(e.target.value as 'single' | 'best_of_n')}
                  >
                    <option value="best_of_n">Mejor de N intentos</option>
                    <option value="single">Intento único</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="field-label" htmlFor="pack-attempts-input">
                    Máx. intentos
                  </label>
                  <input
                    id="pack-attempts-input"
                    type="number"
                    min={1}
                    max={10}
                    disabled={scoringRule === 'single'}
                    className="input-editorial tabular"
                    value={scoringRule === 'single' ? 1 : maxAttempts}
                    onChange={(e) => setMaxAttempts(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </div>

              <div className="builder-checks">
                <label className="checkbox-editorial">
                  <input
                    type="checkbox"
                    checked={evalDynamics}
                    onChange={(e) => setEvalDynamics(e.target.checked)}
                  />
                  <span>Evaluar dinámicas</span>
                </label>
                <label className="checkbox-editorial">
                  <input
                    type="checkbox"
                    checked={evalPitch}
                    onChange={(e) => setEvalPitch(e.target.checked)}
                  />
                  <span>Evaluar altura (melódico)</span>
                </label>
                <label className="checkbox-editorial">
                  <input
                    type="checkbox"
                    checked={twoHandMode}
                    onChange={(e) => setTwoHandMode(e.target.checked)}
                  />
                  <span>Modo 2 manos (2 voces)</span>
                </label>
              </div>

              <div>
                <span className="field-label">
                  Seleccionar ejercicios ({selectedLibraryIds.length})
                </span>
                <div className="builder-items-list">
                  {libraryScores.map((score) => (
                    <label key={score.id} className="builder-item-row">
                      <input
                        type="checkbox"
                        checked={selectedLibraryIds.includes(score.id)}
                        onChange={() => toggleLibraryId(score.id)}
                      />
                      <span className="strong">{score.label}</span>
                      <span className="builder-item-level">
                        {score.level}
                        {score.engine === 'lilypond'
                          ? ' · LilyPond AOT'
                          : score.engine === 'verovio'
                            ? ' · Verovio · Golden'
                            : ''}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="cal-actions-row">
                <button type="button" className="btn-primary" onClick={handleDownloadPack}>
                  Descargar .rhythmpack
                </button>
                <button type="button" className="btn-hairline" onClick={handleActivateBuiltPack}>
                  Probar en modo estudiante
                </button>
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="cal-section">
              <div className="cal-actions-row">
                <button
                  type="button"
                  className="btn-hairline"
                  disabled={history.length === 0}
                  onClick={handleExportHistoryCSV}
                >
                  Exportar historial CSV
                </button>
                <button
                  type="button"
                  className="btn-hairline"
                  disabled={history.length === 0}
                  onClick={onClearHistory}
                >
                  Limpiar historial
                </button>
              </div>

              {history.length === 0 ? (
                <div className="inline-note">
                  Aún no hay sesiones registradas en este navegador. Cada evaluación finalizada se
                  guarda automáticamente aquí.
                </div>
              ) : (
                <div className="table-scroll">
                  <table className="editorial-table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Partitura</th>
                        <th>Estudiante</th>
                        <th>Perfil</th>
                        <th>Absoluto</th>
                        <th>Centrado</th>
                        <th>Desvío / SD</th>
                        <th>Estr.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h) => (
                        <tr key={h.id}>
                          <td className="tabular">
                            {new Date(h.timestamp_iso).toLocaleDateString('es-CL')}
                          </td>
                          <td className="strong">{h.score_title}</td>
                          <td>{h.student_name || '—'}</td>
                          <td>
                            {h.profile} · {h.speed_pct}%
                          </td>
                          <td className="tabular strong">{h.total_score.toFixed(1)}</td>
                          <td className="tabular accent-green">{h.centered_score.toFixed(1)}</td>
                          <td className="tabular">
                            {h.mean_offset_ms > 0 ? '+' : ''}
                            {h.mean_offset_ms.toFixed(1)} / {h.std_dev_ms.toFixed(1)} ms
                          </td>
                          <td className="tabular">{h.structural_error_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn-hairline" onClick={onClose}>
            Cerrar
          </button>
        </footer>
      </div>
    </div>
  );
}
