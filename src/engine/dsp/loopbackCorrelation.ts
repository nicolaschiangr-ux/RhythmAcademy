import type { CalibrationResultV2 } from '../../contracts/v2Types';
import { computeIqr, computeMad, computeMedian, computeStdDev } from './calibrationStats';

export interface LoopbackProbeSignal {
  signal: Float32Array;
  template: Float32Array;
  pulseEmitFrames: number[];
  sampleRate: number;
}

export interface LoopbackEstimateOptions {
  minLagMs?: number;
  maxLagMs?: number;
  lockedByTeacher?: boolean;
}

const CHIRP_DURATION_SEC = 0.012; // ~12 ms short Hann-windowed chirp
const CHIRP_START_HZ = 800;
const CHIRP_END_HZ = 4200;
const PROBE_AMPLITUDE = 0.78;
const LEAD_SILENCE_SEC = 0.05;
const TAIL_SILENCE_SEC = 0.28;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Generates a loopback probe sequence consisting of `pulseCount` short
 * Hann-windowed linear chirps (`800 Hz -> 4200 Hz`, ~12 ms) spaced by `intervalSec`.
 */
export function generateLoopbackProbeSignal(
  sampleRate: number,
  pulseCount = 8,
  intervalSec = 0.26
): LoopbackProbeSignal {
  const safeSr = Math.max(8000, Math.round(sampleRate));
  const safePulseCount = Math.max(1, Math.round(pulseCount));
  const safeIntervalSec = Math.max(0.08, intervalSec);

  const chirpLen = Math.max(16, Math.round(safeSr * CHIRP_DURATION_SEC));
  const template = new Float32Array(chirpLen);

  for (let n = 0; n < chirpLen; n++) {
    const t = n / safeSr;
    const norm = chirpLen > 1 ? n / (chirpLen - 1) : 0;
    const hann = 0.5 * (1 - Math.cos(2 * Math.PI * norm));
    const phase =
      2 *
      Math.PI *
      (CHIRP_START_HZ * t +
        (0.5 * (CHIRP_END_HZ - CHIRP_START_HZ) * t * t) / CHIRP_DURATION_SEC);
    template[n] = Math.sin(phase) * hann * PROBE_AMPLITUDE;
  }

  const leadFrames = Math.round(safeSr * LEAD_SILENCE_SEC);
  const intervalFrames = Math.round(safeSr * safeIntervalSec);
  const tailFrames = Math.round(safeSr * TAIL_SILENCE_SEC);

  const totalFrames =
    leadFrames + (safePulseCount - 1) * intervalFrames + chirpLen + tailFrames;
  const signal = new Float32Array(totalFrames);
  const pulseEmitFrames: number[] = [];

  for (let p = 0; p < safePulseCount; p++) {
    const emitFrame = leadFrames + p * intervalFrames;
    pulseEmitFrames.push(emitFrame);
    signal.set(template, emitFrame);
  }

  return {
    signal,
    template,
    pulseEmitFrames,
    sampleRate: safeSr,
  };
}

/**
 * Estimates round-trip acoustic loopback latency using per-pulse normalized
 * cross-correlation with parabolic sub-sample interpolation and MAD outlier rejection.
 */
export function estimateLoopbackLatency(
  recorded: Float32Array,
  template: Float32Array,
  pulseEmitFrames: number[],
  sampleRate: number,
  options?: LoopbackEstimateOptions
): CalibrationResultV2 {
  const safeSr = Math.max(8000, sampleRate);
  const minLagMs = options?.minLagMs ?? 1;
  const maxLagMs = options?.maxLagMs ?? 220;
  const lockedByTeacher = Boolean(options?.lockedByTeacher);

  const tplLen = template.length;
  let tplEnergy = 0;
  for (let i = 0; i < tplLen; i++) {
    tplEnergy += template[i] * template[i];
  }

  if (tplLen === 0 || tplEnergy < 1e-12 || recorded.length < tplLen + 2) {
    return {
      mode: 'loopback',
      offset_ms: 0,
      mad_ms: 0,
      iqr_ms: 0,
      std_dev_ms: 0,
      sample_count: 0,
      device_type: 'mic',
      quality: 'unstable',
      warning: 'Señal de loopback insuficiente o vacía.',
      locked_by_teacher: lockedByTeacher,
      snr_db: 0,
      confidence: 0,
      raw_errors_ms: [],
    };
  }

  const minLag = Math.max(1, Math.floor((minLagMs / 1000) * safeSr));
  const maxLag = Math.max(minLag + 1, Math.ceil((maxLagMs / 1000) * safeSr));

  const pulseLagsMs: number[] = [];
  const peakCorrs: number[] = [];
  const snrValues: number[] = [];

  for (let p = 0; p < pulseEmitFrames.length; p++) {
    const emit = Math.round(pulseEmitFrames[p]);
    const effMaxLag = Math.min(maxLag, recorded.length - emit - tplLen);
    if (emit < 0 || effMaxLag <= minLag + 1) continue;

    const corrLen = effMaxLag - minLag + 1;
    const corr = new Float32Array(corrLen);

    let bestPosIdx = 0;
    let bestPosVal = -Infinity;
    let bestNegIdx = 0;
    let bestNegVal = Infinity;

    // Precompute prefix energy for O(1) window energy lookup
    const winStartBase = emit + minLag;
    const winTotalLen = corrLen + tplLen;
    const prefixSq = new Float64Array(winTotalLen + 1);
    for (let i = 0; i < winTotalLen; i++) {
      const s = recorded[winStartBase + i];
      prefixSq[i + 1] = prefixSq[i] + s * s;
    }

    for (let idx = 0; idx < corrLen; idx++) {
      const base = emit + minLag + idx;
      let dot = 0;
      for (let j = 0; j < tplLen; j++) {
        dot += recorded[base + j] * template[j];
      }
      const winEnergy = prefixSq[idx + tplLen] - prefixSq[idx];
      const denom = Math.sqrt(tplEnergy * winEnergy);
      const ncc = denom > 1e-12 ? dot / denom : 0;
      corr[idx] = ncc;

      if (ncc > bestPosVal) {
        bestPosVal = ncc;
        bestPosIdx = idx;
      }
      if (ncc < bestNegVal) {
        bestNegVal = ncc;
        bestNegIdx = idx;
      }
    }

    // Handle possible acoustic polarity inversion cleanly without favoring sidelobes
    const useNegative = Math.abs(bestNegVal) > bestPosVal * 1.1;
    const bestIdx = useNegative ? bestNegIdx : bestPosIdx;
    const sign = useNegative ? -1 : 1;
    const peakCorr = Math.max(0, sign * corr[bestIdx]);

    // Parabolic sub-sample interpolation around peak lag
    let delta = 0;
    if (bestIdx > 0 && bestIdx < corrLen - 1) {
      const y0 = sign * corr[bestIdx - 1];
      const y1 = sign * corr[bestIdx];
      const y2 = sign * corr[bestIdx + 1];
      const denom = y0 - 2 * y1 + y2;
      if (Math.abs(denom) > 1e-12) {
        delta = (0.5 * (y0 - y2)) / denom;
        if (delta > 0.5) delta = 0.5;
        else if (delta < -0.5) delta = -0.5;
      }
    }

    const lagSamples = minLag + bestIdx + delta;
    const lagMs = (lagSamples / safeSr) * 1000;

    // Estimate local SNR comparing peak window RMS vs background outside peak window
    const peakWinEnergy = prefixSq[bestIdx + tplLen] - prefixSq[bestIdx];
    const peakRms = Math.sqrt(Math.max(0, peakWinEnergy) / tplLen);

    const guardLeft = Math.max(0, bestIdx - tplLen);
    const guardRight = Math.min(winTotalLen, bestIdx + 2 * tplLen);
    const bgEnergy =
      prefixSq[guardLeft] + (prefixSq[winTotalLen] - prefixSq[guardRight]);
    const bgCount = guardLeft + (winTotalLen - guardRight);
    const bgRms = bgCount > 0 ? Math.sqrt(Math.max(0, bgEnergy) / bgCount) : 0;

    const snrDb =
      peakRms < 1e-7
        ? -20
        : bgRms < 1e-7
          ? 60
          : Math.max(-20, Math.min(80, 20 * Math.log10(peakRms / bgRms)));

    pulseLagsMs.push(round2(lagMs));
    peakCorrs.push(peakCorr);
    snrValues.push(snrDb);
  }

  if (pulseLagsMs.length < 2) {
    return {
      mode: 'loopback',
      offset_ms: 0,
      mad_ms: 0,
      iqr_ms: 0,
      std_dev_ms: 0,
      sample_count: pulseLagsMs.length,
      device_type: 'mic',
      quality: 'unstable',
      warning:
        'No se capturaron suficientes pulsos de loopback. Acerca el micrófono al parlante y sube el volumen.',
      locked_by_teacher: lockedByTeacher,
      snr_db: snrValues.length > 0 ? round1(computeMedian(snrValues)) : 0,
      confidence: 0,
      raw_errors_ms: pulseLagsMs,
    };
  }

  // Outlier rejection: median ± 2.5 * max(1, MAD)
  const initialMedian = computeMedian(pulseLagsMs);
  const initialMad = computeMad(pulseLagsMs, initialMedian);
  const outlierHalfWidth = 2.5 * Math.max(1, initialMad);

  const keptLags: number[] = [];
  const keptCorrs: number[] = [];
  const keptSnrs: number[] = [];

  for (let i = 0; i < pulseLagsMs.length; i++) {
    if (Math.abs(pulseLagsMs[i] - initialMedian) <= outlierHalfWidth) {
      keptLags.push(pulseLagsMs[i]);
      keptCorrs.push(peakCorrs[i]);
      keptSnrs.push(snrValues[i]);
    }
  }

  const finalLags = keptLags.length > 0 ? keptLags : pulseLagsMs;
  const finalCorrs = keptCorrs.length > 0 ? keptCorrs : peakCorrs;
  const finalSnrs = keptSnrs.length > 0 ? keptSnrs : snrValues;

  const rawMedian = computeMedian(finalLags);
  const rawMad = computeMad(finalLags, rawMedian);
  const rawIqr = computeIqr(finalLags);
  const rawStdDev = computeStdDev(finalLags);

  const meanCorr = finalCorrs.reduce((a, b) => a + b, 0) / finalCorrs.length;
  const medianSnrDb = computeMedian(finalSnrs);
  const inlierRatio = keptLags.length / pulseLagsMs.length;
  const snrNorm = Math.max(0, Math.min(1, (medianSnrDb - 3) / 20));
  const confidence = round2(
    Math.max(0, Math.min(1, 0.45 * meanCorr + 0.3 * inlierRatio + 0.25 * snrNorm))
  );

  const offsetMs = round2(rawMedian);
  const madMs = round2(rawMad);
  const iqrMs = round2(rawIqr);
  const stdDevMs = round2(rawStdDev);
  const snrDb = round1(medianSnrDb);

  let quality: CalibrationResultV2['quality'] = 'valid';
  let warning: string | null = null;

  if (keptLags.length < 3 || meanCorr < 0.25 || snrDb < 4) {
    quality = 'unstable';
    warning = `Señal de loopback débil o ruidosa (SNR ${snrDb.toFixed(1)} dB, conf. ${Math.round(confidence * 100)}%). Acerca el micrófono al parlante y repite la prueba.`;
  } else if (rawMad > 5 || rawStdDev > 10) {
    quality = 'unstable';
    warning = `Dispersión alta en loopback (MAD ${madMs.toFixed(2)} ms, DE ${stdDevMs.toFixed(2)} ms). Repite la medición en un entorno silencioso.`;
  } else if (offsetMs < minLagMs || offsetMs > maxLagMs) {
    quality = 'out_of_range';
    warning = `Latencia loopback fuera de rango (${offsetMs.toFixed(2)} ms; rango válido ${minLagMs}–${maxLagMs} ms).`;
  }

  return {
    mode: 'loopback',
    offset_ms: offsetMs,
    mad_ms: madMs,
    iqr_ms: iqrMs,
    std_dev_ms: stdDevMs,
    sample_count: keptLags.length,
    device_type: 'mic',
    quality,
    warning,
    locked_by_teacher: lockedByTeacher,
    snr_db: snrDb,
    confidence,
    raw_errors_ms: pulseLagsMs,
  };
}
