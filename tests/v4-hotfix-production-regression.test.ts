import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileMusicXML } from '@rhythm-academy/score-compiler';
import {
  createAudioEngine,
  resolvePublicAssetUrl,
} from '../src/engine/AudioBridge';
import { findLilyPondScoreById } from '../src/lilypond/lilypondCatalog';
import {
  createLilyPondExercise,
  createMusicXmlExercise,
  resolveKeyboardBindingMode,
  resolveSessionExecutionPolicy,
} from '../src/lilypond/activeExercise';

const ROOT_DIR = resolve(__dirname, '..');

describe('v4.2.1 Hotfix — BASE_URL resolution, AudioWorklet fallback, exercise coherence & assessment integrity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves rhythm-audio-worklet.js cleanly across GitHub Pages subpaths, docente/, root /, and relative ./ URLs', () => {
    expect(
      resolvePublicAssetUrl(
        'rhythm-audio-worklet.js',
        '/RhythmAcademy/',
        'https://nicochiang.github.io/RhythmAcademy/'
      )
    ).toBe('https://nicochiang.github.io/RhythmAcademy/rhythm-audio-worklet.js');

    expect(
      resolvePublicAssetUrl(
        '/rhythm-audio-worklet.js',
        '/RhythmAcademy/docente/',
        'https://nicochiang.github.io/RhythmAcademy/docente/'
      )
    ).toBe('https://nicochiang.github.io/RhythmAcademy/docente/rhythm-audio-worklet.js');

    // Relative base without trailing slash on subpath must preserve /RhythmAcademy/
    expect(
      resolvePublicAssetUrl(
        'rhythm-audio-worklet.js',
        './',
        'https://nicochiang.github.io/RhythmAcademy'
      )
    ).toBe('https://nicochiang.github.io/RhythmAcademy/rhythm-audio-worklet.js');

    expect(
      resolvePublicAssetUrl(
        'rhythm-audio-worklet.js',
        './',
        'https://nicochiang.github.io/RhythmAcademy/index.html'
      )
    ).toBe('https://nicochiang.github.io/RhythmAcademy/rhythm-audio-worklet.js');

    expect(
      resolvePublicAssetUrl(
        'rhythm-audio-worklet.js',
        '/',
        'https://nicochiang.github.io/'
      )
    ).toBe('https://nicochiang.github.io/rhythm-audio-worklet.js');

    expect(resolvePublicAssetUrl('rhythm-audio-worklet.js', '/RhythmAcademy', '')).toBe(
      '/RhythmAcademy/rhythm-audio-worklet.js'
    );
  });

  it('never breaks startSession or startReferencePlayback after playPreviewNote and falls back cleanly when AudioWorklet fails', async () => {
    let fakeTimeSec = 1.0;
    let resumeCalls = 0;
    let oscStarts = 0;

    class MockGainNode {
      gain = {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      connect = vi.fn();
      disconnect = vi.fn();
    }

    class MockOscillatorNode {
      type = 'sine';
      frequency = {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      connect = vi.fn();
      disconnect = vi.fn();
      start = vi.fn(() => {
        oscStarts += 1;
      });
      stop = vi.fn();
    }

    class MockAudioContext {
      sampleRate = 48000;
      state: AudioContextState = 'suspended';
      destination = {};
      audioWorklet = {
        addModule: vi.fn(async () => {
          throw new Error('Simulated 404 or CSP block');
        }),
      };
      get currentTime() {
        return fakeTimeSec;
      }
      resume = vi.fn(async () => {
        resumeCalls += 1;
        this.state = 'running';
      });
      close = vi.fn(async () => {
        this.state = 'closed';
      });
      createGain = vi.fn(() => new MockGainNode());
      createOscillator = vi.fn(() => new MockOscillatorNode());
    }

    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: { href: 'https://nicochiang.github.io/RhythmAcademy/' },
    });
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const lp = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!;
    const engine = createAudioEngine();

    // Repro: user strikes virtual metallophone BEFORE starting playback or evaluation
    engine.playPreviewNote(60, 0.8);
    expect(oscStarts).toBeGreaterThan(0);

    // Must NOT throw "AudioWorklet no inicializado" and must resume + run fallback scheduler
    const refBounds = await engine.startReferencePlayback({
      score: lp.scoreIr,
      speedFactor: 1.0,
      countInBeats: 2,
      loop: { enabled: false, startMeasure: 1, endMeasure: 4 },
      metronomeMuted: false,
    });
    expect(resumeCalls).toBeGreaterThan(0);
    expect(refBounds.countInDurationRealMs).toBeGreaterThan(0);

    const snapDuringCountIn = engine.getClockSnapshot();
    expect(snapDuringCountIn.isPlaying).toBe(true);
    expect(snapDuringCountIn.inCountIn).toBe(true);
    expect(snapDuringCountIn.countInRemainingBeats).toBe(2);

    // Advance hardware clock past count-in and verify score time moves forward
    fakeTimeSec += refBounds.countInDurationRealMs / 1000 + 0.5;
    const snapInScore = engine.getClockSnapshot();
    expect(snapInScore.inCountIn).toBe(false);
    expect(snapInScore.scoreTimeMs).toBeGreaterThan(300);

    await engine.stopReferencePlayback();

    // Also verify practice/evaluation session starts cleanly on the same engine instance
    const sessBounds = await engine.startSession({
      score: lp.scoreIr,
      speedFactor: 1.0,
      countInBeats: 2,
      loop: { enabled: false, startMeasure: 1, endMeasure: 4 },
      metronomeMuted: false,
    });
    expect(sessBounds.countInDurationRealMs).toBeGreaterThan(0);
    expect(engine.getClockSnapshot().isPlaying).toBe(true);

    engine.dispose();
  });

  it('maintains a single source of truth between active exercise metadata, ScoreIR, and visible renderer (LilyPond vs MusicXML)', () => {
    const lpEntry = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!;
    const lpState = createLilyPondExercise(lpEntry);
    expect(lpState.rendererKind).toBe('lilypond');
    expect(lpState.lilyPondEntry?.id).toBe('01_7b_t1_lectura_1a');
    expect(lpState.meterLabel).toBe('2/4, 3/4, 4/4');
    expect(lpState.baseBpm).toBe(88);
    expect(lpState.playableEventCount).toBe(lpEntry.manifest.score_meta.note_event_count);

    // Switch to L1-01 Pulso (MusicXML curriculum) — must clear LilyPond entry completely
    const l1Xml = readFileSync(
      resolve(ROOT_DIR, 'assets/curriculum/L1_01_pulso_negras_corcheas.musicxml'),
      'utf8'
    );
    const l1Ir = compileMusicXML(l1Xml);
    const l1State = createMusicXmlExercise(l1Ir, l1Xml);
    expect(l1State.rendererKind).toBe('verovio');
    expect(l1State.lilyPondEntry).toBeNull();
    expect(l1State.title).toBe(l1Ir.metadata.title);
    expect(l1State.meterLabel).toBe('4/4');
    expect(l1State.baseBpm).toBe(92);
    expect(l1State.playableEventCount).toBe(
      l1Ir.events.filter((ev) => !ev.is_rest).length
    );

    // Switch to L-MEL-01 Solfeo Básico en Do Mayor (melodic MusicXML curriculum)
    const melXml = readFileSync(
      resolve(ROOT_DIR, 'assets/curriculum/L_MEL_01_solfeo_do_mayor.musicxml'),
      'utf8'
    );
    const melIr = compileMusicXML(melXml);
    const melState = createMusicXmlExercise(melIr, melXml);
    expect(melState.rendererKind).toBe('verovio');
    expect(melState.lilyPondEntry).toBeNull();
    expect(melState.hasMelodicPitch).toBe(true);
    expect(melState.baseBpm).toBe(84);
    expect(melState.playableEventCount).toBe(
      melIr.events.filter((ev) => !ev.is_rest).length
    );

    // Verify App.tsx wires single-source-of-truth loading & deduplicated controls
    const appSrc = readFileSync(resolve(ROOT_DIR, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('loadCompiledScore(compiled, firstItem.musicxml_path_or_inline, null)');
    expect(appSrc).toContain('loadCompiledScore(compiled, item.musicxml_path_or_inline, null)');
    expect(appSrc).toContain('showInlineRehearsalControls={controlsCollapsed}');
    expect(appSrc).toContain('isAssessmentMode={isAssessmentMode}');
  });

  it('enforces Certified Assessment integrity and prevents A Tempo from silently freezing into Wait Mode', () => {
    // Certified Assessment MUST disable untimed/wait mode and allow count-in + metronome
    const assessment = resolveSessionExecutionPolicy({
      isAssessmentMode: true,
      practiceMode: 'wait_mode',
      untimedTrainingMode: true,
      countInEnabled: true,
      metronomeMuted: false,
    });
    expect(assessment.effectiveWaitMode).toBe(false);
    expect(assessment.effectiveUntimedTraining).toBe(false);
    expect(assessment.hideTrainingControls).toBe(true);
    expect(assessment.useCountIn).toBe(true);
    expect(assessment.effectiveMetronomeMuted).toBe(false);

    // Practice A Tempo MUST run count-in + metronome without freezing
    const practiceATempo = resolveSessionExecutionPolicy({
      isAssessmentMode: false,
      practiceMode: 'a_tempo',
      untimedTrainingMode: false,
      countInEnabled: true,
      metronomeMuted: false,
    });
    expect(practiceATempo.effectiveWaitMode).toBe(false);
    expect(practiceATempo.useCountIn).toBe(true);
    expect(practiceATempo.effectiveMetronomeMuted).toBe(false);

    // Practice Wait Mode explicitly activates step-by-step wait
    const practiceWait = resolveSessionExecutionPolicy({
      isAssessmentMode: false,
      practiceMode: 'wait_mode',
      untimedTrainingMode: true,
      countInEnabled: true,
      metronomeMuted: false,
    });
    expect(practiceWait.effectiveWaitMode).toBe(true);
    expect(practiceWait.useCountIn).toBe(false);
    expect(practiceWait.effectiveMetronomeMuted).toBe(true);
  });

  it('resolves Space/J/F rhythm keys and A–K metallophone keys with zero collision', () => {
    const rhythmicSingle = resolveKeyboardBindingMode({
      inputSource: 'keyboard',
      hasMelodicPitch: false,
      melodicMode: false,
      metallophoneOpen: true,
      metallophoneKeyboardEnabled: true,
      twoHandMode: false,
    });
    expect(rhythmicSingle.rhythmKeysEnabled).toBe(true);
    expect(rhythmicSingle.metallophoneKeysEnabled).toBe(false);
    expect(rhythmicSingle.mode).toBe('rhythmic_single');

    const rhythmicTwoHand = resolveKeyboardBindingMode({
      inputSource: 'keyboard',
      hasMelodicPitch: false,
      melodicMode: false,
      metallophoneOpen: false,
      metallophoneKeyboardEnabled: false,
      twoHandMode: true,
    });
    expect(rhythmicTwoHand.rhythmKeysEnabled).toBe(true);
    expect(rhythmicTwoHand.metallophoneKeysEnabled).toBe(false);
    expect(rhythmicTwoHand.mode).toBe('rhythmic_two_hand');

    const melodicActive = resolveKeyboardBindingMode({
      inputSource: 'keyboard',
      hasMelodicPitch: true,
      melodicMode: true,
      metallophoneOpen: true,
      metallophoneKeyboardEnabled: true,
      twoHandMode: false,
    });
    expect(melodicActive.rhythmKeysEnabled).toBe(false);
    expect(melodicActive.metallophoneKeysEnabled).toBe(true);
    expect(melodicActive.mode).toBe('melodic_metallophone');

    const midiMode = resolveKeyboardBindingMode({
      inputSource: 'midi',
      hasMelodicPitch: true,
      melodicMode: true,
      metallophoneOpen: true,
      metallophoneKeyboardEnabled: true,
      twoHandMode: false,
    });
    expect(midiMode.rhythmKeysEnabled).toBe(false);
    expect(midiMode.metallophoneKeysEnabled).toBe(false);
  });

  it('does not report a phantom count-in when count-in is disabled (Sin conteo) on the fallback scheduler', async () => {
    let fakeTimeSec = 2.0;

    class MockGainNode {
      gain = {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      connect = vi.fn();
      disconnect = vi.fn();
    }

    class MockOscillatorNode {
      type = 'sine';
      frequency = {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      connect = vi.fn();
      disconnect = vi.fn();
      start = vi.fn();
      stop = vi.fn();
    }

    class MockAudioContext {
      sampleRate = 48000;
      state: AudioContextState = 'suspended';
      destination = {};
      audioWorklet = {
        addModule: vi.fn(async () => {
          throw new Error('Simulated 404 or CSP block');
        }),
      };
      get currentTime() {
        return fakeTimeSec;
      }
      resume = vi.fn(async () => {
        this.state = 'running';
      });
      close = vi.fn(async () => {
        this.state = 'closed';
      });
      createGain = vi.fn(() => new MockGainNode());
      createOscillator = vi.fn(() => new MockOscillatorNode());
    }

    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: { href: 'https://nicochiang.github.io/RhythmAcademy/' },
    });
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const lp = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!;
    const engine = createAudioEngine();

    await engine.startSession({
      score: lp.scoreIr,
      speedFactor: 1.0,
      countInBeats: 0,
      loop: { enabled: false, startMeasure: 1, endMeasure: 4 },
      metronomeMuted: false,
    });

    const immediateSnap = engine.getClockSnapshot();
    expect(immediateSnap.inCountIn).toBe(false);
    expect(immediateSnap.countInRemainingBeats).toBe(0);

    fakeTimeSec += 0.6;
    expect(engine.getClockSnapshot().scoreTimeMs).toBeGreaterThan(0);

    await engine.stopSession();
    engine.dispose();
  });

  it('keeps melodic exercises out of rhythmic key mode and guards Wait/stop regressions', () => {
    const melodicPointer = resolveKeyboardBindingMode({
      inputSource: 'keyboard',
      hasMelodicPitch: true,
      melodicMode: true,
      metallophoneOpen: false,
      metallophoneKeyboardEnabled: false,
      twoHandMode: false,
    });
    expect(melodicPointer.mode).toBe('melodic_pointer');
    expect(melodicPointer.rhythmKeysEnabled).toBe(false);
    expect(melodicPointer.metallophoneKeysEnabled).toBe(false);

    const bridgeSrc = readFileSync(resolve(ROOT_DIR, 'src/engine/AudioBridge.ts'), 'utf8');
    const inCountInGuardCount =
      bridgeSrc.split('const inCountIn = hasCountIn && rawElapsedRealMs < 0;').length - 1;
    expect(inCountInGuardCount).toBeGreaterThanOrEqual(2);
    expect(bridgeSrc).toContain('this.fallbackPendingBeats = [];');

    const appSrc = readFileSync(resolve(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const handleStopIdx = appSrc.indexOf('const handleStop = useCallback(');
    expect(handleStopIdx).toBeGreaterThan(-1);
    const wasRefIdx = appSrc.indexOf('const wasRef = isReferenceRef.current;', handleStopIdx);
    const clearRefIdx = appSrc.indexOf('isReferenceRef.current = false;', handleStopIdx);
    expect(wasRefIdx).toBeGreaterThan(handleStopIdx);
    expect(clearRefIdx).toBeGreaterThan(wasRefIdx);
  });
});
