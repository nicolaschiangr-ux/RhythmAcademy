import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { EventJudgment, VisualFeedbackStatus } from '@rhythm-academy/judge-core';
import type { VerovioRendererHandle } from '../verovio/VerovioRenderer';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import { formatChileanGrade } from './lilypondCatalog';
import type { LilyPondScoreEntry, RaManifestEvent } from './types';

interface RaAnchorBox {
  raId: string;
  event: RaManifestEvent;
  x: number;
  y: number;
  width: number;
  height: number;
  topY: number;
  bottomY: number;
  systemIndex: number;
}

interface SystemBand {
  topY: number;
  bottomY: number;
}

export interface LilyPondRendererProps {
  entry: LilyPondScoreEntry;
  isPlaying: boolean;
  getScoreTimeMs: () => number;
  onFrameTick?: (scoreTimeMs: number) => void;
  classroomMode?: boolean;
  untimedTrainingMode: boolean;
  onToggleUntimedTraining: (next: boolean) => void;
  chileanGradeEnabled: boolean;
  onToggleChileanGrade: (next: boolean) => void;
  lastScorePct?: number | null;
  className?: string;
}

const ZOOM_STEPS = [100, 125, 150, 175, 200] as const;

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

function findRaElement(svgRoot: SVGSVGElement, raId: string): Element | null {
  return svgRoot.querySelector(`[data-ra-id="${escapeAttrValue(raId)}"]`);
}

function computeSystemBands(svgRoot: SVGSVGElement, svgRect: DOMRect): SystemBand[] {
  const horizYs: number[] = [];
  const lines = svgRoot.querySelectorAll('line');
  lines.forEach((line) => {
    const r = line.getBoundingClientRect();
    // Staff lines are wide and flat
    if (r.width >= svgRect.width * 0.25 && r.height <= 4) {
      horizYs.push(r.top - svgRect.top);
    }
  });
  horizYs.sort((a, b) => a - b);

  const bands: SystemBand[] = [];
  for (const y of horizYs) {
    const last = bands[bands.length - 1];
    // Cluster staff lines within 38 px into one staff/system band
    if (!last || y - last.bottomY > 38) {
      bands.push({ topY: y, bottomY: y });
    } else {
      last.bottomY = y;
    }
  }

  return bands.map((b) => ({
    topY: Math.max(0, b.topY - 18),
    bottomY: Math.min(svgRect.height, b.bottomY + 18),
  }));
}

export const LilyPondRenderer = forwardRef<VerovioRendererHandle, LilyPondRendererProps>(
  function LilyPondRenderer(
    {
      entry,
      isPlaying,
      getScoreTimeMs,
      onFrameTick,
      classroomMode,
      untimedTrainingMode,
      onToggleUntimedTraining,
      chileanGradeEnabled,
      onToggleChileanGrade,
      lastScorePct,
      className,
    },
    ref
  ) {
    const svgContainerRef = useRef<HTMLDivElement | null>(null);
    const svgHostRef = useRef<HTMLDivElement | null>(null);
    const playheadRef = useRef<HTMLDivElement | null>(null);
    const anchorsRef = useRef<RaAnchorBox[]>([]);
    const activeIdsRef = useRef<Set<string>>(new Set());
    const waitIdsRef = useRef<Set<string>>(new Set());
    const judgmentMapRef = useRef<Map<string, VisualFeedbackStatus>>(new Map());
    const selectedIdRef = useRef<string | null>(null);

    const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
    const [cleanStandMode, setCleanStandMode] = useState<boolean>(false);
    const [selectedEvent, setSelectedEvent] = useState<RaManifestEvent | null>(null);
    const [activeHalos, setActiveHalos] = useState<
      Array<{ raId: string; x: number; y: number; width: number; height: number }>
    >([]);
    const [mappedCount, setMappedCount] = useState<number>(0);

    const eventById = useMemo(() => {
      const map = new Map<string, RaManifestEvent>();
      for (const ev of entry.manifest.events) {
        map.set(ev.data_ra_id, ev);
      }
      return map;
    }, [entry.manifest.events]);

    const measureAnchors = useCallback(() => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;
      const svgRect = svgRoot.getBoundingClientRect();
      if (svgRect.width <= 0 || svgRect.height <= 0) return;

      const bands = computeSystemBands(svgRoot, svgRect);
      const measured: RaAnchorBox[] = [];

      for (const ev of entry.manifest.events) {
        const el = findRaElement(svgRoot, ev.data_ra_id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;

        const centerY = r.top - svgRect.top + r.height / 2;
        let systemIndex = 0;
        let bestDist = Number.POSITIVE_INFINITY;
        bands.forEach((band, idx) => {
          const mid = (band.topY + band.bottomY) / 2;
          const dist = Math.abs(centerY - mid);
          if (dist < bestDist) {
            bestDist = dist;
            systemIndex = idx;
          }
        });

        const band = bands[systemIndex] ?? {
          topY: Math.max(0, r.top - svgRect.top - 18),
          bottomY: Math.min(svgRect.height, r.bottom - svgRect.top + 18),
        };

        measured.push({
          raId: ev.data_ra_id,
          event: ev,
          x: r.left - svgRect.left,
          y: r.top - svgRect.top,
          width: Math.max(8, r.width),
          height: Math.max(8, r.height),
          topY: band.topY,
          bottomY: band.bottomY,
          systemIndex,
        });
      }

      measured.sort(
        (a, b) =>
          a.event.onset_ms - b.event.onset_ms ||
          a.event.voice.localeCompare(b.event.voice) ||
          a.raId.localeCompare(b.raId)
      );
      anchorsRef.current = measured;
      setMappedCount(measured.length);
    }, [entry.manifest.events]);

    // Reset state & bind SVG click inspection whenever the active score changes
    useEffect(() => {
      activeIdsRef.current.clear();
      waitIdsRef.current.clear();
      judgmentMapRef.current.clear();
      selectedIdRef.current = null;
      setSelectedEvent(null);
      setActiveHalos([]);

      const frame = requestAnimationFrame(() => {
        measureAnchors();
      });
      return () => cancelAnimationFrame(frame);
    }, [entry.id, measureAnchors]);

    // Re-measure anchor boxes on zoom or container resize
    useEffect(() => {
      const container = svgContainerRef.current;
      const frame = requestAnimationFrame(() => {
        measureAnchors();
      });

      let ro: ResizeObserver | null = null;
      if (container && typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          measureAnchors();
        });
        ro.observe(container);
      }
      return () => {
        cancelAnimationFrame(frame);
        ro?.disconnect();
      };
    }, [zoomMode, classroomMode, measureAnchors]);

    const applyActiveHighlights = useCallback((nextIds: Set<string>) => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;

      // Remove stale active marks
      activeIdsRef.current.forEach((oldId) => {
        if (!nextIds.has(oldId)) {
          const el = findRaElement(svgRoot, oldId);
          el?.removeAttribute('data-ra-active');
        }
      });
      // Add new active marks
      nextIds.forEach((id) => {
        if (!activeIdsRef.current.has(id)) {
          const el = findRaElement(svgRoot, id);
          el?.setAttribute('data-ra-active', 'true');
        }
      });

      activeIdsRef.current = nextIds;

      const halos: Array<{ raId: string; x: number; y: number; width: number; height: number }> = [];
      for (const anchor of anchorsRef.current) {
        if (nextIds.has(anchor.raId)) {
          halos.push({
            raId: anchor.raId,
            x: anchor.x - 4,
            y: anchor.y - 4,
            width: anchor.width + 8,
            height: anchor.height + 8,
          });
        }
      }
      setActiveHalos(halos);
    }, []);

    const clearDomJudgments = useCallback(() => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (svgRoot) {
        svgRoot.querySelectorAll('[data-judgment]').forEach((el) => el.removeAttribute('data-judgment'));
        svgRoot.querySelectorAll('[data-wait-active]').forEach((el) => el.removeAttribute('data-wait-active'));
      }
      judgmentMapRef.current.clear();
      waitIdsRef.current.clear();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        applyJudgments: (judgments: EventJudgment[]) => {
          const svgRoot = svgHostRef.current?.querySelector('svg');
          if (!svgRoot) return;
          for (const j of judgments) {
            const targetId = j.xml_id || j.event_id;
            const el = findRaElement(svgRoot, targetId);
            if (el) {
              el.setAttribute('data-judgment', j.visual_status);
              judgmentMapRef.current.set(targetId, j.visual_status);
            }
          }
        },
        clearJudgments: () => {
          clearDomJudgments();
        },
        goToPage: () => {
          // Pilot AOT bank renders crisp single-page landscape SVG
        },
        setActiveEventIds: (eventIds: string[]) => {
          const svgRoot = svgHostRef.current?.querySelector('svg');
          if (!svgRoot) return;
          waitIdsRef.current.forEach((oldId) => {
            const el = findRaElement(svgRoot, oldId);
            el?.removeAttribute('data-wait-active');
          });
          const next = new Set(eventIds);
          next.forEach((id) => {
            const el = findRaElement(svgRoot, id);
            el?.setAttribute('data-wait-active', 'true');
          });
          waitIdsRef.current = next;
        },
      }),
      [clearDomJudgments]
    );

    // Zero-drift rAF playhead & data-ra-id highlighting driven directly by AudioBridge
    useEffect(() => {
      let rafId = 0;

      const tick = () => {
        const scoreTimeMs = getScoreTimeMs();
        onFrameTick?.(scoreTimeMs);

        const anchors = anchorsRef.current;
        const playhead = playheadRef.current;
        if (playhead && anchors.length > 0 && isPlaying && scoreTimeMs >= -10) {
          let curr = anchors[0];
          let next = anchors[0];
          const last = anchors[anchors.length - 1];
          if (scoreTimeMs <= anchors[0].event.onset_ms) {
            curr = anchors[0];
            next = anchors[0];
          } else if (scoreTimeMs >= last.event.onset_ms) {
            curr = last;
            next = last;
          } else {
            for (let i = 0; i < anchors.length - 1; i++) {
              if (
                scoreTimeMs >= anchors[i].event.onset_ms &&
                scoreTimeMs <= anchors[i + 1].event.onset_ms
              ) {
                curr = anchors[i];
                next = anchors[i + 1];
                break;
              }
            }
          }

          let x = curr.x;
          let topY = curr.topY;
          let bottomY = curr.bottomY;
          const sameSystem =
            next.systemIndex === curr.systemIndex && next.x >= curr.x - 4;

          if (curr === next) {
            const span = Math.max(80, curr.event.release_ms - curr.event.onset_ms);
            const t = Math.max(0, Math.min(1, (scoreTimeMs - curr.event.onset_ms) / span));
            x = curr.x + Math.min(Math.max(curr.width + 18, 28), 56) * t;
          } else if (sameSystem && next.event.onset_ms > curr.event.onset_ms) {
            const t = Math.max(
              0,
              Math.min(
                1,
                (scoreTimeMs - curr.event.onset_ms) / (next.event.onset_ms - curr.event.onset_ms)
              )
            );
            x = curr.x + (next.x - curr.x) * t;
          } else if (scoreTimeMs >= next.event.onset_ms - 8) {
            x = next.x;
            topY = next.topY;
            bottomY = next.bottomY;
          }

          playhead.style.opacity = '1';
          playhead.style.transform = `translate3d(${x.toFixed(1)}px, ${topY.toFixed(1)}px, 0)`;
          playhead.style.height = `${Math.max(36, bottomY - topY).toFixed(1)}px`;
        } else if (playhead) {
          playhead.style.opacity = '0';
        }

        // Diffed data-ra-id active event highlighting
        if (isPlaying && scoreTimeMs >= -8) {
          const nextActive = new Set<string>();
          for (const ev of entry.manifest.events) {
            if (ev.is_grace) continue;
            if (scoreTimeMs >= ev.onset_ms - 10 && scoreTimeMs <= ev.release_ms + 30) {
              nextActive.add(ev.data_ra_id);
            }
          }
          let changed = nextActive.size !== activeIdsRef.current.size;
          if (!changed) {
            nextActive.forEach((id) => {
              if (!activeIdsRef.current.has(id)) changed = true;
            });
          }
          if (changed) {
            applyActiveHighlights(nextActive);
          }
        } else if (activeIdsRef.current.size > 0) {
          applyActiveHighlights(new Set());
        }

        if (isPlaying) {
          rafId = requestAnimationFrame(tick);
        }
      };

      if (isPlaying) {
        rafId = requestAnimationFrame(tick);
      } else {
        if (playheadRef.current) {
          playheadRef.current.style.opacity = '0';
        }
        if (activeIdsRef.current.size > 0) {
          applyActiveHighlights(new Set());
        }
      }

      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [isPlaying, getScoreTimeMs, onFrameTick, entry.manifest.events, applyActiveHighlights]);

    const handleSvgClick = (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      const raNode = target?.closest?.('[data-ra-id]') ?? null;
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;

      if (selectedIdRef.current) {
        const prevEl = findRaElement(svgRoot, selectedIdRef.current);
        prevEl?.classList.remove('ra-selected');
      }

      if (!raNode) {
        selectedIdRef.current = null;
        setSelectedEvent(null);
        return;
      }

      const raId = raNode.getAttribute('data-ra-id');
      if (!raId || raId === selectedIdRef.current) {
        selectedIdRef.current = null;
        setSelectedEvent(null);
        return;
      }

      raNode.classList.add('ra-selected');
      selectedIdRef.current = raId;
      setSelectedEvent(eventById.get(raId) ?? null);
    };

    const previewGrade =
      typeof lastScorePct === 'number' ? scorePctToChileanGrade(lastScorePct, 0.6) : null;

    return (
      <div className={`score-sheet-wrapper lilypond-wrapper ${className ?? ''}`}>
        <div className="score-badges-bar lilypond-toolbar">
          <div className="score-badges-left">
            <span className="score-feature-pill ra-engine-pill">
              LilyPond {entry.manifest.lilypond_version} AOT
            </span>
            <span className="score-feature-pill">{entry.level}</span>
            <span className="score-feature-pill melodic">
              {entry.manifest.score_meta.total_event_count} eventos · 0 textedit://
            </span>
            {entry.manifest.pedagogy.forbids_6_8 && (
              <span className="score-feature-pill">Sin 6/8</span>
            )}
          </div>

          <div className="lilypond-mode-toggles">
            <button
              type="button"
              className={`chip-btn ${untimedTrainingMode ? 'active' : ''}`}
              aria-pressed={untimedTrainingMode}
              title="Lectura y percepción guiada sin cronómetro estresante"
              onClick={() => onToggleUntimedTraining(!untimedTrainingMode)}
            >
              {untimedTrainingMode ? 'Entrenamiento: Sin cronómetro' : 'Modo evaluado (ms)'}
            </button>

            <button
              type="button"
              className={`chip-btn ${chileanGradeEnabled ? 'active' : ''}`}
              aria-pressed={chileanGradeEnabled}
              title="Escala chilena opt-in 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP)"
              onClick={() => onToggleChileanGrade(!chileanGradeEnabled)}
            >
              Escala 2,0–7,0 (60%)
            </button>

            <button
              type="button"
              className={`chip-btn ${cleanStandMode ? 'active' : ''}`}
              aria-pressed={cleanStandMode}
              title="Oculta marcas de diagnóstico para lectura pura en atril"
              onClick={() => setCleanStandMode((v) => !v)}
            >
              Atril limpio
            </button>

            <div className="score-zoom-controls" aria-label="Zoom de partitura LilyPond">
              <button
                type="button"
                className="chip-btn"
                title="Reducir zoom"
                disabled={zoomMode === 100}
                onClick={() => {
                  const cur = zoomMode === 'fit' ? 125 : zoomMode;
                  const next = ZOOM_STEPS.filter((z) => z < cur).pop() ?? 100;
                  setZoomMode(next);
                }}
              >
                −
              </button>
              <button
                type="button"
                className={`chip-btn ${zoomMode === 'fit' ? 'active' : ''}`}
                onClick={() => setZoomMode('fit')}
              >
                Ajustar
              </button>
              <button
                type="button"
                className="chip-btn"
                title="Aumentar zoom"
                disabled={zoomMode === 200}
                onClick={() => {
                  const cur = zoomMode === 'fit' ? 100 : zoomMode;
                  const next = ZOOM_STEPS.find((z) => z > cur) ?? 200;
                  setZoomMode(next);
                }}
              >
                +
              </button>
            </div>
          </div>
        </div>

        {(untimedTrainingMode || chileanGradeEnabled) && (
          <div className="ra-pedagogy-strip">
            {untimedTrainingMode && (
              <span className="ra-pedagogy-note">
                <strong>Modo Entrenamiento guiado:</strong> lectura y percepción sin presión de cronómetro · {entry.manifest.pedagogy.focus}.
              </span>
            )}
            {chileanGradeEnabled && (
              <span className="ra-grade-chip tabular">
                Nota chilena (60% = 4,0 · ROUND_HALF_UP):{' '}
                <strong
                  style={{
                    color:
                      previewGrade === null
                        ? '#111111'
                        : previewGrade >= 4.0
                          ? '#0E6027'
                          : '#B24600',
                  }}
                >
                  {previewGrade !== null ? formatChileanGrade(previewGrade) : '60%→4,0 · 100%→7,0'}
                </strong>
              </span>
            )}
          </div>
        )}

        <div className={`score-svg-stage ${zoomMode !== 'fit' ? 'is-zoomed' : ''}`}>
          <div
            ref={svgContainerRef}
            className={`score-svg-container score-svg-lilypond ${cleanStandMode ? 'ra-clean-stand' : ''}`}
            style={zoomMode !== 'fit' ? { width: `${zoomMode}%`, minWidth: `${zoomMode}%` } : undefined}
            onClick={handleSvgClick}
          >
            <div ref={svgHostRef} dangerouslySetInnerHTML={{ __html: entry.svgMarkup }} />

            <div className="ra-halo-layer" aria-hidden="true">
              {activeHalos.map((halo) => (
                <div
                  key={halo.raId}
                  className="ra-active-halo"
                  style={{
                    transform: `translate3d(${halo.x.toFixed(1)}px, ${halo.y.toFixed(1)}px, 0)`,
                    width: `${halo.width.toFixed(1)}px`,
                    height: `${halo.height.toFixed(1)}px`,
                  }}
                />
              ))}
            </div>

            <div className="score-playhead ra-playhead" ref={playheadRef} aria-hidden="true" />
          </div>
        </div>

        {selectedEvent && (
          <div className="ra-event-inspector tabular" role="status">
            <strong>{selectedEvent.data_ra_id}</strong>
            <span>Compás {selectedEvent.measure}</span>
            <span>Pulso {selectedEvent.beat.toFixed(2).replace('.', ',')}</span>
            <span>Onset {selectedEvent.onset_rational_whole}</span>
            <span>{selectedEvent.onset_sec.toFixed(3)} s</span>
            <span>Voz {selectedEvent.voice}</span>
            <span>
              {selectedEvent.is_rest
                ? 'Silencio'
                : selectedEvent.pitch
                  ? `${selectedEvent.pitch.label} (MIDI ${selectedEvent.pitch.midi})`
                  : 'Nota'}
            </span>
          </div>
        )}

        <div className="score-engraver-meta">
          GNU LilyPond {entry.manifest.lilypond_version} AOT · Emmentaler/Feta ·{' '}
          {mappedCount}/{entry.manifest.score_meta.total_event_count} nodos sincronizados ·
          MIDI diff ≤ {entry.manifest.midi_verification.max_onset_diff_ms.toFixed(3)} ms · SHA{' '}
          {entry.manifest.source_hash_sha256.slice(0, 8)}
        </div>
      </div>
    );
  }
);
