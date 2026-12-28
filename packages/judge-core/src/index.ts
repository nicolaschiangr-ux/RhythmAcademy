export type {
  DifficultyProfile,
  ErrorCategory,
  EventJudgment,
  FermataMode,
  GhostNoteEvent,
  JudgeConfig,
  LiveJudge,
  LiveJudgeUpdate,
  MeasureAccuracy,
  PedagogicalReport,
  PitchSummary,
  StructuralError,
  StructuralErrorType,
  TimingRating,
  TimingWindow,
  UserInputEvent,
  VisualFeedbackStatus,
  VoiceBreakdown,
  WaitStepOptions,
  WaitStepResult,
} from './types';

export {
  ARTICULATION_SPECS,
  DIAGNOSTIC_CONSTANT_BIAS_MS,
  DIAGNOSTIC_HIGH_SD_MS,
  DIAGNOSTIC_STABLE_SD_MS,
  OMITTED_FIGURE_MIN_RUN,
  PITCH_ACCEPTABLE_CENTS_DEFAULT,
  PITCH_PENALTY,
  PITCH_PERFECT_CENTS_DEFAULT,
  PITCH_SEMITONE_YELLOW_MAX_CENTS,
  PITCH_YELLOW_MAX_CENTS,
  PROFILE_WINDOWS,
  STRUCTURAL_COMPRESS_RATIO,
  STRUCTURAL_MIN_DELTA_MULTIPLIER,
  STRUCTURAL_STRETCH_RATIO,
  VOICE_LABELS,
} from './constants';
export type { ArticulationSpec } from './constants';

export {
  createLiveJudge,
  evaluatePerformance,
  evaluateWaitStep,
} from './evaluator';
