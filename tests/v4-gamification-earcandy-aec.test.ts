import { describe, expect, it } from 'vitest';
import { compileMusicXML } from '@rhythm-academy/score-compiler';
import {
  ACADEMY_COURSES,
  ELO_DOMAIN_ORDER,
  computeEloMatchUpdate,
  createInitialGamificationState,
  evaluateAchievements,
  getEloLeague,
  recordMissionOrPerformanceResult,
} from '../src/gamification/eloAcademyStore';
import {
  EarCandyEngine,
  JUST_OVERTONE_RATIOS,
  LYDIAN_PENTATONIC_HZ,
  computeEarCandyFrequencies,
} from '../src/engine/earCandy';
import { buildAecMusicXML, createDefaultAecConfig } from '../src/studio/aecGenerator';
import { buildPracticeStreakPayload, loadStreaksState, registerDailySessionActivity } from '../src/studio/practiceStreaks';
import { createInitialPortfolioState } from '../src/portfolio/portfolioStore';

describe('v4.1.0 — Calibrated 7-Axis Elo Academy, Ear-Candy DSP & AEC MusicXML Generator', () => {
  it('computes honest Elo updates (no inflationary floor), 6 sober mastery bands, and all 18 milestones', () => {
    expect(ACADEMY_COURSES.length).toBe(6);
    expect(ELO_DOMAIN_ORDER.length).toBe(7);
    const totalNodes = ACADEMY_COURSES.reduce((sum, c) => sum + c.nodes.length, 0);
    expect(totalNodes).toBe(24);

    // Sober mastery bands (preserving league IDs)
    expect(getEloLeague(1000)).toMatchObject({ id: 'bronce', title: 'Fundamentos' });
    expect(getEloLeague(1150)).toMatchObject({ id: 'plata', title: 'Inicial' });
    expect(getEloLeague(1300)).toMatchObject({ id: 'oro', title: 'Intermedio' });
    expect(getEloLeague(1500)).toMatchObject({ id: 'platino', title: 'Avanzado' });
    expect(getEloLeague(1750)).toMatchObject({ id: 'diamante', title: 'Pre-profesional' });
    expect(getEloLeague(2000)).toMatchObject({ id: 'maestro', title: 'Concertista' });

    // Honest Elo math without inflationary floor
    const win = computeEloMatchUpdate(1000, 1200, 95, 2);
    expect(win.delta).toBeGreaterThan(0);
    const expectedOverperformed = computeEloMatchUpdate(1400, 1000, 88, 35);
    expect(expectedOverperformed.delta).toBeLessThanOrEqual(0);

    // Mission progression & XP/levels
    let state = createInitialGamificationState();
    const out1 = recordMissionOrPerformanceResult(state, {
      nodeId: 'c1_n1',
      domain: 'pulse',
      challengeElo: 1200,
      scorePct: 96,
      label: 'Pulso Base 4/4',
      streakDays: 2,
      xpBase: 40,
    });
    state = out1.state;
    expect(out1.newCrowns).toBe(3);
    expect(state.nodeProgress['c1_n1'].crowns).toBe(3);
    expect(state.domainMatchesPlayed.pulse).toBe(1);
    expect(state.domainMatchesPlayed.intonation).toBe(0);
    expect(state.totalXp).toBeGreaterThan(40);
    expect(state.eloHistory.length).toBe(2);

    // Achievements evaluation (18 total)
    let streaks = loadStreaksState({
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    streaks = registerDailySessionActivity(streaks, 'practice_time', 60);
    const streakPayload = buildPracticeStreakPayload(streaks);
    const portfolio = createInitialPortfolioState();

    const achs = evaluateAchievements(state, streakPayload, portfolio);
    expect(achs.length).toBe(18);
    expect(achs.find((a) => a.id === 'streak_1')?.unlocked).toBe(true);
    expect(achs.find((a) => a.id === 'streak_1')?.progressPct).toBe(100);
    for (const a of achs) {
      expect(a.progressPct).toBeGreaterThanOrEqual(0);
      expect(a.progressPct).toBeLessThanOrEqual(100);
    }
  });

  it('generates valid MusicXML 4.0 exercises in AEC for scales (Galamian), intervals, and lip slurs', () => {
    const base = createDefaultAecConfig();

    const scaleRes = buildAecMusicXML({
      ...base,
      type: 'scale',
      scalePattern: 'major',
      galamianTurn: true,
      doubleRootLength: true,
    });
    const compiledScale = compileMusicXML(scaleRes.musicXml);
    expect(compiledScale.has_melodic_pitch).toBe(true);
    expect(compiledScale.events.filter((e) => !e.is_rest).length).toBeGreaterThanOrEqual(12);

    const intervalRes = buildAecMusicXML({
      ...base,
      type: 'interval',
      intervalSemitones: 7,
      returnToRoot: true,
      direction: 'up_down',
    });
    const compiledInterval = compileMusicXML(intervalRes.musicXml);
    expect(compiledInterval.events.filter((e) => !e.is_rest).length).toBeGreaterThanOrEqual(3);

    const lipRes = buildAecMusicXML({
      ...base,
      type: 'harmonic_series',
      rootMidi: 48,
      maxHarmonicPartial: 6,
      direction: 'up_down',
    });
    const compiledLip = compileMusicXML(lipRes.musicXml);
    expect(compiledLip.has_melodic_pitch).toBe(true);
    expect(compiledLip.events.filter((e) => !e.is_rest).length).toBeGreaterThanOrEqual(6);
  });

  it('computes pure Lydian / Just-Intonation Ear-Candy frequencies and respects micDucking', () => {
    expect(LYDIAN_PENTATONIC_HZ.length).toBe(8);
    expect(JUST_OVERTONE_RATIOS[4]).toBeCloseTo(1.5, 6);

    const nav = computeEarCandyFrequencies('nav', 0);
    expect(nav.length).toBe(2);
    expect(nav[1] / nav[0]).toBeCloseTo(1.5, 4);

    const crown3 = computeEarCandyFrequencies('crown_3');
    expect(crown3.length).toBe(6);
    expect(crown3[2] / crown3[1]).toBeCloseTo(1.25, 4);
    expect(crown3[3] / crown3[1]).toBeCloseTo(1.5, 4);

    const engine = new EarCandyEngine();
    engine.setMicDucking(true);
    expect(engine.isMicDucking()).toBe(true);
    engine.setMicDucking(false);
    expect(engine.isMicDucking()).toBe(false);
  });
});
