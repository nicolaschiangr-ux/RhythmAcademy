import type {
  AudioBufferAnalysisPayload,
  PitchZone,
  WaveformPoint,
} from '../../contracts/v4StudioTypes';

export const TIMED_EVENT_SILENCE_SPLIT_SEC = 1.5;
export const LEGATO_GAP_MIN_SEC = 0.035;
export const MAX_WAVEFORM_HISTORY_SEC = 60.0;

/**
 * Calcula el coeficiente de determinación R² en [0, 1] respecto a una recta
 * ideal (crescendo/decrescendo triangular de bordes rectos, Sección 5.1).
 */
export function computeDynamicLinearityR2(rmsSeries: readonly number[]): number {
  const n = rmsSeries.length;
  if (n < 3) return 1;

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (let i = 0; i < n; i++) {
    const x = i;
    const y = rmsSeries[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) return 1;

  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + slope * i;
    const diffRes = rmsSeries[i] - predicted;
    const diffTot = rmsSeries[i] - meanY;
    ssRes += diffRes * diffRes;
    ssTot += diffTot * diffTot;
  }

  if (ssTot < 1e-12) return 1;
  const r2 = 1 - ssRes / ssTot;
  return Math.max(0, Math.min(1, Math.round(r2 * 1000) / 1000));
}

export interface WaveformPushResult {
  silenceSplitTriggered: boolean;
  silenceDurationSec: number;
}

/**
 * Buffer circular basado estrictamente en `audio_time_sec` (20 ms a 60 s).
 * Soporta Freeze, conteo de gaps de legato y detección de silencio > 1.5 s.
 */
export class WaveformPitchBuffer {
  private points: WaveformPoint[] = [];
  private timespanMs = 5000;
  private frozen = false;
  private lastActiveAudioSec: number | null = null;
  private silenceThresholdRms = 0.012;
  private splitEmittedForCurrentSilence = false;

  setTimespanMs(ms: number): void {
    this.timespanMs = Math.max(20, Math.min(60000, Math.round(ms)));
  }

  getTimespanMs(): number {
    return this.timespanMs;
  }

  setFrozen(frozen: boolean): void {
    this.frozen = Boolean(frozen);
  }

  isFrozen(): boolean {
    return this.frozen;
  }

  clear(): void {
    this.points = [];
    this.lastActiveAudioSec = null;
    this.splitEmittedForCurrentSilence = false;
  }

  push(point: WaveformPoint): WaveformPushResult {
    if (this.frozen) {
      return { silenceSplitTriggered: false, silenceDurationSec: 0 };
    }

    this.points.push(point);

    // Recortar historial > 60 s usando exclusivamente reloj de audio
    const cutoff = point.audio_time_sec - MAX_WAVEFORM_HISTORY_SEC;
    if (this.points.length > 0 && this.points[0].audio_time_sec < cutoff) {
      let dropIdx = 0;
      while (dropIdx < this.points.length && this.points[dropIdx].audio_time_sec < cutoff) {
        dropIdx++;
      }
      if (dropIdx > 0) {
        this.points.splice(0, dropIdx);
      }
    }

    const isActive =
      point.rms_amplitude >= this.silenceThresholdRms && point.pitch_zone !== 'silence';

    if (isActive) {
      this.lastActiveAudioSec = point.audio_time_sec;
      this.splitEmittedForCurrentSilence = false;
      return { silenceSplitTriggered: false, silenceDurationSec: 0 };
    }

    if (this.lastActiveAudioSec !== null) {
      const silenceSec = Math.max(0, point.audio_time_sec - this.lastActiveAudioSec);
      if (silenceSec > TIMED_EVENT_SILENCE_SPLIT_SEC && !this.splitEmittedForCurrentSilence) {
        this.splitEmittedForCurrentSilence = true;
        return { silenceSplitTriggered: true, silenceDurationSec: silenceSec };
      }
      return { silenceSplitTriggered: false, silenceDurationSec: silenceSec };
    }

    return { silenceSplitTriggered: false, silenceDurationSec: 0 };
  }

  getVisiblePoints(): WaveformPoint[] {
    if (this.points.length === 0) return [];
    const latestSec = this.points[this.points.length - 1].audio_time_sec;
    const windowSec = this.timespanMs / 1000;
    const minSec = latestSec - windowSec;
    return this.points.filter((p) => p.audio_time_sec >= minSec);
  }

  getAnalysisPayload(): AudioBufferAnalysisPayload {
    const visible = this.getVisiblePoints();
    if (visible.length === 0) {
      return {
        timespan_ms: this.timespanMs,
        rms_amplitude: 0,
        pitch_stability_score: 0,
        legato_gaps_count: 0,
        out_of_tune_events: 0,
        dynamic_slope_linearity: 1,
      };
    }

    let rmsSum = 0;
    const activeRms: number[] = [];
    const activeAbsCents: number[] = [];
    let outOfTuneEvents = 0;
    let prevOutOfTune = false;

    // Detección de gaps de legato (nota activa -> silencio breve 35..1500 ms -> nota activa)
    let legatoGapsCount = 0;
    let sawActive = false;
    let silenceStartSec: number | null = null;

    for (let i = 0; i < visible.length; i++) {
      const p = visible[i];
      rmsSum += p.rms_amplitude;

      const isActive =
        p.rms_amplitude >= this.silenceThresholdRms && p.pitch_zone !== 'silence';

      if (isActive) {
        activeRms.push(p.rms_amplitude);
        if (p.cents_deviation !== null) {
          activeAbsCents.push(Math.abs(p.cents_deviation));
        }

        if (sawActive && silenceStartSec !== null) {
          const gapSec = p.audio_time_sec - silenceStartSec;
          if (gapSec >= LEGATO_GAP_MIN_SEC && gapSec <= TIMED_EVENT_SILENCE_SPLIT_SEC) {
            legatoGapsCount++;
          }
          silenceStartSec = null;
        }
        sawActive = true;

        const isOut = p.pitch_zone === 'out_of_range';
        if (isOut && !prevOutOfTune) {
          outOfTuneEvents++;
        }
        prevOutOfTune = isOut;
      } else {
        if (sawActive && silenceStartSec === null) {
          silenceStartSec = p.audio_time_sec;
        }
        prevOutOfTune = false;
      }
    }

    const avgRms = rmsSum / visible.length;

    let pitchStabilityScore = 0;
    if (activeAbsCents.length > 0) {
      const meanAbs =
        activeAbsCents.reduce((acc, v) => acc + v, 0) / activeAbsCents.length;
      pitchStabilityScore = Math.max(0, Math.min(1, 1 - meanAbs / 35));
    }

    const dynamicLinearity = computeDynamicLinearityR2(activeRms);

    return {
      timespan_ms: this.timespanMs,
      rms_amplitude: Math.round(avgRms * 1000) / 1000,
      pitch_stability_score: Math.round(pitchStabilityScore * 1000) / 1000,
      legato_gaps_count: legatoGapsCount,
      out_of_tune_events: outOfTuneEvents,
      dynamic_slope_linearity: dynamicLinearity,
    };
  }
}

export function pitchZoneColor(zone: PitchZone): string {
  switch (zone) {
    case 'in_tune':
      return '#15803d';
    case 'flat_ok':
      return '#b45309';
    case 'sharp_ok':
      return '#6d28d9';
    case 'out_of_range':
      return '#b91c1c';
    case 'silence':
    default:
      return '#a3a3a3';
  }
}
