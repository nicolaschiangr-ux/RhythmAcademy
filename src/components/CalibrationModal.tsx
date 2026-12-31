import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CALIBRATION_DISCARD_TAPS,
  CALIBRATION_TARGET_TAPS,
  DEVICE_LATENCY_BOUNDS,
  evaluateHumanCalibration,
  type CalibrationDeviceType,
  type CalibrationResultV2,
  type CalibrationStatus,
  type IAudioEngine,
  type MicCalibration,
} from '../engine/AudioBridge';
import type { TeacherPreset } from '../contracts/v2Types';
import {
  deleteTeacherPreset,
  loadTeacherLockState,
  loadTeacherPresets,
  saveTeacherLockState,
  saveTeacherPreset,
  verifyTeacherLockPin,
} from '../classroom/storage';
import {
  createCalibrationModalController,
  type CalibrationModalController,
  type CalibrationModalTab,
} from './calibrationModalLifecycle';

interface CalibrationModalProps {
  open: boolean;
  engine: IAudioEngine;
  onClose: () => void;
  onSaved: (offsetMs: number, micCal: MicCalibration) => void;
  hideTeacherControls?: boolean;
}

type ModalTab = CalibrationModalTab;

const DEVICE_OPTIONS: CalibrationDeviceType[] = [
  'usb_keyboard',
  'usb_midi',
  'mic',
  'bluetooth',
];

function formatSignedMs(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)} ms`;
}

export function CalibrationModal({
  open,
  engine,
  onClose,
  onSaved,
  hideTeacherControls = false,
}: CalibrationModalProps) {
  const [tab, setTab] = useState<ModalTab>('loopback');

  // Teacher lock & presets
  const [locked, setLocked] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [presets, setPresets] = useState<TeacherPreset[]>([]);
  const [newPresetLabel, setNewPresetLabel] = useState('');

  // Shared offset / quality state
  const [deviceType, setDeviceType] = useState<CalibrationDeviceType>('usb_keyboard');
  const [savedOffsetMs, setSavedOffsetMs] = useState<number>(0);
  const [draftOffsetMs, setDraftOffsetMs] = useState<number>(0);
  const [activeResult, setActiveResult] = useState<CalibrationResultV2 | null>(null);

  // Loopback state
  const [loopbackRunning, setLoopbackRunning] = useState(false);
  const [loopbackError, setLoopbackError] = useState<string | null>(null);

  // Audio-only (human) calibration state
  const [calibrating, setCalibrating] = useState(false);
  const [visualFlashEnabled, setVisualFlashEnabled] = useState(false); // OFF by default!
  const [status, setStatus] = useState<CalibrationStatus>({
    totalTaps: 0,
    discardedTaps: 0,
    targetTaps: CALIBRATION_TARGET_TAPS,
    lastErrorMs: null,
    medianOffsetMs: null,
    rawErrorsMs: [],
    complete: false,
    result: null,
  });
  const [beatFlash, setBeatFlash] = useState(false);
  const beatFlashTimerRef = useRef<number>(0);

  // Microphone dynamic calibration state
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [ppRms, setPpRms] = useState<number>(0.015);
  const [ffRms, setFfRms] = useState<number>(0.25);
  const [capturingTarget, setCapturingTarget] = useState<'pp' | 'ff' | null>(null);
  const latestRmsRef = useRef<number>(0);
  const captureSamplesRef = useRef<number[]>([]);
  const meterBarRef = useRef<HTMLDivElement | null>(null);
  const meterTextRef = useRef<HTMLSpanElement | null>(null);
  const micActiveRef = useRef<boolean>(false);
  const calibratingRef = useRef<boolean>(false);
  const loopbackRunningRef = useRef<boolean>(false);
  const controllerRef = useRef<CalibrationModalController | null>(null);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  useEffect(() => {
    calibratingRef.current = calibrating;
  }, [calibrating]);

  useEffect(() => {
    loopbackRunningRef.current = loopbackRunning;
  }, [loopbackRunning]);

  useEffect(() => {
    controllerRef.current = createCalibrationModalController(engine, {
      onCalibratingChange: (next) => {
        calibratingRef.current = next;
        setCalibrating(next);
      },
      onLoopbackRunningChange: (next) => {
        loopbackRunningRef.current = next;
        setLoopbackRunning(next);
      },
      onMicActiveChange: (next) => {
        micActiveRef.current = next;
        setMicActive(next);
        if (!next) setCapturingTarget(null);
      },
      onStatusChange: setStatus,
      onResultChange: setActiveResult,
      onDraftOffsetChange: setDraftOffsetMs,
      onTabChange: setTab,
    });
  }, [engine]);

  // Guaranteed cleanup on modal close (`open: true -> false`) and component unmount.
  useEffect(() => {
    if (!open) return;
    return () => {
      beatFlashTimerRef.current = 0;
      setBeatFlash(false);
      const ctrl = controllerRef.current;
      if (ctrl) {
        void ctrl.teardown(micActiveRef.current);
      } else {
        void engine.stopLatencyCalibration();
        if (micActiveRef.current && engine.getInputSource() !== 'microphone') {
          void engine.stopMic();
        }
      }
    };
  }, [open, engine]);

  useEffect(() => {
    if (!open) return;
    const currentOffset = engine.getCalibrationOffsetMs();
    setSavedOffsetMs(currentOffset);
    setDraftOffsetMs(currentOffset);
    setDeviceType(engine.getCalibrationDeviceType());
    setActiveResult(engine.getLastCalibrationResult());

    const storedMic = engine.getMicCalibration();
    setPpRms(storedMic.ppRms);
    setFfRms(storedMic.ffRms);

    const lockState = loadTeacherLockState();
    setLocked(lockState.locked || engine.isTeacherLocked());
    setHasPin(Boolean(lockState.pin));
    setPinInput('');
    setLockMessage(null);
    setPresets(loadTeacherPresets());

    setStatus({
      totalTaps: 0,
      discardedTaps: 0,
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: null,
      medianOffsetMs: null,
      rawErrorsMs: [],
      complete: false,
      result: null,
    });
    setVisualFlashEnabled(false); // Strictly disabled by default in Solo Oído
    setCalibrating(false);
    setLoopbackRunning(false);
    setLoopbackError(null);
    setMicError(null);
  }, [open, engine]);

  useEffect(() => {
    if (!open) return;
    const unsubBeat = engine.onLatencyBeat(() => {
      if (visualFlashEnabled) {
        beatFlashTimerRef.current = performance.now();
        setBeatFlash(true);
      }
    });
    const unsubMic = engine.onMicLevel((sample) => {
      latestRmsRef.current = sample.rms;
      if (capturingTarget) {
        captureSamplesRef.current.push(sample.rms);
      }
    });
    return () => {
      unsubBeat();
      unsubMic();
    };
  }, [open, engine, capturingTarget, visualFlashEnabled]);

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

  const handleToggleLock = () => {
    setLockMessage(null);
    const trimmed = pinInput.trim();
    if (!locked) {
      if (trimmed.length < 4 && !hasPin) {
        setLockMessage('Define un PIN de al menos 4 dígitos/caracteres para bloquear.');
        return;
      }
      const nextState = saveTeacherLockState({
        locked: true,
        pin: trimmed || loadTeacherLockState().pin,
      });
      engine.setTeacherLock(true, nextState.pin ?? undefined);
      setLocked(true);
      setHasPin(Boolean(nextState.pin));
      setPinInput('');
      setLockMessage('Candado activado: los estudiantes solo pueden visualizar el offset.');
    } else {
      if (hasPin && !verifyTeacherLockPin(trimmed) && !engine.verifyTeacherPin(trimmed)) {
        setLockMessage('PIN incorrecto. El offset permanece bloqueado.');
        return;
      }
      saveTeacherLockState({ locked: false, pin: loadTeacherLockState().pin });
      engine.setTeacherLock(false, trimmed || undefined);
      setLocked(false);
      setPinInput('');
      setLockMessage('Candado desbloqueado.');
    }
  };

  const handleSavePreset = () => {
    if (locked) return;
    const label = newPresetLabel.trim();
    if (!label) {
      setLockMessage('Ingresa un nombre de equipo/aula para guardar el preset.');
      return;
    }
    const next = saveTeacherPreset({
      label,
      device_type: deviceType,
      offset_ms: draftOffsetMs,
    });
    setPresets(next);
    setNewPresetLabel('');
    setLockMessage(`Preset "${label}" guardado.`);
  };

  const handleApplyPreset = (preset: TeacherPreset) => {
    if (locked) return;
    setDeviceType(preset.device_type);
    engine.setCalibrationDeviceType(preset.device_type);
    setDraftOffsetMs(preset.offset_ms);
    setActiveResult(null);
    setLockMessage(`Preset "${preset.label}" cargado (${formatSignedMs(preset.offset_ms)}).`);
  };

  const handleDeletePreset = (id: string) => {
    if (locked) return;
    setPresets(deleteTeacherPreset(id));
  };

  const handleDeviceTypeChange = (next: CalibrationDeviceType) => {
    setDeviceType(next);
    engine.setCalibrationDeviceType(next);
    if (status.rawErrorsMs.length > CALIBRATION_DISCARD_TAPS) {
      const reeval = evaluateHumanCalibration(status.rawErrorsMs, next, {
        discardCount: CALIBRATION_DISCARD_TAPS,
        lockedByTeacher: locked,
      });
      setActiveResult(reeval);
    }
  };

  const handleRunLoopback = async () => {
    if (locked) return;
    setLoopbackError(null);
    if (calibratingRef.current || loopbackRunningRef.current) {
      await handleStopCalibration();
    }
    loopbackRunningRef.current = true;
    setLoopbackRunning(true);
    try {
      const result = await engine.runLoopbackCalibration();
      setActiveResult(result);
      if (result.quality !== 'unstable') {
        setDraftOffsetMs(result.offset_ms);
        if (result.quality === 'valid') {
          setSavedOffsetMs(result.offset_ms);
        }
      }
    } catch (err) {
      setLoopbackError(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la calibración loopback. Verifica micrófono y volumen.'
      );
    } finally {
      loopbackRunningRef.current = false;
      setLoopbackRunning(false);
    }
  };

  const handleStopCalibration = useCallback(async () => {
    calibratingRef.current = false;
    loopbackRunningRef.current = false;
    setCalibrating(false);
    setLoopbackRunning(false);
    const ctrl = controllerRef.current;
    if (ctrl) {
      await ctrl.stopCalibration();
    } else {
      await engine.stopLatencyCalibration();
    }
  }, [engine]);

  const handleStartCalibration = useCallback(async () => {
    if (locked) return;
    setActiveResult(null);
    setStatus({
      totalTaps: 0,
      discardedTaps: 0,
      targetTaps: CALIBRATION_TARGET_TAPS,
      lastErrorMs: null,
      medianOffsetMs: null,
      rawErrorsMs: [],
      complete: false,
      result: null,
    });
    const ctrl = controllerRef.current;
    if (ctrl) {
      await ctrl.startAudioOnly(100);
    } else {
      await engine.stopLatencyCalibration();
      calibratingRef.current = true;
      setCalibrating(true);
      await engine.startLatencyCalibration(100);
    }
  }, [engine, locked]);

  const handleTap = useCallback(async () => {
    if (!calibratingRef.current || locked) return;
    const ctrl = controllerRef.current;
    if (ctrl) {
      await ctrl.recordTap({ deviceType, locked, savedOffsetMs });
      return;
    }
    const next = await engine.tapCalibration();
    setStatus(next);
    if (next.complete) {
      calibratingRef.current = false;
      setCalibrating(false);
      await engine.stopLatencyCalibration();
      const evalResult =
        next.result ??
        evaluateHumanCalibration(next.rawErrorsMs, deviceType, {
          discardCount: CALIBRATION_DISCARD_TAPS,
          lockedByTeacher: locked,
        });
      setActiveResult(evalResult);
      // Do NOT overwrite offset when quality is unstable (>18 ms MAD/SD)
      if (evalResult.quality !== 'unstable') {
        setDraftOffsetMs(evalResult.offset_ms);
      } else {
        setDraftOffsetMs(savedOffsetMs);
      }
    }
  }, [locked, engine, deviceType, savedOffsetMs]);

  const handleSelectTab = useCallback(
    async (nextTab: ModalTab) => {
      if (nextTab === tab) return;
      const ctrl = controllerRef.current;
      if (ctrl) {
        await ctrl.switchTab(nextTab, tab, micActiveRef.current);
      } else {
        if (calibratingRef.current || loopbackRunningRef.current) {
          await handleStopCalibration();
        }
        if (tab === 'microphone' && micActiveRef.current && engine.getInputSource() !== 'microphone') {
          await engine.stopMic();
          micActiveRef.current = false;
          setMicActive(false);
          setCapturingTarget(null);
        }
        setTab(nextTab);
      }
    },
    [tab, engine, handleStopCalibration]
  );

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
      samples.sort((a, b) => a - b);
      const idx =
        capturingTarget === 'pp'
          ? Math.floor(samples.length * 0.5)
          : Math.min(samples.length - 1, Math.floor(samples.length * 0.85));
      const measured = Math.round(samples[idx] * 10000) / 10000;
      if (capturingTarget === 'pp') {
        setPpRms(measured);
        if (ffRms <= measured) {
          setFfRms(Math.round(measured * 4 * 10000) / 10000);
        }
      } else {
        setFfRms(Math.max(ppRms + 0.01, measured));
      }
    }
    setCapturingTarget(null);
  };

  const isUnstableRejected = activeResult?.quality === 'unstable';
  const saveDisabled = locked || isUnstableRejected || loopbackRunning;

  const handleSaveAndClose = async () => {
    if (saveDisabled) return;
    const ctrl = controllerRef.current;
    if (ctrl) {
      await ctrl.stopCalibration();
    } else if (calibratingRef.current || loopbackRunningRef.current) {
      await handleStopCalibration();
    }
    const safeMic: MicCalibration = {
      ppRms: Math.max(0.0005, ppRms),
      ffRms: Math.max(ppRms + 0.001, ffRms),
    };
    await engine.setCalibrationOffsetMs(draftOffsetMs);
    await engine.setMicCalibration(safeMic);
    if (micActiveRef.current && engine.getInputSource() !== 'microphone') {
      await engine.stopMic();
      micActiveRef.current = false;
      setMicActive(false);
    }
    onSaved(draftOffsetMs, safeMic);
    onClose();
  };

  const handleCancel = useCallback(async () => {
    const ctrl = controllerRef.current;
    if (ctrl) {
      await ctrl.teardown(micActiveRef.current);
    } else {
      await handleStopCalibration();
      if (micActiveRef.current && engine.getInputSource() !== 'microphone') {
        await engine.stopMic();
        micActiveRef.current = false;
        setMicActive(false);
      }
    }
    onClose();
  }, [engine, handleStopCalibration, onClose]);

  useEffect(() => {
    if (!open) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        void handleCancel();
      }
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [open, handleCancel]);

  if (!open) return null;

  const bounds = DEVICE_LATENCY_BOUNDS[deviceType];
  const dynamicRatio = ppRms > 0 ? (ffRms / ppRms).toFixed(1) : '—';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cal-title">
      <div className="modal-panel modal-panel-wide">
        <header className="modal-header">
          <div>
            <h2 id="cal-title">Calibración profesional de latencia</h2>
            <p className="modal-subtitle">
              Loopback acústico sin sesgo humano, modo solo oído y rango dinámico de micrófono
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

        {/* Teacher Lock Bar */}
        {!hideTeacherControls ? (
          <div className={`teacher-lock-bar ${locked ? 'locked' : ''}`}>
            <div className="teacher-lock-status">
              <span>{locked ? 'Candado de Docente: ACTIVO (solo lectura)' : 'Candado de Docente: desbloqueado'}</span>
              <span className="pill-offset tabular">
                Offset guardado: {formatSignedMs(savedOffsetMs)}
              </span>
            </div>
            <div className="teacher-lock-controls">
              <input
                type="password"
                className="input-editorial"
                placeholder={locked ? 'PIN docente' : 'PIN (4+ car.)'}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                aria-label="PIN de docente"
              />
              <button type="button" className="btn-hairline btn-sm" onClick={handleToggleLock}>
                {locked ? 'Desbloquear' : 'Bloquear con PIN'}
              </button>
            </div>
          </div>
        ) : (
          locked && (
            <div className="teacher-lock-bar locked">
              <div className="teacher-lock-status">
                <span>Calibración bloqueada por el docente (solo lectura)</span>
                <span className="pill-offset tabular">
                  Offset guardado: {formatSignedMs(savedOffsetMs)}
                </span>
              </div>
            </div>
          )
        )}

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'loopback' ? 'active' : ''}`}
            onClick={() => void handleSelectTab('loopback')}
          >
            Loopback Acústico (Sin sesgo humano)
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'audio_only' ? 'active' : ''}`}
            onClick={() => void handleSelectTab('audio_only')}
          >
            Solo Oído (Teclado USB / MIDI)
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'microphone' ? 'active' : ''}`}
            onClick={() => void handleSelectTab('microphone')}
          >
            Micrófono (pp / ff)
          </button>
        </div>

        <div className="modal-body">
          {lockMessage && <div className="inline-note">{lockMessage}</div>}

          {/* Quality banners */}
          {activeResult?.quality === 'unstable' && (
            <div className="cal-quality-banner unstable" role="alert">
              Calibración rechazada por inestabilidad (MAD {activeResult.mad_ms.toFixed(1)} ms · SD{' '}
              {activeResult.std_dev_ms.toFixed(1)} ms &gt; 18 ms).{' '}
              {activeResult.warning ?? 'Repite la prueba en silencio.'} Se preserva el offset previo (
              {formatSignedMs(savedOffsetMs)}).
            </div>
          )}

          {activeResult?.quality === 'out_of_range' && (
            <div className="cal-quality-banner out_of_range" role="alert">
              Advertencia de rango físico ({bounds.label}):{' '}
              {activeResult.warning ??
                'El offset medido cae fuera del rango esperado (posible audio Bluetooth o driver con buffering alto).'}
            </div>
          )}

          {activeResult?.quality === 'valid' && (
            <div className="cal-quality-banner valid">
              Calibración válida ({activeResult.mode === 'loopback' ? 'Loopback acústico' : 'Solo oído'}):{' '}
              <strong>{formatSignedMs(activeResult.offset_ms)}</strong>
              {activeResult.snr_db !== undefined ? ` · SNR ${activeResult.snr_db.toFixed(1)} dB` : ''}
              {activeResult.confidence !== undefined
                ? ` · Confianza ${(activeResult.confidence * 100).toFixed(0)}%`
                : ''}
            </div>
          )}

          {tab === 'loopback' && (
            <div className="cal-section">
              <p className="cal-desc">
                Emite una secuencia corta de <strong>8 chirps acústicos (800 → 4200 Hz)</strong> y los
                captura simultáneamente por el micrófono mediante correlación cruzada sub-sample.
                Mide la latencia física real del equipo <strong>sin tiempo de reacción humano</strong>.
              </p>

              {loopbackError && <div className="cal-error">{loopbackError}</div>}

              <div className="cal-actions-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={locked || loopbackRunning}
                  onClick={() => void handleRunLoopback()}
                >
                  {loopbackRunning
                    ? 'Emitiendo y midiendo chirps…'
                    : 'Ejecutar calibración loopback (8 chirps)'}
                </button>
                {loopbackRunning && (
                  <button
                    type="button"
                    className="btn-hairline"
                    onClick={() => void handleStopCalibration()}
                  >
                    Detener loopback
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'audio_only' && (
            <div className="cal-section">
              <div className="inline-note warning">
                <strong>Modo solo oído</strong> — cierra los ojos o escucha el pulso sin guía visual
                para evitar sesgo ojo-oído.
              </div>

              <div className="cal-device-bounds">
                <div className="control-group">
                  <label htmlFor="cal-device-select" className="field-label">
                    Dispositivo
                  </label>
                  <select
                    id="cal-device-select"
                    className="select-editorial"
                    value={deviceType}
                    disabled={locked}
                    onChange={(e) => handleDeviceTypeChange(e.target.value as CalibrationDeviceType)}
                  >
                    {DEVICE_OPTIONS.map((dev) => (
                      <option key={dev} value={dev}>
                        {DEVICE_LATENCY_BOUNDS[dev].label}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="tabular">
                  Rango físico esperado: <strong>{bounds.expectedMinMs}–{bounds.expectedMaxMs} ms</strong>{' '}
                  (alerta si &lt; {bounds.alertMinMs} o &gt; {bounds.alertMaxMs} ms)
                </span>
              </div>

              <p className="cal-desc">
                Pulsa <kbd>Espacio</kbd> sobre el clic (100 BPM) durante{' '}
                <strong>{CALIBRATION_TARGET_TAPS} golpes</strong>. Los primeros{' '}
                <strong>{CALIBRATION_DISCARD_TAPS}</strong> se descartan como calentamiento y se
                valida la dispersión (MAD / SD ≤ 18 ms).
              </p>

              <div className="cal-pulse-row">
                <span
                  className={`cal-pulse-dot ${visualFlashEnabled && beatFlash ? 'flash' : ''}`}
                  aria-hidden="true"
                  title={visualFlashEnabled ? 'Guía visual activa' : 'Guía visual desactivada (solo oído)'}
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

              <div className="cal-actions-row">
                {!calibrating ? (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={locked}
                    onClick={() => void handleStartCalibration()}
                  >
                    Iniciar calibración solo oído
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      aria-pressed={true}
                      onClick={() => void handleStopCalibration()}
                    >
                      Detener calibración
                    </button>
                    <button
                      type="button"
                      className="btn-hairline"
                      onClick={() => void handleTap()}
                    >
                      Marcar golpe (Espacio)
                    </button>
                  </>
                )}

                <label className="checkbox-editorial">
                  <input
                    type="checkbox"
                    checked={visualFlashEnabled}
                    disabled={locked}
                    onChange={(e) => setVisualFlashEnabled(e.target.checked)}
                  />
                  <span>Activar parpadeo visual (opcional, desactivado por defecto)</span>
                </label>
              </div>
            </div>
          )}

          {tab !== 'microphone' && (
            <>
              {/* Shared statistical readout */}
              <div className="cal-stats-grid">
                <div className="metric-box">
                  <span className="metric-label">Mediana</span>
                  <span className="metric-value tabular">
                    {activeResult
                      ? formatSignedMs(activeResult.offset_ms)
                      : formatSignedMs(status.medianOffsetMs)}
                  </span>
                </div>
                <div className="metric-box">
                  <span className="metric-label">MAD</span>
                  <span
                    className={`metric-value tabular ${
                      activeResult && activeResult.mad_ms > 18 ? 'accent-red' : ''
                    }`}
                  >
                    {activeResult ? `${activeResult.mad_ms.toFixed(1)} ms` : '—'}
                  </span>
                </div>
                <div className="metric-box">
                  <span className="metric-label">IQR</span>
                  <span className="metric-value tabular">
                    {activeResult ? `${activeResult.iqr_ms.toFixed(1)} ms` : '—'}
                  </span>
                </div>
                <div className="metric-box">
                  <span className="metric-label">SD</span>
                  <span
                    className={`metric-value tabular ${
                      activeResult && activeResult.std_dev_ms > 18 ? 'accent-red' : ''
                    }`}
                  >
                    {activeResult ? `${activeResult.std_dev_ms.toFixed(1)} ms` : '—'}
                  </span>
                </div>
              </div>

              <div className="cal-manual-row">
                <label htmlFor="manual-offset-input">Offset activo (ms)</label>
                <input
                  id="manual-offset-input"
                  type="number"
                  step={0.5}
                  disabled={locked}
                  value={draftOffsetMs}
                  onChange={(e) => setDraftOffsetMs(Number(e.target.value) || 0)}
                  className="input-editorial tabular"
                />
                <span className="cal-hint">
                  Valor positivo compensa retardo del dispositivo de entrada.
                </span>
              </div>

              {/* Presets por equipo */}
              {!hideTeacherControls && (
                <div className="cal-preset-row">
                  <span className="field-label">Presets por equipo</span>
                  {presets.length === 0 ? (
                    <span className="cal-hint">Sin presets guardados aún.</span>
                  ) : (
                    presets.map((p) => (
                      <span key={p.id} className="preset-chip">
                        <button
                          type="button"
                          className="btn-icon"
                          style={{ width: 'auto', height: 'auto', padding: 0, fontSize: '11px' }}
                          disabled={locked}
                          onClick={() => handleApplyPreset(p)}
                          title={`${DEVICE_LATENCY_BOUNDS[p.device_type]?.label ?? p.device_type}`}
                        >
                          <strong>{p.label}</strong>{' '}
                          <span className="tabular">{formatSignedMs(p.offset_ms)}</span>
                        </button>
                        {!locked && (
                          <button
                            type="button"
                            className="preset-chip-del"
                            aria-label={`Eliminar preset ${p.label}`}
                            onClick={() => handleDeletePreset(p.id)}
                          >
                            ✕
                          </button>
                        )}
                      </span>
                    ))
                  )}
                  {!locked && (
                    <>
                      <input
                        type="text"
                        className="input-editorial"
                        style={{ width: 140 }}
                        placeholder="Ej. Sala 3 · Yamaha"
                        value={newPresetLabel}
                        onChange={(e) => setNewPresetLabel(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-hairline btn-sm"
                        onClick={handleSavePreset}
                      >
                        Guardar preset
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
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
                      disabled={!micActive || locked}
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
                      disabled={!micActive || locked}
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
            {locked ? 'Cerrar' : 'Cancelar'}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={saveDisabled}
            title={
              isUnstableRejected
                ? 'Deshabilitado por calibración inestable (>18 ms). Se conserva el offset anterior.'
                : undefined
            }
            onClick={() => void handleSaveAndClose()}
          >
            Guardar calibración
          </button>
        </footer>
      </div>
    </div>
  );
}
