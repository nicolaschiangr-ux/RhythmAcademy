import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileMusicXML } from '@rhythm-academy/score-compiler';
import { evaluatePerformance, type UserInputEvent } from '@rhythm-academy/judge-core';
import {
  WebAudioEngine,
  detectPitchYIN,
  parseWebMidiMessage,
} from '../src/engine/AudioBridge';
import { ReportView } from '../src/components/ReportView';
import { buildEditorialReportHTML } from '../src/classroom/exporters';
import {
  detectLocalLilyPond,
  formatLocalLilyPondBadge,
  parseLilyPondVersionNumber,
} from '../src/lilypond/localLilyPondBridge';

const ROOT_DIR = resolve(__dirname, '..');

const MELODIC_4_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Control Melódico Continuo 4/4</work-title></work>
  <part-list><score-part id="P1"><part-name>Voz</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="120"/></direction>
      <note id="m1_n1"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="m1_n2"><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="m1_n3"><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note id="m1_n4"><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

function makeSineBuffer(freqHz: number, sampleRate: number, length: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.7;
  }
  return out;
}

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
    clear: () => {
      store.clear();
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    },
  };
}

describe('Phase 4C — Continuous Mic/YIN, Loopback, Web MIDI & Tauri Desktop Hardening', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('computes and displays cents ONLY on continuous microphone/YIN input (0 cents/¢ on discrete keyboard & MIDI)', () => {
    const sr = 48_000;
    const score = compileMusicXML(MELODIC_4_XML);
    const noteEvents = score.events.filter((e) => !e.is_rest && !e.is_grace);
    expect(noteEvents.length).toBe(4);

    // Detune each note intentionally: +18¢, +12¢, -14¢, +20¢
    const detuneCents = [18, 12, -14, 20];
    const inputs: UserInputEvent[] = [];

    noteEvents.forEach((ev, idx) => {
      const midi = ev.pitch!.midi;
      const idealHz = 440 * Math.pow(2, (midi - 69) / 12);
      const detunedHz = idealHz * Math.pow(2, detuneCents[idx] / 1200);
      const detected = detectPitchYIN(makeSineBuffer(detunedHz, sr, 2048), sr);
      expect(detected).not.toBeNull();
      expect(detected!.midiNote).toBe(midi);

      inputs.push({
        timestamp_ms: ev.onset_ms,
        type: 'onset',
        velocity_norm: 0.8,
        source: 'microphone',
        midi_note: detected!.midiNote,
        pitch_hz: detected!.frequencyHz,
        pitch_cents_off: detected!.centsOff,
      });
      inputs.push({
        timestamp_ms: ev.release_ms - 40,
        type: 'release',
        velocity_norm: 0,
        source: 'microphone',
        midi_note: detected!.midiNote,
      });
    });

    const report = evaluatePerformance(score, inputs, {
      profile: 'Estudiante',
      evaluatePitch: true,
      evaluateDynamics: false,
    });

    expect(report.pitch_summary).not.toBeNull();
    expect(report.pitch_summary!.evaluated_events).toBe(4);
    expect(report.pitch_summary!.mean_cents_error).toBeCloseTo(9.0, 0);
    expect(report.pitch_summary!.abs_cents_error).toBeCloseTo(16.0, 0);

    // Continuous microphone/YIN -> MUST render mean & absolute cents in ReportView & Carta HTML
    const micReportView = renderToStaticMarkup(
      createElement(ReportView, {
        report,
        scoreTitle: 'Control Melódico Continuo 4/4',
        speedFactor: 1,
        inputSource: 'microphone',
        hasMelodicPitch: true,
        onPracticeAgain: () => {},
        onClose: () => {},
      })
    );
    expect(micReportView).toContain('Entrada continua (Micrófono / YIN)');
    expect(micReportView).toContain('Error medio');
    expect(micReportView).toContain('Error absoluto medio');
    expect(micReportView).toContain('¢');

    const micHtml = buildEditorialReportHTML(report, {
      scoreTitle: 'Control Melódico Continuo 4/4',
      speedFactor: 1,
      inputSource: 'microphone',
      hasMelodicPitch: true,
    });
    expect(micHtml).toContain('Entrada continua (Micrófono / YIN)');
    expect(micHtml).toContain('Error medio');
    expect(micHtml).toContain('Error abs. medio');
    expect(micHtml).toContain('¢');
    expect(micHtml).toContain('+9.0');
    expect(micHtml).toContain('16.0');

    // Discrete keyboard & MIDI -> MUST render ZERO cents / ¢ anywhere
    for (const discreteSource of ['keyboard', 'midi'] as const) {
      const discreteView = renderToStaticMarkup(
        createElement(ReportView, {
          report,
          scoreTitle: 'Control Melódico Continuo 4/4',
          speedFactor: 1,
          inputSource: discreteSource,
          hasMelodicPitch: true,
          onPracticeAgain: () => {},
          onClose: () => {},
        })
      );
      expect(discreteView).not.toMatch(/\bcents\b|¢/i);

      const discreteHtml = buildEditorialReportHTML(report, {
        scoreTitle: 'Control Melódico Continuo 4/4',
        speedFactor: 1,
        inputSource: discreteSource,
        hasMelodicPitch: true,
      });
      expect(discreteHtml).not.toMatch(/\bcents\b|¢/i);
    }
  });

  it('persists loopback calibration offset, compensates timestamps, and preserves count-in & transport', async () => {
    const sampleRate = 48_000;
    let mockCurrentTimeSec = 10.0;
    const postedMessages: Array<Record<string, unknown>> = [];
    let workletMessageHandler: ((ev: { data: Record<string, unknown> }) => void) | null = null;
    const memoryStorage = makeMemoryStorage();

    class MockAudioWorkletNode {
      port = {
        onmessage: null as ((ev: { data: Record<string, unknown> }) => void) | null,
        postMessage: (msg: Record<string, unknown>) => {
          postedMessages.push(msg);
          if (msg.type === 'start-loopback-calibration' && msg.signal instanceof Float32Array) {
            const sig = msg.signal;
            const delaySamples = Math.round(0.036 * sampleRate); // 36.0 ms
            const recorded = new Float32Array(sig.length + delaySamples + 128);
            for (let i = 0; i < sig.length; i++) {
              recorded[i + delaySamples] = sig[i] * 0.78;
            }
            if (this.port.onmessage) {
              this.port.onmessage({
                data: {
                  type: 'loopback-complete',
                  recorded,
                  sampleRate,
                },
              });
            }
          }
        },
      };
      constructor() {
        queueMicrotask(() => {
          workletMessageHandler = this.port.onmessage;
        });
      }
      connect() {}
      disconnect() {}
    }

    class MockAudioContext {
      sampleRate = sampleRate;
      state = 'running';
      destination = {};
      audioWorklet = {
        addModule: vi.fn().mockResolvedValue(undefined),
      };
      get currentTime() {
        return mockCurrentTimeSec;
      }
      getOutputTimestamp() {
        return {
          contextTime: mockCurrentTimeSec,
          performanceTime: mockCurrentTimeSec * 1000,
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
      close = vi.fn().mockResolvedValue(undefined);
    }

    const fakeTrack = { stop: vi.fn() };
    const fakeStream = { getTracks: () => [fakeTrack] };

    vi.stubGlobal('window', {
      localStorage: memoryStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('AudioWorkletNode', MockAudioWorkletNode);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    const engine = new WebAudioEngine();
    const loopbackResult = await engine.runLoopbackCalibration();
    expect(loopbackResult.quality).toBe('valid');
    expect(Math.abs(loopbackResult.offset_ms - 36.0)).toBeLessThan(0.5);
    expect(Math.abs(engine.getCalibrationOffsetMs() - 36.0)).toBeLessThan(0.5);
    expect(memoryStorage.getItem('rhythm_academy_latency_offset_ms')).not.toBeNull();

    // Start session with 4-beat count-in at 120 BPM (2000 ms count-in, lead 80 ms)
    const score = compileMusicXML(MELODIC_4_XML);
    const bounds = await engine.startSession({
      score,
      speedFactor: 1,
      countInBeats: 4,
      loop: { enabled: false, startMeasure: 1, endMeasure: 1 },
      metronomeMuted: false,
      melodicPitchEnabled: true,
    });
    expect(bounds.countInDurationRealMs).toBeCloseTo(2000, 1);

    // During count-in (t = 10.50 s -> 420 ms after startFrame 10.08 s)
    mockCurrentTimeSec = 10.5;
    const countInSnap = engine.getClockSnapshot();
    expect(countInSnap.isPlaying).toBe(true);
    expect(countInSnap.inCountIn).toBe(true);
    expect(countInSnap.countInRemainingBeats).toBe(4);

    // Capture keyboard/MIDI timestamp compensation after count-in (t = 12.58 s -> 500 ms into score)
    mockCurrentTimeSec = 12.58;
    const scoreSnap = engine.getClockSnapshot();
    expect(scoreSnap.inCountIn).toBe(false);
    expect(scoreSnap.scoreTimeMs).toBeCloseTo(500, 0);

    const captured: UserInputEvent[] = [];
    engine.onInputEvent((ev) => captured.push(ev));
    // Simulate a MIDI noteon right at t = 12.58 s (500 ms into score) via worklet or MIDI
    expect(workletMessageHandler).toBeDefined();
    expect(postedMessages.some((m) => m.type === 'start')).toBe(true);

    // Test direct offset compensation via setInputSource('keyboard') and handleKeyEvent
    const keyListener = (vi.mocked(window.addEventListener).mock.calls.find(
      (c) => c[0] === 'keydown'
    )?.[1] ?? null) as ((e: Partial<KeyboardEvent>) => void) | null;
    expect(keyListener).not.toBeNull();
    keyListener?.({
      code: 'Space',
      repeat: false,
      timeStamp: 12_580,
      preventDefault: vi.fn(),
      target: null,
    });
    expect(captured.length).toBe(1);
    // Expected: 500 ms - 36.0 ms calibration offset ≈ 464 ms
    expect(captured[0].timestamp_ms).toBeCloseTo(500 - engine.getCalibrationOffsetMs(), 0);

    engine.dispose();
  });

  it('parses Web MIDI messages (noteon vel=0 as noteoff) and cleanly reconnects on statechange', async () => {
    // Pure parser checks across channels & message types
    expect(parseWebMidiMessage([0x90, 60, 100])).toEqual({
      type: 'onset',
      note: 60,
      velocityNorm: 100 / 127,
    });
    expect(parseWebMidiMessage([0x93, 64, 0])).toEqual({
      type: 'release',
      note: 64,
      velocityNorm: 0,
    });
    expect(parseWebMidiMessage([0x82, 67, 45])).toEqual({
      type: 'release',
      note: 67,
      velocityNorm: 0,
    });
    expect(parseWebMidiMessage([0xb0, 64, 127])).toBeNull(); // CC sustain ignored
    expect(parseWebMidiMessage([0xf8])).toBeNull(); // Timing clock ignored
    expect(parseWebMidiMessage(null)).toBeNull();

    // WebAudioEngine hot-plug reconnect lifecycle
    const mockPort: {
      id: string;
      name: string;
      onmidimessage: ((ev: { data: Uint8Array; timeStamp: number }) => void) | null;
    } = {
      id: 'midi-1',
      name: 'Teclado USB Aula',
      onmidimessage: null,
    };
    const inputs = new Map<string, typeof mockPort>([['midi-1', mockPort]]);
    const mockAccess = {
      inputs,
      onstatechange: null as (() => void) | null,
    };

    class MockAudioContext {
      sampleRate = 48_000;
      state = 'running';
      destination = {};
      audioWorklet = undefined;
      currentTime = 5.0;
      getOutputTimestamp() {
        return { contextTime: 5.0, performanceTime: 5000 };
      }
      createGain() {
        return {
          gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    vi.stubGlobal('window', {
      localStorage: makeMemoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('navigator', {
      requestMIDIAccess: vi.fn().mockResolvedValue(mockAccess),
    });

    const engine = new WebAudioEngine();
    const score = compileMusicXML(MELODIC_4_XML);
    await engine.setInputSource('midi');
    await engine.connectMidi('midi-1');
    await engine.startSession({
      score,
      speedFactor: 1,
      countInBeats: 0,
      loop: { enabled: false, startMeasure: 1, endMeasure: 1 },
      metronomeMuted: true,
      melodicPitchEnabled: true,
    });

    const received: UserInputEvent[] = [];
    engine.onInputEvent((ev) => received.push(ev));

    // Initial connection delivers noteon (A4=69) and noteon vel=0 (release)
    mockPort.onmidimessage?.({ data: new Uint8Array([0x90, 69, 96]), timeStamp: 5080 });
    mockPort.onmidimessage?.({ data: new Uint8Array([0x90, 69, 0]), timeStamp: 5200 });
    expect(received.length).toBe(2);
    expect(received[0].type).toBe('onset');
    expect(received[0].midi_note).toBe(69);
    expect(received[0].pitch_hz).toBeCloseTo(440, 2);
    expect(received[0].pitch_cents_off).toBe(0);
    expect(received[1].type).toBe('release');
    expect(received[1].midi_note).toBe(69);

    // Simulate USB disconnect & reconnect
    inputs.delete('midi-1');
    mockPort.onmidimessage = null;
    mockAccess.onstatechange?.();
    const reconnectedPort: typeof mockPort = {
      id: 'midi-1',
      name: 'Teclado USB Aula',
      onmidimessage: null,
    };
    inputs.set('midi-1', reconnectedPort);
    mockAccess.onstatechange?.();

    const rebound = reconnectedPort.onmidimessage as ((ev: { data: Uint8Array; timeStamp: number }) => void) | null;
    expect(typeof rebound).toBe('function');
    rebound?.({ data: new Uint8Array([0x90, 60, 88]), timeStamp: 5400 });
    expect(received.length).toBe(3);
    expect(received[2].midi_note).toBe(60);

    // Clean disposal detaches handlers
    engine.dispose();
    expect(mockAccess.onstatechange).toBeNull();
    expect(reconnectedPort.onmidimessage).toBeNull();
  });

  it('enforces strict Tauri CSP, bundle.active, zero GPLv3/AGPLv3 bundle entries, and clean LilyPond bridge', async () => {
    const conf = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'src-tauri/tauri.conf.json'), 'utf8')
    ) as {
      app: { security: { csp: string | null } };
      bundle: { active: boolean; targets: string[]; resources?: unknown; externalBin?: unknown };
    };

    const csp = conf.app.security.csp;
    expect(typeof csp).toBe('string');
    expect(csp).toBeTruthy();
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain('data:');
    expect(csp).toContain('blob:');
    expect(csp).toContain('https://script.google.com');
    expect(csp).toContain('https://script.googleusercontent.com');
    expect(csp).toContain("object-src 'none'");

    expect(conf.bundle.active).toBe(true);
    expect(conf.bundle.targets).toContain('nsis');
    expect(conf.bundle.resources).toBeUndefined();
    expect(conf.bundle.externalBin).toBeUndefined();

    // Bridge helpers
    expect(parseLilyPondVersionNumber('GNU LilyPond 2.26.0 (running Guile 3.0)')).toBe('2.26.0');
    expect(parseLilyPondVersionNumber('')).toBeNull();

    const webStatus = await detectLocalLilyPond({ isTauri: false });
    expect(webStatus.runtime).toBe('web');
    expect(webStatus.available).toBe(false);
    expect(webStatus.source).toBe('web-aot-only');
    expect(formatLocalLilyPondBadge(webStatus).label).toContain('Modo Web AOT');

    const tauriOk = await detectLocalLilyPond({
      isTauri: true,
      invokeFn: async () =>
        ({
          available: true,
          path: 'C:\\lilypond\\bin\\lilypond.exe',
          version: 'GNU LilyPond 2.26.0 (running Guile 3.0)',
          source: 'env:LILYPOND_BIN',
        }) as never,
    });
    expect(tauriOk.available).toBe(true);
    expect(formatLocalLilyPondBadge(tauriOk).tone).toBe('ok');
    expect(formatLocalLilyPondBadge(tauriOk).label).toContain('2.26.0');

    const tauriFail = await detectLocalLilyPond({
      isTauri: true,
      invokeFn: async () => {
        throw new Error('IPC error');
      },
    });
    expect(tauriFail.available).toBe(false);
    expect(tauriFail.source).toBe('ipc-unavailable');
    expect(formatLocalLilyPondBadge(tauriFail).tone).toBe('muted');
  });

  it('ships valid multi-resolution desktop icons synced with tauri.conf.json and release-desktop.yml', () => {
    const expectedIcons = [
      'icons/32x32.png',
      'icons/128x128.png',
      'icons/128x128@2x.png',
      'icons/icon.icns',
      'icons/icon.ico',
      'icons/icon.png',
    ];
    const conf = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'src-tauri/tauri.conf.json'), 'utf8')
    ) as { bundle: { icon: string[] } };
    expect(conf.bundle.icon).toEqual(expectedIcons);

    const pngChecks: Array<[string, number, number]> = [
      ['32x32.png', 32, 32],
      ['128x128.png', 128, 128],
      ['128x128@2x.png', 256, 256],
      ['icon.png', 512, 512],
    ];
    for (const [name, expW, expH] of pngChecks) {
      const buf = readFileSync(resolve(ROOT_DIR, 'src-tauri/icons', name));
      expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      expect(buf.readUInt32BE(16)).toBe(expW);
      expect(buf.readUInt32BE(20)).toBe(expH);
      expect(buf.length).toBeGreaterThan(name === '32x32.png' ? 500 : 2000);
    }

    const icoBuf = readFileSync(resolve(ROOT_DIR, 'src-tauri/icons/icon.ico'));
    expect(icoBuf.subarray(0, 4)).toEqual(Buffer.from([0x00, 0x00, 0x01, 0x00]));
    expect(icoBuf.readUInt16LE(4)).toBeGreaterThanOrEqual(5);
    expect(icoBuf.length).toBeGreaterThan(2000);

    const icnsBuf = readFileSync(resolve(ROOT_DIR, 'src-tauri/icons/icon.icns'));
    expect(icnsBuf.subarray(0, 4).toString('ascii')).toBe('icns');
    expect(icnsBuf.readUInt32BE(4)).toBe(icnsBuf.length);
    expect(icnsBuf.length).toBeGreaterThan(2000);

    const workflow = readFileSync(
      resolve(ROOT_DIR, '.github/workflows/release-desktop.yml'),
      'utf8'
    );
    expect(workflow).toContain('role: [teacher, student]');
    expect(workflow).toContain('Verify desktop multi-resolution icons');
    expect(workflow).toContain('--bundles nsis');
    expect(workflow).toContain('setup-win-x64.exe');
    expect(workflow).toContain('release-out/*.exe');
  });
});
