import { useCallback, useEffect, useRef, useState } from 'react';

interface VirtualPianoKeyboardProps {
  onNoteOn: (midi: number) => void;
  onNoteOff: (midi: number) => void;
  disabled?: boolean;
}

interface PianoKeyDef {
  midi: number;
  label: string;
  scientific: string;
  isBlack: boolean;
  /** Left offset in percentage across 8 white keys for black keys */
  leftPct?: number;
}

const WHITE_KEYS: PianoKeyDef[] = [
  { midi: 60, label: 'Do4', scientific: 'C4', isBlack: false },
  { midi: 62, label: 'Re4', scientific: 'D4', isBlack: false },
  { midi: 64, label: 'Mi4', scientific: 'E4', isBlack: false },
  { midi: 65, label: 'Fa4', scientific: 'F4', isBlack: false },
  { midi: 67, label: 'Sol4', scientific: 'G4', isBlack: false },
  { midi: 69, label: 'La4', scientific: 'A4', isBlack: false },
  { midi: 71, label: 'Si4', scientific: 'B4', isBlack: false },
  { midi: 72, label: 'Do5', scientific: 'C5', isBlack: false },
];

// Positioned cleanly over the boundaries of the 8 white keys (each 12.5% wide)
const BLACK_KEYS: PianoKeyDef[] = [
  { midi: 61, label: 'Do#', scientific: 'C#4', isBlack: true, leftPct: 12.5 * 1 },
  { midi: 63, label: 'Re#', scientific: 'D#4', isBlack: true, leftPct: 12.5 * 2 },
  { midi: 66, label: 'Fa#', scientific: 'F#4', isBlack: true, leftPct: 12.5 * 4 },
  { midi: 68, label: 'Sol#', scientific: 'G#4', isBlack: true, leftPct: 12.5 * 5 },
  { midi: 70, label: 'La#', scientific: 'A#4', isBlack: true, leftPct: 12.5 * 6 },
];

export function VirtualPianoKeyboard({
  onNoteOn,
  onNoteOff,
  disabled = false,
}: VirtualPianoKeyboardProps) {
  const [activeMidis, setActiveMidis] = useState<Set<number>>(() => new Set());
  const pointerToMidiRef = useRef<Map<number, number>>(new Map());
  const activeMidisRef = useRef<Set<number>>(new Set());

  const releaseMidi = useCallback(
    (midi: number) => {
      if (!activeMidisRef.current.has(midi)) return;
      // Keep pressed if another pointer is still holding the same key
      let stillHeld = false;
      pointerToMidiRef.current.forEach((m) => {
        if (m === midi) stillHeld = true;
      });
      if (stillHeld) return;

      const next = new Set(activeMidisRef.current);
      next.delete(midi);
      activeMidisRef.current = next;
      setActiveMidis(next);
      onNoteOff(midi);
    },
    [onNoteOff]
  );

  const pressMidi = useCallback(
    (pointerId: number, midi: number) => {
      if (disabled) return;
      const prev = pointerToMidiRef.current.get(pointerId);
      if (prev !== undefined && prev !== midi) {
        pointerToMidiRef.current.delete(pointerId);
        releaseMidi(prev);
      }
      pointerToMidiRef.current.set(pointerId, midi);
      if (!activeMidisRef.current.has(midi)) {
        const next = new Set(activeMidisRef.current);
        next.add(midi);
        activeMidisRef.current = next;
        setActiveMidis(next);
        onNoteOn(midi);
      }
    },
    [disabled, onNoteOn, releaseMidi]
  );

  const handlePointerRelease = useCallback(
    (pointerId: number) => {
      const midi = pointerToMidiRef.current.get(pointerId);
      if (midi === undefined) return;
      pointerToMidiRef.current.delete(pointerId);
      releaseMidi(midi);
    },
    [releaseMidi]
  );

  // Safety cleanup so no virtual note stays stuck on unmount
  useEffect(() => {
    return () => {
      pointerToMidiRef.current.clear();
      activeMidisRef.current.forEach((midi) => onNoteOff(midi));
      activeMidisRef.current.clear();
    };
  }, [onNoteOff]);

  return (
    <div className="virtual-piano-wrap" aria-label="Teclado táctil Do4 a Do5">
      <div className="virtual-piano-header">
        <span className="field-label">Teclado táctil · Do4–Do5 (fallback sin micrófono/MIDI)</span>
      </div>
      <div className="virtual-piano-keys">
        <div className="piano-whites-row">
          {WHITE_KEYS.map((k) => {
            const pressed = activeMidis.has(k.midi);
            return (
              <button
                key={k.midi}
                type="button"
                disabled={disabled}
                aria-label={`${k.label} (${k.scientific})`}
                aria-pressed={pressed}
                className={`piano-key-white ${pressed ? 'pressed' : ''}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  pressMidi(e.pointerId, k.midi);
                }}
                onPointerUp={(e) => handlePointerRelease(e.pointerId)}
                onPointerCancel={(e) => handlePointerRelease(e.pointerId)}
                onPointerLeave={(e) => handlePointerRelease(e.pointerId)}
              >
                <span className="piano-key-label">{k.label}</span>
              </button>
            );
          })}
        </div>

        {BLACK_KEYS.map((k) => {
          const pressed = activeMidis.has(k.midi);
          return (
            <button
              key={k.midi}
              type="button"
              disabled={disabled}
              aria-label={`${k.label} (${k.scientific})`}
              aria-pressed={pressed}
              className={`piano-key-black ${pressed ? 'pressed' : ''}`}
              style={{ left: `${k.leftPct}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                pressMidi(e.pointerId, k.midi);
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                handlePointerRelease(e.pointerId);
              }}
              onPointerCancel={(e) => {
                e.stopPropagation();
                handlePointerRelease(e.pointerId);
              }}
              onPointerLeave={(e) => {
                e.stopPropagation();
                handlePointerRelease(e.pointerId);
              }}
            >
              <span className="piano-key-black-label">{k.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
