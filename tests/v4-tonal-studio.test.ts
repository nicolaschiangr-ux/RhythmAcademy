import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DampedPitchTracker,
  JUST_TEMPERAMENT_OFFSETS_CENTS,
  computeTargetFrequencyHz,
  createDefaultTunerConfig,
  detectTriadKeyCenter,
  evaluateFrequencyIntonation,
  formatNoteBySystem,
} from '../src/engine/dsp/temperament';
import { analyzeSpectrumAndHarmonics } from '../src/engine/dsp/spectralAnalyzer';
import {
  WaveformPitchBuffer,
  computeDynamicLinearityR2,
} from '../src/engine/dsp/waveformEnvelope';
import {
  ActivityPitchAggregator,
  PracticeCountdownTimer,
  buildPracticeStreakPayload,
  loadStreaksState,
  registerDailySessionActivity,
  sortPitchActivityList,
} from '../src/studio/practiceStreaks';
import {
  PedagogicalFsmEngine,
  createDefaultStudioMutableConfig,
  parseAndApplyAgentDirective,
} from '../src/studio/pedagogicalFsm';

const ROOT_DIR = resolve(__dirname, '..');

describe('v4.0.0 — TonalEnergy Studio DSP, Streaks, FSM & Offline Micro-Apps', () => {
  it('computes exact Equal, Just (+2/-14/+16c), OrchestralStrings, Custom temperaments and A4 calibration', () => {
    const cfg = createDefaultTunerConfig();
    expect(JUST_TEMPERAMENT_OFFSETS_CENTS[7]).toBe(2); // P5
    expect(JUST_TEMPERAMENT_OFFSETS_CENTS[4]).toBe(-14); // M3
    expect(JUST_TEMPERAMENT_OFFSETS_CENTS[3]).toBe(16); // m3

    // Equal temperament A4 = 440 Hz
    expect(computeTargetFrequencyHz(69, cfg)).toBeCloseTo(440, 4);

    // Custom A4 = 442 Hz
    const cfg442 = { ...cfg, a4_hz: 442 };
    expect(computeTargetFrequencyHz(69, cfg442)).toBeCloseTo(442, 4);

    // Just temperament relative to C (key_center_pc = 0)
    const cfgJust = { ...cfg, temperament: 'Just' as const, key_center_pc: 0 };
    const e4Equal = 440 * Math.pow(2, (64 - 69) / 12);
    const e4Just = computeTargetFrequencyHz(64, cfgJust);
    expect(1200 * Math.log2(e4Just / e4Equal)).toBeCloseTo(-14.0, 2);

    const g4Equal = 440 * Math.pow(2, (67 - 69) / 12);
    const g4Just = computeTargetFrequencyHz(67, cfgJust);
    expect(1200 * Math.log2(g4Just / g4Equal)).toBeCloseTo(2.0, 2);

    const eb4Equal = 440 * Math.pow(2, (63 - 69) / 12);
    const eb4Just = computeTargetFrequencyHz(63, cfgJust);
    expect(1200 * Math.log2(eb4Just / eb4Equal)).toBeCloseTo(16.0, 2);

    // OrchestralStrings: open strings (violin, viola, cello, contrabass) use chained fifths from A; non-open use Equal (0c)
    const cfgStr = { ...cfg, temperament: 'OrchestralStrings' as const };
    const e5Equal = 440 * Math.pow(2, (76 - 69) / 12);
    expect(1200 * Math.log2(computeTargetFrequencyHz(76, cfgStr) / e5Equal)).toBeCloseTo(2.0, 2);
    const e1Equal = 440 * Math.pow(2, (28 - 69) / 12);
    expect(1200 * Math.log2(computeTargetFrequencyHz(28, cfgStr) / e1Equal)).toBeCloseTo(2.0, 2);
    const e4Equal2 = 440 * Math.pow(2, (64 - 69) / 12);
    expect(computeTargetFrequencyHz(64, cfgStr)).toBeCloseTo(e4Equal2, 4);
    const f4Equal = 440 * Math.pow(2, (65 - 69) / 12);
    expect(computeTargetFrequencyHz(65, cfgStr)).toBeCloseTo(f4Equal, 4);

    // Custom temperament
    const customOffsets = Array(12).fill(0);
    customOffsets[5] = -7.5;
    const cfgCustom = {
      ...cfg,
      temperament: 'Custom' as const,
      key_center_pc: 0,
      custom_offsets_cents: customOffsets,
    };
    expect(1200 * Math.log2(computeTargetFrequencyHz(65, cfgCustom) / f4Equal)).toBeCloseTo(
      -7.5,
      2
    );
  });

  it('resolves pitch deviation to 0.1 cent, notation systems, triad detection, and damped tracking', () => {
    const cfg = createDefaultTunerConfig();
    const flatHz = 440 * Math.pow(2, -1.1 / 1200);
    const res = evaluateFrequencyIntonation(flatHz, cfg);
    expect(res).not.toBeNull();
    expect(res?.note).toBe('A');
    expect(res?.centsDeviation).toBe(-1.1);
    expect(res?.isInTune).toBe(true);

    // Notation systems
    expect(formatNoteBySystem(0, 4, 'fixed_solfege').displayNote).toBe('Do');
    expect(formatNoteBySystem(4, 4, 'fixed_solfege').displayNote).toBe('Mi');
    expect(formatNoteBySystem(7, 4, 'movable_solfege', 7).displayNote).toBe('Do');
    expect(formatNoteBySystem(11, 4, 'germanic').displayNote).toBe('H');

    // Auto-detect triad root & inversions
    const cMajInv1 = detectTriadKeyCenter([64, 67, 72]); // E4 G4 C5
    expect(cMajInv1).toMatchObject({ rootName: 'C', quality: 'major', inversion: 1 });
    const aMinInv2 = detectTriadKeyCenter([52, 57, 60]); // E3 A3 C4
    expect(aMinInv2).toMatchObject({ rootName: 'A', quality: 'minor', inversion: 2 });

    // DampedPitchTracker driven strictly by audioTimeSec
    const tracker = new DampedPitchTracker();
    const p1 = tracker.update(
      { frequencyHz: 440, clarity: 0.96, rmsAmplitude: 0.2, audioTimeSec: 1.0 },
      cfg
    );
    const p2 = tracker.update(
      { frequencyHz: 440.1, clarity: 0.96, rmsAmplitude: 0.2, audioTimeSec: 1.5 },
      cfg
    );
    expect(p1?.in_tune_sustain_sec).toBe(0);
    expect(p2?.in_tune_sustain_sec).toBeCloseTo(0.5, 2);
  });

  it('analyzes multi-harmonic wind spectrum (0-10 kHz, 8 partials, +2c 3rd harmonic, dominance)', () => {
    const sampleRate = 44100;
    const len = 4096;
    const f0 = 261.625565; // C4
    const samples = new Float32Array(len);

    // Build harmonic series with fundamental strongest (symmetric wind criterion)
    const amps = [0.6, 0.25, 0.14, 0.08, 0.04, 0.02, 0.01, 0.005];
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      let val = 0;
      for (let h = 1; h <= 8; h++) {
        val += amps[h - 1] * Math.sin(2 * Math.PI * f0 * h * t);
      }
      samples[i] = val;
    }

    const res = analyzeSpectrumAndHarmonics(samples, sampleRate, f0, {
      a4Hz: 440,
      audioTimeSec: 2.0,
    });

    expect(res.harmonics.partials.length).toBe(8);
    expect(res.harmonics.partials[0].amplitude_db).toBe(0);
    expect(res.harmonics.partials[1].amplitude_db).toBeLessThan(0);
    expect(res.harmonics.partials[2].cents_offset).toBeCloseTo(2.0, 0);
    expect(res.harmonics.fundamental_dominance_ok).toBe(true);
    expect(res.harmonics.tone_brightness).toBeGreaterThanOrEqual(0);
    expect(res.harmonics.tone_brightness).toBeLessThanOrEqual(1);
    expect(res.spectrum.freqs_hz[res.spectrum.freqs_hz.length - 1]).toBeLessThanOrEqual(10000);
  });

  it('measures dynamic linearity R², legato gaps, and splits Timed Events after >1.5s silence', () => {
    const linearRamp = Array.from({ length: 20 }, (_, i) => 0.8 - i * 0.035);
    const bumpyRamp = linearRamp.map((v, i) => v + (i % 2 === 0 ? 0.14 : -0.14));
    expect(computeDynamicLinearityR2(linearRamp)).toBeGreaterThan(0.99);
    expect(computeDynamicLinearityR2(bumpyRamp)).toBeLessThan(0.75);

    const buf = new WaveformPitchBuffer();
    buf.setTimespanMs(10000);
    buf.push({ audio_time_sec: 0.1, rms_amplitude: 0.3, cents_deviation: 0, pitch_zone: 'in_tune', midi: 60 });
    buf.push({ audio_time_sec: 0.2, rms_amplitude: 0.002, cents_deviation: null, pitch_zone: 'silence', midi: null });
    buf.push({ audio_time_sec: 0.35, rms_amplitude: 0.3, cents_deviation: 1, pitch_zone: 'in_tune', midi: 60 });
    const splitBefore = buf.push({
      audio_time_sec: 1.2,
      rms_amplitude: 0.001,
      cents_deviation: null,
      pitch_zone: 'silence',
      midi: null,
    });
    expect(splitBefore.silenceSplitTriggered).toBe(false);

    const splitAfter = buf.push({
      audio_time_sec: 2.0,
      rms_amplitude: 0.001,
      cents_deviation: null,
      pitch_zone: 'silence',
      midi: null,
    });
    expect(splitAfter.silenceSplitTriggered).toBe(true);

    const payload = buf.getAnalysisPayload();
    expect(payload.legato_gaps_count).toBe(1);
    expect(payload.pitch_stability_score).toBeGreaterThan(0.9);
  });

  it('tracks streaks, 5 daily goal rings, smiley transitions, countdown timer, and pitch sorting', () => {
    let state = loadStreaksState({
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    const day1 = new Date(2026, 11, 28, 10, 0, 0);
    const day2 = new Date(2026, 11, 29, 10, 0, 0);

    state = registerDailySessionActivity(state, 'metronome', 120, day1);
    state = registerDailySessionActivity(state, 'metronome', 600, day2);
    state = registerDailySessionActivity(state, 'recorder', 3, day2);
    state = registerDailySessionActivity(state, 'analysis', 600, day2);
    state = registerDailySessionActivity(state, 'te_sounds', 600, day2);

    const payload = buildPracticeStreakPayload(state, day2);
    expect(payload.current_streak_days).toBe(2);
    expect(payload.best_streak_days).toBe(2);
    expect(payload.rings_completion_percentage.metronome).toBe(100);
    expect(payload.rings_completion_percentage.recorder).toBe(100);
    expect(payload.rings_completion_percentage.practice_time).toBe(100);
    expect(payload.smiley_state).toBe('open_big_smile');

    // PracticeCountdownTimer strictly by audioTimeSec
    const timer = new PracticeCountdownTimer();
    timer.start(10, 5.0);
    expect(timer.tick(10.0)).toMatchObject({ remainingSec: 5, justExpired: false, running: true });
    expect(timer.tick(15.2)).toMatchObject({ remainingSec: 0, justExpired: true, running: false });

    // ActivityPitchAggregator & sorting
    const agg = new ActivityPitchAggregator();
    const basePitch = {
      note: 'C',
      display_note: 'C',
      octave: 4,
      midi: 60,
      written_note: 'C',
      written_octave: 4,
      frequency_hz: 261.63,
      target_hz: 261.63,
      cents_deviation: 0,
      is_in_tune: true,
      pitch_zone: 'in_tune' as const,
      temperament: 'Equal' as const,
      key_center: 'C',
      clarity: 0.95,
      rms_amplitude: 0.25,
      tone_brightness: 0.4,
      tone_consistency: 0.9,
      in_tune_sustain_sec: 1,
      note_start_cents: 0,
      last_interval_semitones: null,
      last_interval_cents: null,
      audio_time_sec: 0,
    };
    agg.recordSample({ ...basePitch, midi: 67, audio_time_sec: 0.1 }, 0.4);
    agg.recordSample({ ...basePitch, midi: 60, is_in_tune: false, cents_deviation: -15, audio_time_sec: 0.2 }, 0.1);
    const hiddenShort = sortPitchActivityList(agg.getAllStats(), 'tuning_desc', true);
    expect(hiddenShort.length).toBe(1);
    expect(hiddenShort[0].midi).toBe(67);
    expect(agg.splitTimedPassageIfSilent(2.5)).not.toBeNull();
  });

  it('runs PedagogicalFsmEngine transitions and all 7 slash directives deterministically', () => {
    let cfg = createDefaultStudioMutableConfig();
    for (const cmd of [
      '/set-temperament type:"Just" key_center:C',
      '/configure-tuner mode:"Strings" range:"Ultra-Fine" damping:"Slow"',
      '/start-metronome bpm:112 meter:"3/4" accent:true',
      '/run-assistant mode:"BarSilencing" audible_bars:2 silent_bars:2',
      '/generate-exercise type:"Harmonic Series" direction:"Up/Down" rules:["2xRootLength"]',
      '/analyze-spectral action:"freeze_comparison"',
      '/record-internal action:"stop_and_save"',
    ]) {
      const r = parseAndApplyAgentDirective(cmd, cfg);
      expect(r.ok, cmd).toBe(true);
      cfg = r.config;
    }
    expect(cfg.tuner.temperament).toBe('Just');
    expect(cfg.tuner.range).toBe('Ultra-Fine');
    expect(cfg.metronome_bpm).toBe(112);
    expect(cfg.bar_silencing).toEqual({ mode: 'Consistent', audible: 2, silent: 2 });
    expect(cfg.active_exercise?.rules).toContain('2xRootLength');
    expect(cfg.spectral_freeze_requested).toBe(true);
    expect(cfg.record_internal_action).toBe('stop_and_save');

    const fsm = new PedagogicalFsmEngine();
    const outPitch = {
      note: 'A',
      display_note: 'A',
      octave: 4,
      midi: 69,
      written_note: 'A',
      written_octave: 4,
      frequency_hz: 443,
      target_hz: 440,
      cents_deviation: 11.8,
      is_in_tune: false,
      pitch_zone: 'sharp_ok' as const,
      temperament: 'Equal' as const,
      key_center: 'C',
      clarity: 0.9,
      rms_amplitude: 0.25,
      tone_brightness: 0.5,
      tone_consistency: 0.8,
      in_tune_sustain_sec: 0,
      note_start_cents: 11.8,
      last_interval_semitones: null,
      last_interval_cents: null,
      audio_time_sec: 0,
    };
    const bufOk = {
      timespan_ms: 5000,
      rms_amplitude: 0.25,
      pitch_stability_score: 0.92,
      legato_gaps_count: 0,
      out_of_tune_events: 0,
      dynamic_slope_linearity: 0.95,
    };

    // DIAGNOSTIC -> REMEDIATION after >2.0s out of tune (> ±8.0c)
    for (let t = 0; t <= 2.5; t += 0.5) {
      fsm.step({
        pitch: { ...outPitch, audio_time_sec: t },
        harmonics: null,
        audioBuffer: bufOk,
        beatVariancePct: 1,
        metronomeBpm: 96,
        audioTimeSec: t,
      });
    }
    expect(fsm.getSnapshot().state).toBe('REMEDIATION_STATE');

    // REMEDIATION -> EVALUATION after >=1.5s stable (<= ±5.0c)
    const inPitch = { ...outPitch, cents_deviation: 1.2, is_in_tune: true, pitch_zone: 'in_tune' as const };
    for (let t = 3.0; t <= 5.0; t += 0.5) {
      fsm.step({
        pitch: { ...inPitch, audio_time_sec: t },
        harmonics: null,
        audioBuffer: bufOk,
        beatVariancePct: 1,
        metronomeBpm: 96,
        audioTimeSec: t,
      });
    }
    expect(fsm.getSnapshot().state).toBe('EVALUATION_STATE');

    // EVALUATION -> LOGGING after >=3.0s with >85% in-tune
    for (let t = 5.5; t <= 9.0; t += 0.5) {
      fsm.step({
        pitch: { ...inPitch, audio_time_sec: t },
        harmonics: null,
        audioBuffer: bufOk,
        beatVariancePct: 1,
        metronomeBpm: 96,
        audioTimeSec: t,
      });
    }
    expect(fsm.getSnapshot().state).toBe('LOGGING_STATE');

    // Also verify EVALUATION -> REMEDIATION when legato_gaps_count > 3
    const fsmLegato = new PedagogicalFsmEngine();
    for (let t = 0; t <= 2.0; t += 0.5) {
      fsmLegato.step({
        pitch: { ...inPitch, audio_time_sec: t },
        harmonics: null,
        audioBuffer: bufOk,
        beatVariancePct: 1,
        metronomeBpm: 104,
        audioTimeSec: t,
      });
    }
    expect(fsmLegato.getSnapshot().state).toBe('EVALUATION_STATE');
    const legatoRes = fsmLegato.step({
      pitch: { ...inPitch, audio_time_sec: 2.5 },
      harmonics: null,
      audioBuffer: { ...bufOk, legato_gaps_count: 4 },
      beatVariancePct: 1,
      metronomeBpm: 104,
      audioTimeSec: 2.5,
    });
    expect(legatoRes.snapshot.state).toBe('REMEDIATION_STATE');
    expect(legatoRes.newCommands).toContain('/start-metronome bpm:104 meter:"4/4" accent:true');
    expect(legatoRes.newCommands).toContain(
      '/run-assistant mode:"BarSilencing" audible_bars:2 silent_bars:2'
    );
  });

  it('exports offline HTML5 Micro-Apps launcher + 7 apps with zero CDN references and zero setInterval', () => {
    execFileSync(process.execPath, [resolve(ROOT_DIR, 'scripts/export-micro-apps.mjs')], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });

    const outDir = resolve(ROOT_DIR, 'dist-micro-apps/01_MICRO_APPS_MUSICALES');
    const files = [
      '00_Portafolio_Musical_ICLG_Launcher.html',
      '01_TE_Tuner_Espectral_ICLG.html',
      '02_PulsoLab_3_2_Asistente.html',
      '03_Metalofono_Virtual_25_DUA.html',
      '04_Oido_Funcional_Charts_TSDD.html',
      '05_Radar_3D_4Stems_AB.html',
      '06_Soundpainting_Stop_Engine.html',
      '07_Spotting_Critica_ABP_IA.html',
      'INDEX_MICRO_APPS_2027.json',
      'README_01_MICRO_APPS_MUSICALES.md',
    ];
    for (const file of files) {
      const full = resolve(outDir, file);
      expect(existsSync(full), `Missing ${file}`).toBe(true);
      const text = readFileSync(full, 'utf8');
      if (file.endsWith('.html')) {
        expect(text).not.toMatch(/setInterval\s*\(/);
        expect(text).not.toMatch(/https?:\/\//);
      }
    }
  });
});
