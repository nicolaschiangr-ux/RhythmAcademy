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
const YIN_HOP_SIZE = 256;
const YIN_MIN_FREQ = 65;
const YIN_MAX_FREQ = 1200;
const LEGATO_MIN_CLARITY = 0.80;
const LEGATO_DELTA_CENTS = 60.0;
const LEGATO_CANDIDATE_TOLERANCE_CENTS = 45.0;
const LEGATO_SUSTAIN_MS = 40.0;
const STABLE_WINDOW_START_MS = 40.0;
const STABLE_WINDOW_END_MS = 20.0;
const STABLE_WINDOW_MIN_SAMPLES = 3;
const ACTIVE_PITCH_CAP = 512;
const CANDIDATE_PITCH_CAP = 32;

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
        previewMidi: -1,
        sustainHold: false,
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

    // Pre-allocated pitch-driven legato onset & median cents stabilization buffers (zero GC)
    this.activePitchTimesMs = new Float64Array(ACTIVE_PITCH_CAP);
    this.activePitchCents = new Float64Array(ACTIVE_PITCH_CAP);
    this.activePitchCount = 0;
    this.activePitchRefCents = 0;
    this.activeNoteOnsetFrame = 0;
    this.activeNoteOnsetVelocity = 0.7;
    this.activePitchSortBuf = new Float64Array(ACTIVE_PITCH_CAP);

    this.candActive = false;
    this.candStartFrame = 0;
    this.candRefCents = 0;
    this.candCents = new Float64Array(CANDIDATE_PITCH_CAP);
    this.candTimesMs = new Float64Array(CANDIDATE_PITCH_CAP);
    this.candCount = 0;
    this.candRmsSum = 0;
    this.candPeak = 0;
    this.yinWindowMs = (YIN_WINDOW_SIZE / sampleRate) * 1000;
    this.legatoSustainFrames = Math.floor(sampleRate * (LEGATO_SUSTAIN_MS / 1000));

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

      case 'preview-note-on': {
        const midi = Number(msg.midi);
        const velocityNorm = Math.max(0.1, Math.min(1, Number(msg.velocityNorm) || 0.75));
        if (Number.isFinite(midi)) {
          this.triggerPreviewNoteOn(midi, velocityNorm);
        }
        break;
      }

      case 'preview-note-off': {
        const midi = Number(msg.midi);
        if (Number.isFinite(midi)) {
          this.triggerPreviewNoteOff(midi);
        }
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
    this.activePitchCount = 0;
    this.activePitchRefCents = 0;
    this.candActive = false;
    this.candCount = 0;
    this.candRmsSum = 0;
    this.candPeak = 0;
  }

  resetCandidateState() {
    this.candActive = false;
    this.candCount = 0;
    this.candRmsSum = 0;
    this.candPeak = 0;
  }

  medianFromSlice(buf, count) {
    if (count <= 0) return 0;
    for (let i = 0; i < count; i++) {
      this.activePitchSortBuf[i] = buf[i];
    }
    const slice = this.activePitchSortBuf.subarray(0, count);
    slice.sort();
    const mid = count >> 1;
    if (count % 2 === 1) return slice[mid];
    return 0.5 * (slice[mid - 1] + slice[mid]);
  }

  computeActiveNoteMedianPitch(releaseFrame) {
    if (this.activePitchCount === 0) {
      if (this.lastPitch && releaseFrame - this.lastPitch.frame <= this.maxPitchAgeFrames) {
        return {
          frequencyHz: this.lastPitch.frequencyHz,
          midiNote: this.lastPitch.midiNote,
          centsOff: this.lastPitch.centsOff,
        };
      }
      return null;
    }

    const onsetMs = (this.activeNoteOnsetFrame / sampleRate) * 1000;
    const releaseMs = (releaseFrame / sampleRate) * 1000;
    const winStartMs = onsetMs + STABLE_WINDOW_START_MS;
    const winEndMs = releaseMs - STABLE_WINDOW_END_MS;

    let innerCount = 0;
    if (winEndMs >= winStartMs) {
      for (let i = 0; i < this.activePitchCount; i++) {
        const t = this.activePitchTimesMs[i];
        if (t >= winStartMs && t <= winEndMs) {
          this.activePitchSortBuf[innerCount++] = this.activePitchCents[i];
        }
      }
    }

    let medExactCents;
    if (innerCount >= STABLE_WINDOW_MIN_SAMPLES) {
      const slice = this.activePitchSortBuf.subarray(0, innerCount);
      slice.sort();
      const mid = innerCount >> 1;
      medExactCents = innerCount % 2 === 1 ? slice[mid] : 0.5 * (slice[mid - 1] + slice[mid]);
    } else {
      medExactCents = this.medianFromSlice(this.activePitchCents, this.activePitchCount);
    }

    const exactMidi = medExactCents / 100;
    const midiNote = Math.max(0, Math.min(127, Math.round(exactMidi)));
    const centsOff = Math.round((exactMidi - midiNote) * 1000) / 10;
    const frequencyHz = 440 * Math.pow(2, (exactMidi - 69) / 12);
    return { frequencyHz, midiNote, centsOff };
  }

  emitMicRelease(frame) {
    const payload = {
      type: 'mic-input',
      audioTimeSec: frame / sampleRate,
      eventType: 'release',
      velocityNorm: 0,
    };
    if (this.melodicPitchEnabled) {
      const stabilized = this.computeActiveNoteMedianPitch(frame);
      if (stabilized) {
        payload.pitchHz = stabilized.frequencyHz;
        payload.midiNote = stabilized.midiNote;
        payload.centsOff = stabilized.centsOff;
      }
    }
    this.activePitchCount = 0;
    this.activePitchRefCents = 0;
    this.port.postMessage(payload);
  }

  triggerPreviewNoteOn(midi, velocityNorm) {
    let slot = null;
    for (let i = 0; i < this.refVoices.length; i++) {
      if (this.refVoices[i].active && this.refVoices[i].previewMidi === midi) {
        slot = this.refVoices[i];
        break;
      }
    }
    if (!slot) {
      for (let i = 0; i < this.refVoices.length; i++) {
        if (!this.refVoices[i].active) {
          slot = this.refVoices[i];
          break;
        }
      }
    }
    if (!slot) slot = this.refVoices[0];

    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    slot.active = true;
    slot.kind = 'melodic';
    slot.previewMidi = midi;
    slot.sustainHold = true;
    slot.ageFrames = 0;
    slot.accentBoost = 1;
    slot.phase = 0;
    slot.phaseInc = (2 * Math.PI * freq) / sampleRate;
    slot.phase2 = 0;
    slot.phaseInc2 = (2 * Math.PI * freq * 2) / sampleRate;
    slot.phase3 = 0;
    slot.phaseInc3 = (2 * Math.PI * freq * 3) / sampleRate;
    slot.attackFrames = Math.max(16, Math.floor(0.01 * sampleRate));
    slot.noteFrames = Math.floor(sampleRate * 8);
    slot.releaseFrames = Math.max(64, Math.floor(0.09 * sampleRate));
    slot.totalFrames = slot.noteFrames + slot.releaseFrames;
    slot.sustainLevel = 0.65;
    slot.env = 1.0;
    slot.decay = Math.exp(-1.0 / (0.16 * sampleRate));
    slot.sustainEnv = 1.0;
    slot.sustainDecay = Math.exp(-1.0 / (3.0 * sampleRate));
    slot.harmEnv = 1.0;
    slot.harmDecay = Math.exp(-1.0 / (0.24 * sampleRate));
    slot.releaseStartAmp = 0.65;
    slot.gain = 0.34 * velocityNorm;
  }

  triggerPreviewNoteOff(midi) {
    for (let i = 0; i < this.refVoices.length; i++) {
      const v = this.refVoices[i];
      if (v.active && v.previewMidi === midi && v.sustainHold) {
        v.sustainHold = false;
        v.releaseStartAmp = (v.sustainLevel + (1 - v.sustainLevel) * v.env) * v.sustainEnv;
        v.noteFrames = Math.max(v.attackFrames, v.ageFrames);
        v.totalFrames = v.noteFrames + v.releaseFrames;
      }
    }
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
    slot.previewMidi = -1;
    slot.sustainHold = false;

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
    const exactCents = exactMidi * 100;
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

    let reportedMidi = midiNote;
    let reportedCents = centsOff;

    // Pitch-driven legato onset detection & median cents stabilization
    if (this.melodicPitchEnabled && clarity >= LEGATO_MIN_CLARITY) {
      const timeMs = audioTimeSec * 1000;
      const noiseFloor = Math.max(0.004, this.ppRms * 0.45);
      const peak = rms * 1.414;

      if (!this.noteActive && !this.measuringDynamic && rms >= noiseFloor) {
        if (!this.candActive) {
          this.candActive = true;
          this.candStartFrame = frame;
          this.candRefCents = exactCents;
          this.candCents[0] = exactCents;
          this.candTimesMs[0] = timeMs;
          this.candCount = 1;
          this.candRmsSum = rms;
          this.candPeak = peak;
        } else if (Math.abs(exactCents - this.candRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
          if (this.candCount < CANDIDATE_PITCH_CAP) {
            this.candCents[this.candCount] = exactCents;
            this.candTimesMs[this.candCount] = timeMs;
            this.candCount++;
          }
          this.candRmsSum += rms;
          if (peak > this.candPeak) this.candPeak = peak;
          this.candRefCents = this.medianFromSlice(this.candCents, this.candCount);

          if (frame - this.candStartFrame >= this.legatoSustainFrames) {
            const shiftFrames = Math.floor(sampleRate * (this.yinWindowMs * 0.00025));
            const onsetFrame = Math.max(0, this.candStartFrame - shiftFrames);
            const avgRms = this.candRmsSum / Math.max(1, this.candCount);
            const vel = this.normalizeVelocity(avgRms, this.candPeak);

            this.noteActive = true;
            this.lastOnsetFrame = onsetFrame;
            this.activeNoteOnsetFrame = onsetFrame;
            this.activeNoteOnsetVelocity = vel;
            this.activeOnsetPeak = Math.max(avgRms, noiseFloor * 2);
            this.belowReleaseSamples = 0;

            const copyCount = Math.min(this.candCount, ACTIVE_PITCH_CAP);
            for (let k = 0; k < copyCount; k++) {
              this.activePitchCents[k] = this.candCents[k];
              this.activePitchTimesMs[k] = this.candTimesMs[k];
            }
            this.activePitchCount = copyCount;
            this.activePitchRefCents = this.candRefCents;

            const exactM = this.candRefCents / 100;
            const mNote = Math.max(0, Math.min(127, Math.round(exactM)));
            const cOff = Math.round((exactM - mNote) * 1000) / 10;
            const hz = 440 * Math.pow(2, (exactM - 69) / 12);
            reportedMidi = mNote;
            reportedCents = cOff;

            this.resetCandidateState();
            this.port.postMessage({
              type: 'mic-input',
              audioTimeSec: onsetFrame / sampleRate,
              eventType: 'onset',
              velocityNorm: vel,
              rms: avgRms,
              peak: this.candPeak,
              pitchHz: hz,
              midiNote: mNote,
              centsOff: cOff,
            });
          }
        } else {
          this.candStartFrame = frame;
          this.candRefCents = exactCents;
          this.candCents[0] = exactCents;
          this.candTimesMs[0] = timeMs;
          this.candCount = 1;
          this.candRmsSum = rms;
          this.candPeak = peak;
        }
      } else if (this.noteActive) {
        if (this.activePitchCount === 0) {
          this.activePitchCents[0] = exactCents;
          this.activePitchTimesMs[0] = timeMs;
          this.activePitchCount = 1;
          this.activePitchRefCents = exactCents;
          this.resetCandidateState();
        } else if (Math.abs(exactCents - this.activePitchRefCents) >= LEGATO_DELTA_CENTS) {
          if (!this.candActive) {
            this.candActive = true;
            this.candStartFrame = frame;
            this.candRefCents = exactCents;
            this.candCents[0] = exactCents;
            this.candTimesMs[0] = timeMs;
            this.candCount = 1;
            this.candRmsSum = rms;
            this.candPeak = peak;
          } else if (Math.abs(exactCents - this.candRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
            if (this.candCount < CANDIDATE_PITCH_CAP) {
              this.candCents[this.candCount] = exactCents;
              this.candTimesMs[this.candCount] = timeMs;
              this.candCount++;
            }
            this.candRmsSum += rms;
            if (peak > this.candPeak) this.candPeak = peak;
            this.candRefCents = this.medianFromSlice(this.candCents, this.candCount);

            const cooledDown = frame - this.lastOnsetFrame >= this.minRetriggerSamples;
            if (frame - this.candStartFrame >= this.legatoSustainFrames && cooledDown) {
              if (this.measuringDynamic && this.dynamicSampleCount > 0) {
                const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
                const winVel = this.normalizeVelocity(winRms, this.dynamicPeak);
                this.measuringDynamic = false;
                this.emitMicOnset(this.dynamicStartFrame, winVel, winRms, this.dynamicPeak);
              }

              const shiftFrames = Math.floor(sampleRate * (this.yinWindowMs * 0.00025));
              const transitionFrame = Math.max(
                this.activeNoteOnsetFrame + this.minRetriggerSamples,
                this.candStartFrame - shiftFrames
              );

              this.emitMicRelease(transitionFrame);

              const avgRms = this.candRmsSum / Math.max(1, this.candCount);
              const vel = this.normalizeVelocity(avgRms, this.candPeak);
              const peakOut = this.candPeak;
              const copyCount = Math.min(this.candCount, ACTIVE_PITCH_CAP);
              for (let k = 0; k < copyCount; k++) {
                this.activePitchCents[k] = this.candCents[k];
                this.activePitchTimesMs[k] = this.candTimesMs[k];
              }
              this.activePitchCount = copyCount;
              this.activePitchRefCents = this.candRefCents;
              this.activeNoteOnsetFrame = transitionFrame;
              this.activeNoteOnsetVelocity = vel;
              this.lastOnsetFrame = transitionFrame;
              this.activeOnsetPeak = Math.max(avgRms, noiseFloor * 2);
              this.belowReleaseSamples = 0;

              const exactM = this.candRefCents / 100;
              const mNote = Math.max(0, Math.min(127, Math.round(exactM)));
              const cOff = Math.round((exactM - mNote) * 1000) / 10;
              const hz = 440 * Math.pow(2, (exactM - 69) / 12);
              reportedMidi = mNote;
              reportedCents = cOff;

              this.resetCandidateState();
              this.port.postMessage({
                type: 'mic-input',
                audioTimeSec: transitionFrame / sampleRate,
                eventType: 'onset',
                velocityNorm: vel,
                rms: avgRms,
                peak: peakOut,
                pitchHz: hz,
                midiNote: mNote,
                centsOff: cOff,
              });
            }
          } else {
            this.candStartFrame = frame;
            this.candRefCents = exactCents;
            this.candCents[0] = exactCents;
            this.candTimesMs[0] = timeMs;
            this.candCount = 1;
            this.candRmsSum = rms;
            this.candPeak = peak;
          }
        } else {
          this.resetCandidateState();
          if (this.activePitchCount < ACTIVE_PITCH_CAP) {
            this.activePitchCents[this.activePitchCount] = exactCents;
            this.activePitchTimesMs[this.activePitchCount] = timeMs;
            this.activePitchCount++;
          }
          if (this.activePitchCount >= 3) {
            const med = this.medianFromSlice(this.activePitchCents, this.activePitchCount);
            this.activePitchRefCents = med;
            const exactM = med / 100;
            reportedMidi = Math.max(0, Math.min(127, Math.round(exactM)));
            reportedCents = Math.round((exactM - reportedMidi) * 1000) / 10;
          }
        }
      }
    }

    this.port.postMessage({
      type: 'pitch-sample',
      frequencyHz,
      midiNote: reportedMidi,
      centsOff: reportedCents,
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

        const suppressLegatoFlux =
          this.melodicPitchEnabled &&
          this.noteActive &&
          subRms <= this.activeOnsetPeak * 1.45;

        if (!this.noteActive && canRetrigger && flux > onsetThreshold && subRms > noiseFloor) {
          this.resetCandidateState();
          this.noteActive = true;
          this.lastOnsetFrame = frame;
          this.activeNoteOnsetFrame = frame;
          this.activePitchCount = 0;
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
          subRms > this.activeOnsetPeak * 0.6 &&
          !suppressLegatoFlux
        ) {
          if (this.measuringDynamic && this.dynamicSampleCount > 0) {
            const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
            const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
            this.emitMicOnset(this.dynamicStartFrame, velocityNorm, winRms, this.dynamicPeak);
          }
          this.resetCandidateState();
          this.emitMicRelease(frame);

          this.lastOnsetFrame = frame;
          this.activeNoteOnsetFrame = frame;
          this.activePitchCount = 0;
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
              this.resetCandidateState();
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
              this.emitMicRelease(frame);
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
            if (tPos < voice.noteFrames || voice.sustainHold) {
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
              if (tPos === voice.noteFrames - 1 && !voice.sustainHold) {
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
