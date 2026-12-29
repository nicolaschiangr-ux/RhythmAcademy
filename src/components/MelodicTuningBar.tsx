import type { DetectedPitchSample } from '../contracts/v2Types';

interface MelodicTuningBarProps {
  sample: DetectedPitchSample | null;
  octaveAgnostic: boolean;
}

const SCI_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SOLFEGE_NAMES = [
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
];

function formatPitchLabels(midi: number): { scientific: string; solfege: string } {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return {
    scientific: `${SCI_NAMES[pc]}${octave}`,
    solfege: `${SOLFEGE_NAMES[pc]}${octave}`,
  };
}

export function MelodicTuningBar({ sample, octaveAgnostic }: MelodicTuningBarProps) {
  const hasSignal = Boolean(sample && sample.frequencyHz > 0);
  const cents = hasSignal ? sample!.centsOff : 0;
  const absCents = Math.abs(cents);
  const clampedCents = Math.max(-50, Math.min(50, cents));
  const positionPct = 50 + clampedCents;

  let toneColor = '#5c5c5c';
  let statusText = 'ESPERANDO SEÑAL';
  let statusClass = 'idle';

  if (hasSignal) {
    if (absCents <= 20) {
      toneColor = '#15803D';
      statusText = 'AFINADO';
      statusClass = 'in-tune';
    } else if (absCents <= 40) {
      toneColor = '#B45309';
      statusText = cents < 0 ? 'LIGERAMENTE PLANO' : 'LIGERAMENTE AGUDO';
      statusClass = 'warn';
    } else {
      toneColor = '#B91C1C';
      statusText = cents < 0 ? 'PLANO' : 'AGUDO';
      statusClass = 'off';
    }
  }

  const labels = hasSignal ? formatPitchLabels(sample!.midiNote) : null;
  const sign = hasSignal && cents > 0 ? '+' : '';

  return (
    <div className="melodic-tuning-bar" role="status" aria-live="polite" aria-label="Afinación en vivo">
      <div className="tuning-readout">
        <strong className="tuning-note" style={{ color: hasSignal ? '#111111' : '#5c5c5c' }}>
          {labels ? `${labels.solfege} · ${labels.scientific}` : '—'}
        </strong>
        <span className="tuning-hz tabular">
          {hasSignal ? `${sample!.frequencyHz.toFixed(1)} Hz` : '0.0 Hz'}
        </span>
        {octaveAgnostic && <span className="tuning-octave-pill">Octava libre</span>}
      </div>

      <div className="tuning-meter-wrap">
        <span className="tuning-bound tabular">−50¢</span>
        <div className="tuning-track">
          <div className="tuning-center-zone" aria-hidden="true" />
          <div className="tuning-center-line" aria-hidden="true" />
          {hasSignal && (
            <div
              className="tuning-needle"
              style={{
                left: `${positionPct}%`,
                backgroundColor: toneColor,
              }}
              aria-hidden="true"
            />
          )}
        </div>
        <span className="tuning-bound tabular">+50¢</span>
      </div>

      <div className={`tuning-status-pill ${statusClass}`} style={{ color: toneColor, borderColor: toneColor }}>
        <span className="tabular">{hasSignal ? `${sign}${Math.round(cents)}¢` : '— ¢'}</span>
        <span>{statusText}</span>
      </div>
    </div>
  );
}
