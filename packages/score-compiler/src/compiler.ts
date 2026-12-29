import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { strFromU8, unzipSync } from 'fflate';
import { rAdd, rCmp, rEquals, rMake, rMul, rSub, rToFloat } from './rational';
import { beat_to_ms } from './tempo';
import type {
  AccentWeight,
  ArticulationType,
  CompileOptions,
  DynamicLevel,
  DynamicRamp,
  MeterEntry,
  NavigationMarker,
  NavigationMarkerType,
  PartMetadata,
  PitchInfo,
  Rational,
  RehearsalMark,
  ScoreEvent,
  ScoreIR,
  ScoreMetadata,
  TempoSegment,
  TransposeInfo,
} from './types';

const R_ZERO: Rational = [0, 1];
const R_ONE: Rational = [1, 1];
const DEFAULT_BPM = 120;

const NOTE_TYPE_TO_QUARTERS: Readonly<Record<string, Rational>> = {
  maxima: [32, 1],
  long: [16, 1],
  breve: [8, 1],
  whole: [4, 1],
  half: [2, 1],
  quarter: [1, 1],
  eighth: [1, 2],
  '16th': [1, 4],
  '32nd': [1, 8],
  '64th': [1, 16],
  '128th': [1, 32],
  '256th': [1, 64],
  '512th': [1, 128],
  '1024th': [1, 256],
};

const SEMITONE_BY_STEP: Readonly<Record<PitchInfo['step'], number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const DYNAMIC_NORM: Readonly<Record<DynamicLevel, number>> = {
  ppp: 0.12,
  pp: 0.24,
  p: 0.36,
  mp: 0.48,
  mf: 0.62,
  f: 0.76,
  ff: 0.88,
  fff: 0.96,
  fp: 0.76,
  sfz: 0.9,
};

const VALID_DYNAMIC_LEVELS: ReadonlySet<string> = new Set<string>([
  'ppp',
  'pp',
  'p',
  'mp',
  'mf',
  'f',
  'ff',
  'fff',
  'fp',
  'sfz',
]);

// --- DOM helpers (zero regex XML parsing) ---

function isElement(node: Node | null | undefined): node is Element {
  return node != null && node.nodeType === 1;
}

function directChildren(parent: Element, tagName?: string): Element[] {
  const out: Element[] = [];
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children.item(i);
    if (isElement(child) && (!tagName || child.tagName === tagName)) {
      out.push(child);
    }
  }
  return out;
}

function firstChild(parent: Element, tagName: string): Element | null {
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children.item(i);
    if (isElement(child) && child.tagName === tagName) {
      return child;
    }
  }
  return null;
}

function childText(parent: Element, tagName: string): string | null {
  const el = firstChild(parent, tagName);
  return el ? (el.textContent ?? '').trim() : null;
}

function parseIntStrict(raw: string | null): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function parseNumberStrict(raw: string | null): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseXmlDocument(xml: string, label: string): Document {
  const errors: string[] = [];
  const parser = new DOMParser({
    errorHandler: {
      warning: () => {
        // Ignore harmless XML warnings from notation exporters
      },
      error: (msg: unknown) => {
        errors.push(String(msg));
      },
      fatalError: (msg: unknown) => {
        errors.push(String(msg));
      },
    },
  });
  const doc = parser.parseFromString(stripBom(xml), 'application/xml');
  if (errors.length > 0 || !doc.documentElement) {
    throw new Error(`Invalid ${label}: ${errors.join('; ') || 'missing document element'}`);
  }
  return doc;
}

// --- Meter helpers ---

interface MeterSpec {
  numerator: number;
  denominator: number;
  grouping: number[];
  accent_pattern: AccentWeight[];
}

function deriveGrouping(numerator: number, denominator: number): number[] {
  if (denominator >= 8) {
    if (numerator > 3 && numerator % 3 === 0) {
      return Array.from({ length: numerator / 3 }, () => 3);
    }
    if (numerator === 5) return [3, 2];
    if (numerator === 7) return [2, 2, 3];
    if (numerator === 8) return [3, 3, 2];
    if (numerator === 10) return [3, 3, 2, 2];
    if (numerator === 11) return [3, 3, 3, 2];
    if (numerator > 3) {
      const groups: number[] = [];
      let rem = numerator;
      while (rem > 4) {
        groups.push(3);
        rem -= 3;
      }
      if (rem === 4) groups.push(2, 2);
      else if (rem > 0) groups.push(rem);
      return groups;
    }
  }
  return Array.from({ length: Math.max(1, numerator) }, () => 1);
}

function deriveAccentPattern(grouping: number[], isSimple: boolean): AccentWeight[] {
  const len = grouping.length;
  if (len <= 1) return ['strong'];
  if (len === 2) return ['strong', isSimple ? 'weak' : 'medium'];
  if (len === 3) return ['strong', isSimple ? 'weak' : 'medium', isSimple ? 'weak' : 'medium'];
  if (len === 4) return ['strong', 'weak', 'medium', 'weak'];
  const out: AccentWeight[] = ['strong'];
  for (let i = 1; i < len; i++) {
    out.push(i === len - 1 ? 'weak' : 'medium');
  }
  return out;
}

function parseMeterSpec(timeEl: Element): MeterSpec | null {
  const symbol = (timeEl.getAttribute('symbol') ?? '').trim().toLowerCase();
  const beatsNodes = directChildren(timeEl, 'beats');
  const beatTypeNodes = directChildren(timeEl, 'beat-type');

  if (beatsNodes.length === 0 || beatTypeNodes.length === 0) {
    if (symbol === 'common') {
      return {
        numerator: 4,
        denominator: 4,
        grouping: [1, 1, 1, 1],
        accent_pattern: ['strong', 'weak', 'medium', 'weak'],
      };
    }
    if (symbol === 'cut') {
      return {
        numerator: 2,
        denominator: 2,
        grouping: [1, 1],
        accent_pattern: ['strong', 'weak'],
      };
    }
    return null;
  }

  const denominator = parseIntStrict(beatTypeNodes[0].textContent);
  if (denominator == null || denominator <= 0) return null;

  const rawBeats = (beatsNodes[0].textContent ?? '').trim();
  let explicitGrouping: number[] | null = null;
  let numerator = 0;

  if (rawBeats.includes('+')) {
    const parts = rawBeats
      .split('+')
      .map((p) => parseIntStrict(p))
      .filter((n): n is number => n != null && n > 0);
    if (parts.length === 0) return null;
    explicitGrouping = parts;
    numerator = parts.reduce((acc, n) => acc + n, 0);
  } else if (beatsNodes.length > 1) {
    const parts = beatsNodes
      .map((b) => parseIntStrict(b.textContent))
      .filter((n): n is number => n != null && n > 0);
    if (parts.length === 0) return null;
    explicitGrouping = parts;
    numerator = parts.reduce((acc, n) => acc + n, 0);
  } else {
    const parsed = parseIntStrict(rawBeats);
    if (parsed == null || parsed <= 0) return null;
    numerator = parsed;
  }

  const grouping = explicitGrouping ?? deriveGrouping(numerator, denominator);
  const isSimple = explicitGrouping === null && grouping.every((g) => g === 1);
  const accent_pattern = deriveAccentPattern(grouping, isSimple);

  return { numerator, denominator, grouping, accent_pattern };
}

function meterCapacityQuarters(meter: Pick<MeterSpec, 'numerator' | 'denominator'>): Rational {
  return rMake(meter.numerator * 4, meter.denominator);
}

// --- Repeat / Volta scanning and unrolling ---

interface MeasureBarInfo {
  forwardRepeat: boolean;
  backwardRepeat: boolean;
  backwardTimes: number;
  endingStart: number[] | null;
  endingStop: boolean;
}

function parseEndingNumbers(raw: string): number[] {
  const nums: number[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (trimmed.includes('-')) {
      const bounds = trimmed.split('-').map((s) => parseIntStrict(s));
      if (bounds.length === 2 && bounds[0] != null && bounds[1] != null) {
        const lo = Math.min(bounds[0], bounds[1]);
        const hi = Math.max(bounds[0], bounds[1]);
        for (let k = lo; k <= hi; k++) {
          if (k > 0) nums.push(k);
        }
      }
    } else {
      const n = parseIntStrict(trimmed);
      if (n != null && n > 0) nums.push(n);
    }
  }
  return nums;
}

function inspectMeasureBarlines(measureEl: Element): MeasureBarInfo {
  const info: MeasureBarInfo = {
    forwardRepeat: false,
    backwardRepeat: false,
    backwardTimes: 2,
    endingStart: null,
    endingStop: false,
  };

  for (const barline of directChildren(measureEl, 'barline')) {
    const repeat = firstChild(barline, 'repeat');
    if (repeat) {
      const dir = (repeat.getAttribute('direction') ?? '').trim().toLowerCase();
      if (dir === 'forward') {
        info.forwardRepeat = true;
      } else if (dir === 'backward') {
        info.backwardRepeat = true;
        const timesAttr = parseIntStrict(repeat.getAttribute('times'));
        if (timesAttr != null && timesAttr >= 2) {
          info.backwardTimes = timesAttr;
        }
      }
    }

    const ending = firstChild(barline, 'ending');
    if (ending) {
      const type = (ending.getAttribute('type') ?? '').trim().toLowerCase();
      if (type === 'start') {
        const nums = parseEndingNumbers(ending.getAttribute('number') ?? '');
        if (nums.length > 0) info.endingStart = nums;
      } else if (type === 'stop' || type === 'discontinue') {
        info.endingStop = true;
      }
    }
  }

  return info;
}

interface MeasureNavigationInfo {
  hasSegno: boolean;
  hasCoda: boolean;
  hasToCoda: boolean;
  hasFine: boolean;
  jump: NavigationMarkerType | null;
  markers: NavigationMarker[];
}

function isTruthySoundAttr(raw: string | null): boolean {
  if (raw == null) return false;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== 'no' && trimmed !== 'false' && trimmed !== '0';
}

function isJumpMarkerType(type: NavigationMarkerType): boolean {
  return (
    type === 'dc' ||
    type === 'dc_al_fine' ||
    type === 'dc_al_coda' ||
    type === 'ds' ||
    type === 'ds_al_fine' ||
    type === 'ds_al_coda'
  );
}

function defaultNavLabel(type: NavigationMarkerType): string {
  switch (type) {
    case 'segno':
      return 'Segno';
    case 'coda':
      return 'Coda';
    case 'to_coda':
      return 'To Coda';
    case 'fine':
      return 'Fine';
    case 'dc':
      return 'D.C.';
    case 'dc_al_fine':
      return 'D.C. al Fine';
    case 'dc_al_coda':
      return 'D.C. al Coda';
    case 'ds':
      return 'D.S.';
    case 'ds_al_fine':
      return 'D.S. al Fine';
    case 'ds_al_coda':
      return 'D.S. al Coda';
  }
}

function classifyNavigationWords(
  rawText: string
): { type: NavigationMarkerType; label: string } | null {
  const label = rawText.trim();
  const lower = label.toLowerCase();
  if (!lower) return null;

  const isDC =
    lower.includes('d.c.') ||
    containsWord(lower, 'd.c') ||
    containsWord(lower, 'dc') ||
    containsWord(lower, 'da capo');
  const isDS =
    lower.includes('d.s.') ||
    containsWord(lower, 'd.s') ||
    containsWord(lower, 'ds') ||
    containsWord(lower, 'dal segno');
  const hasFine = containsWord(lower, 'fine');
  const hasCoda = containsWord(lower, 'coda');
  const hasToCoda =
    containsWord(lower, 'to coda') ||
    containsWord(lower, 'al coda') ||
    containsWord(lower, 'tocoda') ||
    lower.includes('poi la coda');

  if (isDC) {
    if (hasFine) return { type: 'dc_al_fine', label };
    if (hasCoda || hasToCoda) return { type: 'dc_al_coda', label };
    return { type: 'dc', label };
  }
  if (isDS) {
    if (hasFine) return { type: 'ds_al_fine', label };
    if (hasCoda || hasToCoda) return { type: 'ds_al_coda', label };
    return { type: 'ds', label };
  }
  if (hasToCoda) return { type: 'to_coda', label };
  if (hasFine) return { type: 'fine', label };
  if (containsWord(lower, 'segno')) return { type: 'segno', label };
  if (hasCoda) return { type: 'coda', label };
  return null;
}

function mergeNavigationMarkers(
  raw: Array<{ type: NavigationMarkerType; label: string; fromWords: boolean }>,
  measureNum: number
): NavigationMarker[] {
  const hasSpecificDC = raw.some((m) => m.type === 'dc_al_fine' || m.type === 'dc_al_coda');
  const hasSpecificDS = raw.some((m) => m.type === 'ds_al_fine' || m.type === 'ds_al_coda');

  const filtered = raw.filter((m) => {
    if (m.type === 'dc' && hasSpecificDC) return false;
    if (m.type === 'ds' && hasSpecificDS) return false;
    return true;
  });

  const byType = new Map<NavigationMarkerType, { label: string; fromWords: boolean }>();
  const order: NavigationMarkerType[] = [];
  for (const item of filtered) {
    const existing = byType.get(item.type);
    if (!existing) {
      byType.set(item.type, { label: item.label, fromWords: item.fromWords });
      order.push(item.type);
    } else if (!existing.fromWords && item.fromWords) {
      byType.set(item.type, { label: item.label, fromWords: true });
    }
  }

  return order.map((type) => ({
    type,
    measure: Math.max(0, measureNum),
    label: byType.get(type)!.label,
  }));
}

function inspectMeasureNavigation(
  measureEl: Element,
  measureNum: number
): MeasureNavigationInfo {
  const collected: Array<{ type: NavigationMarkerType; label: string; fromWords: boolean }> = [];

  for (const dirEl of directChildren(measureEl, 'direction')) {
    const dirFound: Array<{ type: NavigationMarkerType; label: string; fromWords: boolean }> = [];

    for (const dt of directChildren(dirEl, 'direction-type')) {
      if (firstChild(dt, 'segno')) {
        dirFound.push({ type: 'segno', label: 'Segno', fromWords: false });
      }
      if (firstChild(dt, 'coda')) {
        dirFound.push({ type: 'coda', label: 'Coda', fromWords: false });
      }
      for (const wordsEl of directChildren(dt, 'words')) {
        const classified = classifyNavigationWords(wordsEl.textContent ?? '');
        if (classified) {
          dirFound.push({ type: classified.type, label: classified.label, fromWords: true });
        }
      }
    }

    const soundEl = firstChild(dirEl, 'sound');
    if (soundEl) {
      if (isTruthySoundAttr(soundEl.getAttribute('segno'))) {
        dirFound.push({ type: 'segno', label: defaultNavLabel('segno'), fromWords: false });
      }
      if (isTruthySoundAttr(soundEl.getAttribute('coda'))) {
        dirFound.push({ type: 'coda', label: defaultNavLabel('coda'), fromWords: false });
      }
      if (isTruthySoundAttr(soundEl.getAttribute('tocoda'))) {
        dirFound.push({ type: 'to_coda', label: defaultNavLabel('to_coda'), fromWords: false });
      }
      if (isTruthySoundAttr(soundEl.getAttribute('fine'))) {
        dirFound.push({ type: 'fine', label: defaultNavLabel('fine'), fromWords: false });
      }
      if (isTruthySoundAttr(soundEl.getAttribute('dacapo'))) {
        dirFound.push({ type: 'dc', label: defaultNavLabel('dc'), fromWords: false });
      }
      if (isTruthySoundAttr(soundEl.getAttribute('dalsegno'))) {
        dirFound.push({ type: 'ds', label: defaultNavLabel('ds'), fromWords: false });
      }
    }

    collected.push(...dirFound);
  }

  const markers = mergeNavigationMarkers(collected, measureNum);
  let hasSegno = false;
  let hasCoda = false;
  let hasToCoda = false;
  let hasFine = false;
  let jump: NavigationMarkerType | null = null;

  for (const m of markers) {
    if (m.type === 'segno') hasSegno = true;
    else if (m.type === 'coda') hasCoda = true;
    else if (m.type === 'to_coda') hasToCoda = true;
    else if (m.type === 'fine') hasFine = true;
    else if (isJumpMarkerType(m.type)) jump = m.type;
  }

  return { hasSegno, hasCoda, hasToCoda, hasFine, jump, markers };
}

interface UnrolledMeasureRef {
  measureIndex: number;
  pass: number;
}

function unrollMeasures(
  measures: Element[],
  navInfos: MeasureNavigationInfo[]
): UnrolledMeasureRef[] {
  const barInfos = measures.map(inspectMeasureBarlines);
  const result: UnrolledMeasureRef[] = [];
  const repeatJumpsTaken = new Map<number, number>();
  const visitCounts = new Map<number, number>();
  const jumpsTaken = new Set<number>();

  const segnoIdx = navInfos.findIndex((n) => n.hasSegno);
  const codaIdx = navInfos.findIndex((n) => n.hasCoda);
  const hasAlCodaJump = navInfos.some(
    (n) => n.jump === 'dc_al_coda' || n.jump === 'ds_al_coda'
  );

  let idx = 0;
  let repeatStart = 0;
  let currentRepeatPass = 1;
  let justJumpedTo = -1;
  let jumpActive = false;
  let activeJumpMode: 'none' | 'al_fine' | 'al_coda' = 'none';
  let enteredCoda = false;
  const maxSteps = Math.max(measures.length * 16, 1024);

  for (let steps = 0; steps < maxSteps && idx >= 0 && idx < measures.length; steps++) {
    // Skip Coda section on the initial pass when an al-Coda jump will route into it later
    if (hasAlCodaJump && !enteredCoda && codaIdx >= 0 && idx === codaIdx) {
      const hasPendingJumpAfter = navInfos.some(
        (n, k) => k > idx && n.jump !== null && !jumpsTaken.has(k)
      );
      if (!hasPendingJumpAfter) {
        break;
      }
      idx++;
      continue;
    }

    const bar = barInfos[idx];
    const nav = navInfos[idx];

    if (bar.forwardRepeat && justJumpedTo !== idx) {
      repeatStart = idx;
      currentRepeatPass = 1;
    }
    justJumpedTo = -1;

    // If entering an ending whose numbers don't include currentRepeatPass, skip to next ending or after stop
    if (bar.endingStart && !bar.endingStart.includes(currentRepeatPass)) {
      let skipIdx = idx;
      while (skipIdx < measures.length) {
        const skipBar = barInfos[skipIdx];
        if (skipIdx > idx && skipBar.endingStart) {
          break;
        }
        if (skipBar.endingStop) {
          skipIdx++;
          break;
        }
        skipIdx++;
      }
      idx = skipIdx;
      continue;
    }

    const pass = (visitCounts.get(idx) ?? 0) + 1;
    visitCounts.set(idx, pass);
    result.push({ measureIndex: idx, pass });

    // End of measure: check active D.C./D.S. targets (Fine / To Coda)
    if (jumpActive && activeJumpMode === 'al_fine' && nav.hasFine) {
      break;
    }
    if (jumpActive && activeJumpMode === 'al_coda' && nav.hasToCoda && codaIdx >= 0) {
      activeJumpMode = 'none';
      enteredCoda = true;
      justJumpedTo = codaIdx;
      idx = codaIdx;
      continue;
    }

    // Standard backward repeats (not re-taken after a D.C./D.S. jump)
    if (!jumpActive && bar.backwardRepeat) {
      const jumpsNeeded = Math.max(1, bar.backwardTimes - 1);
      const taken = repeatJumpsTaken.get(idx) ?? 0;
      if (taken < jumpsNeeded) {
        repeatJumpsTaken.set(idx, taken + 1);
        currentRepeatPass = taken + 2;
        justJumpedTo = repeatStart;
        idx = repeatStart;
        continue;
      }
      repeatJumpsTaken.delete(idx);
      currentRepeatPass = 1;
      repeatStart = idx + 1;
    }

    // D.C. / D.S. jumps (taken at most once per marker)
    if (nav.jump !== null && !jumpsTaken.has(idx)) {
      jumpsTaken.add(idx);
      jumpActive = true;
      repeatJumpsTaken.clear();

      const target =
        nav.jump === 'dc' || nav.jump === 'dc_al_fine' || nav.jump === 'dc_al_coda'
          ? 0
          : segnoIdx >= 0
            ? segnoIdx
            : 0;

      if (nav.jump === 'dc_al_fine' || nav.jump === 'ds_al_fine') {
        activeJumpMode = 'al_fine';
      } else if (nav.jump === 'dc_al_coda' || nav.jump === 'ds_al_coda') {
        activeJumpMode = 'al_coda';
      } else {
        activeJumpMode = 'none';
      }

      repeatStart = target;
      currentRepeatPass = 1;
      justJumpedTo = target;
      idx = target;
      continue;
    }

    idx++;
  }

  return result;
}

// --- Words / Tempo text helpers (no regex) ---

function containsWord(haystack: string, word: string): boolean {
  let from = 0;
  while (from <= haystack.length - word.length) {
    const pos = haystack.indexOf(word, from);
    if (pos === -1) return false;
    const before = pos === 0 ? ' ' : haystack[pos - 1];
    const after = pos + word.length >= haystack.length ? ' ' : haystack[pos + word.length];
    const isLetterBefore = before >= 'a' && before <= 'z';
    const isLetterAfter = after >= 'a' && after <= 'z';
    if (!isLetterBefore && !isLetterAfter) return true;
    from = pos + 1;
  }
  return false;
}

function extractTrailingNumber(lowerText: string): number | null {
  let i = lowerText.length - 1;
  while (i >= 0 && (lowerText[i] < '0' || lowerText[i] > '9')) i--;
  if (i < 0) return null;
  let end = i + 1;
  while (
    i >= 0 &&
    ((lowerText[i] >= '0' && lowerText[i] <= '9') || lowerText[i] === '.')
  ) {
    i--;
  }
  const numStr = lowerText.slice(i + 1, end);
  const val = Number(numStr);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parseMetronomeBpm(metronomeEl: Element): number | null {
  const perMinuteRaw = childText(metronomeEl, 'per-minute');
  const perMinute = parseNumberStrict(perMinuteRaw);
  if (perMinute == null || perMinute <= 0) return null;

  const beatUnit = (childText(metronomeEl, 'beat-unit') ?? 'quarter').toLowerCase();
  const baseQuarters = NOTE_TYPE_TO_QUARTERS[beatUnit] ?? R_ONE;
  const dots = directChildren(metronomeEl, 'beat-unit-dot').length;
  const dotMultiplier = rMake((1 << (dots + 1)) - 1, 1 << dots);
  const unitQuarters = rMul(baseQuarters, dotMultiplier);
  return perMinute * rToFloat(unitQuarters);
}

// --- Pitch & Duration helpers ---

function parsePitch(noteEl: Element): PitchInfo | null {
  const pitchEl = firstChild(noteEl, 'pitch');
  if (!pitchEl) return null;
  const stepRaw = (childText(pitchEl, 'step') ?? '').toUpperCase();
  if (!(stepRaw in SEMITONE_BY_STEP)) return null;
  const step = stepRaw as PitchInfo['step'];
  const alter = parseNumberStrict(childText(pitchEl, 'alter')) ?? 0;
  const octave = parseIntStrict(childText(pitchEl, 'octave'));
  if (octave == null) return null;
  const midi = Math.max(0, Math.min(127, Math.round((octave + 1) * 12 + SEMITONE_BY_STEP[step] + alter)));
  return { step, alter, octave, midi };
}

function computeWrittenDuration(noteEl: Element): Rational | null {
  const typeRaw = (childText(noteEl, 'type') ?? '').toLowerCase();
  const base = NOTE_TYPE_TO_QUARTERS[typeRaw];
  if (!base) return null;

  const dots = directChildren(noteEl, 'dot').length;
  let dur = dots > 0 ? rMul(base, rMake((1 << (dots + 1)) - 1, 1 << dots)) : base;

  const timeMod = firstChild(noteEl, 'time-modification');
  if (timeMod) {
    const actual = parseIntStrict(childText(timeMod, 'actual-notes'));
    const normal = parseIntStrict(childText(timeMod, 'normal-notes'));
    if (actual != null && actual > 0 && normal != null && normal > 0) {
      dur = rMul(dur, rMake(normal, actual));
    }
  }

  return dur;
}

function computeNoteDuration(
  noteEl: Element,
  divisions: number,
  meter: MeterSpec
): { duration: Rational; xmlAdvance: Rational } {
  const isGrace = firstChild(noteEl, 'grace') !== null;
  if (isGrace) {
    return { duration: R_ZERO, xmlAdvance: R_ZERO };
  }

  const restEl = firstChild(noteEl, 'rest');
  const rawDurInt = parseIntStrict(childText(noteEl, 'duration'));
  const xmlDur = rawDurInt != null && rawDurInt >= 0 ? rMake(rawDurInt, divisions) : null;

  if (restEl && (restEl.getAttribute('measure') ?? '').trim().toLowerCase() === 'yes') {
    const cap = meterCapacityQuarters(meter);
    return { duration: cap, xmlAdvance: xmlDur ?? cap };
  }

  const writtenDur = computeWrittenDuration(noteEl);
  const timeMod = firstChild(noteEl, 'time-modification');

  if (writtenDur && timeMod) {
    // Prefer exact rational tuplet math over integer-rounded <duration> when consistent
    if (!xmlDur) {
      return { duration: writtenDur, xmlAdvance: writtenDur };
    }
    const diff = Math.abs(rToFloat(xmlDur) - rToFloat(writtenDur));
    const oneDivision = 1 / Math.max(1, divisions);
    if (diff <= oneDivision + 1e-9) {
      return { duration: writtenDur, xmlAdvance: writtenDur };
    }
    // Check if xmlDur accidentally equals unmodified type+dot duration
    const typeRaw = (childText(noteEl, 'type') ?? '').toLowerCase();
    const base = NOTE_TYPE_TO_QUARTERS[typeRaw];
    if (base) {
      const dots = directChildren(noteEl, 'dot').length;
      const unmodified = dots > 0 ? rMul(base, rMake((1 << (dots + 1)) - 1, 1 << dots)) : base;
      if (rEquals(xmlDur, unmodified)) {
        return { duration: writtenDur, xmlAdvance: writtenDur };
      }
    }
    return { duration: xmlDur, xmlAdvance: xmlDur };
  }

  if (xmlDur) {
    return { duration: xmlDur, xmlAdvance: xmlDur };
  }

  if (writtenDur) {
    return { duration: writtenDur, xmlAdvance: writtenDur };
  }

  return { duration: R_ZERO, xmlAdvance: R_ZERO };
}

function getTieFlags(noteEl: Element): { start: boolean; stop: boolean } {
  let start = false;
  let stop = false;

  for (const tie of directChildren(noteEl, 'tie')) {
    const t = (tie.getAttribute('type') ?? '').trim().toLowerCase();
    if (t === 'start') start = true;
    if (t === 'stop') stop = true;
  }

  const notations = firstChild(noteEl, 'notations');
  if (notations) {
    for (const tied of directChildren(notations, 'tied')) {
      const t = (tied.getAttribute('type') ?? '').trim().toLowerCase();
      if (t === 'start') start = true;
      if (t === 'stop') stop = true;
    }
  }

  return { start, stop };
}

function extractNoteArticulations(
  noteEl: Element,
  voice: string,
  activeSlurs: Map<string, Set<string>>
): { articulations: ArticulationType[]; hasFermata: boolean } {
  const found = new Set<ArticulationType>();
  let hasFermata = false;
  const notations = firstChild(noteEl, 'notations');

  let voiceSlurs = activeSlurs.get(voice);
  if (!voiceSlurs) {
    voiceSlurs = new Set<string>();
    activeSlurs.set(voice, voiceSlurs);
  }
  const slurWasActive = voiceSlurs.size > 0;
  let touchedSlur = false;

  if (notations) {
    const articEl = firstChild(notations, 'articulations');
    if (articEl) {
      if (firstChild(articEl, 'staccato')) found.add('staccato');
      if (firstChild(articEl, 'staccatissimo')) found.add('staccatissimo');
      if (firstChild(articEl, 'tenuto')) found.add('tenuto');
      if (firstChild(articEl, 'accent')) found.add('accent');
      if (firstChild(articEl, 'strong-accent')) found.add('marcato');
      for (const other of directChildren(articEl, 'other-articulation')) {
        if ((other.textContent ?? '').trim().toLowerCase() === 'flam') {
          found.add('flam');
        }
      }
    }

    if (firstChild(notations, 'fermata')) {
      found.add('fermata');
      hasFermata = true;
    }

    const ornaments = firstChild(notations, 'ornaments');
    if (ornaments && firstChild(ornaments, 'tremolo')) {
      found.add('tremolo');
    }

    for (const slur of directChildren(notations, 'slur')) {
      const slurType = (slur.getAttribute('type') ?? '').trim().toLowerCase();
      const slurNum = slur.getAttribute('number') ?? '1';
      touchedSlur = true;
      if (slurType === 'start') {
        voiceSlurs.add(slurNum);
      } else if (slurType === 'stop') {
        voiceSlurs.delete(slurNum);
      }
    }
  }

  if (slurWasActive || touchedSlur) {
    found.add('legato');
  }

  return { articulations: [...found], hasFermata };
}

function extractNoteLyrics(noteEl: Element): string[] {
  const lyrics: string[] = [];
  for (const lyricEl of directChildren(noteEl, 'lyric')) {
    const text = childText(lyricEl, 'text');
    if (text != null && text.length > 0) {
      lyrics.push(text);
    }
  }
  return lyrics;
}

function extractNoteFingering(noteEl: Element): string | null {
  const notations = firstChild(noteEl, 'notations');
  if (!notations) return null;
  for (const tech of directChildren(notations, 'technical')) {
    const fingering = childText(tech, 'fingering');
    if (fingering != null && fingering.length > 0) {
      return fingering;
    }
  }
  return null;
}

function tieKeyForNote(noteEl: Element, voice: string, pitch: PitchInfo | null): string {
  if (pitch) {
    return `${voice}|p:${pitch.step}:${pitch.alter}:${pitch.octave}`;
  }
  const unpitched = firstChild(noteEl, 'unpitched');
  if (unpitched) {
    const ds = childText(unpitched, 'display-step') ?? '';
    const doct = childText(unpitched, 'display-octave') ?? '';
    return `${voice}|u:${ds}:${doct}`;
  }
  return `${voice}|u:default`;
}

// --- Normalize deterministic <note id="..."> ---

function assignDeterministicNoteIds(parts: Element[]): void {
  const usedIds = new Set<string>();

  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const measures = directChildren(parts[pIdx], 'measure');
    const partPrefix = pIdx === 0 ? '' : `p${pIdx + 1}_`;

    for (let mIdx = 0; mIdx < measures.length; mIdx++) {
      const measureEl = measures[mIdx];
      const measureAttr = (measureEl.getAttribute('number') ?? String(mIdx + 1)).trim();
      const measureLabel = measureAttr.length > 0 ? measureAttr : String(mIdx + 1);
      const voiceCounters = new Map<string, number>();

      for (const noteEl of directChildren(measureEl, 'note')) {
        const existing = (noteEl.getAttribute('id') ?? '').trim();
        if (existing.length > 0 && !usedIds.has(existing)) {
          usedIds.add(existing);
          continue;
        }
        const voice = (childText(noteEl, 'voice') ?? '1').trim() || '1';
        const nextIdx = (voiceCounters.get(voice) ?? 0) + 1;
        voiceCounters.set(voice, nextIdx);

        let candidate = `ra_${partPrefix}m${measureLabel}_v${voice}_n${nextIdx}`;
        let suffix = 1;
        while (usedIds.has(candidate)) {
          candidate = `ra_${partPrefix}m${measureLabel}_v${voice}_n${nextIdx}_${suffix}`;
          suffix++;
        }
        noteEl.setAttribute('id', candidate);
        usedIds.add(candidate);
      }
    }
  }
}

// --- Measure metadata (pickup detection) ---

function computeMeasureRawDuration(
  measureEl: Element,
  initialDivisions: number,
  initialMeter: MeterSpec
): { duration: Rational; divisions: number; meter: MeterSpec } {
  let divisions = initialDivisions;
  let meter = initialMeter;
  let cursor: Rational = R_ZERO;
  let maxCursor: Rational = R_ZERO;
  let lastNonChordOnset: Rational = R_ZERO;

  for (const child of directChildren(measureEl)) {
    if (child.tagName === 'attributes') {
      const div = parseIntStrict(childText(child, 'divisions'));
      if (div != null && div > 0) divisions = div;
      const timeEl = firstChild(child, 'time');
      if (timeEl) {
        const parsed = parseMeterSpec(timeEl);
        if (parsed) meter = parsed;
      }
    } else if (child.tagName === 'backup') {
      const dur = parseIntStrict(childText(child, 'duration'));
      if (dur != null && dur > 0) {
        const next = rSub(cursor, rMake(dur, divisions));
        cursor = rCmp(next, R_ZERO) < 0 ? R_ZERO : next;
      }
    } else if (child.tagName === 'forward') {
      const dur = parseIntStrict(childText(child, 'duration'));
      if (dur != null && dur > 0) {
        cursor = rAdd(cursor, rMake(dur, divisions));
        if (rCmp(cursor, maxCursor) > 0) maxCursor = cursor;
      }
    } else if (child.tagName === 'note') {
      const isChord = firstChild(child, 'chord') !== null;
      const isGrace = firstChild(child, 'grace') !== null;
      const { xmlAdvance } = computeNoteDuration(child, divisions, meter);
      if (isGrace) continue;
      if (isChord) {
        const endQ = rAdd(lastNonChordOnset, xmlAdvance);
        if (rCmp(endQ, maxCursor) > 0) maxCursor = endQ;
      } else {
        lastNonChordOnset = cursor;
        cursor = rAdd(cursor, xmlAdvance);
        if (rCmp(cursor, maxCursor) > 0) maxCursor = cursor;
      }
    }
  }

  return { duration: maxCursor, divisions, meter };
}

// --- Tempo Map building ---

interface RawTempoPoint {
  q: Rational;
  bpm: number;
  isReturn: boolean;
  seq: number;
}

interface RawRampMarker {
  q: Rational;
  kind: 'accel' | 'rit';
  explicitTargetBpm: number | null;
  seq: number;
}

interface RawFermataSpan {
  q_start: Rational;
  q_end: Rational;
}

function dedupeFermataSpans(spans: RawFermataSpan[]): RawFermataSpan[] {
  const valid = spans.filter((s) => rCmp(s.q_end, s.q_start) > 0);
  if (valid.length <= 1) return valid;

  valid.sort((a, b) => {
    const c = rCmp(a.q_start, b.q_start);
    return c !== 0 ? c : rCmp(a.q_end, b.q_end);
  });

  const merged: RawFermataSpan[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (rCmp(curr.q_start, prev.q_end) < 0) {
      if (rCmp(curr.q_end, prev.q_end) > 0) {
        prev.q_end = curr.q_end;
      }
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function bpmAtInSegment(seg: TempoSegment, q: Rational): number {
  const q0 = rToFloat(seg.q_start);
  const q1 = rToFloat(seg.q_end);
  const span = q1 - q0;
  if (span <= 0 || seg.curve !== 'linear' || Math.abs(seg.bpm_end - seg.bpm_start) < 1e-12) {
    return seg.bpm_start;
  }
  const t = Math.max(0, Math.min(1, (rToFloat(q) - q0) / span));
  return seg.bpm_start + t * (seg.bpm_end - seg.bpm_start);
}

function applyFermatas(base: TempoSegment[], fermatas: RawFermataSpan[]): TempoSegment[] {
  const merged = dedupeFermataSpans(fermatas);
  if (merged.length === 0) return base;

  let current = base;
  for (const f of merged) {
    const next: TempoSegment[] = [];
    for (const seg of current) {
      const overlaps = rCmp(seg.q_start, f.q_end) < 0 && rCmp(seg.q_end, f.q_start) > 0;
      if (!overlaps) {
        next.push(seg);
        continue;
      }
      if (rCmp(seg.q_start, f.q_start) < 0) {
        next.push({
          q_start: seg.q_start,
          q_end: f.q_start,
          bpm_start: seg.bpm_start,
          bpm_end: bpmAtInSegment(seg, f.q_start),
          curve: seg.curve,
        });
      }
      const overlapStart = rCmp(seg.q_start, f.q_start) > 0 ? seg.q_start : f.q_start;
      const overlapEnd = rCmp(seg.q_end, f.q_end) < 0 ? seg.q_end : f.q_end;
      const heldBpm = Math.max(1e-6, bpmAtInSegment(seg, overlapStart) / 2);
      next.push({
        q_start: overlapStart,
        q_end: overlapEnd,
        bpm_start: heldBpm,
        bpm_end: heldBpm,
        curve: 'fermata',
      });
      if (rCmp(f.q_end, seg.q_end) < 0) {
        next.push({
          q_start: f.q_end,
          q_end: seg.q_end,
          bpm_start: bpmAtInSegment(seg, f.q_end),
          bpm_end: seg.bpm_end,
          curve: seg.curve,
        });
      }
    }
    current = next;
  }

  return current;
}

function buildTempoMap(
  points: RawTempoPoint[],
  ramps: RawRampMarker[],
  fermatas: RawFermataSpan[],
  totalBeats: Rational
): { tempoMap: TempoSegment[]; initialBpm: number } {
  const sortedPoints = [...points].sort((a, b) => {
    const c = rCmp(a.q, b.q);
    return c !== 0 ? c : a.seq - b.seq;
  });
  const sortedRamps = [...ramps].sort((a, b) => {
    const c = rCmp(a.q, b.q);
    return c !== 0 ? c : a.seq - b.seq;
  });

  // Deduplicate multiple tempo points at the exact same q (last one wins)
  const dedupPoints: RawTempoPoint[] = [];
  for (const pt of sortedPoints) {
    if (dedupPoints.length > 0 && rEquals(dedupPoints[dedupPoints.length - 1].q, pt.q)) {
      dedupPoints[dedupPoints.length - 1] = pt;
    } else {
      dedupPoints.push(pt);
    }
  }

  let initialBpm = DEFAULT_BPM;
  if (dedupPoints.length > 0) {
    if (rEquals(dedupPoints[0].q, R_ZERO)) {
      initialBpm = dedupPoints[0].bpm;
    } else {
      initialBpm = dedupPoints[0].bpm;
    }
  }

  type TimelineMarker =
    | { kind: 'point'; q: Rational; data: RawTempoPoint }
    | { kind: 'ramp'; q: Rational; data: RawRampMarker };

  const markers: TimelineMarker[] = [
    ...dedupPoints.map((data) => ({ kind: 'point' as const, q: data.q, data })),
    ...sortedRamps.map((data) => ({ kind: 'ramp' as const, q: data.q, data })),
  ].sort((a, b) => {
    const c = rCmp(a.q, b.q);
    if (c !== 0) return c;
    // Apply tempo point before starting a ramp at the same beat
    if (a.kind !== b.kind) return a.kind === 'point' ? -1 : 1;
    return a.data.seq - b.data.seq;
  });

  const segments: TempoSegment[] = [];
  let currentBpm = initialBpm;
  let steadyBpmBeforeRamp = initialBpm;
  let cursorQ: Rational = R_ZERO;

  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (rCmp(m.q, cursorQ) < 0) continue;

    if (m.kind === 'point') {
      const targetBpm = m.data.isReturn ? steadyBpmBeforeRamp : m.data.bpm;
      if (rCmp(m.q, cursorQ) > 0) {
        segments.push({
          q_start: cursorQ,
          q_end: m.q,
          bpm_start: currentBpm,
          bpm_end: currentBpm,
          curve: 'step',
        });
      }
      currentBpm = targetBpm;
      if (!m.data.isReturn) {
        steadyBpmBeforeRamp = targetBpm;
      }
      cursorQ = m.q;
    } else {
      // Ramp marker (accel / rit)
      if (rCmp(m.q, cursorQ) > 0) {
        segments.push({
          q_start: cursorQ,
          q_end: m.q,
          bpm_start: currentBpm,
          bpm_end: currentBpm,
          curve: 'step',
        });
      }
      steadyBpmBeforeRamp = currentBpm;
      cursorQ = m.q;

      // Find next tempo point strictly after ramp start
      let nextPointIdx = -1;
      for (let j = i + 1; j < markers.length; j++) {
        if (markers[j].kind === 'point' && rCmp(markers[j].q, m.q) > 0) {
          nextPointIdx = j;
          break;
        }
      }

      let rampEndQ: Rational = totalBeats;
      let targetBpm: number;

      if (nextPointIdx !== -1) {
        const nextPt = markers[nextPointIdx] as { kind: 'point'; q: Rational; data: RawTempoPoint };
        rampEndQ = nextPt.q;
        targetBpm = nextPt.data.isReturn ? steadyBpmBeforeRamp : nextPt.data.bpm;
        // Skip ahead to just after the consumed target point so it isn't re-emitted
        i = nextPointIdx;
      } else if (m.data.explicitTargetBpm != null && m.data.explicitTargetBpm > 0) {
        targetBpm = m.data.explicitTargetBpm;
      } else {
        targetBpm = m.data.kind === 'accel' ? currentBpm * 1.25 : Math.max(20, currentBpm * 0.75);
      }

      if (rCmp(rampEndQ, cursorQ) > 0) {
        segments.push({
          q_start: cursorQ,
          q_end: rampEndQ,
          bpm_start: currentBpm,
          bpm_end: targetBpm,
          curve: 'linear',
        });
        cursorQ = rampEndQ;
      }
      currentBpm = targetBpm;
    }
  }

  if (rCmp(totalBeats, cursorQ) > 0 || segments.length === 0) {
    segments.push({
      q_start: cursorQ,
      q_end: rCmp(totalBeats, cursorQ) >= 0 ? totalBeats : cursorQ,
      bpm_start: currentBpm,
      bpm_end: currentBpm,
      curve: 'step',
    });
  }

  const withFermatas = applyFermatas(segments, fermatas);
  return { tempoMap: withFermatas, initialBpm };
}

// --- Dynamics & Wedge resolution ---

interface RawDynamicEvent {
  q: Rational;
  level: DynamicLevel;
  norm: number;
  seq: number;
}

interface RawWedgeSpan {
  type: 'cresc' | 'dim';
  q_start: Rational;
  q_end: Rational;
}

interface ResolvedWedgeSpan {
  type: 'cresc' | 'dim';
  q_start: Rational;
  q_end: Rational;
  startNorm: number;
  targetNorm: number;
}

function activeDynamicAt(
  dynamics: RawDynamicEvent[],
  q: Rational
): { level: DynamicLevel; norm: number } {
  let active: { level: DynamicLevel; norm: number } = {
    level: 'mf',
    norm: DYNAMIC_NORM.mf,
  };
  for (const d of dynamics) {
    if (rCmp(d.q, q) <= 0) {
      active = { level: d.level, norm: d.norm };
    } else {
      break;
    }
  }
  return active;
}

function resolveWedges(
  dynamics: RawDynamicEvent[],
  rawWedges: RawWedgeSpan[]
): ResolvedWedgeSpan[] {
  const sorted = [...rawWedges]
    .filter((w) => rCmp(w.q_end, w.q_start) >= 0)
    .sort((a, b) => rCmp(a.q_start, b.q_start));

  return sorted.map((w) => {
    const startNorm = activeDynamicAt(dynamics, w.q_start).norm;

    // Look for an explicit dynamic marking near or at w.q_end (first dynamic after w.q_start within 1 beat past w.q_end)
    let targetNorm: number | null = null;
    for (const d of dynamics) {
      if (rCmp(d.q, w.q_start) > 0 && rToFloat(d.q) <= rToFloat(w.q_end) + 1.0 + 1e-6) {
        targetNorm = d.norm;
        if (rCmp(d.q, w.q_end) >= 0) break;
      }
    }

    if (targetNorm == null) {
      targetNorm =
        w.type === 'cresc'
          ? Math.min(1, startNorm + 0.25)
          : Math.max(0.05, startNorm - 0.25);
    }

    return {
      type: w.type,
      q_start: w.q_start,
      q_end: w.q_end,
      startNorm,
      targetNorm,
    };
  });
}

const STEPS_ORDER: readonly PitchInfo['step'][] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const FIFTHS_SHIFT_BY_SEMITONE: readonly number[] = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
const CHROMATIC_SHARP_SPELLING: ReadonlyArray<{ step: PitchInfo['step']; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];
const CHROMATIC_FLAT_SPELLING: ReadonlyArray<{ step: PitchInfo['step']; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

const ZERO_TRANSPOSE: TransposeInfo = {
  diatonic: null,
  chromatic: 0,
  octave_change: 0,
  semitones: 0,
};

function parseTransposeEl(transposeEl: Element): TransposeInfo {
  const diatonic = parseIntStrict(childText(transposeEl, 'diatonic'));
  const chromatic = parseIntStrict(childText(transposeEl, 'chromatic')) ?? 0;
  const octave_change = parseIntStrict(childText(transposeEl, 'octave-change')) ?? 0;
  const semitones = chromatic + octave_change * 12;
  return { diatonic, chromatic, octave_change, semitones };
}

function transposePitch(
  pitch: PitchInfo | null,
  transpose: TransposeInfo,
  activeFifths: number
): PitchInfo | null {
  if (!pitch || transpose.semitones === 0) return pitch;

  const writtenRawMidi = Math.round(
    (pitch.octave + 1) * 12 + SEMITONE_BY_STEP[pitch.step] + pitch.alter
  );
  const targetRawMidi = writtenRawMidi + transpose.semitones;
  const midi = Math.max(0, Math.min(127, targetRawMidi));

  if (transpose.diatonic !== null) {
    const newDiatonic =
      pitch.octave * 7 +
      STEPS_ORDER.indexOf(pitch.step) +
      transpose.diatonic +
      transpose.octave_change * 7;
    const newOctave = Math.floor(newDiatonic / 7);
    const newStep = STEPS_ORDER[((newDiatonic % 7) + 7) % 7];
    const newAlter = targetRawMidi - ((newOctave + 1) * 12 + SEMITONE_BY_STEP[newStep]);
    if (Math.abs(newAlter) <= 2) {
      return { step: newStep, alter: newAlter, octave: newOctave, midi };
    }
  }

  const semitoneMod = ((transpose.semitones % 12) + 12) % 12;
  const soundingFifths = activeFifths + FIFTHS_SHIFT_BY_SEMITONE[semitoneMod];
  const preferFlats =
    soundingFifths < 0 || (soundingFifths === 0 && transpose.semitones < 0);
  const pc = ((targetRawMidi % 12) + 12) % 12;
  const octave = Math.floor(targetRawMidi / 12) - 1;
  const spelled = preferFlats ? CHROMATIC_FLAT_SPELLING[pc] : CHROMATIC_SHARP_SPELLING[pc];
  return { step: spelled.step, alter: spelled.alter, octave, midi };
}

function collectScoreParts(parent: Element, out: Element[]): void {
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children.item(i);
    if (!isElement(child)) continue;
    if (child.tagName === 'score-part') {
      out.push(child);
    } else if (child.tagName === 'part-group') {
      collectScoreParts(child, out);
    }
  }
}

function extractPartsMetadata(root: Element, parts: Element[]): PartMetadata[] {
  const nameById = new Map<string, string>();
  const partListEl = firstChild(root, 'part-list');
  if (partListEl) {
    const scoreParts: Element[] = [];
    collectScoreParts(partListEl, scoreParts);
    for (const sp of scoreParts) {
      const id = (sp.getAttribute('id') ?? '').trim();
      if (!id) continue;
      const partName = (childText(sp, 'part-name') ?? '').trim();
      const partAbbr = (childText(sp, 'part-abbreviation') ?? '').trim();
      const resolvedName = partName || partAbbr;
      if (resolvedName) {
        nameById.set(id, resolvedName);
      }
    }
  }

  return parts.map((partEl, index) => {
    const id = (partEl.getAttribute('id') ?? '').trim() || `P${index + 1}`;
    const name = nameById.get(id) || `Parte ${index + 1}`;
    return { id, name, index };
  });
}

// --- Main compilers ---

export function compileMusicXML(xml: string, options?: CompileOptions): ScoreIR {
  const doc = parseXmlDocument(xml, 'MusicXML');
  const root = doc.documentElement;
  if (!root || root.tagName !== 'score-partwise') {
    throw new Error(`Expected <score-partwise> root element, got <${root?.tagName ?? 'none'}>`);
  }

  // Extract metadata text fields
  const workEl = firstChild(root, 'work');
  const workTitle = workEl ? childText(workEl, 'work-title') : null;
  const movementTitle = childText(root, 'movement-title');
  const title = workTitle || movementTitle || 'Untitled';

  let composer = '';
  const identEl = firstChild(root, 'identification');
  if (identEl) {
    const creators = directChildren(identEl, 'creator');
    const comp = creators.find((c) => (c.getAttribute('type') ?? '').toLowerCase() === 'composer');
    composer = ((comp ?? creators[0])?.textContent ?? '').trim();
  }

  const parts = directChildren(root, 'part');
  if (parts.length === 0) {
    throw new Error('MusicXML contains no <part> elements');
  }

  const parts_metadata = extractPartsMetadata(root, parts);
  const applyTranspose = options?.applyTranspose !== false;

  // Step 1: Ensure every <note> has a deterministic unique id across all parts and serialize normalized XML
  assignDeterministicNoteIds(parts);
  const normalized_musicxml = new XMLSerializer().serializeToString(doc);

  // Select target part via options.partId or options.partIndex (default: parts[0])
  let selectedPartIdx = 0;
  if (options?.partId !== undefined && options.partId.trim().length > 0) {
    const targetId = options.partId.trim();
    const foundIdx = parts.findIndex((p) => (p.getAttribute('id') ?? '').trim() === targetId);
    if (foundIdx === -1) {
      throw new Error(`MusicXML <part id="${targetId}"> not found`);
    }
    selectedPartIdx = foundIdx;
  } else if (options?.partIndex !== undefined) {
    const idx = options.partIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= parts.length) {
      throw new Error(
        `MusicXML partIndex ${idx} out of range (0..${parts.length - 1})`
      );
    }
    selectedPartIdx = idx;
  }

  const primaryPart = parts[selectedPartIdx];
  const selected_part_id = parts_metadata[selectedPartIdx].id;
  const measures = directChildren(primaryPart, 'measure');
  if (measures.length === 0) {
    throw new Error(`MusicXML <part id="${selected_part_id}"> contains no <measure> elements`);
  }

  // Inspect first written measure for initial meter and pickup detection
  const defaultMeter: MeterSpec = {
    numerator: 4,
    denominator: 4,
    grouping: [1, 1, 1, 1],
    accent_pattern: ['strong', 'weak', 'medium', 'weak'],
  };
  const firstMeasureInfo = computeMeasureRawDuration(measures[0], 1, defaultMeter);
  const initialMeterSpec = firstMeasureInfo.meter;
  const firstCapacity = meterCapacityQuarters(initialMeterSpec);
  const firstIsImplicit =
    (measures[0].getAttribute('implicit') ?? '').trim().toLowerCase() === 'yes';

  const pickup_beats: Rational =
    firstIsImplicit ||
    (rCmp(firstMeasureInfo.duration, R_ZERO) > 0 &&
      rCmp(firstMeasureInfo.duration, firstCapacity) < 0)
      ? firstMeasureInfo.duration
      : R_ZERO;
  const hasPickup = rCmp(pickup_beats, R_ZERO) > 0;

  // Step 2: Inspect navigation markers (Segno, Coda, To Coda, Fine, D.C., D.S.) & unroll BEFORE tie merging
  const navInfos = measures.map((measureEl, mIdx) => {
    const rawNumAttr = parseIntStrict(measureEl.getAttribute('number'));
    const measureNum =
      rawNumAttr != null && rawNumAttr >= 0 ? rawNumAttr : mIdx + (hasPickup ? 0 : 1);
    return inspectMeasureNavigation(measureEl, measureNum);
  });
  const navigation_map: NavigationMarker[] = navInfos.flatMap((n) => n.markers);
  const unrolledRefs = unrollMeasures(measures, navInfos);

  // Pre-scan document-order inherited <divisions>, <time>, <key><fifths>, and <transpose> per measure
  const measureEntryState: Array<{
    divisions: number;
    meter: MeterSpec;
    fifths: number;
    transpose: TransposeInfo;
  }> = [];
  let initialKeyFifths = 0;
  let initialKeyCaptured = false;
  let initialTranspose: TransposeInfo = { ...ZERO_TRANSPOSE };
  let initialTransposeCaptured = false;
  {
    let docDiv = 1;
    let docMeter: MeterSpec = initialMeterSpec;
    let docFifths = 0;
    let docTranspose: TransposeInfo = { ...ZERO_TRANSPOSE };
    for (let mIdx = 0; mIdx < measures.length; mIdx++) {
      measureEntryState.push({
        divisions: docDiv,
        meter: docMeter,
        fifths: docFifths,
        transpose: { ...docTranspose },
      });
      for (const child of directChildren(measures[mIdx], 'attributes')) {
        const div = parseIntStrict(childText(child, 'divisions'));
        if (div != null && div > 0) docDiv = div;
        const timeEl = firstChild(child, 'time');
        if (timeEl) {
          const parsed = parseMeterSpec(timeEl);
          if (parsed) docMeter = parsed;
        }
        const keyEl = firstChild(child, 'key');
        if (keyEl) {
          const fifthsVal = parseIntStrict(childText(keyEl, 'fifths'));
          if (fifthsVal != null) {
            docFifths = fifthsVal;
            if (!initialKeyCaptured) {
              initialKeyFifths = fifthsVal;
              initialKeyCaptured = true;
            }
          }
        }
        const transposeEl = firstChild(child, 'transpose');
        if (transposeEl) {
          docTranspose = parseTransposeEl(transposeEl);
          if (!initialTransposeCaptured) {
            initialTranspose = { ...docTranspose };
            initialTransposeCaptured = true;
          }
        }
      }
    }
  }

  // Step 3: Walk unrolled measures in exact child order
  const meterMap: MeterEntry[] = [];
  let activeMeter: MeterSpec = initialMeterSpec;
  let activeFifths = initialKeyFifths;
  let activeTranspose: TransposeInfo = { ...initialTranspose };
  let lastEmittedMeterKey = '';
  let divisions = 1;

  const rawTempoPoints: RawTempoPoint[] = [];
  const rawRampMarkers: RawRampMarker[] = [];
  const rawFermatas: RawFermataSpan[] = [];
  const rawDynamics: RawDynamicEvent[] = [];
  const rehearsalMarks: RehearsalMark[] = [];
  const openWedges = new Map<string, { type: 'cresc' | 'dim'; q_start: Rational }>();
  const rawWedges: RawWedgeSpan[] = [];
  const activeSlurs = new Map<string, Set<string>>();
  const openTies = new Map<string, ScoreEvent>();
  const pendingGraceByVoice = new Map<string, Rational>();

  const events: ScoreEvent[] = [];
  let unrolledMeasureStartQ: Rational = R_ZERO;
  let maxEventEndQ: Rational = R_ZERO;
  let markerSeq = 0;

  const recordMeterIfChanged = (measureNum: number, qStart: Rational, spec: MeterSpec) => {
    const key = `${spec.numerator}/${spec.denominator}:${spec.grouping.join('+')}`;
    if (key !== lastEmittedMeterKey) {
      meterMap.push({
        measure: Math.max(0, measureNum),
        q_start: qStart,
        numerator: spec.numerator,
        denominator: spec.denominator,
        grouping: [...spec.grouping],
        accent_pattern: [...spec.accent_pattern],
      });
      lastEmittedMeterKey = key;
    }
  };

  for (let uIdx = 0; uIdx < unrolledRefs.length; uIdx++) {
    const ref = unrolledRefs[uIdx];
    const measureEl = measures[ref.measureIndex];
    const entryState = measureEntryState[ref.measureIndex];
    divisions = entryState.divisions;
    activeMeter = entryState.meter;
    activeFifths = entryState.fifths;
    activeTranspose = { ...entryState.transpose };
    const rawNumAttr = parseIntStrict(measureEl.getAttribute('number'));
    const measureNum =
      rawNumAttr != null && rawNumAttr >= 0 ? rawNumAttr : ref.measureIndex + (hasPickup ? 0 : 1);
    const unrolledMeasureNum = hasPickup ? uIdx : uIdx + 1;

    let cursorInMeasure: Rational = R_ZERO;
    let maxCursorInMeasure: Rational = R_ZERO;
    const lastNonChordOnsetByVoice = new Map<string, Rational>();

    // Ensure initial meter entry exists at beat 0, or emit change when jumping across repeat into different meter
    recordMeterIfChanged(measureNum, unrolledMeasureStartQ, activeMeter);

    for (const child of directChildren(measureEl)) {
      const tag = child.tagName;

      if (tag === 'attributes') {
        const div = parseIntStrict(childText(child, 'divisions'));
        if (div != null && div > 0) {
          divisions = div;
        }
        const timeEl = firstChild(child, 'time');
        if (timeEl) {
          const parsed = parseMeterSpec(timeEl);
          if (parsed) {
            activeMeter = parsed;
            const meterQ = rAdd(unrolledMeasureStartQ, cursorInMeasure);
            recordMeterIfChanged(measureNum, meterQ, activeMeter);
          }
        }
        const keyEl = firstChild(child, 'key');
        if (keyEl) {
          const fifthsVal = parseIntStrict(childText(keyEl, 'fifths'));
          if (fifthsVal != null) {
            activeFifths = fifthsVal;
          }
        }
        const transposeEl = firstChild(child, 'transpose');
        if (transposeEl) {
          activeTranspose = parseTransposeEl(transposeEl);
        }
      } else if (tag === 'backup') {
        const dur = parseIntStrict(childText(child, 'duration'));
        if (dur != null && dur > 0) {
          const next = rSub(cursorInMeasure, rMake(dur, divisions));
          cursorInMeasure = rCmp(next, R_ZERO) < 0 ? R_ZERO : next;
        }
      } else if (tag === 'forward') {
        const dur = parseIntStrict(childText(child, 'duration'));
        if (dur != null && dur > 0) {
          cursorInMeasure = rAdd(cursorInMeasure, rMake(dur, divisions));
          if (rCmp(cursorInMeasure, maxCursorInMeasure) > 0) {
            maxCursorInMeasure = cursorInMeasure;
          }
        }
      } else if (tag === 'direction') {
        const offsetInt = parseIntStrict(childText(child, 'offset')) ?? 0;
        const offsetQ = offsetInt !== 0 ? rMake(offsetInt, divisions) : R_ZERO;
        let dirQ = rAdd(rAdd(unrolledMeasureStartQ, cursorInMeasure), offsetQ);
        if (rCmp(dirQ, R_ZERO) < 0) dirQ = R_ZERO;

        const soundEl = firstChild(child, 'sound');
        if (soundEl) {
          const tempoVal = parseNumberStrict(soundEl.getAttribute('tempo'));
          if (tempoVal != null && tempoVal > 0) {
            rawTempoPoints.push({ q: dirQ, bpm: tempoVal, isReturn: false, seq: markerSeq++ });
          }
        }

        for (const dt of directChildren(child, 'direction-type')) {
          for (const rehearsalEl of directChildren(dt, 'rehearsal')) {
            const label = (rehearsalEl.textContent ?? '').trim();
            if (label.length > 0) {
              rehearsalMarks.push({
                measure: Math.max(0, measureNum),
                unrolled_measure: unrolledMeasureNum,
                q_position: dirQ,
                time_ms: 0,
                label,
              });
            }
          }

          const metronomeEl = firstChild(dt, 'metronome');
          if (metronomeEl) {
            const bpm = parseMetronomeBpm(metronomeEl);
            if (bpm != null && bpm > 0) {
              rawTempoPoints.push({ q: dirQ, bpm, isReturn: false, seq: markerSeq++ });
            }
          }

          for (const wordsEl of directChildren(dt, 'words')) {
            const lower = (wordsEl.textContent ?? '').trim().toLowerCase();
            if (!lower) continue;

            if (containsWord(lower, 'a tempo') || containsWord(lower, 'tempo i') || containsWord(lower, 'tempo 1')) {
              rawTempoPoints.push({ q: dirQ, bpm: DEFAULT_BPM, isReturn: true, seq: markerSeq++ });
            } else if (
              lower.includes('accelerando') ||
              lower.includes('accel.') ||
              containsWord(lower, 'accel')
            ) {
              rawRampMarkers.push({
                q: dirQ,
                kind: 'accel',
                explicitTargetBpm: extractTrailingNumber(lower),
                seq: markerSeq++,
              });
            } else if (
              lower.includes('ritardando') ||
              lower.includes('ritard') ||
              lower.includes('rit.') ||
              containsWord(lower, 'rit') ||
              lower.includes('rallentando') ||
              lower.includes('rall.') ||
              containsWord(lower, 'rall')
            ) {
              rawRampMarkers.push({
                q: dirQ,
                kind: 'rit',
                explicitTargetBpm: extractTrailingNumber(lower),
                seq: markerSeq++,
              });
            } else if (containsWord(lower, 'subito')) {
              const target = extractTrailingNumber(lower);
              if (target != null && target > 0) {
                rawTempoPoints.push({ q: dirQ, bpm: target, isReturn: false, seq: markerSeq++ });
              }
            }
          }

          const dynamicsEl = firstChild(dt, 'dynamics');
          if (dynamicsEl) {
            for (const dynChild of directChildren(dynamicsEl)) {
              let dynTag = dynChild.tagName.toLowerCase();
              if (dynTag === 'other-dynamics') {
                dynTag = (dynChild.textContent ?? '').trim().toLowerCase();
              }
              if (VALID_DYNAMIC_LEVELS.has(dynTag)) {
                const level = dynTag as DynamicLevel;
                rawDynamics.push({
                  q: dirQ,
                  level,
                  norm: DYNAMIC_NORM[level],
                  seq: markerSeq++,
                });
              }
            }
          }

          const wedgeEl = firstChild(dt, 'wedge');
          if (wedgeEl) {
            const wType = (wedgeEl.getAttribute('type') ?? '').trim().toLowerCase();
            const wNum = (wedgeEl.getAttribute('number') ?? '1').trim() || '1';
            if (wType === 'crescendo') {
              openWedges.set(wNum, { type: 'cresc', q_start: dirQ });
            } else if (wType === 'diminuendo') {
              openWedges.set(wNum, { type: 'dim', q_start: dirQ });
            } else if (wType === 'stop') {
              const existing = openWedges.get(wNum);
              if (existing) {
                rawWedges.push({ type: existing.type, q_start: existing.q_start, q_end: dirQ });
                openWedges.delete(wNum);
              }
            }
          }
        }
      } else if (tag === 'note') {
        const xmlId = (child.getAttribute('id') ?? '').trim();
        const voice = (childText(child, 'voice') ?? '1').trim() || '1';
        const isRest = firstChild(child, 'rest') !== null;
        const isGrace = firstChild(child, 'grace') !== null;
        const isChord = firstChild(child, 'chord') !== null;
        const { duration, xmlAdvance } = computeNoteDuration(child, divisions, activeMeter);
        const writtenPitch = isRest ? null : parsePitch(child);
        const pitch =
          applyTranspose && writtenPitch
            ? transposePitch(writtenPitch, activeTranspose, activeFifths)
            : writtenPitch;

        let onsetInMeasure: Rational;
        if (isChord) {
          onsetInMeasure = lastNonChordOnsetByVoice.get(voice) ?? cursorInMeasure;
        } else {
          onsetInMeasure = cursorInMeasure;
          if (!isGrace) {
            lastNonChordOnsetByVoice.set(voice, onsetInMeasure);
          }
        }

        const onsetQ = rAdd(unrolledMeasureStartQ, onsetInMeasure);

        if (!isGrace && !isChord) {
          cursorInMeasure = rAdd(cursorInMeasure, xmlAdvance);
          if (rCmp(cursorInMeasure, maxCursorInMeasure) > 0) {
            maxCursorInMeasure = cursorInMeasure;
          }
        } else if (!isGrace && isChord) {
          const chordEnd = rAdd(onsetInMeasure, xmlAdvance);
          if (rCmp(chordEnd, maxCursorInMeasure) > 0) {
            maxCursorInMeasure = chordEnd;
          }
        }

        const endQ = rAdd(onsetQ, duration);
        if (rCmp(endQ, maxEventEndQ) > 0) {
          maxEventEndQ = endQ;
        }

        const { articulations, hasFermata } = extractNoteArticulations(child, voice, activeSlurs);
        if (hasFermata && rCmp(duration, R_ZERO) > 0) {
          rawFermatas.push({ q_start: onsetQ, q_end: endQ });
        }

        if (isGrace && !isRest) {
          pendingGraceByVoice.set(voice, onsetQ);
        } else if (!isRest && !isGrace) {
          const pendingQ = pendingGraceByVoice.get(voice);
          if (pendingQ && rEquals(pendingQ, onsetQ)) {
            if (!articulations.includes('flam')) {
              articulations.push('flam');
            }
            pendingGraceByVoice.delete(voice);
          } else if (pendingQ && rCmp(pendingQ, onsetQ) < 0) {
            pendingGraceByVoice.delete(voice);
          }
        }

        // Tie merging AFTER unrolling
        if (!isRest && !isGrace) {
          const { start: tieStart, stop: tieStop } = getTieFlags(child);
          const tieKey = tieKeyForNote(child, voice, pitch);

          if (tieStop && openTies.has(tieKey)) {
            const target = openTies.get(tieKey)!;
            target.tie_merged = true;
            target.duration_rational = rAdd(target.duration_rational, duration);
            if (!target.tied_xml_ids) {
              target.tied_xml_ids = [target.xml_id];
            }
            target.tied_xml_ids.push(xmlId);
            if (hasFermata && !target.articulations.includes('fermata')) {
              target.articulations.push('fermata');
            }
            if (!tieStart) {
              openTies.delete(tieKey);
            }
            continue;
          }

          const eventId = ref.pass > 1 ? `${xmlId}__p${ref.pass}` : xmlId;
          const lyrics = extractNoteLyrics(child);
          const fingering = extractNoteFingering(child);
          const ev: ScoreEvent = {
            id: eventId,
            xml_id: xmlId,
            voice,
            measure: measureNum,
            unrolled_measure: unrolledMeasureNum,
            is_rest: false,
            is_grace: false,
            onset_rational: onsetQ,
            duration_rational: duration,
            onset_ms: 0,
            release_ms: 0,
            tie_merged: false,
            expected_dynamic: {
              level: 'mf',
              norm: DYNAMIC_NORM.mf,
              ramp: 'none',
              ramp_target_norm: null,
            },
            articulations,
            pitch,
          };
          if (lyrics.length > 0) {
            ev.lyrics = lyrics;
          }
          if (fingering !== null) {
            ev.fingering = fingering;
          }
          events.push(ev);
          if (tieStart) {
            openTies.set(tieKey, ev);
          }
          continue;
        }

        // Rest or grace note
        const eventId = ref.pass > 1 ? `${xmlId}__p${ref.pass}` : xmlId;
        events.push({
          id: eventId,
          xml_id: xmlId,
          voice,
          measure: measureNum,
          unrolled_measure: unrolledMeasureNum,
          is_rest: isRest,
          is_grace: isGrace,
          onset_rational: onsetQ,
          duration_rational: isGrace ? R_ZERO : duration,
          onset_ms: 0,
          release_ms: 0,
          tie_merged: false,
          expected_dynamic: {
            level: 'mf',
            norm: DYNAMIC_NORM.mf,
            ramp: 'none',
            ramp_target_norm: null,
          },
          articulations,
          pitch,
        });
      }
    }

    const measureAdvance =
      rCmp(maxCursorInMeasure, R_ZERO) > 0
        ? maxCursorInMeasure
        : meterCapacityQuarters(activeMeter);
    unrolledMeasureStartQ = rAdd(unrolledMeasureStartQ, measureAdvance);
  }

  const total_beats_rational: Rational =
    rCmp(maxEventEndQ, unrolledMeasureStartQ) > 0 ? maxEventEndQ : unrolledMeasureStartQ;

  // Close any unterminated wedges at the end of the score
  for (const existing of openWedges.values()) {
    rawWedges.push({ type: existing.type, q_start: existing.q_start, q_end: total_beats_rational });
  }
  openWedges.clear();

  // Sort dynamics chronologically for resolution
  rawDynamics.sort((a, b) => {
    const c = rCmp(a.q, b.q);
    return c !== 0 ? c : a.seq - b.seq;
  });
  const resolvedWedges = resolveWedges(rawDynamics, rawWedges);

  // Step 4: Build analytical TempoMap
  const { tempoMap, initialBpm } = buildTempoMap(
    rawTempoPoints,
    rawRampMarkers,
    rawFermatas,
    total_beats_rational
  );

  // Step 5: Sort events chronologically (grace notes before main note at same onset)
  events.sort((a, b) => {
    const cmp = rCmp(a.onset_rational, b.onset_rational);
    if (cmp !== 0) return cmp;
    if (a.is_grace !== b.is_grace) return a.is_grace ? -1 : 1;
    return a.voice.localeCompare(b.voice);
  });

  // Step 6: Project timestamps and apply resolved dynamics/hairpins
  for (const ev of events) {
    const onsetMs = Math.max(0, beat_to_ms(tempoMap, ev.onset_rational));
    const endQ = rAdd(ev.onset_rational, ev.duration_rational);
    const releaseMs = ev.is_grace
      ? onsetMs
      : Math.max(onsetMs, beat_to_ms(tempoMap, endQ));

    ev.onset_ms = onsetMs;
    ev.release_ms = releaseMs;

    const baseDyn = activeDynamicAt(rawDynamics, ev.onset_rational);
    let norm = baseDyn.norm;
    let ramp: DynamicRamp = 'none';
    let rampTargetNorm: number | null = null;

    for (const w of resolvedWedges) {
      if (rCmp(ev.onset_rational, w.q_start) >= 0 && rCmp(ev.onset_rational, w.q_end) < 0) {
        const span = rToFloat(w.q_end) - rToFloat(w.q_start);
        const t =
          span > 0
            ? Math.max(0, Math.min(1, (rToFloat(ev.onset_rational) - rToFloat(w.q_start)) / span))
            : 1;
        norm = Math.max(0, Math.min(1, w.startNorm + t * (w.targetNorm - w.startNorm)));
        ramp = w.type;
        rampTargetNorm = w.targetNorm;
        break;
      }
    }

    ev.expected_dynamic = {
      level: baseDyn.level,
      norm,
      ramp,
      ramp_target_norm: rampTargetNorm,
    };
  }

  const total_duration_ms = Math.max(0, beat_to_ms(tempoMap, total_beats_rational));

  for (const rm of rehearsalMarks) {
    rm.time_ms = Math.max(0, beat_to_ms(tempoMap, rm.q_position));
  }

  const activeVoicesSet = new Set<string>();
  let has_melodic_pitch = false;
  for (const ev of events) {
    if (!ev.is_rest) {
      activeVoicesSet.add(ev.voice);
      if (ev.pitch !== null) {
        has_melodic_pitch = true;
      }
    }
  }
  const voices = [...activeVoicesSet].sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
      return na - nb;
    }
    return a.localeCompare(b);
  });

  const metadata: ScoreMetadata = {
    title,
    composer,
    initial_bpm: initialBpm,
    initial_meter: {
      numerator: initialMeterSpec.numerator,
      denominator: initialMeterSpec.denominator,
    },
    pickup_beats,
  };

  return {
    schema_version: '1.1',
    metadata,
    tempo_map: tempoMap,
    meter_map: meterMap,
    rehearsal_marks: rehearsalMarks,
    navigation_map,
    voices,
    has_melodic_pitch,
    parts_metadata,
    selected_part_id,
    key_fifths: initialKeyFifths,
    transpose: initialTranspose,
    events,
    total_duration_ms,
    total_beats_rational,
    normalized_musicxml,
  };
}

export function compileMXL(
  bytes: Uint8Array | ArrayBuffer,
  options?: CompileOptions
): ScoreIR {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const archive = unzipSync(data);
  const entries = Object.keys(archive);
  if (entries.length === 0) {
    throw new Error('MXL archive is empty');
  }

  const findEntry = (target: string): Uint8Array | null => {
    const normalized = target.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');
    if (archive[normalized]) return archive[normalized];
    const lower = normalized.toLowerCase();
    for (const key of entries) {
      if (key.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '').toLowerCase() === lower) {
        return archive[key];
      }
    }
    return null;
  };

  let xmlBytes: Uint8Array | null = null;
  const containerBytes = findEntry('META-INF/container.xml');
  if (containerBytes) {
    const containerDoc = parseXmlDocument(strFromU8(containerBytes), 'MXL container.xml');
    const rootfiles = containerDoc.getElementsByTagName('rootfile');
    for (let i = 0; i < rootfiles.length; i++) {
      const fullPath = rootfiles.item(i)?.getAttribute('full-path');
      if (fullPath) {
        xmlBytes = findEntry(fullPath);
        if (xmlBytes) break;
      }
    }
  }

  if (!xmlBytes) {
    const fallbackKey = entries.find((k) => {
      const lower = k.toLowerCase();
      return (
        !lower.startsWith('meta-inf/') &&
        (lower.endsWith('.musicxml') || lower.endsWith('.xml'))
      );
    });
    if (fallbackKey) {
      xmlBytes = archive[fallbackKey];
    }
  }

  if (!xmlBytes) {
    throw new Error('MXL archive does not contain a MusicXML document');
  }

  return compileMusicXML(strFromU8(xmlBytes), options);
}

export function compileScore(
  input: string | Uint8Array | ArrayBuffer,
  options?: CompileOptions
): ScoreIR {
  if (typeof input === 'string') {
    return compileMusicXML(input, options);
  }
  return compileMXL(input, options);
}
