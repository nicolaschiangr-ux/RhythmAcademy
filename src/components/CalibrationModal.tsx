import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CALIBRATION_DISCARD_TAPS,
  CALIBRATION_TARGET_TAPS,
  type CalibrationStatus,
  type IAudioEngine,
  type MicCalibration,
} from '../engine/AudioBridge';

interface CalibrationModalProps {
  open: boolean;
  engine: IAudioEngine;
  onClose: () => void;
  onSaved: (offsetMs: number, micCal: MicCalibration) => void;
}

type ModalTab = 'latency' | 'microphone';

export function CalibrationModal({ open, engine, onClose, onSaved }: CalibrationModalProps) {
  const [tab, setTab] = useState<ModalTab>('latency');

  // Latency calibration state
  const [calibrating, setCalibrating] = useState(false);
  const [status, setStatus] = useState<CalibrationStatus>({
    totalTaps: 0,
    discardedTaps: 0,
    targetTaps: CALIBRATION_TARGET_TAPS,
    lastErrorMs: null,
    medianOffsetMs: null,
    rawErrorsMs: [],
    complete: false,
  });
  const [manualOffsetMs, setManualOffsetMs] = useState<number>(0);
  const [beatFlash, setBeatFlash] = useState(false);
  const beatFlashTimerRef = useRef<number>(0);

  // Microphone dynamic calibration state
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [ppRms, setPpRms] = useState<number>(0.015);
  const [ffRms, setFfRms] = useState<number>(0.25);
  const [capturingTarget, setCapturingTarget] = useState<'pp' | 'ff' | null>(null);
  const latestRmsRef = useRef<number>(0);
  const latestPeakRef = useRef<number>(0);
  const captureSamplesRef = useRef<number[]>([]);
  const meterBarRef = useRef<HTMLDivElement | null>(null);
  const meterTextRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setManualOffsetMs(engine.getCalibrationOffsetMs());
    const storedMic = engine.getMicCalibration();
    setPpRms(storedMic.ppRms);
    setFfRms(storedMic.ffRms);
    setStatus({
      totalTaps: 0,
      discardedTaps: 0,
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: null,
      medianOffsetMs: null,
      rawErrorsMs: [],
      complete: false,
    });
    setCalibrating(false);
    setMicError(null);
  }, [open, engine]);

  // Listen to worklet beat notifications for subtle visual flash (no timers)
  useEffect(() => {
    if (!open) return;
    const unsubBeat = engine.onLatencyBeat(() => {
      beatFlashTimerRef.current = performance.now();
      setBeatFlash(true);
    });
    const unsubMic = engine.onMicLevel((sample) => {
      latestRmsRef.current = sample.rms;
      latestPeakRef.current = sample.peak;
      if (capturingTarget) {
        captureSamplesRef.current.push(sample.rms);
      }
    });
    return () => {
      unsubBeat();
      unsubMic();
    };
  }, [open, engine, capturingTarget]);

  // Smooth rAF loop for live mic meter & visual beat flash decay
  useEffect(() => {
    if (!open) return;
    let rafId = 0;

    const tick = () => {
      if (beatFlashTimerRef.current > 0 && performance.now() - beatFlashTimerRef.current > 110) {
        beatFlashTimerRef.current = 0;
        setBeatFlash(false);
      }

      if (meterBarRef.current) {
        const rms = latestRmsRef.current;
        const db = rms > 1e-5 ? 20 * Math.log10(rms) : -60;
        const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
        meterBarRef.current.style.width = `${pct.toFixed(1)}%`;
      }
      if (meterTextRef.current) {
        meterTextRef.current.textContent = latestRmsRef.current.toFixed(4);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  const handleStopCalibration = useCallback(async () => {
    setCalibrating(false);
    await engine.stopLatencyCalibration();
  }, [engine]);

  const handleStartCalibration = useCallback(async () => {
    setStatus({
      totalTaps: 0,
      discardedTaps: 0,
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: null,
      medianOffsetMs: null,
      rawErrorsMs: [],
      complete: false,
    });
    setCalibrating(true);
    await engine.startLatencyCalibration(100);
  }, [engine]);

  const handleTap = useCallback(async () => {
    if (!calibrating) return;
    const next = await engine.tapCalibration();
    setStatus(next);
    if (next.complete && next.medianOffsetMs !== null) {
      setCalibrating(false);
      setManualOffsetMs(next.medianOffsetMs);
    }
  }, [calibrating, engine]);

  // Capture Spacebar inside modal during latency calibration
  useEffect(() => {
    if (!open || !calibrating) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space' || e.code === 'KeyJ' || e.code === 'KeyF') {
        e.preventDefault();
        e.stopPropagation();
        void handleTap();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, calibrating, handleTap]);

  const handleToggleMic = async () => {
    setMicError(null);
    if (micActive) {
      await engine.stopMic();
      setMicActive(false);
      setCapturingTarget(null);
      return;
    }
    const ok = await engine.startMic();
    if (!ok) {
      setMicError('No se pudo acceder al micrófono. Verifica los permisos del navegador.');
      return;
    }
    setMicActive(true);
  };

  const handleStartCapture = (target: 'pp' | 'ff') => {
    captureSamplesRef.current = [];
    setCapturingTarget(target);
  };

  const handleFinishCapture = () => {
    if (!capturingTarget) return;
    const samples = captureSamplesRef.current.filter((v) => v > 0.0002);
    if (samples.length > 0) {
      // For pp take median, for ff take 85th percentile to capture real forte peak
      samples.sort((a, b) => a - b);
      const idx =
        capturingTarget === 'pp'
          ? Math.floor(samples.length * 0.5)
          : Math.min(samples.length - 1, Math.floor(samples.length * 0.85));
      const measured = Math.round(samples[idx] * 10000) / 10000;
      if (capturingTarget === 'pp') {
        setPpRms(measured);
        if (ffRms <= measured) {
          setFfRms(Math.round((measured * 4) * 10000) / 10000);
        }
      } else {
        setFfRms(Math.max(ppRms + 0.01, measured));
      }
    }
    setCapturingTarget(null);
  };

  const handleSaveAndClose = async () => {
    if (calibrating) {
      await handleStopCalibration();
    }
    const safeMic: MicCalibration = {
      ppRms: Math.max(0.0005, ppRms),
      ffRms: Math.max(ppRms + 0.001, ffRms),
    };
    await engine.setCalibrationOffsetMs(manualOffsetMs);
    await engine.setMicCalibration(safeMic);
    if (micActive && engine.getInputSource() !== 'microphone') {
      await engine.stopMic();
      setMicActive(false);
    }
    onSaved(manualOffsetMs, safeMic);
    onClose();
  };

  const handleCancel = async () => {
    if (calibrating) {
      await handleStopCalibration();
    }
    if (micActive && engine.getInputSource() !== 'microphone') {
      await engine.stopMic();
      setMicActive(false);
    }
    onClose();
  };

  if (!open) return null;

  const dynamicRatio = ppRms > 0 ? (ffRms / ppRms).toFixed(1) : '—';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cal-title">
      <div className="modal-panel">
        <header className="modal-header">
          <div>
            <h2 id="cal-title">Calibración de sistema</h2>
            <p className="modal-subtitle">
              Compensación exacta de latencia audio/entrada y rango dinámico de micrófono
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={() => void handleCancel()}
            aria-label="Cerrar calibración"
          >
            ✕
          </button>
        </header>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'latency' ? 'active' : ''}`}
            onClick={() => setTab('latency')}
          >
            Latencia (16 golpes)
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'microphone' ? 'active' : ''}`}
            onClick={() => {
              if (calibrating) void handleStopCalibration();
              setTab('microphone');
            }}
          >
            Micrófono (pp / ff)
          </button>
        </div>

        <div className="modal-body">
          {tab === 'latency' && (
            <div className="cal-section">
              <p className="cal-desc">
                Pulsa <kbd>Espacio</kbd> exactamente sobre el clic del metrónomo (100 BPM) durante{' '}
                <strong>{CALIBRATION_TARGET_TAPS} golpes</strong>. Los primeros{' '}
                <strong>{CALIBRATION_DISCARD_TAPS} golpes</strong> se descartan como calentamiento y
                se calcula la mediana exacta de los 12 restantes.
              </p>

              <div className="cal-pulse-row">
                <span
                  className={`cal-pulse-dot ${beatFlash ? 'flash' : ''}`}
                  aria-hidden="true"
                />
                <div className="cal-tap-grid">
                  {Array.from({ length: CALIBRATION_TARGET_TAPS }).map((_, idx) => {
                    const isWarmup = idx < CALIBRATION_DISCARD_TAPS;
                    const filled = idx < status.totalTaps;
                    return (
                      <div
                        key={idx}
                        className={`cal-tap-cell ${isWarmup ? 'warmup' : ''} ${
                          filled ? 'filled' : ''
                        }`}
                        title={
                          filled
                            ? `Golpe ${idx + 1}: ${status.rawErrorsMs[idx]?.toFixed(1)} ms${
                                isWarmup ? ' (descartado)' : ''
                              }`
                            : `Golpe ${idx + 1}`
                        }
                      >
                        {idx + 1}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="cal-metrics-strip">
                <div className="metric-box">
                  <span className="metric-label">Último golpe</span>
                  <span className="metric-value tabular">
                    {status.lastErrorMs !== null
                      ? `${status.lastErrorMs > 0 ? '+' : ''}${status.lastErrorMs.toFixed(1)} ms`
                      : '—'}
                  </span>
                </div>
                <div className="metric-box">
                  <span className="metric-label">Mediana (5..16)</span>
                  <span className="metric-value tabular accent-green">
                    {status.medianOffsetMs !== null
                      ? `${status.medianOffsetMs > 0 ? '+' : ''}${status.medianOffsetMs.toFixed(1)} ms`
                      : '—'}
                  </span>
                </div>
                <div className="metric-box">
                  <span className="metric-label">Progreso</span>
                  <span className="metric-value tabular">
                    {status.totalTaps} / {CALIBRATION_TARGET_TAPS}
                  </span>
                </div>
              </div>

              <div className="cal-actions-row">
                {!calibrating ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleStartCalibration()}
                  >
                    Iniciar metrónomo de calibración
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void handleTap()}
                    >
                      Marcar golpe (Espacio)
                    </button>
                    <button
                      type="button"
                      className="btn-hairline"
                      onClick={() => void handleStopCalibration()}
                    >
                      Detener
                    </button>
                  </>
                )}
              </div>

              <div className="cal-manual-row">
                <label htmlFor="manual-offset-input">Offset activo (ms)</label>
                <input
                  id="manual-offset-input"
                  type="number"
                  step={0.5}
                  value={manualOffsetMs}
                  onChange={(e) => setManualOffsetMs(Number(e.target.value) || 0)}
                  className="input-editorial tabular"
                />
                <span className="cal-hint">
                  Valor positivo compensa retardo del dispositivo de entrada.
                </span>
              </div>
            </div>
          )}

          {tab === 'microphone' && (
            <div className="cal-section">
              <p className="cal-desc">
                Activa el micrófono y registra un nivel <strong>pp</strong> (pianissimo) y un nivel{' '}
                <strong>ff</strong> (fortissimo) para normalizar la detección de dinámicas en el
                AudioWorklet.
              </p>

              {micError && <div className="cal-error">{micError}</div>}

              <div className="cal-actions-row">
                <button
                  type="button"
                  className={micActive ? 'btn-hairline' : 'btn-primary'}
                  onClick={() => void handleToggleMic()}
                >
                  {micActive ? 'Desactivar monitor de micrófono' : 'Activar micrófono'}
                </button>
              </div>

              <div className="mic-meter-block">
                <div className="mic-meter-header">
                  <span>Nivel RMS en vivo</span>
                  <span className="tabular" ref={meterTextRef}>
                    0.0000
                  </span>
                </div>
                <div className="mic-meter-track">
                  <div className="mic-meter-fill" ref={meterBarRef} />
                </div>
              </div>

              <div className="mic-cal-grid">
                <div className="mic-cal-card">
                  <span className="metric-label">Referencia pp (pianissimo)</span>
                  <strong className="metric-value tabular">{ppRms.toFixed(4)} RMS</strong>
                  {capturingTarget === 'pp' ? (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={handleFinishCapture}
                    >
                      Fijar pp ahora
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-hairline btn-sm"
                      disabled={!micActive}
                      onClick={() => handleStartCapture('pp')}
                    >
                      Capturar pp
                    </button>
                  )}
                </div>

                <div className="mic-cal-card">
                  <span className="metric-label">Referencia ff (fortissimo)</span>
                  <strong className="metric-value tabular">{ffRms.toFixed(4)} RMS</strong>
                  {capturingTarget === 'ff' ? (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={handleFinishCapture}
                    >
                      Fijar ff ahora
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-hairline btn-sm"
                      disabled={!micActive}
                      onClick={() => handleStartCapture('ff')}
                    >
                      Capturar ff
                    </button>
                  )}
                </div>
              </div>

              <div className="cal-hint-row">
                <span>Rango dinámico calibrado: {dynamicRatio}× (ff / pp)</span>
              </div>
            </div>
          )}
        </div>

        <footer className="modal-footer">
          <button type="button" className="btn-hairline" onClick={() => void handleCancel()}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={() => void handleSaveAndClose()}>
            Guardar calibración
          </button>
        </footer>
      </div>
    </div>
  );
}
