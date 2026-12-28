/**
 * RhythmAcademy AudioWorkletProcessor
 *
 * Strictly sample-accurate audio engine running on the Web Audio rendering thread:
 * 1. Synthesizes metronome clicks directly from `currentFrame / sampleRate`
 *    using strong (1320 Hz), medium (990 Hz), and weak (660 Hz) accents + count-in.
 * 2. Performs microphone onset & release detection via high-frequency energy /
 *    spectral flux over sliding frames + 30 ms RMS/peak dynamic estimation
 *    normalized against calibrated [ppRms, ffRms] with release hysteresis.
 *
 * Zero setInterval / setTimeout usage.
 */

const FREQ_BY_ACCENT = {
  strong: 1320,
  medium: 990,
  weak: 660,
};

const GAIN_BY_ACCENT = {
  strong: 0.72,
  medium: 0.52,
  weak: 0.36,
};

class RhythmAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Playback / metronome state
    this.isPlaying = false;
    this.sessionStartFrame = 0;
    this.countInDurationSec = 0;
    this.loopEnabled = false;
    this.loopDurationSec = 0;
    this.metronomeMuted = false;
    this.metronomeGain = 0.75;

    // Schedule arrays: sorted by timeSec
    // { timeSec: number, accent: 'strong' | 'medium' | 'weak', isCountIn: boolean }
    this.countInEvents = [];
    this.scoreEvents = [];
    this.nextCountInIdx = 0;
    this.nextScoreIdx = 0;
    this.loopIteration = 0;

    // Active synthesized voices (fixed pool, GC-friendly)
    // { phase, phaseInc, env, decay, gain, active, harmonicPhase, harmonicInc }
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
        this.isPlaying = true;

        this.port.postMessage({
          type: 'started',
          startFrame: this.sessionStartFrame,
          startTimeSec: this.sessionStartFrame / sampleRate,
        });
        break;
      }

      case 'stop': {
        this.isPlaying = false;
        this.countInEvents = [];
        this.scoreEvents = [];
        this.nextCountInIdx = 0;
        this.nextScoreIdx = 0;
        this.loopIteration = 0;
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

      case 'preview-click': {
        const accent = msg.accent === 'strong' || msg.accent === 'medium' ? msg.accent : 'weak';
        this.triggerClick(accent, 0);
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

      default:
        break;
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
  }

  triggerClick(accent, offsetFrames) {
    if (this.metronomeMuted) return;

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
    // Short percussive click decay (~32 ms strong, ~24 ms weak)
    const decayTimeSec = accent === 'strong' ? 0.032 : accent === 'medium' ? 0.026 : 0.022;

    slot.phase = -offsetFrames * ((2 * Math.PI * freq) / sampleRate);
    slot.phaseInc = (2 * Math.PI * freq) / sampleRate;
    slot.harmonicPhase = -offsetFrames * ((2 * Math.PI * freq * 2.02) / sampleRate);
    slot.harmonicInc = (2 * Math.PI * freq * 2.02) / sampleRate;
    slot.env = 1.0;
    slot.decay = Math.exp(-1.0 / (decayTimeSec * sampleRate));
    slot.gain = accentGain * this.metronomeGain;
    slot.active = true;
  }

  scheduleBlockEvents(blockStartFrame, blockEndFrame) {
    if (!this.isPlaying) return;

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
      this.triggerClick(ev.accent, targetFrame - blockStartFrame);
      this.port.postMessage({
        type: 'beat',
        isCountIn: true,
        accent: ev.accent,
        beatIndex: this.nextCountInIdx,
        audioTimeSec: targetFrame / sampleRate,
        scoreTimeSec: ev.timeSec - this.countInDurationSec,
      });
      this.nextCountInIdx++;
    }

    // 2. Score / loop events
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

      this.triggerClick(ev.accent, targetFrame - blockStartFrame);
      this.port.postMessage({
        type: 'beat',
        isCountIn: false,
        accent: ev.accent,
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
    // Combine RMS (energy body) and peak (transient snap)
    const energy = 0.72 * rms + 0.28 * peak;
    const low = Math.max(1e-5, this.ppRms);
    const high = Math.max(low + 1e-4, this.ffRms);
    // Log-amplitude mapping feels perceptually linear to musicians
    const logVal = Math.log10(Math.max(energy, low * 0.25) / low);
    const logSpan = Math.log10(high / low);
    const norm = logSpan > 1e-5 ? logVal / logSpan : 0.5;
    return Math.max(0.05, Math.min(1.0, norm));
  }

  processMicrophone(inputChannel, blockStartFrame) {
    if (!this.micEnabled || !inputChannel || inputChannel.length === 0) return;

    const len = inputChannel.length;
    for (let i = 0; i < len; i++) {
      const sample = inputChannel[i];
      const absSample = Math.abs(sample);
      const frame = blockStartFrame + i;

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

          this.port.postMessage({
            type: 'mic-input',
            audioTimeSec: this.dynamicStartFrame / sampleRate,
            eventType: 'onset',
            velocityNorm,
            rms: winRms,
            peak: this.dynamicPeak,
          });
        }
      }

      // Evaluate sub-frame (~5.8 ms) for spectral/energy flux onset & release hysteresis
      if (this.subFrameCount >= this.subFrameSize) {
        const subRms = Math.sqrt(this.subFrameSqSum / this.subFrameCount);
        const hfRms = Math.sqrt(this.subFrameHfEnergy / this.subFrameCount);
        const flux = Math.max(0, hfRms - this.prevHfEnergy);
        this.prevHfEnergy = hfRms;

        const medianFlux = this.getAdaptiveMedianFlux();
        const noiseFloor = Math.max(0.004, this.ppRms * 0.45);
        const onsetThreshold = Math.max(noiseFloor * 1.4, medianFlux * 2.6 + noiseFloor * 0.5);

        // Update history buffer AFTER comparing against previous baseline
        this.fluxHistory[this.fluxHistoryIdx] = flux;
        this.fluxHistoryIdx++;
        if (this.fluxHistoryIdx >= this.fluxHistorySize) {
          this.fluxHistoryIdx = 0;
          this.fluxHistoryFilled = true;
        }

        const canRetrigger = frame - this.lastOnsetFrame >= this.minRetriggerSamples;

        if (!this.noteActive && canRetrigger && flux > onsetThreshold && subRms > noiseFloor) {
          // If a previous onset was still closing, close it first
          this.noteActive = true;
          this.lastOnsetFrame = frame;
          this.measuringDynamic = true;
          this.dynamicStartFrame = frame;
          this.dynamicSqSum = this.subFrameSqSum;
          this.dynamicSampleCount = this.subFrameCount;
          this.dynamicPeak = this.subFramePeak;
          this.activeOnsetPeak = Math.max(subRms, noiseFloor * 2);
          this.belowReleaseSamples = 0;
        } else if (this.noteActive && canRetrigger && flux > onsetThreshold * 1.65 && subRms > this.activeOnsetPeak * 0.6) {
          // Fast re-articulation (flam / tremolo / repeated notes)
          if (this.measuringDynamic && this.dynamicSampleCount > 0) {
            const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
            const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
            this.port.postMessage({
              type: 'mic-input',
              audioTimeSec: this.dynamicStartFrame / sampleRate,
              eventType: 'onset',
              velocityNorm,
              rms: winRms,
              peak: this.dynamicPeak,
            });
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
              // Flush pending onset if release happened before 30 ms finished
              if (this.measuringDynamic && this.dynamicSampleCount > 0) {
                const winRms = Math.sqrt(this.dynamicSqSum / this.dynamicSampleCount);
                const velocityNorm = this.normalizeVelocity(winRms, this.dynamicPeak);
                this.measuringDynamic = false;
                this.port.postMessage({
                  type: 'mic-input',
                  audioTimeSec: this.dynamicStartFrame / sampleRate,
                  eventType: 'onset',
                  velocityNorm,
                  rms: winRms,
                  peak: this.dynamicPeak,
                });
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

  process(inputs, outputs) {
    const output = outputs[0];
    const blockSize = output && output[0] ? output[0].length : 128;
    const blockStartFrame = currentFrame;
    const blockEndFrame = blockStartFrame + blockSize;

    // 1. Schedule sample-accurate metronome clicks
    this.scheduleBlockEvents(blockStartFrame, blockEndFrame);

    // 2. Render active click voices to all output channels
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

      // Soft limiter clamp & copy mono click to remaining output channels
      for (let i = 0; i < blockSize; i++) {
        if (ch0[i] > 0.98) ch0[i] = 0.98;
        else if (ch0[i] < -0.98) ch0[i] = -0.98;
      }
      for (let c = 1; c < output.length; c++) {
        output[c].set(ch0);
      }
    }

    // 3. Process microphone input (no pass-through to avoid feedback)
    const input = inputs[0];
    if (input && input.length > 0) {
      this.processMicrophone(input[0], blockStartFrame);
    }

    return true;
  }
}

registerProcessor('rhythm-audio-processor', RhythmAudioProcessor);
