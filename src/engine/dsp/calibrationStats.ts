import type {
  CalibrationDeviceType,
  CalibrationResultV2,
} from '../../contracts/v2Types';

export const DEFAULT_DEVICE_LATENCY_BOUNDS = {
  usb_keyboard: {
    expectedMinMs: 0,
    expectedMaxMs: 35,
    alertMinMs: -10,
    alertMaxMs: 70,
    label: 'Teclado USB',
  },
  usb_midi: {
    expectedMinMs: 0,
    expectedMaxMs: 20,
    alertMinMs: -10,
    alertMaxMs: 50,
    label: 'MIDI USB',
  },
  mic: {
    expectedMinMs: 5,
    expectedMaxMs: 65,
    alertMinMs: -10,
    alertMaxMs: 110,
    label: 'Micrófono',
  },
  bluetooth: {
    expectedMinMs: 60,
    expectedMaxMs: 250,
    alertMinMs: -10,
    alertMaxMs: 100,
    label: 'Bluetooth',
  },
  unknown: {
    expectedMinMs: 0,
    expectedMaxMs: 65,
    alertMinMs: -10,
    alertMaxMs: 100,
    label: 'Dispositivo genérico',
  },
} as const;

export const DEVICE_LATENCY_BOUNDS = DEFAULT_DEVICE_LATENCY_BOUNDS;

export const DEFAULT_HUMAN_DISCARD_TAPS = 4;
export const MAX_STABLE_MAD_MS = 18;
export const MAX_STABLE_STD_DEV_MS = 18;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function filterFinite(values: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * Math.max(0, Math.min(1, p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Computes the exact median of finite numeric values.
 */
export function computeMedian(values: readonly number[]): number {
  const clean = filterFinite(values).sort((a, b) => a - b);
  if (clean.length === 0) return 0;
  const mid = clean.length >> 1;
  return clean.length % 2 === 1 ? clean[mid] : 0.5 * (clean[mid - 1] + clean[mid]);
}

/**
 * Computes the Median Absolute Deviation (MAD) around the median.
 */
export function computeMad(values: readonly number[], median?: number): number {
  const clean = filterFinite(values);
  if (clean.length === 0) return 0;
  const med = typeof median === 'number' && Number.isFinite(median) ? median : computeMedian(clean);
  const absDevs = clean.map((v) => Math.abs(v - med));
  return computeMedian(absDevs);
}

/**
 * Computes the Interquartile Range (Q3 - Q1) using linear interpolation.
 */
export function computeIqr(values: readonly number[]): number {
  const clean = filterFinite(values).sort((a, b) => a - b);
  if (clean.length < 2) return 0;
  return percentileSorted(clean, 0.75) - percentileSorted(clean, 0.25);
}

/**
 * Computes the population standard deviation of finite numeric values.
 */
export function computeStdDev(values: readonly number[], mean?: number): number {
  const clean = filterFinite(values);
  if (clean.length === 0) return 0;
  const mu =
    typeof mean === 'number' && Number.isFinite(mean)
      ? mean
      : clean.reduce((acc, v) => acc + v, 0) / clean.length;
  let sqSum = 0;
  for (let i = 0; i < clean.length; i++) {
    const diff = clean[i] - mu;
    sqSum += diff * diff;
  }
  return Math.sqrt(sqSum / clean.length);
}

export interface HumanCalibrationOptions {
  discardCount?: number;
  lockedByTeacher?: boolean;
}

/**
 * Evaluates human tap-along latency calibration (`audio_only`):
 * - Discards the first `discardCount` warm-up taps (default: 4 of 16).
 * - Computes median (`offset_ms`), `mad_ms`, `iqr_ms`, and `std_dev_ms`.
 * - Rejects unstable runs (`mad_ms > 18 || std_dev_ms > 18`) as `quality: 'unstable'`.
 * - Flags Bluetooth devices and physically implausible offsets as `quality: 'out_of_range'`.
 */
export function evaluateHumanCalibration(
  rawErrorsMs: number[],
  deviceType: CalibrationDeviceType,
  options?: HumanCalibrationOptions
): CalibrationResultV2 {
  const discardCount = Math.max(0, Math.floor(options?.discardCount ?? DEFAULT_HUMAN_DISCARD_TAPS));
  const lockedByTeacher = Boolean(options?.lockedByTeacher);
  const kept = filterFinite(rawErrorsMs.slice(discardCount));

  if (kept.length === 0) {
    return {
      mode: 'audio_only',
      offset_ms: 0,
      mad_ms: 0,
      iqr_ms: 0,
      std_dev_ms: 0,
      sample_count: 0,
      device_type: deviceType,
      quality: 'unstable',
      warning:
        'Se necesitan más golpes válidos tras descartar los pulsos de calentamiento.',
      locked_by_teacher: lockedByTeacher,
      raw_errors_ms: [...rawErrorsMs],
    };
  }

  const rawMedian = computeMedian(kept);
  const rawMad = computeMad(kept, rawMedian);
  const rawIqr = computeIqr(kept);
  const rawStdDev = computeStdDev(kept);

  const offsetMs = round1(rawMedian);
  const madMs = round2(rawMad);
  const iqrMs = round2(rawIqr);
  const stdDevMs = round2(rawStdDev);

  const bounds = DEVICE_LATENCY_BOUNDS[deviceType] ?? DEVICE_LATENCY_BOUNDS.unknown;

  let quality: CalibrationResultV2['quality'] = 'valid';
  let warning: string | null = null;

  if (rawMad > MAX_STABLE_MAD_MS || rawStdDev > MAX_STABLE_STD_DEV_MS) {
    quality = 'unstable';
    warning = `Calibración inestable (MAD ${madMs.toFixed(1)} ms, DE ${stdDevMs.toFixed(1)} ms; límite 18 ms). Repite los golpes con pulso estable; no se sobrescribió el offset guardado.`;
  } else if (deviceType === 'bluetooth') {
    quality = 'out_of_range';
    warning =
      offsetMs > 100
        ? `Latencia Bluetooth elevada (${offsetMs.toFixed(1)} ms > 100 ms). El audio inalámbrico introduce retardo variable; usa conexión USB con cable para evaluación precisa.`
        : `Dispositivo Bluetooth detectado (${offsetMs.toFixed(1)} ms). Los dispositivos inalámbricos suelen tener fluctuaciones de latencia; se recomienda conexión USB con cable.`;
  } else if (offsetMs < bounds.alertMinMs || offsetMs > bounds.alertMaxMs) {
    quality = 'out_of_range';
    warning = `Offset fuera del rango físico esperado para ${bounds.label} (${offsetMs.toFixed(1)} ms; esperado ${bounds.expectedMinMs}–${bounds.expectedMaxMs} ms). Verifica el dispositivo o la ruta de audio.`;
  } else if (offsetMs > 100) {
    quality = 'out_of_range';
    warning = `Latencia muy elevada (${offsetMs.toFixed(1)} ms > 100 ms). Revisa el búfer de audio y evita rutas Bluetooth.`;
  }

  return {
    mode: 'audio_only',
    offset_ms: offsetMs,
    mad_ms: madMs,
    iqr_ms: iqrMs,
    std_dev_ms: stdDevMs,
    sample_count: kept.length,
    device_type: deviceType,
    quality,
    warning,
    locked_by_teacher: lockedByTeacher,
    raw_errors_ms: [...rawErrorsMs],
  };
}
