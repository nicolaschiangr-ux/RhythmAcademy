import type {
  ArticulationType,
  Rational,
  ScoreEvent,
  ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  ACCENT_MULTIPLIER,
  ARTICULATION_SPECS,
  DIAGNOSTIC_CONSTANT_BIAS_MS,
  DIAGNOSTIC_HIGH_SD_MS,
  DIAGNOSTIC_STABLE_SD_MS,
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
  OMITTED_FIGURE_MIN_RUN,
  PITCH_ACCEPTABLE_CENTS_DEFAULT,
  PITCH_PENALTY,
  PITCH_PERFECT_CENTS_DEFAULT,
  PITCH_SEMITONE_YELLOW_MAX_CENTS,
  PITCH_YELLOW_MAX_CENTS,
  PROFILE_WINDOWS,
  RAMP_MIN_DELTA,
  SFZ_FP_MIN_VELOCITY,
  STRUCTURAL_COMPRESS_RATIO,
  STRUCTURAL_MIN_DELTA_MULTIPLIER,
  STRUCTURAL_STRETCH_RATIO,
  TENDENCY_THRESHOLD_MS,
  TREMOLO_MIN_ATTACKS,
  VOICE_LABELS,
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
  PitchSummary,
  StructuralError,
  StructuralErrorType,
  TimingRating,
  TimingWindow,
  UserInputEvent,
  VisualFeedbackStatus,
  VoiceBreakdown,
  WaitStepOptions,
  WaitStepResult,
} from './types';

interface IndexedInput {
  index: number;
  event: UserInputEvent;
}

interface InternalEvaluation {
  report: PedagogicalReport;
  onsetToEventId: Map<number, string>;
}

interface PitchEvaluation {
  pitchPassed: boolean;
  pitchStatus: VisualFeedbackStatus;
  actualMidi: number | null;
  centsOff: number | null;
  note?: string;
}

interface VoiceTrackResult {
  judgments: EventJudgment[];
  ghostNotes: GhostNoteEvent[];
  onsetToEventId: Map<number, string>;
  restEvents: ScoreEvent[];
  pitchStatusByEventId: Map<string, VisualFeedbackStatus>;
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

function normalizeVoice(voice: string | undefined): string {
  return voice && voice.length > 0 ? voice : '1';
}

function getVoiceLabel(voice: string): string {
  return VOICE_LABELS[voice] ?? `Voz ${voice}`;
}

function pushUniqueError(errors: ErrorCategory[], category: ErrorCategory): void {
  if (!errors.includes(category)) {
    errors.push(category);
  }
}

function appendNote(existing: string | undefined, message: string): string {
  return existing ? `${existing}; ${message}` : message;
}

function computeMeanAndStdDev(values: number[]): { mean: number; stdDev: number } {
  if (values.length === 0) {
    return { mean: 0, stdDev: 0 };
  }
  const mean = round2(values.reduce((acc, v) => acc + v, 0) / values.length);
  let varianceSum = 0;
  for (const v of values) {
    const d = v - mean;
    varianceSum += d * d;
  }
  const stdDev = round2(Math.sqrt(varianceSum / values.length));
  return { mean, stdDev };
}

function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

function extractPitchMeasurement(
  input: UserInputEvent,
  expectedMidi: number,
  octaveAgnostic = false,
): { actualMidi: number | null; centsOff: number | null } {
  if (input.pitch_hz !== undefined && Number.isFinite(input.pitch_hz) && input.pitch_hz > 0) {
    const floatMidi = 69 + 12 * Math.log2(input.pitch_hz / 440);
    const rawDiff = floatMidi - expectedMidi;
    const adjustedDiff = octaveAgnostic
      ? rawDiff - Math.round(rawDiff / 12) * 12
      : rawDiff;
    return {
      actualMidi: Math.round(floatMidi),
      centsOff: round2(adjustedDiff * 100),
    };
  }

  if (input.midi_note !== undefined && Number.isFinite(input.midi_note)) {
    const actualMidi = Math.round(input.midi_note);
    const extraCents =
      input.pitch_cents_off !== undefined && Number.isFinite(input.pitch_cents_off)
        ? input.pitch_cents_off
        : 0;
    const floatMidi = actualMidi + extraCents / 100;
    const rawDiff = floatMidi - expectedMidi;
    const adjustedDiff = octaveAgnostic
      ? rawDiff - Math.round(rawDiff / 12) * 12
      : rawDiff;
    return {
      actualMidi,
      centsOff: round2(adjustedDiff * 100),
    };
  }

  return { actualMidi: null, centsOff: null };
}

function evaluateEventPitch(
  expectedMidi: number,
  input: UserInputEvent,
  config: JudgeConfig,
): PitchEvaluation {
  const perfectCents = config.pitchPerfectCents ?? PITCH_PERFECT_CENTS_DEFAULT;
  const acceptableCents = config.pitchAcceptableCents ?? PITCH_ACCEPTABLE_CENTS_DEFAULT;
  const octaveAgnostic = Boolean(config.octaveAgnostic);
  const { actualMidi, centsOff } = extractPitchMeasurement(input, expectedMidi, octaveAgnostic);

  if (actualMidi === null || centsOff === null) {
    return {
      pitchPassed: false,
      pitchStatus: 'red',
      actualMidi: null,
      centsOff: null,
      note: `Altura no detectada (esperado MIDI ${expectedMidi})`,
    };
  }

  const effectiveExpectedMidi = octaveAgnostic
    ? expectedMidi + Math.round((actualMidi - expectedMidi) / 12) * 12
    : expectedMidi;
  const absCents = Math.abs(centsOff);
  const absSemitones = Math.abs(actualMidi - effectiveExpectedMidi);

  if (actualMidi === effectiveExpectedMidi && absCents <= perfectCents) {
    return {
      pitchPassed: true,
      pitchStatus: 'green',
      actualMidi,
      centsOff,
    };
  }

  if (absCents <= acceptableCents) {
    return {
      pitchPassed: true,
      pitchStatus: absCents <= perfectCents ? 'green' : 'yellow',
      actualMidi,
      centsOff,
    };
  }

  // Pitch failed beyond acceptable tolerance
  const isDiscreteWrongNote =
    input.pitch_hz === undefined &&
    input.midi_note !== undefined &&
    actualMidi !== effectiveExpectedMidi;

  let pitchStatus: VisualFeedbackStatus;
  if (isDiscreteWrongNote) {
    pitchStatus = 'red';
  } else if (
    (absSemitones === 0 && absCents <= PITCH_YELLOW_MAX_CENTS) ||
    (absSemitones <= 1 && absCents <= PITCH_SEMITONE_YELLOW_MAX_CENTS)
  ) {
    pitchStatus = 'yellow';
  } else {
    pitchStatus = 'red';
  }

  const sign = centsOff > 0 ? '+' : '';
  return {
    pitchPassed: false,
    pitchStatus,
    actualMidi,
    centsOff,
    note: `Altura incorrecta (esperado MIDI ${expectedMidi}, recibido MIDI ${actualMidi}, ${sign}${centsOff} cents)`,
  };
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
  const minTs =
    excludeBeforeTs !== undefined
      ? Math.max(onset.event.timestamp_ms, excludeBeforeTs)
      : onset.event.timestamp_ms;

  // Prefer exact MIDI note match when available (handles polyphonic/overlapping legato).
  // For monophonic microphone streams, a release carries the stabilized median pitch
  // `[onset + 40 ms, release - 20 ms]`, which may differ from a scooped attack estimate.
  const isMicOnset = onset.event.source === 'microphone';
  if (onsetMidi !== undefined && !isMicOnset) {
    for (const rel of releases) {
      if (consumedReleases.has(rel.index)) continue;
      if (rel.event.timestamp_ms < minTs) continue;
      if (rel.event.midi_note === onsetMidi) {
        return rel;
      }
    }
  }

  // Fallback for keyboard/microphone (or releases without midi_note).
  const candidates: IndexedInput[] = [];
  for (const rel of releases) {
    if (consumedReleases.has(rel.index)) continue;
    if (rel.event.timestamp_ms < minTs) continue;
    if (
      !isMicOnset &&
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
  pitchStatus: VisualFeedbackStatus = 'green',
): VisualFeedbackStatus {
  if (timingRating === 'miss' || pitchStatus === 'red') return 'red';
  if (
    timingRating === 'perfect' &&
    articulationPassed &&
    dynamicsPassed &&
    pitchStatus === 'green'
  ) {
    return 'green';
  }
  return 'yellow';
}

function computeScoreFromJudgments(
  judgments: EventJudgment[],
  ghostCount: number,
  evaluateDynamics: boolean,
  evaluatePitch: boolean,
  ratingSelector: (j: EventJudgment) => TimingRating,
): number {
  if (judgments.length === 0) {
    return round2(Math.max(0, 100 - ghostCount * GHOST_NOTE_PENALTY));
  }

  let creditSum = 0;
  for (const j of judgments) {
    const rating = ratingSelector(j);
    let credit = 0;
    if (rating === 'perfect') credit = 1.0;
    else if (rating === 'good') credit = 0.85;
    else if (rating === 'acceptable') credit = 0.65;
    else credit = 0;

    if (j.timing_rating !== 'miss') {
      if (!j.articulation_passed) credit -= 0.2;
      if (evaluateDynamics && !j.dynamics_passed) credit -= 0.15;
      if (evaluatePitch && j.pitch_passed === false) credit -= PITCH_PENALTY;
    }

    creditSum += Math.max(0, credit);
  }

  const rawScore = (creditSum / judgments.length) * 100 - ghostCount * GHOST_NOTE_PENALTY;
  return round2(Math.max(0, Math.min(100, rawScore)));
}

function evaluateVoiceTrack(
  score: ScoreIR,
  gradableEvents: ScoreEvent[],
  restEvents: ScoreEvent[],
  indexedInputs: IndexedInput[],
  config: JudgeConfig,
  liveCutoffMs?: number,
): VoiceTrackResult {
  const window = PROFILE_WINDOWS[config.profile];
  const evaluatePitch = Boolean(config.evaluatePitch);

  const onsets = indexedInputs.filter((item) => item.event.type === 'onset');
  const releases = indexedInputs.filter((item) => item.event.type === 'release');

  // Step 1: Match onsets to gradable events.
  // For simultaneous chords (multiple events sharing the same onset_rational),
  // prioritize exact `midi_note` match (and pitch-class match when `octaveAgnostic`)
  // before falling back to smallest absolute timing offset.
  const octaveAgnostic = Boolean(config.octaveAgnostic);
  const onsetGroupCounts = new Map<string, number>();
  for (const ev of gradableEvents) {
    const k = rationalKey(ev.onset_rational);
    onsetGroupCounts.set(k, (onsetGroupCounts.get(k) ?? 0) + 1);
  }

  interface CandidatePair {
    eventIdx: number;
    onsetPos: number;
    pitchPriority: number;
    absOffset: number;
  }

  const candidates: CandidatePair[] = [];
  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    const isChordEvent = (onsetGroupCounts.get(rationalKey(ev.onset_rational)) ?? 0) >= 2;
    const minTs = ev.onset_ms - window.acceptable_ms;
    const maxTs = ev.onset_ms + window.acceptable_ms;

    for (let onsetPos = 0; onsetPos < onsets.length; onsetPos++) {
      const onsetEv = onsets[onsetPos].event;
      const ts = onsetEv.timestamp_ms;
      if (ts < minTs) continue;
      if (ts > maxTs) break;

      let pitchPriority = 0;
      if (isChordEvent && ev.pitch !== null) {
        if (onsetEv.midi_note !== undefined && Math.round(onsetEv.midi_note) === ev.pitch.midi) {
          pitchPriority = 0;
        } else if (
          octaveAgnostic &&
          onsetEv.midi_note !== undefined &&
          pitchClass(onsetEv.midi_note) === pitchClass(ev.pitch.midi)
        ) {
          pitchPriority = 1;
        } else {
          pitchPriority = 2;
        }
      }

      candidates.push({
        eventIdx,
        onsetPos,
        pitchPriority,
        absOffset: Math.abs(ts - ev.onset_ms),
      });
    }
  }

  candidates.sort(
    (a, b) =>
      a.pitchPriority - b.pitchPriority ||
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

  // Step 4: Build per-event judgments (timing, articulation/gate, dynamics, pitch).
  const judgments: EventJudgment[] = [];
  const judgmentIndexByEventIdx = new Map<number, number>();
  const pitchStatusByEventId = new Map<string, VisualFeedbackStatus>();

  for (let eventIdx = 0; eventIdx < gradableEvents.length; eventIdx++) {
    const ev = gradableEvents[eventIdx];
    const matchedOnset = matchedOnsetByEvent.get(eventIdx) ?? null;
    const voice = normalizeVoice(ev.voice);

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
    const expectedMidi = ev.pitch ? ev.pitch.midi : null;

    if (!matchedOnset) {
      const missedPitchPassed = evaluatePitch ? ev.pitch === null : true;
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
        centered_offset_ms: null,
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
        voice,
        pitch_passed: missedPitchPassed,
        expected_midi: expectedMidi,
        actual_midi: null,
        pitch_offset_cents: null,
      };
      pitchStatusByEventId.set(ev.id, 'red');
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

    // Melodic pitch evaluation
    let pitchPassed = true;
    let pitchStatus: VisualFeedbackStatus = 'green';
    let actualMidi: number | null = null;
    let pitchOffsetCents: number | null = null;

    if (evaluatePitch && expectedMidi !== null) {
      const pitchSourceEvent =
        matchedOnset.event.source === 'microphone' &&
        matchedRelease !== null &&
        matchedRelease.event.pitch_hz !== undefined
          ? matchedRelease.event
          : matchedOnset.event;
      const pitchEval = evaluateEventPitch(expectedMidi, pitchSourceEvent, config);
      pitchPassed = pitchEval.pitchPassed;
      pitchStatus = pitchEval.pitchStatus;
      actualMidi = pitchEval.actualMidi;
      pitchOffsetCents = pitchEval.centsOff;
      if (!pitchPassed) {
        pushUniqueError(errors, 'pitch');
        if (pitchEval.note) {
          note = appendNote(note, pitchEval.note);
        }
      }
    }

    pitchStatusByEventId.set(ev.id, pitchStatus);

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
      centered_offset_ms: null,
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
      visual_status: computeVisualStatus(
        timingRating,
        articulationPassed,
        dynamicsPassed,
        pitchStatus,
      ),
      errors,
      ...(note ? { note } : {}),
      voice,
      pitch_passed: pitchPassed,
      expected_midi: expectedMidi,
      actual_midi: actualMidi,
      pitch_offset_cents: pitchOffsetCents,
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
              pitchStatusByEventId.get(j.event_id) ?? 'green',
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
            pitchStatusByEventId.get(j.event_id) ?? 'green',
          );
        }
      }

      segStart = segEnd;
    }
  }

  return { judgments, ghostNotes, onsetToEventId, restEvents, pitchStatusByEventId };
}

function hasRestBetween(
  prev: EventJudgment,
  curr: EventJudgment,
  rests: ScoreEvent[],
): boolean {
  for (const rest of rests) {
    if (rest.onset_ms >= prev.expected_release_ms - 1 && rest.release_ms <= curr.expected_onset_ms + 1) {
      return true;
    }
    if (rest.onset_ms < curr.expected_onset_ms - 1 && rest.release_ms > prev.expected_release_ms + 1) {
      return true;
    }
  }
  return false;
}

function detectStructuralErrors(
  judgments: EventJudgment[],
  restEvents: ScoreEvent[],
  window: TimingWindow,
  twoHandMode: boolean,
): StructuralError[] {
  const errors: StructuralError[] = [];
  const minDeltaMs = window.good_ms * STRUCTURAL_MIN_DELTA_MULTIPLIER;

  // Group judgments and rests by voice when in two-hand mode (or all together in '1').
  const byVoice = new Map<string, EventJudgment[]>();
  const restsByVoice = new Map<string, ScoreEvent[]>();

  for (const j of judgments) {
    const v = twoHandMode ? normalizeVoice(j.voice) : '1';
    const list = byVoice.get(v);
    if (list) list.push(j);
    else byVoice.set(v, [j]);
  }

  for (const r of restEvents) {
    const v = twoHandMode ? normalizeVoice(r.voice) : '1';
    const list = restsByVoice.get(v);
    if (list) list.push(r);
    else restsByVoice.set(v, [r]);
  }

  for (const [voice, voiceJudgments] of byVoice.entries()) {
    const sorted = [...voiceJudgments].sort(
      (a, b) => a.expected_onset_ms - b.expected_onset_ms,
    );
    const voiceRests = restsByVoice.get(voice) ?? [];

    // 1. Consecutive matched IOI ratios (stretch / compression / rushed rest)
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev.timing_rating === 'miss' || curr.timing_rating === 'miss') continue;
      if (prev.actual_onset_ms === null || curr.actual_onset_ms === null) continue;

      const expectedIoi = curr.expected_onset_ms - prev.expected_onset_ms;
      if (expectedIoi <= 0) continue;

      const actualIoi = curr.actual_onset_ms - prev.actual_onset_ms;
      const ratio = actualIoi / expectedIoi;
      const deltaMs = Math.abs(actualIoi - expectedIoi);

      if (deltaMs <= minDeltaMs) continue;

      if (ratio >= STRUCTURAL_STRETCH_RATIO) {
        errors.push({
          type: 'subdivision_stretched',
          measure: curr.measure,
          unrolled_measure: curr.unrolled_measure,
          event_id: curr.event_id,
          expected_ioi_ms: round2(expectedIoi),
          actual_ioi_ms: round2(actualIoi),
          ratio: round2(ratio),
          description: `Subdivisión alargada en compás ${curr.measure} (esperado ${round2(expectedIoi)} ms, tocado ${round2(actualIoi)} ms, razón ${round2(ratio)}x).`,
        });
      } else if (ratio <= STRUCTURAL_COMPRESS_RATIO) {
        const rushedRest = hasRestBetween(prev, curr, voiceRests);
        const type: StructuralErrorType = rushedRest ? 'rushed_rest' : 'subdivision_compressed';
        errors.push({
          type,
          measure: curr.measure,
          unrolled_measure: curr.unrolled_measure,
          event_id: curr.event_id,
          expected_ioi_ms: round2(expectedIoi),
          actual_ioi_ms: round2(actualIoi),
          ratio: round2(ratio),
          description: rushedRest
            ? `Silencio precipitado antes del compás ${curr.measure} (esperado ${round2(expectedIoi)} ms, tocado ${round2(actualIoi)} ms, razón ${round2(ratio)}x).`
            : `Subdivisión comprimida en compás ${curr.measure} (esperado ${round2(expectedIoi)} ms, tocado ${round2(actualIoi)} ms, razón ${round2(ratio)}x).`,
        });
      }
    }

    // 2. Consecutive omitted figures (>= 2 consecutive missed notes)
    let runStart = 0;
    while (runStart < sorted.length) {
      if (sorted[runStart].timing_rating !== 'miss') {
        runStart++;
        continue;
      }

      let runEnd = runStart + 1;
      while (runEnd < sorted.length && sorted[runEnd].timing_rating === 'miss') {
        runEnd++;
      }

      const runLen = runEnd - runStart;
      if (runLen >= OMITTED_FIGURE_MIN_RUN) {
        const first = sorted[runStart];
        const last = sorted[runEnd - 1];
        const expectedSpan = round2(Math.max(0, last.expected_release_ms - first.expected_onset_ms));
        errors.push({
          type: 'omitted_figure',
          measure: first.measure,
          unrolled_measure: first.unrolled_measure,
          event_id: first.event_id,
          expected_ioi_ms: expectedSpan,
          actual_ioi_ms: 0,
          ratio: 0,
          description: `Figura omitida: ${runLen} notas consecutivas sin ejecutar desde el compás ${first.measure}.`,
        });
      }

      runStart = runEnd;
    }
  }

  errors.sort((a, b) => a.unrolled_measure - b.unrolled_measure || a.measure - b.measure);
  return errors;
}

const STRUCTURAL_TYPE_LABELS: Record<StructuralErrorType, string> = {
  subdivision_stretched: 'subdivisión alargada',
  subdivision_compressed: 'subdivisión comprimida',
  rushed_rest: 'silencio precipitado',
  omitted_figure: 'figura omitida',
};

function buildDiagnosticSummary(
  totalEvents: number,
  hitEvents: number,
  meanOffsetMs: number,
  stdDevMs: number,
  structuralErrors: StructuralError[],
  pitchSummary: PitchSummary | null,
): string {
  if (totalEvents === 0) {
    return 'No hay eventos evaluables en el fragmento seleccionado.';
  }

  if (hitEvents === 0) {
    return 'No se registraron ataques coincidentes. Revisa la conexión de entrada, la calibración o reduce el tempo antes de reintentar.';
  }

  const parts: string[] = [];

  if (structuralErrors.length > 0) {
    const details = Array.from(
      new Set(
        structuralErrors.map(
          (e) => `${STRUCTURAL_TYPE_LABELS[e.type]} en compás ${e.measure}`,
        ),
      ),
    );
    parts.push(
      `Se detectaron errores estructurales de lectura: ${details.join(', ')}. Practica esas figuras contando la subdivisión lentamente con metrónomo.`,
    );
    if (stdDevMs > DIAGNOSTIC_HIGH_SD_MS) {
      parts.push(
        `Además, la dispersión es alta (DE ${stdDevMs.toFixed(1)} ms); activa la subdivisión audible y baja la velocidad.`,
      );
    }
  } else if (
    stdDevMs <= DIAGNOSTIC_STABLE_SD_MS &&
    Math.abs(meanOffsetMs) >= DIAGNOSTIC_CONSTANT_BIAS_MS
  ) {
    const sign = meanOffsetMs > 0 ? '+' : '';
    const biasDesc = meanOffsetMs < 0 ? 'anticipación' : 'retraso';
    const advice =
      meanOffsetMs < 0
        ? 'retrasar ligeramente la lectura'
        : 'anticipar ligeramente la lectura';
    parts.push(
      `Pulso interno estable (DE ${stdDevMs.toFixed(1)} ms) con sesgo constante de ${biasDesc} (${sign}${meanOffsetMs.toFixed(1)} ms) y sin errores estructurales. Revisa la calibración de latencia o intenta ${advice}.`,
    );
  } else if (stdDevMs > DIAGNOSTIC_HIGH_SD_MS) {
    parts.push(
      `Dispersión alta en el pulso (DE ${stdDevMs.toFixed(1)} ms). Sugerimos activar la subdivisión audible y bajar la velocidad para afianzar el tempo interno.`,
    );
  } else {
    const sign = meanOffsetMs > 0 ? '+' : '';
    parts.push(
      `Ejecución equilibrada y sólida (media ${sign}${meanOffsetMs.toFixed(1)} ms, DE ${stdDevMs.toFixed(1)} ms).`,
    );
  }

  if (
    pitchSummary !== null &&
    pitchSummary.evaluated_events > 0 &&
    pitchSummary.pitch_accuracy_pct < 100
  ) {
    parts.push(
      `Precisión melódica: ${pitchSummary.pitch_accuracy_pct.toFixed(1)}% (error absoluto medio ${pitchSummary.abs_cents_error.toFixed(0)} cents).`,
    );
  }

  return parts.join(' ');
}

function buildPitchSummary(
  judgments: EventJudgment[],
  evaluatePitch: boolean,
): PitchSummary | null {
  if (!evaluatePitch) {
    return null;
  }

  const evaluated = judgments.filter(
    (j) => j.timing_rating !== 'miss' && j.expected_midi !== null && j.expected_midi !== undefined,
  );
  const evaluatedCount = evaluated.length;
  const hitCount = evaluated.filter((j) => j.pitch_passed === true).length;
  const centsValues = evaluated
    .map((j) => j.pitch_offset_cents)
    .filter((c): c is number => c !== null && c !== undefined);

  const meanCentsError =
    centsValues.length > 0
      ? round2(centsValues.reduce((acc, v) => acc + v, 0) / centsValues.length)
      : 0;
  const absCentsError =
    centsValues.length > 0
      ? round2(centsValues.reduce((acc, v) => acc + Math.abs(v), 0) / centsValues.length)
      : 0;

  return {
    evaluated_events: evaluatedCount,
    pitch_hit_events: hitCount,
    pitch_accuracy_pct:
      evaluatedCount > 0 ? round2((hitCount / evaluatedCount) * 100) : 0,
    mean_cents_error: meanCentsError,
    abs_cents_error: absCentsError,
  };
}

function buildVoiceBreakdown(
  voiceKeys: string[],
  judgmentsByVoice: Map<string, EventJudgment[]>,
  ghostCountByVoice: Map<string, number>,
  evaluateDynamics: boolean,
  evaluatePitch: boolean,
): Record<string, VoiceBreakdown> {
  const breakdown: Record<string, VoiceBreakdown> = {};

  for (const voice of voiceKeys) {
    const voiceJudgments = judgmentsByVoice.get(voice) ?? [];
    const voiceGhosts = ghostCountByVoice.get(voice) ?? 0;
    const hitEvents = voiceJudgments.filter((j) => j.timing_rating !== 'miss').length;
    const perfectEvents = voiceJudgments.filter((j) => j.timing_rating === 'perfect').length;
    const offsets = voiceJudgments
      .filter((j) => j.timing_rating !== 'miss' && j.timing_offset_ms !== null)
      .map((j) => j.timing_offset_ms as number);
    const { mean, stdDev } = computeMeanAndStdDev(offsets);

    breakdown[voice] = {
      voice,
      label: getVoiceLabel(voice),
      total_events: voiceJudgments.length,
      hit_events: hitEvents,
      perfect_events: perfectEvents,
      accuracy_pct:
        voiceJudgments.length > 0
          ? round2((perfectEvents / voiceJudgments.length) * 100)
          : 0,
      mean_offset_ms: mean,
      std_dev_ms: stdDev,
      score: computeScoreFromJudgments(
        voiceJudgments,
        voiceGhosts,
        evaluateDynamics,
        evaluatePitch,
        (j) => j.timing_rating,
      ),
    };
  }

  return breakdown;
}

function evaluateInternal(
  score: ScoreIR,
  inputs: UserInputEvent[],
  config: JudgeConfig,
  liveCutoffMs?: number,
): InternalEvaluation {
  const window = PROFILE_WINDOWS[config.profile];
  const evaluatePitch = Boolean(config.evaluatePitch);
  const twoHandMode = Boolean(config.twoHandMode);
  const filteredEvents = filterScoreEventsByLoop(score.events, config);

  // Deterministic sort by timestamp_ms, preserving original order on ties.
  const indexed: IndexedInput[] = inputs
    .map((event, index) => ({ index, event }))
    .sort((a, b) => a.event.timestamp_ms - b.event.timestamp_ms || a.index - b.index);

  let judgments: EventJudgment[] = [];
  let ghostNotes: GhostNoteEvent[] = [];
  let restEvents: ScoreEvent[] = [];
  const onsetToEventId = new Map<number, string>();
  const judgmentsByVoice = new Map<string, EventJudgment[]>();
  const ghostCountByVoice = new Map<string, number>();
  let voiceKeys: string[];

  if (twoHandMode) {
    const voiceSet = new Set<string>();
    for (const ev of filteredEvents) {
      if (!ev.is_rest) {
        voiceSet.add(normalizeVoice(ev.voice));
      }
    }
    if (voiceSet.size === 0) {
      voiceSet.add('1');
    }
    voiceKeys = Array.from(voiceSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    // Also evaluate ghost notes belonging to voices not present in filteredEvents.
    const extraInputVoices = new Set<string>();
    for (const item of indexed) {
      const v = normalizeVoice(item.event.voice);
      if (!voiceSet.has(v)) {
        extraInputVoices.add(v);
      }
    }

    const allRestEvents = filteredEvents.filter((ev) => ev.is_rest);
    restEvents = allRestEvents;

    for (const voice of voiceKeys) {
      const voiceScoreEvents = filteredEvents.filter((ev) => normalizeVoice(ev.voice) === voice);
      const separated = separateEvents(voiceScoreEvents);
      const voiceInputs = indexed.filter((item) => normalizeVoice(item.event.voice) === voice);
      const result = evaluateVoiceTrack(
        score,
        separated.gradableEvents,
        separated.restEvents,
        voiceInputs,
        config,
        liveCutoffMs,
      );

      judgments.push(...result.judgments);
      ghostNotes.push(...result.ghostNotes);
      judgmentsByVoice.set(voice, result.judgments);
      ghostCountByVoice.set(voice, result.ghostNotes.length);
      for (const [k, v] of result.onsetToEventId.entries()) {
        onsetToEventId.set(k, v);
      }
    }

    for (const voice of extraInputVoices) {
      const voiceInputs = indexed.filter((item) => normalizeVoice(item.event.voice) === voice);
      const result = evaluateVoiceTrack(score, [], allRestEvents, voiceInputs, config, liveCutoffMs);
      ghostNotes.push(...result.ghostNotes);
      ghostCountByVoice.set(voice, result.ghostNotes.length);
    }

    // Merge judgments in chronological order across voices.
    judgments.sort(
      (a, b) =>
        a.expected_onset_ms - b.expected_onset_ms ||
        normalizeVoice(a.voice).localeCompare(normalizeVoice(b.voice), undefined, {
          numeric: true,
        }) ||
        a.event_id.localeCompare(b.event_id),
    );
    ghostNotes.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
  } else {
    const separated = separateEvents(filteredEvents);
    restEvents = separated.restEvents;
    const result = evaluateVoiceTrack(
      score,
      separated.gradableEvents,
      separated.restEvents,
      indexed,
      config,
      liveCutoffMs,
    );
    judgments = result.judgments;
    ghostNotes = result.ghostNotes;
    for (const [k, v] of result.onsetToEventId.entries()) {
      onsetToEventId.set(k, v);
    }
    voiceKeys = ['1'];
    judgmentsByVoice.set('1', judgments);
    ghostCountByVoice.set('1', ghostNotes.length);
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
    pitch: 0,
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

  const { mean: meanOffsetMs, stdDev: stdDevMs } = computeMeanAndStdDev(offsets);

  // Populate centered_offset_ms on every matched judgment
  for (const j of judgments) {
    if (j.timing_rating !== 'miss' && j.timing_offset_ms !== null) {
      j.centered_offset_ms = round2(j.timing_offset_ms - meanOffsetMs);
    } else {
      j.centered_offset_ms = null;
    }
  }

  const totalScore = computeScoreFromJudgments(
    judgments,
    ghostNotes.length,
    config.evaluateDynamics,
    evaluatePitch,
    (j) => j.timing_rating,
  );

  const centeredScore = computeScoreFromJudgments(
    judgments,
    ghostNotes.length,
    config.evaluateDynamics,
    evaluatePitch,
    (j) => {
      if (j.timing_rating === 'miss' || j.centered_offset_ms == null) {
        return 'miss';
      }
      return rateTiming(Math.abs(j.centered_offset_ms), window);
    },
  );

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

  const structuralErrors = detectStructuralErrors(
    judgments,
    restEvents,
    window,
    twoHandMode,
  );
  const pitchSummary = buildPitchSummary(judgments, evaluatePitch);
  const voiceBreakdown = buildVoiceBreakdown(
    voiceKeys,
    judgmentsByVoice,
    ghostCountByVoice,
    config.evaluateDynamics,
    evaluatePitch,
  );
  const diagnosticSummary = buildDiagnosticSummary(
    judgments.length,
    hitEvents,
    meanOffsetMs,
    stdDevMs,
    structuralErrors,
    pitchSummary,
  );

  const report: PedagogicalReport = {
    profile: config.profile,
    evaluate_dynamics: config.evaluateDynamics,
    total_events: judgments.length,
    hit_events: hitEvents,
    missed_events: missedEvents,
    perfect_events: perfectEvents,
    good_events: goodEvents,
    acceptable_events: acceptableEvents,
    total_score: totalScore,
    mean_offset_ms: meanOffsetMs,
    std_dev_ms: stdDevMs,
    tendency,
    measure_breakdown: measureBreakdown,
    error_counts: errorCounts,
    events: judgments,
    ghost_notes: ghostNotes,
    centered_score: centeredScore,
    pure_consistency_sd_ms: stdDevMs,
    diagnostic_summary: diagnosticSummary,
    structural_errors: structuralErrors,
    voice_breakdown: voiceBreakdown,
    pitch_summary: pitchSummary,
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

export function evaluateWaitStep(
  expectedEvents: ScoreEvent | ScoreEvent[],
  input: UserInputEvent,
  options?: WaitStepOptions,
): WaitStepResult {
  const events = (Array.isArray(expectedEvents) ? expectedEvents : [expectedEvents]).filter(
    (ev) => !ev.is_rest,
  );

  if (events.length === 0) {
    return {
      passed: false,
      matched_event_id: null,
      reason: 'no_expected_event',
      pitch_offset_cents: null,
    };
  }

  if (input.type !== 'onset') {
    return {
      passed: false,
      matched_event_id: null,
      reason: 'not_onset',
      pitch_offset_cents: null,
    };
  }

  let candidates = events;
  if (options?.twoHandMode) {
    const inputVoice = normalizeVoice(input.voice);
    candidates = events.filter((ev) => normalizeVoice(ev.voice) === inputVoice);
    if (candidates.length === 0) {
      return {
        passed: false,
        matched_event_id: null,
        reason: 'wrong_voice',
        pitch_offset_cents: null,
      };
    }
  }

  if (options?.evaluatePitch) {
    const acceptableCents = options.pitchAcceptableCents ?? PITCH_ACCEPTABLE_CENTS_DEFAULT;
    const octaveAgnostic = Boolean(options.octaveAgnostic);
    let closestCents: number | null = null;
    let bestAbsCents = Number.POSITIVE_INFINITY;

    // Prefer exact MIDI match before pitch-class (octave-agnostic) fallback
    const orderedCandidates = [...candidates].sort((a, b) => {
      if (input.midi_note === undefined) return 0;
      const aExact = a.pitch?.midi === Math.round(input.midi_note) ? 0 : 1;
      const bExact = b.pitch?.midi === Math.round(input.midi_note) ? 0 : 1;
      return aExact - bExact;
    });

    for (const ev of orderedCandidates) {
      if (ev.pitch === null) {
        return {
          passed: true,
          matched_event_id: ev.id,
          reason: 'ok',
          pitch_offset_cents: null,
        };
      }

      const { actualMidi, centsOff } = extractPitchMeasurement(
        input,
        ev.pitch.midi,
        octaveAgnostic,
      );
      if (actualMidi === null || centsOff === null) {
        continue;
      }

      const absCents = Math.abs(centsOff);
      if (absCents < bestAbsCents) {
        bestAbsCents = absCents;
        closestCents = centsOff;
      }

      if (absCents <= acceptableCents) {
        return {
          passed: true,
          matched_event_id: ev.id,
          reason: 'ok',
          pitch_offset_cents: centsOff,
        };
      }
    }

    return {
      passed: false,
      matched_event_id: null,
      reason: 'wrong_pitch',
      pitch_offset_cents: closestCents,
    };
  }

  return {
    passed: true,
    matched_event_id: candidates[0].id,
    reason: 'ok',
    pitch_offset_cents: null,
  };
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
