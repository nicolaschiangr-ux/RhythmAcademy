import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  compileMXL,
  compileMusicXML,
  type ScoreIR,
} from '@rhythm-academy/score-compiler';
import {
  PROFILE_WINDOWS,
  createLiveJudge,
  type DifficultyProfile,
  type EventJudgment,
  type LiveJudge,
  type PedagogicalReport,
} from '@rhythm-academy/judge-core';
import {
  createAudioEngine,
  getAvailableMeasures,
  projectScoreForSpeed,
  type IAudioEngine,
  type InputSource,
  type LoopRange,
  type MicCalibration,
  type MidiPortInfo,
} from './engine/AudioBridge';
import {
  VerovioRenderer,
  type VerovioRendererHandle,
} from './verovio/VerovioRenderer';
import { CalibrationModal } from './components/CalibrationModal';
import { ReportView } from './components/ReportView';

// Vite eager glob for the 5 Golden Scores in tests/fixtures/
const FIXTURE_MODULES = import.meta.glob<string>('../tests/fixtures/*.musicxml', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface FixtureOption {
  id: string;
  label: string;
  xml: string;
}

const FIXTURE_LABELS: Record<string, string> = {
  '01_basic_4_4.musicxml': '01 · Básico 4/4',
  '02_ties_tuplets.musicxml': '02 · Ligaduras y tresillos',
  '03_mixed_meters.musicxml': '03 · Métricas mixtas (7/8)',
  '04_dynamics_articulations.musicxml': '04 · Dinámicas y articulaciones',
  '05_variable_bpm.musicxml': '05 · Tempo variable / fermata',
};

const GOLDEN_FIXTURES: FixtureOption[] = Object.entries(FIXTURE_MODULES)
  .map(([path, xml]) => {
    const file = path.split('/').pop() ?? path;
    return {
      id: file,
      label: FIXTURE_LABELS[file] ?? file.replace(/\.musicxml$/i, ''),
      xml,
    };
  })
  .sort((a, b) => a.id.localeCompare(b.id));

const PROFILES: DifficultyProfile[] = ['Estudiante', 'Académico', 'Conservatorio'];
const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.2];

interface LiveFeedbackBadge {
  text: string;
  status: 'green' | 'yellow' | 'red' | 'neutral';
  detail: string;
}

function formatTimingBadge(judgment: EventJudgment | null, profile: DifficultyProfile): LiveFeedbackBadge {
  if (!judgment) {
    return { text: '— ms', status: 'neutral', detail: 'LISTO' };
  }
  if (judgment.timing_offset_ms === null || judgment.timing_rating === 'miss') {
    return { text: 'OMITIDA', status: 'red', detail: `C.${judgment.unrolled_measure}` };
  }
  const offset = judgment.timing_offset_ms;
  const rounded = Math.round(offset);
  const sign = rounded > 0 ? '+' : '';
  const perfLimit = PROFILE_WINDOWS[profile].perfect_ms;

  let dir = 'EXACTO';
  if (offset < -perfLimit) dir = 'TEMPRANO';
  else if (offset > perfLimit) dir = 'TARDE';
  else if (Math.abs(offset) > Math.max(4, perfLimit * 0.45)) {
    dir = offset < 0 ? 'TEMPRANO' : 'TARDE';
  }

  return {
    text: `${sign}${rounded} ms`,
    status: judgment.visual_status,
    detail: dir,
  };
}

export default function App() {
  const engineRef = useRef<IAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = createAudioEngine();
  }
  const engine = engineRef.current;

  const rendererRef = useRef<VerovioRendererHandle | null>(null);
  const judgeRef = useRef<LiveJudge | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeLoopIterRef = useRef<number>(0);
  const sessionEndRealMsRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);

  // Score state
  const [selectedFixtureId, setSelectedFixtureId] = useState<string>(
    GOLDEN_FIXTURES[0]?.id ?? ''
  );
  const [scoreIr, setScoreIr] = useState<ScoreIR | null>(null);
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [scoreError, setScoreError] = useState<string | null>(null);

  // Practice parameters
  const [profile, setProfile] = useState<DifficultyProfile>('Académico');
  const [speedFactor, setSpeedFactor] = useState<number>(1.0);
  const [inputSource, setInputSource] = useState<InputSource>('keyboard');
  const [evaluateDynamics, setEvaluateDynamics] = useState<boolean>(false); // disabled by default for keyboard
  const [metronomeMuted, setMetronomeMuted] = useState<boolean>(false);
  const [midiPorts, setMidiPorts] = useState<MidiPortInfo[]>([]);
  const [selectedMidiPortId, setSelectedMidiPortId] = useState<string>('');
  const [micError, setMicError] = useState<string | null>(null);

  // A-B Loop state
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopStartMeasure, setLoopStartMeasure] = useState<number>(1);
  const [loopEndMeasure, setLoopEndMeasure] = useState<number>(4);

  // Live playback / feedback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [countInDisplay, setCountInDisplay] = useState<number>(0);
  const [liveBadge, setLiveBadge] = useState<LiveFeedbackBadge>({
    text: '— ms',
    status: 'neutral',
    detail: 'LISTO',
  });
  const [latencyOffsetMs, setLatencyOffsetMs] = useState<number>(() =>
    engine.getCalibrationOffsetMs()
  );

  // Modals / Report
  const [calibrationOpen, setCalibrationOpen] = useState<boolean>(false);
  const [report, setReport] = useState<PedagogicalReport | null>(null);

  isPlayingRef.current = isPlaying;

  const availableMeasures = useMemo(
    () => (scoreIr ? getAvailableMeasures(scoreIr) : []),
    [scoreIr]
  );

  const loadCompiledScore = useCallback((compiled: ScoreIR, xmlFallback: string) => {
    setScoreError(null);
    setScoreIr(compiled);
    setRawXml(compiled.normalized_musicxml ?? xmlFallback);
    setReport(null);
    setLiveBadge({ text: '— ms', status: 'neutral', detail: 'LISTO' });
    rendererRef.current?.clearJudgments();

    const measures = getAvailableMeasures(compiled);
    if (measures.length > 0) {
      setLoopStartMeasure(measures[0]);
      setLoopEndMeasure(measures[measures.length - 1]);
    }
  }, []);

  // Load initial golden score once fixtures are available
  useEffect(() => {
    if (!selectedFixtureId) return;
    const fixture = GOLDEN_FIXTURES.find((f) => f.id === selectedFixtureId);
    if (!fixture) return;
    try {
      const compiled = compileMusicXML(fixture.xml);
      loadCompiledScore(compiled, fixture.xml);
    } catch (err) {
      setScoreError(
        err instanceof Error ? err.message : 'No se pudo compilar la partitura.'
      );
      setScoreIr(null);
      setRawXml(fixture.xml);
    }
  }, [selectedFixtureId, loadCompiledScore]);

  // Dispose audio engine on unmount
  useEffect(() => {
    return () => {
      engine.dispose();
    };
  }, [engine]);

  // Wire live input events from AudioBridge into LiveJudge
  useEffect(() => {
    const unsubInput = engine.onInputEvent((ev) => {
      if (!isPlayingRef.current || !judgeRef.current) return;
      const update = judgeRef.current.pushInput(ev);
      if (update.judgments.length > 0) {
        rendererRef.current?.applyJudgments(update.judgments);
      }
      if (update.latest_judgment) {
        setLiveBadge(formatTimingBadge(update.latest_judgment, profile));
      }
    });

    const unsubBeat = engine.onBeat((beat) => {
      if (beat.isCountIn) {
        const snap = engine.getClockSnapshot();
        setCountInDisplay(snap.countInRemainingBeats);
      } else {
        setCountInDisplay(0);
      }
    });

    return () => {
      unsubInput();
      unsubBeat();
    };
  }, [engine, profile]);

  const handleStop = useCallback(
    async (openReport = false) => {
      if (!isPlayingRef.current) return;
      await engine.stopSession();
      isPlayingRef.current = false;
      setIsPlaying(false);
      setCountInDisplay(0);

      if (judgeRef.current) {
        const finalReport = judgeRef.current.finalize();
        if (finalReport.events.length > 0) {
          rendererRef.current?.applyJudgments(finalReport.events);
        }
        if (openReport) {
          setReport(finalReport);
        }
      }
    },
    [engine]
  );

  const handleStart = useCallback(async () => {
    if (!scoreIr) return;
    setReport(null);
    setMicError(null);
    rendererRef.current?.clearJudgments();
    setLiveBadge({ text: '— ms', status: 'neutral', detail: 'CONTEO' });

    const loop: LoopRange = {
      enabled: loopEnabled,
      startMeasure: Math.min(loopStartMeasure, loopEndMeasure),
      endMeasure: Math.max(loopStartMeasure, loopEndMeasure),
    };

    // Scale event timestamps by 1 / speedFactor so physical ms windows stay exact
    const scaledScore = projectScoreForSpeed(scoreIr, speedFactor, loop);

    const judge = createLiveJudge(scaledScore, {
      profile,
      evaluateDynamics,
      loopStartMeasure: loop.enabled ? loop.startMeasure : undefined,
      loopEndMeasure: loop.enabled ? loop.endMeasure : undefined,
    });
    judgeRef.current = judge;
    activeLoopIterRef.current = 0;

    const countInBeats = scoreIr.meter_map[0]?.denominator === 8
      ? Math.max(2, scoreIr.meter_map[0].grouping.length)
      : scoreIr.metadata.initial_meter.numerator || 4;

    const bounds = await engine.startSession({
      score: scoreIr,
      speedFactor,
      countInBeats,
      loop,
      metronomeMuted,
    });

    sessionEndRealMsRef.current = loop.enabled
      ? bounds.loopSpanRealMs
      : (scoreIr.total_duration_ms / speedFactor) + 450;

    setCountInDisplay(countInBeats);
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, [
    scoreIr,
    loopEnabled,
    loopStartMeasure,
    loopEndMeasure,
    speedFactor,
    profile,
    evaluateDynamics,
    engine,
    metronomeMuted,
  ]);

  const handleReset = useCallback(async () => {
    if (isPlayingRef.current) {
      await handleStop(false);
    }
    judgeRef.current?.reset();
    rendererRef.current?.clearJudgments();
    setLiveBadge({ text: '— ms', status: 'neutral', detail: 'LISTO' });
    setReport(null);
  }, [handleStop]);

  // Called once per rAF inside VerovioRenderer (reads hardware audio clock)
  const handleFrameTick = useCallback(
    (_scoreTimeMs: number) => {
      if (!isPlayingRef.current) return;
      const snap = engine.getClockSnapshot();

      if (snap.inCountIn) {
        return;
      }

      if (countInDisplay !== 0) {
        setCountInDisplay(0);
      }

      // Reset live judge cleanly on A-B loop wraparound
      if (loopEnabled && snap.loopIteration !== activeLoopIterRef.current) {
        activeLoopIterRef.current = snap.loopIteration;
        judgeRef.current?.reset();
        rendererRef.current?.clearJudgments();
        setLiveBadge({ text: 'BUCLE', status: 'neutral', detail: `V.${snap.loopIteration + 1}` });
      }

      // Advance live judge clock to detect missed notes in real time
      if (judgeRef.current) {
        const update = judgeRef.current.advanceClock(snap.sessionRealTimeMs);
        if (update.judgments.length > 0) {
          rendererRef.current?.applyJudgments(update.judgments);
        }
        if (update.latest_judgment) {
          setLiveBadge(formatTimingBadge(update.latest_judgment, profile));
        }
      }

      // Auto-finish and present report when not looping
      if (!loopEnabled && snap.sessionRealTimeMs > sessionEndRealMsRef.current) {
        void handleStop(true);
      }
    },
    [engine, loopEnabled, profile, handleStop, countInDisplay]
  );

  // Global keyboard shortcuts (R reset, Esc stop/close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (calibrationOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'Escape') {
        if (report) setReport(null);
        else if (isPlayingRef.current) void handleStop(true);
      } else if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey) {
        void handleReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [calibrationOpen, report, handleStop, handleReset]);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isPlayingRef.current) await handleStop(false);

    try {
      let compiled: ScoreIR;
      let fallbackXml = '';
      if (/\.mxl$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        compiled = compileMXL(new Uint8Array(buf));
        fallbackXml = compiled.normalized_musicxml ?? '';
      } else {
        const text = await file.text();
        fallbackXml = text;
        compiled = compileMusicXML(text);
      }
      setSelectedFixtureId('');
      loadCompiledScore(compiled, fallbackXml);
    } catch (err) {
      setScoreError(
        err instanceof Error ? err.message : 'No se pudo leer el archivo MusicXML/MXL.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleInputSourceChange = async (source: InputSource) => {
    setMicError(null);
    setInputSource(source);
    // Default rule: disable dynamics evaluation for PC keyboard, enable for MIDI / Mic
    setEvaluateDynamics(source !== 'keyboard');
    await engine.setInputSource(source);

    if (source === 'midi') {
      const ports = await engine.listMidiPorts();
      setMidiPorts(ports);
      if (ports.length > 0 && !selectedMidiPortId) {
        setSelectedMidiPortId(ports[0].id);
        await engine.connectMidi(ports[0].id);
      }
    } else if (source === 'microphone') {
      const ok = await engine.startMic();
      if (!ok) {
        setMicError('No se pudo abrir el micrófono. Verifica los permisos.');
      }
    }
  };

  const handleMidiPortChange = async (portId: string) => {
    setSelectedMidiPortId(portId);
    await engine.connectMidi(portId || null);
  };

  const handleMetronomeToggle = () => {
    const next = !metronomeMuted;
    setMetronomeMuted(next);
    engine.setMetronome(next);
  };

  const handleCalibrationSaved = (offsetMs: number, _micCal: MicCalibration) => {
    setLatencyOffsetMs(offsetMs);
  };

  const getScoreTimeMs = useCallback(() => engine.getScoreTimeMs(), [engine]);

  const playableCount = useMemo(
    () => (scoreIr ? scoreIr.events.filter((ev) => !ev.is_rest).length : 0),
    [scoreIr]
  );

  const engineLabel =
    engine.backend === 'tauri-native-dsp' ? 'Tauri Native DSP' : 'Web AudioWorklet';

  return (
    <div className="app-shell">
      {/* Top editorial header */}
      <header className="top-bar">
        <div className="brand-group">
          <h1 className="brand-wordmark">RhythmAcademy</h1>
          <span
            className={`engine-badge ${
              engine.backend === 'tauri-native-dsp' ? 'native' : 'web'
            }`}
            title="Motor de reloj y DSP activo"
          >
            {engineLabel}
          </span>
        </div>

        {/* Live timing precision readout */}
        <div className={`live-indicator status-${liveBadge.status}`} aria-live="polite">
          <span className="live-indicator-value tabular">{liveBadge.text}</span>
          <span className="live-indicator-label">{liveBadge.detail}</span>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="btn-hairline"
            onClick={() => setCalibrationOpen(true)}
          >
            Calibración
            <span className="pill-offset tabular">
              {latencyOffsetMs > 0 ? '+' : ''}
              {latencyOffsetMs.toFixed(0)} ms
            </span>
          </button>
          <button
            type="button"
            className="btn-hairline"
            disabled={!judgeRef.current && !report}
            onClick={() => {
              if (judgeRef.current) {
                setReport(judgeRef.current.finalize());
              }
            }}
          >
            Reporte
          </button>
        </div>
      </header>

      {/* Score selector & pedagogical controls */}
      <section className="control-strip" aria-label="Controles de práctica">
        <div className="control-row">
          {/* Golden Scores + Upload */}
          <div className="control-group">
            <label htmlFor="fixture-select" className="field-label">
              Partitura
            </label>
            <select
              id="fixture-select"
              className="select-editorial"
              value={selectedFixtureId}
              disabled={isPlaying}
              onChange={(e) => setSelectedFixtureId(e.target.value)}
            >
              {GOLDEN_FIXTURES.length === 0 ? (
                <option value="">Sin partituras de referencia</option>
              ) : (
                GOLDEN_FIXTURES.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))
              )}
              {selectedFixtureId === '' && scoreIr && (
                <option value="">{scoreIr.metadata.title || 'Archivo local'}</option>
              )}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept=".musicxml,.xml,.mxl"
              className="sr-only"
              onChange={(e) => void handleFileUpload(e)}
            />
            <button
              type="button"
              className="btn-hairline"
              disabled={isPlaying}
              onClick={() => fileInputRef.current?.click()}
            >
              Cargar .musicxml / .mxl
            </button>
          </div>

          {/* Transport */}
          <div className="control-group transport-group">
            {!isPlaying ? (
              <button
                type="button"
                className="btn-primary btn-transport"
                disabled={!scoreIr}
                onClick={() => void handleStart()}
              >
                ▶ Reproducir
              </button>
            ) : (
              <button
                type="button"
                className="btn-stop btn-transport"
                onClick={() => void handleStop(true)}
              >
                ■ Detener
              </button>
            )}
            <button
              type="button"
              className="btn-hairline"
              onClick={() => void handleReset()}
              title="Reiniciar (R)"
            >
              Reiniciar
            </button>
            <button
              type="button"
              className={`btn-hairline ${metronomeMuted ? 'muted' : ''}`}
              onClick={handleMetronomeToggle}
              aria-pressed={!metronomeMuted}
            >
              {metronomeMuted ? 'Metrónomo: Off' : 'Metrónomo: On'}
            </button>
          </div>
        </div>

        <div className="control-row control-row-secondary">
          {/* Difficulty profile */}
          <div className="control-group">
            <span className="field-label">Perfil</span>
            <div className="segmented">
              {PROFILES.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={isPlaying}
                  className={`seg-btn ${profile === p ? 'active' : ''}`}
                  onClick={() => setProfile(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Practice Speed 40% - 120% */}
          <div className="control-group">
            <label htmlFor="speed-range" className="field-label">
              Velocidad{' '}
              <strong className="tabular">{Math.round(speedFactor * 100)}%</strong>
            </label>
            <input
              id="speed-range"
              type="range"
              min={0.4}
              max={1.2}
              step={0.05}
              value={speedFactor}
              disabled={isPlaying}
              onChange={(e) => setSpeedFactor(Number(e.target.value))}
              className="slider-editorial"
            />
            <div className="speed-presets">
              {SPEED_PRESETS.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={isPlaying}
                  className={`chip-btn tabular ${
                    Math.abs(speedFactor - s) < 0.01 ? 'active' : ''
                  }`}
                  onClick={() => setSpeedFactor(s)}
                >
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
          </div>

          {/* A-B Loop */}
          <div className="control-group">
            <label className="checkbox-editorial">
              <input
                type="checkbox"
                checked={loopEnabled}
                disabled={isPlaying || availableMeasures.length < 1}
                onChange={(e) => setLoopEnabled(e.target.checked)}
              />
              <span>Bucle A-B</span>
            </label>
            <select
              aria-label="Compás inicial del bucle"
              className="select-editorial select-compact tabular"
              value={loopStartMeasure}
              disabled={isPlaying || !loopEnabled}
              onChange={(e) => setLoopStartMeasure(Number(e.target.value))}
            >
              {availableMeasures.map((m) => (
                <option key={`start-${m}`} value={m}>
                  C.{m}
                </option>
              ))}
            </select>
            <span className="range-sep">–</span>
            <select
              aria-label="Compás final del bucle"
              className="select-editorial select-compact tabular"
              value={loopEndMeasure}
              disabled={isPlaying || !loopEnabled}
              onChange={(e) => setLoopEndMeasure(Number(e.target.value))}
            >
              {availableMeasures.map((m) => (
                <option key={`end-${m}`} value={m}>
                  C.{m}
                </option>
              ))}
            </select>
          </div>

          {/* Input Source & Dynamics toggle */}
          <div className="control-group">
            <span className="field-label">Entrada</span>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${inputSource === 'keyboard' ? 'active' : ''}`}
                onClick={() => void handleInputSourceChange('keyboard')}
              >
                Teclado PC
              </button>
              <button
                type="button"
                className={`seg-btn ${inputSource === 'midi' ? 'active' : ''}`}
                onClick={() => void handleInputSourceChange('midi')}
              >
                MIDI
              </button>
              <button
                type="button"
                className={`seg-btn ${inputSource === 'microphone' ? 'active' : ''}`}
                onClick={() => void handleInputSourceChange('microphone')}
              >
                Micrófono
              </button>
            </div>

            {inputSource === 'midi' && (
              <select
                aria-label="Puerto MIDI"
                className="select-editorial select-compact"
                value={selectedMidiPortId}
                onChange={(e) => void handleMidiPortChange(e.target.value)}
              >
                {midiPorts.length === 0 ? (
                  <option value="">Sin puertos MIDI</option>
                ) : (
                  midiPorts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            )}

            <label
              className="checkbox-editorial"
              title="Se desactiva por defecto en Teclado PC porque no mide velocidad real"
            >
              <input
                type="checkbox"
                checked={evaluateDynamics}
                disabled={isPlaying}
                onChange={(e) => setEvaluateDynamics(e.target.checked)}
              />
              <span>Evaluar dinámicas</span>
            </label>
          </div>
        </div>
      </section>

      {scoreError && <div className="inline-alert error">{scoreError}</div>}
      {micError && <div className="inline-alert error">{micError}</div>}

      {/* Main editorial score canvas */}
      <main className="workspace-main">
        {scoreIr && (
          <div className="score-meta-bar">
            <div className="score-meta-title">
              <h2>{scoreIr.metadata.title || 'Partitura sin título'}</h2>
              {scoreIr.metadata.composer && (
                <span className="score-meta-composer">{scoreIr.metadata.composer}</span>
              )}
            </div>
            <div className="score-meta-specs tabular">
              <span>
                {scoreIr.metadata.initial_meter.numerator}/
                {scoreIr.metadata.initial_meter.denominator}
              </span>
              <span>♩ = {Math.round(scoreIr.metadata.initial_bpm * speedFactor)}</span>
              <span>{playableCount} eventos</span>
              <span>
                ±{PROFILE_WINDOWS[profile].perfect_ms} / ±
                {PROFILE_WINDOWS[profile].good_ms} ms
              </span>
            </div>
          </div>
        )}

        <div className="score-card">
          {isPlaying && countInDisplay > 0 && (
            <div className="countin-overlay" aria-live="assertive">
              <span className="countin-label">Conteo</span>
              <span className="countin-number tabular">{countInDisplay}</span>
            </div>
          )}

          <VerovioRenderer
            ref={rendererRef}
            scoreIr={scoreIr}
            rawXml={rawXml}
            isPlaying={isPlaying}
            getScoreTimeMs={getScoreTimeMs}
            onFrameTick={handleFrameTick}
            loopEnabled={loopEnabled}
            loopStartMeasure={loopStartMeasure}
            loopEndMeasure={loopEndMeasure}
          />
        </div>
      </main>

      <footer className="status-footer">
        <span>
          <kbd>Espacio</kbd> / <kbd>J</kbd> / <kbd>F</kbd> ejecutar ritmo · <kbd>R</kbd>{' '}
          reiniciar · <kbd>Esc</kbd> detener
        </span>
        <span className="legend-inline">
          <i className="dot" style={{ background: '#15803D' }} /> Exacta
          <i className="dot" style={{ background: '#B45309' }} /> Revisar (tiempo / art. / din.)
          <i className="dot" style={{ background: '#B91C1C' }} /> Omitida
        </span>
      </footer>

      <CalibrationModal
        open={calibrationOpen}
        engine={engine}
        onClose={() => setCalibrationOpen(false)}
        onSaved={handleCalibrationSaved}
      />

      {report && (
        <ReportView
          report={report}
          scoreTitle={scoreIr?.metadata.title || 'Sesión de práctica'}
          speedFactor={speedFactor}
          onClose={() => setReport(null)}
          onPracticeAgain={() => {
            setReport(null);
            void handleStart();
          }}
        />
      )}
    </div>
  );
}
