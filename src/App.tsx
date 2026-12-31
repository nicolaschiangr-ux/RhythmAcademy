import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  compileMXL,
  compileMusicXML,
  type RehearsalMark,
  type ScoreEvent,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  PROFILE_WINDOWS,
  createLiveJudge,
  evaluateWaitStep,
  type DifficultyProfile,
  type EventJudgment,
  type LiveJudge,
  type PedagogicalReport,
} from '@rhythm-academy/judge-core';
import {
  createAudioEngine,
  getAvailableMeasures,
  projectScoreForSpeed,
  type IAudioEngine,
  type InputSource,
  type LoopRange,
  type MicCalibration,
  type MidiPortInfo,
  filterScoreForVoices,
} from './engine/AudioBridge';
import type {
  DetectedPitchSample,
  MuteBarsConfig,
  PracticeHistoryEntry,
  PracticeMode,
  RhythmPackItem,
  RhythmPackV1,
  SubdivisionMode,
} from './contracts/v2Types';
import {
  VerovioRenderer,
  type VerovioRendererHandle,
} from './verovio/VerovioRenderer';
import { LilyPondRenderer } from './lilypond/LilyPondRenderer';
import { VirtualMetallophone25 } from './lilypond/VirtualMetallophone25';
import {
  LILYPOND_SCORES,
  findLilyPondScoreById,
  formatChileanGrade,
  resolveLilyPondEloDomain,
} from './lilypond/lilypondCatalog';
import {
  PROJECTOR_LEVEL_FILTERS,
  PROJECTOR_SHORTCUT_LEGEND,
  PROJECTOR_STAND_PRESETS,
  countScoresByProjectorFilter,
  filterLilyPondScoresByLevel,
  resolveProjectorShortcut,
  type ProjectorLevelFilter,
  type ProjectorStandPreset,
} from './lilypond/projectorHelpers';
import {
  buildClassroomLibraryOptions,
  createLilyPondExercise,
  createMusicXmlExercise,
  findLilyPondScoreByPackItem,
  resolveKeyboardBindingMode,
  resolveMissionMutePreset,
  resolveMuteBarsBadgeState,
  resolveSessionExecutionPolicy,
  type ActiveExerciseState,
  type MutePresetKey,
} from './lilypond/activeExercise';
import { scorePctToChileanGrade } from './gamification/eloAcademyStore';
import type { LilyPondScoreEntry } from './lilypond/types';
import { CalibrationModal } from './components/CalibrationModal';
import { InstitutionalPrintModal } from './components/InstitutionalPrintModal';
import { ReportView } from './components/ReportView';
import { resolveHeaderContextBadge } from './components/reportFormatting';
import {
  RhythmPackModal,
  type LibraryScoreOption,
} from './components/RhythmPackModal';
import { parseRhythmPack } from './classroom/rhythmpack';
import {
  appendPracticeHistory,
  clearPracticeHistory,
  clearStudentCloudSession,
  loadCloudSettings,
  loadPracticeHistory,
  loadStudentCloudSession,
  loadStudentProfile,
  saveCloudSettings,
  saveStudentCloudSession,
  type CloudSettings,
  type StudentCloudSession,
  type StudentProfile,
} from './classroom/storage';
import {
  ClassroomBackendError,
  createClassroomBackend,
} from './classroom/backendClient';
import {
  getAppRole,
  getAppVersion,
  getConfiguredApiUrl,
  getRoleCapabilities,
} from './classroom/roleConfig';
import { generateClientSubmissionUuid } from './classroom/receiptCrypto';
import {
  attachOnlineSyncListener,
  enqueueOfflineSubmission,
  flushSyncQueue,
  loadSyncQueue,
} from './classroom/syncQueue';
import type {
  AssignmentRecord,
  OfflineQueuedSubmission,
  StudentCourseView,
  SubmissionPayload,
  SubmissionReceipt,
  WeakMeasureSummary,
} from './contracts/classroomTypes';
import { StudentPortal } from './components/StudentPortal';
import { CertificationModal } from './components/CertificationModal';
import { TeacherDashboard } from './components/TeacherDashboard';
import { TonalStudioView, type StudioTab } from './components/studio/TonalStudioView';
import { MicroAppsPortfolioView } from './components/portfolio/MicroAppsPortfolioView';
import { AcademyPathView } from './components/gamification/AcademyPathView';
import { SonicReactiveBackdrop } from './components/sonic/SonicReactiveBackdrop';
import {
  IconAcademyPath,
  IconDailyRings,
  IconEarCandy,
  IconSoundWave,
  IconStaffPencil,
  IconTargetWheel,
} from './components/icons/TeIcons';
import { earCandy, type EarCandyMode } from './engine/earCandy';
import {
  loadGamificationState,
  recordMissionOrPerformanceResult,
  saveGamificationState,
} from './gamification/eloAcademyStore';
import { loadPortfolioState } from './portfolio/portfolioStore';
import type {
  AcademyGamificationState,
  AcademyMissionNode,
} from './contracts/v4GamificationTypes';
import {
  buildPracticeStreakPayload,
  loadStreaksState,
  registerDailySessionActivity,
  saveStreaksState,
  type ActivityMetricCategory,
  type PersistedStreaksState,
} from './studio/practiceStreaks';

// Vite eager glob for the 5 Golden Scores (Verovio WASM regression bank per ADR-001)
const FIXTURE_MODULES = import.meta.glob<string>('../tests/fixtures/*.musicxml', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface FixtureOption {
  id: string;
  label: string;
  level: string;
  group: 'golden';
  xml: string;
}

const FIXTURE_LABELS: Record<string, string> = {
  '01_basic_4_4.musicxml': '01 · Básico 4/4',
  '02_ties_tuplets.musicxml': '02 · Ligaduras y tresillos',
  '03_mixed_meters.musicxml': '03 · Métricas mixtas (7/8)',
  '04_dynamics_articulations.musicxml': '04 · Dinámicas y articulaciones',
  '05_variable_bpm.musicxml': '05 · Tempo variable / fermata',
};

const GOLDEN_FIXTURES: FixtureOption[] = Object.entries(FIXTURE_MODULES)
  .map(([path, xml]) => {
    const file = path.split('/').pop() ?? path;
    return {
      id: `gold:${file}`,
      label: FIXTURE_LABELS[file] ?? file.replace(/\.musicxml$/i, ''),
      level: 'Referencia',
      group: 'golden' as const,
      xml,
    };
  })
  .sort((a, b) => a.id.localeCompare(b.id));

const LIBRARY_OPTIONS: LibraryScoreOption[] = buildClassroomLibraryOptions(
  GOLDEN_FIXTURES.map((s) => ({
    id: s.id,
    label: s.label,
    level: s.level,
    xml: s.xml,
    engine: 'verovio' as const,
  }))
);

const PROFILES: DifficultyProfile[] = ['Estudiante', 'Académico', 'Conservatorio'];
const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function buildMuteBarsConfig(preset: MutePresetKey): MuteBarsConfig {
  switch (preset) {
    case '1_1':
      return { mode: 'periodic', playBars: 1, muteBars: 1 };
    case '2_2':
      return { mode: 'periodic', playBars: 2, muteBars: 2 };
    case '4_2':
      return { mode: 'periodic', playBars: 4, muteBars: 2 };
    case 'random':
      return { mode: 'random', playBars: 1, muteBars: 1, randomProbability: 0.35 };
    case 'off':
    default:
      return { mode: 'off', playBars: 4, muteBars: 0 };
  }
}

function midiToNoteLabel(midi: number): string {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

interface LiveFeedbackBadge {
  text: string;
  status: 'green' | 'yellow' | 'red' | 'neutral';
  detail: string;
}

function formatTimingBadge(
  judgment: EventJudgment | null,
  profile: DifficultyProfile
): LiveFeedbackBadge {
  if (!judgment) {
    return { text: '— ms', status: 'neutral', detail: 'LISTO' };
  }
  if (judgment.timing_offset_ms === null || judgment.timing_rating === 'miss') {
    return { text: 'OMITIDA', status: 'red', detail: `C.${judgment.unrolled_measure}` };
  }
  const offset = judgment.timing_offset_ms;
  const rounded = Math.round(offset);
  const sign = rounded > 0 ? '+' : '';
  const perfLimit = PROFILE_WINDOWS[profile].perfect_ms;

  let dir = 'EXACTO';
  if (offset < -perfLimit) dir = 'TEMPRANO';
  else if (offset > perfLimit) dir = 'TARDE';
  else if (Math.abs(offset) > Math.max(4, perfLimit * 0.45)) {
    dir = offset < 0 ? 'TEMPRANO' : 'TARDE';
  }

  return {
    text: `${sign}${rounded} ms`,
    status: judgment.visual_status,
    detail: dir,
  };
}

interface WaitStepGroup {
  onsetMs: number;
  events: ScoreEvent[];
}

function computeCountInBeats(score: ScoreIR): number {
  const meter = score.meter_map[0];
  if (meter?.denominator === 8) {
    return Math.max(2, meter.grouping.length);
  }
  return score.metadata.initial_meter.numerator || 4;
}

function buildWaitStepGroups(score: ScoreIR): WaitStepGroup[] {
  const playable = score.events
    .filter((ev) => !ev.is_rest)
    .sort((a, b) => a.onset_ms - b.onset_ms);
  const groups: WaitStepGroup[] = [];
  for (const ev of playable) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.onsetMs - ev.onset_ms) < 8) {
      last.events.push(ev);
    } else {
      groups.push({ onsetMs: ev.onset_ms, events: [ev] });
    }
  }
  return groups;
}

export default function App() {
  const engineRef = useRef<IAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = createAudioEngine();
  }
  const engine = engineRef.current;

  const rendererRef = useRef<VerovioRendererHandle | null>(null);
  const judgeRef = useRef<LiveJudge | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeLoopIterRef = useRef<number>(0);
  const sessionEndRealMsRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const isReferenceRef = useRef<boolean>(false);
  const waitGroupsRef = useRef<WaitStepGroup[]>([]);
  const waitGroupIdxRef = useRef<number>(0);
  const waitCompletedIdsRef = useRef<Set<string>>(new Set());
  const waitPausedAtIdxRef = useRef<number>(-1);
  const waitJudgmentsRef = useRef<EventJudgment[]>([]);
  const waitWrongAttemptsRef = useRef<number>(0);
  const waitHadErrorForEventRef = useRef<Set<string>>(new Set());
  const activeRefBadgeKeyRef = useRef<string>('');
  const lastVerovioActiveMidiSigRef = useRef<string>('');
  const activeScoreRef = useRef<ScoreIR | null>(null);
  const inputSourceRef = useRef<InputSource>('keyboard');

  // Score state (single source of truth via activeExercise)
  const [selectedScoreId, setSelectedScoreId] = useState<string>(
    LILYPOND_SCORES[0]?.optionId ?? GOLDEN_FIXTURES[0]?.id ?? ''
  );
  const [activeExercise, setActiveExercise] = useState<ActiveExerciseState | null>(null);
  const [activeLilyPondScore, setActiveLilyPondScore] = useState<LilyPondScoreEntry | null>(null);
  const [untimedTrainingMode, setUntimedTrainingMode] = useState<boolean>(false);
  const [chileanGradeEnabled, setChileanGradeEnabled] = useState<boolean>(false);
  const [lastScorePct, setLastScorePct] = useState<number | null>(null);
  const [metallophoneOpen, setMetallophoneOpen] = useState<boolean>(false);
  const [metallophoneKeyboardEnabled, setMetallophoneKeyboardEnabled] = useState<boolean>(false);
  const [activeScoreMidis, setActiveScoreMidis] = useState<number[]>([]);
  const [expectedWaitMidis, setExpectedWaitMidis] = useState<number[]>([]);
  const [lastMetallophoneFeedback, setLastMetallophoneFeedback] = useState<{
    midi: number;
    status: 'exact' | 'attention' | 'error';
  } | null>(null);
  const [revealedMidiSignal, setRevealedMidiSignal] = useState<{
    midi: number;
    seq: number;
  } | null>(null);
  const [scoreIr, setScoreIr] = useState<ScoreIR | null>(null);
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [scoreError, setScoreError] = useState<string | null>(null);

  // Practice parameters
  const [profile, setProfile] = useState<DifficultyProfile>('Académico');
  const [speedFactor, setSpeedFactor] = useState<number>(1.0);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>('a_tempo');
  const [subdivisionMode, setSubdivisionMode] = useState<SubdivisionMode>('off');
  const [mutePreset, setMutePreset] = useState<MutePresetKey>('off');
  const [mutedVoices, setMutedVoices] = useState<string[]>([]);
  const [soloVoice, setSoloVoice] = useState<string | null>(null);
  const [twoHandMode, setTwoHandMode] = useState<boolean>(false);
  const [melodicMode, setMelodicMode] = useState<boolean>(false);
  const [inputSource, setInputSource] = useState<InputSource>('keyboard');
  const [evaluateDynamics, setEvaluateDynamics] = useState<boolean>(false);
  const [metronomeMuted, setMetronomeMuted] = useState<boolean>(false);
  const [countInEnabled, setCountInEnabled] = useState<boolean>(true);
  const [midiPorts, setMidiPorts] = useState<MidiPortInfo[]>([]);
  const [selectedMidiPortId, setSelectedMidiPortId] = useState<string>('');
  const [micError, setMicError] = useState<string | null>(null);

  // A-B Loop state
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopStartMeasure, setLoopStartMeasure] = useState<number>(1);
  const [loopEndMeasure, setLoopEndMeasure] = useState<number>(4);

  // Live playback / reference / classroom state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isReferencePlaying, setIsReferencePlaying] = useState<boolean>(false);
  const [classroomMode, setClassroomMode] = useState<boolean>(false);
  const [projectorLevelFilter, setProjectorLevelFilter] = useState<ProjectorLevelFilter>('all');
  const [projectorStandPreset, setProjectorStandPreset] = useState<ProjectorStandPreset>('standard');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(false);
  const [countInDisplay, setCountInDisplay] = useState<number>(0);
  const [activeBeatInfo, setActiveBeatInfo] = useState<{ index: number; accent: 'strong' | 'medium' | 'weak' }>({
    index: -1,
    accent: 'weak',
  });
  const [liveBadge, setLiveBadge] = useState<LiveFeedbackBadge>({
    text: '— ms',
    status: 'neutral',
    detail: 'LISTO',
  });
  const [livePitch, setLivePitch] = useState<DetectedPitchSample | null>(null);
  const [waitStatus, setWaitStatus] = useState<{ message: string; isError: boolean } | null>(null);
  const [latencyOffsetMs, setLatencyOffsetMs] = useState<number>(() =>
    engine.getCalibrationOffsetMs()
  );

  // Classroom / RhythmPack / History
  const [studentProfile, setStudentProfile] = useState<StudentProfile>(() =>
    loadStudentProfile()
  );
  const [history, setHistory] = useState<PracticeHistoryEntry[]>(() => loadPracticeHistory());
  const [packModalOpen, setPackModalOpen] = useState<boolean>(false);
  const [activePack, setActivePack] = useState<RhythmPackV1 | null>(null);
  const [activePackItemId, setActivePackItemId] = useState<string | null>(null);
  const [attemptsByItemId, setAttemptsByItemId] = useState<Record<string, PedagogicalReport[]>>({});

  // Modals / Report
  const [calibrationOpen, setCalibrationOpen] = useState<boolean>(false);
  const [printGuideOpen, setPrintGuideOpen] = useState<boolean>(false);
  const [report, setReport] = useState<PedagogicalReport | null>(null);
  const [reportInputSource, setReportInputSource] = useState<InputSource>('keyboard');

  // v4.1.0: Gamified ELO Academy, Sonic Backdrop & Ear-Candy state
  const buildRoleEarly = useMemo(() => getAppRole(), []);
  const [workspaceMode, setWorkspaceMode] = useState<'academy' | 'score' | 'studio' | 'portfolio'>(
    () => (buildRoleEarly === 'student' ? 'score' : 'academy')
  );
  const [studioInitialTab, setStudioInitialTab] = useState<StudioTab>('tuner');
  const [gamification, setGamification] = useState<AcademyGamificationState>(() =>
    loadGamificationState()
  );
  const [activeMission, setActiveMission] = useState<AcademyMissionNode | null>(null);
  const [celebrationToast, setCelebrationToast] = useState<string | null>(null);
  const [earCandyMode, setEarCandyMode] = useState<EarCandyMode>(() => earCandy.getMode());
  const [backdropEnabled, setBackdropEnabled] = useState<boolean>(true);
  const [backdropMicRms, setBackdropMicRms] = useState<number>(0);
  const [beatTickCounter, setBeatTickCounter] = useState<number>(0);
  const [streaksState, setStreaksState] = useState<PersistedStreaksState>(() =>
    loadStreaksState()
  );
  const streakPayload = useMemo(
    () => buildPracticeStreakPayload(streaksState),
    [streaksState]
  );
  const practiceSessionStartAudioSecRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setCelebrationToast(msg);
  }, []);

  useEffect(() => {
    if (!celebrationToast) return;
    const t = window.setTimeout(() => setCelebrationToast(null), 4800);
    return () => window.clearTimeout(t);
  }, [celebrationToast]);

  useEffect(() => {
    earCandy.setMicDucking(inputSource === 'microphone' && isPlaying);
  }, [inputSource, isPlaying]);

  useEffect(() => {
    const unsubMic = engine.onMicLevel((s) => setBackdropMicRms(s.rms));
    const unsubBeatBackdrop = engine.onBeat(() => setBeatTickCounter((c) => c + 1));
    return () => {
      unsubMic();
      unsubBeatBackdrop();
    };
  }, [engine]);

  const handleCycleEarCandy = () => {
    const order: EarCandyMode[] = ['studio', 'subtle', 'off'];
    const next = order[(order.indexOf(earCandyMode) + 1) % order.length];
    earCandy.setMode(next);
    setEarCandyMode(next);
    if (next !== 'off') earCandy.playToggle(true);
  };

  const handleCompleteMissionOrScore = useCallback(
    (scorePct: number, label: string, domainOverride?: AcademyMissionNode['domain']) => {
      const targetNode = activeMission;
      const domain =
        domainOverride ??
        (activeLilyPondScore ? resolveLilyPondEloDomain(activeLilyPondScore) : null) ??
        targetNode?.domain ??
        'pulse';
      const challengeElo = targetNode?.challengeElo ?? 1120;
      const gradeLabel = formatChileanGrade(scorePctToChileanGrade(scorePct, 0.6));
      setGamification((prev) => {
        const outcome = recordMissionOrPerformanceResult(prev, {
          nodeId: targetNode?.id,
          domain,
          challengeElo,
          scorePct,
          label,
          streakDays: streakPayload.current_streak_days,
          xpBase: targetNode?.xpReward ?? 45,
        });
        saveGamificationState(outcome.state);
        if (outcome.rankedUp) {
          earCandy.playEloRankUp();
          showToast(
            `¡Ascenso a ${outcome.newLeague.title}! Nota ${gradeLabel} · ${outcome.eloDelta >= 0 ? '+' : ''}${outcome.eloDelta} ELO · +${outcome.xpGained} XP`
          );
        } else if (outcome.newCrowns > 0) {
          earCandy.playCrownAward(outcome.newCrowns as 1 | 2 | 3);
          showToast(
            `¡${outcome.newCrowns} Corona${outcome.newCrowns > 1 ? 's' : ''}! Nota ${gradeLabel} · ${outcome.eloDelta >= 0 ? '+' : ''}${outcome.eloDelta} ELO · +${outcome.xpGained} XP`
          );
        } else {
          earCandy.playGentleNudge();
          showToast(
            `Práctica (${Math.round(scorePct)}% · Nota ${gradeLabel}). ${outcome.eloDelta >= 0 ? '+' : ''}${outcome.eloDelta} ELO · +${outcome.xpGained} XP`
          );
        }
        return outcome.state;
      });
      if (targetNode) setActiveMission(null);
    },
    [activeMission, activeLilyPondScore, streakPayload.current_streak_days, showToast]
  );

  const handleLaunchMission = useCallback((node: AcademyMissionNode) => {
    setActiveMission(node);
    const t = node.target;
    if (t.workspace === 'score') {
      setActivePack(null);
      setActivePackItemId(null);
      setActiveCloudAssignment(null);
      setSelectedScoreId(t.scoreId);
      if (t.melodic !== undefined) setMelodicMode(t.melodic);
      setMutePreset(resolveMissionMutePreset(t.mutePreset));
      setWorkspaceMode('score');
    } else if (t.workspace === 'studio') {
      setStudioInitialTab(t.studioTab);
      setWorkspaceMode('studio');
    } else {
      setWorkspaceMode('portfolio');
    }
  }, []);

  const handleStudioMilestone = useCallback(
    (
      ev: 'just_temperament' | 'strings_check' | 'spectrum_freeze' | 'aec_generated' | 'sustain_sec',
      value = 1
    ) => {
      setGamification((prev) => {
        const next: AcademyGamificationState = {
          ...prev,
          aecExercisesGenerated:
            ev === 'aec_generated' ? prev.aecExercisesGenerated + 1 : prev.aecExercisesGenerated,
          stringTunerChecks:
            ev === 'strings_check' ? prev.stringTunerChecks + 1 : prev.stringTunerChecks,
          bestInTuneSustainSec:
            ev === 'sustain_sec'
              ? Math.max(prev.bestInTuneSustainSec, value)
              : prev.bestInTuneSustainSec,
        };
        saveGamificationState(next);
        return next;
      });
    },
    []
  );

  const handleLoadAecMusicXml = useCallback((xml: string, _title: string) => {
    try {
      const compiled = compileMusicXML(xml);
      const nextExercise = createMusicXmlExercise(compiled, xml);
      setSelectedScoreId('');
      setActivePack(null);
      setActivePackItemId(null);
      setActiveCloudAssignment(null);
      setActiveMission(null);
      setMutePreset('off');
      setActiveLilyPondScore(null);
      setActiveExercise(nextExercise);
      setScoreIr(nextExercise.scoreIr);
      setRawXml(nextExercise.rawXml);
      setScoreError(null);
      setMelodicMode(true);
      setMetallophoneOpen(true);
      setMetallophoneKeyboardEnabled(true);
      setWorkspaceMode('score');
      earCandy.playAchievementUnlock();
    } catch (err) {
      setScoreError(err instanceof Error ? err.message : 'Error al compilar ejercicio AEC.');
    }
  }, []);

  const recordStudioActivity = useCallback(
    (category: ActivityMetricCategory, amount: number) => {
      setStreaksState((prev) => {
        const next = registerDailySessionActivity(prev, category, amount);
        saveStreaksState(next);
        return next;
      });
    },
    []
  );

  const handleUpdateGoalMinutes = useCallback((minutes: number) => {
    setStreaksState((prev) => {
      const next: PersistedStreaksState = {
        ...prev,
        goals: {
          ...prev.goals,
          practice_time_minutes: Math.max(5, Math.min(180, Math.round(minutes))),
        },
      };
      saveStreaksState(next);
      return next;
    });
  }, []);

  // Phase 3: Classroom Cloud & Dual-Role state
  const buildRole = useMemo(() => getAppRole(), []);
  const [activeRoleView, setActiveRoleView] = useState<'teacher' | 'student'>(() =>
    buildRole === 'student' ? 'student' : 'teacher'
  );
  const [cloudSettings, setCloudSettings] = useState<CloudSettings>(() => {
    const stored = loadCloudSettings();
    const envUrl = getConfiguredApiUrl();
    const apiUrl = stored.apiUrl || envUrl;
    return {
      ...stored,
      apiUrl,
      useLocalMock: stored.apiUrl ? stored.useLocalMock : apiUrl.length === 0,
    };
  });
  const classroomBackend = useMemo(
    () =>
      createClassroomBackend({
        apiUrl: cloudSettings.apiUrl,
        useLocalMock: cloudSettings.useLocalMock || cloudSettings.apiUrl.trim().length === 0,
        libraryScores: LIBRARY_OPTIONS.map((opt) => ({
          id: opt.id,
          title: opt.label,
          level: opt.level,
          musicxml_path_or_inline: opt.xml,
        })),
      }),
    [cloudSettings.apiUrl, cloudSettings.useLocalMock]
  );

  const [teacherDashboardOpen, setTeacherDashboardOpen] = useState<boolean>(false);
  const [studentCloudSession, setStudentCloudSession] = useState<StudentCloudSession>(() =>
    loadStudentCloudSession()
  );
  const [studentCourseView, setStudentCourseView] = useState<StudentCourseView | null>(null);
  const [activeCloudAssignment, setActiveCloudAssignment] = useState<AssignmentRecord | null>(
    null
  );
  const [syncQueueItems, setSyncQueueItems] = useState<OfflineQueuedSubmission[]>(() =>
    loadSyncQueue()
  );
  const [isSyncingQueue, setIsSyncingQueue] = useState<boolean>(false);

  // Certification Modal state
  const [certificationOpen, setCertificationOpen] = useState<boolean>(false);
  const [certReport, setCertReport] = useState<PedagogicalReport | null>(null);
  const [certClientUuid, setCertClientUuid] = useState<string>('');
  const [certReceipt, setCertReceipt] = useState<SubmissionReceipt | null>(null);
  const [certQueuedOffline, setCertQueuedOffline] = useState<OfflineQueuedSubmission | null>(
    null
  );
  const [certError, setCertError] = useState<string | null>(null);
  const [isCertSubmitting, setIsCertSubmitting] = useState<boolean>(false);

  const capabilities = useMemo(
    () => getRoleCapabilities(activeRoleView, activeCloudAssignment),
    [activeRoleView, activeCloudAssignment]
  );
  const pendingQueueCount = useMemo(
    () => syncQueueItems.filter((item) => item.status === 'pending').length,
    [syncQueueItems]
  );
  const failedQueueCount = useMemo(
    () => syncQueueItems.filter((item) => item.status === 'failed').length,
    [syncQueueItems]
  );

  isPlayingRef.current = isPlaying;
  isReferenceRef.current = isReferencePlaying;
  activeScoreRef.current = scoreIr;
  inputSourceRef.current = inputSource;

  const packLocked = activePack?.role_mode === 'assessment';
  const isAssessmentMode =
    activeCloudAssignment?.role_mode === 'assessment' || packLocked;
  const muteBarsBadge = useMemo(
    () =>
      resolveMuteBarsBadgeState({
        isAssessmentMode,
        isReferencePlaying,
        mutePreset,
      }),
    [isAssessmentMode, isReferencePlaying, mutePreset]
  );
  const hasMelodicPitch = Boolean(scoreIr?.has_melodic_pitch);
  const headerContext = useMemo(
    () =>
      resolveHeaderContextBadge({
        activePack,
        activePackItemId,
        activeAssignmentTitle: activeCloudAssignment?.title ?? null,
        activeAssignmentRoleMode: activeCloudAssignment?.role_mode ?? null,
        activeExerciseTitle: activeExercise?.title || scoreIr?.metadata.title || '',
        workspaceMode,
      }),
    [activePack, activePackItemId, activeCloudAssignment, activeExercise, scoreIr, workspaceMode]
  );

  const sessionPolicy = useMemo(
    () =>
      resolveSessionExecutionPolicy({
        isAssessmentMode,
        practiceMode,
        untimedTrainingMode,
        countInEnabled,
        metronomeMuted,
      }),
    [isAssessmentMode, practiceMode, untimedTrainingMode, countInEnabled, metronomeMuted]
  );

  const keyboardBinding = useMemo(
    () =>
      resolveKeyboardBindingMode({
        inputSource,
        hasMelodicPitch,
        melodicMode,
        metallophoneOpen,
        metallophoneKeyboardEnabled,
        twoHandMode,
      }),
    [
      inputSource,
      hasMelodicPitch,
      melodicMode,
      metallophoneOpen,
      metallophoneKeyboardEnabled,
      twoHandMode,
    ]
  );

  const handleSetUntimedOrWait = useCallback(
    (nextWait: boolean) => {
      if (isAssessmentMode) return;
      setUntimedTrainingMode(nextWait);
      setPracticeMode(nextWait ? 'wait_mode' : 'a_tempo');
    },
    [isAssessmentMode]
  );

  const activeVoices = useMemo(() => {
    const allVoices = scoreIr?.voices ?? [];
    if (allVoices.length < 2) return undefined;
    if (soloVoice && allVoices.includes(soloVoice)) return [soloVoice];
    if (mutedVoices.length === 0) return undefined;
    const muted = new Set(mutedVoices);
    return allVoices.filter((v) => !muted.has(v));
  }, [scoreIr, mutedVoices, soloVoice]);

  const handleToggleMuteVoice = useCallback((voice: string) => {
    setSoloVoice((prev) => (prev === voice ? null : prev));
    setMutedVoices((prev) =>
      prev.includes(voice) ? prev.filter((v) => v !== voice) : [...prev, voice]
    );
  }, []);

  const handleToggleSoloVoice = useCallback((voice: string) => {
    setSoloVoice((prev) => (prev === voice ? null : voice));
    setMutedVoices((prev) => prev.filter((v) => v !== voice));
  }, []);

  const availableMeasures = useMemo(
    () => (scoreIr ? getAvailableMeasures(scoreIr) : []),
    [scoreIr]
  );

  const recordReportToHistory = useCallback(
    (finalReport: PedagogicalReport, title: string) => {
      const entry: PracticeHistoryEntry = {
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp_iso: new Date().toISOString(),
        student_name: studentProfile.studentName,
        student_course: studentProfile.studentCourse,
        score_title: title,
        profile: finalReport.profile,
        speed_pct: Math.round(speedFactor * 100),
        total_score: finalReport.total_score,
        centered_score: finalReport.centered_score ?? finalReport.total_score,
        mean_offset_ms: finalReport.mean_offset_ms,
        std_dev_ms: finalReport.std_dev_ms,
        tendency: finalReport.tendency,
        structural_error_count: finalReport.structural_errors?.length ?? 0,
        pitch_accuracy_pct: finalReport.pitch_summary?.pitch_accuracy_pct ?? null,
      };
      setHistory(appendPracticeHistory(entry));

      if (activePack && activePackItemId) {
        setAttemptsByItemId((prev) => ({
          ...prev,
          [activePackItemId]: [...(prev[activePackItemId] ?? []), finalReport],
        }));
      }
    },
    [studentProfile, speedFactor, activePack, activePackItemId]
  );

  const loadCompiledScore = useCallback(
    (
      compiled: ScoreIR,
      xmlFallback: string,
      lilyPondEntry: LilyPondScoreEntry | null = null
    ) => {
      const nextExercise = lilyPondEntry
        ? createLilyPondExercise(lilyPondEntry)
        : createMusicXmlExercise(compiled, xmlFallback);

      setScoreError(null);
      setActiveExercise(nextExercise);
      setActiveLilyPondScore(nextExercise.lilyPondEntry);
      setScoreIr(nextExercise.scoreIr);
      setRawXml(nextExercise.rawXml);
      setReport(null);
      setWaitStatus(null);
      setLivePitch(null);
      setMutedVoices([]);
      setSoloVoice(null);
      setActiveScoreMidis([]);
      setExpectedWaitMidis([]);
      setLastMetallophoneFeedback(null);
      setLiveBadge({ text: '— ms', status: 'neutral', detail: 'LISTO' });
      rendererRef.current?.clearJudgments();

      // Smart defaults based on active ScoreIR v1.1 metadata
      if (nextExercise.voiceCount >= 2) {
        setTwoHandMode(true);
      } else {
        setTwoHandMode(false);
      }
      setMelodicMode(nextExercise.hasMelodicPitch);
      if (nextExercise.hasMelodicPitch) {
        setMetallophoneOpen(true);
        setMetallophoneKeyboardEnabled(inputSourceRef.current === 'keyboard');
      } else {
        setMetallophoneKeyboardEnabled(false);
      }

      const measures = getAvailableMeasures(nextExercise.scoreIr);
      if (measures.length > 0) {
        setLoopStartMeasure(measures[0]);
        setLoopEndMeasure(measures[measures.length - 1]);
      }
    },
    []
  );

  // Load selected built-in score (LilyPond 2.26.0 AOT or MusicXML/Verovio)
  useEffect(() => {
    if (!selectedScoreId) return;
    if (selectedScoreId.startsWith('lp:')) {
      const lpEntry = findLilyPondScoreById(selectedScoreId);
      if (!lpEntry) {
        setScoreError(`No se encontró la partitura LilyPond AOT: ${selectedScoreId}`);
        setActiveExercise(null);
        setActiveLilyPondScore(null);
        setScoreIr(null);
        return;
      }
      setLastScorePct(null);
      loadCompiledScore(lpEntry.scoreIr, '', lpEntry);
      return;
    }
    const item = GOLDEN_FIXTURES.find((s) => s.id === selectedScoreId);
    if (!item) return;
    try {
      const compiled = compileMusicXML(item.xml);
      loadCompiledScore(compiled, item.xml, null);
    } catch (err) {
      setScoreError(
        err instanceof Error ? err.message : 'No se pudo compilar la partitura.'
      );
      setActiveExercise(null);
      setActiveLilyPondScore(null);
      setScoreIr(null);
      setRawXml(item.xml);
    }
  }, [selectedScoreId, loadCompiledScore]);

  useEffect(() => {
    engine.setTwoHandMode(twoHandMode);
  }, [engine, twoHandMode]);

  useEffect(() => {
    engine.setKeyboardRhythmEnabled(keyboardBinding.rhythmKeysEnabled);
  }, [engine, keyboardBinding.rhythmKeysEnabled]);

  useEffect(() => {
    engine.setMelodicPitchEnabled(melodicMode && hasMelodicPitch);
  }, [engine, melodicMode, hasMelodicPitch]);

  useEffect(() => {
    return () => {
      engine.dispose();
    };
  }, [engine]);

  const handleStop = useCallback(
    async (openReport = false) => {
      if (!isPlayingRef.current) return;
      const wasRef = isReferenceRef.current;
      if (wasRef) {
        await engine.stopReferencePlayback();
        isReferenceRef.current = false;
        setIsReferencePlaying(false);
      } else {
        engine.setWaitModePaused(false);
        await engine.stopSession();
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      setCountInDisplay(0);
      setWaitStatus(null);
      setActiveBeatInfo({ index: -1, accent: 'weak' });
      setExpectedWaitMidis([]);
      lastVerovioActiveMidiSigRef.current = '';
      setActiveScoreMidis([]);
      rendererRef.current?.setActiveEventIds([]);

      if (judgeRef.current && !wasRef) {
        const finalReport = judgeRef.current.finalize();
        if (finalReport.events.length > 0) {
          rendererRef.current?.applyJudgments(finalReport.events);
        }
        if (openReport) {
          setLastScorePct(finalReport.total_score);
          recordReportToHistory(finalReport, activeScoreRef.current?.metadata.title || 'Sesión');
          setReportInputSource(inputSourceRef.current);
          setReport(finalReport);
          handleCompleteMissionOrScore(
            finalReport.total_score,
            activeScoreRef.current?.metadata.title || 'Sesión',
            activeLilyPondScore ? resolveLilyPondEloDomain(activeLilyPondScore) : undefined
          );
        }
      } else if (
        openReport &&
        !wasRef &&
        waitGroupsRef.current.length > 0 &&
        waitJudgmentsRef.current.length > 0
      ) {
        // Build pedagogical report from interactive untimed Wait Mode pass
        const allExpected = waitGroupsRef.current.flatMap((g) => g.events);
        const judgedById = new Map(waitJudgmentsRef.current.map((j) => [j.event_id, j]));
        const eventsOut: EventJudgment[] = allExpected.map((ev) => {
          const existing = judgedById.get(ev.id);
          if (existing) return existing;
          return {
            event_id: ev.id,
            xml_id: ev.xml_id,
            tied_xml_ids: ev.tied_xml_ids ?? [],
            measure: ev.measure,
            unrolled_measure: ev.unrolled_measure,
            expected_onset_ms: ev.onset_ms,
            expected_release_ms: ev.release_ms,
            expected_duration_ms: Math.max(10, ev.release_ms - ev.onset_ms),
            actual_onset_ms: null,
            actual_release_ms: null,
            actual_duration_ms: null,
            timing_offset_ms: null,
            timing_rating: 'miss',
            gate_ratio: null,
            expected_gate_range: null,
            articulations: ev.articulations,
            articulation_passed: false,
            expected_dynamic_level: ev.expected_dynamic.level,
            expected_dynamic_norm: ev.expected_dynamic.norm,
            expected_ramp: ev.expected_dynamic.ramp,
            actual_velocity_norm: null,
            dynamics_passed: true,
            visual_status: 'red',
            errors: ['timing'],
            voice: ev.voice,
            expected_midi: ev.pitch?.midi ?? null,
          };
        });
        const totalEvents = Math.max(1, eventsOut.length);
        const hitEvents = eventsOut.filter((e) => e.timing_rating !== 'miss').length;
        const perfectEvents = eventsOut.filter((e) => e.visual_status === 'green').length;
        const missedEvents = eventsOut.length - hitEvents;
        const pitchErrors = eventsOut.filter((e) => e.errors.includes('pitch')).length;
        const totalScore = Math.round(((perfectEvents + (hitEvents - perfectEvents) * 0.55) / totalEvents) * 1000) / 10;
        const grade60 = formatChileanGrade(scorePctToChileanGrade(totalScore, 0.6));

        const byMeasure = new Map<number, EventJudgment[]>();
        for (const ev of eventsOut) {
          const list = byMeasure.get(ev.unrolled_measure) ?? [];
          list.push(ev);
          byMeasure.set(ev.unrolled_measure, list);
        }
        const measureBreakdown = Array.from(byMeasure.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([m, evs]) => {
            const mHit = evs.filter((e) => e.timing_rating !== 'miss').length;
            const mPerf = evs.filter((e) => e.visual_status === 'green').length;
            return {
              measure: m,
              unrolled_measure: m,
              total_events: evs.length,
              hit_events: mHit,
              perfect_events: mPerf,
              accuracy_pct: Math.round((mHit / Math.max(1, evs.length)) * 100),
              mean_offset_ms: 0,
              ghost_notes: 0,
            };
          });

        const untimedReport: PedagogicalReport = {
          profile,
          evaluate_dynamics: false,
          total_events: eventsOut.length,
          hit_events: hitEvents,
          missed_events: missedEvents,
          perfect_events: perfectEvents,
          good_events: hitEvents - perfectEvents,
          acceptable_events: 0,
          total_score: totalScore,
          centered_score: totalScore,
          mean_offset_ms: 0,
          std_dev_ms: 0,
          pure_consistency_sd_ms: 0,
          tendency: 'balanced',
          measure_breakdown: measureBreakdown,
          error_counts: {
            timing: missedEvents,
            articulation_duration: 0,
            dynamics: 0,
            ghost_note: 0,
            pitch: pitchErrors,
          },
          events: eventsOut,
          ghost_notes: [],
          structural_errors: [],
          voice_breakdown: {},
          pitch_summary: hasMelodicPitch
            ? {
                evaluated_events: hitEvents,
                pitch_hit_events: hitEvents - pitchErrors,
                pitch_accuracy_pct:
                  hitEvents > 0
                    ? Math.round(((hitEvents - pitchErrors) / hitEvents) * 1000) / 10
                    : 0,
                mean_cents_error: 0,
                abs_cents_error: 0,
              }
            : null,
          diagnostic_summary: `Práctica guiada sin cronómetro: ${hitEvents}/${eventsOut.length} notas ejecutadas (${waitWrongAttemptsRef.current} reintento(s)). Nota equivalente (60%): ${grade60}.`,
        };

        rendererRef.current?.applyJudgments(eventsOut);
        setLastScorePct(totalScore);
        recordReportToHistory(untimedReport, activeScoreRef.current?.metadata.title || 'Sesión guiada');
        setReportInputSource(inputSourceRef.current);
        setReport(untimedReport);
        handleCompleteMissionOrScore(
          totalScore,
          activeScoreRef.current?.metadata.title || 'Sesión guiada',
          activeLilyPondScore ? resolveLilyPondEloDomain(activeLilyPondScore) : undefined
        );
      }
    },
    [
      engine,
      profile,
      hasMelodicPitch,
      activeLilyPondScore,
      recordReportToHistory,
      handleCompleteMissionOrScore,
    ]
  );

  // Wire live input, beat, pitch, and reference-end events
  useEffect(() => {
    const unsubInput = engine.onInputEvent((ev) => {
      if (!isPlayingRef.current || isReferenceRef.current) return;

      // Wait Mode step evaluation (supports keyboard, MIDI, mic, and Virtual Metallophone 25)
      if (sessionPolicy.effectiveWaitMode) {
        if (ev.type !== 'onset') return;
        const groups = waitGroupsRef.current;
        const groupIdx = waitGroupIdxRef.current;
        if (groupIdx >= groups.length) return;
        const currentGroup = groups[groupIdx];
        const pending = currentGroup.events.filter(
          (item) => !waitCompletedIdsRef.current.has(item.id)
        );
        if (pending.length === 0) return;

        const shouldCheckPitch =
          melodicMode &&
          hasMelodicPitch &&
          (ev.source !== 'keyboard' || ev.midi_note !== undefined);

        const res = evaluateWaitStep(pending, ev, {
          twoHandMode: ev.source === 'midi' && !twoHandMode ? false : twoHandMode,
          evaluatePitch: shouldCheckPitch,
          pitchAcceptableCents: 50,
        });

        if (res.passed && res.matched_event_id) {
          waitCompletedIdsRef.current.add(res.matched_event_id);
          const matchedEv = pending.find((item) => item.id === res.matched_event_id);
          if (matchedEv) {
            const hadError = waitHadErrorForEventRef.current.has(matchedEv.id);
            const judgment: EventJudgment = {
              event_id: matchedEv.id,
              xml_id: matchedEv.xml_id,
              tied_xml_ids: matchedEv.tied_xml_ids ?? [],
              measure: matchedEv.measure,
              unrolled_measure: matchedEv.unrolled_measure,
              expected_onset_ms: matchedEv.onset_ms,
              expected_release_ms: matchedEv.release_ms,
              expected_duration_ms: matchedEv.release_ms - matchedEv.onset_ms,
              actual_onset_ms: ev.timestamp_ms,
              actual_release_ms: null,
              actual_duration_ms: null,
              timing_offset_ms: 0,
              timing_rating: hadError ? 'good' : 'perfect',
              gate_ratio: null,
              expected_gate_range: null,
              articulations: matchedEv.articulations,
              articulation_passed: true,
              expected_dynamic_level: matchedEv.expected_dynamic.level,
              expected_dynamic_norm: matchedEv.expected_dynamic.norm,
              expected_ramp: matchedEv.expected_dynamic.ramp,
              actual_velocity_norm: ev.velocity_norm,
              dynamics_passed: true,
              visual_status: hadError ? 'yellow' : 'green',
              errors: hadError ? ['pitch'] : [],
              voice: matchedEv.voice,
              expected_midi: matchedEv.pitch?.midi ?? null,
              actual_midi: ev.midi_note ?? null,
              pitch_passed: !hadError,
            };
            waitJudgmentsRef.current.push(judgment);
            rendererRef.current?.applyJudgments([judgment]);
            if (ev.midi_note !== undefined) {
              setLastMetallophoneFeedback({
                midi: ev.midi_note,
                status: hadError ? 'attention' : 'exact',
              });
            }
          }

          const allDone = currentGroup.events.every((item) =>
            waitCompletedIdsRef.current.has(item.id)
          );
          if (allDone) {
            waitGroupIdxRef.current = groupIdx + 1;
            waitPausedAtIdxRef.current = -1;
            engine.setWaitModePaused(false);
            setWaitStatus({ message: '¡Correcto! Avanzando…', isError: false });
            setLiveBadge({ text: 'OK', status: 'green', detail: 'PASO' });
            const nextGroup = groups[groupIdx + 1];
            rendererRef.current?.setActiveEventIds(
              nextGroup ? nextGroup.events.map((item) => item.id) : []
            );
            setExpectedWaitMidis(
              nextGroup
                ? nextGroup.events
                    .map((item) => item.pitch?.midi)
                    .filter((m): m is number => typeof m === 'number')
                : []
            );
            if (!nextGroup) {
              setWaitStatus({ message: 'Obra completada paso a paso.', isError: false });
              void handleStop(true);
            }
          } else {
            const rem = currentGroup.events.filter(
              (item) => !waitCompletedIdsRef.current.has(item.id)
            );
            setExpectedWaitMidis(
              rem
                .map((item) => item.pitch?.midi)
                .filter((m): m is number => typeof m === 'number')
            );
            setWaitStatus({
              message: `Falta voz ${rem.map((r) => r.voice).join(', ')}`,
              isError: false,
            });
          }
        } else {
          waitWrongAttemptsRef.current += 1;
          pending.forEach((p) => waitHadErrorForEventRef.current.add(p.id));
          if (ev.midi_note !== undefined) {
            setLastMetallophoneFeedback({
              midi: ev.midi_note,
              status: 'error',
            });
          }
          const reasonLabel =
            res.reason === 'wrong_voice'
              ? 'Voz equivocada (F Izq · J Der)'
              : res.reason === 'wrong_pitch'
                ? 'Altura incorrecta'
                : 'Reintenta la nota resaltada';
          setWaitStatus({ message: reasonLabel, isError: true });
          setLiveBadge({ text: 'ERROR', status: 'red', detail: res.reason.toUpperCase() });
        }
        return;
      }

      // Standard A Tempo live judge
      if (!judgeRef.current) return;
      const update = judgeRef.current.pushInput(ev);
      if (update.judgments.length > 0) {
        rendererRef.current?.applyJudgments(update.judgments);
      }
      if (update.latest_judgment) {
        setLiveBadge(formatTimingBadge(update.latest_judgment, profile));
      }
    });

    const unsubBeat = engine.onBeat((beat) => {
      setActiveBeatInfo({ index: beat.beatIndex, accent: beat.accent });
      if (beat.isCountIn) {
        const snap = engine.getClockSnapshot();
        setCountInDisplay(snap.countInRemainingBeats);
      } else {
        setCountInDisplay(0);
      }
    });

    const unsubPitch = engine.onPitchSample((sample) => {
      setLivePitch(sample);
    });

    const unsubRefEnd = engine.onReferenceEnded(() => {
      if (isReferenceRef.current) {
        isReferenceRef.current = false;
        isPlayingRef.current = false;
        activeRefBadgeKeyRef.current = '';
        lastVerovioActiveMidiSigRef.current = '';
        setActiveScoreMidis([]);
        setIsReferencePlaying(false);
        setIsPlaying(false);
        setCountInDisplay(0);
        setActiveBeatInfo({ index: -1, accent: 'weak' });
        rendererRef.current?.setActiveEventIds([]);
        setLiveBadge({ text: '— ms', status: 'neutral', detail: 'EJEMPLO FIN' });
      }
    });

    return () => {
      unsubInput();
      unsubBeat();
      unsubPitch();
      unsubRefEnd();
    };
  }, [
    engine,
    profile,
    sessionPolicy.effectiveWaitMode,
    twoHandMode,
    melodicMode,
    hasMelodicPitch,
    handleStop,
  ]);

  const handleStart = useCallback(async () => {
    if (!scoreIr) return;
    setReport(null);
    setScoreError(null);
    setMicError(null);
    setWaitStatus(null);
    rendererRef.current?.clearJudgments();
    isReferenceRef.current = false;
    setIsReferencePlaying(false);

    const useUntimedWait = sessionPolicy.effectiveWaitMode;
    setLiveBadge({
      text: useUntimedWait ? 'ESPERA' : '— ms',
      status: 'neutral',
      detail: useUntimedWait ? 'PASO A PASO' : sessionPolicy.useCountIn ? 'CONTEO' : 'LISTO',
    });

    const loop: LoopRange = {
      enabled: !useUntimedWait && !isAssessmentMode && loopEnabled,
      startMeasure: Math.min(loopStartMeasure, loopEndMeasure),
      endMeasure: Math.max(loopStartMeasure, loopEndMeasure),
    };

    const filteredForVoices = filterScoreForVoices(scoreIr, activeVoices);
    const scaledScore = projectScoreForSpeed(filteredForVoices, speedFactor, loop);

    if (useUntimedWait) {
      const groups = buildWaitStepGroups(filteredForVoices);
      waitGroupsRef.current = groups;
      waitGroupIdxRef.current = 0;
      waitCompletedIdsRef.current.clear();
      waitPausedAtIdxRef.current = -1;
      waitJudgmentsRef.current = [];
      waitWrongAttemptsRef.current = 0;
      waitHadErrorForEventRef.current.clear();
      setLastMetallophoneFeedback(null);
      judgeRef.current = null;
      if (groups.length > 0) {
        rendererRef.current?.setActiveEventIds(groups[0].events.map((e) => e.id));
        setExpectedWaitMidis(
          groups[0].events
            .map((e) => e.pitch?.midi)
            .filter((m): m is number => typeof m === 'number')
        );
        setWaitStatus({
          message: `Toca el primer paso (${groups[0].events.map((e) => (e.pitch ? midiToNoteLabel(e.pitch.midi) : `Voz ${e.voice}`)).join(' + ')})`,
          isError: false,
        });
      }
      if (hasMelodicPitch) {
        setMetallophoneOpen(true);
      }
    } else {
      waitGroupsRef.current = [];
      waitJudgmentsRef.current = [];
      setExpectedWaitMidis([]);
      const judge = createLiveJudge(scaledScore, {
        profile,
        evaluateDynamics,
        twoHandMode,
        evaluatePitch: melodicMode && hasMelodicPitch,
        loopStartMeasure: loop.enabled ? loop.startMeasure : undefined,
        loopEndMeasure: loop.enabled ? loop.endMeasure : undefined,
      });
      judgeRef.current = judge;
    }

    activeLoopIterRef.current = 0;
    const countInBeats = sessionPolicy.useCountIn
      ? computeCountInBeats(scoreIr)
      : 0;

    try {
      const bounds = await engine.startSession({
        score: scoreIr,
        speedFactor,
        countInBeats,
        loop,
        metronomeMuted: sessionPolicy.effectiveMetronomeMuted,
        subdivisionMode: isAssessmentMode ? 'off' : subdivisionMode,
        muteBars: isAssessmentMode ? buildMuteBarsConfig('off') : buildMuteBarsConfig(mutePreset),
        twoHandMode,
        melodicPitchEnabled: melodicMode && hasMelodicPitch,
        activeVoices,
      });

      sessionEndRealMsRef.current = loop.enabled
        ? bounds.loopSpanRealMs
        : scoreIr.total_duration_ms / speedFactor + 450;

      setCountInDisplay(countInBeats);
      isPlayingRef.current = true;
      setIsPlaying(true);
    } catch (err) {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setCountInDisplay(0);
      setScoreError(
        err instanceof Error
          ? `No se pudo iniciar el motor de audio: ${err.message}`
          : 'No se pudo iniciar el motor de audio.'
      );
    }
  }, [
    scoreIr,
    isAssessmentMode,
    sessionPolicy,
    loopEnabled,
    loopStartMeasure,
    loopEndMeasure,
    speedFactor,
    profile,
    evaluateDynamics,
    twoHandMode,
    melodicMode,
    hasMelodicPitch,
    subdivisionMode,
    mutePreset,
    activeVoices,
    engine,
  ]);

  const handleListenExample = useCallback(async () => {
    if (!scoreIr) return;
    if (isPlayingRef.current) {
      await handleStop(false);
      return;
    }
    setReport(null);
    setScoreError(null);
    rendererRef.current?.clearJudgments();
    judgeRef.current = null;
    waitGroupsRef.current = [];
    waitJudgmentsRef.current = [];
    setExpectedWaitMidis([]);
    lastVerovioActiveMidiSigRef.current = '';
    setActiveScoreMidis([]);
    activeRefBadgeKeyRef.current = '';

    const countInBeats = countInEnabled ? computeCountInBeats(scoreIr) : 0;
    setLiveBadge({
      text: countInBeats > 0 ? 'CONTEO' : 'EJEMPLO',
      status: 'neutral',
      detail: countInBeats > 0 ? 'PREPARACIÓN' : 'ESCUCHANDO',
    });

    const loop: LoopRange = {
      enabled: !isAssessmentMode && loopEnabled,
      startMeasure: Math.min(loopStartMeasure, loopEndMeasure),
      endMeasure: Math.max(loopStartMeasure, loopEndMeasure),
    };

    try {
      const bounds = await engine.startReferencePlayback({
        score: scoreIr,
        speedFactor,
        countInBeats,
        loop,
        metronomeMuted,
        subdivisionMode,
        muteBars: buildMuteBarsConfig('off'),
        twoHandMode,
        melodicPitchEnabled: hasMelodicPitch,
        activeVoices,
      });

      sessionEndRealMsRef.current =
        (loop.enabled ? bounds.loopSpanRealMs : scoreIr.total_duration_ms / speedFactor) +
        (engine.backend === 'web-audioworklet' ? 480 : 280);

      setCountInDisplay(countInBeats);
      isReferenceRef.current = true;
      setIsReferencePlaying(true);
      isPlayingRef.current = true;
      setIsPlaying(true);
    } catch (err) {
      isReferenceRef.current = false;
      isPlayingRef.current = false;
      setIsReferencePlaying(false);
      setIsPlaying(false);
      setCountInDisplay(0);
      setScoreError(
        err instanceof Error
          ? `No se pudo reproducir el ejemplo de audio: ${err.message}`
          : 'No se pudo reproducir el ejemplo de audio.'
      );
    }
  }, [
    scoreIr,
    handleStop,
    countInEnabled,
    isAssessmentMode,
    loopEnabled,
    loopStartMeasure,
    loopEndMeasure,
    speedFactor,
    metronomeMuted,
    subdivisionMode,
    activeVoices,
    twoHandMode,
    hasMelodicPitch,
    engine,
  ]);

  const handleReset = useCallback(async () => {
    if (isPlayingRef.current) {
      await handleStop(false);
    }
    judgeRef.current?.reset();
    rendererRef.current?.clearJudgments();
    setLiveBadge({ text: '— ms', status: 'neutral', detail: 'LISTO' });
    setWaitStatus(null);
    setReport(null);
  }, [handleStop]);

  // Called once per rAF inside VerovioRenderer (reads hardware audio clock)
  const handleFrameTick = useCallback(
    (scoreTimeMs: number) => {
      if (!isPlayingRef.current) return;
      const snap = engine.getClockSnapshot();

      if (snap.inCountIn) {
        const rem = Math.max(0, snap.countInRemainingBeats);
        setCountInDisplay((prev) => (prev === rem ? prev : rem));
        return;
      }
      setCountInDisplay((prev) => (prev === 0 ? prev : 0));

      // Keep Virtual Metallophone active bars in sync for Verovio melodic scores (e.g. L-MEL-01)
      const activeScoreForMidis = activeScoreRef.current;
      if (!activeLilyPondScore && activeScoreForMidis?.has_melodic_pitch) {
        const midis: number[] = [];
        if (scoreTimeMs >= -8) {
          for (const ev of activeScoreForMidis.events) {
            if (ev.is_rest || ev.is_grace || !ev.pitch) continue;
            if (scoreTimeMs >= ev.onset_ms - 10 && scoreTimeMs <= ev.release_ms + 30) {
              midis.push(ev.pitch.midi);
            }
          }
        }
        const uniq = Array.from(new Set(midis)).sort((a, b) => a - b);
        const sig = uniq.join(',');
        if (sig !== lastVerovioActiveMidiSigRef.current) {
          lastVerovioActiveMidiSigRef.current = sig;
          setActiveScoreMidis(uniq);
        }
      }

      // Reference playback live note readout & fallback auto-stop after release tail
      if (isReferenceRef.current) {
        const activeScore = activeScoreRef.current;
        if (activeScore) {
          const sounding = activeScore.events.find(
            (ev) =>
              !ev.is_rest &&
              !ev.is_grace &&
              scoreTimeMs >= ev.onset_ms - 8 &&
              scoreTimeMs <= ev.release_ms + 20
          );
          const nextKey = sounding ? sounding.id : '__rest__';
          if (nextKey !== activeRefBadgeKeyRef.current) {
            activeRefBadgeKeyRef.current = nextKey;
            if (sounding) {
              const lyricText = sounding.lyrics?.join(' ').trim();
              const pitchText = sounding.pitch ? midiToNoteLabel(sounding.pitch.midi) : `Voz ${sounding.voice}`;
              setLiveBadge({
                text: pitchText,
                status: 'neutral',
                detail: lyricText ? `"${lyricText}"` : `C.${sounding.unrolled_measure}`,
              });
            } else {
              setLiveBadge({
                text: 'EJEMPLO',
                status: 'neutral',
                detail: 'ESCUCHANDO',
              });
            }
          }
        }
        if (!loopEnabled && snap.sessionRealTimeMs > sessionEndRealMsRef.current) {
          void handleStop(false);
        }
        return;
      }

      // Wait Mode clock freeze at next expected event group
      if (sessionPolicy.effectiveWaitMode) {
        const groups = waitGroupsRef.current;
        const idx = waitGroupIdxRef.current;
        if (idx < groups.length) {
          const target = groups[idx];
          if (scoreTimeMs >= target.onsetMs - 4 && waitPausedAtIdxRef.current !== idx) {
            waitPausedAtIdxRef.current = idx;
            engine.setWaitModePaused(true, target.onsetMs);
            rendererRef.current?.setActiveEventIds(target.events.map((e) => e.id));
            setExpectedWaitMidis(
              target.events
                .map((e) => e.pitch?.midi)
                .filter((m): m is number => typeof m === 'number')
            );
            setWaitStatus({
              message: `Esperando: ${target.events.map((e) => (e.pitch ? midiToNoteLabel(e.pitch.midi) : `Voz ${e.voice}`)).join(' + ')}`,
              isError: false,
            });
          }
        }
        return;
      }

      // Reset live judge cleanly on A-B loop wraparound
      if (loopEnabled && snap.loopIteration !== activeLoopIterRef.current) {
        activeLoopIterRef.current = snap.loopIteration;
        judgeRef.current?.reset();
        rendererRef.current?.clearJudgments();
        setLiveBadge({ text: 'BUCLE', status: 'neutral', detail: `V.${snap.loopIteration + 1}` });
      }

      if (judgeRef.current) {
        const update = judgeRef.current.advanceClock(snap.sessionRealTimeMs);
        if (update.judgments.length > 0) {
          rendererRef.current?.applyJudgments(update.judgments);
        }
        if (update.latest_judgment) {
          setLiveBadge(formatTimingBadge(update.latest_judgment, profile));
        }
      }

      if (!loopEnabled && snap.sessionRealTimeMs > sessionEndRealMsRef.current) {
        void handleStop(true);
      }
    },
    [
      engine,
      loopEnabled,
      profile,
      activeLilyPondScore,
      sessionPolicy.effectiveWaitMode,
      handleStop,
    ]
  );

  const handleMetronomeToggle = useCallback(() => {
    setMetronomeMuted((prev) => {
      const next = !prev;
      engine.setMetronome(next);
      return next;
    });
  }, [engine]);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    onFullscreenChange();
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const projectorFilterCounts = useMemo(
    () => countScoresByProjectorFilter(LILYPOND_SCORES),
    []
  );

  const filteredProjectorScores = useMemo(
    () => filterLilyPondScoresByLevel(LILYPOND_SCORES, projectorLevelFilter),
    [projectorLevelFilter]
  );

  // Global & Proyector Aula keyboard shortcuts (collision-free with metallophone A-K)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const modalOpen = Boolean(
        calibrationOpen || packModalOpen || teacherDashboardOpen || certificationOpen || printGuideOpen
      );
      if (modalOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Escape') {
        if (report) setReport(null);
        else if (isPlayingRef.current) void handleStop(!isReferenceRef.current);
        else if (classroomMode) setClassroomMode(false);
        return;
      }

      if (classroomMode) {
        const action = resolveProjectorShortcut({
          code: e.code,
          defaultPrevented: e.defaultPrevented,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          targetTagName: target?.tagName ?? null,
          targetIsContentEditable: target?.isContentEditable ?? false,
          classroomMode,
          modalOpen,
          isPlaying: isPlayingRef.current,
          isReferencePlayback: isReferenceRef.current,
          rhythmKeysEnabled: keyboardBinding.rhythmKeysEnabled,
          metallophoneKeysEnabled: keyboardBinding.metallophoneKeysEnabled,
          isAssessmentMode,
        });
        if (action) {
          e.preventDefault();
          if (action === 'toggle_play') {
            if (isPlayingRef.current) void handleStop(false);
            else if (scoreIr) void handleListenExample();
          } else if (action === 'reset') {
            void handleReset();
          } else if (action === 'toggle_metronome') {
            handleMetronomeToggle();
          } else if (action === 'toggle_gap_click') {
            setMutePreset((prev) => (prev === 'off' ? '1_1' : 'off'));
          } else if (action === 'toggle_loop') {
            setLoopEnabled((prev) => !prev);
          } else if (action === 'toggle_fullscreen') {
            handleToggleFullscreen();
          }
          return;
        }
      }

      if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey) {
        void handleReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    calibrationOpen,
    packModalOpen,
    teacherDashboardOpen,
    certificationOpen,
    printGuideOpen,
    report,
    classroomMode,
    keyboardBinding.rhythmKeysEnabled,
    keyboardBinding.metallophoneKeysEnabled,
    isAssessmentMode,
    scoreIr,
    handleStop,
    handleReset,
    handleListenExample,
    handleMetronomeToggle,
    handleToggleFullscreen,
  ]);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isPlayingRef.current) await handleStop(false);

    try {
      if (/\.rhythmpack$/i.test(file.name)) {
        const text = await file.text();
        const parsed = parseRhythmPack(text);
        setActivePack(parsed);
        setPackModalOpen(true);
        return;
      }
      let compiled: ScoreIR;
      let fallbackXml = '';
      if (/\.mxl$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        compiled = compileMXL(new Uint8Array(buf));
        fallbackXml = compiled.normalized_musicxml ?? '';
      } else {
        const text = await file.text();
        fallbackXml = text;
        compiled = compileMusicXML(text);
      }
      setSelectedScoreId('');
      setActivePack(null);
      setActivePackItemId(null);
      setActiveCloudAssignment(null);
      setActiveMission(null);
      setMutePreset('off');
      loadCompiledScore(compiled, fallbackXml);
    } catch (err) {
      setScoreError(
        err instanceof Error ? err.message : 'No se pudo leer el archivo seleccionado.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleInputSourceChange = async (source: InputSource) => {
    setMicError(null);
    setInputSource(source);
    setEvaluateDynamics(source !== 'keyboard');
    await engine.setInputSource(source);

    if (source === 'midi') {
      const ports = await engine.listMidiPorts();
      setMidiPorts(ports);
      if (ports.length > 0 && !selectedMidiPortId) {
        setSelectedMidiPortId(ports[0].id);
        await engine.connectMidi(ports[0].id);
      }
    } else if (source === 'microphone') {
      const ok = await engine.startMic();
      if (!ok) {
        setMicError('No se pudo abrir el micrófono. Verifica los permisos.');
      }
    }
  };

  const handleMidiPortChange = async (portId: string) => {
    setSelectedMidiPortId(portId);
    await engine.connectMidi(portId || null);
  };

  const handleCalibrationSaved = (offsetMs: number, _micCal: MicCalibration) => {
    setLatencyOffsetMs(offsetMs);
  };

  const handleStartPackItem = (pack: RhythmPackV1, item: RhythmPackItem) => {
    setActivePack(pack);
    setActivePackItemId(item.id);
    setProfile(pack.locked_profile);
    setSpeedFactor(Math.max(0.4, Math.min(1.2, pack.locked_tempo_pct / 100)));
    setActiveMission(null);
    setMutePreset('off');
    if (pack.role_mode === 'assessment') {
      setPracticeMode('a_tempo');
      setUntimedTrainingMode(false);
      setLoopEnabled(false);
      setCountInEnabled(true);
      setChileanGradeEnabled(true);
    }
    if (pack.evaluate_dynamics !== undefined) setEvaluateDynamics(pack.evaluate_dynamics);
    if (pack.two_hand_mode !== undefined) setTwoHandMode(pack.two_hand_mode);

    const lpEntry = findLilyPondScoreByPackItem(item);
    if (lpEntry) {
      setSelectedScoreId('');
      setLastScorePct(null);
      loadCompiledScore(lpEntry.scoreIr, '', lpEntry);
      if (pack.evaluate_pitch !== undefined && lpEntry.scoreIr.has_melodic_pitch) {
        setMelodicMode(pack.evaluate_pitch);
        if (!pack.evaluate_pitch) setMetallophoneKeyboardEnabled(false);
      }
      return;
    }

    try {
      const compiled = compileMusicXML(item.musicxml_path_or_inline);
      setSelectedScoreId('');
      loadCompiledScore(compiled, item.musicxml_path_or_inline, null);
      if (pack.evaluate_pitch !== undefined && compiled.has_melodic_pitch) {
        setMelodicMode(pack.evaluate_pitch);
        if (!pack.evaluate_pitch) setMetallophoneKeyboardEnabled(false);
      }
    } catch (err) {
      setScoreError(
        err instanceof Error ? err.message : 'El ítem del paquete no contiene MusicXML inline válido.'
      );
    }
  };

  const handleRehearsalMarkClick = (mark: RehearsalMark) => {
    if (isPlaying) return;
    setLoopEnabled(true);
    setLoopStartMeasure(mark.unrolled_measure);
    if (availableMeasures.length > 0) {
      setLoopEndMeasure(availableMeasures[availableMeasures.length - 1]);
    }
  };

  const handleToggleClassroomMode = () => {
    const next = !classroomMode;
    setClassroomMode(next);
    if (next) {
      setWorkspaceMode('score');
      if (!activeLilyPondScore && LILYPOND_SCORES.length > 0) {
        setSelectedScoreId(LILYPOND_SCORES[0].optionId);
      }
    }
    setControlsCollapsed(next);
    if (typeof document !== 'undefined') {
      if (next && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => undefined);
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => undefined);
      }
    }
  };

  const handleCloudSettingsChange = useCallback((next: CloudSettings) => {
    const saved = saveCloudSettings(next);
    setCloudSettings(saved);
  }, []);

  const refreshStudentCourseView = useCallback(
    async (sessionOverride?: StudentCloudSession) => {
      const target = sessionOverride ?? studentCloudSession;
      if (!target.joinCode || !target.studentEmail || !target.studentName) return;
      try {
        const view = await classroomBackend.joinCourse({
          joinCode: target.joinCode,
          studentEmail: target.studentEmail,
          studentName: target.studentName,
        });
        setStudentCourseView(view);
      } catch {
        // Keep current cached course view when offline
      }
    },
    [classroomBackend, studentCloudSession]
  );

  const handleSyncQueueNow = useCallback(async () => {
    setIsSyncingQueue(true);
    try {
      const result = await flushSyncQueue(classroomBackend);
      setSyncQueueItems(loadSyncQueue());
      if (result.syncedReceipts.length > 0) {
        if (certQueuedOffline) {
          const matched = result.syncedReceipts.find(
            (r) => r.client_submission_uuid === certQueuedOffline.client_submission_uuid
          );
          if (matched) {
            setCertReceipt(matched);
            setCertQueuedOffline(null);
            setCertError(null);
          }
        }
        await refreshStudentCourseView();
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [classroomBackend, certQueuedOffline, refreshStudentCourseView]);

  // Event-driven offline sync (NO setInterval!)
  useEffect(() => {
    if (loadSyncQueue().some((item) => item.status === 'pending')) {
      void handleSyncQueueNow();
    }
    return attachOnlineSyncListener(() => {
      if (loadSyncQueue().some((item) => item.status === 'pending')) {
        void handleSyncQueueNow();
      }
    });
  }, [handleSyncQueueNow]);

  const handleJoinedCourse = useCallback(
    (view: StudentCourseView, session: StudentCloudSession) => {
      const saved = saveStudentCloudSession(session);
      setStudentCloudSession(saved);
      setStudentCourseView(view);
      setStudentProfile({
        studentName: saved.studentName,
        studentCourse: view.course.name,
      });
    },
    []
  );

  const handleLeaveCourse = useCallback(() => {
    clearStudentCloudSession();
    setStudentCourseView(null);
    setActiveCloudAssignment(null);
    setStudentCloudSession({ joinCode: '', studentEmail: '', studentName: '' });
  }, []);

  const handleStartCloudAssignment = useCallback(
    (assignment: AssignmentRecord) => {
      try {
        const parsedPack = parseRhythmPack(assignment.pack_json);
        const firstItem = parsedPack.items[0];
        if (!firstItem) {
          setScoreError('La asignación no contiene ninguna partitura válida.');
          return;
        }
        setActiveCloudAssignment(assignment);
        setActivePack(parsedPack);
        setActivePackItemId(firstItem.id);
        setProfile(assignment.locked_profile);
        setSpeedFactor(Math.max(0.4, Math.min(1.2, assignment.locked_tempo_pct / 100)));
        setPracticeMode('a_tempo');
        setUntimedTrainingMode(false);
        setActiveMission(null);
        setMutePreset('off');
        if (assignment.role_mode === 'assessment') {
          setLoopEnabled(false);
          setCountInEnabled(true);
          setChileanGradeEnabled(true);
        }
        if (parsedPack.evaluate_dynamics !== undefined) {
          setEvaluateDynamics(parsedPack.evaluate_dynamics);
        }
        if (parsedPack.two_hand_mode !== undefined) {
          setTwoHandMode(parsedPack.two_hand_mode);
        }
        const lpEntry = findLilyPondScoreByPackItem(firstItem);
        if (lpEntry) {
          setSelectedScoreId('');
          setLastScorePct(null);
          loadCompiledScore(lpEntry.scoreIr, '', lpEntry);
          if (parsedPack.evaluate_pitch !== undefined && lpEntry.scoreIr.has_melodic_pitch) {
            setMelodicMode(parsedPack.evaluate_pitch);
            if (!parsedPack.evaluate_pitch) setMetallophoneKeyboardEnabled(false);
          }
          return;
        }
        const compiled = compileMusicXML(firstItem.musicxml_path_or_inline);
        setSelectedScoreId('');
        loadCompiledScore(compiled, firstItem.musicxml_path_or_inline, null);
        if (parsedPack.evaluate_pitch !== undefined && compiled.has_melodic_pitch) {
          setMelodicMode(parsedPack.evaluate_pitch);
          if (!parsedPack.evaluate_pitch) setMetallophoneKeyboardEnabled(false);
        }
      } catch (err) {
        setScoreError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar la partitura de esta asignación.'
        );
      }
    },
    [loadCompiledScore]
  );

  const handleBackToUnits = useCallback(async () => {
    if (isPlayingRef.current) {
      await handleStop(false);
    }
    setCertificationOpen(false);
    setCertReceipt(null);
    setCertQueuedOffline(null);
    setCertError(null);
    setReport(null);
    setActiveCloudAssignment(null);
    setActivePack(null);
    setActivePackItemId(null);
    await refreshStudentCourseView();
  }, [handleStop, refreshStudentCourseView]);

  const openCertificationForReport = useCallback((finalReport: PedagogicalReport) => {
    setCertReport(finalReport);
    setCertClientUuid(generateClientSubmissionUuid());
    setCertReceipt(null);
    setCertQueuedOffline(null);
    setCertError(null);
    setCertificationOpen(true);
  }, []);

  const handleSubmitAndCertify = useCallback(async () => {
    if (!certReport || !activeCloudAssignment || !studentCourseView) return;
    setIsCertSubmitting(true);
    setCertError(null);

    const weakestMeasures: WeakMeasureSummary[] = [...certReport.measure_breakdown]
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

    const payload: SubmissionPayload = {
      client_submission_uuid: certClientUuid || generateClientSubmissionUuid(),
      join_code: studentCourseView.course.join_code,
      assignment_id: activeCloudAssignment.assignment_id,
      student_email: studentCloudSession.studentEmail,
      student_name: studentCloudSession.studentName,
      total_score: certReport.total_score,
      centered_score: certReport.centered_score ?? certReport.total_score,
      mean_offset_ms: certReport.mean_offset_ms,
      std_dev_ms: certReport.std_dev_ms,
      tendency: certReport.tendency,
      structural_error_count: certReport.structural_errors?.length ?? 0,
      pitch_accuracy_pct: certReport.pitch_summary?.pitch_accuracy_pct ?? null,
      weakest_measures: weakestMeasures,
      summary: {
        profile: certReport.profile,
        speed_pct: Math.round(speedFactor * 100),
        hit_events: certReport.hit_events,
        total_events: certReport.total_events,
        perfect_events: certReport.perfect_events,
        missed_events: certReport.missed_events,
        diagnostic_summary: certReport.diagnostic_summary ?? '',
      },
      client_app_version: getAppVersion(),
    };

    try {
      const receipt = await classroomBackend.submitAttempt(payload);
      setCertReceipt(receipt);
      setCertQueuedOffline(null);
      await refreshStudentCourseView();
    } catch (err) {
      if (err instanceof ClassroomBackendError && err.code === 'NETWORK_ERROR') {
        const queued = await enqueueOfflineSubmission({
          payload,
          assignmentTitle: activeCloudAssignment.title,
          courseName: studentCourseView.course.name,
        });
        setSyncQueueItems(loadSyncQueue());
        setCertQueuedOffline(queued);
      } else {
        setCertError(
          err instanceof Error ? err.message : 'No se pudo certificar la entrega.'
        );
      }
    } finally {
      setIsCertSubmitting(false);
    }
  }, [
    certReport,
    certClientUuid,
    activeCloudAssignment,
    studentCourseView,
    studentCloudSession,
    speedFactor,
    classroomBackend,
    refreshStudentCourseView,
  ]);

  const getScoreTimeMs = useCallback(() => engine.getScoreTimeMs(), [engine]);

  const beatsPerBar = scoreIr?.metadata.initial_meter.numerator || 4;
  const engineLabel =
    engine.backend === 'tauri-native-dsp' ? 'Tauri Native DSP' : 'Web AudioWorklet';
  // Track metronome / practice session duration via hardware audio clock
  useEffect(() => {
    if (isPlaying && !isReferencePlaying) {
      practiceSessionStartAudioSecRef.current =
        engine.getClockSnapshot().audioTimeMs / 1000;
      return;
    }
    if (!isPlaying && practiceSessionStartAudioSecRef.current !== null) {
      const endAudioSec = engine.getClockSnapshot().audioTimeMs / 1000;
      const elapsedSec = Math.max(0, endAudioSec - practiceSessionStartAudioSecRef.current);
      practiceSessionStartAudioSecRef.current = null;
      if (elapsedSec >= 1) {
        recordStudioActivity(metronomeMuted ? 'practice_time' : 'metronome', elapsedSec);
      }
      if (report) {
        recordStudioActivity('recorder', 1);
      }
    }
  }, [isPlaying, isReferencePlaying, metronomeMuted, report, engine, recordStudioActivity]);

  const showMicHeadphonesWarning = inputSource === 'microphone' && !metronomeMuted;

  return (
    <div
      className={`app-shell ${classroomMode ? 'classroom-mode' : ''} ${
        classroomMode && projectorStandPreset === 'high_contrast'
          ? 'classroom-preset-high-contrast'
          : ''
      } ${
        classroomMode && projectorStandPreset === 'large_stand'
          ? 'classroom-preset-large-stand'
          : ''
      }`}
    >
      <SonicReactiveBackdrop
        enabled={backdropEnabled}
        micRms={backdropMicRms}
        pitchHz={livePitch?.frequencyHz ?? null}
        pitchCents={livePitch?.centsOff ?? null}
        isInTune={Boolean(livePitch && Math.abs(livePitch.centsOff) <= 12)}
        beatTick={beatTickCounter}
        beatAccent={activeBeatInfo.accent}
      />

      {celebrationToast && (
        <div className="celebration-toast tabular" role="status">
          {celebrationToast}
        </div>
      )}

      {/* Top editorial header */}
      <header className="top-bar">
        <div className="brand-group">
          <h1 className="brand-wordmark">RhythmAcademy</h1>
          <span
            className={`engine-badge ${
              engine.backend === 'tauri-native-dsp' ? 'native' : 'web'
            }`}
            title="Motor de reloj y DSP activo"
          >
            {engineLabel}
          </span>
          {headerContext.packPillLabel && (
            <span className="score-feature-pill">
              {headerContext.packPillLabel}
            </span>
          )}
        </div>

        <div className="live-telemetry-group">
          <div className={`live-indicator status-${liveBadge.status}`} aria-live="polite">
            <span className="live-indicator-value tabular">{liveBadge.text}</span>
            <span className="live-indicator-label">{liveBadge.detail}</span>
          </div>

          {melodicMode && hasMelodicPitch && livePitch && (
            <div
              className={`live-pitch-badge tabular ${
                Math.abs(livePitch.centsOff) <= 20 ? 'in-tune' : 'sharp-flat'
              }`}
              title="Afinación en vivo (YIN)"
            >
              <strong>{midiToNoteLabel(livePitch.midiNote)}</strong>
              <span>
                {livePitch.centsOff > 0 ? '+' : ''}
                {livePitch.centsOff.toFixed(0)}¢
              </span>
            </div>
          )}
        </div>

        <div className="top-actions">
          {!(activeCloudAssignment?.role_mode === 'assessment' && isPlaying) && (
            <div className="segmented" role="group" aria-label="Espacio de trabajo">
              <button
                type="button"
                className={`seg-btn icon-tab-btn ${workspaceMode === 'academy' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => {
                  setWorkspaceMode('academy');
                  earCandy.playNavSelect(0);
                }}
              >
                <IconAcademyPath size={15} />
                <span>Academia &amp; ELO</span>
              </button>
              <button
                type="button"
                className={`seg-btn icon-tab-btn ${workspaceMode === 'score' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => {
                  setWorkspaceMode('score');
                  earCandy.playNavSelect(1);
                }}
              >
                <IconStaffPencil size={15} />
                <span>Partitura &amp; Juez</span>
              </button>
              <button
                type="button"
                className={`seg-btn icon-tab-btn ${workspaceMode === 'studio' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => {
                  setWorkspaceMode('studio');
                  earCandy.playNavSelect(2);
                }}
              >
                <IconTargetWheel size={15} />
                <span>Estudio TE</span>
              </button>
              <button
                type="button"
                className={`seg-btn icon-tab-btn ${workspaceMode === 'portfolio' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => {
                  setWorkspaceMode('portfolio');
                  earCandy.playNavSelect(3);
                }}
              >
                <IconDailyRings size={15} />
                <span>Portafolio</span>
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn-hairline btn-sm icon-tab-btn"
            onClick={handleCycleEarCandy}
            title="Modo de sonido UI Ear-Candy (Studio / Sutil / Off)"
          >
            <IconEarCandy size={14} />
            <span>{earCandyMode === 'studio' ? 'Audio' : earCandyMode === 'subtle' ? 'Sutil' : 'Mute'}</span>
          </button>

          <button
            type="button"
            className={`btn-hairline btn-sm icon-tab-btn ${backdropEnabled ? 'active-toggle' : ''}`}
            onClick={() => {
              const next = !backdropEnabled;
              setBackdropEnabled(next);
              earCandy.playToggle(next);
            }}
            title="Activar/Desactivar fondo minimalista sónico reactivo"
          >
            <IconSoundWave size={14} />
            <span>Onda</span>
          </button>

          {buildRole === 'hybrid' && (
            <div className="segmented role-switcher" role="group" aria-label="Vista de rol">
              <button
                type="button"
                className={`seg-btn ${activeRoleView === 'teacher' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => {
                  setActiveRoleView('teacher');
                  setActiveCloudAssignment(null);
                  setActivePack(null);
                  setActivePackItemId(null);
                }}
              >
                Docente
              </button>
              <button
                type="button"
                className={`seg-btn ${activeRoleView === 'student' ? 'active' : ''}`}
                disabled={isPlaying}
                onClick={() => setActiveRoleView('student')}
              >
                Estudiante
              </button>
            </div>
          )}

          {activeRoleView === 'student' && activeCloudAssignment && (
            <button
              type="button"
              className="btn-hairline"
              onClick={() => void handleBackToUnits()}
            >
              ← Unidades
            </button>
          )}

          {capabilities.canOpenTeacherDashboard && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setTeacherDashboardOpen(true)}
            >
              Consola Docente
            </button>
          )}

          {classroomMode && capabilities.canUseProjectorMode && (
            <button
              type="button"
              className="btn-hairline"
              onClick={() => setControlsCollapsed((prev) => !prev)}
            >
              {controlsCollapsed ? 'Mostrar controles' : 'Ocultar controles'}
            </button>
          )}
          {capabilities.canUseProjectorMode && (
            <button
              type="button"
              className={`btn-hairline ${classroomMode ? 'active-toggle' : ''}`}
              onClick={handleToggleClassroomMode}
            >
              {classroomMode ? 'Salir Proyector' : 'Proyector Aula'}
            </button>
          )}
          {capabilities.canUsePackBuilder && (
            <button
              type="button"
              className="btn-hairline"
              onClick={() => setPackModalOpen(true)}
            >
              Aula / Pack
            </button>
          )}
          {capabilities.canEditCalibration && (
            <button
              type="button"
              className="btn-hairline"
              onClick={() => setCalibrationOpen(true)}
            >
              Calibración
              <span className="pill-offset tabular">
                {latencyOffsetMs > 0 ? '+' : ''}
                {latencyOffsetMs.toFixed(0)} ms
              </span>
            </button>
          )}
          {(activeRoleView === 'teacher' || activeCloudAssignment) && (
            <button
              type="button"
              className="btn-hairline"
              disabled={!judgeRef.current && !report}
              onClick={() => {
                if (judgeRef.current) {
                  const rep = judgeRef.current.finalize();
                  setReport(rep);
                }
              }}
            >
              Reporte
            </button>
          )}
        </div>
      </header>

      {activeMission && workspaceMode !== 'academy' && (
        <div className="active-mission-banner tabular">
          <span>
            <strong>Misión activa: {activeMission.title}</strong> · {activeMission.target.goalHint}
          </span>
          <div className="control-group">
            {activeMission.target.workspace !== 'score' && (
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() =>
                  handleCompleteMissionOrScore(90, activeMission.title, activeMission.domain)
                }
              >
                ✓ Completar Misión (+{activeMission.xpReward} XP)
              </button>
            )}
            <button
              type="button"
              className="btn-hairline btn-sm"
              onClick={() => setActiveMission(null)}
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {workspaceMode === 'academy' ? (
        <main className="workspace-main">
          <AcademyPathView
            gamification={gamification}
            streakPayload={streakPayload}
            portfolio={loadPortfolioState()}
            onLaunchMission={handleLaunchMission}
          />
        </main>
      ) : workspaceMode === 'portfolio' ? (
        <main className="workspace-main">
          <MicroAppsPortfolioView
            onOpenStudioTuner={() => {
              setStudioInitialTab('tuner');
              setWorkspaceMode('studio');
            }}
          />
        </main>
      ) : workspaceMode === 'studio' ? (
        <main className="workspace-main">
          <TonalStudioView
            engine={engine}
            streakPayload={streakPayload}
            initialTab={studioInitialTab}
            onRecordActivity={recordStudioActivity}
            onLoadGeneratedMusicXml={handleLoadAecMusicXml}
            onStudioMilestone={handleStudioMilestone}
            onStopExternalMetronome={() => {
              if (isPlayingRef.current) {
                void handleStop(false);
              }
            }}
            onUpdateGoalMinutes={handleUpdateGoalMinutes}
          />
        </main>
      ) : activeRoleView === 'student' && !activeCloudAssignment ? (
        <main className="workspace-main">
          <StudentPortal
            backend={classroomBackend}
            cloudSettings={cloudSettings}
            onCloudSettingsChange={handleCloudSettingsChange}
            courseView={studentCourseView}
            session={studentCloudSession}
            onJoinedCourse={handleJoinedCourse}
            onLeaveCourse={handleLeaveCourse}
            onStartAssignment={handleStartCloudAssignment}
            pendingQueueCount={pendingQueueCount}
            failedQueueCount={failedQueueCount}
            isSyncingQueue={isSyncingQueue}
            onSyncQueueNow={() => void handleSyncQueueNow()}
            onOpenCalibration={() => setCalibrationOpen(true)}
          />
        </main>
      ) : (
        <>
          {/* Controls strip (collapsible in Classroom Mode) */}
          {!controlsCollapsed && (
            <section className="control-strip" aria-label="Controles de práctica">
              <div className="control-row">
                {/* Grouped score selector (Teacher/Hybrid only) or Active Assignment Badge (Student) */}
                {capabilities.canUploadFreeScore ? (
                  <div className="control-group">
                    <label htmlFor="fixture-select" className="field-label">
                      Partitura
                    </label>
                    <select
                      id="fixture-select"
                      className="select-editorial"
                      value={selectedScoreId}
                      disabled={isPlaying || packLocked}
                      onChange={(e) => {
                        setActivePack(null);
                        setActivePackItemId(null);
                        setActiveCloudAssignment(null);
                        setActiveMission(null);
                        setMutePreset('off');
                        setSelectedScoreId(e.target.value);
                      }}
                    >
                      <optgroup label={`Banco GNU LilyPond 2.26.0 AOT (${LILYPOND_SCORES.length} obras)`}>
                        {LILYPOND_SCORES.map((lp) => (
                          <option key={lp.optionId} value={lp.optionId}>
                            {lp.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Partituras de referencia (5 Golden Scores · Verovio)">
                        {GOLDEN_FIXTURES.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                      {selectedScoreId === '' && scoreIr && (
                        <option value="">{scoreIr.metadata.title || 'Archivo local'}</option>
                      )}
                    </select>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".musicxml,.xml,.mxl,.rhythmpack"
                      className="sr-only"
                      onChange={(e) => void handleFileUpload(e)}
                    />
                    <button
                      type="button"
                      className="btn-hairline"
                      disabled={isPlaying}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Cargar archivo
                    </button>
                  </div>
                ) : activeCloudAssignment ? (
                  <div className="control-group">
                    <span className="status-pill status-neutral">
                      {activeCloudAssignment.role_mode === 'assessment'
                        ? 'Evaluación'
                        : 'Práctica'}
                    </span>
                    <strong style={{ fontSize: 13 }}>{headerContext.sessionSubtitle}</strong>
                    <span className="field-label tabular">
                      Perfil: {activeCloudAssignment.locked_profile} ·{' '}
                      {Math.round(speedFactor * 100)}%
                    </span>
                  </div>
                ) : headerContext.sessionSubtitle ? (
                  <div className="control-group">
                    <span className="status-pill status-neutral">Práctica</span>
                    <strong style={{ fontSize: 13 }}>{headerContext.sessionSubtitle}</strong>
                    <span className="field-label tabular">
                      Perfil: {profile} · {Math.round(speedFactor * 100)}%
                    </span>
                  </div>
                ) : null}

                {/* Transport */}
                <div className="control-group transport-group">
                  {!isPlaying ? (
                    <>
                      <button
                        type="button"
                        className="btn-primary btn-transport"
                        disabled={!scoreIr}
                        onClick={() => void handleStart()}
                      >
                        {sessionPolicy.effectiveWaitMode
                          ? '▶ Iniciar Paso a Paso'
                          : isAssessmentMode
                            ? '▶ Iniciar evaluación'
                            : '▶ Reproducir'}
                      </button>
                      {capabilities.canListenExample && !isAssessmentMode && (
                        <button
                          type="button"
                          className="btn-hairline"
                          disabled={!scoreIr}
                          onClick={() => void handleListenExample()}
                          title="Reproduce la síntesis de referencia con cursor en vivo, sin evaluar"
                        >
                          Escuchar ejemplo
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-stop btn-transport"
                      onClick={() => void handleStop(!isReferencePlaying)}
                    >
                      {isReferencePlaying ? '■ Detener ejemplo' : '■ Detener'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-hairline"
                    onClick={() => void handleReset()}
                    title="Reiniciar (R)"
                  >
                    Reiniciar
                  </button>
                  <button
                    type="button"
                    className={`btn-hairline ${metronomeMuted ? 'muted' : ''}`}
                    onClick={handleMetronomeToggle}
                    aria-pressed={!metronomeMuted}
                  >
                    {metronomeMuted ? 'Metrónomo: Off' : 'Metrónomo: On'}
                  </button>
                  <button
                    type="button"
                    className={`btn-hairline ${countInEnabled ? 'active-toggle' : ''}`}
                    disabled={isPlaying}
                    onClick={() => setCountInEnabled((v) => !v)}
                    aria-pressed={countInEnabled}
                    title="Conteo previo audible y visual de 1 compás antes de iniciar práctica o ejemplo"
                  >
                    {countInEnabled ? 'Conteo: 1 compás' : 'Sin conteo'}
                  </button>
                </div>
              </div>

              {(capabilities.canUseWaitMode ||
                capabilities.canChangeProfile ||
                capabilities.canChangeSpeed ||
                capabilities.canUseSubdivision ||
                capabilities.canUseMuteBars) && (
                <div className="control-row control-row-secondary">
                  {/* Practice Mode */}
                  {capabilities.canUseWaitMode && !isAssessmentMode && (
                    <div className="control-group">
                      <span className="field-label">Modo</span>
                      <div className="segmented">
                        <button
                          type="button"
                          disabled={isPlaying}
                          className={`seg-btn ${!sessionPolicy.effectiveWaitMode ? 'active' : ''}`}
                          onClick={() => handleSetUntimedOrWait(false)}
                        >
                          A Tempo
                        </button>
                        <button
                          type="button"
                          disabled={isPlaying || (packLocked && !activeCloudAssignment)}
                          className={`seg-btn ${sessionPolicy.effectiveWaitMode ? 'active' : ''}`}
                          onClick={() => handleSetUntimedOrWait(true)}
                        >
                          Paso a paso (Wait)
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Difficulty profile */}
                  {capabilities.canChangeProfile && (
                    <div className="control-group">
                      <span className="field-label">Perfil</span>
                      <div className="segmented">
                        {PROFILES.map((p) => (
                          <button
                            key={p}
                            type="button"
                            disabled={isPlaying || packLocked}
                            className={`seg-btn ${profile === p ? 'active' : ''}`}
                            onClick={() => setProfile(p)}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Practice Speed 40% - 120% */}
                  {capabilities.canChangeSpeed && (
                    <div className="control-group">
                      <label htmlFor="speed-range" className="field-label">
                        Velocidad{' '}
                        <strong className="tabular">{Math.round(speedFactor * 100)}%</strong>
                      </label>
                      <input
                        id="speed-range"
                        type="range"
                        min={0.4}
                        max={1.25}
                        step={0.05}
                        value={speedFactor}
                        disabled={isPlaying || packLocked}
                        onChange={(e) => setSpeedFactor(Number(e.target.value))}
                        className="slider-editorial"
                      />
                      <div className="speed-presets">
                        {SPEED_PRESETS.map((s) => (
                          <button
                            key={s}
                            type="button"
                            disabled={isPlaying || packLocked}
                            className={`chip-btn tabular ${
                              Math.abs(speedFactor - s) < 0.01 ? 'active' : ''
                            }`}
                            onClick={() => setSpeedFactor(s)}
                          >
                            {Math.round(s * 100)}%
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Advanced Metronome: Subdivision + Mute Bars */}
                  {!isAssessmentMode && (capabilities.canUseSubdivision || capabilities.canUseMuteBars) && (
                    <div className="control-group">
                      {capabilities.canUseSubdivision && (
                        <>
                          <label htmlFor="subdiv-select" className="field-label">
                            Subdivisión
                          </label>
                          <select
                            id="subdiv-select"
                            className="select-editorial select-compact"
                            value={subdivisionMode}
                            disabled={isPlaying}
                            onChange={(e) =>
                              setSubdivisionMode(e.target.value as SubdivisionMode)
                            }
                          >
                            <option value="off">Pulso</option>
                            <option value="eighth">Corcheas</option>
                            <option value="sixteenth">Semicorcheas</option>
                            <option value="triplet">Tresillos</option>
                          </select>
                        </>
                      )}

                      {capabilities.canUseMuteBars && (
                        <>
                          <label htmlFor="mute-bars-select" className="field-label">
                            Mute Bars
                          </label>
                          <select
                            id="mute-bars-select"
                            className="select-editorial select-compact"
                            value={mutePreset}
                            disabled={isPlaying}
                            onChange={(e) => setMutePreset(e.target.value as MutePresetKey)}
                          >
                            <option value="off">Off</option>
                            <option value="1_1">1+1 (Gap-Click)</option>
                            <option value="2_2">2+2</option>
                            <option value="4_2">4+2</option>
                            <option value="random">Aleatorio</option>
                          </select>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="control-row control-row-secondary">
                {/* A-B Loop */}
                {capabilities.canUseLoop && !isAssessmentMode && (
                  <div className="control-group">
                    <label className="checkbox-editorial">
                      <input
                        type="checkbox"
                        checked={loopEnabled}
                        disabled={
                          isPlaying ||
                          availableMeasures.length < 1 ||
                          sessionPolicy.effectiveWaitMode
                        }
                        onChange={(e) => setLoopEnabled(e.target.checked)}
                      />
                      <span>Bucle A-B</span>
                    </label>
                    <select
                      aria-label="Compás inicial del bucle"
                      className="select-editorial select-compact tabular"
                      value={loopStartMeasure}
                      disabled={isPlaying || !loopEnabled}
                      onChange={(e) => setLoopStartMeasure(Number(e.target.value))}
                    >
                      {availableMeasures.map((m) => (
                        <option key={`start-${m}`} value={m}>
                          C.{m}
                        </option>
                      ))}
                    </select>
                    <span className="range-sep">–</span>
                    <select
                      aria-label="Compás final del bucle"
                      className="select-editorial select-compact tabular"
                      value={loopEndMeasure}
                      disabled={isPlaying || !loopEnabled}
                      onChange={(e) => setLoopEndMeasure(Number(e.target.value))}
                    >
                      {availableMeasures.map((m) => (
                        <option key={`end-${m}`} value={m}>
                          C.{m}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* 1 Voice / 2 Hands & Rhythmic / Melodic */}
                {(capabilities.canToggleTwoHand || capabilities.canToggleMelodic) && (
                  <div className="control-group">
                    {capabilities.canToggleTwoHand && (
                      <div className="segmented">
                        <button
                          type="button"
                          disabled={isPlaying}
                          className={`seg-btn ${!twoHandMode ? 'active' : ''}`}
                          onClick={() => setTwoHandMode(false)}
                        >
                          1 Voz
                        </button>
                        <button
                          type="button"
                          disabled={isPlaying}
                          className={`seg-btn ${twoHandMode ? 'active' : ''}`}
                          onClick={() => setTwoHandMode(true)}
                          title="Tecla F = Mano Izquierda (Voz 2) · Tecla J = Mano Derecha (Voz 1)"
                        >
                          2 Manos (F Izq · J Der)
                        </button>
                      </div>
                    )}

                    {capabilities.canToggleMelodic && (
                      <div className="segmented">
                        <button
                          type="button"
                          disabled={isPlaying}
                          className={`seg-btn ${!melodicMode ? 'active' : ''}`}
                          onClick={() => {
                            setMelodicMode(false);
                            setMetallophoneKeyboardEnabled(false);
                          }}
                        >
                          Rítmico
                        </button>
                        <button
                          type="button"
                          disabled={isPlaying || !hasMelodicPitch}
                          className={`seg-btn ${melodicMode && hasMelodicPitch ? 'active' : ''}`}
                          onClick={() => {
                            setMelodicMode(true);
                            setMetallophoneOpen(true);
                            setMetallophoneKeyboardEnabled(inputSource === 'keyboard');
                          }}
                          title={
                            hasMelodicPitch
                              ? 'Evalúa afinación (YIN en micrófono, MIDI o metalófono virtual A–K)'
                              : 'Esta partitura no contiene alturas melódicas'
                          }
                        >
                          Melódico
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Input Source & Dynamics */}
                <div className="control-group">
                  <span className="field-label">Entrada</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`seg-btn ${inputSource === 'keyboard' ? 'active' : ''}`}
                      onClick={() => void handleInputSourceChange('keyboard')}
                    >
                      Teclado PC
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${inputSource === 'midi' ? 'active' : ''}`}
                      onClick={() => void handleInputSourceChange('midi')}
                    >
                      MIDI
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${inputSource === 'microphone' ? 'active' : ''}`}
                      onClick={() => void handleInputSourceChange('microphone')}
                    >
                      Micrófono
                    </button>
                  </div>

                  {inputSource === 'midi' && (
                    <select
                      aria-label="Puerto MIDI"
                      className="select-editorial select-compact"
                      value={selectedMidiPortId}
                      onChange={(e) => void handleMidiPortChange(e.target.value)}
                    >
                      {midiPorts.length === 0 ? (
                        <option value="">Sin puertos MIDI</option>
                      ) : (
                        midiPorts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))
                      )}
                    </select>
                  )}

                  {capabilities.canToggleDynamics && (
                    <label
                      className="checkbox-editorial"
                      title="Se desactiva por defecto en Teclado PC porque no mide velocidad real"
                    >
                      <input
                        type="checkbox"
                        checked={evaluateDynamics}
                        disabled={isPlaying}
                        onChange={(e) => setEvaluateDynamics(e.target.checked)}
                      />
                      <span>Dinámicas</span>
                    </label>
                  )}
                </div>
              </div>
            </section>
          )}

      {showMicHeadphonesWarning && (
        <div className="inline-alert warning">
          <strong>Aviso de audífonos:</strong> Estás usando <strong>Micrófono</strong> con{' '}
          <strong>Metrónomo audible</strong>. Usa audífonos para evitar que el eco del clic active
          falsos ataques.
        </div>
      )}
      {scoreError && <div className="inline-alert error">{scoreError}</div>}
      {micError && <div className="inline-alert error">{micError}</div>}

      {/* Main editorial score canvas */}
      <main className="workspace-main">
        {classroomMode && (
          <section
            className="classroom-projector-deck no-print"
            aria-label="Panel docente de Proyector Aula"
          >
            <div className="classroom-deck-top">
              <div className="classroom-deck-status">
                <div className="classroom-pulse-dots" aria-hidden="true">
                  {Array.from({ length: Math.min(8, Math.max(2, beatsPerBar)) }).map((_, idx) => {
                    const isActive = isPlaying && activeBeatInfo.index % beatsPerBar === idx;
                    return (
                      <span
                        key={idx}
                        className={`classroom-pulse-dot ${idx === 0 ? 'strong' : ''} ${
                          isActive ? 'active' : ''
                        }`}
                      />
                    );
                  })}
                </div>
                <div className="classroom-bpm-readout tabular">
                  <strong>
                    ♩ = {Math.round((scoreIr?.metadata.initial_bpm ?? 100) * speedFactor)}
                  </strong>
                  <span>{Math.round(speedFactor * 100)}%</span>
                  {chileanGradeEnabled && lastScorePct !== null && (
                    <span>Nota {formatChileanGrade(scorePctToChileanGrade(lastScorePct, 0.6))}</span>
                  )}
                </div>
              </div>

              <div className="classroom-deck-controls">
                <button
                  type="button"
                  className={isPlaying ? 'btn-stop btn-sm' : 'btn-primary btn-sm'}
                  disabled={!scoreIr}
                  onClick={() => {
                    if (isPlaying) void handleStop(false);
                    else void handleListenExample();
                  }}
                >
                  {isPlaying ? '■ Detener' : '▶ Reproducir'}
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  disabled={!scoreIr}
                  onClick={() => void handleReset()}
                  title="Reiniciar al inicio (R)"
                >
                  ↺ Reiniciar
                </button>
                <button
                  type="button"
                  className={`chip-btn ${!metronomeMuted ? 'active' : ''}`}
                  aria-pressed={!metronomeMuted}
                  onClick={handleMetronomeToggle}
                  title="Alternar metrónomo audible (M)"
                >
                  {metronomeMuted ? 'Metrónomo: Off' : 'Metrónomo: On'}
                </button>
                <button
                  type="button"
                  className={`chip-btn ${mutePreset !== 'off' ? 'active' : ''}`}
                  aria-pressed={mutePreset !== 'off'}
                  onClick={() => setMutePreset((prev) => (prev === 'off' ? '1_1' : 'off'))}
                  title="Gap-Click 1 compás audible / 1 compás silencio (G)"
                >
                  Gap-Click
                </button>
                {!isAssessmentMode && (
                  <button
                    type="button"
                    className={`chip-btn ${loopEnabled ? 'active' : ''}`}
                    aria-pressed={loopEnabled}
                    onClick={() => setLoopEnabled((prev) => !prev)}
                    title="Alternar bucle A–B (L)"
                  >
                    Bucle A–B
                  </button>
                )}

                <div className="classroom-preset-group" role="group" aria-label="Preset visual de sala">
                  {PROJECTOR_STAND_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`chip-btn ${projectorStandPreset === preset.id ? 'active' : ''}`}
                      aria-pressed={projectorStandPreset === preset.id}
                      title={preset.title}
                      onClick={() => setProjectorStandPreset(preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`chip-btn ${isFullscreen ? 'active' : ''}`}
                  aria-pressed={isFullscreen}
                  onClick={handleToggleFullscreen}
                  title="Pantalla completa (F)"
                >
                  {isFullscreen ? 'Salir pantalla completa' : 'Pantalla completa'}
                </button>
                <button
                  type="button"
                  className="btn-hairline btn-sm"
                  onClick={() => setPrintGuideOpen(true)}
                  title="Abrir hoja Carta imprimible con encabezado institucional"
                >
                  Imprimir / PDF Guía
                </button>
              </div>
            </div>

            <div className="classroom-filter-row" role="tablist" aria-label="Filtrar obras por nivel">
              {PROJECTOR_LEVEL_FILTERS.map((f) => {
                const isActive = projectorLevelFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`classroom-filter-tab ${isActive ? 'active' : ''}`}
                    onClick={() => setProjectorLevelFilter(f.id)}
                  >
                    <span>{f.label}</span>
                    <span className="classroom-filter-count tabular">
                      {projectorFilterCounts[f.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              className="classroom-score-chips"
              role="group"
              aria-label="Seleccionar obra LilyPond AOT filtrada"
            >
              {filteredProjectorScores.map((lp) => (
                <button
                  key={lp.optionId}
                  type="button"
                  disabled={isPlaying}
                  title={`${lp.level} — ${lp.manifest.title}`}
                  className={`classroom-score-chip ${selectedScoreId === lp.optionId ? 'active' : ''}`}
                  onClick={() => {
                    setActivePack(null);
                    setActivePackItemId(null);
                    setActiveCloudAssignment(null);
                    setActiveMission(null);
                    setMutePreset('off');
                    setSelectedScoreId(lp.optionId);
                  }}
                >
                  <strong>{lp.shortLabel}</strong>
                  <span className="classroom-score-chip-title">{lp.manifest.title}</span>
                </button>
              ))}
            </div>

            <div className="classroom-shortcuts-bar" aria-label="Atajos de teclado de sala">
              {PROJECTOR_SHORTCUT_LEGEND.map((sc) => (
                <span key={sc.key} className="classroom-shortcut-item">
                  <kbd>{sc.key}</kbd> {sc.label}
                </span>
              ))}
              {keyboardBinding.metallophoneKeysEnabled && (
                <span className="classroom-shortcut-note">
                  (Metalófono A–K activo: <strong>F</strong> y <strong>G</strong> tocan Fa4/Sol4)
                </span>
              )}
            </div>
          </section>
        )}

        {scoreIr && activeExercise && (
          <div className="score-meta-bar">
            <div className="score-meta-title">
              <h2>{activeExercise.title}</h2>
              {activeExercise.composer && (
                <span className="score-meta-composer">{activeExercise.composer}</span>
              )}
            </div>
            <div className="score-meta-specs tabular">
              <span>{activeExercise.meterLabel}</span>
              <span>♩ = {Math.round(activeExercise.baseBpm * speedFactor)}</span>
              <span>{activeExercise.playableEventCount} eventos</span>
              <span>
                ±{PROFILE_WINDOWS[profile].perfect_ms} / ±
                {PROFILE_WINDOWS[profile].good_ms} ms
              </span>
              {muteBarsBadge && (
                <span
                  className="status-pill status-amber"
                  role="status"
                  data-testid="mute-bars-active-badge"
                  title={muteBarsBadge.title}
                >
                  {muteBarsBadge.text}
                </span>
              )}
              <span className="score-feature-pill" title="Atajos de entrada activos para este ejercicio">
                {keyboardBinding.exerciseKindLabel} · {keyboardBinding.shortHint}
              </span>
            </div>
          </div>
        )}

        <div className="score-card">
          {isPlaying && countInDisplay > 0 && (
            <div
              className={`countin-overlay ${classroomMode ? 'giant' : ''}`}
              aria-live="assertive"
            >
              <span className="countin-label">Conteo</span>
              <span className="countin-number tabular">{countInDisplay}</span>
            </div>
          )}

          {isPlaying && sessionPolicy.effectiveWaitMode && waitStatus && (
            <div className={`wait-hint-banner ${waitStatus.isError ? 'wrong' : ''}`}>
              {waitStatus.message}
            </div>
          )}

          {activeLilyPondScore && scoreIr === activeLilyPondScore.scoreIr ? (
            <LilyPondRenderer
              ref={rendererRef}
              entry={activeLilyPondScore}
              isPlaying={isPlaying}
              getScoreTimeMs={getScoreTimeMs}
              onFrameTick={handleFrameTick}
              classroomMode={classroomMode}
              isAssessmentMode={isAssessmentMode}
              showInlineRehearsalControls={controlsCollapsed}
              canUseLoop={capabilities.canUseLoop}
              canUseMuteBars={capabilities.canUseMuteBars}
              untimedTrainingMode={sessionPolicy.effectiveUntimedTraining}
              onToggleUntimedTraining={handleSetUntimedOrWait}
              chileanGradeEnabled={chileanGradeEnabled}
              onToggleChileanGrade={setChileanGradeEnabled}
              lastScorePct={lastScorePct}
              speedFactor={speedFactor}
              onSpeedFactorChange={setSpeedFactor}
              loopEnabled={loopEnabled}
              loopStartMeasure={loopStartMeasure}
              loopEndMeasure={loopEndMeasure}
              availableMeasures={availableMeasures}
              onLoopChange={(next) => {
                setLoopEnabled(next.enabled);
                setLoopStartMeasure(next.startMeasure);
                setLoopEndMeasure(next.endMeasure);
              }}
              mutedVoices={mutedVoices}
              soloVoice={soloVoice}
              onToggleMuteVoice={handleToggleMuteVoice}
              onToggleSoloVoice={handleToggleSoloVoice}
              gapClickEnabled={mutePreset !== 'off'}
              onToggleGapClick={(next) => setMutePreset(next ? '1_1' : 'off')}
              onActiveMidisChange={setActiveScoreMidis}
              revealedMidiSignal={revealedMidiSignal}
              onOpenPrintGuide={() => setPrintGuideOpen(true)}
            />
          ) : (
            <VerovioRenderer
              ref={rendererRef}
              scoreIr={scoreIr}
              rawXml={rawXml}
              isPlaying={isPlaying}
              getScoreTimeMs={getScoreTimeMs}
              onFrameTick={handleFrameTick}
              loopEnabled={loopEnabled}
              loopStartMeasure={loopStartMeasure}
              loopEndMeasure={loopEndMeasure}
              classroomMode={classroomMode}
              onRehearsalMarkClick={handleRehearsalMarkClick}
            />
          )}

          {scoreIr && (
            <VirtualMetallophone25
              open={metallophoneOpen}
              onToggleOpen={setMetallophoneOpen}
              activeMidis={activeScoreMidis}
              expectedMidis={expectedWaitMidis}
              lastHitFeedback={lastMetallophoneFeedback}
              keyboardEnabled={metallophoneKeyboardEnabled}
              onToggleKeyboard={setMetallophoneKeyboardEnabled}
              isMelodicExercise={Boolean(melodicMode && hasMelodicPitch)}
              onStrikeMidi={(midi) => {
                engine.playPreviewNote(midi, 0.8);
                setRevealedMidiSignal((prev) => ({
                  midi,
                  seq: (prev?.seq ?? 0) + 1,
                }));
                if (isPlayingRef.current && !isReferenceRef.current) {
                  engine.emitVirtualInput({
                    type: 'onset',
                    midiNote: midi,
                    voice: soloVoice ?? '1',
                    velocityNorm: 0.8,
                  });
                }
              }}
              onReleaseMidi={(midi) => {
                if (isPlayingRef.current && !isReferenceRef.current) {
                  engine.emitVirtualInput({
                    type: 'release',
                    midiNote: midi,
                    voice: soloVoice ?? '1',
                  });
                }
              }}
            />
          )}
        </div>
      </main>
        </>
      )}

      <footer className="status-footer">
        <span>
          <strong>{keyboardBinding.exerciseKindLabel}:</strong> {keyboardBinding.shortHint} ·{' '}
          <kbd>R</kbd> reiniciar · <kbd>Esc</kbd> detener
        </span>
        <span className="legend-inline">
          <i className="dot" style={{ background: '#0E6027' }} /> Exacta
          <i className="dot" style={{ background: '#005A8D' }} /> Revisar (tiempo / art. / din. / altura)
          <i className="dot" style={{ background: '#B24600' }} /> Omitida
        </span>
      </footer>

      <CalibrationModal
        open={calibrationOpen}
        engine={engine}
        hideTeacherControls={!capabilities.canEditTeacherPin}
        onClose={() => setCalibrationOpen(false)}
        onSaved={handleCalibrationSaved}
      />

      <InstitutionalPrintModal
        open={printGuideOpen}
        initialScoreId={activeLilyPondScore?.id ?? LILYPOND_SCORES[0]?.id ?? null}
        defaultCourse={studentCourseView?.course.name || studentProfile.studentCourse || ''}
        onClose={() => setPrintGuideOpen(false)}
      />

      {capabilities.canUsePackBuilder && (
        <RhythmPackModal
          open={packModalOpen}
          libraryScores={LIBRARY_OPTIONS}
          studentProfile={studentProfile}
          onProfileChange={setStudentProfile}
          activePack={activePack}
          activePackItemId={activePackItemId}
          attemptsByItemId={attemptsByItemId}
          history={history}
          onClearHistory={() => {
            clearPracticeHistory();
            setHistory([]);
          }}
          onLoadPack={(pack) => setActivePack(pack)}
          onClearPack={() => {
            setActivePack(null);
            setActivePackItemId(null);
          }}
          onStartPackItem={handleStartPackItem}
          onClose={() => setPackModalOpen(false)}
        />
      )}

      {capabilities.canOpenTeacherDashboard && (
        <TeacherDashboard
          open={teacherDashboardOpen}
          backend={classroomBackend}
          cloudSettings={cloudSettings}
          onCloudSettingsChange={handleCloudSettingsChange}
          libraryScores={LIBRARY_OPTIONS}
          onClose={() => setTeacherDashboardOpen(false)}
        />
      )}

      {report && (
        <ReportView
          report={report}
          scoreTitle={scoreIr?.metadata.title || 'Sesión de práctica'}
          speedFactor={speedFactor}
          studentName={studentCloudSession.studentName || studentProfile.studentName}
          studentCourse={studentCourseView?.course.name || studentProfile.studentCourse}
          hideRawExports={!capabilities.canExportRawFiles}
          initialChileanGradeScale={true}
          untimedTrainingMode={sessionPolicy.effectiveUntimedTraining}
          inputSource={reportInputSource}
          twoHandMode={twoHandMode}
          hasMelodicPitch={hasMelodicPitch}
          onCertifySubmission={
            activeRoleView === 'student' && activeCloudAssignment && studentCourseView
              ? () => {
                  const targetReport = report;
                  setReport(null);
                  openCertificationForReport(targetReport);
                }
              : undefined
          }
          certifyLabel="Enviar y certificar entrega"
          onClose={() => setReport(null)}
          onPracticeAgain={() => {
            setReport(null);
            void handleStart();
          }}
        />
      )}

      {certificationOpen && certReport && activeCloudAssignment && studentCourseView && (
        <CertificationModal
          open={certificationOpen}
          report={certReport}
          assignment={activeCloudAssignment}
          courseName={studentCourseView.course.name}
          attemptNumberPreview={
            (studentCourseView.progress_by_assignment[activeCloudAssignment.assignment_id]
              ?.attempts_used ?? 0) + 1
          }
          maxAttempts={activeCloudAssignment.max_attempts}
          studentName={studentCloudSession.studentName}
          studentEmail={studentCloudSession.studentEmail}
          isSubmitting={isCertSubmitting}
          receipt={certReceipt}
          queuedOffline={certQueuedOffline}
          errorMessage={certError}
          onSubmitAndCertify={() => void handleSubmitAndCertify()}
          onRetrySync={() => void handleSyncQueueNow()}
          onBackToUnits={() => void handleBackToUnits()}
          onPracticeAgain={() => {
            setCertificationOpen(false);
            setCertReceipt(null);
            setCertQueuedOffline(null);
            setCertError(null);
            void handleStart();
          }}
          onClose={() => setCertificationOpen(false)}
        />
      )}
    </div>
  );
}
