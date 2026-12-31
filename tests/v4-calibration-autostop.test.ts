import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => undefined),
}));

import {
  CALIBRATION_TARGET_TAPS,
  TauriAudioEngine,
  WebAudioEngine,
  type CalibrationResultV2,
  type CalibrationStatus,
  type IAudioEngine,
} from '../src/engine/AudioBridge';
import { CalibrationModal } from '../src/components/CalibrationModal';
import { createCalibrationModalController } from '../src/components/calibrationModalLifecycle';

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
  const storage = makeMemoryStorage();
  const win = {
    localStorage: storage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout,
    clearTimeout,
  };
  vi.stubGlobal('window', win);
  return { win, storage };
}

function installFakeRaf() {
  let nextId = 1;
  const active = new Map<number, FrameRequestCallback>();
  const requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    active.set(id, cb);
    return id;
  });
  const cancelAnimationFrame = vi.fn((id: number) => {
    active.delete(id);
  });
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);
  return { active, requestAnimationFrame, cancelAnimationFrame };
}

function createMockAudioContext(getTimeSec: () => number) {
  const gainNodes: Array<{ gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn> }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const createGain = () => {
    const node = {
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    gainNodes.push(node);
    return node;
  };
  const createOscillator = () => ({
    type: 'sine',
    frequency: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  });
  return {
    sampleRate: 48000,
    state: 'running',
    destination: {},
    get currentTime() {
      return getTimeSec();
    },
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    createGain,
    createOscillator,
    gainNodes,
  };
}

function makeFakeStatus(rawErrorsMs: number[], result: CalibrationResultV2 | null = null): CalibrationStatus {
  return {
    totalTaps: rawErrorsMs.length,
    discardedTaps: Math.min(rawErrorsMs.length, 4),
    targetTaps: CALIBRATION_TARGET_TAPS,
    lastErrorMs: rawErrorsMs[rawErrorsMs.length - 1] ?? null,
    medianOffsetMs: result?.offset_ms ?? null,
    rawErrorsMs: [...rawErrorsMs],
    complete: rawErrorsMs.length >= CALIBRATION_TARGET_TAPS,
    result,
  };
}

afterEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  vi.unstubAllGlobals();
});

describe('Calibration Metronome Auto-Stop (Tauri Native, Web Audio, Worklet & Modal)', () => {
  it('TauriAudioEngine stops native metronome after 16 accepted taps and fixes 1-based totalTaps', async () => {
    installFakeWindowAndStorage();
    invokeMock.mockResolvedValue(undefined);
    const engine = new TauriAudioEngine();
    await engine.setCalibrationOffsetMs(10);

    let tapCounter = 0;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'audio_start_latency_calibration') return { active: true };
      if (cmd === 'audio_stop_session') return { is_running: false };
      if (cmd === 'audio_tap_calibration') {
        tapCounter++;
        const completed = tapCounter === CALIBRATION_TARGET_TAPS;
        return {
          tap_index: tapCounter,
          total_beats: CALIBRATION_TARGET_TAPS,
          discarded: tapCounter <= 4,
          delta_ms: 22.5,
          kept_deltas_ms: tapCounter > 4 ? Array(tapCounter - 4).fill(22.5) : [],
          current_median_ms: tapCounter > 4 ? 22.5 : null,
          completed,
          result_v2: completed
            ? {
                mode: 'audio_only',
                offset_ms: 22.5,
                mad_ms: 0,
                iqr_ms: 0,
                std_dev_ms: 0,
                sample_count: 12,
                device_type: 'usb_midi',
                quality: 'valid',
                warning: null,
                locked_by_teacher: false,
              }
            : null,
        };
      }
      return undefined;
    });

    await engine.startLatencyCalibration(100);
    // Start always clears any prior native session first.
    expect(invokeMock).toHaveBeenCalledWith('audio_stop_session');
    invokeMock.mockClear();

    let lastStatus: CalibrationStatus | null = null;
    for (let i = 1; i <= CALIBRATION_TARGET_TAPS; i++) {
      lastStatus = await engine.tapCalibration();
      expect(lastStatus.totalTaps).toBe(i);
    }

    expect(lastStatus?.complete).toBe(true);
    expect(lastStatus?.totalTaps).toBe(16);
    expect(lastStatus?.result?.quality).toBe('valid');
    expect(engine.getCalibrationOffsetMs()).toBe(22.5);
    expect(invokeMock.mock.calls.filter((c) => c[0] === 'audio_stop_session')).toHaveLength(1);

    // Stop is idempotent.
    await engine.stopLatencyCalibration();
    await engine.stopLatencyCalibration();
    engine.dispose();
  });

  it('TauriAudioEngine stops native metronome after 16 rejected unstable taps and preserves prior offset', async () => {
    installFakeWindowAndStorage();
    invokeMock.mockResolvedValue(undefined);
    const engine = new TauriAudioEngine();
    await engine.setCalibrationOffsetMs(14.5);

    let tapCounter = 0;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'audio_start_latency_calibration') return { active: true };
      if (cmd === 'audio_stop_session') return { is_running: false };
      if (cmd === 'audio_tap_calibration') {
        tapCounter++;
        const delta = tapCounter % 2 === 0 ? 110 : -110;
        const completed = tapCounter === CALIBRATION_TARGET_TAPS;
        return {
          tap_index: tapCounter,
          total_beats: CALIBRATION_TARGET_TAPS,
          discarded: tapCounter <= 4,
          delta_ms: delta,
          kept_deltas_ms: [],
          current_median_ms: 0,
          completed,
          result_v2: completed
            ? {
                mode: 'audio_only',
                offset_ms: 0,
                mad_ms: 110,
                iqr_ms: 220,
                std_dev_ms: 110,
                sample_count: 12,
                device_type: 'usb_midi',
                quality: 'unstable',
                warning: 'Inestable (>18 ms)',
                locked_by_teacher: false,
              }
            : null,
        };
      }
      return undefined;
    });

    await engine.startLatencyCalibration(100);
    invokeMock.mockClear();

    let finalStatus: CalibrationStatus | null = null;
    for (let i = 1; i <= CALIBRATION_TARGET_TAPS; i++) {
      finalStatus = await engine.tapCalibration();
    }

    expect(finalStatus?.complete).toBe(true);
    expect(finalStatus?.result?.quality).toBe('unstable');
    expect(engine.getCalibrationOffsetMs()).toBe(14.5);
    expect(invokeMock.mock.calls.filter((c) => c[0] === 'audio_stop_session')).toHaveLength(1);

    // Restarting after rejection stops any residual session BEFORE starting a new one.
    invokeMock.mockClear();
    tapCounter = 0;
    await engine.startLatencyCalibration(100);
    expect(invokeMock.mock.calls.map((c) => c[0])).toEqual([
      'audio_stop_session',
      'audio_start_latency_calibration',
    ]);
    engine.dispose();
  });

  it('WebAudioEngine stops worklet metronome on both accepted and unstable completion and prevents double loops', async () => {
    installFakeWindowAndStorage();
    installFakeRaf();
    let nowSec = 1;
    const fakeCtx = createMockAudioContext(() => nowSec);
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
    (engine as unknown as { ctx: unknown; workletNode: unknown; initialized: boolean }).ctx = fakeCtx;
    (engine as unknown as { workletNode: unknown }).workletNode = fakeWorkletNode;
    (engine as unknown as { initialized: boolean }).initialized = true;
    await engine.setCalibrationOffsetMs(9);

    // Scenario A: 16 consistent accepted taps
    await engine.startLatencyCalibration(100);
    postedMessages.length = 0;
    for (let i = 0; i < CALIBRATION_TARGET_TAPS; i++) {
      nowSec = 1.12 + i * 0.6 + 0.015;
      const st = await engine.tapCalibration();
      if (i === CALIBRATION_TARGET_TAPS - 1) {
        expect(st.complete).toBe(true);
        expect(st.result?.quality).toBe('valid');
      }
    }
    expect(postedMessages.some((m) => m.type === 'stop')).toBe(true);
    expect(postedMessages.some((m) => m.type === 'stop-loopback-calibration')).toBe(true);

    // Extra tap after completion does not emit extra taps or errors.
    const extra = await engine.tapCalibration();
    expect(extra.totalTaps).toBe(16);

    // Scenario B: 16 unstable rejected taps
    await engine.setCalibrationOffsetMs(9);
    await engine.startLatencyCalibration(100);
    postedMessages.length = 0;
    for (let i = 0; i < CALIBRATION_TARGET_TAPS; i++) {
      const jitter = i % 2 === 0 ? 0.14 : -0.14;
      nowSec = 1.12 + i * 0.6 + jitter;
      const st = await engine.tapCalibration();
      if (i === CALIBRATION_TARGET_TAPS - 1) {
        expect(st.complete).toBe(true);
        expect(st.result?.quality).toBe('unstable');
      }
    }
    expect(postedMessages.some((m) => m.type === 'stop')).toBe(true);
    expect(engine.getCalibrationOffsetMs()).toBe(9);
    engine.dispose();
  });

  it('WebAudioEngine cancels fallback scheduler rAF and disconnects gain on completion and restart', async () => {
    installFakeWindowAndStorage();
    const raf = installFakeRaf();
    let nowSec = 1;
    const fakeCtx = createMockAudioContext(() => nowSec);

    const engine = new WebAudioEngine();
    (engine as unknown as { ctx: unknown; workletNode: unknown; initialized: boolean; useFallbackScheduler: boolean }).ctx = fakeCtx;
    (engine as unknown as { workletNode: unknown }).workletNode = null;
    (engine as unknown as { initialized: boolean }).initialized = true;
    (engine as unknown as { useFallbackScheduler: boolean }).useFallbackScheduler = true;

    await engine.startLatencyCalibration(100);
    expect(raf.active.size).toBe(1);
    const firstSessionGain = fakeCtx.gainNodes[0];

    // Restarting must cancel prior rAF loop so only ONE loop exists.
    await engine.startLatencyCalibration(100);
    expect(raf.cancelAnimationFrame).toHaveBeenCalled();
    expect(firstSessionGain.disconnect).toHaveBeenCalled();
    expect(raf.active.size).toBe(1);

    // Finish with 16 taps (unstable to also verify rejection stops fallback scheduler).
    for (let i = 0; i < CALIBRATION_TARGET_TAPS; i++) {
      const jitter = i % 2 === 0 ? 0.13 : -0.13;
      nowSec = 1.12 + i * 0.6 + jitter;
      await engine.tapCalibration();
    }

    expect(raf.active.size).toBe(0);
    expect(engine.getLastCalibrationResult()?.quality).toBe('unstable');
    const secondSessionGain = fakeCtx.gainNodes.find((g) => g !== firstSessionGain && g.disconnect.mock.calls.length > 0);
    expect(secondSessionGain).toBeDefined();
    engine.dispose();
  });

  it('CalibrationModal controller stops audio on accepted completion, rejected completion, tab switch, cancel, and teardown', async () => {
    let taps = 0;
    let nextQuality: CalibrationResultV2['quality'] = 'valid';
    const stopLatencyCalibration = vi.fn(async () => undefined);
    const startLatencyCalibration = vi.fn(async () => undefined);
    const stopMic = vi.fn(async () => undefined);
    const engineMock = {
      startLatencyCalibration,
      stopLatencyCalibration,
      stopMic,
      getInputSource: () => 'keyboard' as const,
      tapCalibration: vi.fn(async () => {
        taps++;
        const raw = Array.from({ length: taps }, (_, i) => (nextQuality === 'unstable' ? (i % 2 === 0 ? 120 : -120) : 18));
        const res: CalibrationResultV2 | null =
          taps === CALIBRATION_TARGET_TAPS
            ? {
                mode: 'audio_only',
                offset_ms: nextQuality === 'unstable' ? 0 : 18,
                mad_ms: nextQuality === 'unstable' ? 120 : 0,
                iqr_ms: nextQuality === 'unstable' ? 240 : 0,
                std_dev_ms: nextQuality === 'unstable' ? 120 : 0,
                sample_count: 12,
                device_type: 'usb_midi',
                quality: nextQuality,
                warning: nextQuality === 'unstable' ? 'Inestable' : null,
                locked_by_teacher: false,
              }
            : null;
        return makeFakeStatus(raw, res);
      }),
    };

    const calibratingStates: boolean[] = [];
    let draftOffset = 7;
    const ctrl = createCalibrationModalController(engineMock, {
      onCalibratingChange: (v) => calibratingStates.push(v),
      onDraftOffsetChange: (v) => {
        draftOffset = v;
      },
    });

    // 1. Accepted completion auto-stops
    taps = 0;
    nextQuality = 'valid';
    await ctrl.startAudioOnly(100);
    stopLatencyCalibration.mockClear();
    for (let i = 0; i < CALIBRATION_TARGET_TAPS; i++) {
      await ctrl.recordTap({ deviceType: 'usb_midi', locked: false, savedOffsetMs: 7 });
    }
    expect(ctrl.isCalibrating()).toBe(false);
    expect(draftOffset).toBe(18);
    expect(stopLatencyCalibration).toHaveBeenCalledTimes(1);

    // 2. Rejected unstable completion auto-stops and preserves saved offset
    taps = 0;
    nextQuality = 'unstable';
    await ctrl.startAudioOnly(100);
    stopLatencyCalibration.mockClear();
    for (let i = 0; i < CALIBRATION_TARGET_TAPS; i++) {
      await ctrl.recordTap({ deviceType: 'usb_midi', locked: false, savedOffsetMs: 7 });
    }
    expect(ctrl.isCalibrating()).toBe(false);
    expect(draftOffset).toBe(7);
    expect(stopLatencyCalibration).toHaveBeenCalledTimes(1);

    // 3. Tab switch stops calibration & temporary mic monitor
    await ctrl.startAudioOnly(100);
    stopLatencyCalibration.mockClear();
    await ctrl.switchTab('loopback', 'audio_only', false);
    expect(ctrl.isCalibrating()).toBe(false);
    expect(stopLatencyCalibration).toHaveBeenCalledTimes(1);

    await ctrl.switchTab('audio_only', 'microphone', true);
    expect(stopMic).toHaveBeenCalledTimes(1);

    // 4. Cancel / Escape / Unmount teardown stops everything
    await ctrl.startAudioOnly(100);
    stopLatencyCalibration.mockClear();
    stopMic.mockClear();
    await ctrl.teardown(true);
    expect(ctrl.isCalibrating()).toBe(false);
    expect(stopLatencyCalibration).toHaveBeenCalledTimes(1);
    expect(stopMic).toHaveBeenCalledTimes(1);
  });

  it('CalibrationModal UI exposes Detener calibración, Escape handler, unmount cleanup, and worklet silences click voices', () => {
    const fakeEngine = {
      getCalibrationOffsetMs: () => 0,
      getCalibrationDeviceType: () => 'usb_midi',
      getLastCalibrationResult: () => null,
      getMicCalibration: () => ({ ppRms: 0.015, ffRms: 0.25 }),
      isTeacherLocked: () => false,
      onLatencyBeat: () => () => undefined,
      onMicLevel: () => () => undefined,
      stopLatencyCalibration: async () => undefined,
      stopMic: async () => undefined,
      getInputSource: () => 'keyboard',
    } as unknown as IAudioEngine;

    const html = renderToStaticMarkup(
      createElement(CalibrationModal, {
        open: true,
        engine: fakeEngine,
        onClose: () => undefined,
        onSaved: () => undefined,
      })
    );
    expect(html).toContain('Calibración profesional de latencia');

    const modalSrc = readFileSync(resolve(ROOT_DIR, 'src/components/CalibrationModal.tsx'), 'utf8');
    expect(modalSrc).toContain('Detener calibración');
    expect(modalSrc).toContain("e.key === 'Escape'");
    expect(modalSrc).toContain('ctrl.teardown(micActiveRef.current)');
    expect(modalSrc).toContain('Detener loopback');

    const workletSrc = readFileSync(resolve(ROOT_DIR, 'public/rhythm-audio-worklet.js'), 'utf8');
    expect(workletSrc).toContain('silenceClickVoices()');
    const stopBlockMatch = workletSrc.match(/case 'stop':\s*\{[\s\S]*?break;/);
    expect(stopBlockMatch?.[0]).toContain('this.silenceClickVoices()');
    expect(stopBlockMatch?.[0]).toContain('this.loopbackActive = false');
    expect(workletSrc).not.toContain('setInterval(');
  });
});
