import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { strFromU8, unzipSync } from 'fflate';
import type { DifficultyProfile } from '@rhythm-academy/judge-core';
import type {
  AssignmentRecord,
  AssignmentRoleMode,
  AssignmentScoringRule,
  AssignmentStatus,
  CourseAnalyticsResponse,
  CourseRecord,
  EndpointDiagnosticReport,
  IClassroomBackend,
  ReceiptVerificationResult,
  SubmissionRecord,
  UnitRecord,
} from '../contracts/classroomTypes';
import type { CloudSettings } from '../classroom/storage';
import { ClassroomBackendError, DEMO_JOIN_CODE } from '../classroom/backendClient';
import { diagnoseClassroomEndpoint } from '../classroom/endpointDiagnostics';
import {
  buildCourseEloSparklineSVG,
  computeCourseEloAnalytics,
} from '../classroom/courseEloAnalytics';
import { generateClientSubmissionUuid } from '../classroom/receiptCrypto';
import {
  courseEloToCSV,
  downloadTextFile,
  gradebookToCSV,
  printGradebookSummary,
} from '../classroom/exporters';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import { formatChileanGrade } from '../lilypond/lilypondCatalog';
import { parseRhythmPack, serializeRhythmPack } from '../classroom/rhythmpack';
import { findLilyPondScoreById } from '../lilypond/lilypondCatalog';
import {
  detectLocalLilyPond,
  formatLocalLilyPondBadge,
  type LocalLilyPondStatus,
} from '../lilypond/localLilyPondBridge';
import { InstitutionalPrintModal } from './InstitutionalPrintModal';
import type { LibraryScoreOption } from './RhythmPackModal';

export interface TeacherDashboardProps {
  open: boolean;
  backend: IClassroomBackend;
  cloudSettings: CloudSettings;
  onCloudSettingsChange: (next: CloudSettings) => void;
  libraryScores: LibraryScoreOption[];
  onClose: () => void;
}

type DashboardTab = 'courses' | 'units' | 'assignments' | 'gradebook' | 'elo' | 'connection';

const PROFILES: DifficultyProfile[] = ['Estudiante', 'Académico', 'Conservatorio'];

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  draft: 'Borrador',
  published: 'Publicada',
  closed: 'Cerrada',
};

const TENDENCY_LABELS: Record<'rushing' | 'dragging' | 'balanced', string> = {
  rushing: 'Apurado',
  dragging: 'Atrasado',
  balanced: 'Equilibrado',
};

const DEFAULT_CAL_PRESET_JSON = JSON.stringify({
  device_type: 'usb_keyboard',
  offset_ms: 0,
});

function generateJoinCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `RHY-${suffix}`;
}

function getFriendlyError(err: unknown, fallback: string): string {
  if (err instanceof ClassroomBackendError) return err.message;
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  return fallback;
}

function isoToLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localDateTimeInputToIso(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatDateEsCL(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
}

function extractXmlFromMxl(buffer: ArrayBuffer): string {
  const files = unzipSync(new Uint8Array(buffer));
  const containerBytes = files['META-INF/container.xml'];
  if (containerBytes && typeof DOMParser !== 'undefined') {
    const containerXml = strFromU8(containerBytes);
    const doc = new DOMParser().parseFromString(containerXml, 'application/xml');
    const rootfile = doc.getElementsByTagName('rootfile')[0];
    const fullPath = rootfile?.getAttribute('full-path');
    if (fullPath && files[fullPath]) {
      return strFromU8(files[fullPath]);
    }
  }
  const fallbackKey = Object.keys(files).find(
    (k) =>
      !k.startsWith('META-INF/') &&
      (k.toLowerCase().endsWith('.musicxml') || k.toLowerCase().endsWith('.xml'))
  );
  if (!fallbackKey) {
    throw new Error('El archivo .mxl no contiene un documento MusicXML válido.');
  }
  return strFromU8(files[fallbackKey]);
}

export function TeacherDashboard({
  open,
  backend,
  cloudSettings,
  onCloudSettingsChange,
  libraryScores,
  onClose,
}: TeacherDashboardProps) {
  const [tab, setTab] = useState<DashboardTab>('courses');

  // Connection settings state
  const [draftUseMock, setDraftUseMock] = useState(cloudSettings.useLocalMock);
  const [draftApiUrl, setDraftApiUrl] = useState(cloudSettings.apiUrl);
  const [draftApiKey, setDraftApiKey] = useState(cloudSettings.teacherApiKey);
  const [showApiKey, setShowApiKey] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<{
    kind: 'ok' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [diagnosingEndpoint, setDiagnosingEndpoint] = useState(false);
  const [diagnosticReport, setDiagnosticReport] = useState<EndpointDiagnosticReport | null>(null);
  const [selectedEloStudentEmail, setSelectedEloStudentEmail] = useState<string | null>(null);
  const [seedingDemoSubs, setSeedingDemoSubs] = useState(false);
  const [connectSeq, setConnectSeq] = useState(0);

  // Shared relational data
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [units, setUnits] = useState<UnitRecord[]>([]);
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('');
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [analytics, setAnalytics] = useState<CourseAnalyticsResponse | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [copiedJoinCode, setCopiedJoinCode] = useState<string | null>(null);

  // Course form
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseName, setCourseName] = useState('');
  const [courseYear, setCourseYear] = useState(String(new Date().getFullYear()));
  const [courseJoinCode, setCourseJoinCode] = useState(generateJoinCode());
  const [courseTeacherEmail, setCourseTeacherEmail] = useState('');
  const [courseCalPreset, setCourseCalPreset] = useState(DEFAULT_CAL_PRESET_JSON);
  const [courseActive, setCourseActive] = useState(true);

  // Unit form
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [unitOrderIndex, setUnitOrderIndex] = useState(1);
  const [unitTitle, setUnitTitle] = useState('');
  const [unitDescription, setUnitDescription] = useState('');
  const [unitVisible, setUnitVisible] = useState(true);

  // Assignment form
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [asgUnitId, setAsgUnitId] = useState('');
  const [asgTitle, setAsgTitle] = useState('');
  const [asgInstructions, setAsgInstructions] = useState('');
  const [asgScoreSource, setAsgScoreSource] = useState<'library' | 'upload'>('library');
  const [asgSelectedLibraryId, setAsgSelectedLibraryId] = useState(libraryScores[0]?.id ?? '');
  const [asgUploadedPackJson, setAsgUploadedPackJson] = useState('');
  const [asgUploadedLabel, setAsgUploadedLabel] = useState('');
  const [asgRoleMode, setAsgRoleMode] = useState<AssignmentRoleMode>('assessment');
  const [asgProfile, setAsgProfile] = useState<DifficultyProfile>('Académico');
  const [asgTempoPct, setAsgTempoPct] = useState(100);
  const [asgMaxAttempts, setAsgMaxAttempts] = useState(3);
  const [asgScoringRule, setAsgScoringRule] = useState<AssignmentScoringRule>('best_of_n');
  const [asgAllowListen, setAsgAllowListen] = useState(true);
  const [asgAllowWait, setAsgAllowWait] = useState(false);
  const [asgAllowCalEdit, setAsgAllowCalEdit] = useState(true);
  const [asgDueLocal, setAsgDueLocal] = useState('');
  const [asgStatus, setAsgStatus] = useState<AssignmentStatus>('draft');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Gradebook filters & verifier
  const [filterAssignmentId, setFilterAssignmentId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyResult, setVerifyResult] = useState<ReceiptVerificationResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [printGuideOpen, setPrintGuideOpen] = useState(false);
  const [gradebookPreviewOpen, setGradebookPreviewOpen] = useState(false);
  const [localLpStatus, setLocalLpStatus] = useState<LocalLilyPondStatus | null>(null);

  useEffect(() => {
    if (!open) return;
    void detectLocalLilyPond().then((status) => setLocalLpStatus(status));
  }, [open]);

  const effectiveApiKey = useMemo(() => {
    const trimmed = cloudSettings.teacherApiKey.trim();
    if (trimmed) return trimmed;
    return cloudSettings.useLocalMock ? 'demo-teacher-key' : '';
  }, [cloudSettings.teacherApiKey, cloudSettings.useLocalMock]);

  useEffect(() => {
    setDraftUseMock(cloudSettings.useLocalMock);
    setDraftApiUrl(cloudSettings.apiUrl);
    setDraftApiKey(cloudSettings.teacherApiKey);
  }, [cloudSettings]);

  const refreshCourses = useCallback(
    async (apiKeyOverride?: string) => {
      const keyToUse = apiKeyOverride ?? effectiveApiKey;
      if (!keyToUse) {
        setCourses([]);
        setConnectionStatus({
          kind: 'info',
          message: 'Configura tu TEACHER_API_KEY en la pestaña Conexión para gestionar cursos.',
        });
        return [];
      }
      setLoadingData(true);
      setBannerError(null);
      try {
        const list = await backend.listCourses(keyToUse);
        setCourses(list);
        setSelectedCourseId((prev) => {
          if (prev && list.some((c) => c.course_id === prev)) return prev;
          return list[0]?.course_id ?? '';
        });
        setConnectionStatus({
          kind: 'ok',
          message: `Conectado (${backend.mode === 'local-mock' ? 'Modo Demo Local' : 'Google Apps Script'}) · ${list.length} curso(s) encontrado(s).`,
        });
        return list;
      } catch (err) {
        const msg = getFriendlyError(err, 'No se pudo conectar con el servidor de aula.');
        setBannerError(msg);
        setConnectionStatus({ kind: 'error', message: msg });
        return [];
      } finally {
        setLoadingData(false);
      }
    },
    [backend, effectiveApiKey]
  );

  const refreshCourseChildren = useCallback(
    async (courseId: string) => {
      if (!courseId || !effectiveApiKey) {
        setUnits([]);
        setAssignments([]);
        setSubmissions([]);
        setAnalytics(null);
        return;
      }
      setLoadingData(true);
      setBannerError(null);
      try {
        const [unitList, asgList, subList, courseAnalytics] = await Promise.all([
          backend.listUnits(effectiveApiKey, courseId),
          backend.listAssignments(effectiveApiKey, courseId),
          backend.listSubmissions(effectiveApiKey, { course_id: courseId }),
          backend.getCourseAnalytics(effectiveApiKey, courseId),
        ]);
        const sortedUnits = [...unitList].sort((a, b) => a.order_index - b.order_index);
        setUnits(sortedUnits);
        setAssignments(asgList);
        setSubmissions(subList);
        setAnalytics(courseAnalytics);
        setAsgUnitId((prev) => {
          if (prev && sortedUnits.some((u) => u.unit_id === prev)) return prev;
          return sortedUnits[0]?.unit_id ?? '';
        });
        setUnitOrderIndex((prev) => (editingUnitId ? prev : sortedUnits.length + 1));
      } catch (err) {
        setBannerError(getFriendlyError(err, 'Error al cargar los datos del curso.'));
      } finally {
        setLoadingData(false);
      }
    },
    [backend, effectiveApiKey, editingUnitId]
  );

  useEffect(() => {
    if (!open) return;
    void refreshCourses();
  }, [open, connectSeq, backend, refreshCourses]);

  useEffect(() => {
    if (!open || !selectedCourseId) return;
    void refreshCourseChildren(selectedCourseId);
  }, [open, selectedCourseId, refreshCourseChildren]);

  useEffect(() => {
    if (!asgSelectedLibraryId && libraryScores[0]?.id) {
      setAsgSelectedLibraryId(libraryScores[0].id);
    }
  }, [asgSelectedLibraryId, libraryScores]);

  const clearFeedback = () => {
    setBannerError(null);
    setBannerSuccess(null);
  };

  const resetCourseForm = () => {
    setEditingCourseId(null);
    setCourseName('');
    setCourseYear(String(new Date().getFullYear()));
    setCourseJoinCode(generateJoinCode());
    setCourseTeacherEmail('');
    setCourseCalPreset(DEFAULT_CAL_PRESET_JSON);
    setCourseActive(true);
  };

  const handleEditCourse = (c: CourseRecord) => {
    clearFeedback();
    setEditingCourseId(c.course_id);
    setCourseName(c.name);
    setCourseYear(c.academic_year);
    setCourseJoinCode(c.join_code);
    setCourseTeacherEmail(c.teacher_email);
    setCourseCalPreset(c.default_calibration_preset_json || DEFAULT_CAL_PRESET_JSON);
    setCourseActive(c.active);
  };

  const handleSaveCourse = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!effectiveApiKey) {
      setBannerError('Configura TEACHER_API_KEY en Conexión antes de guardar.');
      return;
    }
    try {
      JSON.parse(courseCalPreset || '{}');
    } catch {
      setBannerError('El JSON de preset de calibración no es válido.');
      return;
    }
    try {
      const saved = await backend.upsertCourse(effectiveApiKey, {
        ...(editingCourseId ? { course_id: editingCourseId } : {}),
        name: courseName.trim(),
        academic_year: courseYear.trim(),
        join_code: courseJoinCode.trim().toUpperCase(),
        teacher_email: courseTeacherEmail.trim(),
        default_calibration_preset_json: courseCalPreset.trim() || DEFAULT_CAL_PRESET_JSON,
        active: courseActive,
      });
      await refreshCourses();
      setSelectedCourseId(saved.course_id);
      resetCourseForm();
      setBannerSuccess(`Curso "${saved.name}" guardado (código ${saved.join_code}).`);
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudo guardar el curso.'));
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedJoinCode(code);
      setBannerSuccess(`Código "${code}" copiado al portapapeles.`);
    } catch {
      setBannerSuccess(`Código del curso: ${code}`);
    }
  };

  const resetUnitForm = () => {
    setEditingUnitId(null);
    setUnitOrderIndex(units.length + 1);
    setUnitTitle('');
    setUnitDescription('');
    setUnitVisible(true);
  };

  const handleEditUnit = (u: UnitRecord) => {
    clearFeedback();
    setEditingUnitId(u.unit_id);
    setUnitOrderIndex(u.order_index);
    setUnitTitle(u.title);
    setUnitDescription(u.description);
    setUnitVisible(u.visible);
  };

  const handleSaveUnit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!selectedCourseId) {
      setBannerError('Selecciona un curso primero.');
      return;
    }
    try {
      const saved = await backend.upsertUnit(effectiveApiKey, {
        ...(editingUnitId ? { unit_id: editingUnitId } : {}),
        course_id: selectedCourseId,
        order_index: Math.max(1, Math.round(Number(unitOrderIndex) || 1)),
        title: unitTitle.trim(),
        description: unitDescription.trim(),
        visible: unitVisible,
      });
      await refreshCourseChildren(selectedCourseId);
      resetUnitForm();
      setBannerSuccess(`Unidad "${saved.title}" guardada.`);
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudo guardar la unidad.'));
    }
  };

  const resetAssignmentForm = () => {
    setEditingAssignmentId(null);
    setAsgTitle('');
    setAsgInstructions('');
    setAsgScoreSource('library');
    setAsgUploadedPackJson('');
    setAsgUploadedLabel('');
    setAsgRoleMode('assessment');
    setAsgProfile('Académico');
    setAsgTempoPct(100);
    setAsgMaxAttempts(3);
    setAsgScoringRule('best_of_n');
    setAsgAllowListen(true);
    setAsgAllowWait(false);
    setAsgAllowCalEdit(true);
    setAsgDueLocal('');
    setAsgStatus('draft');
  };

  const handleEditAssignment = (a: AssignmentRecord) => {
    clearFeedback();
    setEditingAssignmentId(a.assignment_id);
    setAsgUnitId(a.unit_id);
    setAsgTitle(a.title);
    setAsgInstructions(a.instructions);
    setAsgScoreSource('upload');
    setAsgUploadedPackJson(a.pack_json);
    setAsgUploadedLabel('Paquete actual cargado');
    setAsgRoleMode(a.role_mode);
    setAsgProfile(a.locked_profile);
    setAsgTempoPct(a.locked_tempo_pct);
    setAsgMaxAttempts(a.max_attempts);
    setAsgScoringRule(a.scoring_rule);
    setAsgAllowListen(a.allow_listen_example);
    setAsgAllowWait(a.allow_wait_mode);
    setAsgAllowCalEdit(a.allow_calibration_edit);
    setAsgDueLocal(isoToLocalDateTimeInput(a.due_at_iso));
    setAsgStatus(a.status);
  };

  const handleUploadScoreFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearFeedback();
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.rhythmpack') || lower.endsWith('.json')) {
        const text = await file.text();
        const parsed = parseRhythmPack(text);
        setAsgUploadedPackJson(serializeRhythmPack(parsed));
        setAsgUploadedLabel(`${file.name} (${parsed.items.length} ejercicio/s)`);
        if (!asgTitle.trim()) setAsgTitle(parsed.title);
      } else if (lower.endsWith('.mxl') || lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
        const xml = lower.endsWith('.mxl')
          ? extractXmlFromMxl(await file.arrayBuffer())
          : await file.text();
        const baseTitle = file.name.replace(/\.(musicxml|mxl|xml)$/i, '');
        const packed = serializeRhythmPack({
          schema_version: '1.0',
          pack_id: `asg_pack_${Date.now()}`,
          title: asgTitle.trim() || baseTitle,
          author: courses.find((c) => c.course_id === selectedCourseId)?.teacher_email || 'Docente',
          role_mode: asgRoleMode,
          locked_profile: asgProfile,
          locked_tempo_pct: asgTempoPct,
          max_attempts: asgMaxAttempts,
          scoring_rule: asgScoringRule,
          items: [
            {
              id: 'item_1',
              title: baseTitle,
              level: 'Aula',
              musicxml_path_or_inline: xml,
            },
          ],
        });
        setAsgUploadedPackJson(packed);
        setAsgUploadedLabel(`${file.name} (MusicXML inline)`);
        if (!asgTitle.trim()) setAsgTitle(baseTitle);
      } else {
        setBannerError('Formato no soportado. Usa .musicxml, .mxl o .rhythmpack.');
      }
      setAsgScoreSource('upload');
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudo procesar el archivo seleccionado.'));
    } finally {
      e.target.value = '';
    }
  };

  const buildAssignmentPackJson = (): string => {
    if (asgScoreSource === 'upload') {
      if (!asgUploadedPackJson.trim()) {
        throw new Error('Carga un archivo .musicxml, .mxl o .rhythmpack o selecciona una partitura de la biblioteca.');
      }
      const parsed = parseRhythmPack(asgUploadedPackJson);
      return serializeRhythmPack({
        ...parsed,
        title: asgTitle.trim() || parsed.title,
        role_mode: asgRoleMode,
        locked_profile: asgProfile,
        locked_tempo_pct: asgTempoPct,
        max_attempts: asgMaxAttempts,
        scoring_rule: asgScoringRule,
      });
    }
    const lib = libraryScores.find((s) => s.id === asgSelectedLibraryId);
    if (!lib) {
      throw new Error('Selecciona una partitura de la biblioteca.');
    }
    return serializeRhythmPack({
      schema_version: '1.0',
      pack_id: `asg_pack_${Date.now()}`,
      title: asgTitle.trim() || lib.label,
      author: courses.find((c) => c.course_id === selectedCourseId)?.teacher_email || 'Docente',
      role_mode: asgRoleMode,
      locked_profile: asgProfile,
      locked_tempo_pct: asgTempoPct,
      max_attempts: asgMaxAttempts,
      scoring_rule: asgScoringRule,
      ...(lib.hasMelodicPitch !== undefined ? { evaluate_pitch: lib.hasMelodicPitch } : {}),
      items: [
        {
          id: lib.id,
          title: lib.label,
          level: lib.level,
          musicxml_path_or_inline: lib.xml,
        },
      ],
    });
  };

  const handleSaveAssignment = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!selectedCourseId) {
      setBannerError('Selecciona un curso.');
      return;
    }
    if (!asgUnitId) {
      setBannerError('Crea y selecciona una unidad antes de crear una asignación.');
      return;
    }
    try {
      const packJson = buildAssignmentPackJson();
      const saved = await backend.upsertAssignment(effectiveApiKey, {
        ...(editingAssignmentId ? { assignment_id: editingAssignmentId } : {}),
        course_id: selectedCourseId,
        unit_id: asgUnitId,
        title: asgTitle.trim(),
        instructions: asgInstructions.trim(),
        pack_json: packJson,
        role_mode: asgRoleMode,
        locked_profile: asgProfile,
        locked_tempo_pct: Math.max(40, Math.min(120, Math.round(Number(asgTempoPct) || 100))),
        max_attempts: Math.max(1, Math.round(Number(asgMaxAttempts) || 1)),
        scoring_rule: asgScoringRule,
        allow_listen_example: asgAllowListen,
        allow_wait_mode: asgAllowWait,
        allow_calibration_edit: asgAllowCalEdit,
        due_at_iso: localDateTimeInputToIso(asgDueLocal),
        status: asgStatus,
      });
      await refreshCourseChildren(selectedCourseId);
      resetAssignmentForm();
      setBannerSuccess(`Asignación "${saved.title}" guardada (${STATUS_LABELS[saved.status]}).`);
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudo guardar la asignación.'));
    }
  };

  const handleQuickStatus = async (asg: AssignmentRecord, nextStatus: AssignmentStatus) => {
    clearFeedback();
    try {
      await backend.upsertAssignment(effectiveApiKey, {
        ...asg,
        status: nextStatus,
      });
      await refreshCourseChildren(selectedCourseId);
      setBannerSuccess(`"${asg.title}" ahora está en estado ${STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudo actualizar el estado.'));
    }
  };

  const handleVerifyReceipt = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = verifyCode.trim().toUpperCase();
    if (!cleaned) {
      setVerifyError('Ingresa un código RA-YYYY-XXXX-XXXX.');
      return;
    }
    setVerifyError(null);
    setVerifyResult(null);
    setVerifying(true);
    try {
      const res = await backend.verifyReceipt(cleaned);
      setVerifyResult(res);
    } catch (err) {
      setVerifyError(getFriendlyError(err, 'No se pudo verificar el código.'));
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveConnection = (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const trimmedUrl = draftApiUrl.trim();
    if (!draftUseMock && !trimmedUrl) {
      setConnectionStatus({
        kind: 'error',
        message: 'Ingresa la URL de Google Apps Script (terminada en /exec).',
      });
      return;
    }
    const next: CloudSettings = {
      useLocalMock: draftUseMock,
      apiUrl: trimmedUrl,
      teacherApiKey: draftApiKey.trim(),
    };
    onCloudSettingsChange(next);
    setConnectSeq((s) => s + 1);
  };

  const handleRunEndpointDiagnostic = async () => {
    clearFeedback();
    setDiagnosingEndpoint(true);
    try {
      const report = await diagnoseClassroomEndpoint({
        apiUrl: draftApiUrl,
        teacherApiKey: draftApiKey,
        useLocalMock: draftUseMock,
        backend,
      });
      setDiagnosticReport(report);
      setConnectionStatus({
        kind: report.ok ? 'ok' : 'error',
        message: report.summary,
      });
    } finally {
      setDiagnosingEndpoint(false);
    }
  };

  const handleSeedDemoSubmissions = async () => {
    if (backend.mode !== 'local-mock' || !selectedCourseId) return;
    clearFeedback();
    const activeCourse = courses.find((c) => c.course_id === selectedCourseId);
    if (!activeCourse) return;
    const targetAsgs = assignments.filter((a) => a.status === 'published');
    if (targetAsgs.length === 0) {
      setBannerError('Publica al menos una asignación antes de cargar entregas de muestra.');
      return;
    }
    const asgA = targetAsgs[0];
    const asgB = targetAsgs[1] ?? targetAsgs[0];
    setSeedingDemoSubs(true);
    try {
      const sampleRuns = [
        {
          assignment_id: asgA.assignment_id,
          student_email: 'valentina.rojas@demo.cl',
          student_name: 'Valentina Rojas',
          total_score: 68.5,
          centered_score: 76.2,
          mean_offset_ms: 14.2,
          std_dev_ms: 19.8,
          tendency: 'dragging' as const,
          structural_error_count: 1,
          pitch_accuracy_pct: null,
          summary: { elo_domain: 'pulse', sample: true },
        },
        {
          assignment_id: asgB.assignment_id,
          student_email: 'valentina.rojas@demo.cl',
          student_name: 'Valentina Rojas',
          total_score: 84.0,
          centered_score: 89.5,
          mean_offset_ms: 6.1,
          std_dev_ms: 11.4,
          tendency: 'balanced' as const,
          structural_error_count: 0,
          pitch_accuracy_pct: 91.0,
          summary: { elo_domain: 'sight_reading', sample: true },
        },
        {
          assignment_id: asgA.assignment_id,
          student_email: 'tomas.herrera@demo.cl',
          student_name: 'Tomás Herrera',
          total_score: 58.0,
          centered_score: 66.0,
          mean_offset_ms: -22.5,
          std_dev_ms: 25.3,
          tendency: 'rushing' as const,
          structural_error_count: 2,
          pitch_accuracy_pct: null,
          summary: { elo_domain: 'subdivision', sample: true },
        },
        {
          assignment_id: asgB.assignment_id,
          student_email: 'tomas.herrera@demo.cl',
          student_name: 'Tomás Herrera',
          total_score: 79.5,
          centered_score: 84.0,
          mean_offset_ms: -9.8,
          std_dev_ms: 14.0,
          tendency: 'rushing' as const,
          structural_error_count: 1,
          pitch_accuracy_pct: 84.5,
          summary: { elo_domain: 'intonation', sample: true },
        },
      ];

      for (const run of sampleRuns) {
        await backend.submitAttempt({
          client_submission_uuid: generateClientSubmissionUuid(),
          join_code: activeCourse.join_code,
          assignment_id: run.assignment_id,
          student_email: run.student_email,
          student_name: run.student_name,
          total_score: run.total_score,
          centered_score: run.centered_score,
          mean_offset_ms: run.mean_offset_ms,
          std_dev_ms: run.std_dev_ms,
          tendency: run.tendency,
          structural_error_count: run.structural_error_count,
          pitch_accuracy_pct: run.pitch_accuracy_pct,
          weakest_measures: [
            {
              measure: 2,
              unrolled_measure: 2,
              accuracy_pct: Math.max(45, Math.round(run.total_score - 12)),
              hit_events: 3,
              total_events: 4,
              mean_offset_ms: run.mean_offset_ms,
            },
          ],
          summary: run.summary,
          client_app_version: '4.4.0',
        });
      }
      await refreshCourseChildren(selectedCourseId);
      setBannerSuccess('4 entregas de muestra registradas con comprobantes HMAC-SHA256 reales.');
    } catch (err) {
      setBannerError(getFriendlyError(err, 'No se pudieron cargar las entregas de muestra.'));
    } finally {
      setSeedingDemoSubs(false);
    }
  };

  const assignmentTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of assignments) map.set(a.assignment_id, a.title);
    return map;
  }, [assignments]);

  const unitTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of units) map.set(u.unit_id, `U${u.order_index} · ${u.title}`);
    return map;
  }, [units]);

  const filteredAssignments = useMemo(() => {
    if (!selectedUnitFilter) return assignments;
    return assignments.filter((a) => a.unit_id === selectedUnitFilter);
  }, [assignments, selectedUnitFilter]);

  const filteredSubmissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return submissions.filter((sub) => {
      if (selectedUnitFilter && sub.unit_id !== selectedUnitFilter) return false;
      if (filterAssignmentId && sub.assignment_id !== filterAssignmentId) return false;
      if (q) {
        const hay = `${sub.student_name} ${sub.student_email} ${sub.receipt_code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [submissions, selectedUnitFilter, filterAssignmentId, searchQuery]);

  const activeCourseName =
    courses.find((c) => c.course_id === selectedCourseId)?.name ?? 'Curso';

  const courseEloSummary = useMemo(
    () =>
      computeCourseEloAnalytics({
        courseName: activeCourseName,
        assignments,
        submissions,
      }),
    [activeCourseName, assignments, submissions]
  );

  const selectedEloStudent = useMemo(
    () =>
      courseEloSummary.students.find((st) => st.studentEmail === selectedEloStudentEmail) ?? null,
    [courseEloSummary.students, selectedEloStudentEmail]
  );

  const handleExportEloCSV = () => {
    const courseLabel =
      activeCourseName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_') || 'curso';
    downloadTextFile(
      `${courseLabel}_evolucion_elo_7ejes.csv`,
      courseEloToCSV(courseEloSummary),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportCSV = (format: 'standard' | 'google_classroom') => {
    const courseLabel =
      courses
        .find((c) => c.course_id === selectedCourseId)
        ?.name.toLowerCase()
        .replace(/[^a-z0-9-_]+/gi, '_') || 'curso';
    const suffix = format === 'google_classroom' ? 'google_classroom' : 'libro_notas';
    downloadTextFile(
      `${courseLabel}_${suffix}.csv`,
      gradebookToCSV(filteredSubmissions, format),
      'text/csv;charset=utf-8'
    );
  };

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="td-title"
    >
      <div className="modal-panel modal-panel-wide teacher-dashboard">
        <header className="modal-header">
          <div>
            <p className="report-eyebrow">
              RhythmAcademy Classroom Cloud ·{' '}
              {backend.mode === 'local-mock' ? 'Modo Demo Local' : 'Google Apps Script'}
            </p>
            <h2 id="td-title">Panel Docente</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn-hairline btn-sm no-print"
              onClick={() => setPrintGuideOpen(true)}
            >
              Imprimir / PDF Guía
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={onClose}
              aria-label="Cerrar panel docente"
            >
              ✕
            </button>
          </div>
        </header>

        <nav className="modal-tabs" aria-label="Secciones del panel docente">
          <button
            type="button"
            className={`modal-tab ${tab === 'courses' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('courses');
            }}
          >
            Cursos
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'units' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('units');
            }}
          >
            Unidades
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'assignments' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('assignments');
            }}
          >
            Asignaciones
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'gradebook' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('gradebook');
            }}
          >
            Libro de Notas &amp; Verificador
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'elo' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('elo');
            }}
          >
            Evolución ELO
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'connection' ? 'active' : ''}`}
            onClick={() => {
              clearFeedback();
              setTab('connection');
            }}
          >
            Conexión
          </button>
        </nav>

        <div className="modal-body">
          {bannerError && (
            <div className="cal-error" role="alert">
              {bannerError}
            </div>
          )}
          {bannerSuccess && <div className="inline-note success">{bannerSuccess}</div>}

          {/* TAB: CONEXIÓN */}
          {tab === 'connection' && (
            <form className="td-section" onSubmit={handleSaveConnection}>
              <div className="td-subsection-header">
                <h3>Configuración del servidor de aula</h3>
                <span
                  className={`status-pill ${
                    backend.mode === 'local-mock' ? 'status-amber' : 'status-green'
                  }`}
                >
                  {backend.mode === 'local-mock' ? 'Demo Local' : 'Apps Script'}
                </span>
              </div>

              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${!draftUseMock ? 'active' : ''}`}
                  onClick={() => setDraftUseMock(false)}
                >
                  Google Apps Script
                </button>
                <button
                  type="button"
                  className={`seg-btn ${draftUseMock ? 'active' : ''}`}
                  onClick={() => setDraftUseMock(true)}
                >
                  Modo Demo Local
                </button>
              </div>

              {!draftUseMock && (
                <div className="form-field">
                  <label htmlFor="td-api-url" className="field-label">
                    Web App URL (Google Apps Script)
                  </label>
                  <input
                    id="td-api-url"
                    type="url"
                    className="input-editorial"
                    placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                    value={draftApiUrl}
                    onChange={(e) => setDraftApiUrl(e.target.value)}
                  />
                </div>
              )}

              <div className="form-field">
                <label htmlFor="td-api-key" className="field-label">
                  TEACHER_API_KEY
                </label>
                <div className="td-password-row">
                  <input
                    id="td-api-key"
                    type={showApiKey ? 'text' : 'password'}
                    className="input-editorial"
                    placeholder={draftUseMock ? 'demo-teacher-key' : 'Clave de Script Properties'}
                    value={draftApiKey}
                    onChange={(e) => setDraftApiKey(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    onClick={() => setShowApiKey((prev) => !prev)}
                  >
                    {showApiKey ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
                {draftUseMock && (
                  <span className="cal-hint">
                    En Modo Demo Local la clave por defecto es{' '}
                    <code className="mono-inline">demo-teacher-key</code> y el código de curso demo
                    es <code className="mono-inline">DEMO-2026</code>.
                  </span>
                )}
              </div>

              <div className="cal-actions-row">
                <button type="submit" className="btn-primary">
                  Guardar y conectar
                </button>
                <button
                  type="button"
                  className="btn-hairline"
                  disabled={diagnosingEndpoint}
                  onClick={() => void handleRunEndpointDiagnostic()}
                >
                  {diagnosingEndpoint
                    ? 'Ejecutando diagnóstico…'
                    : 'Probar conexión / Diagnóstico en vivo'}
                </button>
              </div>

              {connectionStatus && (
                <div
                  className={
                    connectionStatus.kind === 'ok'
                      ? 'inline-note success'
                      : connectionStatus.kind === 'error'
                        ? 'cal-error'
                        : 'inline-note'
                  }
                >
                  {connectionStatus.message}
                </div>
              )}

              {diagnosticReport && (
                <section className="td-diagnostic-box" aria-label="Diagnóstico en vivo de Classroom Cloud">
                  <div className="td-subsection-header">
                    <strong>
                      Resultado del diagnóstico ({diagnosticReport.mode === 'local-mock' ? `Demo Local · ${DEMO_JOIN_CODE}` : 'Google Apps Script'})
                    </strong>
                    <span className="status-pill status-neutral tabular">
                      {diagnosticReport.latencyMs} ms
                    </span>
                  </div>
                  <ul className="td-diag-list">
                    {diagnosticReport.checks.map((chk) => (
                      <li key={chk.id} className={`td-diag-item diag-${chk.status}`}>
                        <span className="td-diag-badge">
                          {chk.status === 'pass' ? 'OK' : chk.status === 'warn' ? 'AVISO' : 'ERROR'}
                        </span>
                        <div>
                          <strong>{chk.label}</strong>
                          <div className="cal-hint">{chk.detail}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <details className="td-setup-assistant">
                <summary>Asistente de conexión a producción (Google Apps Script — 3 pasos)</summary>
                <ol className="td-setup-steps">
                  <li>
                    Crea un Google Sheet nuevo, abre <strong>Extensiones → Apps Script</strong> y pega los 4 archivos de{' '}
                    <code className="mono-inline">backend/apps-script/</code> (
                    <code className="mono-inline">SchemaSetup.gs</code>,{' '}
                    <code className="mono-inline">CryptoReceipt.gs</code>,{' '}
                    <code className="mono-inline">EmailTemplates.gs</code>,{' '}
                    <code className="mono-inline">Code.gs</code>).
                  </li>
                  <li>
                    Ejecuta <code className="mono-inline">setupDatabase()</code> (1 clic) y copia tu{' '}
                    <code className="mono-inline">TEACHER_API_KEY</code> desde el registro de ejecución o Propiedades de la secuencia de comandos.
                  </li>
                  <li>
                    Publica en <strong>Implementar → Nueva implementación → Aplicación web</strong> (Ejecutar como: <em>Yo</em>, Acceso: <em>Cualquier usuario</em>), pega la URL <code className="mono-inline">/exec</code> arriba y pulsa <strong>Probar conexión / Diagnóstico en vivo</strong>.
                  </li>
                </ol>
                <p className="cal-hint">
                  Mientras no exista una URL configurada, RhythmAcademy degrada automáticamente y sin errores al curso local{' '}
                  <code className="mono-inline">{DEMO_JOIN_CODE}</code>.
                </p>
              </details>

              {localLpStatus && (() => {
                const badge = formatLocalLilyPondBadge(localLpStatus);
                return (
                  <div className={`lp-detect-badge ${badge.tone}`} title={badge.detail}>
                    <div>
                      <strong className="lp-detect-title">Grabado local GNU LilyPond</strong>
                      <div className="lp-detect-text">{badge.label}</div>
                    </div>
                    {localLpStatus.runtime === 'tauri' && (
                      <button
                        type="button"
                        className="lp-detect-retry"
                        onClick={() => {
                          void detectLocalLilyPond().then((s) => setLocalLpStatus(s));
                        }}
                      >
                        Reverificar
                      </button>
                    )}
                  </div>
                );
              })()}
            </form>
          )}

          {/* TAB: CURSOS */}
          {tab === 'courses' && (
            <div className="td-split-layout">
              <div className="td-list-pane">
                <div className="td-subsection-header">
                  <h3>Cursos ({courses.length})</h3>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    disabled={loadingData}
                    onClick={() => void refreshCourses()}
                  >
                    Recargar
                  </button>
                </div>
                {courses.length === 0 ? (
                  <div className="empty-state-editorial">
                    Aún no hay cursos registrados. Crea el primero en el formulario.
                  </div>
                ) : (
                  <div className="td-card-list">
                    {courses.map((c) => (
                      <div
                        key={c.course_id}
                        className={`td-item-card ${selectedCourseId === c.course_id ? 'selected' : ''}`}
                      >
                        <div className="td-item-card-top">
                          <div>
                            <strong>{c.name}</strong>
                            <div className="cal-hint tabular">
                              {c.academic_year} · {c.teacher_email}
                            </div>
                          </div>
                          <span className={`status-pill ${c.active ? 'status-green' : 'status-muted'}`}>
                            {c.active ? 'Activo' : 'Inactivo'}
                          </span>
                        </div>
                        <div className="td-item-card-bottom">
                          <span className="mono-code tabular">{c.join_code}</span>
                          <div className="td-item-actions">
                            <button
                              type="button"
                              className="btn-hairline btn-sm"
                              onClick={() => void handleCopyCode(c.join_code)}
                            >
                              {copiedJoinCode === c.join_code ? 'Copiado' : 'Copiar código'}
                            </button>
                            <button
                              type="button"
                              className="btn-hairline btn-sm"
                              onClick={() => {
                                setSelectedCourseId(c.course_id);
                                handleEditCourse(c);
                              }}
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form className="td-form-pane" onSubmit={(e) => void handleSaveCourse(e)}>
                <div className="td-subsection-header">
                  <h3>{editingCourseId ? 'Editar curso' : 'Nuevo curso'}</h3>
                  {editingCourseId && (
                    <button type="button" className="btn-hairline btn-sm" onClick={resetCourseForm}>
                      Cancelar edición
                    </button>
                  )}
                </div>

                <div className="form-field">
                  <label htmlFor="td-course-name" className="field-label">
                    Nombre del curso
                  </label>
                  <input
                    id="td-course-name"
                    type="text"
                    required
                    className="input-editorial"
                    placeholder="Ej. Lectura Rítmica I — Sección A"
                    value={courseName}
                    onChange={(e) => setCourseName(e.target.value)}
                  />
                </div>

                <div className="td-form-row-2">
                  <div className="form-field">
                    <label htmlFor="td-course-year" className="field-label">
                      Año académico
                    </label>
                    <input
                      id="td-course-year"
                      type="text"
                      required
                      className="input-editorial tabular"
                      value={courseYear}
                      onChange={(e) => setCourseYear(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="td-course-code" className="field-label">
                      Código de ingreso
                    </label>
                    <div className="td-password-row">
                      <input
                        id="td-course-code"
                        type="text"
                        required
                        className="input-editorial mono-upper"
                        value={courseJoinCode}
                        onChange={(e) => setCourseJoinCode(e.target.value.toUpperCase())}
                      />
                      <button
                        type="button"
                        className="btn-hairline btn-sm"
                        onClick={() => setCourseJoinCode(generateJoinCode())}
                      >
                        Generar
                      </button>
                    </div>
                  </div>
                </div>

                <div className="form-field">
                  <label htmlFor="td-course-email" className="field-label">
                    Correo docente
                  </label>
                  <input
                    id="td-course-email"
                    type="email"
                    required
                    className="input-editorial"
                    placeholder="profesor@institucion.edu"
                    value={courseTeacherEmail}
                    onChange={(e) => setCourseTeacherEmail(e.target.value)}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="td-course-cal" className="field-label">
                    Preset de calibración por defecto (JSON)
                  </label>
                  <textarea
                    id="td-course-cal"
                    rows={3}
                    className="input-editorial mono-textarea"
                    value={courseCalPreset}
                    onChange={(e) => setCourseCalPreset(e.target.value)}
                  />
                </div>

                <label className="checkbox-editorial">
                  <input
                    type="checkbox"
                    checked={courseActive}
                    onChange={(e) => setCourseActive(e.target.checked)}
                  />
                  <span>Curso activo (permite ingreso de estudiantes)</span>
                </label>

                <button type="submit" className="btn-primary">
                  {editingCourseId ? 'Actualizar curso' : 'Crear curso'}
                </button>
              </form>
            </div>
          )}

          {/* TAB: UNIDADES */}
          {tab === 'units' && (
            <div className="td-section">
              <div className="td-filter-bar">
                <div className="form-field">
                  <label htmlFor="td-unit-course-sel" className="field-label">
                    Curso
                  </label>
                  <select
                    id="td-unit-course-sel"
                    className="select-editorial"
                    value={selectedCourseId}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                  >
                    {courses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name} ({c.join_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="td-split-layout">
                <div className="td-list-pane">
                  <h3>Unidades ({units.length})</h3>
                  {units.length === 0 ? (
                    <div className="empty-state-editorial">
                      No hay unidades creadas para este curso.
                    </div>
                  ) : (
                    <div className="td-card-list">
                      {units.map((u) => (
                        <div key={u.unit_id} className="td-item-card">
                          <div className="td-item-card-top">
                            <div>
                              <span className="unit-index-label tabular">Unidad {u.order_index}</span>
                              <div>
                                <strong>{u.title}</strong>
                              </div>
                              {u.description && <div className="cal-hint">{u.description}</div>}
                            </div>
                            <span
                              className={`status-pill ${u.visible ? 'status-green' : 'status-muted'}`}
                            >
                              {u.visible ? 'Visible' : 'Oculta'}
                            </span>
                          </div>
                          <div className="td-item-card-bottom">
                            <span className="cal-hint tabular">
                              {assignments.filter((a) => a.unit_id === u.unit_id).length}{' '}
                              asignaciones
                            </span>
                            <button
                              type="button"
                              className="btn-hairline btn-sm"
                              onClick={() => handleEditUnit(u)}
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <form className="td-form-pane" onSubmit={(e) => void handleSaveUnit(e)}>
                  <div className="td-subsection-header">
                    <h3>{editingUnitId ? 'Editar unidad' : 'Nueva unidad'}</h3>
                    {editingUnitId && (
                      <button type="button" className="btn-hairline btn-sm" onClick={resetUnitForm}>
                        Cancelar edición
                      </button>
                    )}
                  </div>

                  <div className="td-form-row-2">
                    <div className="form-field">
                      <label htmlFor="td-unit-order" className="field-label">
                        Orden
                      </label>
                      <input
                        id="td-unit-order"
                        type="number"
                        min={1}
                        required
                        className="input-editorial tabular"
                        value={unitOrderIndex}
                        onChange={(e) => setUnitOrderIndex(Number(e.target.value) || 1)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-unit-title" className="field-label">
                        Título
                      </label>
                      <input
                        id="td-unit-title"
                        type="text"
                        required
                        className="input-editorial"
                        placeholder="Ej. Síncopas y contratiempos"
                        value={unitTitle}
                        onChange={(e) => setUnitTitle(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="form-field">
                    <label htmlFor="td-unit-desc" className="field-label">
                      Descripción
                    </label>
                    <textarea
                      id="td-unit-desc"
                      rows={3}
                      className="input-editorial"
                      placeholder="Objetivos pedagógicos breves..."
                      value={unitDescription}
                      onChange={(e) => setUnitDescription(e.target.value)}
                    />
                  </div>

                  <label className="checkbox-editorial">
                    <input
                      type="checkbox"
                      checked={unitVisible}
                      onChange={(e) => setUnitVisible(e.target.checked)}
                    />
                    <span>Visible para estudiantes</span>
                  </label>

                  <button type="submit" className="btn-primary">
                    {editingUnitId ? 'Actualizar unidad' : 'Crear unidad'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* TAB: ASIGNACIONES */}
          {tab === 'assignments' && (
            <div className="td-section">
              <div className="td-filter-bar">
                <div className="form-field">
                  <label htmlFor="td-asg-course-sel" className="field-label">
                    Curso
                  </label>
                  <select
                    id="td-asg-course-sel"
                    className="select-editorial"
                    value={selectedCourseId}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                  >
                    {courses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name} ({c.join_code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="td-asg-unit-filter" className="field-label">
                    Filtrar por unidad
                  </label>
                  <select
                    id="td-asg-unit-filter"
                    className="select-editorial"
                    value={selectedUnitFilter}
                    onChange={(e) => setSelectedUnitFilter(e.target.value)}
                  >
                    <option value="">Todas las unidades</option>
                    {units.map((u) => (
                      <option key={u.unit_id} value={u.unit_id}>
                        U{u.order_index} · {u.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="td-split-layout td-split-assignments">
                <div className="td-list-pane">
                  <h3>Asignaciones ({filteredAssignments.length})</h3>
                  {filteredAssignments.length === 0 ? (
                    <div className="empty-state-editorial">
                      No hay asignaciones para el filtro actual.
                    </div>
                  ) : (
                    <div className="td-card-list">
                      {filteredAssignments.map((a) => (
                        <div key={a.assignment_id} className="td-item-card">
                          <div className="td-item-card-top">
                            <div>
                              <span className="cal-hint">
                                {unitTitleById.get(a.unit_id) ?? 'Sin unidad'}
                              </span>
                              <div>
                                <strong>{a.title}</strong>
                              </div>
                            </div>
                            <span
                              className={`status-pill ${
                                a.status === 'published'
                                  ? 'status-green'
                                  : a.status === 'closed'
                                    ? 'status-red'
                                    : 'status-amber'
                              }`}
                            >
                              {STATUS_LABELS[a.status]}
                            </span>
                          </div>
                          <div className="assignment-pills">
                            <span className="meta-pill">
                              {a.role_mode === 'assessment' ? 'Evaluación' : 'Práctica'}
                            </span>
                            <span className="meta-pill">{a.locked_profile}</span>
                            <span className="meta-pill tabular">{a.locked_tempo_pct}%</span>
                            <span className="meta-pill tabular">{a.max_attempts} intentos</span>
                            {a.due_at_iso && (
                              <span className="meta-pill tabular">
                                Límite {formatDateEsCL(a.due_at_iso)}
                              </span>
                            )}
                          </div>
                          <div className="td-item-actions">
                            {a.status !== 'published' && (
                              <button
                                type="button"
                                className="btn-hairline btn-sm"
                                onClick={() => void handleQuickStatus(a, 'published')}
                              >
                                Publicar
                              </button>
                            )}
                            {a.status !== 'closed' && (
                              <button
                                type="button"
                                className="btn-hairline btn-sm"
                                onClick={() => void handleQuickStatus(a, 'closed')}
                              >
                                Cerrar
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-hairline btn-sm"
                              onClick={() => handleEditAssignment(a)}
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <form className="td-form-pane" onSubmit={(e) => void handleSaveAssignment(e)}>
                  <div className="td-subsection-header">
                    <h3>{editingAssignmentId ? 'Editar asignación' : 'Nueva asignación'}</h3>
                    {editingAssignmentId && (
                      <button
                        type="button"
                        className="btn-hairline btn-sm"
                        onClick={resetAssignmentForm}
                      >
                        Cancelar edición
                      </button>
                    )}
                  </div>

                  <div className="td-form-row-2">
                    <div className="form-field">
                      <label htmlFor="td-asg-unit" className="field-label">
                        Unidad
                      </label>
                      <select
                        id="td-asg-unit"
                        required
                        className="select-editorial"
                        value={asgUnitId}
                        onChange={(e) => setAsgUnitId(e.target.value)}
                      >
                        <option value="" disabled>
                          Selecciona unidad
                        </option>
                        {units.map((u) => (
                          <option key={u.unit_id} value={u.unit_id}>
                            U{u.order_index} · {u.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-status" className="field-label">
                        Estado
                      </label>
                      <select
                        id="td-asg-status"
                        className="select-editorial"
                        value={asgStatus}
                        onChange={(e) => setAsgStatus(e.target.value as AssignmentStatus)}
                      >
                        <option value="draft">Borrador</option>
                        <option value="published">Publicada</option>
                        <option value="closed">Cerrada</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-field">
                    <label htmlFor="td-asg-title" className="field-label">
                      Título
                    </label>
                    <input
                      id="td-asg-title"
                      type="text"
                      required
                      className="input-editorial"
                      placeholder="Ej. Control 1 — Patrones en 3/4"
                      value={asgTitle}
                      onChange={(e) => setAsgTitle(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="td-asg-instr" className="field-label">
                      Instrucciones al estudiante
                    </label>
                    <textarea
                      id="td-asg-instr"
                      rows={2}
                      className="input-editorial"
                      value={asgInstructions}
                      onChange={(e) => setAsgInstructions(e.target.value)}
                    />
                  </div>

                  <div className="td-score-source-box">
                    <div className="segmented segmented-compact">
                      <button
                        type="button"
                        className={`seg-btn ${asgScoreSource === 'library' ? 'active' : ''}`}
                        onClick={() => setAsgScoreSource('library')}
                      >
                        Biblioteca curricular
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${asgScoreSource === 'upload' ? 'active' : ''}`}
                        onClick={() => setAsgScoreSource('upload')}
                      >
                        Subir .musicxml / .mxl / .rhythmpack
                      </button>
                    </div>

                    {asgScoreSource === 'library' ? (
                      <select
                        className="select-editorial"
                        aria-label="Seleccionar partitura de biblioteca"
                        value={asgSelectedLibraryId}
                        onChange={(e) => setAsgSelectedLibraryId(e.target.value)}
                      >
                        {libraryScores.some((s) => s.engine === 'lilypond') ? (
                          <>
                            <optgroup
                              label={`Banco GNU LilyPond 2.26.0 AOT (${libraryScores.filter((s) => s.engine === 'lilypond').length} obras)`}
                            >
                              {libraryScores
                                .filter((s) => s.engine === 'lilypond')
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    [{s.level}] {s.label}
                                  </option>
                                ))}
                            </optgroup>
                            <optgroup
                              label={`Partituras de referencia (${libraryScores.filter((s) => s.engine !== 'lilypond').length} Golden Scores · Verovio)`}
                            >
                              {libraryScores
                                .filter((s) => s.engine !== 'lilypond')
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    [{s.level}] {s.label}
                                  </option>
                                ))}
                            </optgroup>
                          </>
                        ) : (
                          libraryScores.map((s) => (
                            <option key={s.id} value={s.id}>
                              [{s.level}] {s.label}
                            </option>
                          ))
                        )}
                      </select>
                    ) : (
                      <div className="td-upload-row">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".musicxml,.mxl,.xml,.rhythmpack,.json"
                          className="sr-only"
                          onChange={(e) => void handleUploadScoreFile(e)}
                        />
                        <button
                          type="button"
                          className="btn-hairline btn-sm"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Elegir archivo…
                        </button>
                        <span className="cal-hint">
                          {asgUploadedLabel || 'Sin archivo cargado'}
                        </span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn-hairline btn-sm no-print"
                        onClick={() => setPrintGuideOpen(true)}
                      >
                        Imprimir / PDF Guía (Carta)
                      </button>
                    </div>
                  </div>

                  <div className="builder-grid">
                    <div className="form-field">
                      <label htmlFor="td-asg-mode" className="field-label">
                        Modalidad
                      </label>
                      <select
                        id="td-asg-mode"
                        className="select-editorial"
                        value={asgRoleMode}
                        onChange={(e) => setAsgRoleMode(e.target.value as AssignmentRoleMode)}
                      >
                        <option value="assessment">Evaluación</option>
                        <option value="practice">Práctica</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-profile" className="field-label">
                        Perfil bloqueado
                      </label>
                      <select
                        id="td-asg-profile"
                        className="select-editorial"
                        value={asgProfile}
                        onChange={(e) => setAsgProfile(e.target.value as DifficultyProfile)}
                      >
                        {PROFILES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-tempo" className="field-label">
                        Tempo % (40–120)
                      </label>
                      <input
                        id="td-asg-tempo"
                        type="number"
                        min={40}
                        max={120}
                        className="input-editorial tabular"
                        value={asgTempoPct}
                        onChange={(e) => setAsgTempoPct(Number(e.target.value) || 100)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-attempts" className="field-label">
                        Máx. intentos
                      </label>
                      <input
                        id="td-asg-attempts"
                        type="number"
                        min={1}
                        max={50}
                        className="input-editorial tabular"
                        value={asgMaxAttempts}
                        onChange={(e) => setAsgMaxAttempts(Number(e.target.value) || 1)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-rule" className="field-label">
                        Regla de nota
                      </label>
                      <select
                        id="td-asg-rule"
                        className="select-editorial"
                        value={asgScoringRule}
                        onChange={(e) => setAsgScoringRule(e.target.value as AssignmentScoringRule)}
                      >
                        <option value="best_of_n">Mejor de N intentos</option>
                        <option value="single">Intento único</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="td-asg-due" className="field-label">
                        Fecha límite (opcional)
                      </label>
                      <input
                        id="td-asg-due"
                        type="datetime-local"
                        className="input-editorial tabular"
                        value={asgDueLocal}
                        onChange={(e) => setAsgDueLocal(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="builder-checks">
                    <label className="checkbox-editorial">
                      <input
                        type="checkbox"
                        checked={asgAllowListen}
                        onChange={(e) => setAsgAllowListen(e.target.checked)}
                      />
                      <span>Escuchar ejemplo</span>
                    </label>
                    <label className="checkbox-editorial">
                      <input
                        type="checkbox"
                        checked={asgAllowWait}
                        onChange={(e) => setAsgAllowWait(e.target.checked)}
                      />
                      <span>Paso a paso (Wait Mode)</span>
                    </label>
                    <label className="checkbox-editorial">
                      <input
                        type="checkbox"
                        checked={asgAllowCalEdit}
                        onChange={(e) => setAsgAllowCalEdit(e.target.checked)}
                      />
                      <span>Permitir calibración</span>
                    </label>
                  </div>

                  <button type="submit" className="btn-primary">
                    {editingAssignmentId ? 'Actualizar asignación' : 'Crear asignación'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* TAB: LIBRO DE NOTAS & VERIFICADOR */}
          {tab === 'gradebook' && (
            <div className="td-section">
              {/* Instant Verifier */}
              <div className="verifier-box">
                <div className="td-subsection-header">
                  <h3>Verificador instantáneo de comprobantes</h3>
                </div>
                <form className="verifier-form" onSubmit={(e) => void handleVerifyReceipt(e)}>
                  <input
                    type="text"
                    className="input-editorial mono-upper"
                    placeholder="RA-2026-XXXX-XXXX"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value.toUpperCase())}
                    aria-label="Código RA a verificar"
                  />
                  <button type="submit" className="btn-primary btn-sm" disabled={verifying}>
                    {verifying ? 'Verificando…' : 'Verificar comprobante'}
                  </button>
                </form>
                {verifyError && <div className="cal-error">{verifyError}</div>}
                {verifyResult && (
                  <div
                    className={`verifier-result ${
                      verifyResult.valid ? 'valid' : verifyResult.tampered ? 'tampered' : 'missing'
                    }`}
                  >
                    <div className="verifier-result-header">
                      <span
                        className={`status-pill ${
                          verifyResult.valid
                            ? 'status-green'
                            : verifyResult.tampered
                              ? 'status-red'
                              : 'status-amber'
                        }`}
                      >
                        {verifyResult.valid
                          ? 'Válido'
                          : verifyResult.tampered
                            ? 'Alterado'
                            : 'No encontrado'}
                      </span>
                      <span className="mono-code tabular">{verifyResult.receipt_code}</span>
                    </div>
                    <p className="verifier-message">{verifyResult.message}</p>
                    {verifyResult.found && (
                      <div className="verifier-meta tabular">
                        <span>Iniciales: <strong>{verifyResult.student_initials ?? '—'}</strong></span>
                        <span>Curso: <strong>{verifyResult.course_name ?? '—'}</strong></span>
                        <span>Asignación: <strong>{verifyResult.assignment_title ?? '—'}</strong></span>
                        <span>Intento: <strong>{verifyResult.attempt_number ?? '—'}</strong></span>
                        <span>
                          Puntaje:{' '}
                          <strong>
                            {verifyResult.total_score !== null
                              ? `${verifyResult.total_score.toFixed(1)}/100`
                              : '—'}
                          </strong>
                        </span>
                        <span>
                          Centrado:{' '}
                          <strong>
                            {verifyResult.centered_score !== null
                              ? `${verifyResult.centered_score.toFixed(1)}/100`
                              : '—'}
                          </strong>
                        </span>
                        <span>
                          Fecha: <strong>{formatDateEsCL(verifyResult.server_timestamp_iso)}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Filters */}
              <div className="td-filter-bar">
                <div className="form-field">
                  <label htmlFor="td-gb-course" className="field-label">
                    Curso
                  </label>
                  <select
                    id="td-gb-course"
                    className="select-editorial"
                    value={selectedCourseId}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                  >
                    {courses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="td-gb-unit" className="field-label">
                    Unidad
                  </label>
                  <select
                    id="td-gb-unit"
                    className="select-editorial"
                    value={selectedUnitFilter}
                    onChange={(e) => {
                      setSelectedUnitFilter(e.target.value);
                      setFilterAssignmentId('');
                    }}
                  >
                    <option value="">Todas</option>
                    {units.map((u) => (
                      <option key={u.unit_id} value={u.unit_id}>
                        U{u.order_index} · {u.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="td-gb-asg" className="field-label">
                    Asignación
                  </label>
                  <select
                    id="td-gb-asg"
                    className="select-editorial"
                    value={filterAssignmentId}
                    onChange={(e) => setFilterAssignmentId(e.target.value)}
                  >
                    <option value="">Todas</option>
                    {filteredAssignments.map((a) => (
                      <option key={a.assignment_id} value={a.assignment_id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="td-gb-search" className="field-label">
                    Buscar estudiante / RA
                  </label>
                  <input
                    id="td-gb-search"
                    type="search"
                    className="input-editorial"
                    placeholder="Nombre, correo o RA-..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>

              {/* Analytics KPI strip & weakest measures */}
              {analytics && (
                <div className="td-analytics-panel">
                  <div className="analytics-grid">
                    <div className="kpi-card">
                      <span className="metric-label">Inscritos</span>
                      <span className="kpi-number tabular">{analytics.enrolled_students}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="metric-label">Entregas</span>
                      <span className="kpi-number tabular">{analytics.total_submissions}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="metric-label">Tasa entrega</span>
                      <span className="kpi-number tabular">
                        {analytics.overall_submission_rate_pct.toFixed(0)}
                        <small>%</small>
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="metric-label">Promedio absoluto</span>
                      <span className="kpi-number tabular">
                        {analytics.avg_total_score.toFixed(1)}
                        <small>/100</small>
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="metric-label">Promedio centrado</span>
                      <span className="kpi-number tabular accent-green">
                        {analytics.avg_centered_score.toFixed(1)}
                        <small>/100</small>
                      </span>
                    </div>
                  </div>

                  {analytics.weakest_measures.length > 0 && (
                    <div className="weak-measures-box">
                      <span className="field-label">Compases más débiles del curso</span>
                      <div className="weak-bar-list">
                        {analytics.weakest_measures.slice(0, 6).map((wm) => {
                          const pct = Math.max(0, Math.min(100, wm.avg_accuracy_pct));
                          const color =
                            pct >= 85 ? 'var(--green)' : pct >= 60 ? 'var(--amber)' : 'var(--red)';
                          return (
                            <div key={wm.unrolled_measure} className="weak-bar">
                              <span className="weak-bar-label tabular">C. {wm.unrolled_measure}</span>
                              <div className="weak-bar-track">
                                <div
                                  className="weak-bar-fill"
                                  style={{ width: `${pct}%`, background: color }}
                                />
                              </div>
                              <span className="weak-bar-val tabular">
                                {pct.toFixed(0)}% ({wm.occurrences})
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Exports header */}
              <div className="td-subsection-header">
                <h3>Entregas ({filteredSubmissions.length})</h3>
                <div className="td-item-actions no-print">
                  <button
                    type="button"
                    className={`btn-hairline btn-sm ${gradebookPreviewOpen ? 'active-toggle' : ''}`}
                    aria-pressed={gradebookPreviewOpen}
                    onClick={() => setGradebookPreviewOpen((v) => !v)}
                  >
                    {gradebookPreviewOpen ? 'Ocultar vista Carta' : 'Vista previa Carta'}
                  </button>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    onClick={() => {
                      const activeCourse = courses.find((c) => c.course_id === selectedCourseId) ?? null;
                      const unitLabel = selectedUnitFilter
                        ? unitTitleById.get(selectedUnitFilter) ?? ''
                        : '';
                      const asgLabel = filterAssignmentId
                        ? assignmentTitleById.get(filterAssignmentId) ?? ''
                        : '';
                      const filterLabel =
                        [unitLabel, asgLabel, searchQuery.trim()].filter(Boolean).join(' · ') ||
                        'Todas las unidades y asignaciones';
                      printGradebookSummary({
                        course: activeCourse,
                        analytics,
                        submissions: filteredSubmissions,
                        assignmentTitleById,
                        eloSummary: courseEloSummary,
                        filterLabel,
                      });
                    }}
                  >
                    Imprimir / PDF Resumen
                  </button>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    disabled={filteredSubmissions.length === 0}
                    onClick={() => handleExportCSV('standard')}
                  >
                    Exportar CSV (Excel)
                  </button>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    disabled={filteredSubmissions.length === 0}
                    onClick={() => handleExportCSV('google_classroom')}
                  >
                    Exportar Google Classroom
                  </button>
                </div>
              </div>

              {gradebookPreviewOpen && (
                <section
                  className="gradebook-print-preview"
                  aria-label="Vista previa Carta del resumen docente"
                >
                  <div className="print-sheet-preview-canvas">
                    <header className="ps-inst-header">
                      <strong>
                        RhythmAcademy Classroom Cloud · Resumen Docente
                      </strong>
                      <span>
                        {courses.find((c) => c.course_id === selectedCourseId)?.name ?? 'Curso'} (
                        {courses.find((c) => c.course_id === selectedCourseId)?.academic_year ?? '2027'})
                      </span>
                    </header>
                    <table className="ps-student-box">
                      <tbody>
                        <tr>
                          <td>
                            <strong>Inscritos:</strong> {analytics?.enrolled_students ?? 0}
                          </td>
                          <td>
                            <strong>Entregas:</strong> {filteredSubmissions.length}
                          </td>
                          <td>
                            <strong>Promedio:</strong>{' '}
                            {(analytics?.avg_total_score ?? 0).toFixed(1)}/100 ·{' '}
                            <strong>
                              Nota{' '}
                              {formatChileanGrade(
                                scorePctToChileanGrade(analytics?.avg_total_score ?? 0, 0.6)
                              )}
                            </strong>{' '}
                            (60%)
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    <div className="ps-notes-box">
                      <strong>Entregas incluidas ({filteredSubmissions.length}):</strong>{' '}
                      Escala chilena 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP).
                    </div>
                  </div>
                </section>
              )}

              <div className="table-scroll">
                <table className="editorial-table">
                  <thead>
                    <tr>
                      <th>Estudiante</th>
                      <th>Asignación</th>
                      <th>Intento</th>
                      <th>Absoluto</th>
                      <th>Centrado</th>
                      <th>Desvío</th>
                      <th>Tendencia</th>
                      <th>Estruct.</th>
                      <th>Comprobante</th>
                      <th>Fecha servidor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSubmissions.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="cal-hint" style={{ textAlign: 'center', padding: 18 }}>
                          No hay entregas que coincidan con el filtro seleccionado.
                        </td>
                      </tr>
                    ) : (
                      filteredSubmissions.map((sub) => (
                        <tr key={sub.submission_id}>
                          <td>
                            <strong>{sub.student_name}</strong>
                            <div className="cal-hint">{sub.student_email}</div>
                          </td>
                          <td>{assignmentTitleById.get(sub.assignment_id) ?? sub.assignment_id}</td>
                          <td className="tabular">{sub.attempt_number}</td>
                          <td className="tabular strong">{sub.total_score.toFixed(1)}</td>
                          <td className="tabular">{sub.centered_score.toFixed(1)}</td>
                          <td className="tabular">
                            {sub.mean_offset_ms > 0 ? '+' : ''}
                            {sub.mean_offset_ms.toFixed(1)} ms
                          </td>
                          <td>{TENDENCY_LABELS[sub.tendency]}</td>
                          <td className="tabular">{sub.structural_error_count}</td>
                          <td className="mono-code tabular">{sub.receipt_code}</td>
                          <td className="tabular">{formatDateEsCL(sub.server_timestamp_iso)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: EVOLUCIÓN ELO */}
          {tab === 'elo' && (
            <div className="td-section" aria-label="Evolución ELO por curso y estudiante">
              <div className="td-filter-bar">
                <div className="form-field">
                  <label htmlFor="td-elo-course" className="field-label">
                    Curso
                  </label>
                  <select
                    id="td-elo-course"
                    className="select-editorial"
                    value={selectedCourseId}
                    onChange={(e) => {
                      setSelectedCourseId(e.target.value);
                      setSelectedEloStudentEmail(null);
                    }}
                  >
                    {courses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name} ({c.join_code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="td-item-actions no-print" style={{ alignSelf: 'flex-end' }}>
                  {backend.mode === 'local-mock' && courseEloSummary.submissionCount === 0 && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={seedingDemoSubs}
                      onClick={() => void handleSeedDemoSubmissions()}
                    >
                      {seedingDemoSubs
                        ? 'Generando entregas…'
                        : `Cargar entregas de muestra (${DEMO_JOIN_CODE})`}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    disabled={courseEloSummary.students.length === 0}
                    onClick={handleExportEloCSV}
                  >
                    Exportar CSV ELO
                  </button>
                  <button
                    type="button"
                    className="btn-hairline btn-sm"
                    onClick={() => {
                      const activeCourse = courses.find((c) => c.course_id === selectedCourseId) ?? null;
                      printGradebookSummary({
                        course: activeCourse,
                        analytics,
                        submissions,
                        assignmentTitleById,
                        eloSummary: courseEloSummary,
                        filterLabel: 'Evolución ELO (7 ejes · 2,0–7,0 al 60%)',
                      });
                    }}
                  >
                    Imprimir / PDF Carta (con ELO)
                  </button>
                </div>
              </div>

              <div className="analytics-grid">
                <div className="kpi-card">
                  <span className="metric-label">ELO global promedio</span>
                  <span className="kpi-number tabular">{courseEloSummary.courseAvgGlobalElo}</span>
                  <span className="kpi-sub">{courseEloSummary.courseLeague.title}</span>
                </div>
                <div className="kpi-card">
                  <span className="metric-label">Nota promedio curso (60%)</span>
                  <span
                    className={`kpi-number tabular ${
                      courseEloSummary.submissionCount === 0
                        ? ''
                        : courseEloSummary.courseAvgChileanGrade >= 4.0
                          ? 'accent-green'
                          : 'accent-red'
                    }`}
                  >
                    {courseEloSummary.submissionCount === 0
                      ? '—'
                      : formatChileanGrade(courseEloSummary.courseAvgChileanGrade)}
                  </span>
                  <span className="kpi-sub tabular">
                    {courseEloSummary.submissionCount === 0
                      ? 'Sin entregas aún'
                      : `${courseEloSummary.courseAvgScorePct.toFixed(1)}% · ROUND_HALF_UP`}
                  </span>
                </div>
                <div className="kpi-card">
                  <span className="metric-label">Estudiantes activos</span>
                  <span className="kpi-number tabular">{courseEloSummary.studentCount}</span>
                </div>
                <div className="kpi-card">
                  <span className="metric-label">Entregas evaluadas</span>
                  <span className="kpi-number tabular">{courseEloSummary.submissionCount}</span>
                </div>
              </div>

              <div className="td-elo-grid">
                <div className="weak-measures-box">
                  <span className="field-label">7 ejes ELO promedio del curso</span>
                  <div className="td-elo-axis-list">
                    {courseEloSummary.axes.map((ax) => {
                      const pct = Math.max(4, Math.min(100, ((ax.avgElo - 800) / 600) * 100));
                      const color =
                        ax.deltaFromBase > 0
                          ? '#0e6027'
                          : ax.deltaFromBase < 0
                            ? '#b24600'
                            : '#5c5c5c';
                      return (
                        <div key={ax.axis} className="td-elo-axis-row">
                          <div className="td-elo-axis-label">
                            <strong>{ax.label}</strong>
                            <span className="cal-hint">{ax.competencyLabel}</span>
                          </div>
                          <div className="weak-bar-track">
                            <div
                              className="weak-bar-fill"
                              style={{ width: `${pct}%`, background: color }}
                            />
                          </div>
                          <span className="weak-bar-val tabular">
                            {ax.avgElo}{' '}
                            <small style={{ color }}>
                              ({ax.deltaFromBase > 0 ? '+' : ''}
                              {ax.deltaFromBase})
                            </small>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="weak-measures-box">
                  <span className="field-label">Tendencia histórica del curso</span>
                  <div
                    className="td-elo-sparkline-wrap"
                    dangerouslySetInnerHTML={{
                      __html: buildCourseEloSparklineSVG(courseEloSummary.courseTimeline),
                    }}
                  />
                  <span className="cal-hint">
                    Línea punteada = ELO base 1000 · Escala IRT calibrada sin piso inflacionario (K_d independiente por eje).
                  </span>
                </div>
              </div>

              <div className="table-scroll">
                <table className="editorial-table">
                  <thead>
                    <tr>
                      <th>Estudiante</th>
                      <th>Entregas</th>
                      <th>ELO global</th>
                      <th>Δ</th>
                      <th>Banda</th>
                      <th>Prom. %</th>
                      <th>Nota (60%)</th>
                      <th>Tendencia</th>
                      <th>Detalle 7 ejes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {courseEloSummary.students.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="cal-hint" style={{ textAlign: 'center', padding: 18 }}>
                          Aún no hay entregas para calcular la evolución ELO del curso.
                        </td>
                      </tr>
                    ) : (
                      courseEloSummary.students.map((st) => {
                        const isSelected = selectedEloStudentEmail === st.studentEmail;
                        return (
                          <tr key={st.studentEmail} className={isSelected ? 'td-row-selected' : undefined}>
                            <td>
                              <strong>{st.studentName}</strong>
                              <div className="cal-hint">{st.studentEmail}</div>
                            </td>
                            <td className="tabular">{st.submissionsCount}</td>
                            <td className="tabular strong">{st.globalElo}</td>
                            <td
                              className="tabular"
                              style={{
                                color:
                                  st.eloDelta > 0
                                    ? '#0e6027'
                                    : st.eloDelta < 0
                                      ? '#b24600'
                                      : '#5c5c5c',
                              }}
                            >
                              {st.eloDelta > 0 ? '+' : ''}
                              {st.eloDelta}
                            </td>
                            <td>{st.league.title}</td>
                            <td className="tabular">{st.avgScorePct.toFixed(1)}%</td>
                            <td
                              className="tabular strong"
                              style={{ color: st.chileanGrade >= 4.0 ? '#0e6027' : '#b24600' }}
                            >
                              {formatChileanGrade(st.chileanGrade)}
                            </td>
                            <td>
                              {st.trend === 'up'
                                ? '↑ Sube'
                                : st.trend === 'down'
                                  ? '↓ Baja'
                                  : '→ Estable'}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-hairline btn-sm"
                                onClick={() =>
                                  setSelectedEloStudentEmail(isSelected ? null : st.studentEmail)
                                }
                              >
                                {isSelected ? 'Ocultar' : 'Ver ejes'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {selectedEloStudent && (
                <section className="td-diagnostic-box" aria-label={`Detalle 7 ejes de ${selectedEloStudent.studentName}`}>
                  <div className="td-subsection-header">
                    <strong>
                      Desglose 7 ejes · {selectedEloStudent.studentName} ({selectedEloStudent.globalElo} ELO · Nota {formatChileanGrade(selectedEloStudent.chileanGrade)})
                    </strong>
                    <button
                      type="button"
                      className="btn-hairline btn-sm"
                      onClick={() => setSelectedEloStudentEmail(null)}
                    >
                      Cerrar detalle
                    </button>
                  </div>
                  <div className="td-student-axes-grid">
                    {courseEloSummary.axes.map((ax) => (
                      <div key={ax.axis} className="kpi-card">
                        <span className="metric-label">{ax.label}</span>
                        <span className="kpi-number tabular" style={{ fontSize: 18 }}>
                          {selectedEloStudent.domainElo[ax.axis]}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        <footer className="modal-footer no-print">
          <button type="button" className="btn-hairline" onClick={onClose}>
            Cerrar panel docente
          </button>
        </footer>
      </div>

      <InstitutionalPrintModal
        open={printGuideOpen}
        initialScoreId={findLilyPondScoreById(asgSelectedLibraryId)?.id ?? null}
        defaultCourse={courses.find((c) => c.course_id === selectedCourseId)?.name ?? ''}
        onClose={() => setPrintGuideOpen(false)}
      />
    </div>
  );
}
