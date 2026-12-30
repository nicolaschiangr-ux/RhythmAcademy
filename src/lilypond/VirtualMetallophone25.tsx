import { useEffect, useState } from 'react';

export const METALLOPHONE_MIDI_START = 60; // Do4
export const METALLOPHONE_MIDI_END = 84; // Do6

export interface MetallophoneBar {
  midi: number;
  pitchClass: number;
  octave: number;
  anglo: string;
  solfege: string;
  isAccidental: boolean;
  isNaturalSemitoneEdge: boolean; // Mi (4), Fa (5), Si (11), Do (0)
  keyHint?: string;
}

const ANGLO_BY_PC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SOLFEGE_BY_PC = [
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

const PC_KEYBOARD_MAP: Record<string, number> = {
  KeyA: 60, // Do4
  KeyS: 62, // Re4
  KeyD: 64, // Mi4
  KeyF: 65, // Fa4
  KeyG: 67, // Sol4
  KeyH: 69, // La4
  KeyJ: 71, // Si4
  KeyK: 72, // Do5
};

const KEY_HINT_BY_MIDI: Record<number, string> = {
  60: 'A',
  62: 'S',
  64: 'D',
  65: 'F',
  67: 'G',
  69: 'H',
  71: 'J',
  72: 'K',
};

export const METALLOPHONE_25_BARS: readonly MetallophoneBar[] = Array.from(
  { length: METALLOPHONE_MIDI_END - METALLOPHONE_MIDI_START + 1 },
  (_, idx) => {
    const midi = METALLOPHONE_MIDI_START + idx;
    const pitchClass = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    const angloName = ANGLO_BY_PC[pitchClass];
    const solfegeName = SOLFEGE_BY_PC[pitchClass];
    return {
      midi,
      pitchClass,
      octave,
      anglo: `${angloName}${octave}`,
      solfege: `${solfegeName}${octave}`,
      isAccidental: angloName.includes('#'),
      isNaturalSemitoneEdge:
        pitchClass === 4 || pitchClass === 5 || pitchClass === 11 || pitchClass === 0,
      keyHint: KEY_HINT_BY_MIDI[midi],
    };
  }
);

const NATURAL_BARS = METALLOPHONE_25_BARS.filter((b) => !b.isAccidental);
const ACCIDENTAL_BARS = METALLOPHONE_25_BARS.filter((b) => b.isAccidental);

export interface VirtualMetallophone25Props {
  open: boolean;
  onToggleOpen: (next: boolean) => void;
  activeMidis: number[];
  expectedMidis?: number[];
  lastHitFeedback?: { midi: number; status: 'exact' | 'attention' | 'error' } | null;
  onStrikeMidi: (midi: number) => void;
  onReleaseMidi: (midi: number) => void;
  keyboardEnabled: boolean;
  onToggleKeyboard: (next: boolean) => void;
  isMelodicExercise?: boolean;
  disabled?: boolean;
}

export function VirtualMetallophone25({
  open,
  onToggleOpen,
  activeMidis,
  expectedMidis = [],
  lastHitFeedback = null,
  onStrikeMidi,
  onReleaseMidi,
  keyboardEnabled,
  onToggleKeyboard,
  isMelodicExercise = true,
  disabled = false,
}: VirtualMetallophone25Props) {
  const [pressedMidis, setPressedMidis] = useState<Set<number>>(new Set());
  const [showSemitones, setShowSemitones] = useState<boolean>(true);

  const activeSet = new Set(activeMidis);
  const expectedSet = new Set(expectedMidis);
  const effectiveKeyboardEnabled = Boolean(open && keyboardEnabled && isMelodicExercise && !disabled);

  useEffect(() => {
    if (!effectiveKeyboardEnabled) return;

    const handleDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const midi = PC_KEYBOARD_MAP[e.code];
      if (midi === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      setPressedMidis((prev) => {
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
      onStrikeMidi(midi);
    };

    const handleUp = (e: KeyboardEvent) => {
      const midi = PC_KEYBOARD_MAP[e.code];
      if (midi === undefined) return;
      e.stopPropagation();
      setPressedMidis((prev) => {
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
      onReleaseMidi(midi);
    };

    window.addEventListener('keydown', handleDown, true);
    window.addEventListener('keyup', handleUp, true);
    return () => {
      window.removeEventListener('keydown', handleDown, true);
      window.removeEventListener('keyup', handleUp, true);
    };
  }, [effectiveKeyboardEnabled, onStrikeMidi, onReleaseMidi]);

  const handleBarDown = (midi: number) => {
    if (disabled) return;
    setPressedMidis((prev) => {
      const next = new Set(prev);
      next.add(midi);
      return next;
    });
    onStrikeMidi(midi);
  };

  const handleBarUp = (midi: number) => {
    setPressedMidis((prev) => {
      if (!prev.has(midi)) return prev;
      const next = new Set(prev);
      next.delete(midi);
      return next;
    });
    onReleaseMidi(midi);
  };

  const renderBar = (bar: MetallophoneBar) => {
    const isActive = activeSet.has(bar.midi);
    const isExpected = expectedSet.has(bar.midi);
    const isPressed = pressedMidis.has(bar.midi);
    const feedback = lastHitFeedback?.midi === bar.midi ? lastHitFeedback.status : null;
    // Slight physical length scaling: low notes taller, high notes shorter
    const normPos = (bar.midi - METALLOPHONE_MIDI_START) / (METALLOPHONE_MIDI_END - METALLOPHONE_MIDI_START);
    const barHeight = bar.isAccidental
      ? Math.round(68 - normPos * 18)
      : Math.round(98 - normPos * 28);

    const classes = [
      'vm25-bar',
      bar.isAccidental ? 'is-sharp' : 'is-natural',
      showSemitones && bar.isNaturalSemitoneEdge ? 'is-semitone' : '',
      isActive ? 'is-active' : '',
      isExpected ? 'is-expected' : '',
      isPressed ? 'is-pressed' : '',
      feedback ? `fb-${feedback}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        key={bar.midi}
        type="button"
        disabled={disabled}
        data-midi={bar.midi}
        className={classes}
        style={{ height: `${barHeight}px` }}
        aria-label={`${bar.solfege} (${bar.anglo}, MIDI ${bar.midi})`}
        onPointerDown={() => handleBarDown(bar.midi)}
        onPointerUp={() => handleBarUp(bar.midi)}
        onPointerLeave={() => {
          if (pressedMidis.has(bar.midi)) handleBarUp(bar.midi);
        }}
      >
        <span className="vm25-solfege">{bar.solfege.replace(/[0-9]/g, '')}</span>
        <span className="vm25-anglo tabular">{bar.anglo}</span>
        {effectiveKeyboardEnabled && bar.keyHint && (
          <kbd className="vm25-keyhint">{bar.keyHint}</kbd>
        )}
      </button>
    );
  };

  return (
    <div className="vm25-shell" aria-label="Metalófono Cromático Virtual de 25 placas DUA">
      <div className="vm25-header">
        <div className="vm25-title-group">
          <button
            type="button"
            className={`chip-btn ${open ? 'active' : ''}`}
            aria-expanded={open}
            onClick={() => onToggleOpen(!open)}
          >
            {open ? '▾ Ocultar Metalófono 25 placas DUA' : '▸ Metalófono 25 placas DUA (Do4–Do6)'}
          </button>
          <span className="vm25-meta tabular">25 placas cromáticas · MIDI 60–84</span>
        </div>

        {open && (
          <div className="vm25-toggles">
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={showSemitones}
                onChange={(e) => setShowSemitones(e.target.checked)}
              />
              <span>Semitonos Mi–Fa / Si–Do</span>
            </label>
            <button
              type="button"
              className={`chip-btn ${effectiveKeyboardEnabled ? 'active' : ''}`}
              aria-pressed={effectiveKeyboardEnabled}
              disabled={!isMelodicExercise || disabled}
              title={
                isMelodicExercise
                  ? 'Mapea teclas A–K a la octava Do4–Do5 (desactiva Espacio/F/J rítmico para evitar colisiones)'
                  : 'Ejercicio rítmico activo: el teclado PC usa Espacio / J / F (haz clic en las placas para vista previa)'
              }
              onClick={() => onToggleKeyboard(!keyboardEnabled)}
            >
              {isMelodicExercise
                ? effectiveKeyboardEnabled
                  ? 'Teclado → Metalófono (A–K activo)'
                  : 'Teclado → Metalófono (A–K)'
                : 'A–K desactivado (modo rítmico)'}
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="vm25-board">
          <div className="vm25-row vm25-row-sharps" aria-label="Placas alteradas">
            {ACCIDENTAL_BARS.map(renderBar)}
          </div>
          <div className="vm25-row vm25-row-naturals" aria-label="Placas naturales Do4 a Do6">
            {NATURAL_BARS.map(renderBar)}
          </div>
          <div className="vm25-legend">
            <span>
              <i className="vm25-swatch expected" /> Nota objetivo
            </span>
            <span>
              <i className="vm25-swatch active" /> Sonando en partitura
            </span>
            <span>
              <i className="vm25-swatch exact" /> Exacta (#0E6027)
            </span>
            <span>
              <i className="vm25-swatch error" /> Altura incorrecta (#B24600)
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
