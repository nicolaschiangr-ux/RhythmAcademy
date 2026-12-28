import type {
  ArticulationType,
  Rational,
  ScoreEvent,
  ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  ACCENT_MULTIPLIER,
  ARTICULATION_SPECS,
  DYNAMIC_BASE_TOLERANCE,
  DYNAMIC_JUMP_MARGIN,
  FERMATA_EXPRESSIVE_MAX_GATE,
  FERMATA_MIN_GATE,
  FERMATA_STRICT_MAX_GATE,
  FLAM_MAX_PRE_MS,
  FLAM_MIN_PRE_MS,
  GATE_ARTICULATION_PRIORITY,
  GHOST_NOTE_PENALTY,
  MARCATO_DYNAMIC_MULTIPLIER,
  PROFILE_WINDOWS,
  RAMP_MIN_DELTA,
  SFZ_FP_MIN_VELOCITY,
  TENDENCY_THRESHOLD_MS,
  TREMOLO_MIN_ATTACKS,
} from './constants';
import type {
  ErrorCategory,
  EventJudgment,
  GhostNoteEvent,
  JudgeConfig,
  LiveJudge,
  LiveJudgeUpdate,
  MeasureAccuracy,
  PedagogicalReport,
  TimingRating,
  TimingWindow,
  UserInputEvent,
  VisualFeedbackStatus,
} from './types';

interface IndexedInput {
  index: number;
  event: UserInputEvent;
}

interface InternalEvaluation {
  report: PedagogicalReport;
  onsetToEventId: Map<number, string>;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function rationalKey(r: Rational): string {
  return `${r[0]}/${r[1]}`;
}

function rationalToFloat(r: Rational): number {
  return r[0] / r[1];
}

function pushUniqueError(errors: ErrorCategory[], category: ErrorCategory): void {
  if (!errors.includes(category)) {
    errors.push(category);
  }
}

function appendNote(existing: string | undefined, message: string): string {
  return existing ? `${existing}; ${message}` : message;
}

function filterScoreEventsByLoop(
  events: ScoreEvent[],
  config: JudgeConfig,
): ScoreEvent[] {
  const hasStart = config.loopStartMeasure !== undefined;
  const hasEnd = config.loopEndMeasure !== undefined;
  if (!hasStart && !hasEnd) {
    return events;
  }

  const start = config.loopStartMeasure ?? Number.NEGATIVE_INFINITY;
  const end = config.loopEndMeasure ?? Number.POSITIVE_INFINITY;

  const byUnrolled = events.filter(
    (ev) => ev.unrolled_measure >= start && ev.unrolled_measure <= end,
  );
  if (byUnrolled.length > 0) {
    return byUnrolled;
  }

  return events.filter((ev) => ev.measure >= start && ev.measure <= end);
}

function separateEvents(events: ScoreEvent[]): {
  gradableEvents: ScoreEvent[];
  restEvents: ScoreEvent[];
} {
  // Identify onset positions of main events carrying 'flam' so preceding
  // grace notes at the exact same onset_rational are consumed as the flam
  // pre-hit requirement rather than scored as separate missed events.
  const flamOnsetKeys = new Set<string>();
  for (const ev of events) {
    if (!ev.is_rest && !ev.is_grace && ev.articulations.includes('flam')) {
      flamOnsetKeys.add(rationalKey(ev.onset_rational));
    }
  }

  const gradableEvents: ScoreEvent[] = [];
  const restEvents: ScoreEvent[] = [];

  for (const ev of events) {
    if (ev.is_rest) {
      restEvents.push(ev);
      continue;
    }

    if (ev.is_grace) {
      const key = rationalKey(ev.onset_rational);
      if (flamOnsetKeys.has(key)) {
        // Consumed as pre-golpe requirement of the matching flam event.
        continue;
      }
      // Also guard against minor voice/rounding differences when a flam main event
      // shares the exact onset timestamp (< 0.5 ms).
      const hasMatchingFlamByTime = events.some(
        (candidate) =>
          !candidate.is_rest &&
          !candidate.is_grace &&
          candidate.articulations.includes('flam') &&
          Math.abs(candidate.onset_ms - ev.onset_ms) < 0.5,
      );
      if (hasMatchingFlamByTime) {
        continue;
      }
    }

    gradableEvents.push(ev);
  }

  return { gradableEvents, restEvents };
}

function rateTiming(absOffsetMs: number, window: TimingWindow): TimingRating {
  if (absOffsetMs <= window.perfect_ms) return 'perfect';
  if (absOffsetMs <= window.good_ms) return 'good';
  if (absOffsetMs <= window.acceptable_ms) return 'acceptable';
  return 'miss';
}

function getFermataRatioFromTempoMap(score: ScoreIR, event: ScoreEvent): number | null {
  const qEvent = rationalToFloat(event.onset_rational);
  let referenceBpm = score.metadata.initial_bpm;

  for (const seg of score.tempo_map) {
    const qStart = rationalToFloat(seg.q_start);
    const qEnd = rationalToFloat(seg.q_end);
    if (seg.curve === 'fermata' && qEvent >= qStart - 1e-9 && qEvent < qEnd + 1e-9) {
      if (seg.bpm_start > 0 && referenceBpm > 0) {
        return referenceBpm / seg.bpm_start;
      }
      return null;
    }
    if (seg.curve !== 'fermata' && seg.bpm_end > 0) {
      referenceBpm = seg.bpm_end;
    }
  }

  return null;
}

function getExpectedGateRange(
  score: ScoreIR,
  event: ScoreEvent,
  config: JudgeConfig,
): { range: [number, number] | null; hasFermata: boolean } {
  const hasFermata = event.articulations.includes('fermata');
  if (hasFermata) {
    const mode = config.fermataMode ?? 'strict';
    if (mode === 'expressive') {
      return {
        range: [FERMATA_MIN_GATE, FERMATA_EXPRESSIVE_MAX_GATE],
        hasFermata: true,
      };
    }

    let scale = 1;
    if (config.fermataMultiplier !== undefined && config.fermataMultiplier > 0) {
      const existingRatio = getFermataRatioFromTempoMap(score, event);
      if (existingRatio !== null && existingRatio > 0) {
        scale = config.fermataMultiplier / existingRatio;
      } else {
        scale = config.fermataMultiplier;
      }
    }

    return {
      range: [FERMATA_MIN_GATE * scale, FERMATA_STRICT_MAX_GATE * scale],
      hasFermata: true,
    };
  }

  for (const art of GATE_ARTICULATION_PRIORITY) {
    if (event.articulations.includes(art)) {
      const spec = ARTICULATION_SPECS[art];
      if (spec) {
        return { range: [spec.gate_range[0], spec.gate_range[1]], hasFermata: false };
      }
    }
  }

  return { range: null, hasFermata: false };
}

function linearRegressionTotalDelta(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  if (n === 2) return values[1] - values[0];

  const xMean = (n - 1) / 2;
  let ySum = 0;
  for (let i = 0; i < n; i++) {
    ySum += values[i];
  }
  const yMean = ySum / n;

  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xMean;
    numerator += dx * (values[i] - yMean);
    denominator += dx * dx;
  }

  if (denominator === 0) return 0;
  const slope = numerator / denominator;
  return slope * (n - 1);
}

function findMatchingRelease(
  onset: IndexedInput,
  releases: IndexedInput[],
  consumedReleases: Set<number>,
  nextMatchedOnsetTs: number | null,
  expectedDurationMs: number,
  excludeBeforeTs?: number,
): IndexedInput | null {
  const onsetMidi = onset.event.midi_note;
  const minTs = excludeBeforeTs !== undefined
    ? Math.max(onset.event.timestamp_ms, excludeBeforeTs)
    : onset.event.timestamp_ms;

  // Prefer exact MIDI note match when available (handles polyphonic/overlapping legato).
  if (onsetMidi !== undefined) {
    for (const rel of releases) {
      if (consumedReleases.has(rel.index)) continue;
      if (rel.event.timestamp_ms < minTs) continue;
      if (rel.event.midi_note === onsetMidi) {
        return rel;
      }
    }
  }

  // Fallback for keyboard/microphone (no midi_note) or releases without midi_note.
  const candidates: IndexedInput[] = [];
  for (const rel of releases) {
    if (consumedReleases.has(rel.index)) continue;
    if (rel.event.timestamp_ms < minTs) continue;
    if (
      onsetMidi !== undefined &&
      rel.event.midi_note !== undefined &&
      rel.event.midi_note !== onsetMidi
    ) {
      continue;
    }
    candidates.push(rel);
  }

  if (candidates.length === 0) return null;

  const first = candidates[0];
  if (nextMatchedOnsetTs !== null && first.event.timestamp_ms > nextMatchedOnsetTs) {
    const overlapLimit = nextMatchedOnsetTs + Math.max(120, expectedDurationMs * 0.25);
    const hasAnotherRelease = candidates.length > 1;
    // Do not steal the sole remaining release belonging to the next onset.
    if (!hasAnotherRelease && first.event.timestamp_ms > overlapLimit) {
      return null;
    }
  }

  return first;
}

function findNearestEvent(
  timestampMs: number,
  gradableEvents: ScoreEvent[],
  restEvents: ScoreEvent[],
): ScoreEvent | null {
  let nearest: ScoreEvent | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  const check = (ev: ScoreEvent) => {
    const dist =
      timestampMs < ev.onset_ms
        ? ev.onset_ms - timestampMs
        : timestampMs > ev.release_ms
          ? timestampMs - ev.release_ms
          : 0;
    if (dist < bestDist) {
      bestDist = dist;
      nearest = ev;
    }
  };

  for (const ev of gradableEvents) check(ev);
  for (const ev of restEvents) check(ev);
  return nearest;
}

function findContainingRest(
  timestampMs: number,
  restEvents: ScoreEvent[],
): ScoreEvent | null {
  for (const rest of restEvents) {
    if (timestampMs >= rest.onset_ms && timestampMs <= rest.release_ms) {
      return rest;
    }
  }
  return null;
}

function computeVisualStatus(
  timingRating: TimingRating,
  articulationPassed: boolean,
  dynamicsPassed: boolean,
): VisualFeedbackStatus {
  if (timingRating === 'miss') return 'red';
  if (timingRating === 'perfect' && articulationPassed && dynamicsPassed) {
    return 'green';
  }
  return 'yellow';
}

function computeTotalScore(
  judgments: EventJudgment[],
  ghostCount: number,
  evaluateDynamics: boolean,
): number {
  if (judgments.length === 0) {
    return round2(Math.max(0, 100 - ghostCount * GHOST_NOTE_PENALTY));
  }

  let creditSum = 0;
  for (const j of judgments) {
    let credit = 0;
    if (j.timing_rating === 'perfect') credit = 1.0;
    else if (j.timing_rating === 'good') credit = 0.85;
    else if (j.timing_rating === 'acceptable') credit = 0.65;
    else credit = 0;

    if (j.timing_rating !== 'miss') {
      if (!j.articulation_passed) credit -= 0.2;
      if (evaluateDynamics && !j.dynamics_passed) credit -= 0.15;
    }

    creditSum += Math.max(0, credit);
  }

  const rawScore = (creditSum / judgments.length) * 100 - ghostCount * GHOST_NOTE_PENALTY;
  return round2(Math.max(0, Math.min(100, rawScore)));
}

function evaluateInternal(
  score: ScoreIR,
  inputs: UserInputEvent[],
  config: JudgeConfig,
  liveCutoffMs?: number,
): InternalEvaluation {
  const window = PROFILE_WINDOWS[config.profile];
  const filteredEvents = filterScoreEventsByLoop(score.events, config);
  const { gradableEvents, restEvents } = separateEvents(filteredEvents);

  // Deterministic sort by timestamp_ms, preserving original order on ties.
  const indexed: IndexedInput[] = inputs
    .map((event, index) => ({ index, event }))
    .sort((a, b) => a.event.timestamp_ms - b.event.timestamp_ms || a.index - b.index);

  const onsets = indexed.filter((item) => item.event.type === 'onset');
  const releases = indexed.filter((item) => item.event.type === 'release');

  // Step 1: Match onsets to gradable events by smallest absolute timing offset.
  // Closest-offset matching prevents a flam grace pre-hit (15..85 ms early) from
  // stealing the main event slot from the actual main attack.
  interface CandidatePair {
    eventIdx: number;
    onsetPos: number;
    absOffset: number;
  }

  const candidates: CandidatePair[] = [];
  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    const minTs = ev.onset_ms - window.acceptable_ms;
    const maxTs = ev.onset_ms + window.acceptable_ms;

    for (let onsetPos = 0; onsetPos < onsets.length; onsetPos++) {
      const ts = onsets[onsetPos].event.timestamp_ms;
      if (ts < minTs) continue;
      if (ts > maxTs) break;
      candidates.push({
        eventIdx,
        onsetPos,
        absOffset: Math.abs(ts - ev.onset_ms),
      });
    }
  }

  candidates.sort(
    (a, b) =>
      a.absOffset - b.absOffset ||
      a.eventIdx - b.eventIdx ||
      a.onsetPos - b.onsetPos,
  );

  const matchedOnsetByEvent = new Map<number, IndexedInput>();
  const matchedEventByOnsetIndex = new Map<number, number>();
  const onsetToEventId = new Map<number, string>();

  for (const pair of candidates) {
    if (matchedOnsetByEvent.has(pair.eventIdx)) continue;
    const onset = onsets[pair.onsetPos];
    if (matchedEventByOnsetIndex.has(onset.index)) continue;

    matchedOnsetByEvent.set(pair.eventIdx, onset);
    matchedEventByOnsetIndex.set(onset.index, pair.eventIdx);
    onsetToEventId.set(onset.index, gradableEvents[pair.eventIdx].id);
  }

  // Step 2: Classify unmatched onsets as flam pre-hits, tremolo internal hits,
  // or ghost notes (during_rest vs extra_attack).
  const flamPreHitByEvent = new Map<number, IndexedInput>();
  const tremoloExtraHitsByEvent = new Map<number, IndexedInput[]>();
  const consumedExtraOnsets = new Set<number>();

  // 2a: Flam pre-hits (15..85 ms before the main attack).
  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    if (!ev.articulations.includes('flam')) continue;

    const mainOnset = matchedOnsetByEvent.get(eventIdx);
    if (!mainOnset) continue;

    let bestPre: IndexedInput | null = null;
    let bestDeltaDiff = Number.POSITIVE_INFINITY;
    for (const onset of onsets) {
      if (matchedEventByOnsetIndex.has(onset.index)) continue;
      if (consumedExtraOnsets.has(onset.index)) continue;

      const delta = mainOnset.event.timestamp_ms - onset.event.timestamp_ms;
      if (delta >= FLAM_MIN_PRE_MS && delta <= FLAM_MAX_PRE_MS) {
        const diff = Math.abs(delta - 35);
        if (diff < bestDeltaDiff) {
          bestDeltaDiff = diff;
          bestPre = onset;
        }
      }
    }

    if (bestPre) {
      flamPreHitByEvent.set(eventIdx, bestPre);
      consumedExtraOnsets.add(bestPre.index);
      onsetToEventId.set(bestPre.index, ev.id);
    }
  }

  // 2b: Tremolo internal hits within [onset_ms - acceptable_ms, release_ms + acceptable_ms].
  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    if (!ev.articulations.includes('tremolo')) continue;

    const winStart = ev.onset_ms - window.acceptable_ms;
    const winEnd = ev.release_ms + window.acceptable_ms;
    const extras: IndexedInput[] = [];

    for (const onset of onsets) {
      if (matchedEventByOnsetIndex.has(onset.index)) continue;
      if (consumedExtraOnsets.has(onset.index)) continue;

      const ts = onset.event.timestamp_ms;
      if (ts >= winStart && ts <= winEnd) {
        extras.push(onset);
        consumedExtraOnsets.add(onset.index);
        onsetToEventId.set(onset.index, ev.id);
      }
    }

    if (extras.length > 0) {
      tremoloExtraHitsByEvent.set(eventIdx, extras);
    }
  }

  // 2c: Remaining unmatched onsets -> ghost notes.
  const ghostNotes: GhostNoteEvent[] = [];
  for (const onset of onsets) {
    if (matchedEventByOnsetIndex.has(onset.index)) continue;
    if (consumedExtraOnsets.has(onset.index)) continue;

    const ts = onset.event.timestamp_ms;

    // In live mode, hold off flagging a stray hit as a ghost note while an open
    // event could still claim it as a flam pre-hit, main onset, or tremolo strike.
    if (liveCutoffMs !== undefined) {
      const couldClaim = gradableEvents.some((ev, idx) => {
        if (matchedOnsetByEvent.has(idx) && !ev.articulations.includes('tremolo')) {
          return false;
        }
        const openUntil = ev.articulations.includes('tremolo')
          ? ev.release_ms + window.acceptable_ms
          : ev.onset_ms + window.acceptable_ms;
        if (openUntil < liveCutoffMs) return false;
        const earlyBound = ev.articulations.includes('flam')
          ? ev.onset_ms - window.acceptable_ms - FLAM_MAX_PRE_MS
          : ev.onset_ms - window.acceptable_ms;
        return ts >= earlyBound && ts <= openUntil;
      });
      if (couldClaim) continue;
    }

    const containingRest = findContainingRest(ts, restEvents);
    const nearestEvent = containingRest ?? findNearestEvent(ts, gradableEvents, restEvents);
    const reason: GhostNoteEvent['reason'] = containingRest ? 'during_rest' : 'extra_attack';
    const measure = nearestEvent ? nearestEvent.unrolled_measure : 0;

    ghostNotes.push({
      timestamp_ms: ts,
      measure,
      velocity_norm: onset.event.velocity_norm,
      nearest_event_id: nearestEvent ? nearestEvent.id : null,
      reason,
    });
  }

  // Step 3: Match releases to matched onsets in chronological order.
  const consumedReleases = new Set<number>();
  const matchedReleaseByEvent = new Map<number, IndexedInput>();

  const matchedEventIndices = Array.from(matchedOnsetByEvent.keys()).sort(
    (a, b) =>
      matchedOnsetByEvent.get(a)!.event.timestamp_ms -
      matchedOnsetByEvent.get(b)!.event.timestamp_ms,
  );

  for (let i = 0; i < matchedEventIndices.length; i++) {
    const eventIdx = matchedEventIndices[i];
    const ev = gradableEvents[eventIdx];
    const mainOnset = matchedOnsetByEvent.get(eventIdx)!;
    const expectedDur = Math.max(0, ev.release_ms - ev.onset_ms);
    const nextMatchedOnsetTs =
      i + 1 < matchedEventIndices.length
        ? matchedOnsetByEvent.get(matchedEventIndices[i + 1])!.event.timestamp_ms
        : null;

    // If this event has a flam pre-hit, consume an early grace release only if it
    // finishes before the main onset so it doesn't interfere with the main release.
    const preHit = flamPreHitByEvent.get(eventIdx);
    if (preHit) {
      for (const rel of releases) {
        if (consumedReleases.has(rel.index)) continue;
        if (
          rel.event.timestamp_ms >= preHit.event.timestamp_ms &&
          rel.event.timestamp_ms < mainOnset.event.timestamp_ms
        ) {
          consumedReleases.add(rel.index);
          break;
        }
      }
    }

    const rel = findMatchingRelease(
      mainOnset,
      releases,
      consumedReleases,
      nextMatchedOnsetTs,
      expectedDur,
    );
    if (rel) {
      matchedReleaseByEvent.set(eventIdx, rel);
      consumedReleases.add(rel.index);
    }
  }

  // Step 4: Build per-event judgments (timing, articulation/gate, individual dynamics).
  const judgments: EventJudgment[] = [];
  const judgmentIndexByEventIdx = new Map<number, number>();

  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    const matchedOnset = matchedOnsetByEvent.get(eventIdx) ?? null;

    // In live mode, skip events that are neither matched nor past their acceptable window.
    if (
      liveCutoffMs !== undefined &&
      !matchedOnset &&
      ev.onset_ms + window.acceptable_ms >= liveCutoffMs
    ) {
      continue;
    }

    const expectedDurationMs = Math.max(0, ev.release_ms - ev.onset_ms);
    const { range: expectedGateRange, hasFermata } = getExpectedGateRange(score, ev, config);
    const tiedXmlIds =
      ev.tied_xml_ids && ev.tied_xml_ids.length > 0 ? [...ev.tied_xml_ids] : [ev.xml_id];
    const articulations: ArticulationType[] = [...ev.articulations];

    if (!matchedOnset) {
      const judgment: EventJudgment = {
        event_id: ev.id,
        xml_id: ev.xml_id,
        tied_xml_ids: tiedXmlIds,
        measure: ev.measure,
        unrolled_measure: ev.unrolled_measure,
        expected_onset_ms: ev.onset_ms,
        expected_release_ms: ev.release_ms,
        expected_duration_ms: expectedDurationMs,
        actual_onset_ms: null,
        actual_release_ms: null,
        actual_duration_ms: null,
        timing_offset_ms: null,
        timing_rating: 'miss',
        gate_ratio: null,
        expected_gate_range: expectedGateRange,
        articulations,
        articulation_passed: false,
        expected_dynamic_level: ev.expected_dynamic.level,
        expected_dynamic_norm: ev.expected_dynamic.norm,
        expected_ramp: ev.expected_dynamic.ramp,
        actual_velocity_norm: null,
        dynamics_passed: !config.evaluateDynamics,
        visual_status: 'red',
        errors: ['timing'],
        note: 'Nota omitida',
      };
      judgmentIndexByEventIdx.set(eventIdx, judgments.length);
      judgments.push(judgment);
      continue;
    }

    const actualOnsetMs = matchedOnset.event.timestamp_ms;
    const timingOffsetMs = round2(actualOnsetMs - ev.onset_ms);
    const timingRating = rateTiming(Math.abs(timingOffsetMs), window);
    const errors: ErrorCategory[] = [];
    let note: string | undefined;

    if (timingRating !== 'perfect') {
      pushUniqueError(errors, 'timing');
    }

    const matchedRelease = matchedReleaseByEvent.get(eventIdx) ?? null;
    const actualReleaseMs = matchedRelease ? matchedRelease.event.timestamp_ms : null;
    const actualDurationMs =
      actualReleaseMs !== null ? Math.max(0, actualReleaseMs - actualOnsetMs) : null;
    const gateRatio =
      actualDurationMs !== null && expectedDurationMs > 0
        ? round2(actualDurationMs / expectedDurationMs)
        : null;

    // Articulation evaluation
    let articulationPassed = true;
    const hasFlam = ev.articulations.includes('flam');
    const hasTremolo = ev.articulations.includes('tremolo');

    if (expectedGateRange !== null) {
      if (gateRatio === null) {
        articulationPassed = false;
        pushUniqueError(errors, 'articulation_duration');
        note = appendNote(
          note,
          hasFermata
            ? 'Fermata sin liberación registrada'
            : 'Duración/liberación no registrada para la articulación exigida',
        );
      } else {
        const [minGate, maxGate] = expectedGateRange;
        if (gateRatio < minGate || gateRatio > maxGate) {
          articulationPassed = false;
          pushUniqueError(errors, 'articulation_duration');
          note = appendNote(
            note,
            `Gate ratio ${gateRatio.toFixed(2)} fuera de [${minGate.toFixed(2)}, ${maxGate.toFixed(2)}]`,
          );
        }
      }
    }

    if (hasFlam && !flamPreHitByEvent.has(eventIdx)) {
      articulationPassed = false;
      pushUniqueError(errors, 'articulation_duration');
      note = appendNote(
        note,
        `Flam requiere pre-golpe ${FLAM_MIN_PRE_MS}–${FLAM_MAX_PRE_MS} ms antes del ataque principal`,
      );
    }

    if (hasTremolo) {
      const extraCount = tremoloExtraHitsByEvent.get(eventIdx)?.length ?? 0;
      const totalTremoloAttacks = 1 + extraCount;
      if (totalTremoloAttacks < TREMOLO_MIN_ATTACKS) {
        articulationPassed = false;
        pushUniqueError(errors, 'articulation_duration');
        note = appendNote(
          note,
          `Trémolo requiere al menos ${TREMOLO_MIN_ATTACKS} ataques en la ventana`,
        );
      }
    }

    // Individual dynamics evaluation
    const actualVelocityNorm = matchedOnset.event.velocity_norm;
    let dynamicsPassed = true;

    if (config.evaluateDynamics) {
      const baseNorm = ev.expected_dynamic.norm;
      const level = ev.expected_dynamic.level;
      const isSfzOrFp = level === 'sfz' || level === 'fp';
      const hasMarcato = ev.articulations.includes('marcato');
      const hasAccent = ev.articulations.includes('accent');

      if (isSfzOrFp) {
        if (actualVelocityNorm < SFZ_FP_MIN_VELOCITY) {
          dynamicsPassed = false;
          pushUniqueError(errors, 'dynamics');
          note = appendNote(
            note,
            `${level} requiere ataque fuerte (>= ${SFZ_FP_MIN_VELOCITY.toFixed(2)})`,
          );
        }
      } else if (hasMarcato) {
        const minMarcato = Math.min(
          0.97,
          baseNorm * MARCATO_DYNAMIC_MULTIPLIER - DYNAMIC_JUMP_MARGIN,
        );
        if (actualVelocityNorm < minMarcato) {
          dynamicsPassed = false;
          pushUniqueError(errors, 'dynamics');
          note = appendNote(
            note,
            `Marcato requiere velocidad >= ${minMarcato.toFixed(2)}`,
          );
        }
      } else if (hasAccent) {
        const minAccent = Math.min(
          0.95,
          baseNorm * ACCENT_MULTIPLIER - DYNAMIC_JUMP_MARGIN,
        );
        if (actualVelocityNorm < minAccent) {
          dynamicsPassed = false;
          pushUniqueError(errors, 'dynamics');
          note = appendNote(
            note,
            `Acento requiere velocidad >= ${minAccent.toFixed(2)}`,
          );
        }
      } else if (ev.expected_dynamic.ramp === 'none') {
        if (Math.abs(actualVelocityNorm - baseNorm) > DYNAMIC_BASE_TOLERANCE) {
          dynamicsPassed = false;
          pushUniqueError(errors, 'dynamics');
          note = appendNote(
            note,
            `Dinámica ${level} (${baseNorm.toFixed(2)}) fuera de banda ±${DYNAMIC_BASE_TOLERANCE.toFixed(2)}`,
          );
        }
      }
      // Contiguous cresc/dim ramp segments are validated in Step 5 below.
    }

    const judgment: EventJudgment = {
      event_id: ev.id,
      xml_id: ev.xml_id,
      tied_xml_ids: tiedXmlIds,
      measure: ev.measure,
      unrolled_measure: ev.unrolled_measure,
      expected_onset_ms: ev.onset_ms,
      expected_release_ms: ev.release_ms,
      expected_duration_ms: expectedDurationMs,
      actual_onset_ms: actualOnsetMs,
      actual_release_ms: actualReleaseMs,
      actual_duration_ms: actualDurationMs,
      timing_offset_ms: timingOffsetMs,
      timing_rating: timingRating,
      gate_ratio: gateRatio,
      expected_gate_range: expectedGateRange,
      articulations,
      articulation_passed: articulationPassed,
      expected_dynamic_level: ev.expected_dynamic.level,
      expected_dynamic_norm: ev.expected_dynamic.norm,
      expected_ramp: ev.expected_dynamic.ramp,
      actual_velocity_norm: actualVelocityNorm,
      dynamics_passed: dynamicsPassed,
      visual_status: computeVisualStatus(timingRating, articulationPassed, dynamicsPassed),
      errors,
      ...(note ? { note } : {}),
    };

    judgmentIndexByEventIdx.set(eventIdx, judgments.length);
    judgments.push(judgment);
  }

  // Step 5: Evaluate contiguous crescendo / diminuendo ramp segments using
  // linear regression slope of actual_velocity_norm.
  if (config.evaluateDynamics) {
    let segStart = 0;
    while (segStart < gradableEvents.length) {
      const ramp = gradableEvents[segStart].expected_dynamic.ramp;
      if (ramp !== 'cresc' && ramp !== 'dim') {
        segStart++;
        continue;
      }

      let segEnd = segStart + 1;
      while (
        segEnd < gradableEvents.length &&
        gradableEvents[segEnd].expected_dynamic.ramp === ramp
      ) {
        segEnd++;
      }

      const matchedInSegment: { j: EventJudgment; ev: ScoreEvent }[] = [];
      for (let idx = segStart; idx < segEnd; idx++) {
        const jIdx = judgmentIndexByEventIdx.get(idx);
        if (jIdx === undefined) continue;
        const j = judgments[jIdx];
        if (j.timing_rating !== 'miss' && j.actual_velocity_norm !== null) {
          matchedInSegment.push({ j, ev: gradableEvents[idx] });
        }
      }

      if (matchedInSegment.length >= 2) {
        const velocities = matchedInSegment.map((item) => item.j.actual_velocity_norm as number);
        const slopeTotal = linearRegressionTotalDelta(velocities);
        const rampPassed =
          ramp === 'cresc' ? slopeTotal > RAMP_MIN_DELTA : slopeTotal < -RAMP_MIN_DELTA;

        if (!rampPassed) {
          const msg =
            ramp === 'cresc'
              ? `Crescendo insuficiente (Δ=${slopeTotal.toFixed(3)} <= ${RAMP_MIN_DELTA.toFixed(2)})`
              : `Diminuendo insuficiente (Δ=${slopeTotal.toFixed(3)} >= -${RAMP_MIN_DELTA.toFixed(2)})`;
          for (const { j } of matchedInSegment) {
            j.dynamics_passed = false;
            pushUniqueError(j.errors, 'dynamics');
            j.note = appendNote(j.note, msg);
            j.visual_status = computeVisualStatus(
              j.timing_rating,
              j.articulation_passed,
              j.dynamics_passed,
            );
          }
        }
      } else if (matchedInSegment.length === 1) {
        const { j, ev } = matchedInSegment[0];
        const v = j.actual_velocity_norm as number;
        const level = ev.expected_dynamic.level;
        const hasOverride =
          level === 'sfz' ||
          level === 'fp' ||
          ev.articulations.includes('marcato') ||
          ev.articulations.includes('accent');
        if (!hasOverride && Math.abs(v - ev.expected_dynamic.norm) > DYNAMIC_BASE_TOLERANCE) {
          j.dynamics_passed = false;
          pushUniqueError(j.errors, 'dynamics');
          j.note = appendNote(
            j.note,
            `Dinámica ${level} (${ev.expected_dynamic.norm.toFixed(2)}) fuera de banda ±${DYNAMIC_BASE_TOLERANCE.toFixed(2)}`,
          );
          j.visual_status = computeVisualStatus(
            j.timing_rating,
            j.articulation_passed,
            j.dynamics_passed,
          );
        }
      }

      segStart = segEnd;
    }
  }

  // Step 6: Aggregate pedagogical statistics and per-measure breakdown.
  let hitEvents = 0;
  let missedEvents = 0;
  let perfectEvents = 0;
  let goodEvents = 0;
  let acceptableEvents = 0;
  const offsets: number[] = [];

  const errorCounts: Record<ErrorCategory, number> = {
    timing: 0,
    articulation_duration: 0,
    dynamics: 0,
    ghost_note: ghostNotes.length,
  };

  for (const j of judgments) {
    if (j.timing_rating === 'miss') {
      missedEvents++;
    } else {
      hitEvents++;
      if (j.timing_offset_ms !== null) offsets.push(j.timing_offset_ms);
      if (j.timing_rating === 'perfect') perfectEvents++;
      else if (j.timing_rating === 'good') goodEvents++;
      else if (j.timing_rating === 'acceptable') acceptableEvents++;
    }

    for (const err of j.errors) {
      if (err !== 'ghost_note') {
        errorCounts[err]++;
      }
    }
  }

  const meanOffsetMs =
    offsets.length > 0
      ? round2(offsets.reduce((acc, v) => acc + v, 0) / offsets.length)
      : 0;

  let varianceSum = 0;
  for (const offset of offsets) {
    const d = offset - meanOffsetMs;
    varianceSum += d * d;
  }
  const stdDevMs = offsets.length > 0 ? round2(Math.sqrt(varianceSum / offsets.length)) : 0;

  const tendency: PedagogicalReport['tendency'] =
    meanOffsetMs < -TENDENCY_THRESHOLD_MS
      ? 'rushing'
      : meanOffsetMs > TENDENCY_THRESHOLD_MS
        ? 'dragging'
        : 'balanced';

  const measureMap = new Map<
    number,
    {
      measure: number;
      unrolled_measure: number;
      total_events: number;
      hit_events: number;
      perfect_events: number;
      offsets: number[];
      ghost_notes: number;
    }
  >();

  for (const j of judgments) {
    let entry = measureMap.get(j.unrolled_measure);
    if (!entry) {
      entry = {
        measure: j.measure,
        unrolled_measure: j.unrolled_measure,
        total_events: 0,
        hit_events: 0,
        perfect_events: 0,
        offsets: [],
        ghost_notes: 0,
      };
      measureMap.set(j.unrolled_measure, entry);
    }
    entry.total_events++;
    if (j.timing_rating !== 'miss') {
      entry.hit_events++;
      if (j.timing_offset_ms !== null) entry.offsets.push(j.timing_offset_ms);
    }
    if (j.timing_rating === 'perfect') {
      entry.perfect_events++;
    }
  }

  for (const g of ghostNotes) {
    let entry = measureMap.get(g.measure);
    if (!entry) {
      const restRef = restEvents.find((r) => r.unrolled_measure === g.measure);
      entry = {
        measure: restRef ? restRef.measure : g.measure,
        unrolled_measure: g.measure,
        total_events: 0,
        hit_events: 0,
        perfect_events: 0,
        offsets: [],
        ghost_notes: 0,
      };
      measureMap.set(g.measure, entry);
    }
    entry.ghost_notes++;
  }

  const measureBreakdown: MeasureAccuracy[] = Array.from(measureMap.values())
    .sort((a, b) => a.unrolled_measure - b.unrolled_measure)
    .map((m) => ({
      measure: m.measure,
      unrolled_measure: m.unrolled_measure,
      total_events: m.total_events,
      hit_events: m.hit_events,
      perfect_events: m.perfect_events,
      accuracy_pct:
        m.total_events > 0 ? round2((m.perfect_events / m.total_events) * 100) : 0,
      mean_offset_ms:
        m.offsets.length > 0
          ? round2(m.offsets.reduce((acc, v) => acc + v, 0) / m.offsets.length)
          : 0,
      ghost_notes: m.ghost_notes,
    }));

  const report: PedagogicalReport = {
    profile: config.profile,
    evaluate_dynamics: config.evaluateDynamics,
    total_events: judgments.length,
    hit_events: hitEvents,
    missed_events: missedEvents,
    perfect_events: perfectEvents,
    good_events: goodEvents,
    acceptable_events: acceptableEvents,
    total_score: computeTotalScore(judgments, ghostNotes.length, config.evaluateDynamics),
    mean_offset_ms: meanOffsetMs,
    std_dev_ms: stdDevMs,
    tendency,
    measure_breakdown: measureBreakdown,
    error_counts: errorCounts,
    events: judgments,
    ghost_notes: ghostNotes,
  };

  return { report, onsetToEventId };
}

export function evaluatePerformance(
  score: ScoreIR,
  inputs: UserInputEvent[],
  config: JudgeConfig,
): PedagogicalReport {
  return evaluateInternal(score, inputs, config).report;
}

export function createLiveJudge(score: ScoreIR, config: JudgeConfig): LiveJudge {
  let buffer: UserInputEvent[] = [];
  let clockMs = Number.NEGATIVE_INFINITY;
  let lastMatchedCount = 0;
  let lastJudgmentCount = 0;

  function buildUpdate(targetEventId: string | null): LiveJudgeUpdate {
    const { report } = evaluateInternal(score, buffer, config, clockMs);
    const judgments = report.events;
    let latestJudgment: EventJudgment | null = null;

    if (targetEventId !== null) {
      latestJudgment = judgments.find((j) => j.event_id === targetEventId) ?? null;
    } else if (judgments.length > lastJudgmentCount) {
      latestJudgment = judgments[judgments.length - 1] ?? null;
    } else if (judgments.length > 0 && report.hit_events > lastMatchedCount) {
      const hitList = judgments.filter((j) => j.timing_rating !== 'miss');
      latestJudgment = hitList[hitList.length - 1] ?? null;
    }

    lastJudgmentCount = judgments.length;
    lastMatchedCount = report.hit_events;

    return {
      judgments,
      ghost_notes: report.ghost_notes,
      latest_judgment: latestJudgment,
    };
  }

  return {
    pushInput(input: UserInputEvent): LiveJudgeUpdate {
      const inputIdx = buffer.length;
      buffer.push(input);
      if (input.timestamp_ms > clockMs) {
        clockMs = input.timestamp_ms;
      }

      const { report, onsetToEventId } = evaluateInternal(score, buffer, config, clockMs);
      let targetEventId: string | null = null;
      if (input.type === 'onset') {
        targetEventId = onsetToEventId.get(inputIdx) ?? null;
      } else {
        // For a release, find the judgment whose actual_release_ms matches this input.
        const released = report.events.find(
          (j) =>
            j.actual_release_ms === input.timestamp_ms &&
            j.timing_rating !== 'miss',
        );
        targetEventId = released ? released.event_id : null;
      }

      const latestJudgment =
        targetEventId !== null
          ? report.events.find((j) => j.event_id === targetEventId) ?? null
          : null;

      lastJudgmentCount = report.events.length;
      lastMatchedCount = report.hit_events;

      return {
        judgments: report.events,
        ghost_notes: report.ghost_notes,
        latest_judgment: latestJudgment,
      };
    },

    advanceClock(nowMs: number): LiveJudgeUpdate {
      if (nowMs > clockMs) {
        clockMs = nowMs;
      }
      return buildUpdate(null);
    },

    finalize(): PedagogicalReport {
      return evaluateInternal(score, buffer, config).report;
    },

    reset(): void {
      buffer = [];
      clockMs = Number.NEGATIVE_INFINITY;
      lastMatchedCount = 0;
      lastJudgmentCount = 0;
    },
  };
}
