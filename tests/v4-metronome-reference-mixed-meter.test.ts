import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => undefined),
}));

import {
  buildMetronomeSchedule,
  TauriAudioEngine,
  WebAudioEngine,
  type MuteBarsConfig,
} from '../src/engine/AudioBridge';
import { ACADEMY_COURSES } from '../src/gamification/eloAcademyStore';
import {
  resolveMissionMutePreset,
  resolveMuteBarsBadgeState,
} from '../src/lilypond/activeExercise';
import { findLilyPondScoreById } from '../src/lilypond/lilypondCatalog';

const ROOT_DIR = resolve(__dirname, '..');

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}

function installFakeWindowAndStorage() {
  vi.stubGlobal('window', {
    localStorage: makeMemoryStorage(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout,
    clearTimeout,
  });
}

function createMockAudioContext() {
  return {
    sampleRate: 48000,
    state: 'running',
    destination: {},
    currentTime: 1,
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    createGain: () => ({
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }),
    createOscillator: () => ({
      type: 'sine',
      frequency: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }),
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
});

afterEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  vi.unstubAllGlobals();
});

describe('Reference playback continuous metronome, safe MUTE BARS default, and mixed-meter continuity', () => {
  it('WebAudioEngine.startReferencePlayback forces continuous unmuted clicks even when Mute Bars is 2+2 or 1+1', async () => {
    installFakeWindowAndStorage();
    const score = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!.scoreIr;
    const postedMessages: Array<Record<string, unknown>> = [];
    const fakeWorkletNode = {
      port: {
        postMessage: vi.fn((msg: Record<string, unknown>) => {
          postedMessages.push(msg);
        }),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };

    const engine = new WebAudioEngine();
    (engine as unknown as { ctx: unknown; workletNode: unknown; initialized: boolean }).ctx =
      createMockAudioContext();
    (engine as unknown as { workletNode: unknown }).workletNode = fakeWorkletNode;
    (engine as unknown as { initialized: boolean }).initialized = true;

    for (const preset of [
      { mode: 'periodic', playBars: 2, muteBars: 2 } as MuteBarsConfig,
      { mode: 'periodic', playBars: 1, muteBars: 1 } as MuteBarsConfig,
    ]) {
      const snapshot = { ...preset };
      postedMessages.length = 0;

      await engine.startReferencePlayback({
        score,
        speedFactor: 1.0,
        countInBeats: 2,
        loop: { enabled: false, startMeasure: 1, endMeasure: 8 },
        metronomeMuted: false,
        muteBars: preset,
      });

      const refMsg = postedMessages.find((m) => m.type === 'start-reference');
      expect(refMsg).toBeDefined();
      const countInEvents = refMsg!.countInEvents as Array<{ muted?: boolean }>;
      const scoreEvents = refMsg!.scoreEvents as Array<{ muted?: boolean }>;
      expect(countInEvents).toHaveLength(2);
      expect(scoreEvents).toHaveLength(25);
      expect(countInEvents.every((ev) => ev.muted === false)).toBe(true);
      expect(scoreEvents.every((ev) => ev.muted === false)).toBe(true);
      // Caller practice config object is never mutated.
      expect(preset).toEqual(snapshot);
    }

    engine.dispose();
  });

  it('TauriAudioEngine sends absolute unmuted reference clicks and exact non-duplicated session clicks at 0.75x', async () => {
    installFakeWindowAndStorage();
    const score = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!.scoreIr;
    const engine = new TauriAudioEngine();

    // 1. Escuchar ejemplo with Mute Bars 2+2 and 1+1 -> all 27 clicks unmuted & absolute
    for (const muteBars of [
      { mode: 'periodic', playBars: 2, muteBars: 2 } as MuteBarsConfig,
      { mode: 'periodic', playBars: 1, muteBars: 1 } as MuteBarsConfig,
    ]) {
      invokeMock.mockClear();
      await engine.startReferencePlayback({
        score,
        speedFactor: 1.0,
        countInBeats: 2,
        loop: { enabled: false, startMeasure: 1, endMeasure: 8 },
        metronomeMuted: false,
        muteBars,
      });

      const refCall = invokeMock.mock.calls.find(
        (c) => c[0] === 'audio_start_reference_playback'
      );
      expect(refCall).toBeDefined();
      const payload = (refCall![1] as { payload: Record<string, unknown> }).payload;
      expect(payload.beat_schedule_is_absolute_ms).toBe(true);
      expect(payload.count_in_duration_ms as number).toBeCloseTo((2 * 60000) / 88, 3);

      const schedule = payload.beat_schedule as Array<{
        time_ms: number;
        accent: string;
        muted: boolean;
      }>;
      expect(schedule).toHaveLength(27); // 2 count-in + 25 score beats
      expect(schedule.every((ev) => ev.muted === false)).toBe(true);
    }

    // 2. Practice session at 0.75x with Mute Bars Off -> single count-in, exact 0.75x spacing
    invokeMock.mockClear();
    await engine.startSession({
      score,
      speedFactor: 0.75,
      countInBeats: 2,
      loop: { enabled: false, startMeasure: 1, endMeasure: 8 },
      metronomeMuted: false,
      muteBars: { mode: 'off', playBars: 4, muteBars: 0 },
    });

    const sessionCall = invokeMock.mock.calls.find((c) => c[0] === 'audio_start_session');
    expect(sessionCall).toBeDefined();
    const sPayload = (sessionCall![1] as { payload: Record<string, unknown> }).payload;
    expect(sPayload.beat_schedule_is_absolute_ms).toBe(true);

    const expectedBeatMs = 60000 / 88 / 0.75;
    expect(sPayload.count_in_duration_ms as number).toBeCloseTo(2 * expectedBeatMs, 3);

    const sSchedule = sPayload.beat_schedule as Array<{
      time_ms: number;
      accent: string;
      muted: boolean;
    }>;
    expect(sSchedule).toHaveLength(27);
    expect(sSchedule.every((ev) => ev.muted === false)).toBe(true);
    for (let i = 1; i < sSchedule.length; i++) {
      expect(sSchedule[i].time_ms - sSchedule[i - 1].time_ms).toBeCloseTo(expectedBeatMs, 3);
    }

    engine.dispose();
  });

  it('emits every single beat with zero gaps across mixed meters (2/4->3/4->4/4, 2/4->6/8, 5/8->7/8) when Mute Bars is Off', () => {
    // 1. 01_7b_t1_lectura_1a: 2/4 (2 bars = 4) + 3/4 (3 bars = 9) + 4/4 (3 bars = 12) = 25 beats
    const lectura1a = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!.scoreIr;
    const sched1a = buildMetronomeSchedule(
      lectura1a,
      2,
      1.0,
      { enabled: false, startMeasure: 1, endMeasure: 8 },
      { muteBars: { mode: 'off', playBars: 4, muteBars: 0 } }
    );
    expect(sched1a.scoreEvents).toHaveLength(25);
    expect(sched1a.scoreEvents.every((ev) => !ev.muted)).toBe(true);

    const expectedBeatSec = 60 / 88;
    for (let i = 1; i < sched1a.scoreEvents.length; i++) {
      const dt = sched1a.scoreEvents[i].timeSec - sched1a.scoreEvents[i - 1].timeSec;
      expect(dt).toBeCloseTo(expectedBeatSec, 5);
    }
    expect(sched1a.scoreEvents.map((ev) => ev.accent)).toEqual([
      // m1-m2 (2/4)
      'strong', 'weak',
      'strong', 'weak',
      // m3-m5 (3/4)
      'strong', 'weak', 'weak',
      'strong', 'weak', 'weak',
      'strong', 'weak', 'weak',
      // m6-m8 (4/4)
      'strong', 'weak', 'medium', 'weak',
      'strong', 'weak', 'medium', 'weak',
      'strong', 'weak', 'medium', 'weak',
    ]);

    // 2. 02_7b_t2_contraste_pentatonica: 2/4 (4 bars = 8) + 6/8 (4 bars = 8 dotted-quarter pulses) = 16
    const contraste = findLilyPondScoreById('lp:02_7b_t2_contraste_pentatonica')!.scoreIr;
    const sched02 = buildMetronomeSchedule(
      contraste,
      2,
      1.0,
      { enabled: false, startMeasure: 1, endMeasure: 8 },
      { muteBars: { mode: 'off', playBars: 4, muteBars: 0 } }
    );
    expect(sched02.scoreEvents).toHaveLength(16);
    expect(sched02.scoreEvents.every((ev) => !ev.muted)).toBe(true);

    // 3. 14_L5_01_metricas_irregulares: 5/8 (2 bars = 4 pulses) + 7/8 (3 bars = 9 pulses) = 13
    const irregulares = findLilyPondScoreById('lp:14_L5_01_metricas_irregulares')!.scoreIr;
    const sched14 = buildMetronomeSchedule(
      irregulares,
      2,
      1.0,
      { enabled: false, startMeasure: 1, endMeasure: 5 },
      { muteBars: { mode: 'off', playBars: 4, muteBars: 0 } }
    );
    expect(sched14.scoreEvents).toHaveLength(13);
    expect(sched14.scoreEvents.every((ev) => !ev.muted)).toBe(true);
  });

  it('defaults MUTE BARS to Off on base reading nodes, preserves explicit gap-click node c1_n3, and shows active badge wiring', () => {
    const allNodes = ACADEMY_COURSES.flatMap((c) => c.nodes);
    const lecturaNode = allNodes.find((n) => n.id === 'c1_n1');
    const gapClickNode = allNodes.find((n) => n.id === 'c1_n3');

    expect(lecturaNode).toBeDefined();
    expect(lecturaNode!.target.workspace).toBe('score');
    if (lecturaNode!.target.workspace === 'score') {
      expect(resolveMissionMutePreset(lecturaNode!.target.mutePreset)).toBe('off');
    }
    expect(gapClickNode).toBeDefined();
    expect(gapClickNode!.target.workspace).toBe('score');
    if (gapClickNode!.target.workspace === 'score') {
      expect(resolveMissionMutePreset(gapClickNode!.target.mutePreset)).toBe('2_2');
    }

    // Every other score mission without explicit mutePreset resolves cleanly to 'off'.
    for (const node of allNodes) {
      if (node.id === 'c1_n3' || node.target.workspace !== 'score') continue;
      expect(resolveMissionMutePreset(node.target.mutePreset)).toBe('off');
    }

    // Practice badge visibility rules
    expect(
      resolveMuteBarsBadgeState({
        isAssessmentMode: false,
        isReferencePlaying: false,
        mutePreset: 'off',
      })
    ).toBeNull();
    expect(
      resolveMuteBarsBadgeState({
        isAssessmentMode: true,
        isReferencePlaying: false,
        mutePreset: '2_2',
      })
    ).toBeNull();
    expect(
      resolveMuteBarsBadgeState({
        isAssessmentMode: false,
        isReferencePlaying: false,
        mutePreset: '2_2',
      })?.text
    ).toBe('Mute Bars activo: 2+2');
    expect(
      resolveMuteBarsBadgeState({
        isAssessmentMode: false,
        isReferencePlaying: true,
        mutePreset: '2_2',
      })?.text
    ).toBe('Mute Bars (2+2) · pausado en ejemplo');

    // Verify App.tsx wires mission reset, unmuted reference playback, and visible badge.
    const appSrc = readFileSync(resolve(ROOT_DIR, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('setMutePreset(resolveMissionMutePreset(t.mutePreset))');
    expect(appSrc).toContain("muteBars: buildMuteBarsConfig('off')");
    expect(appSrc).toContain('data-testid="mute-bars-active-badge"');
  });
});
