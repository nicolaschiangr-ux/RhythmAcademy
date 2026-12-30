import type { MicroAppId } from './v4PortfolioTypes';

/**
 * 7 orthogonal musical axes for calibrated Elo/IRT progression (no inflationary floor).
 */
export type EloDomainAxis =
  | 'pulse'
  | 'subdivision'
  | 'articulation'
  | 'dynamics'
  | 'intonation'
  | 'polyphony'
  | 'sight_reading';

export type LegacyEloDomainAxis =
  | 'rhythm'
  | 'intonation'
  | 'ear_harmony'
  | 'space_timbre'
  | 'creation';

export type EvaluatedCompetency2027 =
  | 'rhythmic_pulse_precision'
  | 'melodic_pitch_precision'
  | 'score_chart_fluency'
  | 'listening_balance_dynamics'
  | 'written_code_application';

export interface CurriculumTrimester2027 {
  trimester: 'T1' | 'T2' | 'T3' | 'Anual';
  focus: string;
  topics: readonly string[];
  metersAllowed: readonly string[];
  forbiddenMeters?: readonly string[];
}

export interface CurriculumStage2027 {
  stage: 1 | 2 | 3;
  gradeLabel: string;
  title: string;
  forbidCompound68InInitial8th?: boolean;
  instrumentFloor: string;
  microAppsSynergy: readonly MicroAppId[];
  trimesters: readonly CurriculumTrimester2027[];
}

export interface TrainingModeConfig2027 {
  perceptionComprehensionTimed: boolean;
  instrumentFloor: 'metallophone_25_chromatic';
  duaTracks: 4;
  optInChileanGradeScale: {
    min: 2.0;
    max: 7.0;
    passThreshold: 0.6;
    rounding: 'ROUND_HALF_UP';
  };
}

export type EloLeagueId =
  | 'bronce'
  | 'plata'
  | 'oro'
  | 'platino'
  | 'diamante'
  | 'maestro';

export interface EloLeagueInfo {
  id: EloLeagueId;
  title: string;
  minElo: number;
  nextMinElo: number | null;
  progressToNextPct: number;
  color: string;
}

export type CourseMissionTarget =
  | {
      workspace: 'score';
      scoreId: string;
      minScore: number;
      melodic?: boolean;
      mutePreset?: 'off' | '2_2' | '4_2';
      goalHint: string;
    }
  | {
      workspace: 'studio';
      studioTab: 'tuner' | 'strings' | 'aec' | 'spectral' | 'streaks';
      goalHint: string;
    }
  | {
      workspace: 'portfolio';
      microAppId: MicroAppId;
      requiredMilestone?: string;
      goalHint: string;
    };

export interface AcademyMissionNode {
  id: string;
  courseId: string;
  order: number;
  title: string;
  subtitle: string;
  icon: string;
  domain: EloDomainAxis;
  challengeElo: number;
  xpReward: number;
  target: CourseMissionTarget;
}

export interface AcademyCourse {
  id: string;
  order: number;
  code: string;
  title: string;
  levelTag: string;
  description: string;
  accentColor: string;
  nodes: AcademyMissionNode[];
}

export interface NodeProgressState {
  nodeId: string;
  crowns: 0 | 1 | 2 | 3;
  bestScorePct: number;
  completions: number;
  lastCompletedIso: string | null;
}

export interface EloHistoryPoint {
  timestampIso: string;
  globalElo: number;
  delta: number;
  domain: EloDomainAxis;
  label: string;
}

export type AchievementCategory =
  | 'racha'
  | 'ritmo'
  | 'afinacion'
  | 'espacio'
  | 'portafolio';

export interface AchievementProgressView {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  progressPct: number;
  unlocked: boolean;
  currentValueLabel: string;
  targetValueLabel: string;
}

export interface AcademyGamificationState {
  schemaVersion: '4.1';
  totalXp: number;
  level: number;
  globalElo: number;
  domainElo: Record<EloDomainAxis, number>;
  domainMatchesPlayed: Record<EloDomainAxis, number>;
  domainUncertainty: Record<EloDomainAxis, number>;
  matchesPlayed: number;
  eloHistory: EloHistoryPoint[];
  streakFreezes: number;
  weeklyActivityDays: string[];
  nodeProgress: Record<string, NodeProgressState>;
  bestTapSdMs: number | null;
  bestInTuneSustainSec: number;
  aecExercisesGenerated: number;
  stringTunerChecks: number;
}

export interface MissionCompletionOutcome {
  state: AcademyGamificationState;
  eloDelta: number;
  domainEloDelta: number;
  xpGained: number;
  newCrowns: 0 | 1 | 2 | 3;
  previousLeague: EloLeagueInfo;
  newLeague: EloLeagueInfo;
  rankedUp: boolean;
}
