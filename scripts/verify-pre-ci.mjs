import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const skipBuilds = args.has('--skip-builds');
const fastMode = args.has('--fast');

const FFT_SIZE = 512;
const HOP_SIZE = 128;
const ENERGY_WINDOW_MS = 30.0;
const FLUX_HISTORY_LEN = 21;
const YIN_WINDOW_SIZE = 2048;
const YIN_HOP_SIZE = 256;
const LEGATO_MIN_CLARITY = 0.8;
const LEGATO_DELTA_CENTS = 60.0;
const LEGATO_CANDIDATE_TOLERANCE_CENTS = 45.0;
const LEGATO_SUSTAIN_MS = 40.0;
const STABLE_WINDOW_START_MS = 40.0;
const STABLE_WINDOW_END_MS = 20.0;
const STABLE_WINDOW_MIN_SAMPLES = 3;
const DEFAULT_MIC_PP_RMS = 0.015;
const DEFAULT_MIC_FF_RMS = 0.25;

// --- Radix-2 Cooley-Tukey FFT (matches rustfft forward FFT) ---
function fftForward(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function freqToExactCents(freqHz) {
  return 100.0 * (69.0 + 12.0 * Math.log2(freqHz / 440.0));
}

function exactCentsToPitch(exactCents) {
  const exactMidi = exactCents / 100.0;
  const midiNote = Math.max(0, Math.min(127, Math.round(exactMidi)));
  const centsOff = Math.round((exactMidi - midiNote) * 1000.0) / 10.0;
  const freqHz = 440.0 * Math.pow(2.0, (exactMidi - 69.0) / 12.0);
  return { freqHz, midiNote, centsOff };
}

function frequencyToMidiCents(freqHz) {
  if (!Number.isFinite(freqHz) || freqHz <= 0) return { midiNote: 0, centsOff: 0 };
  const exactMidi = 69.0 + 12.0 * Math.log2(freqHz / 440.0);
  const midiRounded = Math.round(exactMidi);
  const centsOff = Math.round((exactMidi - midiRounded) * 1000.0) / 10.0;
  return { midiNote: Math.max(0, Math.min(127, midiRounded)), centsOff };
}

function median(arr) {
  if (arr.length === 0) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

function detectPitchYin(samples, sampleRate, threshold = 0.12, minFreq = 65.0, maxFreq = 1200.0) {
  if (samples.length < 32 || sampleRate === 0) return null;
  const minF = Math.max(20.0, minFreq);
  const maxF = Math.min(sampleRate * 0.45, maxFreq);
  if (maxF <= minF) return null;

  let sq = 0;
  for (let i = 0; i < samples.length; i++) sq += samples[i] * samples[i];
  if (Math.sqrt(sq / samples.length) < 0.008) return null;

  const tauMin = Math.max(2, Math.floor(sampleRate / maxF));
  const tauMax = Math.min(samples.length >> 1, Math.ceil(sampleRate / minF));
  if (tauMax <= tauMin + 2) return null;
  const winLen = samples.length - tauMax;
  if (winLen < 16) return null;

  const diff = new Float64Array(tauMax + 1);
  const cmndf = new Float64Array(tauMax + 1);
  cmndf[0] = 1.0;

  let runningSum = 0.0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0.0;
    for (let j = 0; j < winLen; j++) {
      const d = samples[j] - samples[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
    runningSum += sum;
    cmndf[tau] = runningSum > 0.0 ? (sum * tau) / runningSum : 1.0;
  }

  let tauBest = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cmndf[tau] < threshold) {
      let best = tau;
      while (best + 1 <= tauMax && cmndf[best + 1] < cmndf[best]) best++;
      tauBest = best;
      break;
    }
  }
  if (tauBest < 0) return null;

  let betterTau = tauBest;
  if (tauBest > 1 && tauBest < tauMax) {
    const s0 = diff[tauBest - 1];
    const s1 = diff[tauBest];
    const s2 = diff[tauBest + 1];
    const denom = 2.0 * (s0 - 2.0 * s1 + s2);
    if (Math.abs(denom) > 1e-18) {
      const shift = (s0 - s2) / denom;
      if (shift >= -1.0 && shift <= 1.0) betterTau = tauBest + shift;
    }
  }

  const freqHz = sampleRate / betterTau;
  if (!Number.isFinite(freqHz) || freqHz < minF * 0.9 || freqHz > maxF * 1.1) return null;
  const clarity = Math.max(0.0, Math.min(1.0, 1.0 - cmndf[tauBest]));
  const { midiNote, centsOff } = frequencyToMidiCents(freqHz);
  return { freqHz, midiNote, centsOff, clarity };
}

/**
 * Bit-exact simulation of `src-tauri/src/input/mic_onset.rs::MicOnsetDetector`.
 */
class RustMicOnsetDetectorSim {
  constructor(sampleRate, options = {}) {
    this.config = {
      sampleRate,
      ppRms: DEFAULT_MIC_PP_RMS,
      ffRms: DEFAULT_MIC_FF_RMS,
      fluxThresholdMultiplier: 2.6,
      minFluxFloor: 0.015,
      releaseRatio: 0.28,
      releaseHoldFrames: 4,
      refractoryMs: 45.0,
      melodicPitchEnabled: Boolean(options.melodicPitchEnabled),
      yinThreshold: 0.12,
      suppressLegatoFlux: options.suppressLegatoFlux !== false,
    };

    this.hannWindow = new Float32Array(FFT_SIZE);
    for (let n = 0; n < FFT_SIZE; n++) {
      this.hannWindow[n] = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * n) / (FFT_SIZE - 1)));
    }
    this.prevMagnitudes = new Float32Array(FFT_SIZE / 2 + 1);
    this.ringBuffer = new Float32Array(FFT_SIZE);
    this.ringPos = 0;
    this.samplesSinceHop = 0;
    this.fluxHistory = [];
    this.energyWindowSamples = Math.max(1, Math.round((sampleRate * ENERGY_WINDOW_MS) / 1000.0));
    this.pendingOnset = null;
    this.isActive = false;
    this.activeOnsetEnergy = 0;
    this.belowReleaseCount = 0;
    this.lastOnsetUs = null;
    this.hopSumSq = 0;
    this.hopCount = 0;

    this.yinRing = new Float32Array(YIN_WINDOW_SIZE);
    this.yinWindow = new Float32Array(YIN_WINDOW_SIZE);
    this.yinRingPos = 0;
    this.yinHopCounter = 0;
    this.activeOnsetUs = 0;
    this.activePitchRefCents = 0;
    this.activePitchSamples = [];
    this.candActive = false;
    this.candStartUs = 0;
    this.candRefCents = 0;
    this.candSamples = [];
    this.candRmsSum = 0;
    this.candPeak = 0;
  }

  resetCandidate() {
    this.candActive = false;
    this.candSamples = [];
    this.candRmsSum = 0;
    this.candPeak = 0;
  }

  normalizeEnergy(rms, peak) {
    const combined = Math.max(rms, peak * 0.35);
    const pp = Math.max(this.config.ppRms, 1e-5);
    const ff = Math.max(this.config.ffRms, pp + 1e-4);
    return Math.max(0.0, Math.min(1.0, (combined - pp) / (ff - pp)));
  }

  computeStablePitch(releaseUs) {
    if (this.activePitchSamples.length === 0) return null;
    const onsetMs = this.activeOnsetUs / 1000.0;
    const releaseMs = releaseUs / 1000.0;
    const winStartMs = onsetMs + STABLE_WINDOW_START_MS;
    const winEndMs = releaseMs - STABLE_WINDOW_END_MS;
    const inner =
      winEndMs >= winStartMs
        ? this.activePitchSamples
            .filter(
              (s) => s.timestampUs / 1000.0 >= winStartMs && s.timestampUs / 1000.0 <= winEndMs
            )
            .map((s) => s.exactCents)
        : [];
    const med =
      inner.length >= STABLE_WINDOW_MIN_SAMPLES
        ? median(inner)
        : median(this.activePitchSamples.map((s) => s.exactCents));
    return med === null ? null : exactCentsToPitch(med);
  }

  emitRelease(timestampUs, out) {
    const ev = {
      timestampUs,
      timestampMs: timestampUs / 1000.0,
      eventType: 'Release',
      velocityNorm: 0,
      midiNote: null,
      pitchHz: null,
      pitchCentsOff: null,
    };
    if (this.config.melodicPitchEnabled) {
      const pitch = this.computeStablePitch(timestampUs);
      if (pitch) {
        ev.pitchHz = pitch.freqHz;
        ev.midiNote = pitch.midiNote;
        ev.pitchCentsOff = pitch.centsOff;
      }
    }
    this.activePitchSamples = [];
    this.activePitchRefCents = 0;
    out.push(ev);
  }

  finalizePendingOnset(out) {
    const pending = this.pendingOnset;
    if (!pending) return;
    this.pendingOnset = null;

    const count = Math.max(1, pending.samplesCollected);
    const rms = Math.sqrt(pending.sumSq / count);
    const combinedEnergy = Math.max(rms, pending.peak * 0.35);
    const velocityNorm = this.normalizeEnergy(rms, pending.peak);

    this.activeOnsetEnergy = Math.max(combinedEnergy, this.config.ppRms);
    this.activeOnsetUs = pending.timestampUs;
    this.activePitchSamples = [];
    this.isActive = true;
    this.belowReleaseCount = 0;

    const ev = {
      timestampUs: pending.timestampUs,
      timestampMs: pending.timestampUs / 1000.0,
      eventType: 'Onset',
      velocityNorm,
      midiNote: null,
      pitchHz: null,
      pitchCentsOff: null,
    };
    if (this.config.melodicPitchEnabled) {
      const det = detectPitchYin(
        this.yinWindow,
        this.config.sampleRate,
        this.config.yinThreshold,
        65.0,
        1200.0
      );
      if (det && det.clarity >= LEGATO_MIN_CLARITY) {
        ev.pitchHz = det.freqHz;
        ev.midiNote = det.midiNote;
        ev.pitchCentsOff = det.centsOff;
        this.activePitchRefCents = freqToExactCents(det.freqHz);
        this.activePitchSamples.push({
          timestampUs: pending.timestampUs,
          exactCents: this.activePitchRefCents,
        });
      }
    }
    out.push(ev);
  }

  runYinHop(timestampUs, out) {
    let sqSum = 0;
    let peak = 0;
    for (let i = 0; i < YIN_WINDOW_SIZE; i++) {
      const s = this.yinRing[(this.yinRingPos + i) % YIN_WINDOW_SIZE];
      this.yinWindow[i] = s;
      sqSum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }

    const rms = Math.sqrt(sqSum / YIN_WINDOW_SIZE);
    const noiseFloor = Math.max(0.004, this.config.ppRms * 0.45);
    if (rms < noiseFloor) {
      this.resetCandidate();
      return;
    }

    const det = detectPitchYin(
      this.yinWindow,
      this.config.sampleRate,
      this.config.yinThreshold,
      65.0,
      1200.0
    );
    if (!det || det.clarity < LEGATO_MIN_CLARITY) return;

    const exactCents = freqToExactCents(det.freqHz);
    const samplePt = { timestampUs, exactCents };
    const sustainUs = Math.round(LEGATO_SUSTAIN_MS * 1000.0);
    const windowShiftUs = Math.floor(
      (YIN_WINDOW_SIZE / Math.max(1, this.config.sampleRate)) * 250000.0
    );
    const refractoryUs = Math.round(this.config.refractoryMs * 1000.0);

    if (!this.isActive && !this.pendingOnset) {
      if (!this.candActive) {
        this.candActive = true;
        this.candStartUs = timestampUs;
        this.candRefCents = exactCents;
        this.candSamples = [samplePt];
        this.candRmsSum = rms;
        this.candPeak = peak;
      } else if (Math.abs(exactCents - this.candRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
        this.candSamples.push(samplePt);
        this.candRmsSum += rms;
        if (peak > this.candPeak) this.candPeak = peak;
        const m = median(this.candSamples.map((s) => s.exactCents));
        if (m !== null) this.candRefCents = m;

        const cooledDown =
          this.lastOnsetUs === null || timestampUs - this.lastOnsetUs >= refractoryUs;
        if (timestampUs - this.candStartUs >= sustainUs && cooledDown) {
          const onsetUs = Math.max(0, this.candStartUs - windowShiftUs);
          const avgRms = this.candRmsSum / Math.max(1, this.candSamples.length);
          const vel = this.normalizeEnergy(avgRms, this.candPeak);
          const pitch = exactCentsToPitch(this.candRefCents);

          this.isActive = true;
          this.activeOnsetUs = onsetUs;
          this.lastOnsetUs = onsetUs;
          this.activeOnsetEnergy = Math.max(avgRms, this.config.ppRms);
          this.belowReleaseCount = 0;
          this.activePitchRefCents = this.candRefCents;
          this.activePitchSamples = [...this.candSamples];
          this.resetCandidate();

          out.push({
            timestampUs: onsetUs,
            timestampMs: onsetUs / 1000.0,
            eventType: 'Onset',
            velocityNorm: vel,
            midiNote: pitch.midiNote,
            pitchHz: pitch.freqHz,
            pitchCentsOff: pitch.centsOff,
          });
        }
      } else {
        this.candStartUs = timestampUs;
        this.candRefCents = exactCents;
        this.candSamples = [samplePt];
        this.candRmsSum = rms;
        this.candPeak = peak;
      }
      return;
    }

    if (this.isActive) {
      if (this.activePitchSamples.length === 0) {
        this.activePitchRefCents = exactCents;
        this.activePitchSamples.push(samplePt);
        this.resetCandidate();
        return;
      }

      if (Math.abs(exactCents - this.activePitchRefCents) >= LEGATO_DELTA_CENTS) {
        if (!this.candActive) {
          this.candActive = true;
          this.candStartUs = timestampUs;
          this.candRefCents = exactCents;
          this.candSamples = [samplePt];
          this.candRmsSum = rms;
          this.candPeak = peak;
        } else if (Math.abs(exactCents - this.candRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
          this.candSamples.push(samplePt);
          this.candRmsSum += rms;
          if (peak > this.candPeak) this.candPeak = peak;
          const m = median(this.candSamples.map((s) => s.exactCents));
          if (m !== null) this.candRefCents = m;

          const cooledDown =
            this.lastOnsetUs === null || timestampUs - this.lastOnsetUs >= refractoryUs;
          if (timestampUs - this.candStartUs >= sustainUs && cooledDown) {
            if (this.pendingOnset) this.finalizePendingOnset(out);
            const transitionUs = Math.max(
              Math.max(0, this.candStartUs - windowShiftUs),
              this.activeOnsetUs + refractoryUs
            );
            this.emitRelease(transitionUs, out);

            const avgRms = this.candRmsSum / Math.max(1, this.candSamples.length);
            const vel = this.normalizeEnergy(avgRms, this.candPeak);
            const pitch = exactCentsToPitch(this.candRefCents);

            this.activeOnsetUs = transitionUs;
            this.lastOnsetUs = transitionUs;
            this.activeOnsetEnergy = Math.max(avgRms, this.config.ppRms);
            this.belowReleaseCount = 0;
            this.activePitchRefCents = this.candRefCents;
            this.activePitchSamples = [...this.candSamples];
            this.resetCandidate();

            out.push({
              timestampUs: transitionUs,
              timestampMs: transitionUs / 1000.0,
              eventType: 'Onset',
              velocityNorm: vel,
              midiNote: pitch.midiNote,
              pitchHz: pitch.freqHz,
              pitchCentsOff: pitch.centsOff,
            });
          }
        } else {
          this.candStartUs = timestampUs;
          this.candRefCents = exactCents;
          this.candSamples = [samplePt];
          this.candRmsSum = rms;
          this.candPeak = peak;
        }
      } else {
        this.resetCandidate();
        this.activePitchSamples.push(samplePt);
        if (this.activePitchSamples.length >= 3) {
          const m = median(this.activePitchSamples.map((s) => s.exactCents));
          if (m !== null) this.activePitchRefCents = m;
        }
      }
    }
  }

  processHop(timestampUs, out) {
    const re = new Float64Array(FFT_SIZE);
    const im = new Float64Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = (this.ringPos + i) % FFT_SIZE;
      re[i] = this.ringBuffer[idx] * this.hannWindow[i];
    }
    fftForward(re, im);

    const half = FFT_SIZE / 2;
    let flux = 0;
    for (let bin = 1; bin <= half; bin++) {
      const mag = Math.hypot(re[bin], im[bin]) / FFT_SIZE;
      const diff = mag - this.prevMagnitudes[bin];
      if (diff > 0) flux += diff;
      this.prevMagnitudes[bin] = mag;
    }

    const med = median(this.fluxHistory) ?? 0;
    const threshold = med * this.config.fluxThresholdMultiplier + this.config.minFluxFloor;
    if (this.fluxHistory.length >= FLUX_HISTORY_LEN) this.fluxHistory.shift();
    this.fluxHistory.push(flux);

    const hopRms = this.hopCount > 0 ? Math.sqrt(this.hopSumSq / this.hopCount) : 0;
    this.hopSumSq = 0;
    this.hopCount = 0;

    const refractoryUs = Math.round(this.config.refractoryMs * 1000.0);
    const cooledDown =
      this.lastOnsetUs === null || timestampUs - this.lastOnsetUs >= refractoryUs;

    const suppressLegatoFlux =
      this.config.suppressLegatoFlux &&
      this.config.melodicPitchEnabled &&
      this.isActive &&
      hopRms <= this.activeOnsetEnergy * 1.45;

    if (
      flux > threshold &&
      cooledDown &&
      hopRms >= this.config.ppRms * 0.45 &&
      !suppressLegatoFlux
    ) {
      if (this.pendingOnset) {
        this.finalizePendingOnset(out);
      } else if (this.isActive) {
        this.emitRelease(timestampUs, out);
      }
      this.resetCandidate();
      this.pendingOnset = {
        timestampUs,
        samplesCollected: 0,
        sumSq: 0,
        peak: 0,
      };
      this.lastOnsetUs = timestampUs;
      this.belowReleaseCount = 0;
      return;
    }

    if (this.isActive && !this.pendingOnset) {
      const releaseThreshold = Math.max(
        this.activeOnsetEnergy * this.config.releaseRatio,
        this.config.ppRms * 0.45
      );
      if (hopRms < releaseThreshold) {
        this.belowReleaseCount += 1;
        if (this.belowReleaseCount >= this.config.releaseHoldFrames) {
          this.isActive = false;
          this.belowReleaseCount = 0;
          this.resetCandidate();
          this.emitRelease(timestampUs, out);
        }
      } else {
        this.belowReleaseCount = 0;
      }
    }
  }

  processBlock(samples, startTimestampUs = 0) {
    const out = [];
    const sr = Math.max(1, this.config.sampleRate);
    for (let idx = 0; idx < samples.length; idx++) {
      const sample = samples[idx];
      const timestampUs = startTimestampUs + Math.floor((idx * 1_000_000) / sr);

      if (this.config.melodicPitchEnabled) {
        this.yinRing[this.yinRingPos] = sample;
        this.yinRingPos = (this.yinRingPos + 1) % YIN_WINDOW_SIZE;
        this.yinHopCounter += 1;
        if (this.yinHopCounter >= YIN_HOP_SIZE) {
          this.yinHopCounter = 0;
          this.runYinHop(timestampUs, out);
        }
      }

      if (this.pendingOnset) {
        this.pendingOnset.sumSq += sample * sample;
        const absS = Math.abs(sample);
        if (absS > this.pendingOnset.peak) this.pendingOnset.peak = absS;
        this.pendingOnset.samplesCollected += 1;
        if (this.pendingOnset.samplesCollected >= this.energyWindowSamples) {
          this.finalizePendingOnset(out);
        }
      }

      this.ringBuffer[this.ringPos] = sample;
      this.ringPos = (this.ringPos + 1) % FFT_SIZE;

      this.hopSumSq += sample * sample;
      this.hopCount += 1;
      this.samplesSinceHop += 1;
      if (this.samplesSinceHop >= HOP_SIZE) {
        this.samplesSinceHop = 0;
        this.processHop(timestampUs, out);
      }
    }
    return out;
  }
}

function makeLegatoSignal(sr, f1, ms1, f2, ms2, amp = 0.4) {
  const n1 = Math.floor((sr * ms1) / 1000);
  const n2 = Math.floor((sr * ms2) / 1000);
  const sig = new Float32Array(n1 + n2);
  let phase = 0;
  for (let i = 0; i < n1 + n2; i++) {
    const freq = i < n1 ? f1 : f2;
    phase += (2 * Math.PI * freq) / sr;
    sig[i] = Math.sin(phase) * amp;
  }
  return sig;
}

function makeScoopSignal(sr) {
  const scoopLen = Math.floor((sr * 35) / 1000);
  const steadyLen = Math.floor((sr * 265) / 1000);
  const silenceLen = 4800;
  const scoopHz = 440.0 * Math.pow(2.0, -45.0 / 1200.0);
  const sig = new Float32Array(scoopLen + steadyLen + silenceLen);
  let phase = 0;
  for (let i = 0; i < scoopLen + steadyLen; i++) {
    const freq = i < scoopLen ? scoopHz : 440.0;
    phase += (2 * Math.PI * freq) / sr;
    sig[i] = Math.sin(phase) * 0.4;
  }
  return sig;
}

const results = [];
let failures = 0;

function check(stage, label, condition, detail = '') {
  results.push({ stage, label, ok: Boolean(condition), detail });
  if (condition) {
    console.log(`OK   [${stage}] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.error(`FAIL [${stage}] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function runNpmScript(scriptName) {
  const isWin = process.platform === 'win32';
  const npmBin = isWin ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmBin, ['run', '--silent', scriptName], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    shell: isWin,
    windowsHide: true,
  });
  return res;
}

// =========================================================================
// Stage 1: Static Rust & Worklet DSP Guard Audit
// =========================================================================
console.log('=== Stage 1: Static Rust & Worklet DSP Guard Audit ===');
const micOnsetPath = path.join(REPO_ROOT, 'src-tauri', 'src', 'input', 'mic_onset.rs');
const workletPath = path.join(REPO_ROOT, 'public', 'rhythm-audio-worklet.js');
const micOnsetSrc = readFileSync(micOnsetPath, 'utf8');
const workletSrc = readFileSync(workletPath, 'utf8');
const workletNoComments = workletSrc
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

check(
  'Stage1',
  'mic_onset.rs defines suppress_legato_flux',
  micOnsetSrc.includes('let suppress_legato_flux')
);
check(
  'Stage1',
  'mic_onset.rs applies !suppress_legato_flux in process_hop',
  micOnsetSrc.includes('&& !suppress_legato_flux')
);
check(
  'Stage1',
  'rhythm-audio-worklet.js defines suppressLegatoFlux',
  workletSrc.includes('const suppressLegatoFlux')
);
check(
  'Stage1',
  'rhythm-audio-worklet.js applies !suppressLegatoFlux on active-note HF flux branch',
  workletSrc.includes('!suppressLegatoFlux')
);
check(
  'Stage1',
  'rhythm-audio-worklet.js contains zero setInterval( calls',
  !/\bsetInterval\s*\(/.test(workletNoComments)
);

// =========================================================================
// Stage 2: Bit-Exact MicOnsetDetector Simulation Suite
// =========================================================================
console.log('\n=== Stage 2: Bit-Exact MicOnsetDetector Simulation Suite ===');
const sig48 = makeLegatoSignal(48000, 440.0, 400, 523.25, 400, 0.4);
const oldEvents = new RustMicOnsetDetectorSim(48000, {
  melodicPitchEnabled: true,
  suppressLegatoFlux: false,
}).processBlock(sig48, 0);
const oldOnsets = oldEvents.filter((e) => e.eventType === 'Onset');
check(
  'Stage2',
  'Reproduces legacy bug (suppressLegatoFlux=false) -> 3 onsets [69, 71, 72]',
  oldOnsets.length === 3 &&
    oldOnsets[0].midiNote === 69 &&
    oldOnsets[1].midiNote === 71 &&
    oldOnsets[2].midiNote === 72 &&
    Math.abs(oldOnsets[1].timestampMs - 402.645) < 1.0 &&
    Math.abs(oldOnsets[2].timestampMs - 447.645) < 1.0,
  `onsets=${JSON.stringify(oldOnsets.map((e) => ({ ms: Number(e.timestampMs.toFixed(3)), midi: e.midiNote })))}`
);

const newEvents48 = new RustMicOnsetDetectorSim(48000, {
  melodicPitchEnabled: true,
  suppressLegatoFlux: true,
}).processBlock(sig48, 0);
const newOnsets48 = newEvents48.filter((e) => e.eventType === 'Onset');
const newReleases48 = newEvents48.filter((e) => e.eventType === 'Release');
check(
  'Stage2',
  'Rust test: detects_legato_pitch_driven_onset_without_silence (48 kHz A4->C5)',
  newOnsets48.length === 2 &&
    newReleases48.length === 1 &&
    newOnsets48[0].midiNote === 69 &&
    newReleases48[0].midiNote === 69 &&
    newOnsets48[1].midiNote === 72 &&
    newOnsets48[1].timestampMs >= 390.0 &&
    newOnsets48[1].timestampMs <= 460.0,
  `onsets=${JSON.stringify(newOnsets48.map((e) => ({ ms: Number(e.timestampMs.toFixed(3)), midi: e.midiNote })))} releases=${JSON.stringify(newReleases48.map((e) => ({ ms: Number(e.timestampMs.toFixed(3)), midi: e.midiNote })))}`
);

const scoopEvents = new RustMicOnsetDetectorSim(48000, {
  melodicPitchEnabled: true,
  suppressLegatoFlux: true,
}).processBlock(makeScoopSignal(48000), 0);
const scoopRelease = scoopEvents.find((e) => e.eventType === 'Release');
check(
  'Stage2',
  'Rust test: stabilizes_intonation_median_ignoring_initial_scoop',
  Boolean(scoopRelease) &&
    scoopRelease.midiNote === 69 &&
    Math.abs(scoopRelease.pitchCentsOff ?? 999) < 5.0,
  `release=${JSON.stringify(scoopRelease ? { ms: Number(scoopRelease.timestampMs.toFixed(2)), midi: scoopRelease.midiNote, cents: scoopRelease.pitchCentsOff } : null)}`
);

const stressCases = [
  { name: '44.1 kHz legato A4->C5', sr: 44100, f1: 440.0, f2: 523.25, m1: 69, m2: 72 },
  { name: '48 kHz semitone legato C4->C#4', sr: 48000, f1: 261.6256, f2: 277.1826, m1: 60, m2: 61 },
  { name: '48 kHz descending legato G4->D4', sr: 48000, f1: 391.9954, f2: 293.6648, m1: 67, m2: 62 },
  { name: '48 kHz fifth legato C4->G4', sr: 48000, f1: 261.6256, f2: 391.9954, m1: 60, m2: 67 },
];
for (const sc of stressCases) {
  const evs = new RustMicOnsetDetectorSim(sc.sr, {
    melodicPitchEnabled: true,
    suppressLegatoFlux: true,
  }).processBlock(makeLegatoSignal(sc.sr, sc.f1, 400, sc.f2, 400, 0.4), 0);
  const ons = evs.filter((e) => e.eventType === 'Onset');
  const rels = evs.filter((e) => e.eventType === 'Release');
  check(
    'Stage2',
    sc.name,
    ons.length === 2 &&
      rels.length === 1 &&
      ons[0].midiNote === sc.m1 &&
      ons[1].midiNote === sc.m2 &&
      rels[0].midiNote === sc.m1 &&
      ons[1].timestampMs >= 390.0 &&
      ons[1].timestampMs <= 460.0,
    `onsets=${JSON.stringify(ons.map((e) => ({ ms: Number(e.timestampMs.toFixed(2)), midi: e.midiNote })))}`
  );
}

// =========================================================================
// Stage 3: Tauri v2 Desktop Release Static Integrity Audit
// =========================================================================
console.log('\n=== Stage 3: Tauri v2 Desktop Release Static Integrity Audit ===');
const requiredFiles = [
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
  'src-tauri/build.rs',
  'src-tauri/tauri.conf.json',
  'src-tauri/src/main.rs',
  'src-tauri/src/lib.rs',
  'src-tauri/icons/icon.ico',
  'src-tauri/icons/icon.png',
  'src-tauri/capabilities/default.json',
  '.github/workflows/release-desktop.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/deploy-pages.yml',
];
for (const rel of requiredFiles) {
  check('Stage3', `Exists: ${rel}`, existsSync(path.join(REPO_ROOT, rel)));
}

const tauriConf = JSON.parse(
  readFileSync(path.join(REPO_ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')
);
const cargoToml = readFileSync(path.join(REPO_ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
const pkgJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const releaseWf = readFileSync(
  path.join(REPO_ROOT, '.github', 'workflows', 'release-desktop.yml'),
  'utf8'
);

check(
  'Stage3',
  'tauri.conf.json version === package.json version',
  tauriConf.version === pkgJson.version,
  `${tauriConf.version}`
);
check(
  'Stage3',
  'tauri.conf.json frontendDist === "../dist"',
  tauriConf.build?.frontendDist === '../dist',
  `${tauriConf.build?.frontendDist}`
);
check(
  'Stage3',
  'Cargo.toml crate name matches release-desktop.yml .exe path',
  cargoToml.includes('name = "rhythm-academy-native"') &&
    releaseWf.includes('src-tauri/target/release/rhythm-academy-native.exe')
);
check(
  'Stage3',
  'release-desktop.yml builds frontend dist before cargo build --features tauri/custom-protocol',
  releaseWf.indexOf('npm run build:${{ matrix.role }}') >= 0 &&
    releaseWf.indexOf('cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol') >
      releaseWf.indexOf('npm run build:${{ matrix.role }}')
);

// =========================================================================
// Stage 4: Full JS/TS Verification & Role Builds
// =========================================================================
console.log('\n=== Stage 4: Full JS/TS Verification & Role Builds ===');
if (fastMode) {
  console.log('SKIP [Stage4] --fast mode enabled (skipping verify:compact and builds)');
} else {
  const verifyRes = runNpmScript('verify:compact');
  if (verifyRes.stdout) process.stdout.write(verifyRes.stdout);
  if (verifyRes.stderr) process.stderr.write(verifyRes.stderr);
  check('Stage4', 'npm run verify:compact', verifyRes.status === 0);

  if (skipBuilds) {
    console.log('SKIP [Stage4] --skip-builds enabled (skipping role builds)');
  } else {
    for (const script of ['build:student', 'build:teacher', 'build:showcase']) {
      const start = performance.now();
      const buildRes = runNpmScript(script);
      const ms = Math.round(performance.now() - start);
      if (buildRes.status !== 0) {
        if (buildRes.stdout) process.stdout.write(buildRes.stdout);
        if (buildRes.stderr) process.stderr.write(buildRes.stderr);
      }
      check('Stage4', `npm run ${script}`, buildRes.status === 0, `${ms}ms`);
    }
  }
}

console.log('\n=== Summary ===');
const passedCount = results.length - failures;
console.log(
  `Checks: ${passedCount}/${results.length} passed (${failures} failed)`
);
console.log(
  failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILURE(S)`
);
process.exit(failures === 0 ? 0 : 1);
