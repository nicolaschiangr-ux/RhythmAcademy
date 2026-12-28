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
  TimingRating,
  TimingWindow,
  UserInputEvent,
  VisualFeedbackStatus,
} from './types';

export {
  ARTICULATION_SPECS,
  PROFILE_WINDOWS,
} from './constants';
export type { ArticulationSpec } from './constants';

export {
  createLiveJudge,
  evaluatePerformance,
} from './evaluator';
