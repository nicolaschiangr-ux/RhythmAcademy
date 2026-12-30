import type {
  HarmonicPartialEntry,
  SpectralAnalysisResult,
} from '../../contracts/v4StudioTypes';
import { ENGLISH_NAMES, mod12, roundToTenth } from './temperament';
import { detectPitchYIN } from './yinPitch';

export const DEFAULT_MAX_SPECTRUM_HZ = 10000;

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * FFT Radix-2 Cooley-Tukey in-place en Float64Array (cero dependencias externas).
 */
export function computeRadix2FFT(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT size debe ser potencia de 2 (recibido ${n})`);
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angleStep = (-2 * Math.PI) / len;
    const wMulR = Math.cos(angleStep);
    const wMulI = Math.sin(angleStep);

    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const evenIdx = i + k;
        const oddIdx = evenIdx + half;
        const tr = wr * real[oddIdx] - wi * imag[oddIdx];
        const ti = wr * imag[oddIdx] + wi * real[oddIdx];
        real[oddIdx] = real[evenIdx] - tr;
        imag[oddIdx] = imag[evenIdx] - ti;
        real[evenIdx] += tr;
        imag[evenIdx] += ti;

        const nextWr = wr * wMulR - wi * wMulI;
        wi = wr * wMulI + wi * wMulR;
        wr = nextWr;
      }
    }
  }
}

export interface SpectralAnalyzerOptions {
  a4Hz?: number;
  maxFreqHz?: number;
  audioTimeSec?: number;
  toneCalibrationMaxRatio?: number;
  previousBrightness?: number[];
  maxSpectrumPoints?: number;
}

function formatMidiNoteLabel(freqHz: number, a4Hz: number): { label: string; centsOff: number } {
  if (!Number.isFinite(freqHz) || freqHz <= 16) {
    return { label: '—', centsOff: 0 };
  }
  const exactMidi = 69 + 12 * Math.log2(freqHz / a4Hz);
  const midi = Math.round(exactMidi);
  const pc = mod12(midi);
  const octave = Math.floor(midi / 12) - 1;
  return {
    label: `${ENGLISH_NAMES[pc]}${octave}`,
    centsOff: roundToTenth((exactMidi - midi) * 100),
  };
}

/**
 * Analiza el espectro 0–10,000 Hz, los primeros 8 parciales armónicos y el Tone Meter.
 */
export function analyzeSpectrumAndHarmonics(
  samples: Float32Array,
  sampleRate: number,
  detectedFundamentalHz?: number | null,
  options?: SpectralAnalyzerOptions
): SpectralAnalysisResult {
  const a4Hz = options?.a4Hz && options.a4Hz > 0 ? options.a4Hz : 440;
  const maxFreqHz = options?.maxFreqHz ?? DEFAULT_MAX_SPECTRUM_HZ;
  const audioTimeSec = options?.audioTimeSec ?? 0;
  const calibrationMaxRatio = Math.max(0.05, options?.toneCalibrationMaxRatio ?? 0.65);

  const fftSize = Math.min(4096, Math.max(512, nextPowerOfTwo(samples.length)));
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);

  // Ventana de Hann normalizada (ganancia coherente ~0.5)
  const copyLen = Math.min(samples.length, fftSize);
  let hannSum = 0;
  for (let i = 0; i < copyLen; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, copyLen - 1)));
    hannSum += w;
    real[i] = samples[i] * w;
  }

  computeRadix2FFT(real, imag);

  const halfBins = fftSize >> 1;
  const binHz = sampleRate / fftSize;
  const normFactor = hannSum > 0 ? 2 / hannSum : 2 / fftSize;

  const magnitudes = new Float64Array(halfBins);
  const magnitudesDb = new Float64Array(halfBins);
  let weightedFreqSum = 0;
  let energySum = 0;

  for (let k = 0; k < halfBins; k++) {
    const mag = Math.hypot(real[k], imag[k]) * normFactor;
    magnitudes[k] = mag;
    const db = 20 * Math.log10(Math.max(mag, 1e-5));
    magnitudesDb[k] = Math.max(-100, Math.min(0, db));

    const freq = k * binHz;
    if (freq <= maxFreqHz && k > 0) {
      const e = mag * mag;
      weightedFreqSum += freq * e;
      energySum += e;
    }
  }

  const spectralCentroidHz = energySum > 0 ? weightedFreqSum / energySum : 0;

  // Compactar espectro 0–10,000 Hz para renderizado fluido sin perder picos
  const maxBin = Math.min(halfBins - 1, Math.floor(maxFreqHz / binHz));
  const targetPoints = Math.min(maxBin + 1, options?.maxSpectrumPoints ?? 256);
  const freqsHz: number[] = [];
  const compactDb: number[] = [];
  const step = Math.max(1, (maxBin + 1) / targetPoints);

  for (let i = 0; i < targetPoints; i++) {
    const startBin = Math.floor(i * step);
    const endBin = Math.min(maxBin, Math.max(startBin, Math.floor((i + 1) * step) - 1));
    let peakBin = startBin;
    let peakVal = -100;
    for (let b = startBin; b <= endBin; b++) {
      if (magnitudesDb[b] > peakVal) {
        peakVal = magnitudesDb[b];
        peakBin = b;
      }
    }
    freqsHz.push(Math.round(peakBin * binHz * 10) / 10);
    compactDb.push(Math.round(peakVal * 10) / 10);
  }

  // Determinar f0 (provisto o estimado con YIN)
  let f0 =
    typeof detectedFundamentalHz === 'number' &&
    Number.isFinite(detectedFundamentalHz) &&
    detectedFundamentalHz >= 40
      ? detectedFundamentalHz
      : null;

  if (f0 === null) {
    const yin = detectPitchYIN(samples, sampleRate, {
      minFreqHz: 65,
      maxFreqHz: 1500,
      audioTimeSec,
    });
    if (yin && yin.frequencyHz >= 40) {
      f0 = yin.frequencyHz;
    }
  }

  // Extracción de los primeros 8 parciales armónicos con interpolación parabólica
  const partials: HarmonicPartialEntry[] = [];
  let fundamentalRawDb = -100;
  let lowHarmEnergy = 0;
  let upperHarmEnergy = 0;

  if (f0 !== null && f0 > 0) {
    const partialRawDbs: number[] = [];
    const partialFreqs: number[] = [];

    for (let p = 1; p <= 8; p++) {
      const targetFreq = f0 * p;
      if (targetFreq >= sampleRate * 0.48) {
        partialRawDbs.push(-100);
        partialFreqs.push(targetFreq);
        continue;
      }

      const centerBin = targetFreq / binHz;
      const searchRadius = Math.max(2, Math.min(8, Math.round(centerBin * 0.045)));
      const bMin = Math.max(1, Math.floor(centerBin - searchRadius));
      const bMax = Math.min(halfBins - 2, Math.ceil(centerBin + searchRadius));

      let bestBin = Math.round(centerBin);
      let bestMag = -1;
      for (let b = bMin; b <= bMax; b++) {
        if (magnitudes[b] > bestMag) {
          bestMag = magnitudes[b];
          bestBin = b;
        }
      }

      // Interpolación parabólica sobre log-magnitud para precisión de frecuencia de parcial
      const a = magnitudesDb[bestBin - 1];
      const b = magnitudesDb[bestBin];
      const c = magnitudesDb[bestBin + 1];
      const denom = a - 2 * b + c;
      let shift = 0;
      if (Math.abs(denom) > 1e-12) {
        shift = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom));
      }

      const exactFreq = (bestBin + shift) * binHz;
      const rawDb = Math.max(-100, Math.min(0, b - 0.25 * (a - c) * shift));

      partialRawDbs.push(rawDb);
      partialFreqs.push(exactFreq);

      const linearE = Math.pow(10, rawDb / 10);
      if (p <= 6) {
        lowHarmEnergy += linearE;
      } else {
        upperHarmEnergy += linearE;
      }
    }

    // Agregar energía de sobretonos > 6 * f0 hasta 10 kHz
    const startOverBin = Math.min(halfBins - 1, Math.ceil((f0 * 6.5) / binHz));
    let tailOverEnergy = 0;
    for (let k = startOverBin; k <= maxBin; k++) {
      tailOverEnergy += magnitudes[k] * magnitudes[k];
    }
    upperHarmEnergy = Math.max(upperHarmEnergy, tailOverEnergy);

    fundamentalRawDb = partialRawDbs[0] ?? -100;
    const useRelative = fundamentalRawDb > -90;

    for (let p = 1; p <= 8; p++) {
      const freq = partialFreqs[p - 1];
      const rawDb = partialRawDbs[p - 1];
      const relDb = useRelative ? rawDb - fundamentalRawDb : rawDb;
      const { label, centsOff } = formatMidiNoteLabel(freq, a4Hz);

      partials.push({
        partial: p,
        note: label,
        frequency_hz: Math.round(freq * 100) / 100,
        amplitude_db: roundToTenth(p === 1 && useRelative ? 0.0 : Math.max(-96, relDb)),
        cents_offset: centsOff,
      });
    }
  } else {
    for (let p = 1; p <= 8; p++) {
      partials.push({
        partial: p,
        note: '—',
        frequency_hz: 0,
        amplitude_db: -96,
        cents_offset: 0,
      });
    }
  }

  // Criterio pedagógico para vientos sinfónicos (Sección 5.2): parcial 1 debe dominar
  const fundamentalDominanceOk =
    f0 !== null &&
    partials.length >= 2 &&
    partials
      .slice(1)
      .every((entry) => entry.amplitude_db <= partials[0].amplitude_db + 0.5);

  // Tone Meter (Sección 2.1): parciales fundamentales 1–6 (oscuro/izq) vs sobretonos (claro/der)
  const totalBand = lowHarmEnergy + upperHarmEnergy;
  const rawBrightness = totalBand > 0 ? upperHarmEnergy / totalBand : 0;
  const toneBrightness = Math.max(0, Math.min(1, rawBrightness / calibrationMaxRatio));

  let toneConsistency = 0.85;
  if (options?.previousBrightness && options.previousBrightness.length >= 2) {
    const arr = [...options.previousBrightness.slice(-11), toneBrightness];
    const mean = arr.reduce((acc, v) => acc + v, 0) / arr.length;
    const variance =
      arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;
    const sd = Math.sqrt(variance);
    toneConsistency = Math.max(0, Math.min(1, 1 - sd * 3.5));
  }

  return {
    spectrum: {
      freqs_hz: freqsHz,
      magnitudes_db: compactDb,
      fundamental_hz: f0 !== null ? Math.round(f0 * 100) / 100 : null,
      captured_at_audio_sec: audioTimeSec,
    },
    harmonics: {
      fundamental_hz: f0 !== null ? Math.round(f0 * 100) / 100 : 0,
      partials,
      spectral_centroid_hz: Math.round(spectralCentroidHz * 10) / 10,
      fundamental_dominance_ok: fundamentalDominanceOk,
      tone_brightness: Math.round(toneBrightness * 1000) / 1000,
      tone_consistency: Math.round(toneConsistency * 1000) / 1000,
    },
  };
}
