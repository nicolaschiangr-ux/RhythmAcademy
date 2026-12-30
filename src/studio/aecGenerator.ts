/**
 * RhythmAcademy v4.1.0 — Auto Exercise Creator (AEC) -> MusicXML 4.0.
 *
 * Genera ejercicios deterministas de:
 *   - Intervalos (m2..P8) con `2xRootLength` e `IntervalsReturnToRoot`.
 *   - Escalas / Acordes con direcciones (`Up`, `Down`, `Up/Down`, `Down/Up`) y `GalamianTurn`.
 *   - Serie Armónica / Lip Slurs (parciales 1..8 sobre fundamental).
 *
 * La salida MusicXML 4.0 es 100% compatible con `compileMusicXML` y Verovio WASM.
 */

import { ENGLISH_NAMES, mod12 } from '../engine/dsp/temperament';

export type AecExerciseType = 'interval' | 'scale' | 'harmonic_series';
export type AecDirection = 'up' | 'down' | 'up_down' | 'down_up';

export type AecScalePatternId =
  | 'major'
  | 'natural_minor'
  | 'pentatonic_major'
  | 'dorian'
  | 'mixolydian'
  | 'major_triad'
  | 'minor_triad';

export interface AecExerciseConfig {
  type: AecExerciseType;
  rootMidi: number; // ej. 60 = C4 (para lip slurs ej. 48 = C3 o 58 = Bb3)
  direction: AecDirection;
  bpm: number;
  intervalSemitones: number; // para 'interval': 1..12
  scalePattern: AecScalePatternId;
  maxHarmonicPartial: number; // 3..8 para 'harmonic_series'
  includeIntermediatePartials: boolean;
  doubleRootLength: boolean;
  returnToRoot: boolean;
  galamianTurn: boolean;
}

export interface AecGeneratedNote {
  midi: number;
  durationQuarters: number;
  label: string;
}

export interface AecExerciseResult {
  title: string;
  notes: AecGeneratedNote[];
  musicXml: string;
}

export const AEC_SCALE_PATTERNS: Record<AecScalePatternId, { label: string; steps: number[] }> = {
  major: { label: 'Escala Mayor', steps: [0, 2, 4, 5, 7, 9, 11, 12] },
  natural_minor: { label: 'Menor Natural', steps: [0, 2, 3, 5, 7, 8, 10, 12] },
  pentatonic_major: { label: 'Pentatónica Mayor', steps: [0, 2, 4, 7, 9, 12] },
  dorian: { label: 'Modo Dórico', steps: [0, 2, 3, 5, 7, 9, 10, 12] },
  mixolydian: { label: 'Modo Mixolidio', steps: [0, 2, 4, 5, 7, 9, 10, 12] },
  major_triad: { label: 'Arpegio Mayor', steps: [0, 4, 7, 12] },
  minor_triad: { label: 'Arpegio Menor', steps: [0, 3, 7, 12] },
};

const INTERVAL_NAMES: Record<number, string> = {
  1: 'm2',
  2: 'M2',
  3: 'm3',
  4: 'M3',
  5: 'P4',
  6: 'TT',
  7: 'P5',
  8: 'm6',
  9: 'M6',
  10: 'm7',
  11: 'M7',
  12: 'P8',
};

const STEP_MAP: Array<{ step: string; alter: number }> = [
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

function midiToLabel(midi: number): string {
  const pc = mod12(midi);
  const oct = Math.floor(midi / 12) - 1;
  return `${ENGLISH_NAMES[pc]}${oct}`;
}

function applyDirection(seq: number[], direction: AecDirection): number[] {
  if (seq.length <= 1) return [...seq];
  const rev = [...seq].reverse();
  switch (direction) {
    case 'down':
      return rev;
    case 'up_down':
      return [...seq, ...rev.slice(1)];
    case 'down_up':
      return [...rev, ...seq.slice(1)];
    case 'up':
    default:
      return [...seq];
  }
}

export function createDefaultAecConfig(): AecExerciseConfig {
  return {
    type: 'scale',
    rootMidi: 60,
    direction: 'up_down',
    bpm: 96,
    intervalSemitones: 7,
    scalePattern: 'major',
    maxHarmonicPartial: 6,
    includeIntermediatePartials: true,
    doubleRootLength: true,
    returnToRoot: false,
    galamianTurn: false,
  };
}

export function buildAecMusicXML(cfg: AecExerciseConfig): AecExerciseResult {
  const rootMidi = Math.max(36, Math.min(84, Math.round(cfg.rootMidi)));
  const bpm = Math.max(40, Math.min(220, Math.round(cfg.bpm)));
  let midiSeq: number[] = [];
  let title = '';

  if (cfg.type === 'interval') {
    const semi = Math.max(1, Math.min(12, Math.round(cfg.intervalSemitones)));
    const pair = [rootMidi, rootMidi + semi];
    midiSeq = applyDirection(pair, cfg.direction);
    if (cfg.returnToRoot && midiSeq[midiSeq.length - 1] !== rootMidi) {
      midiSeq.push(rootMidi);
    }
    title = `AEC Intervalo ${INTERVAL_NAMES[semi] ?? `${semi}st`} (${midiToLabel(rootMidi)})`;
  } else if (cfg.type === 'harmonic_series') {
    const maxP = Math.max(3, Math.min(8, Math.round(cfg.maxHarmonicPartial)));
    const partials: number[] = [];
    const baseFundHz = 440 * Math.pow(2, (rootMidi - 69) / 12);
    for (let p = 1; p <= maxP; p++) {
      if (!cfg.includeIntermediatePartials && p > 2 && p % 2 !== 0 && p !== maxP) {
        continue;
      }
      const pMidi = Math.round(69 + 12 * Math.log2((baseFundHz * p) / 440));
      partials.push(Math.min(96, pMidi));
    }
    midiSeq = applyDirection(partials, cfg.direction);
    title = `AEC Lip Slurs (Parciales 1–${maxP}, ${midiToLabel(rootMidi)})`;
  } else {
    const pat = AEC_SCALE_PATTERNS[cfg.scalePattern] ?? AEC_SCALE_PATTERNS.major;
    const baseSeq = pat.steps.map((s) => rootMidi + s);
    if (cfg.galamianTurn && baseSeq.length >= 4) {
      // Giro clásico tipo Galamian: añade nota superior de vuelta antes de descender
      const top = baseSeq[baseSeq.length - 1];
      const belowTop = baseSeq[baseSeq.length - 2];
      const turn = [top, belowTop, top];
      midiSeq = [...baseSeq.slice(0, -1), ...turn, ...[...baseSeq].reverse().slice(1)];
    } else {
      midiSeq = applyDirection(baseSeq, cfg.direction);
    }

    if (cfg.returnToRoot) {
      const interleaved: number[] = [];
      for (const m of midiSeq) {
        interleaved.push(m);
        if (m !== rootMidi) interleaved.push(rootMidi);
      }
      midiSeq = interleaved;
    }
    title = `AEC ${pat.label} (${midiToLabel(rootMidi)})`;
  }

  // Asegurar longitud mínima múltiple de compás 4/4 (en negras)
  const notes: AecGeneratedNote[] = midiSeq.map((midi) => {
    const isRoot = midi % 12 === rootMidi % 12;
    const dur = cfg.doubleRootLength && isRoot ? 2 : 1;
    return {
      midi,
      durationQuarters: dur,
      label: midiToLabel(midi),
    };
  });

  // Agrupar exactamente en compases 4/4 usando enteros (divisions = 1 negra por beat)
  const measures: Array<Array<{ note: AecGeneratedNote | null; dur: number }>> = [];
  let currentMeasure: Array<{ note: AecGeneratedNote | null; dur: number }> = [];
  let beatsInMeasure = 0;

  for (const n of notes) {
    let remaining = n.durationQuarters;
    while (remaining > 0) {
      const space = 4 - beatsInMeasure;
      const take = Math.min(remaining, space);
      currentMeasure.push({ note: n, dur: take });
      beatsInMeasure += take;
      remaining -= take;
      if (beatsInMeasure === 4) {
        measures.push(currentMeasure);
        currentMeasure = [];
        beatsInMeasure = 0;
      }
    }
  }
  if (beatsInMeasure > 0) {
    while (beatsInMeasure < 4) {
      currentMeasure.push({ note: null, dur: 1 });
      beatsInMeasure += 1;
    }
    measures.push(currentMeasure);
  }

  let noteCounter = 1;
  const clefSign = rootMidi < 55 ? 'F' : 'G';
  const clefLine = clefSign === 'F' ? 4 : 2;

  const measureXml = measures
    .map((items, mIdx) => {
      const mNum = mIdx + 1;
      const attrs =
        mIdx === 0
          ? `
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>${clefSign}</sign><line>${clefLine}</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type>
        <sound tempo="${bpm}"/>
      </direction>`
          : '';

      const notesXml = items
        .map((it) => {
          const id = `aec_n${noteCounter++}`;
          const typeTag = it.dur >= 2 ? 'half' : 'quarter';
          if (!it.note) {
            return `      <note id="${id}"><rest/><duration>${it.dur}</duration><voice>1</voice><type>${typeTag}</type></note>`;
          }
          const pc = mod12(it.note.midi);
          const oct = Math.floor(it.note.midi / 12) - 1;
          const info = STEP_MAP[pc];
          const alterXml = info.alter !== 0 ? `<alter>${info.alter}</alter>` : '';
          return `      <note id="${id}"><pitch><step>${info.step}</step>${alterXml}<octave>${oct}</octave></pitch><duration>${it.dur}</duration><voice>1</voice><type>${typeTag}</type></note>`;
        })
        .join('\n');

      return `    <measure number="${mNum}">${attrs}\n${notesXml}\n    </measure>`;
    })
    .join('\n');

  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const musicXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${safeTitle}</work-title></work>
  <identification><creator type="composer">RhythmAcademy AEC v4.1</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>AEC</part-name></score-part>
  </part-list>
  <part id="P1">
${measureXml}
  </part>
</score-partwise>`;

  return { title, notes, musicXml };
}
