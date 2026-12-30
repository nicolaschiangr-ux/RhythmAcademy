import { describe, expect, it } from 'vitest';
import {
  estimateLoopbackLatency,
  generateLoopbackProbeSignal,
} from '../src/engine/dsp/loopbackCorrelation';
import { evaluateHumanCalibration } from '../src/engine/dsp/calibrationStats';
import { detectPitchYIN } from '../src/engine/dsp/yinPitch';
import {
  loadStoredLatencyOffsets,
  resolveInputSourceForDeviceType,
  saveStoredCalibrationResult,
  saveStoredLatencyOffset,
} from '../src/engine/AudioBridge';

function seededNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function makeSineWave(
  freqHz: number,
  sampleRate: number,
  lengthSamples: number
): Float32Array {
  const out = new Float32Array(lengthSamples);
  for (let i = 0; i < lengthSamples; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function makeDelayedRecording(
  signal: Float32Array,
  delaySamples: number,
  noiseAmp = 0.015,
  seed = 42
): Float32Array {
  const rand = seededNoise(seed);
  const rec = new Float32Array(signal.length + delaySamples + 1024);
  for (let i = 0; i < rec.length; i++) {
    rec[i] = rand() * noiseAmp;
  }
  for (let i = 0; i < signal.length; i++) {
    rec[i + delaySamples] += signal[i] * 0.85;
  }
  return rec;
}

describe('dsp-calibration v2 — Loopback, Human Calibration Stats & YIN Pitch', () => {
  it('estimates loopback latency within < 0.5 ms at 44100 Hz (30.00 ms) and 48000 Hz (42.50 ms) with light noise', () => {
    const cases = [
      { sampleRate: 44100, expectedMs: 30.0 },
      { sampleRate: 48000, expectedMs: 42.5 },
    ];

    for (const c of cases) {
      const probe = generateLoopbackProbeSignal(c.sampleRate, 8, 0.26);
      const delaySamples = Math.round((c.expectedMs / 1000) * c.sampleRate);
      const exactExpectedMs = (delaySamples / c.sampleRate) * 1000;
      const recorded = makeDelayedRecording(probe.signal, delaySamples, 0.015, c.sampleRate);

      const res = estimateLoopbackLatency(
        recorded,
        probe.template,
        probe.pulseEmitFrames,
        c.sampleRate
      );

      expect(res.mode).toBe('loopback');
      expect(res.quality).toBe('valid');
      expect(
        Math.abs(res.offset_ms - exactExpectedMs),
        `SR=${c.sampleRate} offset=${res.offset_ms} expected=${exactExpectedMs}`
      ).toBeLessThan(0.5);
      expect(res.mad_ms).toBeLessThan(1.0);
    }
  });

  it('evaluates human calibration runs: valid, unstable (MAD/SD > 18 ms), and out_of_range/Bluetooth warnings', () => {
    // 16 hits: first 4 are discarded warmup hits; remaining 12 centered tightly around +22 ms (MAD < 8 ms)
    const stableRaw = [
      5, 40, -10, 50,
      20, 23, 21, 24, 19, 25, 22, 20, 24, 21, 23, 22,
    ];
    const stable = evaluateHumanCalibration(stableRaw, 'usb_keyboard');
    expect(stable.mode).toBe('audio_only');
    expect(stable.quality).toBe('valid');
    expect(stable.mad_ms).toBeLessThan(8);
    expect(stable.offset_ms).toBeCloseTo(22, 0);
    expect(stable.warning).toBeNull();

    // Unstable run (MAD > 18 ms / SD > 18 ms)
    const unstableRaw = [
      0, 0, 0, 0,
      -20, 55, -15, 60, -30, 50, -10, 65, -25, 45, -5, 58,
    ];
    const unstable = evaluateHumanCalibration(unstableRaw, 'usb_keyboard');
    expect(unstable.quality).toBe('unstable');
    expect(unstable.mad_ms > 18 || unstable.std_dev_ms > 18).toBe(true);
    expect(unstable.warning).toBeTruthy();

    // Anomalous high offset / Bluetooth (+145 ms)
    const btRaw = [
      140, 145, 142, 148,
      144, 146, 145, 143, 147, 145, 144, 146, 145, 147, 143, 145,
    ];
    const bt = evaluateHumanCalibration(btRaw, 'bluetooth');
    expect(bt.quality).toBe('out_of_range');
    expect(bt.warning).toBeTruthy();

    // Anomalous negative offset (-35 ms) for USB keyboard
    const negRaw = [
      -35, -35, -35, -35,
      -34, -36, -35, -33, -37, -35, -34, -36, -35, -35, -34, -36,
    ];
    const neg = evaluateHumanCalibration(negRaw, 'usb_keyboard');
    expect(neg.quality).toBe('out_of_range');
    expect(neg.warning).toBeTruthy();
  });

  it('detects pure sine pitches with YIN (< 5 cents error, exact MIDI 69/60/67) at 44100 Hz and 48000 Hz', () => {
    const notes = [
      { label: 'A4', freqHz: 440.0, midi: 69 },
      { label: 'C4', freqHz: 261.625565, midi: 60 },
      { label: 'G4', freqHz: 391.9954, midi: 67 },
    ];
    const sampleRates = [44100, 48000];

    for (const sr of sampleRates) {
      for (const n of notes) {
        const buf = makeSineWave(n.freqHz, sr, 2048);
        const detected = detectPitchYIN(buf, sr);
        expect(detected, `${n.label}@${sr}`).not.toBeNull();
        expect(detected!.midiNote, `${n.label}@${sr} MIDI`).toBe(n.midi);
        expect(
          Math.abs(detected!.centsOff),
          `${n.label}@${sr} cents=${detected!.centsOff}`
        ).toBeLessThan(5);
      }
    }
  });

  it('isolates calibration offsets per input source and migrates legacy loopback offset only to microphone', () => {
    expect(resolveInputSourceForDeviceType('mic')).toBe('microphone');
    expect(resolveInputSourceForDeviceType('usb_midi')).toBe('midi');
    expect(resolveInputSourceForDeviceType('usb_keyboard')).toBe('keyboard');
    expect(resolveInputSourceForDeviceType('bluetooth', 'midi')).toBe('midi');

    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? (store.get(k) ?? null) : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      saveStoredLatencyOffset(110);
      saveStoredCalibrationResult({
        mode: 'loopback',
        offset_ms: 110,
        mad_ms: 1,
        iqr_ms: 2,
        std_dev_ms: 1.5,
        sample_count: 8,
        device_type: 'mic',
        quality: 'valid',
        warning: null,
        locked_by_teacher: false,
      });

      expect(loadStoredLatencyOffsets()).toEqual({
        keyboard: 0,
        midi: 0,
        microphone: 110,
      });

      // Reset and test legacy MIDI migration
      store.clear();
      saveStoredLatencyOffset(22);
      saveStoredCalibrationResult({
        mode: 'audio_only',
        offset_ms: 22,
        mad_ms: 2,
        iqr_ms: 3,
        std_dev_ms: 2.5,
        sample_count: 12,
        device_type: 'usb_midi',
        quality: 'valid',
        warning: null,
        locked_by_teacher: false,
      });

      expect(loadStoredLatencyOffsets()).toEqual({
        keyboard: 0,
        midi: 22,
        microphone: 0,
      });
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
