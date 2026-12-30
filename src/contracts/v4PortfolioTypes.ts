/**
 * RhythmAcademy v4.0.0 — Contratos del Portafolio Profesional de Micro-Apps.
 *
 * Modelo complementario basado en el avance real dentro de la app
 * (dominio progresivo, hitos técnicos, minutos efectivos y evidencias creativas),
 * sin escala de notas escolares ni rúbricas sumativas individuales.
 */

export type MicroAppId =
  | 'te-tuner'
  | 'pulsolab-3-2'
  | 'metalofono-25'
  | 'oido-funcional'
  | 'radar-3d'
  | 'stop-engine'
  | 'spotting-abp';

export interface MicroAppManifest {
  id: MicroAppId;
  order: number;
  title: string;
  subtitle: string;
  levels: string[];
  duaLanes: string[];
  competencies: string[];
  milestones: string[];
  offlineFile: string;
}

export interface Radar3DStemState {
  id: string;
  label: string;
  pan: number; // -1.0 (L) .. +1.0 (R)
  eqHz: number; // 250 .. 8000 Hz (BiquadFilter)
  depthReverb: number; // 0 .. 1 (0 = frente seco, 1 = fondo con eco/reverb)
  gain: number; // 0 .. 1
  muted: boolean;
}

export type SpottingSectionTag =
  | 'Intro'
  | 'A'
  | 'B'
  | 'Transición'
  | 'Clímax'
  | 'Cierre';

export interface SpottingMarker {
  id: string;
  timestampSec: number;
  section: SpottingSectionTag;
  cueNote: string;
}

export interface PeerCritiqueEntry {
  id: string;
  createdAtIso: string;
  author: string;
  projectTitle: string;
  technicalStrength: string;
  openQuestion: string;
  actionableSuggestion: string;
  aiEthicsMode: 'none' | 'assistive_only';
  aiToolsDeclared: string;
}

export interface MicroAppProgressRecord {
  appId: MicroAppId;
  activeSeconds: number;
  interactionsCount: number;
  milestonesUnlocked: string[];
  masteryPct: number; // 0..100 calculado desde hitos + práctica real
  lastActiveIso: string | null;
}

export interface ProfessionalPortfolioState {
  schemaVersion: '4.0';
  ownerName: string;
  ownerLevel: string;
  updatedAtIso: string;
  modules: Record<MicroAppId, MicroAppProgressRecord>;
  radarScenes: {
    A: Radar3DStemState[];
    B: Radar3DStemState[];
  };
  spottingMarkers: SpottingMarker[];
  technicalDecisions: string[];
  peerCritiques: PeerCritiqueEntry[];
}

export interface PortfolioOverallSummary {
  totalActiveMinutes: number;
  modulesStarted: number;
  totalModules: number;
  totalMilestonesUnlocked: number;
  totalMilestonesTarget: number;
  overallProgressPct: number;
}
