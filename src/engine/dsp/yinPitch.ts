import type { UserInputEvent } from '@rhythm-academy/judge-core';
import type { DetectedPitchSample } from '../../contracts/v2Types';

export interface YinPitchOptions {
  threshold?: number;
  minFreqHz?: number;
  maxFreqHz?: number;
  audioTimeSec?: number;
}

export interface TimedPitchPoint {
  timeMs: number;
  exactCents: number;
  clarity: number;
}

export interface StabilizedPitch {
  frequencyHz: number;
  midiNote: number;
  centsOff: number;
  sampleCount: number;
}

export const YIN_WINDOW_SIZE = 2048;
export const YIN_HOP_SIZE = 256;
export const LEGATO_MIN_CLARITY = 0.80;
export const LEGATO_DELTA_CENTS = 60.0;
export const LEGATO_CANDIDATE_TOLERANCE_CENTS = 45.0;
export const LEGATO_SUSTAIN_MS = 40.0;
export const STABLE_WINDOW_START_OFFSET_MS = 40.0;
export const STABLE_WINDOW_END_OFFSET_MS = 20.0;
export const STABLE_WINDOW_MIN_SAMPLES = 3;

export function frequencyToExactCents(freqHz: number): number {
  if (!Number.isFinite(freqHz) || freqHz <= 0) return 0;
  return 100 * (69 + 12 * Math.log2(freqHz / 440));
}

export function exactCentsToPitch(exactCents: number): {
  frequencyHz: number;
  midiNote: number;
  centsOff: number;
} {
  const exactMidi = exactCents / 100;
  const midiNote = Math.max(0, Math.min(127, Math.round(exactMidi)));
  const centsOff = Math.round((exactMidi - midiNote) * 1000) / 10;
  const frequencyHz = 440 * Math.pow(2, (exactMidi - 69) / 12);
  return { frequencyHz, midiNote, centsOff };
}

function medianSorted(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Computes the stabilized median pitch inside `[onsetMs + 40 ms, releaseMs - 20 ms]`
 * when at least 3 high-clarity YIN samples are available; falls back to the median of
 * all valid samples recorded for the active note when the note is very short.
 */
export function computeStablePitchMedian(
  samples: TimedPitchPoint[],
  onsetMs: number,
  releaseMs: number,
  minClarity = LEGATO_MIN_CLARITY
): StabilizedPitch | null {
  const valid = samples.filter(
    (s) => Number.isFinite(s.exactCents) && s.clarity >= minClarity
  );
  if (valid.length === 0) return null;

  const winStart = onsetMs + STABLE_WINDOW_START_OFFSET_MS;
  const winEnd = releaseMs - STABLE_WINDOW_END_OFFSET_MS;
  const inner =
    winEnd >= winStart
      ? valid.filter((s) => s.timeMs >= winStart && s.timeMs <= winEnd)
      : [];

  const chosen = inner.length >= STABLE_WINDOW_MIN_SAMPLES ? inner : valid;
  const medExactCents = medianSorted(chosen.map((s) => s.exactCents));
  const pitch = exactCentsToPitch(medExactCents);
  return {
    ...pitch,
    sampleCount: chosen.length,
  };
}

/**
 * Converts a frequency in Hz to the nearest MIDI note number and cents offset
 * relative to equal temperament `A4 = 440 Hz`.
 */
export function frequencyToMidiCents(freqHz: number): {
  midiNote: number;
  centsOff: number;
} {
  if (!Number.isFinite(freqHz) || freqHz <= 0) {
    return { midiNote: 0, centsOff: 0 };
  }
  const exactMidi = 69 + 12 * Math.log2(freqHz / 440);
  const midiNote = Math.round(exactMidi);
  const centsOff = Math.round((exactMidi - midiNote) * 1000) / 10;
  return { midiNote, centsOff };
}

/**
 * Full YIN fundamental frequency detector:
 * 1. Difference function `d(tau)`
 * 2. Cumulative Mean Normalized Difference Function (CMNDF) `d'(tau)`
 * 3. First local minimum strictly below `threshold`
 * 4. Parabolic sub-sample interpolation on the difference trough (`< 1 cent` on pure sines)
 */
export function detectPitchYIN(
  samples: Float32Array,
  sampleRate: number,
  options?: YinPitchOptions
): DetectedPitchSample | null {
  if (!samples || samples.length < 32 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  const threshold = options?.threshold ?? 0.12;
  const minFreqHz = Math.max(20, options?.minFreqHz ?? 65);
  const maxFreqHz = Math.min(sampleRate * 0.45, options?.maxFreqHz ?? 1200);
  if (maxFreqHz <= minFreqHz) return null;

  // Reject silence / ultra-low noise floor
  let sqSum = 0;
  for (let i = 0; i < samples.length; i++) {
    sqSum += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sqSum / samples.length);
  if (rms < 0.008) return null;

  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreqHz));
  const tauMax = Math.min(Math.floor(samples.length / 2), Math.ceil(sampleRate / minFreqHz));
  if (tauMax <= tauMin + 2) return null;

  const winLen = samples.length - tauMax;
  if (winLen < 16) return null;

  const diff = new Float64Array(tauMax + 1);
  const cmndf = new Float64Array(tauMax + 1);
  cmndf[0] = 1;

  // Steps 1 & 2: difference function + CMNDF
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < winLen; j++) {
      const d = samples[j] - samples[j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
    runningSum += sum;
    cmndf[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
  }

  // Step 3: first local minimum strictly below threshold
  let tauEstimate = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (cmndf[tau] < threshold) {
      let bestTau = tau;
      while (bestTau + 1 <= tauMax && cmndf[bestTau + 1] < cmndf[bestTau]) {
        bestTau++;
      }
      tauEstimate = bestTau;
      break;
    }
  }

  if (tauEstimate < 1) {
    return null;
  }

  // Step 4: parabolic interpolation around trough on raw difference function
  // (avoids the slight cumulative-mean slope bias on pure sine waves)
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
    frequencyHz < minFreqHz * 0.9 ||
    frequencyHz > maxFreqHz * 1.1
  ) {
    return null;
  }

  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
  const { midiNote, centsOff } = frequencyToMidiCents(frequencyHz);

  return {
    frequencyHz,
    midiNote,
    centsOff,
    clarity,
    audioTimeSec: options?.audioTimeSec ?? 0,
  };
}

export interface MelodicTrackerOptions {
  ppRms?: number;
  ffRms?: number;
  yinThreshold?: number;
  minFreqHz?: number;
  maxFreqHz?: number;
  legatoDeltaCents?: number;
  legatoSustainMs?: number;
  legatoMinClarity?: number;
  refractoryMs?: number;
  releaseRatio?: number;
}

/**
 * Sample-accurate melodic tracker combining HF transient onset detection with
 * YIN pitch-driven legato onsets (>= 60 cents sustained for 35–45 ms at clarity >= 0.80)
 * and stabilized median pitch reporting on `[onset + 40 ms, release - 20 ms]`.
 */
export class MelodicPitchTracker {
  private readonly sampleRate: number;
  private readonly ppRms: number;
  private readonly ffRms: number;
  private readonly yinThreshold: number;
  private readonly minFreqHz: number;
  private readonly maxFreqHz: number;
  private readonly legatoDeltaCents: number;
  private readonly legatoSustainMs: number;
  private readonly legatoMinClarity: number;
  private readonly refractoryMs: number;
  private readonly releaseRatio: number;

  private readonly subFrameSize = 256;
  private readonly releaseHoldSamples: number;
  private readonly windowMs: number;

  private prevSample = 0;
  private subFrameCount = 0;
  private subFrameSqSum = 0;
  private subFramePeak = 0;
  private subFrameHfEnergy = 0;
  private prevHfEnergy = 0;

  private readonly fluxHistory = new Float32Array(32);
  private fluxHistoryIdx = 0;
  private fluxHistoryFilled = false;

  private readonly pitchRing = new Float32Array(YIN_WINDOW_SIZE);
  private readonly pitchWindow = new Float32Array(YIN_WINDOW_SIZE);
  private pitchRingPos = 0;
  private pitchHopCounter = 0;

  private noteActive = false;
  private activeOnsetMs = 0;
  private activeOnsetVelocity = 0.7;
  private activeOnsetRef: UserInputEvent | null = null;
  private activeRefCents = 0;
  private activeSamples: TimedPitchPoint[] = [];
  private activePeakRms = 0.05;
  private belowReleaseSamples = 0;
  private lastOnsetMs = -10000;

  private candidateActive = false;
  private candidateStartMs = 0;
  private candidateRefCents = 0;
  private candidateSamples: TimedPitchPoint[] = [];
  private candidateRmsSum = 0;
  private candidateRmsCount = 0;
  private candidatePeak = 0;

  private lastFrameMs = 0;

  constructor(sampleRate: number, options?: MelodicTrackerOptions) {
    this.sampleRate = Math.max(1, sampleRate);
    this.ppRms = Math.max(1e-5, options?.ppRms ?? 0.015);
    this.ffRms = Math.max(this.ppRms + 1e-4, options?.ffRms ?? 0.25);
    this.yinThreshold = options?.yinThreshold ?? 0.12;
    this.minFreqHz = options?.minFreqHz ?? 65;
    this.maxFreqHz = options?.maxFreqHz ?? 1200;
    this.legatoDeltaCents = options?.legatoDeltaCents ?? LEGATO_DELTA_CENTS;
    this.legatoSustainMs = options?.legatoSustainMs ?? LEGATO_SUSTAIN_MS;
    this.legatoMinClarity = options?.legatoMinClarity ?? LEGATO_MIN_CLARITY;
    this.refractoryMs = options?.refractoryMs ?? 45.0;
    this.releaseRatio = options?.releaseRatio ?? 0.28;
    this.releaseHoldSamples = Math.max(1, Math.floor(this.sampleRate * 0.025));
    this.windowMs = (YIN_WINDOW_SIZE / this.sampleRate) * 1000;
  }

  private normalizeVelocity(rms: number, peak: number): number {
    const energy = 0.72 * rms + 0.28 * peak;
    const low = this.ppRms;
    const high = this.ffRms;
    const logVal = Math.log10(Math.max(energy, low * 0.25) / low);
    const logSpan = Math.log10(high / low);
    const norm = logSpan > 1e-5 ? logVal / logSpan : 0.5;
    return Math.max(0.05, Math.min(1.0, norm));
  }

  private getMedianFlux(): number {
    const count = this.fluxHistoryFilled ? this.fluxHistory.length : this.fluxHistoryIdx;
    if (count === 0) return 0;
    const copy = Array.from(this.fluxHistory.subarray(0, count)).sort((a, b) => a - b);
    const mid = count >> 1;
    return count % 2 === 1 ? copy[mid] : 0.5 * (copy[mid - 1] + copy[mid]);
  }

  private resetCandidate(): void {
    this.candidateActive = false;
    this.candidateSamples = [];
    this.candidateRmsSum = 0;
    this.candidateRmsCount = 0;
    this.candidatePeak = 0;
  }

  private closeActiveNote(releaseMs: number, out: UserInputEvent[]): void {
    if (!this.noteActive) return;
    const safeReleaseMs = Math.max(this.activeOnsetMs + 1, releaseMs);
    const stabilized = computeStablePitchMedian(
      this.activeSamples,
      this.activeOnsetMs,
      safeReleaseMs,
      this.legatoMinClarity
    );

    if (stabilized && this.activeOnsetRef) {
      this.activeOnsetRef.pitch_hz = stabilized.frequencyHz;
      this.activeOnsetRef.midi_note = stabilized.midiNote;
      this.activeOnsetRef.pitch_cents_off = stabilized.centsOff;
    }

    const releaseEvent: UserInputEvent = {
      timestamp_ms: safeReleaseMs,
      type: 'release',
      velocity_norm: 0,
      source: 'microphone',
      ...(stabilized
        ? {
            pitch_hz: stabilized.frequencyHz,
            midi_note: stabilized.midiNote,
            pitch_cents_off: stabilized.centsOff,
          }
        : {}),
    };
    out.push(releaseEvent);

    this.noteActive = false;
    this.activeOnsetRef = null;
    this.activeSamples = [];
    this.belowReleaseSamples = 0;
  }

  private startActiveNote(
    onsetMs: number,
    velocityNorm: number,
    rms: number,
    initialSamples: TimedPitchPoint[],
    out: UserInputEvent[]
  ): void {
    const initialPitch =
      initialSamples.length > 0
        ? exactCentsToPitch(medianSorted(initialSamples.map((s) => s.exactCents)))
        : null;

    const onsetEvent: UserInputEvent = {
      timestamp_ms: onsetMs,
      type: 'onset',
      velocity_norm: velocityNorm,
      source: 'microphone',
      ...(initialPitch
        ? {
            pitch_hz: initialPitch.frequencyHz,
            midi_note: initialPitch.midiNote,
            pitch_cents_off: initialPitch.centsOff,
          }
        : {}),
    };
    out.push(onsetEvent);

    this.noteActive = true;
    this.activeOnsetMs = onsetMs;
    this.activeOnsetVelocity = velocityNorm;
    this.activeOnsetRef = onsetEvent;
    this.activeRefCents =
      initialSamples.length > 0
        ? medianSorted(initialSamples.map((s) => s.exactCents))
        : 0;
    this.activeSamples = [...initialSamples];
    this.activePeakRms = Math.max(rms, this.ppRms * 0.9);
    this.belowReleaseSamples = 0;
    this.lastOnsetMs = onsetMs;
  }

  private runYinHop(timeMs: number, out: UserInputEvent[]): void {
    const pos = this.pitchRingPos;
    let sqSum = 0;
    let peak = 0;
    for (let i = 0; i < YIN_WINDOW_SIZE; i++) {
      const s = this.pitchRing[(pos + i) % YIN_WINDOW_SIZE];
      this.pitchWindow[i] = s;
      sqSum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sqSum / YIN_WINDOW_SIZE);
    const noiseFloor = Math.max(0.004, this.ppRms * 0.45);
    if (rms < noiseFloor) {
      this.resetCandidate();
      return;
    }

    const detected = detectPitchYIN(this.pitchWindow, this.sampleRate, {
      threshold: this.yinThreshold,
      minFreqHz: this.minFreqHz,
      maxFreqHz: this.maxFreqHz,
      audioTimeSec: timeMs / 1000,
    });

    if (!detected || detected.clarity < this.legatoMinClarity) {
      return;
    }

    const exactCents = frequencyToExactCents(detected.frequencyHz);
    const point: TimedPitchPoint = {
      timeMs,
      exactCents,
      clarity: detected.clarity,
    };

    if (!this.noteActive) {
      if (!this.candidateActive) {
        this.candidateActive = true;
        this.candidateStartMs = timeMs;
        this.candidateRefCents = exactCents;
        this.candidateSamples = [point];
        this.candidateRmsSum = rms;
        this.candidateRmsCount = 1;
        this.candidatePeak = peak;
        return;
      }

      if (Math.abs(exactCents - this.candidateRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
        this.candidateSamples.push(point);
        this.candidateRmsSum += rms;
        this.candidateRmsCount++;
        if (peak > this.candidatePeak) this.candidatePeak = peak;
        this.candidateRefCents =
          this.candidateSamples.reduce((acc, s) => acc + s.exactCents, 0) /
          this.candidateSamples.length;

        if (timeMs - this.candidateStartMs >= this.legatoSustainMs) {
          const onsetMs = Math.max(0, this.candidateStartMs - this.windowMs * 0.25);
          const avgRms = this.candidateRmsSum / Math.max(1, this.candidateRmsCount);
          const vel = this.normalizeVelocity(avgRms, this.candidatePeak);
          const initialSamples = this.candidateSamples;
          this.resetCandidate();
          this.startActiveNote(onsetMs, vel, avgRms, initialSamples, out);
        }
      } else {
        this.candidateStartMs = timeMs;
        this.candidateRefCents = exactCents;
        this.candidateSamples = [point];
        this.candidateRmsSum = rms;
        this.candidateRmsCount = 1;
        this.candidatePeak = peak;
      }
      return;
    }

    // Active note: either track stable pitch or detect legato pitch change >= 60 cents
    if (this.activeSamples.length === 0) {
      this.activeRefCents = exactCents;
      this.activeSamples.push(point);
      this.resetCandidate();
      return;
    }

    const deltaFromActive = Math.abs(exactCents - this.activeRefCents);
    if (deltaFromActive >= this.legatoDeltaCENTSGuard()) {
      if (!this.candidateActive) {
        this.candidateActive = true;
        this.candidateStartMs = timeMs;
        this.candidateRefCents = exactCents;
        this.candidateSamples = [point];
        this.candidateRmsSum = rms;
        this.candidateRmsCount = 1;
        this.candidatePeak = peak;
        return;
      }

      if (Math.abs(exactCents - this.candidateRefCents) <= LEGATO_CANDIDATE_TOLERANCE_CENTS) {
        this.candidateSamples.push(point);
        this.candidateRmsSum += rms;
        this.candidateRmsCount++;
        if (peak > this.candidatePeak) this.candidatePeak = peak;
        this.candidateRefCents =
          this.candidateSamples.reduce((acc, s) => acc + s.exactCents, 0) /
          this.candidateSamples.length;

        const sustainedMs = timeMs - this.candidateStartMs;
        const cooledDown = timeMs - this.lastOnsetMs >= this.refractoryMs;
        if (sustainedMs >= this.legatoSustainMs && cooledDown) {
          const transitionMs = Math.max(
            this.activeOnsetMs + this.refractoryMs,
            this.candidateStartMs - this.windowMs * 0.25
          );
          const avgRms = this.candidateRmsSum / Math.max(1, this.candidateRmsCount);
          const vel =
            this.candidateRmsCount > 0
              ? this.normalizeVelocity(avgRms, this.candidatePeak)
              : this.activeOnsetVelocity;
          const nextSamples = this.candidateSamples;
          this.resetCandidate();
          this.closeActiveNote(transitionMs, out);
          this.startActiveNote(transitionMs, vel, avgRms, nextSamples, out);
        }
      } else {
        this.candidateStartMs = timeMs;
        this.candidateRefCents = exactCents;
        this.candidateSamples = [point];
        this.candidateRmsSum = rms;
        this.candidateRmsCount = 1;
        this.candidatePeak = peak;
      }
    } else {
      this.resetCandidate();
      this.activeSamples.push(point);
      if (this.activeSamples.length >= 3) {
        this.activeRefCents = medianSorted(this.activeSamples.map((s) => s.exactCents));
      }
    }
  }

  private legatoDeltaCENTSGuard(): number {
    return this.legatoDeltaCents;
  }

  processBlock(samples: Float32Array, startTimestampMs = 0): UserInputEvent[] {
    const out: UserInputEvent[] = [];
    const sr = this.sampleRate;

    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      const absSample = Math.abs(sample);
      const timeMs = startTimestampMs + (i * 1000) / sr;
      this.lastFrameMs = timeMs;

      this.pitchRing[this.pitchRingPos] = sample;
      this.pitchRingPos++;
      if (this.pitchRingPos >= YIN_WINDOW_SIZE) this.pitchRingPos = 0;
      this.pitchHopCounter++;
      if (this.pitchHopCounter >= YIN_HOP_SIZE) {
        this.pitchHopCounter = 0;
        this.runYinHop(timeMs, out);
      }

      const hp = sample - 0.92 * this.prevSample;
      this.prevSample = sample;
      this.subFrameHfEnergy += hp * hp;
      this.subFrameSqSum += sample * sample;
      if (absSample > this.subFramePeak) this.subFramePeak = absSample;
      this.subFrameCount++;

      if (this.subFrameCount >= this.subFrameSize) {
        const subRms = Math.sqrt(this.subFrameSqSum / this.subFrameCount);
        const hfRms = Math.sqrt(this.subFrameHfEnergy / this.subFrameCount);
        const flux = Math.max(0, hfRms - this.prevHfEnergy);
        this.prevHfEnergy = hfRms;

        const medianFlux = this.getMedianFlux();
        const noiseFloor = Math.max(0.004, this.ppRms * 0.45);
        const onsetThreshold = Math.max(
          noiseFloor * 1.4,
          medianFlux * 2.6 + noiseFloor * 0.5
        );

        this.fluxHistory[this.fluxHistoryIdx] = flux;
        this.fluxHistoryIdx++;
        if (this.fluxHistoryIdx >= this.fluxHistory.length) {
          this.fluxHistoryIdx = 0;
          this.fluxHistoryFilled = true;
        }

        const cooledDown = timeMs - this.lastOnsetMs >= this.refractoryMs;

        if (!this.noteActive && cooledDown && flux > onsetThreshold && subRms > noiseFloor) {
          const vel = this.normalizeVelocity(subRms, this.subFramePeak);
          this.resetCandidate();
          this.startActiveNote(timeMs, vel, subRms, [], out);
        } else if (
          this.noteActive &&
          cooledDown &&
          flux > onsetThreshold * 1.65 &&
          subRms > this.activePeakRms * 0.6
        ) {
          const vel = this.normalizeVelocity(subRms, this.subFramePeak);
          this.resetCandidate();
          this.closeActiveNote(timeMs, out);
          this.startActiveNote(timeMs, vel, subRms, [], out);
        } else if (this.noteActive) {
          const releaseThreshold = Math.max(
            this.ppRms * 0.55,
            this.activePeakRms * this.releaseRatio
          );
          if (subRms < releaseThreshold) {
            this.belowReleaseSamples += this.subFrameCount;
            if (this.belowReleaseSamples >= this.releaseHoldSamples) {
              this.resetCandidate();
              this.closeActiveNote(timeMs, out);
            }
          } else {
            this.belowReleaseSamples = 0;
            if (subRms > this.activePeakRms) this.activePeakRms = subRms;
          }
        }

        this.subFrameCount = 0;
        this.subFrameHfEnergy = 0;
        this.subFrameSqSum = 0;
        this.subFramePeak = 0;
      }
    }

    return out;
  }

  flush(endTimestampMs?: number): UserInputEvent[] {
    const out: UserInputEvent[] = [];
    if (this.noteActive) {
      this.closeActiveNote(endTimestampMs ?? this.lastFrameMs, out);
    }
    this.resetCandidate();
    return out;
  }
}

export function detectMelodicEventsFromBuffer(
  samples: Float32Array,
  sampleRate: number,
  options?: MelodicTrackerOptions & { startTimestampMs?: number }
): UserInputEvent[] {
  const tracker = new MelodicPitchTracker(sampleRate, options);
  const events = tracker.processBlock(samples, options?.startTimestampMs ?? 0);
  const endMs = (options?.startTimestampMs ?? 0) + (samples.length * 1000) / Math.max(1, sampleRate);
  events.push(...tracker.flush(endMs));
  return events;
}
