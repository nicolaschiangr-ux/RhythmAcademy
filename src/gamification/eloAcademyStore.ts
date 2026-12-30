import type { StorageLike } from '../classroom/storage';
import type {
  AcademyCourse,
  AcademyGamificationState,
  AcademyMissionNode,
  AchievementProgressView,
  EloDomainAxis,
  EloLeagueInfo,
  MissionCompletionOutcome,
} from '../contracts/v4GamificationTypes';
import type { ProfessionalPortfolioState } from '../contracts/v4PortfolioTypes';
import type { PracticeStreakPayload } from '../contracts/v4StudioTypes';
import { computeOverallPortfolioSummary } from '../portfolio/portfolioStore';
import { getLocalDateKey } from '../studio/practiceStreaks';

export const GAMIFICATION_STORAGE_KEY = 'rhythm_academy_gamification_v4';

export const ELO_DOMAIN_LABELS: Record<EloDomainAxis, string> = {
  rhythm: 'Ritmo',
  intonation: 'Afinación',
  ear_harmony: 'Oído',
  space_timbre: 'Espacio 3D',
  creation: 'Creación',
};

const LEAGUE_TIERS: Array<{ id: EloLeagueInfo['id']; title: string; min: number; color: string }> = [
  { id: 'bronce', title: 'Bronce Acústico', min: 0, color: '#b45309' },
  { id: 'plata', title: 'Plata Rítmica', min: 1100, color: '#64748b' },
  { id: 'oro', title: 'Oro Armónico', min: 1250, color: '#ca8a04' },
  { id: 'platino', title: 'Platino Polirrítmico', min: 1450, color: '#0284c7' },
  { id: 'diamante', title: 'Diamante Sinfónico', min: 1700, color: '#6d28d9' },
  { id: 'maestro', title: 'Maestro Concertista', min: 1950, color: '#111111' },
];

export const ACADEMY_COURSES: readonly AcademyCourse[] = [
  {
    id: 'course_1_pulso',
    order: 1,
    code: 'C1',
    title: 'Fundamentos del Pulso y Polirritmia 3:2',
    levelTag: '7° Básico',
    description: 'Estabilidad del pulso interno, contraste binario/ternario y lectura bimanual.',
    accentColor: '#1d4ed8',
    nodes: [
      {
        id: 'c1_n1',
        courseId: 'course_1_pulso',
        order: 1,
        title: 'Pulso Base 4/4',
        subtitle: 'Negras y corcheas (L1_01)',
        icon: 'metro',
        domain: 'rhythm',
        challengeElo: 1020,
        xpReward: 40,
        target: { workspace: 'score', scoreId: 'curr:L1_01_pulso_negras_corcheas.musicxml', minScore: 70, goalHint: 'Alcanza ≥70% en L1_01 (A Tempo)' },
      },
      {
        id: 'c1_n2',
        courseId: 'course_1_pulso',
        order: 2,
        title: 'Preserve 8th & Gap',
        subtitle: 'PulsoLab binario / ternario',
        icon: 'wave',
        domain: 'rhythm',
        challengeElo: 1080,
        xpReward: 45,
        target: { workspace: 'portfolio', microAppId: 'pulsolab-3-2', requiredMilestone: 'gap_click_practiced', goalHint: 'Activa Bar Silencing o Random Silence en PulsoLab' },
      },
      {
        id: 'c1_n3',
        courseId: 'course_1_pulso',
        order: 3,
        title: 'Polirritmia 3:2',
        subtitle: 'Independencia 2 manos (L4_01)',
        icon: 'metro',
        domain: 'rhythm',
        challengeElo: 1180,
        xpReward: 65,
        target: { workspace: 'score', scoreId: 'curr:L4_01_polirritmia_dos_manos.musicxml', minScore: 70, goalHint: 'Ejecuta 2 voces (F / J) alcanzando ≥70%' },
      },
      {
        id: 'c1_n4',
        courseId: 'course_1_pulso',
        order: 4,
        title: 'Prueba de Fuego',
        subtitle: 'L1_01 con Mute Bars 2+2',
        icon: 'rings',
        domain: 'rhythm',
        challengeElo: 1240,
        xpReward: 80,
        target: { workspace: 'score', scoreId: 'curr:L1_01_pulso_negras_corcheas.musicxml', minScore: 75, mutePreset: '2_2', goalHint: 'Sostén el pulso durante 2 compases en silencio' },
      },
    ],
  },
  {
    id: 'course_2_diatonica',
    order: 2,
    code: 'C2',
    title: 'Lectura Diatónica, Síncopa y Metalófono DUA',
    levelTag: '8° Básico',
    description: 'Semitonos naturales, solfeo en Do Mayor, síncopa y progresión I–V–vi–IV.',
    accentColor: '#15803d',
    nodes: [
      {
        id: 'c2_n1',
        courseId: 'course_2_diatonica',
        order: 1,
        title: 'Semitonos Naturales',
        subtitle: 'Metalófono 25 placas (Mi–Fa / Si–Do)',
        icon: 'pipe',
        domain: 'ear_harmony',
        challengeElo: 1080,
        xpReward: 40,
        target: { workspace: 'portfolio', microAppId: 'metalofono-25', requiredMilestone: 'natural_semitones_explored', goalHint: 'Resalta y explora semitonos naturales en el Metalófono' },
      },
      {
        id: 'c2_n2',
        courseId: 'course_2_diatonica',
        order: 2,
        title: 'Solfeo Do Mayor',
        subtitle: 'Lectura melódica (L_MEL_01)',
        icon: 'staff',
        domain: 'intonation',
        challengeElo: 1150,
        xpReward: 55,
        target: { workspace: 'score', scoreId: 'curr:L_MEL_01_solfeo_do_mayor.musicxml', minScore: 70, melodic: true, goalHint: 'Completa el solfeo con ≥70%' },
      },
      {
        id: 'c2_n3',
        courseId: 'course_2_diatonica',
        order: 3,
        title: 'Síncopa y D.C. al Fine',
        subtitle: 'Navegación estructural (L2_01)',
        icon: 'metro',
        domain: 'rhythm',
        challengeElo: 1220,
        xpReward: 65,
        target: { workspace: 'score', scoreId: 'curr:L2_01_sincopa_ligaduras_dc.musicxml', minScore: 70, goalHint: 'Supera L2_01 con ≥70%' },
      },
      {
        id: 'c2_n4',
        courseId: 'course_2_diatonica',
        order: 4,
        title: 'Rueda I–V–vi–IV',
        subtitle: 'Tríadas y bicordios DUA',
        icon: 'harmonic',
        domain: 'ear_harmony',
        challengeElo: 1260,
        xpReward: 75,
        target: { workspace: 'portfolio', microAppId: 'metalofono-25', requiredMilestone: 'progression_1564_completed', goalHint: 'Reproduce los 4 acordes C–G–Am–F en el Metalófono' },
      },
    ],
  },
  {
    id: 'course_3_te_acustico',
    order: 3,
    code: 'C3',
    title: 'Intonación Pura, Cuerdas y Espectro TE',
    levelTag: 'Núcleo TE',
    description: 'Dominio microtonal (±0.1c), Temperamento Justo, cuerdas orquestales y análisis espectral.',
    accentColor: '#0284c7',
    nodes: [
      {
        id: 'c3_n1',
        courseId: 'course_3_te_acustico',
        order: 1,
        title: 'Centro de Tono ±5c',
        subtitle: 'Target Wheel & Drone pedal',
        icon: 'target',
        domain: 'intonation',
        challengeElo: 1180,
        xpReward: 55,
        target: { workspace: 'studio', studioTab: 'tuner', goalHint: 'Activa el afinador o drone y sostén estabilidad tonal' },
      },
      {
        id: 'c3_n2',
        courseId: 'course_3_te_acustico',
        order: 2,
        title: 'Temperamento Justo',
        subtitle: 'P5 +2c · M3 −14c · m3 +16c',
        icon: 'domes',
        domain: 'intonation',
        challengeElo: 1290,
        xpReward: 70,
        target: { workspace: 'studio', studioTab: 'tuner', goalHint: 'Cambia el afinador a Temperamento Justo' },
      },
      {
        id: 'c3_n3',
        courseId: 'course_3_te_acustico',
        order: 3,
        title: 'Cuerdas Orquestales',
        subtitle: 'Quintas puras desde LA (A)',
        icon: 'strings',
        domain: 'intonation',
        challengeElo: 1320,
        xpReward: 70,
        target: { workspace: 'studio', studioTab: 'strings', goalHint: 'Explora y comprueba cuerdas al aire en Cuerdas TE' },
      },
      {
        id: 'c3_n4',
        courseId: 'course_3_te_acustico',
        order: 4,
        title: 'Espectro & 8 Parciales',
        subtitle: 'Dominancia 1er parcial + Freeze A/B',
        icon: 'spectral',
        domain: 'space_timbre',
        challengeElo: 1380,
        xpReward: 85,
        target: { workspace: 'studio', studioTab: 'spectral', goalHint: 'Revisa el espectro 0–10 kHz y usa Freeze comparativo' },
      },
    ],
  },
  {
    id: 'course_4_armonia_3d',
    order: 4,
    code: 'C4',
    title: 'Armonía Funcional y Espacio 3D',
    levelTag: 'I° Medio',
    description: 'Funciones T–SD–D, lectura formal de Charts y escucha espacial en 4 stems.',
    accentColor: '#6d28d9',
    nodes: [
      {
        id: 'c4_n1',
        courseId: 'course_4_armonia_3d',
        order: 1,
        title: 'Funciones T–SD–D',
        subtitle: 'Entrenador auditivo sin estrés',
        icon: 'pipe',
        domain: 'ear_harmony',
        challengeElo: 1220,
        xpReward: 55,
        target: { workspace: 'portfolio', microAppId: 'oido-funcional', requiredMilestone: 'cadence_3_correct', goalHint: 'Logra una racha de 3 cadencias correctas' },
      },
      {
        id: 'c4_n2',
        courseId: 'course_4_armonia_3d',
        order: 2,
        title: 'Navegación de Charts',
        subtitle: 'Intro → A → B → Drop → Coda',
        icon: 'staff',
        domain: 'ear_harmony',
        challengeElo: 1260,
        xpReward: 55,
        target: { workspace: 'portfolio', microAppId: 'oido-funcional', requiredMilestone: 'chart_navigation_completed', goalHint: 'Recorre las secciones formales del Chart' },
      },
      {
        id: 'c4_n3',
        courseId: 'course_4_armonia_3d',
        order: 3,
        title: 'Contraste 3D A → B',
        subtitle: 'EQ vertical, paneo y profundidad',
        icon: 'harmonic',
        domain: 'space_timbre',
        challengeElo: 1350,
        xpReward: 75,
        target: { workspace: 'portfolio', microAppId: 'radar-3d', requiredMilestone: 'scene_b_customized', goalHint: 'Personaliza la Escena B en Radar 3D' },
      },
      {
        id: 'c4_n4',
        courseId: 'course_4_armonia_3d',
        order: 4,
        title: 'Diagnóstico Ciego A/B',
        subtitle: 'Detección auditiva de eje alterado',
        icon: 'spectral',
        domain: 'space_timbre',
        challengeElo: 1440,
        xpReward: 90,
        target: { workspace: 'portfolio', microAppId: 'radar-3d', requiredMilestone: 'blind_test_solved', goalHint: 'Acierta el stem alterado en el reto ciego' },
      },
    ],
  },
  {
    id: 'course_5_expresion',
    order: 5,
    code: 'C5',
    title: 'Expresión, Soundpainting y Métricas Mixtas',
    levelTag: 'II° Medio',
    description: 'Dinámicas reales, articulaciones (Gate Ratio), dirección por señas y compases aditivos.',
    accentColor: '#b45309',
    nodes: [
      {
        id: 'c5_n1',
        courseId: 'course_5_expresion',
        order: 1,
        title: 'Articulación y Dinámica',
        subtitle: 'Reguladores y Gate Ratio (L3_01)',
        icon: 'domes',
        domain: 'intonation',
        challengeElo: 1340,
        xpReward: 70,
        target: { workspace: 'score', scoreId: 'curr:L3_01_dinamicas_articulaciones.musicxml', minScore: 70, goalHint: 'Controla staccato/tenuto/crescendo en L3_01' },
      },
      {
        id: 'c5_n2',
        courseId: 'course_5_expresion',
        order: 2,
        title: 'Dirección por Señas',
        subtitle: 'Tablero Soundpainting (8 tarjetas)',
        icon: 'academy',
        domain: 'creation',
        challengeElo: 1360,
        xpReward: 65,
        target: { workspace: 'portfolio', microAppId: 'stop-engine', requiredMilestone: 'gesture_sequence_directed', goalHint: 'Dirige una secuencia en el tablero Soundpainting' },
      },
      {
        id: 'c5_n3',
        courseId: 'course_5_expresion',
        order: 3,
        title: 'Drop / Stop Tiempo 1',
        subtitle: 'Reingreso exacto tras silencio',
        icon: 'metro',
        domain: 'rhythm',
        challengeElo: 1460,
        xpReward: 85,
        target: { workspace: 'portfolio', microAppId: 'stop-engine', requiredMilestone: 'drop_stop_reentry_hit', goalHint: 'Reingresa con desvío ≤150 ms tras el Stop' },
      },
      {
        id: 'c5_n4',
        courseId: 'course_5_expresion',
        order: 4,
        title: 'Métricas 5/8 y 7/8',
        subtitle: 'Agrupación aditiva + tempo (L5_01)',
        icon: 'wave',
        domain: 'rhythm',
        challengeElo: 1580,
        xpReward: 100,
        target: { workspace: 'score', scoreId: 'curr:L5_01_metricas_irregulares.musicxml', minScore: 70, goalHint: 'Supera L5_01 con ≥70%' },
      },
    ],
  },
  {
    id: 'course_6_maestria',
    order: 6,
    code: 'C6',
    title: 'Creación AEC, Spotting ABP y Maestría',
    levelTag: 'III°–IV° Medio',
    description: 'Síntesis profesional: generación de ejercicios AEC, diseño formal y crítica ética.',
    accentColor: '#111111',
    nodes: [
      {
        id: 'c6_n1',
        courseId: 'course_6_maestria',
        order: 1,
        title: 'Estudio Propio AEC',
        subtitle: 'Generar MusicXML y abrir en Verovio',
        icon: 'staff',
        domain: 'creation',
        challengeElo: 1420,
        xpReward: 80,
        target: { workspace: 'studio', studioTab: 'aec', goalHint: 'Genera un ejercicio (escala/intervalo/lip slur) y envíalo a Partitura' },
      },
      {
        id: 'c6_n2',
        courseId: 'course_6_maestria',
        order: 2,
        title: 'Spotting Audiovisual',
        subtitle: 'Mapa de ≥3 marcadores temporales',
        icon: 'spectral',
        domain: 'creation',
        challengeElo: 1480,
        xpReward: 80,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'spotting_3_markers', goalHint: 'Registra ≥3 marcadores con el cronómetro de audio' },
      },
      {
        id: 'c6_n3',
        courseId: 'course_6_maestria',
        order: 3,
        title: '5 Decisiones Técnicas',
        subtitle: 'Defensa estético-formal del arreglo',
        icon: 'harmonic',
        domain: 'space_timbre',
        challengeElo: 1540,
        xpReward: 90,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'decisions_5_logged', goalHint: 'Documenta ≥5 decisiones técnico-estéticas' },
      },
      {
        id: 'c6_n4',
        courseId: 'course_6_maestria',
        order: 4,
        title: 'Peer Critique + Ética IA',
        subtitle: 'Dossier final de portafolio',
        icon: 'rings',
        domain: 'creation',
        challengeElo: 1620,
        xpReward: 120,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'peer_critique_completed', goalHint: 'Guarda una revisión estructurada con Declaración Ética de IA' },
      },
    ],
  },
] as const;

export function findMissionById(nodeId: string): AcademyMissionNode | null {
  for (const course of ACADEMY_COURSES) {
    const found = course.nodes.find((n) => n.id === nodeId);
    if (found) return found;
  }
  return null;
}

export function getEloLeague(elo: number): EloLeagueInfo {
  const safeElo = Math.max(400, Math.round(elo));
  let idx = 0;
  for (let i = 0; i < LEAGUE_TIERS.length; i++) {
    if (safeElo >= LEAGUE_TIERS[i].min) idx = i;
  }
  const current = LEAGUE_TIERS[idx];
  const next = LEAGUE_TIERS[idx + 1] ?? null;
  const minElo = current.min;
  const nextMinElo = next ? next.min : null;
  const progressToNextPct = next
    ? Math.max(0, Math.min(100, Math.round(((safeElo - minElo) / (next.min - minElo)) * 100)))
    : 100;

  return {
    id: current.id,
    title: current.title,
    minElo,
    nextMinElo,
    progressToNextPct,
    color: current.color,
  };
}

/**
 * Fórmula ELO real adaptada a práctica deliberada musical.
 */
export function computeEloMatchUpdate(
  playerElo: number,
  challengeElo: number,
  scorePct0To100: number,
  matchesPlayed: number
): { nextElo: number; delta: number; expected: number } {
  const s = Math.max(0, Math.min(1, scorePct0To100 / 100));
  const expected = 1 / (1 + Math.pow(10, (challengeElo - playerElo) / 400));
  const k = matchesPlayed < 10 ? 32 : matchesPlayed < 30 ? 24 : 16;
  let delta = Math.round(k * (s - expected));
  if (scorePct0To100 >= 85 && delta < 2) {
    delta = 2;
  }
  const nextElo = Math.max(600, Math.min(2800, Math.round(playerElo + delta)));
  return { nextElo, delta: nextElo - Math.round(playerElo), expected };
}

export function createInitialGamificationState(): AcademyGamificationState {
  const baseElo = 1000;
  return {
    schemaVersion: '4.1',
    totalXp: 0,
    level: 1,
    globalElo: baseElo,
    domainElo: {
      rhythm: baseElo,
      intonation: baseElo,
      ear_harmony: baseElo,
      space_timbre: baseElo,
      creation: baseElo,
    },
    matchesPlayed: 0,
    eloHistory: [
      {
        timestampIso: new Date().toISOString(),
        globalElo: baseElo,
        delta: 0,
        domain: 'rhythm',
        label: 'Inicio',
      },
    ],
    streakFreezes: 1,
    weeklyActivityDays: [],
    nodeProgress: {},
    bestTapSdMs: null,
    bestInTuneSustainSec: 0,
    aecExercisesGenerated: 0,
    stringTunerChecks: 0,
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
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // fallback
  }
  return fallbackStore;
}

export function loadGamificationState(storage?: StorageLike): AcademyGamificationState {
  const store = resolveStore(storage);
  try {
    const raw = store.getItem(GAMIFICATION_STORAGE_KEY);
    if (!raw) return createInitialGamificationState();
    const parsed = JSON.parse(raw) as Partial<AcademyGamificationState>;
    const base = createInitialGamificationState();
    return {
      ...base,
      ...parsed,
      domainElo: { ...base.domainElo, ...(parsed.domainElo ?? {}) },
      eloHistory: Array.isArray(parsed.eloHistory) && parsed.eloHistory.length > 0 ? parsed.eloHistory : base.eloHistory,
      weeklyActivityDays: Array.isArray(parsed.weeklyActivityDays) ? parsed.weeklyActivityDays : [],
      nodeProgress: parsed.nodeProgress && typeof parsed.nodeProgress === 'object' ? parsed.nodeProgress : {},
    };
  } catch {
    return createInitialGamificationState();
  }
}

export function saveGamificationState(
  state: AcademyGamificationState,
  storage?: StorageLike
): void {
  const store = resolveStore(storage);
  try {
    store.setItem(GAMIFICATION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function crownsForScorePct(scorePct: number): 0 | 1 | 2 | 3 {
  if (scorePct >= 95) return 3;
  if (scorePct >= 85) return 2;
  if (scorePct >= 70) return 1;
  return 0;
}

export function computeGlobalEloFromDomains(domainElo: Record<EloDomainAxis, number>): number {
  const vals = Object.values(domainElo);
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export function recordMissionOrPerformanceResult(
  state: AcademyGamificationState,
  params: {
    nodeId?: string;
    domain: EloDomainAxis;
    challengeElo: number;
    scorePct: number;
    label: string;
    streakDays?: number;
    xpBase?: number;
    now?: Date;
  }
): MissionCompletionOutcome {
  const now = params.now ?? new Date();
  const prevLeague = getEloLeague(state.globalElo);
  const currentDomainElo = state.domainElo[params.domain] ?? 1000;
  const { nextElo: nextDomainElo } = computeEloMatchUpdate(
    currentDomainElo,
    params.challengeElo,
    params.scorePct,
    state.matchesPlayed
  );

  const nextDomainMap: Record<EloDomainAxis, number> = {
    ...state.domainElo,
    [params.domain]: nextDomainElo,
  };
  const nextGlobalElo = computeGlobalEloFromDomains(nextDomainMap);
  const globalDelta = nextGlobalElo - state.globalElo;

  const streakBonus = Math.min(35, (params.streakDays ?? 0) * 5);
  const xpGained = Math.max(
    10,
    Math.round((params.xpBase ?? 45) * (0.4 + Math.min(1, params.scorePct / 100) * 0.8) + streakBonus)
  );
  const nextXp = state.totalXp + xpGained;
  const nextLevel = Math.floor(Math.sqrt(nextXp / 65)) + 1;

  const earnedCrowns = crownsForScorePct(params.scorePct);
  const nextNodeProgress = { ...state.nodeProgress };
  let newCrowns: 0 | 1 | 2 | 3 = 0;

  if (params.nodeId) {
    const prevNode = nextNodeProgress[params.nodeId] ?? {
      nodeId: params.nodeId,
      crowns: 0 as const,
      bestScorePct: 0,
      completions: 0,
      lastCompletedIso: null,
    };
    newCrowns = Math.max(prevNode.crowns, earnedCrowns) as 0 | 1 | 2 | 3;
    nextNodeProgress[params.nodeId] = {
      nodeId: params.nodeId,
      crowns: newCrowns,
      bestScorePct: Math.max(prevNode.bestScorePct, Math.round(params.scorePct)),
      completions: prevNode.completions + 1,
      lastCompletedIso: now.toISOString(),
    };
  }

  const todayKey = getLocalDateKey(now);
  const weeklySet = new Set(state.weeklyActivityDays);
  weeklySet.add(todayKey);

  // Reward 1 Streak Freeze every 5 completed matches (max 3 held)
  const nextMatches = state.matchesPlayed + 1;
  const nextFreezes =
    nextMatches % 5 === 0 ? Math.min(3, state.streakFreezes + 1) : state.streakFreezes;

  const nextState: AcademyGamificationState = {
    ...state,
    totalXp: nextXp,
    level: nextLevel,
    globalElo: nextGlobalElo,
    domainElo: nextDomainMap,
    matchesPlayed: nextMatches,
    eloHistory: [
      ...state.eloHistory.slice(-29),
      {
        timestampIso: now.toISOString(),
        globalElo: nextGlobalElo,
        delta: globalDelta,
        domain: params.domain,
        label: params.label,
      },
    ],
    streakFreezes: nextFreezes,
    weeklyActivityDays: Array.from(weeklySet).slice(-14),
    nodeProgress: nextNodeProgress,
  };

  const newLeague = getEloLeague(nextGlobalElo);

  return {
    state: nextState,
    eloDelta: globalDelta,
    xpGained,
    newCrowns: earnedCrowns > 0 ? earnedCrowns : newCrowns,
    previousLeague: prevLeague,
    newLeague,
    rankedUp: newLeague.minElo > prevLeague.minElo,
  };
}

export function getRecommendedMission(state: AcademyGamificationState): AcademyMissionNode {
  for (const course of ACADEMY_COURSES) {
    for (const node of course.nodes) {
      const prog = state.nodeProgress[node.id];
      if (!prog || prog.crowns < 1) return node;
    }
  }
  return ACADEMY_COURSES[0].nodes[0];
}

function makeAch(
  id: string,
  title: string,
  description: string,
  category: AchievementProgressView['category'],
  current: number,
  target: number,
  unit = ''
): AchievementProgressView {
  const safeTarget = Math.max(1, target);
  const clamped = Math.max(0, Math.min(current, safeTarget));
  const pct = Math.round((clamped / safeTarget) * 100);
  return {
    id,
    title,
    description,
    category,
    progressPct: pct,
    unlocked: current >= safeTarget,
    currentValueLabel: `${Math.round(current * 10) / 10}${unit}`,
    targetValueLabel: `${target}${unit}`,
  };
}

/**
 * Evalúa el progreso exacto (%) de los 18 Logros de la Academia.
 */
export function evaluateAchievements(
  gam: AcademyGamificationState,
  streak: PracticeStreakPayload,
  portfolio: ProfessionalPortfolioState
): AchievementProgressView[] {
  const pSummary = computeOverallPortfolioSummary(portfolio);
  const totalCrowns = Object.values(gam.nodeProgress).reduce((acc, n) => acc + n.crowns, 0);
  const coursesWithAllNodes = ACADEMY_COURSES.filter((c) =>
    c.nodes.every((n) => (gam.nodeProgress[n.id]?.crowns ?? 0) >= 1)
  ).length;
  const maxCrownNodes = Object.values(gam.nodeProgress).filter((n) => n.crowns === 3).length;

  return [
    // Racha & Disciplina (4)
    makeAch('streak_1', 'Primer Paso', 'Inicia tu primera sesión diaria de práctica.', 'racha', streak.current_streak_days, 1, ' d'),
    makeAch('streak_3', 'Constancia 3 Días', 'Mantén una racha activa de 3 días.', 'racha', streak.best_streak_days, 3, ' d'),
    makeAch('streak_7', 'Semana Perfecta', 'Alcanza 7 días consecutivos de práctica.', 'racha', streak.best_streak_days, 7, ' d'),
    makeAch('goal_ring', 'Anillo Dorado', 'Completa el 100% de tu meta diaria de práctica.', 'racha', streak.rings_completion_percentage.practice_time, 100, '%'),

    // Precisión Rítmica (4)
    makeAch('matches_3', 'Pulso en Marcha', 'Completa 3 evaluaciones o misiones.', 'ritmo', gam.matchesPlayed, 3),
    makeAch('matches_10', 'Disciplina de Metrónomo', 'Completa 10 evaluaciones o misiones.', 'ritmo', gam.matchesPlayed, 10),
    makeAch('elo_1100', 'Liga Plata Rítmica', 'Supera los 1100 puntos de ELO Global.', 'ritmo', gam.globalElo, 1100, ' ELO'),
    makeAch('elo_1250', 'Liga Oro Armónico', 'Supera los 1250 puntos de ELO Global.', 'ritmo', gam.globalElo, 1250, ' ELO'),

    // Oído & Afinación (4)
    makeAch('sustain_3s', 'Columna Estable', 'Sostén una nota afinada por ≥3 segundos.', 'afinacion', gam.bestInTuneSustainSec, 3, ' s'),
    makeAch('strings_check', 'Lutier Digital', 'Comprueba cuerdas al aire en el módulo Cuerdas TE.', 'afinacion', gam.stringTunerChecks, 1),
    makeAch('ear_3', 'Oído Funcional', 'Consigue 3 aciertos seguidos T–SD–D.', 'afinacion', portfolio.modules['oido-funcional']?.milestonesUnlocked.includes('cadence_3_correct') ? 3 : 0, 3),
    makeAch('metal_1564', 'Piso Cromático DUA', 'Completa la rueda I–V–vi–IV en el Metalófono 25.', 'afinacion', portfolio.modules['metalofono-25']?.milestonesUnlocked.includes('progression_1564_completed') ? 4 : 0, 4),

    // Espacio & Timbre (3)
    makeAch('radar_ab', 'Arquitecto 3D', 'Resuelve el reto auditivo ciego en Radar 3D.', 'espacio', portfolio.modules['radar-3d']?.milestonesUnlocked.includes('blind_test_solved') ? 1 : 0, 1),
    makeAch('aec_gen', 'Compositor AEC', 'Genera un ejercicio propio MusicXML con el AEC.', 'espacio', gam.aecExercisesGenerated, 1),
    makeAch('stop_hit', 'Director de Cortes', 'Reingresa con precisión tras Drop/Stop.', 'espacio', portfolio.modules['stop-engine']?.milestonesUnlocked.includes('drop_stop_reentry_hit') ? 1 : 0, 1),

    // Portafolio Maestro (3)
    makeAch('crowns_12', 'Doce Coronas', 'Acumula 12 coronas en el árbol de cursos.', 'portafolio', totalCrowns, 12),
    makeAch('courses_2', 'Doble Dominio', 'Completa todos los nodos de 2 cursos guiados.', 'portafolio', coursesWithAllNodes, 2),
    makeAch('portfolio_50', 'Portafolio Profesional', 'Alcanza 50% de avance global o 5 hitos en Portafolio.', 'portafolio', Math.max(pSummary.overallProgressPct, maxCrownNodes * 20), 50, '%'),
  ];
}
