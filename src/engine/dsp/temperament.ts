import {
  DAMPING_TAU_SEC,
  TOLERANCE_RANGE_CENTS,
  TRANSPOSITION_SEMITONES,
  type CurrentPitchPayload,
  type NotationSystem,
  type PitchZone,
  type TemperamentType,
  type TriadDetectionResult,
  type TunerConfig,
} from '../../contracts/v4StudioTypes';

export const ENGLISH_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export const FIXED_SOLFEGE_NAMES = [
  'Do',
  'Do#',
  'Re',
  'Re#',
  'Mi',
  'Fa',
  'Fa#',
  'Sol',
  'Sol#',
  'La',
  'La#',
  'Si',
] as const;

export const MOVABLE_SOLFEGE_NAMES = [
  'Do',
  'Di',
  'Re',
  'Ri',
  'Mi',
  'Fa',
  'Fi',
  'Sol',
  'Si',
  'La',
  'Li',
  'Ti',
] as const;

export const GERMANIC_NAMES = [
  'C',
  'Cis',
  'D',
  'Dis',
  'E',
  'F',
  'Fis',
  'G',
  'Gis',
  'A',
  'B',
  'H',
] as const;

/**
 * Desviaciones canónicas del Temperamento Justo respecto al Temperamento Igual (cents).
 * Garantiza exactamente:
 *   - 5ª Justa (intervalo 7):  +2.0 cents
 *   - 3ª Mayor (intervalo 4): -14.0 cents
 *   - 3ª Menor (intervalo 3): +16.0 cents
 */
export const JUST_TEMPERAMENT_OFFSETS_CENTS: readonly number[] = [
  0, // 1  (Unísono)
  12, // m2 (16:15 ≈ +11.73 -> 12c)
  4, // M2 (9:8 ≈ +3.91 -> 4c)
  16, // m3 (6:5 ≈ +15.64 -> +16c)
  -14, // M3 (5:4 ≈ -13.69 -> -14c)
  -2, // P4 (4:3 ≈ -1.96 -> -2c)
  -10, // TT (45:32 ≈ -9.78 -> -10c)
  2, // P5 (3:2 ≈ +1.96 -> +2c)
  14, // m6 (8:5 ≈ +13.69 -> +14c)
  -16, // M6 (5:3 ≈ -15.64 -> -16c)
  18, // m7 (9:5 ≈ +17.60 -> +18c)
  -12, // M7 (15:8 ≈ -11.73 -> -12c)
];

/**
 * Regla Orchestral All Strings (Sección 2.4):
 * Cuerdas al aire de violín, viola, violonchelo y contrabajo afinadas en quintas
 * puras encadenadas desde LA (A). Notas que no corresponden a cuerdas al aire se
 * evalúan en Temperamento Igual (0c).
 */
export const ORCHESTRAL_OPEN_STRING_OFFSETS_CENTS: Readonly<Record<number, number>> = {
  28: 2, // E1 (Contrabajo)
  33: 0, // A1 (Contrabajo)
  36: -6, // C2 (Cello)
  38: -2, // D2 (Contrabajo)
  43: -4, // G2 (Contrabajo / Cello)
  48: -6, // C3 (Viola)
  50: -2, // D3 (Cello)
  55: -4, // G3 (Viola / Violín)
  57: 0, // A3 (Cello)
  62: -2, // D4 (Viola / Violín)
  69: 0, // A4 (Referencia universal / Violín)
  76: 2, // E5 (Violín)
};

export function mod12(n: number): number {
  return ((Math.round(n) % 12) + 12) % 12;
}

export function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function createDefaultTunerConfig(): TunerConfig {
  return {
    mode: 'Wind',
    range: 'Medium',
    damping: 'Normal',
    temperament: 'Equal',
    key_center_pc: 0,
    a4_hz: 440,
    notation: 'english',
    transposition: 'concert',
    custom_offsets_cents: Array(12).fill(0),
    auto_key_detect: true,
  };
}

export function parseKeyCenterName(input: string): number {
  const cleaned = input.trim().toUpperCase();
  const aliasMap: Record<string, number> = {
    C: 0,
    DO: 0,
    'C#': 1,
    DB: 1,
    'DO#': 1,
    REB: 1,
    D: 2,
    RE: 2,
    'D#': 3,
    EB: 3,
    'RE#': 3,
    MIB: 3,
    E: 4,
    MI: 4,
    F: 5,
    FA: 5,
    'F#': 6,
    GB: 6,
    'FA#': 6,
    SOLB: 6,
    G: 7,
    SOL: 7,
    'G#': 8,
    AB: 8,
    'SOL#': 8,
    LAB: 8,
    A: 9,
    LA: 9,
    'A#': 10,
    BB: 10,
    'LA#': 10,
    SIB: 10,
    B: 11,
    SI: 11,
    H: 11,
  };
  return aliasMap[cleaned] ?? 0;
}

export function getTemperamentOffsetCents(
  midi: number,
  temperament: TemperamentType,
  keyCenterPc: number,
  customOffsetsCents?: readonly number[]
): number {
  if (temperament === 'Equal') {
    return 0;
  }

  if (temperament === 'OrchestralStrings') {
    return ORCHESTRAL_OPEN_STRING_OFFSETS_CENTS[Math.round(midi)] ?? 0;
  }

  const interval = mod12(midi - keyCenterPc);

  if (temperament === 'Just') {
    return JUST_TEMPERAMENT_OFFSETS_CENTS[interval] ?? 0;
  }

  if (temperament === 'Custom') {
    const val = customOffsetsCents?.[interval];
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  }

  return 0;
}

export function computeTargetFrequencyHz(midi: number, config: TunerConfig): number {
  const a4 = Number.isFinite(config.a4_hz) && config.a4_hz > 0 ? config.a4_hz : 440;
  const equalHz = a4 * Math.pow(2, (midi - 69) / 12);
  const offsetCents = getTemperamentOffsetCents(
    midi,
    config.temperament,
    config.key_center_pc,
    config.custom_offsets_cents
  );
  if (offsetCents === 0) return equalHz;
  return equalHz * Math.pow(2, offsetCents / 1200);
}

export function formatNoteBySystem(
  pitchClass: number,
  octave: number,
  system: NotationSystem,
  keyCenterPc = 0
): { note: string; displayNote: string } {
  const pc = mod12(pitchClass);
  const english = ENGLISH_NAMES[pc];

  let displayNote: string = english;
  switch (system) {
    case 'fixed_solfege':
      displayNote = FIXED_SOLFEGE_NAMES[pc];
      break;
    case 'movable_solfege':
      displayNote = MOVABLE_SOLFEGE_NAMES[mod12(pc - keyCenterPc)];
      break;
    case 'germanic':
      displayNote = GERMANIC_NAMES[pc];
      break;
    case 'english':
    default:
      displayNote = english;
      break;
  }

  return { note: english, displayNote: `${displayNote}` };
}

export function classifyPitchZone(
  centsDeviation: number,
  range: TunerConfig['range']
): { isInTune: boolean; zone: PitchZone } {
  const tolerance = TOLERANCE_RANGE_CENTS[range];
  const absCents = Math.abs(centsDeviation);

  if (absCents <= tolerance) {
    return { isInTune: true, zone: 'in_tune' };
  }
  if (absCents <= tolerance * 2.5) {
    return {
      isInTune: false,
      zone: centsDeviation < 0 ? 'flat_ok' : 'sharp_ok',
    };
  }
  return { isInTune: false, zone: 'out_of_range' };
}

export interface FrequencyIntonationResult {
  note: string;
  displayNote: string;
  octave: number;
  midi: number;
  writtenNote: string;
  writtenOctave: number;
  frequencyHz: number;
  targetHz: number;
  centsDeviation: number;
  isInTune: boolean;
  pitchZone: PitchZone;
  keyCenter: string;
}

/**
 * Evalúa una frecuencia en Hz contra la configuración actual del afinador.
 * Resolución cuantitativa: 0.1 cent.
 */
export function evaluateFrequencyIntonation(
  frequencyHz: number,
  config: TunerConfig
): FrequencyIntonationResult | null {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 16) {
    return null;
  }

  const a4 = Number.isFinite(config.a4_hz) && config.a4_hz > 0 ? config.a4_hz : 440;
  const approxMidi = 69 + 12 * Math.log2(frequencyHz / a4);
  const baseMidi = Math.round(approxMidi);

  // Pick closest target among neighboring semitones under active temperament
  let bestMidi = baseMidi;
  let bestTargetHz = computeTargetFrequencyHz(baseMidi, config);
  let bestAbsCents = Math.abs(1200 * Math.log2(frequencyHz / bestTargetHz));

  for (const delta of [-1, 1]) {
    const candidateMidi = baseMidi + delta;
    const candidateHz = computeTargetFrequencyHz(candidateMidi, config);
    const absCents = Math.abs(1200 * Math.log2(frequencyHz / candidateHz));
    if (absCents < bestAbsCents) {
      bestMidi = candidateMidi;
      bestTargetHz = candidateHz;
      bestAbsCents = absCents;
    }
  }

  const rawCents = 1200 * Math.log2(frequencyHz / bestTargetHz);
  const centsDeviation = roundToTenth(rawCents);
  const { isInTune, zone } = classifyPitchZone(centsDeviation, config.range);

  const pc = mod12(bestMidi);
  const octave = Math.floor(bestMidi / 12) - 1;
  const { note, displayNote } = formatNoteBySystem(
    pc,
    octave,
    config.notation,
    config.key_center_pc
  );

  const transposeShift = TRANSPOSITION_SEMITONES[config.transposition] ?? 0;
  const writtenMidi = bestMidi + transposeShift;
  const writtenPc = mod12(writtenMidi);
  const writtenOctave = Math.floor(writtenMidi / 12) - 1;
  const { displayNote: writtenNote } = formatNoteBySystem(
    writtenPc,
    writtenOctave,
    config.notation,
    mod12(config.key_center_pc + transposeShift)
  );

  const { displayNote: keyCenter } = formatNoteBySystem(
    config.key_center_pc,
    4,
    'english'
  );

  return {
    note,
    displayNote,
    octave,
    midi: bestMidi,
    writtenNote,
    writtenOctave,
    frequencyHz,
    targetHz: bestTargetHz,
    centsDeviation,
    isInTune,
    pitchZone: zone,
    keyCenter,
  };
}

/**
 * Auto-detección de tríadas mayores y menores en posición fundamental,
 * primera inversión o segunda inversión (Sección 2.3 y 7.1).
 */
export function detectTriadKeyCenter(midiNotes: number[]): TriadDetectionResult | null {
  if (!Array.isArray(midiNotes) || midiNotes.length < 3) {
    return null;
  }

  const sorted = [...midiNotes].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (sorted.length < 3) return null;

  const bassPc = mod12(sorted[0]);
  const pcSet = new Set(sorted.map((n) => mod12(n)));
  if (pcSet.size < 3) return null;

  const candidates = Array.from(pcSet);
  for (const rootPc of candidates) {
    const thirdMajor = mod12(rootPc + 4);
    const thirdMinor = mod12(rootPc + 3);
    const fifth = mod12(rootPc + 7);

    if (pcSet.has(fifth) && pcSet.has(thirdMajor)) {
      const inversion: 0 | 1 | 2 =
        bassPc === rootPc ? 0 : bassPc === thirdMajor ? 1 : 2;
      return {
        rootPitchClass: rootPc,
        rootName: ENGLISH_NAMES[rootPc],
        quality: 'major',
        inversion,
      };
    }

    if (pcSet.has(fifth) && pcSet.has(thirdMinor)) {
      const inversion: 0 | 1 | 2 =
        bassPc === rootPc ? 0 : bassPc === thirdMinor ? 1 : 2;
      return {
        rootPitchClass: rootPc,
        rootName: ENGLISH_NAMES[rootPc],
        quality: 'minor',
        inversion,
      };
    }
  }

  return null;
}

export interface DampedPitchSampleInput {
  frequencyHz: number;
  clarity: number;
  rmsAmplitude: number;
  toneBrightness?: number;
  toneConsistency?: number;
  audioTimeSec: number;
}

/**
 * Rastreador de afinación amortiguada gobernado exclusivamente por `audioTimeSec`
 * (cero setInterval / setTimeout).
 */
export class DampedPitchTracker {
  private lastAudioTimeSec: number | null = null;
  private smoothedFreqHz: number | null = null;
  private lastStableMidi: number | null = null;
  private prevNoteMidi: number | null = null;
  private noteStartCents: number | null = null;
  private lastIntervalSemitones: number | null = null;
  private lastIntervalCents: number | null = null;
  private inTuneSustainSec = 0;

  reset(): void {
    this.lastAudioTimeSec = null;
    this.smoothedFreqHz = null;
    this.lastStableMidi = null;
    this.prevNoteMidi = null;
    this.noteStartCents = null;
    this.lastIntervalSemitones = null;
    this.lastIntervalCents = null;
    this.inTuneSustainSec = 0;
  }

  update(input: DampedPitchSampleInput, config: TunerConfig): CurrentPitchPayload | null {
    if (!Number.isFinite(input.frequencyHz) || input.frequencyHz <= 16) {
      return null;
    }

    const dt =
      this.lastAudioTimeSec !== null && input.audioTimeSec >= this.lastAudioTimeSec
        ? Math.min(0.5, input.audioTimeSec - this.lastAudioTimeSec)
        : 0;
    this.lastAudioTimeSec = input.audioTimeSec;

    const tauSec = DAMPING_TAU_SEC[config.damping] ?? DAMPING_TAU_SEC.Normal;

    if (this.smoothedFreqHz === null || dt === 0) {
      this.smoothedFreqHz = input.frequencyHz;
    } else {
      // Si el músico salta más de 1.2 semitonos, seguir inmediatamente la nueva nota
      const jumpSemitones = Math.abs(12 * Math.log2(input.frequencyHz / this.smoothedFreqHz));
      if (jumpSemitones > 1.2) {
        this.smoothedFreqHz = input.frequencyHz;
      } else {
        const alpha = 1 - Math.exp(-dt / Math.max(0.01, tauSec));
        this.smoothedFreqHz =
          this.smoothedFreqHz + alpha * (input.frequencyHz - this.smoothedFreqHz);
      }
    }

    const evalRes = evaluateFrequencyIntonation(this.smoothedFreqHz, config);
    if (!evalRes) return null;

    if (this.lastStableMidi !== evalRes.midi) {
      if (this.lastStableMidi !== null) {
        this.prevNoteMidi = this.lastStableMidi;
        this.lastIntervalSemitones = evalRes.midi - this.prevNoteMidi;
        this.lastIntervalCents = roundToTenth(this.lastIntervalSemitones * 100);
      }
      this.lastStableMidi = evalRes.midi;
      this.noteStartCents = evalRes.centsDeviation;
      this.inTuneSustainSec = evalRes.isInTune ? dt : 0;
    } else {
      this.inTuneSustainSec = evalRes.isInTune ? this.inTuneSustainSec + dt : 0;
    }

    return {
      note: evalRes.note,
      display_note: evalRes.displayNote,
      octave: evalRes.octave,
      midi: evalRes.midi,
      written_note: evalRes.writtenNote,
      written_octave: evalRes.writtenOctave,
      frequency_hz: Math.round(evalRes.frequencyHz * 100) / 100,
      target_hz: Math.round(evalRes.targetHz * 100) / 100,
      cents_deviation: evalRes.centsDeviation,
      is_in_tune: evalRes.isInTune,
      pitch_zone: evalRes.pitchZone,
      temperament: config.temperament,
      key_center: evalRes.keyCenter,
      clarity: Math.max(0, Math.min(1, input.clarity)),
      rms_amplitude: Math.max(0, Math.min(1, input.rmsAmplitude)),
      tone_brightness: Math.max(0, Math.min(1, input.toneBrightness ?? 0.5)),
      tone_consistency: Math.max(0, Math.min(1, input.toneConsistency ?? 0.5)),
      in_tune_sustain_sec: Math.round(this.inTuneSustainSec * 1000) / 1000,
      note_start_cents: this.noteStartCents,
      last_interval_semitones: this.lastIntervalSemitones,
      last_interval_cents: this.lastIntervalCents,
      audio_time_sec: input.audioTimeSec,
    };
  }
}
