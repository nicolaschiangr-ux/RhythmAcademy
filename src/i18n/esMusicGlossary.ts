/**
 * Glosario bilingüe canónico ES/EN verificado contra GNU LilyPond 2.26.0
 * (`music-glossary.pdf`, 58/58 entradas verificadas por auditoría independiente,
 * más 6 términos técnicos verificados en `internals.pdf` / `learning.es.pdf`).
 */

import type { ErrorCategory, StructuralErrorType } from '@rhythm-academy/judge-core';

export interface MusicGlossaryEntry {
  readonly id: number;
  readonly category: string;
  readonly en: string;
  readonly es: string;
  readonly citation: string;
}

export const ES_MUSIC_GLOSSARY: readonly MusicGlossaryEntry[] = [
  { id: 1, category: 'Figuras', en: 'whole note / semibreve', es: 'redonda', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 2, category: 'Figuras', en: 'half note / minim', es: 'blanca', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 3, category: 'Figuras', en: 'quarter note / crotchet', es: 'negra', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 4, category: 'Figuras', en: 'eighth note / quaver', es: 'corchea', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 5, category: 'Figuras', en: 'sixteenth note / semiquaver', es: 'semicorchea', citation: 'music-glossary.pdf §2, p. 85' },
  { id: 6, category: 'Figuras', en: 'thirty-second note', es: 'fusa', citation: 'music-glossary.pdf §2, p. 85' },
  { id: 7, category: 'Figuras', en: 'dot (augmentation dot)', es: 'puntillo', citation: 'music-glossary.pdf §1.100, p. 26' },
  { id: 8, category: 'Figuras', en: 'dotted note', es: 'nota con puntillo', citation: 'music-glossary.pdf §1.101, p. 27' },
  { id: 9, category: 'Figuras', en: 'triplet', es: 'tresillo', citation: 'music-glossary.pdf §1.330, p. 81' },
  { id: 10, category: 'Figuras', en: 'tuplet', es: 'grupo de valoración especial', citation: 'music-glossary.pdf §1.333, p. 81' },
  { id: 11, category: 'Figuras', en: 'grace notes', es: 'notas de adorno', citation: 'music-glossary.pdf §1.147, p. 37' },
  { id: 12, category: 'Silencios', en: 'whole rest', es: 'silencio de redonda', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 13, category: 'Silencios', en: 'half rest', es: 'silencio de blanca', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 14, category: 'Silencios', en: 'quarter rest', es: 'silencio de negra', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 15, category: 'Silencios', en: 'eighth rest', es: 'silencio de corchea', citation: 'music-glossary.pdf §2, p. 84' },
  { id: 16, category: 'Silencios', en: 'sixteenth rest', es: 'silencio de semicorchea', citation: 'music-glossary.pdf §2, p. 85' },
  { id: 17, category: 'Silencios', en: 'multi-measure rest', es: 'silencio multicompás', citation: 'music-glossary.pdf §1.215, p. 54' },
  { id: 18, category: 'Compás y ritmo', en: 'beat', es: 'tiempo / parte (de compás)', citation: 'music-glossary.pdf §1.37, p. 10' },
  { id: 19, category: 'Compás y ritmo', en: 'measure', es: 'compás', citation: 'music-glossary.pdf §1.190, p. 47' },
  { id: 20, category: 'Compás y ritmo', en: 'meter', es: 'métrica / compás', citation: 'music-glossary.pdf §1.199, p. 50' },
  { id: 21, category: 'Compás y ritmo', en: 'time signature', es: 'indicación de compás', citation: 'music-glossary.pdf §1.320, p. 78' },
  { id: 22, category: 'Compás y ritmo', en: 'simple meter', es: 'compás simple (de subdivisión binaria)', citation: 'music-glossary.pdf §1.279, p. 70' },
  { id: 23, category: 'Compás y ritmo', en: 'compound meter', es: 'compás compuesto (de subdivisión ternaria)', citation: 'music-glossary.pdf §1.66, p. 18' },
  { id: 24, category: 'Compás y ritmo', en: 'duple meter', es: 'tiempo binario', citation: 'music-glossary.pdf §1.109, p. 28' },
  { id: 25, category: 'Compás y ritmo', en: 'polymetric time signature', es: 'indicación de compás polimétrico', citation: 'music-glossary.pdf §1.245, p. 61' },
  { id: 26, category: 'Compás y ritmo', en: 'anacrusis / pickup / upbeat', es: 'anacrusa', citation: 'music-glossary.pdf §1.17, p. 6' },
  { id: 27, category: 'Compás y ritmo', en: 'syncopation', es: 'síncopa', citation: 'music-glossary.pdf §1.306, p. 75' },
  { id: 28, category: 'Compás y ritmo', en: 'rhythm', es: 'ritmo', citation: 'music-glossary.pdf §1.262, p. 66' },
  { id: 29, category: 'Articulación', en: 'articulation', es: 'articulación', citation: 'music-glossary.pdf §1.23, p. 8' },
  { id: 30, category: 'Articulación', en: 'accent', es: 'acento', citation: 'music-glossary.pdf §1.4, p. 3' },
  { id: 31, category: 'Articulación', en: 'staccato', es: 'picado (staccato)', citation: 'music-glossary.pdf §1.292, p. 73' },
  { id: 32, category: 'Articulación', en: 'tenuto', es: 'subrayado (tenuto)', citation: 'music-glossary.pdf §1.313, p. 77' },
  { id: 33, category: 'Articulación', en: 'legato', es: 'legato', citation: 'music-glossary.pdf §1.175, p. 44' },
  { id: 34, category: 'Articulación', en: 'portato', es: 'portato', citation: 'music-glossary.pdf §1.247, p. 61' },
  { id: 35, category: 'Articulación', en: 'slur', es: 'ligadura de expresión', citation: 'music-glossary.pdf §1.286, p. 71' },
  { id: 36, category: 'Articulación', en: 'tie', es: 'ligadura de unión (o de prolongación)', citation: 'music-glossary.pdf §1.318, p. 78' },
  { id: 37, category: 'Articulación', en: 'tremolo', es: 'trémolo', citation: 'music-glossary.pdf §1.326, p. 80' },
  { id: 38, category: 'Articulación', en: 'fermata', es: 'calderón', citation: 'music-glossary.pdf §1.128, p. 33' },
  { id: 39, category: 'Dinámica', en: 'dynamics', es: 'dinámica, matices', citation: 'music-glossary.pdf §1.112, p. 28' },
  { id: 40, category: 'Dinámica', en: 'crescendo / decrescendo / diminuendo', es: 'crescendo / decrescendo / diminuendo', citation: 'music-glossary.pdf §1.75, p. 20' },
  { id: 41, category: 'Dinámica', en: 'hairpin', es: 'regulador', citation: 'music-glossary.pdf §1.152, p. 38' },
  { id: 42, category: 'Navegación y tempo', en: 'da capo / dal segno / fine / volta', es: 'da capo / dal segno / fine / vez (1.ª y 2.ª vez)', citation: 'music-glossary.pdf §1.80, p. 21' },
  { id: 43, category: 'Navegación y tempo', en: 'repeat', es: 'repetición', citation: 'music-glossary.pdf §1.260, p. 66' },
  { id: 44, category: 'Navegación y tempo', en: 'accelerando / ritardando', es: 'accelerando / ritardando (retardando)', citation: 'music-glossary.pdf §1.3, p. 2' },
  { id: 45, category: 'Navegación y tempo', en: 'metronome / metronome mark', es: 'metrónomo / indicación metronómica', citation: 'music-glossary.pdf §1.200-1.201, p. 52' },
  { id: 46, category: 'Alturas y armonía', en: 'pitch / accidental / sharp / flat / natural', es: 'altura / alteración accidental / sostenido / bemol / becuadro', citation: 'music-glossary.pdf §1.241, p. 60' },
  { id: 47, category: 'Alturas y armonía', en: 'key / key signature / enharmonic', es: 'tonalidad / armadura (de la clave) / enarmónico', citation: 'music-glossary.pdf §1.168-1.169, p. 43' },
  { id: 48, category: 'Alturas y armonía', en: 'chord / triad / cadence / functional harmony', es: 'acorde / tríada / cadencia / armonía funcional', citation: 'music-glossary.pdf §1.53, p. 14' },
  { id: 49, category: 'Textura', en: 'polyphony / homophony / counterpoint / voice', es: 'polifonía / homofonía / contrapunto / voz', citation: 'music-glossary.pdf §1.246, p. 61' },
  { id: 50, category: 'Grabado (grobs)', en: 'staff / system / bar line / double bar line', es: 'pentagrama (pauta) / sistema / barra (línea divisoria) / doble barra', citation: 'music-glossary.pdf §1.293, p. 73' },
  { id: 51, category: 'Grabado (grobs)', en: 'note head / stem / beam / flag', es: 'cabeza / plica / barra (de corcheas) / corchete', citation: 'music-glossary.pdf §1.221, p. 56' },
  { id: 52, category: 'Grabado (grobs)', en: 'clef / ledger line', es: 'clave / línea adicional', citation: 'music-glossary.pdf §1.58, p. 15' },
  { id: 53, category: 'Ensayo y técnica', en: 'phrasing / expression mark / fingering', es: 'fraseo / expresión / digitación', citation: 'music-glossary.pdf §1.238, p. 60' },
  { id: 54, category: 'Alturas y armonía', en: 'scale / scale degree / interval / octave / unison', es: 'escala / grado (de la escala) / intervalo / octava / unísono', citation: 'music-glossary.pdf §1.265-1.266, p. 67' },
  { id: 55, category: 'Alturas y armonía', en: 'harmony / arpeggio / glissando / trill', es: 'armonía / arpegio / glissando / trino', citation: 'music-glossary.pdf §1.157, p. 39' },
  { id: 56, category: 'Dinámica', en: 'piano / forte / tempo indication', es: 'piano (suave) / forte (fuerte) / indicación de tempo', citation: 'music-glossary.pdf §1.239, p. 60' },
  { id: 57, category: 'Compás y ritmo', en: 'accelerando / adagio / andante / allegro', es: 'accelerando / adagio (lento) / andante / allegro (rápido)', citation: 'music-glossary.pdf §1.8, p. 4' },
  { id: 58, category: 'Nombres de altura', en: 'c, d, e, f, g, a, b + sharp/flat', es: 'do, re, mi, fa, sol, la, si + sostenido / bemol', citation: 'music-glossary.pdf §3, p. 87' },
] as const;

export const TECHNICAL_GLOSSARY_EXT: readonly Omit<MusicGlossaryEntry, 'id'>[] = [
  { category: 'Articulación técnica', en: 'marcato', es: 'marcato / acento fuerte (^)', citation: 'internals.pdf §2.1.3, p. 104' },
  { category: 'Articulación técnica', en: 'staccatissimo', es: 'staccatissimo / muy picado', citation: 'internals.pdf §2.1.3, p. 106' },
  { category: 'Grabado técnico', en: 'RehearsalMark', es: 'marca de ensayo', citation: 'internals.pdf §3.1.109, p. 711' },
  { category: 'Grabado técnico', en: 'AccidentalPlacement', es: 'posicionamiento de alteraciones', citation: 'internals.pdf §3.1.3, p. 560; learning.es.pdf §5.7.1, p. 133' },
  { category: 'Grabado técnico', en: 'MultiMeasureRest', es: 'silencio multicompás (grob)', citation: 'internals.pdf §3.1.91, p. 686' },
  { category: 'Práctica RhythmAcademy', en: 'bar silencing / gap-click / ghost note', es: 'supresión periódica de compases / pulso intermitente / ataque espurio (nota fantasma)', citation: 'v4StudioTypes.ts / evaluator.ts' },
] as const;

export const TENDENCY_LABELS_ES = {
  rushing: 'Anticipado (precipitado)',
  dragging: 'Retrasado',
  balanced: 'Equilibrado',
} as const;

export const ERROR_CATEGORY_LABELS_ES: Record<ErrorCategory, string> = {
  timing: 'Precisión temporal',
  articulation_duration: 'Articulación / duración',
  dynamics: 'Dinámica y matices',
  ghost_note: 'Ataques espurios (notas fantasma)',
  pitch: 'Altura (afinación)',
};

export const STRUCTURAL_ERROR_LABELS_ES: Record<StructuralErrorType, string> = {
  subdivision_stretched: 'Subdivisión alargada',
  subdivision_compressed: 'Subdivisión comprimida',
  rushed_rest: 'Silencio precipitado',
  omitted_figure: 'Figura omitida',
};
