import { useCallback, useEffect, useRef, useState } from 'react';

interface VirtualPianoKeyboardProps {
  onNoteOn: (midi: number) => void;
  onNoteOff: (midi: number) => void;
  disabled?: boolean;
  keyboardEnabled?: boolean;
}

interface PianoKeyDef {
  midi: number;
  label: string;
  scientific: string;
  code: string;
  keyLabel: string;
  isBlack: boolean;
  /** Left offset in percentage across 8 white keys for black keys */
  leftPct?: number;
}

const WHITE_KEYS: PianoKeyDef[] = [
  { midi: 60, label: 'Do4', scientific: 'C4', code: 'KeyA', keyLabel: 'A', isBlack: false },
  { midi: 62, label: 'Re4', scientific: 'D4', code: 'KeyS', keyLabel: 'S', isBlack: false },
  { midi: 64, label: 'Mi4', scientific: 'E4', code: 'KeyD', keyLabel: 'D', isBlack: false },
  { midi: 65, label: 'Fa4', scientific: 'F4', code: 'KeyF', keyLabel: 'F', isBlack: false },
  { midi: 67, label: 'Sol4', scientific: 'G4', code: 'KeyG', keyLabel: 'G', isBlack: false },
  { midi: 69, label: 'La4', scientific: 'A4', code: 'KeyH', keyLabel: 'H', isBlack: false },
  { midi: 71, label: 'Si4', scientific: 'B4', code: 'KeyJ', keyLabel: 'J', isBlack: false },
  { midi: 72, label: 'Do5', scientific: 'C5', code: 'KeyK', keyLabel: 'K', isBlack: false },
];

// Positioned cleanly over the boundaries of the 8 white keys (each 12.5% wide)
const BLACK_KEYS: PianoKeyDef[] = [
  { midi: 61, label: 'Do#', scientific: 'C#4', code: 'KeyW', keyLabel: 'W', isBlack: true, leftPct: 12.5 * 1 },
  { midi: 63, label: 'Re#', scientific: 'D#4', code: 'KeyE', keyLabel: 'E', isBlack: true, leftPct: 12.5 * 2 },
  { midi: 66, label: 'Fa#', scientific: 'F#4', code: 'KeyT', keyLabel: 'T', isBlack: true, leftPct: 12.5 * 4 },
  { midi: 68, label: 'Sol#', scientific: 'G#4', code: 'KeyY', keyLabel: 'Y', isBlack: true, leftPct: 12.5 * 5 },
  { midi: 70, label: 'La#', scientific: 'A#4', code: 'KeyU', keyLabel: 'U', isBlack: true, leftPct: 12.5 * 6 },
];

const KEY_CODE_TO_MIDI: Readonly<Record<string, number>> = Object.fromEntries(
  [...WHITE_KEYS, ...BLACK_KEYS].map((k) => [k.code, k.midi])
);

export function getMidiForPianoKeyCode(code: string): number | null {
  return KEY_CODE_TO_MIDI[code] ?? null;
}

export function VirtualPianoKeyboard({
  onNoteOn,
  onNoteOff,
  disabled = false,
  keyboardEnabled = true,
}: VirtualPianoKeyboardProps) {
  const [activeMidis, setActiveMidis] = useState<Set<number>>(() => new Set());
  const pointerToMidiRef = useRef<Map<number, number>>(new Map());
  const keyCodeToMidiRef = useRef<Map<string, number>>(new Map());
  const activeMidisRef = useRef<Set<number>>(new Set());

  const releaseMidi = useCallback(
    (midi: number) => {
      if (!activeMidisRef.current.has(midi)) return;
      // Keep pressed if another pointer or PC key is still holding the same note
      let stillHeld = false;
      pointerToMidiRef.current.forEach((m) => {
        if (m === midi) stillHeld = true;
      });
      keyCodeToMidiRef.current.forEach((m) => {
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

  const pressMidiDirect = useCallback(
    (midi: number) => {
      if (disabled) return;
      if (!activeMidisRef.current.has(midi)) {
        const next = new Set(activeMidisRef.current);
        next.add(midi);
        activeMidisRef.current = next;
        setActiveMidis(next);
        onNoteOn(midi);
      }
    },
    [disabled, onNoteOn]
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
      pressMidiDirect(midi);
    },
    [disabled, pressMidiDirect, releaseMidi]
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

  // Physical PC keyboard bindings (A–K white keys, W/E/T/Y/U sharps)
  useEffect(() => {
    if (!keyboardEnabled || disabled) return;

    const isEditableTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      return Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'SELECT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable)
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      const midi = getMidiForPianoKeyCode(e.code);
      if (midi === null) return;
      e.preventDefault();
      keyCodeToMidiRef.current.set(e.code, midi);
      pressMidiDirect(midi);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const midi = keyCodeToMidiRef.current.get(e.code);
      if (midi === undefined) return;
      keyCodeToMidiRef.current.delete(e.code);
      releaseMidi(midi);
    };

    const releaseAllKeys = () => {
      const held = Array.from(keyCodeToMidiRef.current.values());
      keyCodeToMidiRef.current.clear();
      held.forEach((midi) => releaseMidi(midi));
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllKeys);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllKeys);
      releaseAllKeys();
    };
  }, [keyboardEnabled, disabled, pressMidiDirect, releaseMidi]);

  // Safety cleanup so no virtual note stays stuck on unmount
  useEffect(() => {
    return () => {
      pointerToMidiRef.current.clear();
      keyCodeToMidiRef.current.clear();
      activeMidisRef.current.forEach((midi) => onNoteOff(midi));
      activeMidisRef.current.clear();
    };
  }, [onNoteOff]);

  return (
    <div className="virtual-piano-wrap" aria-label="Teclado virtual Do4 a Do5">
      <div className="virtual-piano-header">
        <span className="field-label">
          Teclado virtual · Do4–Do5 (clic/táctil o teclas A–K / W–U)
        </span>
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
                aria-label={`${k.label} (${k.scientific}, tecla ${k.keyLabel})`}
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
                <span className="piano-key-inner">
                  <kbd className="piano-key-kbd">{k.keyLabel}</kbd>
                  <span className="piano-key-label">{k.label}</span>
                </span>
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
              aria-label={`${k.label} (${k.scientific}, tecla ${k.keyLabel})`}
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
              <span className="piano-key-inner">
                <kbd className="piano-key-kbd black">{k.keyLabel}</kbd>
                <span className="piano-key-black-label">{k.label}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
