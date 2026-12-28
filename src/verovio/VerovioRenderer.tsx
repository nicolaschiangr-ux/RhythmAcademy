import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit, type VerovioTimemapEntry } from 'verovio/esm';
import type { ScoreIR } from '@rhythm-academy/score-compiler';
import type { EventJudgment, VisualFeedbackStatus } from '@rhythm-academy/judge-core';

export interface VerovioRendererHandle {
  applyJudgments: (judgments: EventJudgment[]) => void;
  clearJudgments: () => void;
  goToPage: (page: number) => void;
}

interface AnchorPoint {
  timeMs: number;
  page: number;
  systemIndex: number;
  x: number;
  topY: number;
  bottomY: number;
  xmlId: string;
}

interface VerovioRendererProps {
  scoreIr: ScoreIR | null;
  rawXml: string | null;
  isPlaying: boolean;
  getScoreTimeMs: () => number;
  onFrameTick?: (scoreTimeMs: number) => void;
  loopEnabled?: boolean;
  loopStartMeasure?: number;
  loopEndMeasure?: number;
  className?: string;
}

let sharedModulePromise: Promise<VerovioToolkit> | null = null;
let cachedToolkit: VerovioToolkit | null = null;

async function getVerovioToolkit(): Promise<VerovioToolkit> {
  if (cachedToolkit) return cachedToolkit;
  if (!sharedModulePromise) {
    sharedModulePromise = createVerovioModule().then((module) => {
      const tk = new VerovioToolkit(module);
      cachedToolkit = tk;
      return tk;
    });
  }
  return sharedModulePromise;
}

function escapeId(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(id);
  }
  return id.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}

function findSvgElementById(svgRoot: SVGSVGElement, xmlId: string): Element | null {
  return (
    svgRoot.querySelector(`[id="${escapeId(xmlId)}"]`) ||
    svgRoot.getElementById(xmlId)
  );
}

/**
 * Extracts precise note & measure x/y anchor positions on a rendered Verovio SVG page.
 */
function measurePageAnchors(
  svgRoot: SVGSVGElement,
  pageNumber: number,
  scoreIr: ScoreIR,
  timemap: VerovioTimemapEntry[]
): AnchorPoint[] {
  const svgRect = svgRoot.getBoundingClientRect();
  if (svgRect.width <= 0 || svgRect.height <= 0) return [];

  const systems = Array.from(svgRoot.querySelectorAll('g.system'));
  const systemBounds = systems.map((sys) => {
    const rect = sys.getBoundingClientRect();
    return {
      el: sys,
      topY: rect.top - svgRect.top,
      bottomY: rect.bottom - svgRect.top,
    };
  });

  const getSystemInfo = (el: Element): { index: number; topY: number; bottomY: number } => {
    for (let i = 0; i < systemBounds.length; i++) {
      if (systemBounds[i].el.contains(el)) {
        return { index: i, topY: systemBounds[i].topY, bottomY: systemBounds[i].bottomY };
      }
    }
    return { index: 0, topY: 20, bottomY: Math.max(120, svgRect.height - 20) };
  };

  const anchors: AnchorPoint[] = [];
  const seenXmlIds = new Set<string>();

  // 1. Primary anchors from ScoreIR events (exact tempo-map aligned ms)
  for (const ev of scoreIr.events) {
    if (seenXmlIds.has(ev.xml_id)) continue;
    const el = findSvgElementById(svgRoot, ev.xml_id);
    if (!el) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;

    const sysInfo = getSystemInfo(el);
    anchors.push({
      timeMs: ev.onset_ms,
      page: pageNumber,
      systemIndex: sysInfo.index,
      x: rect.left - svgRect.left + Math.min(rect.width * 0.25, 4),
      topY: sysInfo.topY,
      bottomY: sysInfo.bottomY,
      xmlId: ev.xml_id,
    });
    seenXmlIds.add(ev.xml_id);
  }

  // 2. Fallback / extra measure anchors from Verovio timemap when ScoreIR has repeats
  //    or empty XML ID matches
  if (anchors.length < 2 && timemap.length > 0) {
    const maxScoreMs = Math.max(scoreIr.total_duration_ms, 1);
    const maxTmMs = Math.max(timemap[timemap.length - 1]?.tstamp ?? 1, 1);
    const scale = maxScoreMs / maxTmMs;

    for (const entry of timemap) {
      const ids = [...(entry.on ?? []), ...(entry.restsOn ?? [])];
      for (const id of ids) {
        if (seenXmlIds.has(id)) continue;
        const el = findSvgElementById(svgRoot, id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        const sysInfo = getSystemInfo(el);
        anchors.push({
          timeMs: entry.tstamp * scale,
          page: pageNumber,
          systemIndex: sysInfo.index,
          x: rect.left - svgRect.left + Math.min(rect.width * 0.25, 4),
          topY: sysInfo.topY,
          bottomY: sysInfo.bottomY,
          xmlId: id,
        });
        seenXmlIds.add(id);
        break;
      }
    }
  }

  anchors.sort((a, b) => a.timeMs - b.timeMs);
  return anchors;
}

export const VerovioRenderer = forwardRef<VerovioRendererHandle, VerovioRendererProps>(
  function VerovioRenderer(
    {
      scoreIr,
      rawXml,
      isPlaying,
      getScoreTimeMs,
      onFrameTick,
      loopEnabled,
      loopStartMeasure,
      loopEndMeasure,
      className,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const svgHostRef = useRef<HTMLDivElement | null>(null);
    const playheadRef = useRef<HTMLDivElement | null>(null);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [svgMarkup, setSvgMarkup] = useState<string>('');
    const [pageCount, setPageCount] = useState(1);
    const [currentPage, setCurrentPage] = useState(1);
    const [verovioVersion, setVerovioVersion] = useState<string | null>(null);

    const timemapRef = useRef<VerovioTimemapEntry[]>([]);
    const pageAnchorsRef = useRef<AnchorPoint[]>([]);
    const notePageMapRef = useRef<Map<string, number>>(new Map());
    const judgmentsRef = useRef<Map<string, VisualFeedbackStatus>>(new Map());
    const currentPageRef = useRef(1);
    const pageCountRef = useRef(1);
    const activeXmlRef = useRef<string>('');
    const measureWidthRef = useRef<number>(920);
    const lastAppliedPageSwitchRef = useRef<number>(0);

    currentPageRef.current = currentPage;
    pageCountRef.current = pageCount;

    const applyStoredJudgmentsToDom = useCallback(() => {
      const host = svgHostRef.current;
      if (!host) return;
      const svg = host.querySelector('svg');
      if (!svg) return;

      judgmentsRef.current.forEach((status, xmlId) => {
        const el = findSvgElementById(svg, xmlId);
        if (el) {
          el.setAttribute('data-judgment', status);
        }
      });
    }, []);

    const rebuildAnchors = useCallback(() => {
      const host = svgHostRef.current;
      if (!host || !scoreIr) {
        pageAnchorsRef.current = [];
        return;
      }
      const svg = host.querySelector('svg');
      if (!svg) return;
      pageAnchorsRef.current = measurePageAnchors(
        svg,
        currentPageRef.current,
        scoreIr,
        timemapRef.current
      );
      applyStoredJudgmentsToDom();
    }, [scoreIr, applyStoredJudgmentsToDom]);

    const renderPage = useCallback(
      async (pageNo: number) => {
        const tk = await getVerovioToolkit();
        const total = tk.getPageCount();
        const clamped = Math.max(1, Math.min(pageNo, Math.max(1, total)));
        const svg = tk.renderToSVG(clamped, false);
        setPageCount(total);
        setCurrentPage(clamped);
        setSvgMarkup(svg);
      },
      []
    );

    const loadScoreIntoVerovio = useCallback(
      async (xml: string, widthPx: number) => {
        setLoading(true);
        setError(null);
        try {
          const tk = await getVerovioToolkit();
          setVerovioVersion(tk.getVersion());

          const scale = widthPx < 680 ? 34 : 42;
          const verovioWidth = Math.max(1000, Math.round((widthPx * 100) / scale));

          tk.setOptions({
            pageWidth: verovioWidth,
            pageHeight: 1600,
            scale,
            adjustPageHeight: true,
            breaks: 'auto',
            header: 'none',
            footer: 'none',
            svgViewBox: true,
            svgRemoveXlink: true,
            spacingStaff: 10,
            spacingSystem: 12,
            pageMarginTop: 40,
            pageMarginBottom: 40,
            pageMarginLeft: 36,
            pageMarginRight: 36,
          });

          const ok = tk.loadData(xml);
          if (!ok) {
            throw new Error(tk.getLog() || 'No se pudo cargar el archivo MusicXML en Verovio.');
          }

          timemapRef.current = tk.renderToTimemap({
            includeMeasures: true,
            includeRests: true,
          });

          // Index xml_id -> page number for instant auto-pagination
          const pageMap = new Map<string, number>();
          if (scoreIr) {
            for (const ev of scoreIr.events) {
              const page = tk.getPageWithElement(ev.xml_id);
              if (page > 0) pageMap.set(ev.xml_id, page);
            }
          }
          notePageMapRef.current = pageMap;

          activeXmlRef.current = xml;
          const total = tk.getPageCount();
          setPageCount(total);
          const targetPage = Math.min(currentPageRef.current, Math.max(1, total));
          setCurrentPage(targetPage);
          setSvgMarkup(tk.renderToSVG(targetPage, false));
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Error al renderizar la partitura';
          setError(message);
          setSvgMarkup('');
        } finally {
          setLoading(false);
        }
      },
      [scoreIr]
    );

    // Load score whenever normalized_musicxml / rawXml changes
    useEffect(() => {
      const xml = scoreIr?.normalized_musicxml || rawXml;
      if (!xml) {
        setSvgMarkup('');
        setPageCount(1);
        setCurrentPage(1);
        pageAnchorsRef.current = [];
        judgmentsRef.current.clear();
        return;
      }

      const width = containerRef.current?.clientWidth
        ? Math.max(480, containerRef.current.clientWidth - 48)
        : 920;
      measureWidthRef.current = width;
      judgmentsRef.current.clear();
      setCurrentPage(1);
      void loadScoreIntoVerovio(xml, width);
    }, [scoreIr, rawXml, loadScoreIntoVerovio]);

    // Measure SVG anchor coordinates whenever rendered SVG changes
    useEffect(() => {
      if (!svgMarkup) return;
      const raf = requestAnimationFrame(() => {
        rebuildAnchors();
      });
      return () => cancelAnimationFrame(raf);
    }, [svgMarkup, rebuildAnchors]);

    // Observe container width changes cleanly
    useEffect(() => {
      const container = containerRef.current;
      if (!container || typeof ResizeObserver === 'undefined') return;

      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const newWidth = Math.max(480, Math.round(entry.contentRect.width - 48));
        if (Math.abs(newWidth - measureWidthRef.current) > 80 && activeXmlRef.current) {
          measureWidthRef.current = newWidth;
          void loadScoreIntoVerovio(activeXmlRef.current, newWidth);
        } else {
          rebuildAnchors();
        }
      });

      observer.observe(container);
      return () => observer.disconnect();
    }, [loadScoreIntoVerovio, rebuildAnchors]);

    // Imperative handle for zero-latency SVG judgment painting
    useImperativeHandle(
      ref,
      () => ({
        applyJudgments(judgments: EventJudgment[]) {
          const host = svgHostRef.current;
          const svg = host?.querySelector('svg');

          for (const j of judgments) {
            const ids = [j.xml_id, ...(j.tied_xml_ids ?? [])];
            for (const id of ids) {
              if (!id) continue;
              const prev = judgmentsRef.current.get(id);
              if (prev === j.visual_status) continue;
              judgmentsRef.current.set(id, j.visual_status);
              if (svg) {
                const el = findSvgElementById(svg, id);
                if (el) {
                  el.setAttribute('data-judgment', j.visual_status);
                }
              }
            }
          }
        },
        clearJudgments() {
          judgmentsRef.current.clear();
          const host = svgHostRef.current;
          const svg = host?.querySelector('svg');
          if (!svg) return;
          svg.querySelectorAll('[data-judgment]').forEach((el) => {
            el.removeAttribute('data-judgment');
          });
        },
        goToPage(page: number) {
          void renderPage(page);
        },
      }),
      [renderPage]
    );

    // Smooth playhead animation strictly driven by requestAnimationFrame + audio clock
    useEffect(() => {
      let rafId = 0;

      const updatePlayhead = () => {
        const playhead = playheadRef.current;
        const scoreTimeMs = getScoreTimeMs();

        if (onFrameTick) {
          onFrameTick(scoreTimeMs);
        }

        if (playhead && scoreIr) {
          // Check auto-pagination if score spans multiple pages
          if (pageCountRef.current > 1 && isPlaying) {
            const nowPerf = performance.now();
            if (nowPerf - lastAppliedPageSwitchRef.current > 220) {
              const events = scoreIr.events;
              for (let i = 0; i < events.length; i++) {
                if (events[i].onset_ms >= scoreTimeMs - 20) {
                  const targetPage = notePageMapRef.current.get(events[i].xml_id);
                  if (targetPage && targetPage !== currentPageRef.current) {
                    lastAppliedPageSwitchRef.current = nowPerf;
                    void renderPage(targetPage);
                  }
                  break;
                }
              }
            }
          }

          const anchors = pageAnchorsRef.current;
          if (anchors.length === 0 || (!isPlaying && scoreTimeMs <= 0)) {
            playhead.style.opacity = '0';
          } else {
            let prev = anchors[0];
            let next = anchors[anchors.length - 1];

            if (scoreTimeMs <= anchors[0].timeMs) {
              prev = anchors[0];
              next = anchors[0];
            } else if (scoreTimeMs >= anchors[anchors.length - 1].timeMs) {
              prev = anchors[anchors.length - 1];
              next = anchors[anchors.length - 1];
            } else {
              for (let i = 0; i < anchors.length - 1; i++) {
                if (
                  scoreTimeMs >= anchors[i].timeMs &&
                  scoreTimeMs <= anchors[i + 1].timeMs
                ) {
                  prev = anchors[i];
                  next = anchors[i + 1];
                  break;
                }
              }
            }

            let x = prev.x;
            let topY = prev.topY;
            let bottomY = prev.bottomY;

            if (next.timeMs > prev.timeMs && prev.systemIndex === next.systemIndex) {
              const t = Math.max(
                0,
                Math.min(1, (scoreTimeMs - prev.timeMs) / (next.timeMs - prev.timeMs))
              );
              x = prev.x + (next.x - prev.x) * t;
            } else if (next.systemIndex !== prev.systemIndex && scoreTimeMs >= next.timeMs) {
              x = next.x;
              topY = next.topY;
              bottomY = next.bottomY;
            }

            playhead.style.opacity = isPlaying && scoreTimeMs >= -10 ? '1' : '0.35';
            playhead.style.transform = `translate3d(${x.toFixed(1)}px, ${topY.toFixed(1)}px, 0)`;
            playhead.style.height = `${Math.max(40, bottomY - topY).toFixed(1)}px`;
          }
        }

        if (isPlaying) {
          rafId = requestAnimationFrame(updatePlayhead);
        }
      };

      if (isPlaying) {
        rafId = requestAnimationFrame(updatePlayhead);
      } else if (playheadRef.current) {
        playheadRef.current.style.opacity = '0';
      }

      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [isPlaying, getScoreTimeMs, onFrameTick, scoreIr, renderPage]);

    return (
      <div className={`score-sheet-wrapper ${className ?? ''}`} ref={containerRef}>
        {loopEnabled && loopStartMeasure !== undefined && loopEndMeasure !== undefined && (
          <div className="score-loop-banner">
            Bucle A-B activo: compás {Math.min(loopStartMeasure, loopEndMeasure)} —{' '}
            {Math.max(loopStartMeasure, loopEndMeasure)}
          </div>
        )}

        {loading && (
          <div className="score-placeholder">
            <span className="score-spinner" />
            <span>Compilando notación SMuFL con Verovio WASM…</span>
          </div>
        )}

        {!loading && error && (
          <div className="score-error">
            <strong>Error de notación</strong>
            <p>{error}</p>
          </div>
        )}

        {!loading && !error && !svgMarkup && (
          <div className="score-placeholder">
            <p className="score-empty-title">Sin partitura seleccionada</p>
            <p className="score-empty-sub">
              Selecciona una partitura de referencia o carga un archivo MusicXML / MXL local.
            </p>
          </div>
        )}

        {svgMarkup && (
          <div className="score-svg-stage">
            <div
              className="score-svg-container"
              ref={svgHostRef}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
            <div className="score-playhead" ref={playheadRef} aria-hidden="true" />
          </div>
        )}

        {pageCount > 1 && (
          <div className="score-pagination">
            <button
              type="button"
              className="btn-hairline"
              disabled={currentPage <= 1}
              onClick={() => void renderPage(currentPage - 1)}
            >
              ← Anterior
            </button>
            <span className="score-page-label">
              Página {currentPage} de {pageCount}
            </span>
            <button
              type="button"
              className="btn-hairline"
              disabled={currentPage >= pageCount}
              onClick={() => void renderPage(currentPage + 1)}
            >
              Siguiente →
            </button>
          </div>
        )}

        {verovioVersion && svgMarkup && (
          <div className="score-engraver-meta">Verovio WASM {verovioVersion} · SMuFL</div>
        )}
      </div>
    );
  }
);
