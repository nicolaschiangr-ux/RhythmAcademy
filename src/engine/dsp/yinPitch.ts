import type { DetectedPitchSample } from '../../contracts/v2Types';

export interface YinPitchOptions {
  threshold?: number;
  minFreqHz?: number;
  maxFreqHz?: number;
  audioTimeSec?: number;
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
