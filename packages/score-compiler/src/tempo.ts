import { rToFloat } from './rational';
import type { Rational, TempoSegment } from './types';

const BPM_EPSILON = 1e-12;
const MS_PER_MINUTE = 60000;

function toBeatNumber(q: Rational | number): number {
  return typeof q === 'number' ? q : rToFloat(q);
}

function isConstantSegment(seg: TempoSegment, span: number): boolean {
  return (
    seg.curve === 'step' ||
    seg.curve === 'fermata' ||
    span <= 0 ||
    Math.abs(seg.bpm_end - seg.bpm_start) < BPM_EPSILON
  );
}

function sortSegments(tempoMap: readonly TempoSegment[]): TempoSegment[] {
  if (tempoMap.length <= 1) return [...tempoMap];
  return [...tempoMap].sort((a, b) => rToFloat(a.q_start) - rToFloat(b.q_start));
}

function integrateSegmentMs(seg: TempoSegment, dq: number): number {
  if (dq <= 0) return 0;
  const q0 = rToFloat(seg.q_start);
  const q1 = rToFloat(seg.q_end);
  const span = q1 - q0;
  const b0 = seg.bpm_start;

  if (b0 <= 0) {
    throw new Error(`Invalid bpm_start ${b0} in TempoSegment`);
  }

  if (isConstantSegment(seg, span)) {
    return (MS_PER_MINUTE / b0) * dq;
  }

  const b1 = seg.bpm_end;
  if (b1 <= 0) {
    throw new Error(`Invalid bpm_end ${b1} in TempoSegment`);
  }

  const k = (b1 - b0) / span;
  const ratio = (b0 + k * dq) / b0;
  if (ratio <= 0) {
    return (MS_PER_MINUTE / Math.max(b0, BPM_EPSILON)) * dq;
  }
  return (MS_PER_MINUTE / k) * Math.log(ratio);
}

function invertSegmentBeats(seg: TempoSegment, dt: number): number {
  if (dt <= 0) return 0;
  const q0 = rToFloat(seg.q_start);
  const q1 = rToFloat(seg.q_end);
  const span = q1 - q0;
  const b0 = seg.bpm_start;

  if (b0 <= 0) {
    throw new Error(`Invalid bpm_start ${b0} in TempoSegment`);
  }

  if (isConstantSegment(seg, span)) {
    return (b0 / MS_PER_MINUTE) * dt;
  }

  const b1 = seg.bpm_end;
  if (b1 <= 0) {
    throw new Error(`Invalid bpm_end ${b1} in TempoSegment`);
  }

  const k = (b1 - b0) / span;
  return (b0 / k) * (Math.exp((k * dt) / MS_PER_MINUTE) - 1);
}

/**
 * Analytically integrates 60000 / BPM(q) from beat 0 to q.
 * Returns 0 for q <= 0 or an empty tempo map. Extrapolates cleanly past the last segment.
 */
export function beat_to_ms(tempoMap: TempoSegment[], q: Rational | number): number {
  if (tempoMap.length === 0) return 0;
  const targetQ = toBeatNumber(q);
  if (!Number.isFinite(targetQ) || targetQ <= 0) return 0;

  const segments = sortSegments(tempoMap);
  let elapsedMs = 0;
  let cursorQ = 0;
  let lastBpm = segments[0].bpm_start;

  for (const seg of segments) {
    const q0 = rToFloat(seg.q_start);
    const q1 = rToFloat(seg.q_end);

    if (q0 > cursorQ) {
      const gapEnd = Math.min(targetQ, q0);
      elapsedMs += (MS_PER_MINUTE / lastBpm) * (gapEnd - cursorQ);
      cursorQ = gapEnd;
      if (targetQ <= q0) {
        return elapsedMs;
      }
    }

    const segStart = Math.max(q0, cursorQ);
    if (q1 <= segStart) {
      lastBpm = seg.bpm_end;
      continue;
    }

    if (targetQ <= q1) {
      if (segStart > q0 && !isConstantSegment(seg, q1 - q0)) {
        const k = (seg.bpm_end - seg.bpm_start) / (q1 - q0);
        const subSeg: TempoSegment = {
          q_start: [0, 1],
          q_end: [1, 1],
          bpm_start: seg.bpm_start + k * (segStart - q0),
          bpm_end: seg.bpm_start + k * (q1 - q0),
          curve: seg.curve,
        };
        const subSpan = q1 - segStart;
        const subK = (subSeg.bpm_end - subSeg.bpm_start) / subSpan;
        return (
          elapsedMs +
          (MS_PER_MINUTE / subK) * Math.log((subSeg.bpm_start + subK * (targetQ - segStart)) / subSeg.bpm_start)
        );
      }
      return elapsedMs + integrateSegmentMs(seg, targetQ - q0);
    }

    elapsedMs += integrateSegmentMs(seg, q1 - q0);
    cursorQ = q1;
    lastBpm = seg.bpm_end;
  }

  if (targetQ > cursorQ) {
    elapsedMs += (MS_PER_MINUTE / lastBpm) * (targetQ - cursorQ);
  }
  return elapsedMs;
}

/**
 * Exact analytical inverse of beat_to_ms: converts elapsed milliseconds back to beat position (quarter notes).
 * Returns 0 for ms <= 0 or an empty tempo map. Extrapolates cleanly past the last segment.
 */
export function ms_to_beat(tempoMap: TempoSegment[], ms: number): number {
  if (tempoMap.length === 0) return 0;
  if (!Number.isFinite(ms) || ms <= 0) return 0;

  const segments = sortSegments(tempoMap);
  let elapsedMs = 0;
  let cursorQ = 0;
  let lastBpm = segments[0].bpm_start;

  for (const seg of segments) {
    const q0 = rToFloat(seg.q_start);
    const q1 = rToFloat(seg.q_end);

    if (q0 > cursorQ) {
      const gapMs = (MS_PER_MINUTE / lastBpm) * (q0 - cursorQ);
      if (ms <= elapsedMs + gapMs) {
        return cursorQ + (lastBpm / MS_PER_MINUTE) * (ms - elapsedMs);
      }
      elapsedMs += gapMs;
      cursorQ = q0;
    }

    if (q1 <= q0) {
      lastBpm = seg.bpm_end;
      continue;
    }

    const segMs = integrateSegmentMs(seg, q1 - q0);
    if (ms <= elapsedMs + segMs) {
      return q0 + invertSegmentBeats(seg, ms - elapsedMs);
    }

    elapsedMs += segMs;
    cursorQ = q1;
    lastBpm = seg.bpm_end;
  }

  return cursorQ + (lastBpm / MS_PER_MINUTE) * (ms - elapsedMs);
}

export const beatToMs = beat_to_ms;
export const msToBeat = ms_to_beat;
