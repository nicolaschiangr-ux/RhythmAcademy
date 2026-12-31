import { describe, expect, it } from 'vitest';
import {
  ACADEMY_COURSES,
  COMPETENCY_2027_LABELS,
  COMPETENCY_2027_MAPPING,
  CURRICULUM_STAGES_2027,
  DEFAULT_TRAINING_MODE_CONFIG_2027,
  ELO_DOMAIN_ORDER,
  GAMIFICATION_STORAGE_KEY,
  computeEloMatchUpdate,
  createInitialGamificationState,
  getDomainKFactor,
  loadGamificationState,
  recordMissionOrPerformanceResult,
  roundHalfUp1,
  scorePctToChileanGrade,
} from '../src/gamification/eloAcademyStore';
import {
  ES_MUSIC_GLOSSARY,
  STRUCTURAL_ERROR_LABELS_ES,
  TECHNICAL_GLOSSARY_EXT,
  TENDENCY_LABELS_ES,
} from '../src/i18n/esMusicGlossary';

describe('Fase 1 Pedagogical Core — ES/EN Glossary (58/58), 7-Axis Elo & Plan Maestro 2027', () => {
  it('ships all 58 verified music-glossary.pdf terms + 6 technical entries with unique IDs and citations', () => {
    expect(ES_MUSIC_GLOSSARY.length).toBe(58);
    expect(TECHNICAL_GLOSSARY_EXT.length).toBe(6);

    const ids = new Set<number>();
    for (const entry of ES_MUSIC_GLOSSARY) {
      expect(ids.has(entry.id), `Duplicate glossary id ${entry.id}`).toBe(false);
      ids.add(entry.id);
      expect(entry.en.trim().length).toBeGreaterThan(0);
      expect(entry.es.trim().length).toBeGreaterThan(0);
      expect(entry.citation).toContain('music-glossary.pdf');
    }

    expect(STRUCTURAL_ERROR_LABELS_ES.subdivision_stretched).toBe('Subdivisión alargada');
    expect(STRUCTURAL_ERROR_LABELS_ES.rushed_rest).toBe('Silencio precipitado');
    expect(TENDENCY_LABELS_ES.rushing).toContain('Anticipado');
    expect(TENDENCY_LABELS_ES.dragging).toBe('Retrasado');
  });

  it('removes the inflationary Elo floor and tracks K-factor independently per axis', () => {
    // High-rated player facing an easy challenge with 85% score must NOT get forced +2.
    const easy = computeEloMatchUpdate(1500, 1000, 85, 0);
    expect(easy.expected).toBeGreaterThan(0.94);
    expect(easy.delta).toBeLessThan(0);

    // 30+ sessions on pulse must NOT lower K-factor on intonation.
    let state = createInitialGamificationState();
    for (let i = 0; i < 32; i++) {
      state = recordMissionOrPerformanceResult(state, {
        domain: 'pulse',
        challengeElo: 1050,
        scorePct: 80,
        label: `Pulse #${i}`,
      }).state;
    }
    expect(getDomainKFactor(state.domainMatchesPlayed.pulse)).toBe(16);
    expect(getDomainKFactor(state.domainMatchesPlayed.intonation)).toBe(32);
    expect(state.domainUncertainty.pulse).toBeLessThan(state.domainUncertainty.intonation);
  });

  it('migrates legacy 5-axis localStorage gamification state into 7 orthogonal axes cleanly', () => {
    const legacy = {
      schemaVersion: '4.1',
      totalXp: 250,
      level: 2,
      globalElo: 1120,
      domainElo: {
        rhythm: 1180,
        intonation: 1090,
        ear_harmony: 1110,
        space_timbre: 1060,
        creation: 1160,
      },
      matchesPlayed: 8,
      eloHistory: [],
      nodeProgress: {},
    };
    const store = {
      getItem: (k: string) => (k === GAMIFICATION_STORAGE_KEY ? JSON.stringify(legacy) : null),
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const loaded = loadGamificationState(store);
    expect(loaded.domainElo.pulse).toBe(1180);
    expect(loaded.domainElo.subdivision).toBe(1180);
    expect(loaded.domainElo.intonation).toBe(1090);
    expect(loaded.domainElo.dynamics).toBe(1110);
    expect(loaded.domainElo.sight_reading).toBe(1110);
    expect(loaded.domainElo.articulation).toBe(1060);
    expect(loaded.domainElo.polyphony).toBe(1160);
  });

  it('enforces Plan Maestro 2027 invariants: no 6/8 in initial 8th, untimed perception default, 2.0-7.0 ROUND_HALF_UP', () => {
    expect(DEFAULT_TRAINING_MODE_CONFIG_2027.perceptionComprehensionTimed).toBe(false);
    expect(DEFAULT_TRAINING_MODE_CONFIG_2027.instrumentFloor).toBe('metallophone_25_chromatic');
    expect(DEFAULT_TRAINING_MODE_CONFIG_2027.duaTracks).toBe(4);

    // Every Elo axis maps cleanly to one of the 5 competencies
    for (const axis of ELO_DOMAIN_ORDER) {
      const comp = COMPETENCY_2027_MAPPING[axis];
      expect(COMPETENCY_2027_LABELS[comp]).toBeTruthy();
    }

    // Stage 2 (8th grade) T1 forbids 6/8
    const stage2 = CURRICULUM_STAGES_2027.find((s) => s.stage === 2);
    expect(stage2?.forbidCompound68InInitial8th).toBe(true);
    const t1 = stage2?.trimesters.find((t) => t.trimester === 'T1');
    expect(t1?.forbiddenMeters).toContain('6/8');
    expect(t1?.metersAllowed).not.toContain('6/8');

    // Chilean 2.0–7.0 scale at 60% with ROUND_HALF_UP
    expect(roundHalfUp1(4.15)).toBe(4.2);
    expect(roundHalfUp1(3.95)).toBe(4.0);
    expect(scorePctToChileanGrade(-10)).toBe(2.0);
    expect(scorePctToChileanGrade(0)).toBe(2.0);
    expect(scorePctToChileanGrade(30)).toBe(3.0);
    expect(scorePctToChileanGrade(59.9)).toBe(4.0); // 3.9966... -> 4.0 under ROUND_HALF_UP
    expect(scorePctToChileanGrade(58)).toBe(3.9);
    expect(scorePctToChileanGrade(60)).toBe(4.0);
    expect(scorePctToChileanGrade(80)).toBe(5.5);
    expect(scorePctToChileanGrade(100)).toBe(7.0);
    expect(scorePctToChileanGrade(120)).toBe(7.0);
  });

  it('separates 7th grade T1-T3 and updates 8th grade T2-T3 to the real 2027 curriculum focus', () => {
    const g7t1 = ACADEMY_COURSES.find((c) => c.levelTag === '7° Básico · T1');
    const g7t2 = ACADEMY_COURSES.find((c) => c.levelTag === '7° Básico · T2');
    const g7t3 = ACADEMY_COURSES.find((c) => c.levelTag === '7° Básico · T3');
    expect(g7t1).toBeTruthy();
    expect(g7t2).toBeTruthy();
    expect(g7t3).toBeTruthy();
    expect(g7t1?.description).toContain('2/4, 3/4 y 4/4');
    expect(g7t1?.description.toLowerCase()).toContain('lectura 1a');
    expect(g7t2?.description.toLowerCase()).toContain('pentatónica en 3 líneas');
    expect(g7t2?.description).toContain('6/8');
    expect(g7t3?.description).toContain('3:2');
    expect(g7t3?.description).toContain('Clave de Sol');
    expect(g7t3?.description).toContain('ABA');

    const g8t23 = ACADEMY_COURSES.find((c) => c.levelTag === '8° Básico · T2–T3');
    expect(g8t23).toBeTruthy();
    expect(g8t23?.title).toContain('Anatomía de la Canción');
    expect(g8t23?.title).toContain('Lead Sheets');
    expect(g8t23?.description).toContain('dórico/mixolidio');
    expect(g8t23?.description).toContain('I–V–vi–IV');
    expect(g8t23?.description).toContain('2ª voz en 3as');
    expect(g8t23?.title).not.toContain('Temperamento Justo');
    expect(g8t23?.description).not.toContain('Temperamento Justo');
    expect(g8t23?.description).not.toContain('análisis de parciales');

    // All 15 LilyPond 2027 AOT scores must be linked from Academy mission nodes (16/16 = 100% coverage)
    const linkedScoreIds = new Set<string>();
    let totalScoreNodes = 0;
    let lilyScoreNodes = 0;
    let legacyCurrNodes = 0;
    for (const course of ACADEMY_COURSES) {
      for (const node of course.nodes) {
        if (node.target.workspace === 'score') {
          totalScoreNodes += 1;
          if (node.target.scoreId.startsWith('lp:')) {
            lilyScoreNodes += 1;
            linkedScoreIds.add(node.target.scoreId);
          } else if (node.target.scoreId.startsWith('curr:')) {
            legacyCurrNodes += 1;
          }
        }
      }
    }
    expect(totalScoreNodes).toBe(16);
    expect(lilyScoreNodes).toBe(16);
    expect(legacyCurrNodes).toBe(0);
    expect(linkedScoreIds.size).toBe(15);
  });
});
