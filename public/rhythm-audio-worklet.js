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
        env: 0,
        decay: 0.999,
        gain: 0,
        ageFrames: 0,
        attackFrames: 64,
        holdFrames: 2400,
        releaseFrames: 1200,
        totalFrames: 3600,
        noiseSeed: 0x12345678 + i * 977,
        pitchSweepStart: 265,
        pitchSweepEnd: 170,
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

        const startFrame =
          typeof msg.startFrame === 'number' && msg.startFrame >= currentFrame
            ? Math.floor(msg.startFrame)
            : currentFrame;

        this.sessionStartFrame = startFrame;
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.loopIteration = 0;
        this.waitPaused = false;
        this.referenceActive = false;
        this.referenceEvents = [];
        this.nextRefIdx = 0;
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

        const startFrame =
          typeof msg.startFrame === 'number' && msg.startFrame >= currentFrame
            ? Math.floor(msg.startFrame)
            : currentFrame;

        this.sessionStartFrame = startFrame;
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.nextRefIdx = 0;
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
        this.countInEvents = [];
        this.scoreEvents = [];
        this.referenceEvents = [];
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.nextRefIdx = 0;
        this.loopIteration = 0;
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
        break;
      }

      default:
        break;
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

  triggerClick(accent, offsetFrames, blockStartFrame) {
    if (this.metronomeMuted || this.metronomeGain <= 0.001) return;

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
      const attackSec = ev.accent ? 0.005 : 0.008;
      const releaseSec = Math.min(0.12, Math.max(0.025, durSec * 0.22));
      const holdSec = Math.max(0.015, durSec - releaseSec);

      slot.kind = 'melodic';
      slot.phase = 0;
      slot.phaseInc = (2 * Math.PI * freq) / sampleRate;
      slot.phase2 = 0;
      slot.phaseInc2 = (2 * Math.PI * freq * 2) / sampleRate;
      slot.attackFrames = Math.max(8, Math.floor(attackSec * sampleRate));
      slot.holdFrames = Math.max(16, Math.floor(holdSec * sampleRate));
      slot.releaseFrames = Math.max(32, Math.floor(releaseSec * sampleRate));
      slot.totalFrames = slot.attackFrames + slot.holdFrames + slot.releaseFrames;
      slot.gain = 0.34 * vel * accentBoost;
    } else if (ev.voice === '2') {
      // Voice 2: low tom / snare body (230 Hz + noise transient)
      const decaySec = Math.max(0.055, Math.min(0.22, durSec * 0.65));
      slot.kind = 'tom';
      slot.phase = 0;
      slot.pitchSweepStart = ev.accent ? 290 : 255;
      slot.pitchSweepEnd = 175;
      slot.phaseInc = (2 * Math.PI * 230) / sampleRate;
      slot.env = 1.0;
      slot.decay = Math.exp(-1.0 / (decaySec * sampleRate));
      slot.totalFrames = Math.floor(decaySec * 5 * sampleRate);
      slot.gain = 0.46 * vel * accentBoost;
    } else {
      // Voice 1: high clave / woodblock (1080 Hz + 2450 Hz)
      const decaySec = Math.max(0.032, Math.min(0.14, durSec * 0.45));
      slot.kind = 'clave';
      slot.phase = 0;
      slot.phaseInc = (2 * Math.PI * 1080) / sampleRate;
      slot.phase2 = 0;
      slot.phaseInc2 = (2 * Math.PI * 2450) / sampleRate;
      slot.env = 1.0;
      slot.decay = Math.exp(-1.0 / (decaySec * sampleRate));
      slot.totalFrames = Math.floor(decaySec * 5 * sampleRate);
      slot.gain = 0.42 * vel * accentBoost;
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
        this.triggerClick(ev.accent, targetFrame - blockStartFrame, blockStartFrame);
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
        this.triggerClick(ev.accent, targetFrame - blockStartFrame, blockStartFrame);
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

    // 3. Reference playback synthesized notes
    if (this.referenceActive && this.referenceEvents.length > 0) {
      while (this.nextRefIdx < this.referenceEvents.length) {
        const rev = this.referenceEvents[this.nextRefIdx];
        const targetFrame = scoreOriginFrame + Math.round(rev.timeSec * sampleRate);
        if (targetFrame < blockStartFrame) {
          this.nextRefIdx++;
          continue;
        }
        if (targetFrame >= blockEndFrame) {
          break;
        }
        this.triggerReferenceNote(rev, targetFrame - blockStartFrame);
        this.nextRefIdx++;
      }

      if (
        !this.referenceEndedEmitted &&
        this.nextRefIdx >= this.referenceEvents.length
      ) {
        const lastEv = this.referenceEvents[this.referenceEvents.length - 1];
        const endFrame =
          scoreOriginFrame +
          Math.round((lastEv.timeSec + Math.max(0.2, lastEv.durationSec) + 0.15) * sampleRate);
        if (blockStartFrame >= endFrame) {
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

      // Update YIN ring buffer when melodic pitch tracking is enabled
      if (this.melodicPitchEnabled && !this.loopbackActive) {
        this.pitchRing[this.pitchRingPos] = sample;
        this.pitchRingPos++;
        if (this.pitchRingPos >= YIN_WINDOW_SIZE) this.pitchRingPos = 0;
        this.pitchHopCounter++;
        if (this.pitchHopCounter >= YIN_HOP_SIZE) {
          this.pitchHopCounter = 0;
          if (!this.isInsideEchoGate(frame)) {
            this.runYinPitch(frame / sampleRate, frame);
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
            const s =
              (Math.sin(voice.phase) * 0.72 + Math.sin(voice.phase2) * 0.28) *
              voice.env *
              voice.gain;
            ch0[i] += s;
            voice.phase += voice.phaseInc;
            voice.phase2 += voice.phaseInc2;
            voice.env *= voice.decay;
          } else if (voice.kind === 'tom') {
            const norm = voice.ageFrames / Math.max(1, voice.totalFrames * 0.4);
            const freq =
              voice.pitchSweepStart +
              (voice.pitchSweepEnd - voice.pitchSweepStart) * Math.min(1, norm);
            voice.phase += (2 * Math.PI * freq) / sampleRate;
            // Short deterministic LCG noise burst for snare-like attack transient
            let noise = 0;
            if (voice.ageFrames < sampleRate * 0.014) {
              voice.noiseSeed = (voice.noiseSeed * 1664525 + 1013904223) >>> 0;
              noise = ((voice.noiseSeed / 0xffffffff) * 2 - 1) * 0.22;
            }
            const s = (Math.sin(voice.phase) * 0.85 + noise) * voice.env * voice.gain;
            ch0[i] += s;
            voice.env *= voice.decay;
          } else {
            // Melodic: warm triangle + subtle sine fundamental/octave
            const tPos = voice.ageFrames;
            let amp = 1.0;
            if (tPos < voice.attackFrames) {
              amp = tPos / Math.max(1, voice.attackFrames);
            } else if (tPos >= voice.attackFrames + voice.holdFrames) {
              const relPos = tPos - (voice.attackFrames + voice.holdFrames);
              amp = Math.max(0, 1 - relPos / Math.max(1, voice.releaseFrames));
            }
            const phaseNorm = (voice.phase / (2 * Math.PI)) % 1;
            const tri = 4 * Math.abs(phaseNorm - 0.5) - 1;
            const sine = Math.sin(voice.phase);
            const harmonic = Math.sin(voice.phase2) * 0.12;
            ch0[i] += (tri * 0.45 + sine * 0.43 + harmonic) * amp * voice.gain;
            voice.phase += voice.phaseInc;
            voice.phase2 += voice.phaseInc2;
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
