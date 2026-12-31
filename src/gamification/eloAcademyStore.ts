import type { StorageLike } from '../classroom/storage';
import type {
  AcademyCourse,
  AcademyGamificationState,
  AcademyMissionNode,
  AchievementProgressView,
  CurriculumStage2027,
  EloDomainAxis,
  EloLeagueInfo,
  EvaluatedCompetency2027,
  LegacyEloDomainAxis,
  MissionCompletionOutcome,
  TrainingModeConfig2027,
} from '../contracts/v4GamificationTypes';
import type { ProfessionalPortfolioState } from '../contracts/v4PortfolioTypes';
import type { PracticeStreakPayload } from '../contracts/v4StudioTypes';
import { computeOverallPortfolioSummary } from '../portfolio/portfolioStore';
import { getLocalDateKey } from '../studio/practiceStreaks';

export const GAMIFICATION_STORAGE_KEY = 'rhythm_academy_gamification_v4';

export const ELO_DOMAIN_ORDER: readonly EloDomainAxis[] = [
  'pulse',
  'subdivision',
  'articulation',
  'dynamics',
  'intonation',
  'polyphony',
  'sight_reading',
] as const;

export const ELO_DOMAIN_LABELS: Record<EloDomainAxis, string> = {
  pulse: 'Pulso',
  subdivision: 'Subdivisión',
  articulation: 'Articulación',
  dynamics: 'Dinámica',
  intonation: 'Afinación',
  polyphony: 'Polifonía',
  sight_reading: 'Lectura / Chart',
};

export const COMPETENCY_2027_LABELS: Record<EvaluatedCompetency2027, string> = {
  rhythmic_pulse_precision: 'Precisión rítmica y pulso',
  melodic_pitch_precision: 'Precisión melódica y afinación',
  score_chart_fluency: 'Lectura y fluidez desde partitura / Chart',
  listening_balance_dynamics: 'Escucha, balance y dinámica',
  written_code_application: 'Aplicación del código escrito',
};

/**
 * Explicit mapping from the 7 orthogonal Elo axes to the 5 classroom competencies
 * of the Plan Maestro de Educación Musical 2027 (SSOT).
 */
export const COMPETENCY_2027_MAPPING: Record<EloDomainAxis, EvaluatedCompetency2027> = {
  pulse: 'rhythmic_pulse_precision',
  subdivision: 'rhythmic_pulse_precision',
  intonation: 'melodic_pitch_precision',
  sight_reading: 'score_chart_fluency',
  polyphony: 'score_chart_fluency',
  dynamics: 'listening_balance_dynamics',
  articulation: 'written_code_application',
};

export const DEFAULT_TRAINING_MODE_CONFIG_2027: TrainingModeConfig2027 = {
  perceptionComprehensionTimed: false,
  instrumentFloor: 'metallophone_25_chromatic',
  duaTracks: 4,
  optInChileanGradeScale: {
    min: 2.0,
    max: 7.0,
    passThreshold: 0.6,
    rounding: 'ROUND_HALF_UP',
  },
};

/**
 * Vertical curriculum progression aligned to Plan Maestro de Educación Musical 2027 (SSOT).
 * Key cognitive-load rule: 8th grade initial trimester (T1) strictly forbids mixing 6/8.
 */
export const CURRICULUM_STAGES_2027: readonly CurriculumStage2027[] = [
  {
    stage: 1,
    gradeLabel: '7° Básico',
    title: 'Sound-Before-Sight 1A, Pulso y Contraste Binario/Ternario',
    instrumentFloor: 'Metalófono cromático de 25 notas + 4 carriles DUA',
    microAppsSynergy: ['pulsolab-3-2', 'metalofono-25'],
    trimesters: [
      {
        trimester: 'T1',
        focus: 'Sound-Before-Sight 1A',
        topics: ['Pulso estable', 'Compases simples 2/4, 3/4, 4/4', 'Canon rítmico y melódico'],
        metersAllowed: ['2/4', '3/4', '4/4'],
      },
      {
        trimester: 'T2',
        focus: 'Escala pentatónica y contraste métrico',
        topics: ['Pentatónica en 3 líneas', 'Contraste binario (cuartina en 2/4) vs. ternario (6/8)'],
        metersAllowed: ['2/4', '6/8'],
      },
      {
        trimester: 'T3',
        focus: 'Polirritmia 3:2 y transición editorial',
        topics: ['Polirritmia 3:2', 'Transición a Clave de Sol', 'Forma ABA'],
        metersAllowed: ['2/4', '3/4', '4/4', '6/8'],
      },
    ],
  },
  {
    stage: 2,
    gradeLabel: '8° Básico',
    title: 'Lectura Diatónica, Lead Sheets y Segunda Voz',
    forbidCompound68InInitial8th: true,
    instrumentFloor: 'Metalófono cromático de 25 notas + 4 carriles DUA',
    microAppsSynergy: ['metalofono-25', 'oido-funcional'],
    trimesters: [
      {
        trimester: 'T1',
        focus: 'Lectura diatónica y síncopa (sin 6/8)',
        topics: ['Lectura diatónica Do4–Do5', 'Semitonos naturales (Mi–Fa / Si–Do)', 'Síncopa', 'Cifrado C–G–Am–F'],
        metersAllowed: ['2/4', '3/4', '4/4'],
        forbiddenMeters: ['6/8'],
      },
      {
        trimester: 'T2',
        focus: 'Lead Sheets y cápsula modal',
        topics: ['Lectura de Lead Sheets', 'Cápsula modal (dórico / mixolidio)', 'Dictado y análisis SVG'],
        metersAllowed: ['4/4', '3/4'],
      },
      {
        trimester: 'T3',
        focus: 'Tríadas y polifonía inicial',
        topics: ['Tríadas mayores y menores', 'Progresión I–V–vi–IV', '2ª voz en terceras'],
        metersAllowed: ['4/4', '3/4', '2/4'],
      },
    ],
  },
  {
    stage: 3,
    gradeLabel: 'I°–IV° Medio',
    title: 'Armonía Funcional, Charts y Producción Editorial',
    instrumentFloor: 'Ensamble escolar, instrumentos melódicos/armónicos y metalófono 25 notas + 4 carriles DUA',
    microAppsSynergy: ['oido-funcional', 'stop-engine', 'radar-3d', 'spotting-abp'],
    trimesters: [
      {
        trimester: 'Anual',
        focus: 'Armonía funcional, micro-ritmo y análisis partitural',
        topics: [
          'Armonía funcional T–SD–D',
          'Cifrado ampliado',
          'Navegación de Charts (D.C. / D.S. / voltas)',
          'Cortes rítmicos (stop)',
          'Intercambio modal básico (bVII, iv)',
          'Micro-ritmo y swing humano vs. cuantización estricta',
          'Análisis partitural y producción editorial',
        ],
        metersAllowed: ['2/4', '3/4', '4/4', '6/8', '5/8', '7/8'],
      },
    ],
  },
] as const;

/**
 * Exact ROUND_HALF_UP rounding to 1 decimal place (avoids binary float `.x5` drift).
 */
export function roundHalfUp1(value: number): number {
  const scaled = value * 10;
  const rounded = Math.floor(scaled + 0.5 + 1e-12);
  return rounded / 10;
}

/**
 * Opt-in teacher report helper converting a 0..100% score to the Chilean 2.0–7.0 scale
 * at the specified pass threshold (default 60%, i.e., 60.0% => 4.0) using ROUND_HALF_UP.
 */
export function scorePctToChileanGrade(scorePct: number, exigencia = 0.6): number {
  const safePct = Number.isFinite(scorePct) ? Math.max(0, Math.min(100, scorePct)) : 0;
  const safeExigencia = Math.max(0.1, Math.min(0.95, exigencia));
  const frac = safePct / 100;
  const raw =
    frac < safeExigencia
      ? 2.0 + 2.0 * (frac / safeExigencia)
      : 4.0 + 3.0 * ((frac - safeExigencia) / (1.0 - safeExigencia));
  const clamped = Math.max(2.0, Math.min(7.0, raw));
  return roundHalfUp1(clamped);
}

// Sober mastery bands (WCAG 2.1 AA/AAA verified against #FFFFFF; preserves league IDs for icon compat).
const LEAGUE_TIERS: Array<{ id: EloLeagueInfo['id']; title: string; min: number; color: string }> = [
  { id: 'bronce', title: 'Fundamentos', min: 0, color: '#5c5c5c' },
  { id: 'plata', title: 'Inicial', min: 1100, color: '#005a8d' },
  { id: 'oro', title: 'Intermedio', min: 1250, color: '#0e6027' },
  { id: 'platino', title: 'Avanzado', min: 1450, color: '#5b21b6' },
  { id: 'diamante', title: 'Pre-profesional', min: 1700, color: '#b24600' },
  { id: 'maestro', title: 'Concertista', min: 1950, color: '#111111' },
];

export const ACADEMY_COURSES: readonly AcademyCourse[] = [
  {
    id: 'course_1_pulso',
    order: 1,
    code: 'E1.1',
    title: 'Pulso, Compases Simples y Lectura 1A',
    levelTag: '7° Básico · T1',
    description: 'Pulso estable, compases simples 2/4, 3/4 y 4/4, canon y lectura 1A.',
    accentColor: '#0e6027',
    nodes: [
      {
        id: 'c1_n1',
        courseId: 'course_1_pulso',
        order: 1,
        title: 'Lectura 1A (2/4 · 3/4 · 4/4)',
        subtitle: 'Pulso y compases simples · LilyPond AOT',
        icon: 'staff',
        domain: 'pulse',
        challengeElo: 1000,
        xpReward: 40,
        target: { workspace: 'score', scoreId: 'lp:01_7b_t1_lectura_1a', minScore: 70, goalHint: 'Completa la lectura 1A en 2/4, 3/4 y 4/4 alcanzando ≥70%' },
      },
      {
        id: 'c1_n2',
        courseId: 'course_1_pulso',
        order: 2,
        title: 'Pulso Base 4/4',
        subtitle: 'Negras y corcheas (L1_01) · LilyPond AOT',
        icon: 'metro',
        domain: 'pulse',
        challengeElo: 1030,
        xpReward: 40,
        target: { workspace: 'score', scoreId: 'lp:10_L1_01_pulso_negras_corcheas', minScore: 70, goalHint: 'Alcanza ≥70% en L1_01 (A Tempo)' },
      },
      {
        id: 'c1_n3',
        courseId: 'course_1_pulso',
        order: 3,
        title: 'Canon y Pulso Interno',
        subtitle: 'Sostener pulso con compases en silencio · LilyPond AOT',
        icon: 'wave',
        domain: 'subdivision',
        challengeElo: 1080,
        xpReward: 50,
        target: { workspace: 'score', scoreId: 'lp:10_L1_01_pulso_negras_corcheas', minScore: 75, mutePreset: '2_2', goalHint: 'Sostén el pulso durante 2 compases en silencio' },
      },
    ],
  },
  {
    id: 'course_1b_pentatonica',
    order: 2,
    code: 'E1.2',
    title: 'Pentatónica en 3 Líneas y Contraste 2/4 vs. 6/8',
    levelTag: '7° Básico · T2',
    description: 'Pentatónica en 3 líneas y contraste binario Cuartina 2/4 vs. ternario 6/8.',
    accentColor: '#005a8d',
    nodes: [
      {
        id: 'c1b_n1',
        courseId: 'course_1b_pentatonica',
        order: 1,
        title: 'Cuartina 2/4 vs. 6/8',
        subtitle: 'Contraste binario/ternario + pentatónica',
        icon: 'metro',
        domain: 'subdivision',
        challengeElo: 1080,
        xpReward: 45,
        target: { workspace: 'score', scoreId: 'lp:02_7b_t2_contraste_pentatonica', minScore: 70, goalHint: 'Contrasta cuartina 2/4 y 6/8 con frase pentatónica ≥70%' },
      },
      {
        id: 'c1b_n2',
        courseId: 'course_1b_pentatonica',
        order: 2,
        title: 'Pentatónica en 3 Líneas',
        subtitle: 'Fraseo Do–Re–Mi–Sol–La en metalófono DUA',
        icon: 'pipe',
        domain: 'sight_reading',
        challengeElo: 1110,
        xpReward: 45,
        target: { workspace: 'portfolio', microAppId: 'metalofono-25', goalHint: 'Toca la frase pentatónica en el Metalófono cromático de 25 notas' },
      },
      {
        id: 'c1b_n3',
        courseId: 'course_1b_pentatonica',
        order: 3,
        title: 'Pulso Interno Binario/Ternario',
        subtitle: 'PulsoLab sin cronómetro estresante',
        icon: 'wave',
        domain: 'pulse',
        challengeElo: 1140,
        xpReward: 50,
        target: { workspace: 'portfolio', microAppId: 'pulsolab-3-2', requiredMilestone: 'gap_click_practiced', goalHint: 'Activa supresión periódica de compases en PulsoLab' },
      },
      {
        id: 'c1b_n4',
        courseId: 'course_1b_pentatonica',
        order: 4,
        title: 'Compás 6/8 Progresivo',
        subtitle: 'Pulso compuesto, tres corcheas y saltillo · LilyPond AOT',
        icon: 'staff',
        domain: 'subdivision',
        challengeElo: 1150,
        xpReward: 55,
        target: { workspace: 'score', scoreId: 'lp:16_7b_t2_compas_6_8_progresivo', minScore: 70, melodic: true, goalHint: 'Domina negra con punto, tres corcheas y saltillo en 6/8 alcanzando ≥70%' },
      },
    ],
  },
  {
    id: 'course_1c_polirritmia',
    order: 3,
    code: 'E1.3',
    title: 'Polirritmia 3:2, Clave de Sol Inicial y Forma ABA',
    levelTag: '7° Básico · T3',
    description: 'Polirritmia 3:2 en 2 voces, Clave de Sol inicial y forma ABA.',
    accentColor: '#5b21b6',
    nodes: [
      {
        id: 'c1c_n1',
        courseId: 'course_1c_polirritmia',
        order: 1,
        title: 'Polirritmia 3:2 y Forma ABA',
        subtitle: '2 voces + Clave de Sol · LilyPond AOT',
        icon: 'rings',
        domain: 'polyphony',
        challengeElo: 1170,
        xpReward: 65,
        target: { workspace: 'score', scoreId: 'lp:03_7b_t3_polirritmia_3_2_aba', minScore: 70, goalHint: 'Ejecuta la polirritmia 3:2 en 2 voces alcanzando ≥70%' },
      },
      {
        id: 'c1c_n2',
        courseId: 'course_1c_polirritmia',
        order: 2,
        title: 'Independencia 2 Manos',
        subtitle: 'Polirritmia 2 voces (L4_01) · LilyPond AOT',
        icon: 'rings',
        domain: 'polyphony',
        challengeElo: 1200,
        xpReward: 70,
        target: { workspace: 'score', scoreId: 'lp:13_L4_01_polirritmia_dos_manos', minScore: 70, goalHint: 'Ejecuta 2 voces (F / J) alcanzando ≥70%' },
      },
      {
        id: 'c1c_n3',
        courseId: 'course_1c_polirritmia',
        order: 3,
        title: 'Laboratorio 3:2',
        subtitle: 'Superposición de pulsos en PulsoLab',
        icon: 'metro',
        domain: 'subdivision',
        challengeElo: 1220,
        xpReward: 55,
        target: { workspace: 'portfolio', microAppId: 'pulsolab-3-2', goalHint: 'Explora la superposición 3:2 en PulsoLab' },
      },
    ],
  },
  {
    id: 'course_2_diatonica',
    order: 4,
    code: 'E2.1',
    title: 'Lectura Diatónica Do4–Do5, Síncopa y Metalófono DUA',
    levelTag: '8° Básico · T1 (sin 6/8)',
    description: 'Semitonos naturales, síncopa y cifrado C–G–Am–F (sin 6/8 para evitar sobrecarga cognitiva).',
    accentColor: '#0e6027',
    nodes: [
      {
        id: 'c2_n1',
        courseId: 'course_2_diatonica',
        order: 1,
        title: 'Semitonos Naturales',
        subtitle: 'Metalófono 25 notas (Mi–Fa / Si–Do)',
        icon: 'pipe',
        domain: 'intonation',
        challengeElo: 1080,
        xpReward: 40,
        target: { workspace: 'portfolio', microAppId: 'metalofono-25', requiredMilestone: 'natural_semitones_explored', goalHint: 'Explora los semitonos naturales en el Metalófono de 25 notas' },
      },
      {
        id: 'c2_n2',
        courseId: 'course_2_diatonica',
        order: 2,
        title: 'Lectura Diatónica Do4–Do5',
        subtitle: 'Semitonos y síncopa (sin 6/8) · LilyPond AOT',
        icon: 'staff',
        domain: 'sight_reading',
        challengeElo: 1150,
        xpReward: 55,
        target: { workspace: 'score', scoreId: 'lp:04_8b_t1_diatonica_sincopa', minScore: 70, melodic: true, goalHint: 'Completa la lectura diatónica Do4–Do5 (sin 6/8) con ≥70%' },
      },
      {
        id: 'c2_n3',
        courseId: 'course_2_diatonica',
        order: 3,
        title: 'Síncopa y D.C. al Fine',
        subtitle: 'Compases simples (L2_01) · LilyPond AOT',
        icon: 'metro',
        domain: 'subdivision',
        challengeElo: 1220,
        xpReward: 65,
        target: { workspace: 'score', scoreId: 'lp:11_L2_01_sincopa_ligaduras_dc', minScore: 70, goalHint: 'Supera L2_01 con ≥70%' },
      },
      {
        id: 'c2_n4',
        courseId: 'course_2_diatonica',
        order: 4,
        title: 'Solfeo Do Mayor',
        subtitle: 'Lectura diatónica (L_MEL_01) · LilyPond AOT',
        icon: 'harmonic',
        domain: 'sight_reading',
        challengeElo: 1240,
        xpReward: 65,
        target: { workspace: 'score', scoreId: 'lp:15_L_MEL_01_solfeo_do_mayor', minScore: 70, melodic: true, goalHint: 'Completa la lectura diatónica L_MEL_01 con ≥70%' },
      },
    ],
  },
  {
    id: 'course_3_te_acustico',
    order: 5,
    code: 'E2.2',
    title: 'Anatomía de la Canción, Lead Sheets y Tríadas I–V–vi–IV',
    levelTag: '8° Básico · T2–T3',
    description: 'Anatomía de la canción, Lead Sheets, cápsula modal dórico/mixolidio, tríadas M/m, progresión I–V–vi–IV y 2ª voz en 3as.',
    accentColor: '#005a8d',
    nodes: [
      {
        id: 'c3_n1',
        courseId: 'course_3_te_acustico',
        order: 1,
        title: 'Anatomía y Lead Sheet Modal',
        subtitle: 'Dórico / Mixolidio y cifrado · LilyPond AOT',
        icon: 'staff',
        domain: 'sight_reading',
        challengeElo: 1180,
        xpReward: 55,
        target: { workspace: 'score', scoreId: 'lp:07_8b_t2_lead_sheet_modal', minScore: 70, melodic: true, goalHint: 'Lee el Lead Sheet modal dórico/mixolidio alcanzando ≥70%' },
      },
      {
        id: 'c3_n2',
        courseId: 'course_3_te_acustico',
        order: 2,
        title: 'Cápsula Modal',
        subtitle: 'Dórico y Mixolidio (centro tonal)',
        icon: 'target',
        domain: 'intonation',
        challengeElo: 1260,
        xpReward: 65,
        target: { workspace: 'studio', studioTab: 'tuner', goalHint: 'Sostén el centro tonal dórico/mixolidio con Drone pedal' },
      },
      {
        id: 'c3_n3',
        courseId: 'course_3_te_acustico',
        order: 3,
        title: 'Tríadas M/m y I–V–vi–IV',
        subtitle: 'Rueda C–G–Am–F en metalófono DUA',
        icon: 'harmonic',
        domain: 'polyphony',
        challengeElo: 1290,
        xpReward: 70,
        target: { workspace: 'portfolio', microAppId: 'metalofono-25', requiredMilestone: 'progression_1564_completed', goalHint: 'Reproduce C–G–Am–F en el Metalófono de 25 notas' },
      },
      {
        id: 'c3_n4',
        courseId: 'course_3_te_acustico',
        order: 4,
        title: 'Progresión I–V–vi–IV y 2ª Voz',
        subtitle: 'Tríadas M/m y 2ª voz en 3as · LilyPond AOT',
        icon: 'strings',
        domain: 'polyphony',
        challengeElo: 1340,
        xpReward: 80,
        target: { workspace: 'score', scoreId: 'lp:05_8b_t3_triadas_segunda_voz', minScore: 70, melodic: true, goalHint: 'Ejecuta tríadas M/m y 2ª voz en 3as alcanzando ≥70%' },
      },
      {
        id: 'c3_n5',
        courseId: 'course_3_te_acustico',
        order: 5,
        title: 'Ensamble a Dos Voces Melódicas',
        subtitle: 'Canon y contramelodía (3as y 6as) · LilyPond AOT',
        icon: 'rings',
        domain: 'polyphony',
        challengeElo: 1370,
        xpReward: 85,
        target: { workspace: 'score', scoreId: 'lp:17_8b_t3_ensamble_dos_voces_melodicas', minScore: 70, melodic: true, goalHint: 'Practica Voz 1 y Voz 2 con Mute/Solo independiente alcanzando ≥70%' },
      },
    ],
  },
  {
    id: 'course_4_armonia_3d',
    order: 6,
    code: 'E3.1',
    title: 'Armonía Funcional T–SD–D y Espacio 3D',
    levelTag: 'I°–II° Medio',
    description: 'Funciones T–SD–D, navegación de Charts, intercambio modal básico y escucha espacial.',
    accentColor: '#5b21b6',
    nodes: [
      {
        id: 'c4_n1',
        courseId: 'course_4_armonia_3d',
        order: 1,
        title: 'Funciones T–SD–D',
        subtitle: 'Percepción sin cronómetro',
        icon: 'pipe',
        domain: 'sight_reading',
        challengeElo: 1220,
        xpReward: 55,
        target: { workspace: 'portfolio', microAppId: 'oido-funcional', requiredMilestone: 'cadence_3_correct', goalHint: 'Logra una secuencia de 3 cadencias correctas' },
      },
      {
        id: 'c4_n2',
        courseId: 'course_4_armonia_3d',
        order: 2,
        title: 'Chart Funcional T–SD–D y Stop',
        subtitle: 'Cifra americana y corte rítmico · LilyPond AOT',
        icon: 'staff',
        domain: 'sight_reading',
        challengeElo: 1260,
        xpReward: 60,
        target: { workspace: 'score', scoreId: 'lp:06_1m_2m_chart_funcional_stop', minScore: 70, goalHint: 'Ejecuta el Chart funcional T–SD–D y el corte rítmico (stop)' },
      },
      {
        id: 'c4_n3',
        courseId: 'course_4_armonia_3d',
        order: 3,
        title: 'Contraste 3D A → B',
        subtitle: 'EQ vertical, paneo y profundidad',
        icon: 'harmonic',
        domain: 'dynamics',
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
        domain: 'dynamics',
        challengeElo: 1440,
        xpReward: 90,
        target: { workspace: 'portfolio', microAppId: 'radar-3d', requiredMilestone: 'blind_test_solved', goalHint: 'Identifica el stem alterado en la comparación ciega' },
      },
    ],
  },
  {
    id: 'course_5_expresion',
    order: 7,
    code: 'E3.2',
    title: 'Expresión, Cortes (Stop) y Métricas Mixtas',
    levelTag: 'II°–III° Medio',
    description: 'Articulaciones (Gate Ratio), reguladores, dirección gestual, cortes y swing humano.',
    accentColor: '#b24600',
    nodes: [
      {
        id: 'c5_n1',
        courseId: 'course_5_expresion',
        order: 1,
        title: 'Articulación y Dinámica',
        subtitle: 'Reguladores y Gate Ratio (L3_01) · LilyPond AOT',
        icon: 'domes',
        domain: 'articulation',
        challengeElo: 1340,
        xpReward: 70,
        target: { workspace: 'score', scoreId: 'lp:12_L3_01_dinamicas_articulaciones', minScore: 70, goalHint: 'Controla picado, tenuto y reguladores en L3_01' },
      },
      {
        id: 'c5_n2',
        courseId: 'course_5_expresion',
        order: 2,
        title: 'Dirección por Señas',
        subtitle: 'Tablero Soundpainting',
        icon: 'academy',
        domain: 'polyphony',
        challengeElo: 1360,
        xpReward: 65,
        target: { workspace: 'portfolio', microAppId: 'stop-engine', requiredMilestone: 'gesture_sequence_directed', goalHint: 'Dirige una secuencia en el tablero Soundpainting' },
      },
      {
        id: 'c5_n3',
        courseId: 'course_5_expresion',
        order: 3,
        title: 'Corte / Stop Tiempo 1',
        subtitle: 'Reingreso exacto tras silencio',
        icon: 'metro',
        domain: 'pulse',
        challengeElo: 1460,
        xpReward: 85,
        target: { workspace: 'portfolio', microAppId: 'stop-engine', requiredMilestone: 'drop_stop_reentry_hit', goalHint: 'Reingresa con desvío ≤150 ms tras el Stop' },
      },
      {
        id: 'c5_n4',
        courseId: 'course_5_expresion',
        order: 4,
        title: 'Métricas 5/8 y 7/8',
        subtitle: 'Agrupación aditiva y tempo (L5_01) · LilyPond AOT',
        icon: 'wave',
        domain: 'subdivision',
        challengeElo: 1580,
        xpReward: 100,
        target: { workspace: 'score', scoreId: 'lp:14_L5_01_metricas_irregulares', minScore: 70, goalHint: 'Supera L5_01 con ≥70%' },
      },
      {
        id: 'c5_n5',
        courseId: 'course_5_expresion',
        order: 5,
        title: 'Contraste A→B e Intercambio Modal',
        subtitle: 'bVII, iv, dinámicas y stop · LilyPond AOT',
        icon: 'harmonic',
        domain: 'dynamics',
        challengeElo: 1520,
        xpReward: 95,
        target: { workspace: 'score', scoreId: 'lp:08_2m_t2_contraste_ab_modal', minScore: 70, melodic: true, goalHint: 'Ejecuta el contraste A→B con intercambio modal (bVII, iv) y corte stop' },
      },
    ],
  },
  {
    id: 'course_6_maestria',
    order: 8,
    code: 'E3.3',
    title: 'Análisis Partitural, AEC y Portafolio Editorial',
    levelTag: 'III°–IV° Medio',
    description: 'Generación de estudios propios, spotting audiovisual, defensa técnica y ética IA.',
    accentColor: '#111111',
    nodes: [
      {
        id: 'c6_n1',
        courseId: 'course_6_maestria',
        order: 1,
        title: 'Estudio Propio AEC',
        subtitle: 'Generar partitura y validar código',
        icon: 'staff',
        domain: 'articulation',
        challengeElo: 1420,
        xpReward: 80,
        target: { workspace: 'studio', studioTab: 'aec', goalHint: 'Genera un ejercicio propio y ábrelo en Partitura' },
      },
      {
        id: 'c6_n2',
        courseId: 'course_6_maestria',
        order: 2,
        title: 'Spotting Audiovisual',
        subtitle: 'Mapa de ≥3 marcadores temporales',
        icon: 'spectral',
        domain: 'sight_reading',
        challengeElo: 1480,
        xpReward: 80,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'spotting_3_markers', goalHint: 'Registra ≥3 marcadores con el reloj de audio' },
      },
      {
        id: 'c6_n3',
        courseId: 'course_6_maestria',
        order: 3,
        title: '5 Decisiones Técnicas',
        subtitle: 'Defensa estético-formal del arreglo',
        icon: 'harmonic',
        domain: 'dynamics',
        challengeElo: 1540,
        xpReward: 90,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'decisions_5_logged', goalHint: 'Documenta ≥5 decisiones técnico-estéticas' },
      },
      {
        id: 'c6_n4',
        courseId: 'course_6_maestria',
        order: 4,
        title: 'Revisión por Pares + Ética IA',
        subtitle: 'Dossier final de portafolio',
        icon: 'rings',
        domain: 'polyphony',
        challengeElo: 1620,
        xpReward: 120,
        target: { workspace: 'portfolio', microAppId: 'spotting-abp', requiredMilestone: 'peer_critique_completed', goalHint: 'Guarda una revisión estructurada con Declaración Ética de IA' },
      },
      {
        id: 'c6_n5',
        courseId: 'course_6_maestria',
        order: 5,
        title: 'Cuantización vs. Swing (2:1)',
        subtitle: 'Micro-ritmo y análisis partitural · LilyPond AOT',
        icon: 'metro',
        domain: 'subdivision',
        challengeElo: 1650,
        xpReward: 110,
        target: { workspace: 'score', scoreId: 'lp:09_3m_4m_microritmo_swing', minScore: 70, melodic: true, goalHint: 'Contrasta cuantización estricta (1:1) y swing (2:1) con ≥70%' },
      },
      {
        id: 'c6_n6',
        courseId: 'course_6_maestria',
        order: 6,
        title: 'Ensamble Híbrido y Cortes Stop',
        subtitle: 'Intro, cifrado funcional, stop y coda · LilyPond AOT',
        icon: 'staff',
        domain: 'sight_reading',
        challengeElo: 1680,
        xpReward: 120,
        target: { workspace: 'score', scoreId: 'lp:18_3m_4m_ensamble_hibrido_cortes', minScore: 70, melodic: true, goalHint: 'Ejecuta los cortes stop (bVII/IV) y la coda del ensamble híbrido con ≥70%' },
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
 * Computes per-axis K-factor (independent per domain) and calibrated Elo/IRT uncertainty.
 */
export function getDomainKFactor(domainMatchesPlayed: number): number {
  if (domainMatchesPlayed < 10) return 32;
  if (domainMatchesPlayed < 30) return 24;
  return 16;
}

export function computeDomainUncertainty(domainMatchesPlayed: number): number {
  return Math.max(28, Math.round(120 / Math.sqrt(1 + Math.max(0, domainMatchesPlayed) * 0.6)));
}

/**
 * Calibrated Elo/IRT match update with NO inflationary floor.
 * If playerElo >> challengeElo and observed performance falls short of expected probability,
 * delta is allowed to be 0 or negative.
 */
export function computeEloMatchUpdate(
  playerElo: number,
  challengeElo: number,
  scorePct0To100: number,
  domainMatchesPlayed: number
): { nextElo: number; delta: number; expected: number; kFactor: number } {
  const s = Math.max(0, Math.min(1, scorePct0To100 / 100));
  const expected = 1 / (1 + Math.pow(10, (challengeElo - playerElo) / 400));
  const kFactor = getDomainKFactor(domainMatchesPlayed);
  const delta = Math.round(kFactor * (s - expected));
  const nextElo = Math.max(600, Math.min(2800, Math.round(playerElo + delta)));
  return { nextElo, delta: nextElo - Math.round(playerElo), expected, kFactor };
}

function makeAxisRecord(value: number): Record<EloDomainAxis, number> {
  return {
    pulse: value,
    subdivision: value,
    articulation: value,
    dynamics: value,
    intonation: value,
    polyphony: value,
    sight_reading: value,
  };
}

export function createInitialGamificationState(): AcademyGamificationState {
  const baseElo = 1000;
  return {
    schemaVersion: '4.1',
    totalXp: 0,
    level: 1,
    globalElo: baseElo,
    domainElo: makeAxisRecord(baseElo),
    domainMatchesPlayed: makeAxisRecord(0),
    domainUncertainty: makeAxisRecord(computeDomainUncertainty(0)),
    matchesPlayed: 0,
    eloHistory: [
      {
        timestampIso: new Date().toISOString(),
        globalElo: baseElo,
        delta: 0,
        domain: 'pulse',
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

/**
 * Migrates legacy 5-axis domainElo records (`rhythm`, `ear_harmony`, `space_timbre`, `creation`)
 * into the 7 orthogonal axes without discarding historical ratings.
 */
function migrateDomainElo(
  raw: Record<string, number> | undefined,
  base: Record<EloDomainAxis, number>
): Record<EloDomainAxis, number> {
  if (!raw || typeof raw !== 'object') return { ...base };
  const legacy = raw as Partial<Record<LegacyEloDomainAxis, number>> &
    Partial<Record<EloDomainAxis, number>>;
  return {
    pulse: typeof legacy.pulse === 'number' ? legacy.pulse : (legacy.rhythm ?? base.pulse),
    subdivision:
      typeof legacy.subdivision === 'number' ? legacy.subdivision : (legacy.rhythm ?? base.subdivision),
    articulation:
      typeof legacy.articulation === 'number'
        ? legacy.articulation
        : (legacy.space_timbre ?? base.articulation),
    dynamics:
      typeof legacy.dynamics === 'number' ? legacy.dynamics : (legacy.ear_harmony ?? base.dynamics),
    intonation: typeof legacy.intonation === 'number' ? legacy.intonation : base.intonation,
    polyphony:
      typeof legacy.polyphony === 'number' ? legacy.polyphony : (legacy.creation ?? base.polyphony),
    sight_reading:
      typeof legacy.sight_reading === 'number'
        ? legacy.sight_reading
        : (legacy.ear_harmony ?? base.sight_reading),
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
    const parsed = JSON.parse(raw) as Partial<AcademyGamificationState> & {
      domainElo?: Record<string, number>;
    };
    const base = createInitialGamificationState();
    const domainElo = migrateDomainElo(parsed.domainElo, base.domainElo);
    const domainMatchesPlayed: Record<EloDomainAxis, number> = {
      ...base.domainMatchesPlayed,
      ...(parsed.domainMatchesPlayed ?? {}),
    };
    const domainUncertainty: Record<EloDomainAxis, number> = { ...base.domainUncertainty };
    for (const axis of ELO_DOMAIN_ORDER) {
      domainUncertainty[axis] = computeDomainUncertainty(domainMatchesPlayed[axis] ?? 0);
    }
    return {
      ...base,
      ...parsed,
      domainElo,
      domainMatchesPlayed,
      domainUncertainty,
      globalElo: computeGlobalEloFromDomains(domainElo),
      eloHistory:
        Array.isArray(parsed.eloHistory) && parsed.eloHistory.length > 0
          ? parsed.eloHistory
          : base.eloHistory,
      weeklyActivityDays: Array.isArray(parsed.weeklyActivityDays) ? parsed.weeklyActivityDays : [],
      nodeProgress:
        parsed.nodeProgress && typeof parsed.nodeProgress === 'object' ? parsed.nodeProgress : {},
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
  const vals = ELO_DOMAIN_ORDER.map((axis) => domainElo[axis] ?? 1000);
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
  const currentDomainMatches = state.domainMatchesPlayed[params.domain] ?? 0;

  const { nextElo: nextDomainElo, delta: domainEloDelta } = computeEloMatchUpdate(
    currentDomainElo,
    params.challengeElo,
    params.scorePct,
    currentDomainMatches
  );

  const nextDomainMap: Record<EloDomainAxis, number> = {
    ...state.domainElo,
    [params.domain]: nextDomainElo,
  };
  const nextDomainMatches: Record<EloDomainAxis, number> = {
    ...state.domainMatchesPlayed,
    [params.domain]: currentDomainMatches + 1,
  };
  const nextDomainUncertainty: Record<EloDomainAxis, number> = {
    ...state.domainUncertainty,
    [params.domain]: computeDomainUncertainty(currentDomainMatches + 1),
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

  const nextMatches = state.matchesPlayed + 1;
  const nextFreezes =
    nextMatches % 5 === 0 ? Math.min(3, state.streakFreezes + 1) : state.streakFreezes;

  const nextState: AcademyGamificationState = {
    ...state,
    totalXp: nextXp,
    level: nextLevel,
    globalElo: nextGlobalElo,
    domainElo: nextDomainMap,
    domainMatchesPlayed: nextDomainMatches,
    domainUncertainty: nextDomainUncertainty,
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
    domainEloDelta,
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
 * Evalúa el progreso exacto (%) de los 18 hitos de competencia musical.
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
    // Constancia (4)
    makeAch('streak_1', 'Primer Paso', 'Inicia tu primera sesión diaria de práctica.', 'racha', streak.current_streak_days, 1, ' d'),
    makeAch('streak_3', 'Constancia 3 Días', 'Mantén una secuencia activa de 3 días.', 'racha', streak.best_streak_days, 3, ' d'),
    makeAch('streak_7', 'Semana de Estudio', 'Alcanza 7 días consecutivos de estudio.', 'racha', streak.best_streak_days, 7, ' d'),
    makeAch('goal_ring', 'Meta Diaria', 'Completa el 100% de tu meta diaria de práctica.', 'racha', streak.rings_completion_percentage.practice_time, 100, '%'),

    // Precisión Rítmica (4)
    makeAch('matches_3', 'Pulso en Marcha', 'Completa 3 evaluaciones o estudios.', 'ritmo', gam.matchesPlayed, 3),
    makeAch('matches_10', 'Disciplina de Metrónomo', 'Completa 10 evaluaciones o estudios.', 'ritmo', gam.matchesPlayed, 10),
    makeAch('elo_1100', 'Banda Inicial', 'Supera los 1100 puntos de ELO Global.', 'ritmo', gam.globalElo, 1100, ' ELO'),
    makeAch('elo_1250', 'Banda Intermedio', 'Supera los 1250 puntos de ELO Global.', 'ritmo', gam.globalElo, 1250, ' ELO'),

    // Oído y Afinación (4)
    makeAch('sustain_3s', 'Columna Estable', 'Sostén una nota afinada por ≥3 segundos.', 'afinacion', gam.bestInTuneSustainSec, 3, ' s'),
    makeAch('strings_check', 'Cuerdas Al Aire', 'Comprueba cuerdas al aire en el módulo Cuerdas TE.', 'afinacion', gam.stringTunerChecks, 1),
    makeAch('ear_3', 'Oído Funcional', 'Consigue 3 aciertos seguidos T–SD–D.', 'afinacion', portfolio.modules['oido-funcional']?.milestonesUnlocked.includes('cadence_3_correct') ? 3 : 0, 3),
    makeAch('metal_1564', 'Piso Cromático DUA', 'Completa la rueda C–G–Am–F en el Metalófono de 25 notas.', 'afinacion', portfolio.modules['metalofono-25']?.milestonesUnlocked.includes('progression_1564_completed') ? 4 : 0, 4),

    // Espacio y Timbre (3)
    makeAch('radar_ab', 'Escucha Espacial 3D', 'Resuelve la comparación auditiva ciega en Radar 3D.', 'espacio', portfolio.modules['radar-3d']?.milestonesUnlocked.includes('blind_test_solved') ? 1 : 0, 1),
    makeAch('aec_gen', 'Autoría AEC', 'Genera un estudio propio MusicXML con el AEC.', 'espacio', gam.aecExercisesGenerated, 1),
    makeAch('stop_hit', 'Control de Cortes', 'Reingresa con precisión tras Stop.', 'espacio', portfolio.modules['stop-engine']?.milestonesUnlocked.includes('drop_stop_reentry_hit') ? 1 : 0, 1),

    // Portafolio Editorial (3)
    makeAch('crowns_12', 'Doce Niveles', 'Acumula 12 niveles logrados en la ruta curricular.', 'portafolio', totalCrowns, 12),
    makeAch('courses_2', 'Doble Dominio', 'Completa todos los nodos de 2 módulos guiados.', 'portafolio', coursesWithAllNodes, 2),
    makeAch('portfolio_50', 'Portafolio Editorial', 'Alcanza 50% de avance global o 5 hitos en Portafolio.', 'portafolio', Math.max(pSummary.overallProgressPct, maxCrownNodes * 20), 50, '%'),
  ];
}
