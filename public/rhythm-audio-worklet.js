/**
 * RhythmAcademy AudioWorkletProcessor (v2)
 *
 * Strictly sample-accurate audio engine running on the Web Audio rendering thread:
 * 1. Synthesizes metronome clicks directly from `currentFrame / sampleRate`
 *    (strong 1320 Hz, medium 990 Hz, weak 660 Hz, subdivision 880 Hz),
 *    supporting count-in, A-B looping, and Mute Bars (visual beat without audio).
 * 2. Echo gate suppresses speaker->mic false onsets for ~28 ms after audible clicks.
 * 3. Acoustic loopback calibration mode plays 8 chirps and captures raw mic audio.
 * 4. Reference playback synthesizer ("Escuchar ejemplo"):
 *    - Voice 1: high clave/woodblock (1080 / 2450 Hz)
 *    - Voice 2: low tom/snare (230 Hz + noise transient)
 *    - Melodic: triangle + sine tuned to 440 * 2^((midi - 69) / 12) respecting Gate Ratio & dynamics.
 * 5. Wait Mode transport freeze/resume anchored to exact sample frames.
 * 6. Microphone onset/release detection (HF energy flux + 30 ms RMS/peak dynamic window
 *    + release hysteresis) AND optional live YIN pitch detection.
 *
 * Zero setInterval / setTimeout usage.
 */

const FREQ_BY_ACCENT = {
  strong: 1320,
  medium: 990,
  weak: 660,
  subdivision: 880,
};

const GAIN_BY_ACCENT = {
  strong: 0.72,
  medium: 0.52,
  weak: 0.36,
  subdivision: 0.18,
};

const DECAY_BY_ACCENT = {
  strong: 0.032,
  medium: 0.026,
  weak: 0.022,
  subdivision: 0.015,
};

const YIN_WINDOW_SIZE = 2048;
const YIN_HOP_SIZE = 512;
const YIN_MIN_FREQ = 65;
const YIN_MAX_FREQ = 1200;

class RhythmAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Playback / metronome state
    this.isPlaying = false;
    this.waitPaused = false;
    this.sessionStartFrame = 0;
    this.countInDurationSec = 0;
    this.loopEnabled = false;
    this.loopDurationSec = 0;
    this.metronomeMuted = false;
    this.metronomeGain = 0.75;

    // Schedule arrays: sorted by timeSec
    this.countInEvents = [];
    this.scoreEvents = [];
    this.nextCountInIdx = 0;
    this.nextScoreIdx = 0;
    this.loopIteration = 0;

    // Reference playback ("Escuchar ejemplo") state
    this.referenceActive = false;
    this.referenceEvents = [];
    this.nextRefIdx = 0;
    this.refLoopIteration = 0;
    this.referenceEndedEmitted = false;

    // Active synthesized metronome click voices (fixed pool, GC-friendly)
    this.voices = [];
    for (let i = 0; i < 8; i++) {
      this.voices.push({
        phase: 0,
        phaseInc: 0,
        harmonicPhase: 0,
        harmonicInc: 0,
        env: 0,
        decay: 0.999,
        gain: 0,
        active: false,
      });
    }

    // Active reference synth voices (16-voice polyphonic pool, GC-friendly)
    this.refVoices = [];
    for (let i = 0; i < 16; i++) {
      this.refVoices.push({
        active: false,
        kind: 'clave', // 'clave' | 'tom' | 'melodic'
        phase: 0,
        phaseInc: 0,
        phase2: 0,
        phaseInc2: 0,
        phase3: 0,
        phaseInc3: 0,
        env: 0,
        decay: 0.999,
        decay2: 0.998,
        harmEnv: 0,
        harmDecay: 0.999,
        sustainLevel: 0.62,
        sustainEnv: 1.0,
        sustainDecay: 0.9999,
        releaseStartAmp: 0,
        noiseEnv: 0,
        noiseDecay: 0.995,
        gain: 0,
        ageFrames: 0,
        attackFrames: 64,
        noteFrames: 2400,
        releaseFrames: 1200,
        totalFrames: 3600,
        noiseSeed: 0x12345678 + i * 977,
        pitchSweepStart: 220,
        pitchSweepEnd: 148,
        accentBoost: 1,
      });
    }

    // Anti-echo gate state
    this.echoGateEnabled = true;
    this.echoGateSamples = Math.floor(sampleRate * 0.028); // ~28 ms default
    this.lastClickFrame = -1000000;

    // Acoustic loopback calibration state
    this.loopbackActive = false;
    this.loopbackPlayBuffer = null;
    this.loopbackPlayIdx = 0;
    this.loopbackCaptureBuffer = null;
    this.loopbackCapIdx = 0;
    this.loopbackStartFrame = 0;

    // Microphone onset / dynamic detection state
    this.micEnabled = false;
    this.ppRms = 0.015;
    this.ffRms = 0.25;
    this.prevSample = 0;

    // High-frequency energy flux accumulator (sub-frames of 256 samples ~5.8ms @ 44.1kHz)
    this.subFrameSize = 256;
    this.subFrameCount = 0;
    this.subFrameHfEnergy = 0;
    this.subFrameSqSum = 0;
    this.subFramePeak = 0;
    this.prevHfEnergy = 0;

    // Rolling adaptive flux baseline (ring buffer of last 32 flux values)
    this.fluxHistorySize = 32;
    this.fluxHistory = new Float32Array(this.fluxHistorySize);
    this.fluxHistoryIdx = 0;
    this.fluxHistoryFilled = false;
    this.fluxSortBuf = new Float32Array(this.fluxHistorySize);

    // Onset / release state machine
    this.noteActive = false;
    this.lastOnsetFrame = -100000;
    this.minRetriggerSamples = Math.floor(sampleRate * 0.045); // 45 ms debounce

    // 30 ms energy measurement window after onset for velocity estimation
    this.dynamicWindowSamples = Math.max(256, Math.floor(sampleRate * 0.03));
    this.measuringDynamic = false;
    this.dynamicStartFrame = 0;
    this.dynamicSqSum = 0;
    this.dynamicSampleCount = 0;
    this.dynamicPeak = 0;
    this.activeOnsetPeak = 0.05;

    // Release hysteresis state
    this.belowReleaseSamples = 0;
    this.releaseHoldSamples = Math.floor(sampleRate * 0.025); // 25 ms

    // UI level metering throttle (~30 Hz in sample count, no timers)
    this.levelReportInterval = Math.floor(sampleRate / 30);
    this.levelReportCounter = 0;
    this.meterSqSum = 0;
    this.meterPeak = 0;

    // Live YIN pitch detection state (pre-allocated, zero GC in process loop)
    this.melodicPitchEnabled = false;
    this.yinThreshold = 0.12;
    this.yinTauMin = Math.max(2, Math.floor(sampleRate / YIN_MAX_FREQ));
    this.yinTauMax = Math.min(
      YIN_WINDOW_SIZE >> 1,
      Math.ceil(sampleRate / YIN_MIN_FREQ)
    );
    this.pitchRing = new Float32Array(YIN_WINDOW_SIZE);
    this.pitchRingPos = 0;
    this.pitchWindow = new Float32Array(YIN_WINDOW_SIZE);
    this.pitchHopCounter = 0;
    this.yinDiff = new Float64Array(this.yinTauMax + 1);
    this.yinCmndf = new Float64Array(this.yinTauMax + 1);
    this.lastPitch = null;
    this.maxPitchAgeFrames = Math.floor(sampleRate * 0.12); // 120 ms

    // v4 Studio: continuous drones (up to 3 simultaneous harmonics), spectral stream, BT keep-alive
    this.droneGain = 0;
    this.droneTargetGain = 0;
    this.droneVoices = [
      { freq: 0, phase: 0, active: false },
      { freq: 0, phase: 0, active: false },
      { freq: 0, phase: 0, active: false },
    ];
    this.analysisStreamEnabled = false;
    this.analysisHopCounter = 0;
    this.analysisHopSize = 2048;
    this.bluetoothKeepAlive = false;
    this.btNoiseSeed = 0x51a9c3d7;

    // Handle control messages from main thread
    this.port.onmessage = (event) => this.handleMessage(event.data);
  }

  handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'start': {
        this.countInEvents = Array.isArray(msg.countInEvents) ? msg.countInEvents : [];
        this.scoreEvents = Array.isArray(msg.scoreEvents) ? msg.scoreEvents : [];
        this.countInDurationSec = Number(msg.countInDurationSec) || 0;
        this.loopEnabled = Boolean(msg.loopEnabled);
        this.loopDurationSec = Number(msg.loopDurationSec) || 0;
        this.metronomeMuted = Boolean(msg.metronomeMuted);
        if (typeof msg.metronomeGain === 'number') {
          this.metronomeGain = Math.max(0, Math.min(1, msg.metronomeGain));
        }

        const minSafeFrame = currentFrame + 128;
        const startFrame =
          typeof msg.startFrame === 'number' && msg.startFrame >= minSafeFrame
            ? Math.floor(msg.startFrame)
            : minSafeFrame;

        this.sessionStartFrame = startFrame;
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.loopIteration = 0;
        this.waitPaused = false;
        this.referenceActive = false;
        this.referenceEvents = [];
        this.nextRefIdx = 0;
        this.refLoopIteration = 0;
        this.silenceClickVoices();
        this.isPlaying = true;

        this.port.postMessage({
          type: 'started',
          startFrame: this.sessionStartFrame,
          startTimeSec: this.sessionStartFrame / sampleRate,
        });
        break;
      }

      case 'start-reference': {
        this.countInEvents = Array.isArray(msg.countInEvents) ? msg.countInEvents : [];
        this.scoreEvents = Array.isArray(msg.scoreEvents) ? msg.scoreEvents : [];
        this.referenceEvents = Array.isArray(msg.referenceEvents) ? msg.referenceEvents : [];
        this.countInDurationSec = Number(msg.countInDurationSec) || 0;
        this.loopEnabled = Boolean(msg.loopEnabled);
        this.loopDurationSec = Number(msg.loopDurationSec) || 0;
        this.metronomeMuted = Boolean(msg.metronomeMuted);
        if (typeof msg.metronomeGain === 'number') {
          this.metronomeGain = Math.max(0, Math.min(1, msg.metronomeGain));
        }

        const minSafeFrame = currentFrame + 128;
        const startFrame =
          typeof msg.startFrame === 'number' && msg.startFrame >= minSafeFrame
            ? Math.floor(msg.startFrame)
            : minSafeFrame;

        this.sessionStartFrame = startFrame;
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.nextRefIdx = 0;
        this.refLoopIteration = 0;
        this.loopIteration = 0;
        this.waitPaused = false;
        this.referenceActive = true;
        this.referenceEndedEmitted = false;
        this.isPlaying = true;

        this.port.postMessage({
          type: 'started',
          startFrame: this.sessionStartFrame,
          startTimeSec: this.sessionStartFrame / sampleRate,
        });
        break;
      }

      case 'stop-reference': {
        this.referenceActive = false;
        this.referenceEvents = [];
        this.nextRefIdx = 0;
        this.refLoopIteration = 0;
        this.silenceRefVoices();
        if (msg.stopAll !== false) {
          this.isPlaying = false;
          this.countInEvents = [];
          this.scoreEvents = [];
          this.nextCountInIdx = 0;
          this.nextScoreIdx = 0;
          this.loopIteration = 0;
        }
        break;
      }

      case 'stop': {
        this.isPlaying = false;
        this.waitPaused = false;
        this.referenceActive = false;
        this.loopbackActive = false;
        this.loopbackPlayBuffer = null;
        this.loopbackCaptureBuffer = null;
        this.loopbackPlayIdx = 0;
        this.loopbackCapIdx = 0;
        this.countInEvents = [];
        this.scoreEvents = [];
        this.referenceEvents = [];
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.nextRefIdx = 0;
        this.refLoopIteration = 0;
        this.loopIteration = 0;
        this.silenceClickVoices();
        this.silenceRefVoices();
        break;
      }

      case 'set-wait-paused': {
        const paused = Boolean(msg.paused);
        this.waitPaused = paused;
        if (!paused) {
          if (typeof msg.resumeStartFrame === 'number' && Number.isFinite(msg.resumeStartFrame)) {
            this.sessionStartFrame = Math.floor(msg.resumeStartFrame);
          }
          const anchorSec =
            typeof msg.anchorTimeSec === 'number' && Number.isFinite(msg.anchorTimeSec)
              ? Math.max(0, msg.anchorTimeSec)
              : 0;
          // Align nextScoreIdx to the first event at or after anchorSec
          let idx = 0;
          while (
            idx < this.scoreEvents.length &&
            this.scoreEvents[idx].timeSec < anchorSec - 0.002
          ) {
            idx++;
          }
          this.nextScoreIdx = idx;
          this.nextCountInIdx = this.countInEvents.length;
        }
        break;
      }

      case 'update-schedule': {
        if (Array.isArray(msg.scoreEvents)) {
          this.scoreEvents = msg.scoreEvents;
        }
        if (typeof msg.loopEnabled === 'boolean') {
          this.loopEnabled = msg.loopEnabled;
        }
        if (typeof msg.loopDurationSec === 'number') {
          this.loopDurationSec = msg.loopDurationSec;
        }
        break;
      }

      case 'set-metronome': {
        if (typeof msg.muted === 'boolean') {
          this.metronomeMuted = msg.muted;
        }
        if (typeof msg.gain === 'number') {
          this.metronomeGain = Math.max(0, Math.min(1, msg.gain));
        }
        break;
      }

      case 'set-echo-gate': {
        if (typeof msg.enabled === 'boolean') {
          this.echoGateEnabled = msg.enabled;
        }
        if (typeof msg.ms === 'number' && Number.isFinite(msg.ms)) {
          const clampedMs = Math.max(0, Math.min(120, msg.ms));
          this.echoGateSamples = Math.floor(sampleRate * (clampedMs / 1000));
        }
        break;
      }

      case 'set-melodic-pitch': {
        this.melodicPitchEnabled = Boolean(msg.enabled);
        if (typeof msg.threshold === 'number' && Number.isFinite(msg.threshold)) {
          this.yinThreshold = Math.max(0.04, Math.min(0.4, msg.threshold));
        }
        if (!this.melodicPitchEnabled) {
          this.lastPitch = null;
        }
        break;
      }

      case 'set-drone': {
        const freqs = Array.isArray(msg.frequenciesHz) ? msg.frequenciesHz : [];
        const targetGain =
          typeof msg.gain === 'number' && Number.isFinite(msg.gain)
            ? Math.max(0, Math.min(0.45, msg.gain))
            : 0.14;
        this.droneTargetGain = freqs.length > 0 ? targetGain : 0;
        for (let i = 0; i < 3; i++) {
          const f = Number(freqs[i]);
          if (Number.isFinite(f) && f >= 32 && f <= 4200) {
            this.droneVoices[i].freq = f;
            this.droneVoices[i].active = true;
          } else {
            this.droneVoices[i].active = false;
          }
        }
        break;
      }

      case 'set-analysis-stream': {
        this.analysisStreamEnabled = Boolean(msg.enabled);
        if (typeof msg.hopSize === 'number' && msg.hopSize >= 512) {
          this.analysisHopSize = Math.floor(msg.hopSize);
        }
        this.analysisHopCounter = 0;
        break;
      }

      case 'set-bluetooth-keepalive': {
        this.bluetoothKeepAlive = Boolean(msg.enabled);
        break;
      }

      case 'preview-click': {
        const accent =
          msg.accent === 'strong' ||
          msg.accent === 'medium' ||
          msg.accent === 'subdivision'
            ? msg.accent
            : 'weak';
        this.triggerClick(accent, 0, currentFrame);
        break;
      }

      case 'set-mic-enabled': {
        this.micEnabled = Boolean(msg.enabled);
        if (!this.micEnabled) {
          this.resetMicState();
        }
        break;
      }

      case 'set-mic-calibration': {
        if (typeof msg.ppRms === 'number' && msg.ppRms > 0) {
          this.ppRms = msg.ppRms;
        }
        if (typeof msg.ffRms === 'number' && msg.ffRms > this.ppRms) {
          this.ffRms = msg.ffRms;
        }
        break;
      }

      case 'start-loopback-calibration': {
        const signal = msg.signal;
        if (signal && signal.length > 0) {
          const playBuf = signal instanceof Float32Array ? signal : new Float32Array(signal);
          const capLen =
            typeof msg.captureLength === 'number' && msg.captureLength > playBuf.length
              ? Math.floor(msg.captureLength)
              : playBuf.length;
          this.loopbackPlayBuffer = playBuf;
          this.loopbackPlayIdx = 0;
          this.loopbackCaptureBuffer = new Float32Array(capLen);
          this.loopbackCapIdx = 0;
          this.loopbackStartFrame = currentFrame;
          this.loopbackActive = true;
          this.isPlaying = false;
          this.referenceActive = false;
          this.silenceRefVoices();
        }
        break;
      }

      case 'stop-loopback-calibration': {
        this.loopbackActive = false;
        this.loopbackPlayBuffer = null;
        this.loopbackCaptureBuffer = null;
        this.loopbackPlayIdx = 0;
        this.loopbackCapIdx = 0;
        this.silenceClickVoices();
        break;
      }

      default:
        break;
    }
  }

  silenceClickVoices() {
    for (let i = 0; i < this.voices.length; i++) {
      this.voices[i].active = false;
      this.voices[i].env = 0;
    }
  }

  silenceRefVoices() {
    for (let i = 0; i < this.refVoices.length; i++) {
      this.refVoices[i].active = false;
    }
  }

  resetMicState() {
    this.noteActive = false;
    this.measuringDynamic = false;
    this.belowReleaseSamples = 0;
    this.subFrameCount = 0;
    this.subFrameHfEnergy = 0;
    this.subFrameSqSum = 0;
    this.subFramePeak = 0;
    this.prevHfEnergy = 0;
    this.fluxHistory.fill(0);
    this.fluxHistoryIdx = 0;
    this.fluxHistoryFilled = false;
    this.pitchRing.fill(0);
    this.pitchRingPos = 0;
    this.pitchHopCounter = 0;
    this.lastPitch = null;
  }

  triggerClick(accent, offsetFrames, blockStartFrame, forceAudible = false) {
    if ((!forceAudible && this.metronomeMuted) || this.metronomeGain <= 0.001) return;

    // Register audible click frame for anti-echo gate
    const clickFrame = blockStartFrame + Math.max(0, offsetFrames);
    if (clickFrame > this.lastClickFrame) {
      this.lastClickFrame = clickFrame;
    }

    let slot = null;
    for (let i = 0; i < this.voices.length; i++) {
      if (!this.voices[i].active) {
        slot = this.voices[i];
        break;
      }
    }
    if (!slot) {
      slot = this.voices[0];
    }

    const freq = FREQ_BY_ACCENT[accent] || FREQ_BY_ACCENT.weak;
    const accentGain = GAIN_BY_ACCENT[accent] || GAIN_BY_ACCENT.weak;
    const decayTimeSec = DECAY_BY_ACCENT[accent] || DECAY_BY_ACCENT.weak;

    slot.phase = -offsetFrames * ((2 * Math.PI * freq) / sampleRate);
    slot.phaseInc = (2 * Math.PI * freq) / sampleRate;
    slot.harmonicPhase = -offsetFrames * ((2 * Math.PI * freq * 2.02) / sampleRate);
    slot.harmonicInc = (2 * Math.PI * freq * 2.02) / sampleRate;
    slot.env = 1.0;
    slot.decay = Math.exp(-1.0 / (decayTimeSec * sampleRate));
    slot.gain = accentGain * this.metronomeGain;
    slot.active = true;
  }

  triggerReferenceNote(ev, offsetFrames) {
    let slot = null;
    for (let i = 0; i < this.refVoices.length; i++) {
      if (!this.refVoices[i].active) {
        slot = this.refVoices[i];
        break;
      }
    }
    if (!slot) {
      // Steal oldest voice
      slot = this.refVoices[0];
      for (let i = 1; i < this.refVoices.length; i++) {
        if (this.refVoices[i].ageFrames > slot.ageFrames) {
          slot = this.refVoices[i];
        }
      }
    }

    const vel = Math.max(0.08, Math.min(1, Number(ev.velocityNorm) || 0.72));
    const accentBoost = ev.accent ? 1.18 : 1.0;
    const durSec = Math.max(0.035, Math.min(8, Number(ev.durationSec) || 0.25));

    slot.active = true;
    slot.ageFrames = -Math.max(0, Math.floor(offsetFrames));
    slot.accentBoost = accentBoost;

    if (ev.isMelodic && typeof ev.midi === 'number' && Number.isFinite(ev.midi)) {
      const freq = 440 * Math.pow(2, (ev.midi - 69) / 12);
      const attackSec = ev.accent ? 0.009 : 0.012;
      const releaseSec = Math.min(0.19, Math.max(0.065, durSec * 0.28));

      slot.kind = 'melodic';
      slot.phase = 0;
      slot.phaseInc = (2 * Math.PI * freq) / sampleRate;
      slot.phase2 = 0;
      slot.phaseInc2 = (2 * Math.PI * freq * 2) / sampleRate;
      slot.phase3 = 0;
      slot.phaseInc3 = (2 * Math.PI * freq * 3) / sampleRate;
      slot.attackFrames = Math.max(16, Math.floor(attackSec * sampleRate));
      slot.noteFrames = Math.max(slot.attackFrames + 32, Math.floor(durSec * sampleRate));
      slot.releaseFrames = Math.max(64, Math.floor(releaseSec * sampleRate));
      slot.totalFrames = slot.noteFrames + slot.releaseFrames;
      // Exponential ADSR decay toward warm sustain + slow natural acoustic taper
      slot.sustainLevel = 0.62;
      slot.env = 1.0;
      slot.decay = Math.exp(-1.0 / (0.17 * sampleRate));
      slot.sustainEnv = 1.0;
      slot.sustainDecay = Math.exp(-1.0 / (2.2 * sampleRate));
      slot.harmEnv = 1.0;
      slot.harmDecay = Math.exp(-1.0 / (0.22 * sampleRate));
      slot.releaseStartAmp = 0;
      slot.gain = 0.36 * vel * accentBoost;
    } else if (ev.voice === '2') {
      // Voice 2: warm hand drum / tom (220 -> 148 Hz + gentle skin transient)
      const decaySec = Math.max(0.075, Math.min(0.24, durSec * 0.72));
      slot.kind = 'tom';
      slot.phase = 0;
      slot.pitchSweepStart = ev.accent ? 236 : 220;
      slot.pitchSweepEnd = 148;
      slot.phaseInc = (2 * Math.PI * 220) / sampleRate;
      slot.attackFrames = Math.max(8, Math.floor(0.0018 * sampleRate));
      slot.env = 1.0;
      slot.decay = Math.exp(-1.0 / (decaySec * sampleRate));
      slot.noiseEnv = 1.0;
      slot.noiseDecay = Math.exp(-1.0 / (0.01 * sampleRate));
      slot.totalFrames = Math.floor(decaySec * 5.2 * sampleRate);
      slot.gain = 0.44 * vel * accentBoost;
    } else {
      // Voice 1: warm woodblock / clave (980 Hz + 2310 Hz harmonic decaying 2.2x faster)
      const decaySec = Math.max(0.04, Math.min(0.15, durSec * 0.48));
      slot.kind = 'clave';
      slot.phase = 0;
      slot.phaseInc = (2 * Math.PI * 980) / sampleRate;
      slot.phase2 = 0;
      slot.phaseInc2 = (2 * Math.PI * 2310) / sampleRate;
      slot.attackFrames = Math.max(8, Math.floor(0.0018 * sampleRate));
      slot.env = 1.0;
      slot.decay = Math.exp(-1.0 / (decaySec * sampleRate));
      slot.harmEnv = 1.0;
      slot.harmDecay = Math.exp(-1.0 / ((decaySec / 2.2) * sampleRate));
      slot.totalFrames = Math.floor(decaySec * 5.2 * sampleRate);
      slot.gain = 0.40 * vel * accentBoost;
    }
  }

  scheduleBlockEvents(blockStartFrame, blockEndFrame) {
    if (!this.isPlaying || this.waitPaused) return;

    // 1. Count-in events
    while (this.nextCountInIdx < this.countInEvents.length) {
      const ev = this.countInEvents[this.nextCountInIdx];
      const targetFrame = this.sessionStartFrame + Math.round(ev.timeSec * sampleRate);
      if (targetFrame < blockStartFrame) {
        this.nextCountInIdx++;
        continue;
      }
      if (targetFrame >= blockEndFrame) {
        break;
      }
      if (!ev.muted) {
        this.triggerClick(ev.accent, targetFrame - blockStartFrame, blockStartFrame, true);
      }
      this.port.postMessage({
        type: 'beat',
        isCountIn: true,
        accent: ev.accent === 'subdivision' ? 'weak' : ev.accent,
        isSubdivision: Boolean(ev.isSubdivision || ev.accent === 'subdivision'),
        muted: Boolean(ev.muted),
        measureNumber: ev.measureNumber,
        beatIndex: this.nextCountInIdx,
        audioTimeSec: targetFrame / sampleRate,
        scoreTimeSec: ev.timeSec - this.countInDurationSec,
      });
      this.nextCountInIdx++;
    }

    // 2. Score / loop metronome events
    const scoreOriginFrame =
      this.sessionStartFrame + Math.round(this.countInDurationSec * sampleRate);

    while (this.scoreEvents.length > 0 && this.nextScoreIdx < this.scoreEvents.length) {
      const ev = this.scoreEvents[this.nextScoreIdx];
      const loopOffsetSec =
        this.loopEnabled && this.loopDurationSec > 0
          ? this.loopIteration * this.loopDurationSec
          : 0;
      const targetFrame =
        scoreOriginFrame + Math.round((ev.timeSec + loopOffsetSec) * sampleRate);

      if (targetFrame < blockStartFrame) {
        this.nextScoreIdx++;
        if (
          this.nextScoreIdx >= this.scoreEvents.length &&
          this.loopEnabled &&
          this.loopDurationSec > 0
        ) {
          this.nextScoreIdx = 0;
          this.loopIteration++;
        }
        continue;
      }

      if (targetFrame >= blockEndFrame) {
        break;
      }

      if (!ev.muted) {
        this.triggerClick(ev.accent, targetFrame - blockStartFrame, blockStartFrame, false);
      }

      this.port.postMessage({
        type: 'beat',
        isCountIn: false,
        accent: ev.accent === 'subdivision' ? 'weak' : ev.accent,
        isSubdivision: Boolean(ev.isSubdivision || ev.accent === 'subdivision'),
        muted: Boolean(ev.muted),
        measureNumber: ev.measureNumber,
        beatIndex: this.nextScoreIdx,
        loopIteration: this.loopIteration,
        audioTimeSec: targetFrame / sampleRate,
        scoreTimeSec: ev.timeSec,
      });

      this.nextScoreIdx++;
      if (
        this.nextScoreIdx >= this.scoreEvents.length &&
        this.loopEnabled &&
        this.loopDurationSec > 0
      ) {
        this.nextScoreIdx = 0;
        this.loopIteration++;
      }
    }

    // 3. Reference playback synthesized notes (supports A-B looping)
    if (this.referenceActive && this.referenceEvents.length > 0) {
      while (this.nextRefIdx < this.referenceEvents.length) {
        const rev = this.referenceEvents[this.nextRefIdx];
        const refLoopOffsetSec =
          this.loopEnabled && this.loopDurationSec > 0
            ? this.refLoopIteration * this.loopDurationSec
            : 0;
        const targetFrame =
          scoreOriginFrame + Math.round((rev.timeSec + refLoopOffsetSec) * sampleRate);
        if (targetFrame < blockStartFrame) {
          this.nextRefIdx++;
          if (
            this.nextRefIdx >= this.referenceEvents.length &&
            this.loopEnabled &&
            this.loopDurationSec > 0
          ) {
            this.nextRefIdx = 0;
            this.refLoopIteration++;
          }
          continue;
        }
        if (targetFrame >= blockEndFrame) {
          break;
        }
        this.triggerReferenceNote(rev, targetFrame - blockStartFrame);
        this.nextRefIdx++;
        if (
          this.nextRefIdx >= this.referenceEvents.length &&
          this.loopEnabled &&
          this.loopDurationSec > 0
        ) {
          this.nextRefIdx = 0;
          this.refLoopIteration++;
        }
      }

      if (
        !this.loopEnabled &&
        !this.referenceEndedEmitted &&
        this.nextRefIdx >= this.referenceEvents.length
      ) {
        let maxEndSec = 0;
        for (let i = 0; i < this.referenceEvents.length; i++) {
          const ev = this.referenceEvents[i];
          const evEnd = (Number(ev.timeSec) || 0) + Math.max(0.04, Number(ev.durationSec) || 0.2);
          if (evEnd > maxEndSec) maxEndSec = evEnd;
        }
        const tailEndFrame =
          scoreOriginFrame + Math.round((maxEndSec + 0.22) * sampleRate);
        const safetyEndFrame =
          scoreOriginFrame + Math.round((maxEndSec + 0.42) * sampleRate);
        let anyRefActive = false;
        for (let v = 0; v < this.refVoices.length; v++) {
          if (this.refVoices[v].active) {
            anyRefActive = true;
            break;
          }
        }
        if (
          (blockStartFrame >= tailEndFrame && !anyRefActive) ||
          blockStartFrame >= safetyEndFrame
        ) {
          this.referenceEndedEmitted = true;
          this.referenceActive = false;
          this.isPlaying = false;
          this.port.postMessage({ type: 'reference-ended' });
        }
      }
    }
  }

  getAdaptiveMedianFlux() {
    const count = this.fluxHistoryFilled ? this.fluxHistorySize : this.fluxHistoryIdx;
    if (count === 0) return 0;
    for (let i = 0; i < count; i++) {
      this.fluxSortBuf[i] = this.fluxHistory[i];
    }
    const slice = this.fluxSortBuf.subarray(0, count);
    slice.sort();
    const mid = count >> 1;
    if (count % 2 === 1) return slice[mid];
    return 0.5 * (slice[mid - 1] + slice[mid]);
  }

  normalizeVelocity(rms, peak) {
    const energy = 0.72 * rms + 0.28 * peak;
    const low = Math.max(1e-5, this.ppRms);
    const high = Math.max(low + 1e-4, this.ffRms);
    const logVal = Math.log10(Math.max(energy, low * 0.25) / low);
    const logSpan = Math.log10(high / low);
    const norm = logSpan > 1e-5 ? logVal / logSpan : 0.5;
    return Math.max(0.05, Math.min(1.0, norm));
  }

  isInsideEchoGate(frame) {
    if (!this.echoGateEnabled || this.echoGateSamples <= 0) return false;
    const delta = frame - this.lastClickFrame;
    return delta >= -128 && delta < this.echoGateSamples;
  }

  runYinPitch(audioTimeSec, frame) {
    // Copy chronological window from ring buffer
    const pos = this.pitchRingPos;
    const len = YIN_WINDOW_SIZE;
    let sqSum = 0;
    for (let i = 0; i < len; i++) {
      const s = this.pitchRing[(pos + i) % len];
      this.pitchWindow[i] = s;
      sqSum += s * s;
    }

    const rms = Math.sqrt(sqSum / len);
    if (rms < 0.01) return;

    const tauMin = this.yinTauMin;
    const tauMax = this.yinTauMax;
    const winLen = len - tauMax;
    const diff = this.yinDiff;
    const cmndf = this.yinCmndf;
    cmndf[0] = 1;

    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < winLen; j++) {
        const d = this.pitchWindow[j] - this.pitchWindow[j + tau];
        sum += d * d;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmndf[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
    }

    let tauEstimate = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cmndf[tau] < this.yinThreshold) {
        let best = tau;
        while (best + 1 <= tauMax && cmndf[best + 1] < cmndf[best]) {
          best++;
        }
        tauEstimate = best;
        break;
      }
    }

    if (tauEstimate < 1) return;

    let betterTau = tauEstimate;
    if (tauEstimate > 1 && tauEstimate < tauMax) {
      const s0 = diff[tauEstimate - 1];
      const s1 = diff[tauEstimate];
      const s2 = diff[tauEstimate + 1];
      const denom = 2 * (s0 - 2 * s1 + s2);
      if (Math.abs(denom) > 1e-18) {
        const shift = (s0 - s2) / denom;
        if (shift >= -1 && shift <= 1) {
          betterTau = tauEstimate + shift;
        }
      }
    }

    const frequencyHz = sampleRate / betterTau;
    if (
      !Number.isFinite(frequencyHz) ||
      frequencyHz < YIN_MIN_FREQ * 0.9 ||
      frequencyHz > YIN_MAX_FREQ * 1.1
    ) {
      return;
    }

    const exactMidi = 69 + 12 * Math.log2(frequencyHz / 440);
    const midiNote = Math.round(exactMidi);
    const centsOff = Math.round((exactMidi - midiNote) * 1000) / 10;
    const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));

    this.lastPitch = {
      frequencyHz,
      midiNote,
      centsOff,
      clarity,
      frame,
    };

    this.port.postMessage({
      type: 'pitch-sample',
      frequencyHz,
      midiNote,
      centsOff,
      clarity,
      audioTimeSec,
    });
  }

  emitMicOnset(frame, velocityNorm, winRms, peak) {
    const payload = {
      type: 'mic-input',
      audioTimeSec: frame / sampleRate,
      eventType: 'onset',
      velocityNorm,
      rms: winRms,
      peak,
    };

    if (
      this.melodicPitchEnabled &&
      this.lastPitch &&
      frame - this.lastPitch.frame <= this.maxPitchAgeFrames
    ) {
      payload.pitchHz = this.lastPitch.frequencyHz;
      payload.midiNote = this.lastPitch.midiNote;
      payload.centsOff = this.lastPitch.centsOff;
    }

    this.port.postMessage(payload);
  }

  processMicrophone(inputChannel, blockStartFrame) {
    if (!this.micEnabled || !inputChannel || inputChannel.length === 0) return;

    const len = inputChannel.length;
    for (let i = 0; i < len; i++) {
      const sample = inputChannel[i];
      const absSample = Math.abs(sample);
      const frame = blockStartFrame + i;

      // Update YIN / Spectral ring buffer when melodic pitch or analysis stream is enabled
      if ((this.melodicPitchEnabled || this.analysisStreamEnabled) && !this.loopbackActive) {
        this.pitchRing[this.pitchRingPos] = sample;
        this.pitchRingPos++;
        if (this.pitchRingPos >= YIN_WINDOW_SIZE) this.pitchRingPos = 0;

        if (this.melodicPitchEnabled) {
          this.pitchHopCounter++;
          if (this.pitchHopCounter >= YIN_HOP_SIZE) {
            this.pitchHopCounter = 0;
            if (!this.isInsideEchoGate(frame)) {
              this.runYinPitch(frame / sampleRate, frame);
            }
          }
        }

        if (this.analysisStreamEnabled) {
          this.analysisHopCounter++;
          if (this.analysisHopCounter >= this.analysisHopSize) {
            this.analysisHopCounter = 0;
            const snapshot = new Float32Array(YIN_WINDOW_SIZE);
            const pos = this.pitchRingPos;
            for (let k = 0; k < YIN_WINDOW_SIZE; k++) {
              snapshot[k] = this.pitchRing[(pos + k) % YIN_WINDOW_SIZE];
            }
            this.port.postMessage(
              {
                type: 'analysis-window',
                samples: snapshot,
                sampleRate,
                audioTimeSec: frame / sampleRate,
              },
              [snapshot.buffer]
            );
          }
        }
      }

      // First-order pre-emphasis high-pass emphasizes percussive attack transients
      const hp = sample - 0.92 * this.prevSample;
      this.prevSample = sample;

      this.subFrameHfEnergy += hp * hp;
      this.subFrameSqSum += sample * sample;
      if (absSample > this.subFramePeak) this.subFramePeak = absSample;
      this.subFrameCount++;

      // Metering accumulator
      this.meterSqSum += sample * sample;
      if (absSample > this.meterPeak) this.meterPeak = absSample;
      this.levelReportCounter++;

      // 30 ms dynamic measurement window after onset
      if (this.measuringDynamic) {
        this.dynamicSqSum += sample * sample;
        if (absSample > this.dynamicPeak) this.dynamicPeak = absSample;
        this.dynamicSampleCount++;

        if (this.dynamicSampleCount >= this.dynamicWindowSamples) {
          const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
          const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
          this.activeOnsetPeak = Math.max(this.activeOnsetPeak, winRms);
          this.measuringDynamic = false;

          this.emitMicOnset(this.dynamicStartFrame, velocityNorm, winRms, this.dynamicPeak);
        }
      }

      // Evaluate sub-frame (~5.8 ms) for spectral/energy flux onset & release hysteresis
      if (this.subFrameCount >= this.subFrameSize) {
        const subRms = Math.sqrt(this.subFrameSqSum / this.subFrameCount);
        const hfRms = Math.sqrt(this.subFrameHfEnergy / this.subFrameCount);
        const flux = Math.max(0, hfRms - this.prevHfEnergy);
        this.prevHfEnergy = hfRms;

        const inEchoGate = this.isInsideEchoGate(frame);
        const medianFlux = this.getAdaptiveMedianFlux();
        const noiseFloor = Math.max(0.004, this.ppRms * 0.45);
        const onsetThreshold = Math.max(noiseFloor * 1.4, medianFlux * 2.6 + noiseFloor * 0.5);

        // Do not poison adaptive baseline with speaker click echo
        if (!inEchoGate) {
          this.fluxHistory[this.fluxHistoryIdx] = flux;
          this.fluxHistoryIdx++;
          if (this.fluxHistoryIdx >= this.fluxHistorySize) {
            this.fluxHistoryIdx = 0;
            this.fluxHistoryFilled = true;
          }
        }

        const canRetrigger =
          !inEchoGate && frame - this.lastOnsetFrame >= this.minRetriggerSamples;

        if (!this.noteActive && canRetrigger && flux > onsetThreshold && subRms > noiseFloor) {
          this.noteActive = true;
          this.lastOnsetFrame = frame;
          this.measuringDynamic = true;
          this.dynamicStartFrame = frame;
          this.dynamicSqSum = this.subFrameSqSum;
          this.dynamicSampleCount = this.subFrameCount;
          this.dynamicPeak = this.subFramePeak;
          this.activeOnsetPeak = Math.max(subRms, noiseFloor * 2);
          this.belowReleaseSamples = 0;
        } else if (
          this.noteActive &&
          canRetrigger &&
          flux > onsetThreshold * 1.65 &&
          subRms > this.activeOnsetPeak * 0.6
        ) {
          if (this.measuringDynamic && this.dynamicSampleCount > 0) {
            const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
            const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
            this.emitMicOnset(this.dynamicStartFrame, velocityNorm, winRms, this.dynamicPeak);
          }
          this.port.postMessage({
            type: 'mic-input',
            audioTimeSec: frame / sampleRate,
            eventType: 'release',
            velocityNorm: 0,
          });

          this.lastOnsetFrame = frame;
          this.measuringDynamic = true;
          this.dynamicStartFrame = frame;
          this.dynamicSqSum = this.subFrameSqSum;
          this.dynamicSampleCount = this.subFrameCount;
          this.dynamicPeak = this.subFramePeak;
          this.activeOnsetPeak = Math.max(subRms, noiseFloor * 2);
          this.belowReleaseSamples = 0;
        } else if (this.noteActive) {
          const releaseThreshold = Math.max(this.ppRms * 0.55, this.activeOnsetPeak * 0.28);
          if (subRms < releaseThreshold) {
            this.belowReleaseSamples += this.subFrameCount;
            if (this.belowReleaseSamples >= this.releaseHoldSamples) {
              this.noteActive = false;
              this.belowReleaseSamples = 0;
              if (this.measuringDynamic && this.dynamicSampleCount > 0) {
                const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
                const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
                this.measuringDynamic = false;
                this.emitMicOnset(
                  this.dynamicStartFrame,
                  velocityNorm,
                  winRms,
                  this.dynamicPeak
                );
              }
              this.port.postMessage({
                type: 'mic-input',
                audioTimeSec: frame / sampleRate,
                eventType: 'release',
                velocityNorm: 0,
              });
            }
          } else {
            this.belowReleaseSamples = 0;
          }
        }

        this.subFrameCount = 0;
        this.subFrameHfEnergy = 0;
        this.subFrameSqSum = 0;
        this.subFramePeak = 0;
      }

      if (this.levelReportCounter >= this.levelReportInterval) {
        const rms = Math.sqrt(this.meterSqSum / this.levelReportCounter);
        this.port.postMessage({
          type: 'mic-level',
          rms,
          peak: this.meterPeak,
          audioTimeSec: frame / sampleRate,
        });
        this.levelReportCounter = 0;
        this.meterSqSum = 0;
        this.meterPeak = 0;
      }
    }
  }

  renderReferenceVoices(ch0, blockSize) {
    for (let v = 0; v < this.refVoices.length; v++) {
      const voice = this.refVoices[v];
      if (!voice.active) continue;

      for (let i = 0; i < blockSize; i++) {
        if (voice.ageFrames >= 0) {
          if (voice.ageFrames >= voice.totalFrames) {
            voice.active = false;
            break;
          }

          if (voice.kind === 'clave') {
            const att =
              voice.ageFrames < voice.attackFrames
                ? 0.5 - 0.5 * Math.cos((Math.PI * voice.ageFrames) / voice.attackFrames)
                : 1.0;
            const s =
              (Math.sin(voice.phase) * 0.78 +
                Math.sin(voice.phase2) * 0.22 * voice.harmEnv) *
              att *
              voice.env *
              voice.gain;
            ch0[i] += s;
            voice.phase += voice.phaseInc;
            voice.phase2 += voice.phaseInc2;
            voice.env *= voice.decay;
            voice.harmEnv *= voice.harmDecay;
          } else if (voice.kind === 'tom') {
            const att =
              voice.ageFrames < voice.attackFrames
                ? 0.5 - 0.5 * Math.cos((Math.PI * voice.ageFrames) / voice.attackFrames)
                : 1.0;
            const norm = voice.ageFrames / Math.max(1, voice.totalFrames * 0.32);
            const freq =
              voice.pitchSweepEnd +
              (voice.pitchSweepStart - voice.pitchSweepEnd) * Math.exp(-norm * 3.2);
            voice.phase += (2 * Math.PI * freq) / sampleRate;
            // Gentle skin transient decaying over ~10 ms
            let noise = 0;
            if (voice.noiseEnv > 0.002) {
              voice.noiseSeed = (voice.noiseSeed * 1664525 + 1013904223) >>> 0;
              noise = ((voice.noiseSeed / 0xffffffff) * 2 - 1) * 0.14 * voice.noiseEnv;
              voice.noiseEnv *= voice.noiseDecay;
            }
            const s = (Math.sin(voice.phase) * 0.88 + noise) * att * voice.env * voice.gain;
            ch0[i] += s;
            voice.env *= voice.decay;
          } else {
            // Melodic: smooth cosine attack, exponential decay->sustain, decaying harmonics, cosine release
            const tPos = voice.ageFrames;
            let amp = 0;
            if (tPos < voice.noteFrames) {
              const att =
                tPos < voice.attackFrames
                  ? 0.5 - 0.5 * Math.cos((Math.PI * tPos) / voice.attackFrames)
                  : 1.0;
              const ds =
                (voice.sustainLevel + (1 - voice.sustainLevel) * voice.env) *
                voice.sustainEnv;
              amp = att * ds;
              voice.env *= voice.decay;
              voice.sustainEnv *= voice.sustainDecay;
              if (tPos === voice.noteFrames - 1) {
                voice.releaseStartAmp = amp;
              }
            } else {
              const relPos = tPos - voice.noteFrames;
              const relNorm = Math.min(1, relPos / Math.max(1, voice.releaseFrames));
              const relShape = 0.5 + 0.5 * Math.cos(Math.PI * relNorm);
              amp = voice.releaseStartAmp * relShape;
            }
            const h1 = Math.sin(voice.phase) * 0.68;
            const h2 = Math.sin(voice.phase2) * 0.22 * voice.harmEnv;
            const h3 = Math.sin(voice.phase3) * 0.075 * voice.harmEnv * voice.harmEnv;
            ch0[i] += (h1 + h2 + h3) * amp * voice.gain;
            voice.phase += voice.phaseInc;
            voice.phase2 += voice.phaseInc2;
            voice.phase3 += voice.phaseInc3;
            voice.harmEnv *= voice.harmDecay;
          }
        }
        voice.ageFrames++;
      }
    }
  }

  process(inputs, outputs) {
    const output = outputs[0];
    const blockSize = output && output[0] ? output[0].length : 128;
    const blockStartFrame = currentFrame;
    const blockEndFrame = blockStartFrame + blockSize;
    const input = inputs[0];
    const inCh0 = input && input.length > 0 ? input[0] : null;

    // Special mode: Acoustic Loopback Calibration
    if (this.loopbackActive && this.loopbackPlayBuffer && this.loopbackCaptureBuffer) {
      if (output && output.length > 0) {
        const ch0 = output[0];
        const playBuf = this.loopbackPlayBuffer;
        const playLen = playBuf.length;
        for (let i = 0; i < blockSize; i++) {
          if (this.loopbackPlayIdx < playLen) {
            const s = playBuf[this.loopbackPlayIdx++];
            ch0[i] = s > 0.98 ? 0.98 : s < -0.98 ? -0.98 : s;
          } else {
            ch0[i] = 0;
          }
        }
        for (let c = 1; c < output.length; c++) {
          output[c].set(ch0);
        }
      }

      const capBuf = this.loopbackCaptureBuffer;
      const capLen = capBuf.length;
      for (let i = 0; i < blockSize && this.loopbackCapIdx < capLen; i++) {
        capBuf[this.loopbackCapIdx++] = inCh0 ? inCh0[i] : 0;
      }

      if (this.loopbackCapIdx >= capLen) {
        const recorded = this.loopbackCaptureBuffer;
        const startFrame = this.loopbackStartFrame;
        this.loopbackActive = false;
        this.loopbackPlayBuffer = null;
        this.loopbackCaptureBuffer = null;
        this.loopbackPlayIdx = 0;
        this.loopbackCapIdx = 0;
        this.port.postMessage(
          {
            type: 'loopback-complete',
            recorded,
            sampleRate,
            startFrame,
          },
          [recorded.buffer]
        );
      }
      return true;
    }

    // 1. Schedule sample-accurate metronome clicks & reference notes
    this.scheduleBlockEvents(blockStartFrame, blockEndFrame);

    // 2. Render active click & reference voices to all output channels
    if (output && output.length > 0) {
      const ch0 = output[0];
      ch0.fill(0);

      for (let v = 0; v < this.voices.length; v++) {
        const voice = this.voices[v];
        if (!voice.active) continue;

        for (let i = 0; i < blockSize; i++) {
          if (voice.phase >= 0) {
            const sample =
              (Math.sin(voice.phase) * 0.78 + Math.sin(voice.harmonicPhase) * 0.22) *
              voice.env *
              voice.gain;
            ch0[i] += sample;
            voice.env *= voice.decay;
          }
          voice.phase += voice.phaseInc;
          voice.harmonicPhase += voice.harmonicInc;
        }

        if (voice.env < 0.0005) {
          voice.active = false;
        }
      }

      // Render reference playback synth voices
      this.renderReferenceVoices(ch0, blockSize);

      // Render continuous reference drone voices (up to 3 intervals, smooth anti-click ramp)
      const droneSmooth = 0.0025;
      if (this.droneGain > 0.0001 || this.droneTargetGain > 0.0001) {
        let activeCount = 0;
        for (let d = 0; d < 3; d++) {
          if (this.droneVoices[d].active) activeCount++;
        }
        const normDiv = activeCount > 0 ? Math.sqrt(activeCount) : 1;
        for (let i = 0; i < blockSize; i++) {
          this.droneGain += (this.droneTargetGain - this.droneGain) * droneSmooth;
          if (this.droneGain <= 0.00005 && this.droneTargetGain === 0) continue;
          let droneSum = 0;
          for (let d = 0; d < 3; d++) {
            const dv = this.droneVoices[d];
            if (!dv.active || dv.freq <= 0) continue;
            const inc = (2 * Math.PI * dv.freq) / sampleRate;
            droneSum +=
              Math.sin(dv.phase) * 0.72 +
              Math.sin(dv.phase * 2) * 0.2 +
              Math.sin(dv.phase * 3) * 0.08;
            dv.phase += inc;
            if (dv.phase >= 2 * Math.PI) dv.phase -= 2 * Math.PI;
          }
          ch0[i] += (droneSum / normDiv) * this.droneGain;
        }
      }

      // Optional Bluetooth keep-alive noise (-78 dBFS ≈ 0.000125) to prevent speaker auto-sleep
      if (this.bluetoothKeepAlive) {
        for (let i = 0; i < blockSize; i++) {
          this.btNoiseSeed = (this.btNoiseSeed * 1664525 + 1013904223) >>> 0;
          ch0[i] += ((this.btNoiseSeed / 0xffffffff) * 2 - 1) * 0.000125;
        }
      }

      // Soft limiter clamp & copy mono output to remaining channels
      for (let i = 0; i < blockSize; i++) {
        if (ch0[i] > 0.98) ch0[i] = 0.98;
        else if (ch0[i] < -0.98) ch0[i] = -0.98;
      }
      for (let c = 1; c < output.length; c++) {
        output[c].set(ch0);
      }
    }

    // 3. Process microphone input (no pass-through to avoid feedback)
    if (inCh0) {
      this.processMicrophone(inCh0, blockStartFrame);
    }

    return true;
  }
}

registerProcessor('rhythm-audio-processor', RhythmAudioProcessor);
