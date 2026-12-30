import type { StorageLike } from '../classroom/storage';
import type {
  MicroAppId,
  MicroAppManifest,
  MicroAppProgressRecord,
  PortfolioOverallSummary,
  ProfessionalPortfolioState,
  Radar3DStemState,
} from '../contracts/v4PortfolioTypes';

export const PORTFOLIO_STORAGE_KEY = 'rhythm_academy_portfolio_v4';

export const PORTFOLIO_CATALOG: readonly MicroAppManifest[] = [
  {
    id: 'te-tuner',
    order: 1,
    title: 'TE Tuner & Espectro',
    subtitle: 'Afinación ±0.1 cent, Igual/Justo, FFT 0–10 kHz, 8 armónicos y Drones',
    levels: ['Transversal 7°–IV°'],
    duaLanes: ['Carril 3 Melodía', 'Control Tímbrico'],
    competencies: ['Intonación justa', 'Estabilidad de aire/arco', 'Análisis espectral'],
    milestones: ['tuner_calibrated', 'just_temperament_used', 'spectrum_freeze_ab'],
    offlineFile: '01_TE_Tuner_Espectral_ICLG.html',
  },
  {
    id: 'pulsolab-3-2',
    order: 2,
    title: 'PulsoLab 3:2 & Gap-Click',
    subtitle: 'Polirritmia 3:2, Preserve 8th Note, Bar/Random Silencing y Tap SD',
    levels: ['7° Básico', 'Transversal'],
    duaLanes: ['Carril 1 Base / Pulso'],
    competencies: ['Pulso interno estable', 'Contraste binario/ternario', 'Subdivisión 3:2'],
    milestones: ['polyrhythm_3_2_played', 'gap_click_practiced', 'tap_consistency_under_25ms'],
    offlineFile: '02_PulsoLab_3_2_Asistente.html',
  },
  {
    id: 'metalofono-25',
    order: 3,
    title: 'Metalófono Virtual 25 DUA',
    subtitle: 'Placas C4–C6 sincronizadas con Clave de Sol, semitonos y I–V–vi–IV',
    levels: ['7° Básico', '8° Básico'],
    duaLanes: ['Carril 2 Armónico', 'Carril 3 Melodía'],
    competencies: ['Lectura en Clave de Sol', 'Semitonos naturales', 'Tríadas y bicordios DUA'],
    milestones: ['natural_semitones_explored', 'duet_bicord_mode_used', 'progression_1564_completed'],
    offlineFile: '03_Metalofono_Virtual_25_DUA.html',
  },
  {
    id: 'oido-funcional',
    order: 4,
    title: 'Oído Funcional & Charts',
    subtitle: 'Entrenamiento auditivo T–SD–D sin cronómetro y navegación formal',
    levels: ['8° Básico', 'I° Medio'],
    duaLanes: ['Carril 2 Armónico', 'Audición Crítica'],
    competencies: ['Funciones T–SD–D', 'Reconocimiento sin estrés', 'Lectura de Charts'],
    milestones: ['cadence_3_correct', 'cadence_6_correct', 'chart_navigation_completed'],
    offlineFile: '04_Oido_Funcional_Charts_TSDD.html',
  },
  {
    id: 'radar-3d',
    order: 5,
    title: 'Radar 3D (4 Stems A → B)',
    subtitle: 'Espacio vertical (EQ), horizontal (paneo), profundidad y contraste A/B',
    levels: ['I° Medio', 'II° Medio'],
    duaLanes: ['Producción 3D', 'Escucha Ciega A/B'],
    competencies: ['Planos de mezcla', 'Contraste estructural A→B', 'Diagnóstico auditivo'],
    milestones: ['scene_b_customized', 'ab_contrast_toggled', 'blind_test_solved'],
    offlineFile: '05_Radar_3D_4Stems_AB.html',
  },
  {
    id: 'stop-engine',
    order: 6,
    title: 'Soundpainting & Stop-Engine',
    subtitle: '8 tarjetas de señas + Count-In de 2 compases + Drop/Stop (1–4 comp.)',
    levels: ['II° Medio', 'Ensamble Híbrido'],
    duaLanes: ['Carril 4 Dirección / Solista'],
    competencies: ['Dirección por señas', 'Ensamble híbrido', 'Corte y reingreso en tiempo 1'],
    milestones: ['gesture_sequence_directed', 'hybrid_countin_used', 'drop_stop_reentry_hit'],
    offlineFile: '06_Soundpainting_Stop_Engine.html',
  },
  {
    id: 'spotting-abp',
    order: 7,
    title: 'Spotting & Crítica ABP',
    subtitle: 'Marcadores de tiempo, ≥5 decisiones técnicas, Peer Critique y Ética IA',
    levels: ['II° Medio', 'III° Medio', 'IV° Medio'],
    duaLanes: ['Portafolio Profesional ABP'],
    competencies: ['Diseño formal audiovisual', 'Decisiones fundamentadas', 'Ética de IA asistiva'],
    milestones: ['spotting_3_markers', 'decisions_5_logged', 'peer_critique_completed'],
    offlineFile: '07_Spotting_Critica_ABP_IA.html',
  },
] as const;

export function createDefaultRadarScenes(): {
  A: Radar3DStemState[];
  B: Radar3DStemState[];
} {
  return {
    A: [
      { id: 'pulse', label: 'Pulso', pan: 0.0, eqHz: 900, depthReverb: 0.15, gain: 0.72, muted: false },
      { id: 'bass', label: 'Bajo', pan: -0.1, eqHz: 320, depthReverb: 0.1, gain: 0.78, muted: false },
      { id: 'harmony', label: 'Armonía', pan: -0.45, eqHz: 1800, depthReverb: 0.45, gain: 0.62, muted: false },
      { id: 'melody', label: 'Melodía', pan: 0.35, eqHz: 3200, depthReverb: 0.35, gain: 0.7, muted: false },
    ],
    B: [
      { id: 'pulse', label: 'Pulso', pan: 0.0, eqHz: 1200, depthReverb: 0.3, gain: 0.65, muted: false },
      { id: 'bass', label: 'Bajo', pan: 0.0, eqHz: 420, depthReverb: 0.18, gain: 0.85, muted: false },
      { id: 'harmony', label: 'Armonía', pan: 0.55, eqHz: 2600, depthReverb: 0.7, gain: 0.56, muted: false },
      { id: 'melody', label: 'Melodía', pan: -0.25, eqHz: 4200, depthReverb: 0.15, gain: 0.82, muted: false },
    ],
  };
}

function createEmptyModuleRecord(appId: MicroAppId): MicroAppProgressRecord {
  return {
    appId,
    activeSeconds: 0,
    interactionsCount: 0,
    milestonesUnlocked: [],
    masteryPct: 0,
    lastActiveIso: null,
  };
}

export function createInitialPortfolioState(now: Date = new Date()): ProfessionalPortfolioState {
  const modules = {} as Record<MicroAppId, MicroAppProgressRecord>;
  for (const manifest of PORTFOLIO_CATALOG) {
    modules[manifest.id] = createEmptyModuleRecord(manifest.id);
  }
  return {
    schemaVersion: '4.0',
    ownerName: '',
    ownerLevel: 'Multinivel / Portafolio Personal',
    updatedAtIso: now.toISOString(),
    modules,
    radarScenes: createDefaultRadarScenes(),
    spottingMarkers: [],
    technicalDecisions: [],
    peerCritiques: [],
  };
}

const memoryFallback = new Map<string, string>();
const fallbackStore: StorageLike = {
  getItem: (k) => (memoryFallback.has(k) ? (memoryFallback.get(k) ?? null) : null),
  setItem: (k, v) => {
    memoryFallback.set(k, v);
  },
  removeItem: (k) => {
    memoryFallback.delete(k);
  },
};

function resolveStore(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage errors
  }
  return fallbackStore;
}

function normalizePortfolio(parsed: Partial<ProfessionalPortfolioState>): ProfessionalPortfolioState {
  const base = createInitialPortfolioState();
  const nextModules = { ...base.modules };
  if (parsed.modules && typeof parsed.modules === 'object') {
    for (const manifest of PORTFOLIO_CATALOG) {
      const incoming = parsed.modules[manifest.id];
      if (incoming && typeof incoming === 'object') {
        const unlocked = Array.isArray(incoming.milestonesUnlocked)
          ? Array.from(new Set(incoming.milestonesUnlocked.filter((x) => typeof x === 'string')))
          : [];
        const activeSeconds = Math.max(0, Number(incoming.activeSeconds) || 0);
        nextModules[manifest.id] = {
          appId: manifest.id,
          activeSeconds,
          interactionsCount: Math.max(0, Math.round(Number(incoming.interactionsCount) || 0)),
          milestonesUnlocked: unlocked,
          masteryPct: computeModuleMastery(manifest, unlocked, activeSeconds),
          lastActiveIso:
            typeof incoming.lastActiveIso === 'string' ? incoming.lastActiveIso : null,
        };
      }
    }
  }

  return {
    schemaVersion: '4.0',
    ownerName: typeof parsed.ownerName === 'string' ? parsed.ownerName : '',
    ownerLevel:
      typeof parsed.ownerLevel === 'string' && parsed.ownerLevel.trim().length > 0
        ? parsed.ownerLevel
        : base.ownerLevel,
    updatedAtIso:
      typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : base.updatedAtIso,
    modules: nextModules,
    radarScenes:
      parsed.radarScenes &&
      Array.isArray(parsed.radarScenes.A) &&
      Array.isArray(parsed.radarScenes.B)
        ? { A: parsed.radarScenes.A, B: parsed.radarScenes.B }
        : base.radarScenes,
    spottingMarkers: Array.isArray(parsed.spottingMarkers) ? parsed.spottingMarkers : [],
    technicalDecisions: Array.isArray(parsed.technicalDecisions)
      ? parsed.technicalDecisions.filter((d) => typeof d === 'string')
      : [],
    peerCritiques: Array.isArray(parsed.peerCritiques) ? parsed.peerCritiques : [],
  };
}

export function loadPortfolioState(storage?: StorageLike): ProfessionalPortfolioState {
  const store = resolveStore(storage);
  try {
    const raw = store.getItem(PORTFOLIO_STORAGE_KEY);
    if (!raw) return createInitialPortfolioState();
    return normalizePortfolio(JSON.parse(raw) as Partial<ProfessionalPortfolioState>);
  } catch {
    return createInitialPortfolioState();
  }
}

export function savePortfolioState(
  state: ProfessionalPortfolioState,
  storage?: StorageLike
): void {
  const store = resolveStore(storage);
  try {
    store.setItem(PORTFOLIO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function computeModuleMastery(
  manifest: MicroAppManifest,
  milestonesUnlocked: readonly string[],
  activeSeconds: number
): number {
  const totalTarget = Math.max(1, manifest.milestones.length);
  const milestoneRatio = Math.min(1, milestonesUnlocked.length / totalTarget);
  const practiceRatio = Math.min(1, activeSeconds / 180); // 3 min activos = 100% del componente tiempo
  const score = milestoneRatio * 80 + practiceRatio * 20;
  return Math.round(Math.min(100, score));
}

export function recordMicroAppMilestone(
  state: ProfessionalPortfolioState,
  appId: MicroAppId,
  milestoneId?: string,
  addedSeconds = 0,
  now: Date = new Date()
): ProfessionalPortfolioState {
  const manifest = PORTFOLIO_CATALOG.find((m) => m.id === appId);
  if (!manifest) return state;

  const current = state.modules[appId] ?? createEmptyModuleRecord(appId);
  const milestonesSet = new Set(current.milestonesUnlocked);
  if (milestoneId && milestoneId.trim().length > 0) {
    milestonesSet.add(milestoneId.trim());
  }
  const unlocked = Array.from(milestonesSet);
  const activeSeconds = Math.max(0, current.activeSeconds + Math.max(0, addedSeconds));
  const updatedIso = now.toISOString();

  return {
    ...state,
    updatedAtIso: updatedIso,
    modules: {
      ...state.modules,
      [appId]: {
        appId,
        activeSeconds: Math.round(activeSeconds * 10) / 10,
        interactionsCount: current.interactionsCount + 1,
        milestonesUnlocked: unlocked,
        masteryPct: computeModuleMastery(manifest, unlocked, activeSeconds),
        lastActiveIso: updatedIso,
      },
    },
  };
}

export function computeOverallPortfolioSummary(
  state: ProfessionalPortfolioState
): PortfolioOverallSummary {
  let totalSec = 0;
  let modulesStarted = 0;
  let totalMilestonesUnlocked = 0;
  let totalMilestonesTarget = 0;
  let masterySum = 0;

  for (const manifest of PORTFOLIO_CATALOG) {
    const rec = state.modules[manifest.id] ?? createEmptyModuleRecord(manifest.id);
    totalSec += rec.activeSeconds;
    if (rec.interactionsCount > 0 || rec.activeSeconds > 0 || rec.milestonesUnlocked.length > 0) {
      modulesStarted += 1;
    }
    totalMilestonesUnlocked += rec.milestonesUnlocked.length;
    totalMilestonesTarget += manifest.milestones.length;
    masterySum += rec.masteryPct;
  }

  return {
    totalActiveMinutes: Math.round((totalSec / 60) * 10) / 10,
    modulesStarted,
    totalModules: PORTFOLIO_CATALOG.length,
    totalMilestonesUnlocked,
    totalMilestonesTarget,
    overallProgressPct: Math.round(masterySum / PORTFOLIO_CATALOG.length),
  };
}

export function exportPortfolioJSON(state: ProfessionalPortfolioState): string {
  return JSON.stringify(
    {
      ...state,
      summary: computeOverallPortfolioSummary(state),
    },
    null,
    2
  );
}

export function importPortfolioJSON(raw: string): ProfessionalPortfolioState {
  const parsed = JSON.parse(raw) as Partial<ProfessionalPortfolioState>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('El archivo de portafolio JSON no tiene un formato válido.');
  }
  return normalizePortfolio(parsed);
}

export function exportPortfolioMarkdown(state: ProfessionalPortfolioState): string {
  const summary = computeOverallPortfolioSummary(state);
  const lines: string[] = [
    '# Portafolio Musical Profesional — RhythmAcademy v4.0.0',
    '',
    `- **Titular:** ${state.ownerName || 'Sin nombre asignado'}`,
    `- **Nivel / Etapa:** ${state.ownerLevel}`,
    `- **Actualizado:** ${state.updatedAtIso}`,
    `- **Avance Global (basado en app):** ${summary.overallProgressPct}%`,
    `- **Módulos iniciados:** ${summary.modulesStarted}/${summary.totalModules}`,
    `- **Hitos técnicos desbloqueados:** ${summary.totalMilestonesUnlocked}/${summary.totalMilestonesTarget}`,
    `- **Tiempo efectivo acumulado:** ${summary.totalActiveMinutes} min`,
    '',
    '## Progreso por Micro-App',
    '',
    '| # | Módulo | Niveles | Avance | Hitos | Minutos |',
    '| :-: | :--- | :--- | :-: | :-: | :-: |',
  ];

  for (const manifest of PORTFOLIO_CATALOG) {
    const rec = state.modules[manifest.id] ?? createEmptyModuleRecord(manifest.id);
    lines.push(
      `| ${manifest.order} | ${manifest.title} | ${manifest.levels.join(', ')} | ${rec.masteryPct}% | ${rec.milestonesUnlocked.length}/${manifest.milestones.length} | ${(rec.activeSeconds / 60).toFixed(1)} |`
    );
  }

  lines.push('', '## Decisiones Técnico-Estéticas', '');
  if (state.technicalDecisions.length === 0) {
    lines.push('_Sin decisiones registradas aún._');
  } else {
    state.technicalDecisions.forEach((d, idx) => {
      lines.push(`${idx + 1}. ${d}`);
    });
  }

  lines.push('', '## Mapa de Spotting Audiovisual', '');
  if (state.spottingMarkers.length === 0) {
    lines.push('_Sin marcadores registrados aún._');
  } else {
    for (const m of state.spottingMarkers) {
      lines.push(`- **${m.timestampSec.toFixed(1)} s** [${m.section}]: ${m.cueNote}`);
    }
  }

  lines.push('', '## Peer Critique y Declaración Ética de IA', '');
  if (state.peerCritiques.length === 0) {
    lines.push('_Sin entradas registradas aún._');
  } else {
    for (const pc of state.peerCritiques) {
      lines.push(`### ${pc.projectTitle} (${pc.author})`);
      lines.push(`- **Acierto técnico:** ${pc.technicalStrength}`);
      lines.push(`- **Pregunta abierta:** ${pc.openQuestion}`);
      lines.push(`- **Sugerencia accionable:** ${pc.actionableSuggestion}`);
      lines.push(
        `- **Uso ético de IA:** ${pc.aiEthicsMode === 'none' ? 'Sin IA' : `IA asistiva declarada (${pc.aiToolsDeclared || 'herramientas de análisis/stems'})`}`
      );
      lines.push('');
    }
  }

  return lines.join('\n');
}
