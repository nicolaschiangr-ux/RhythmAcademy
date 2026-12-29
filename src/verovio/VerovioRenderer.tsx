import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { VerovioToolkit, VerovioTimemapEntry } from 'verovio/esm';
import type { RehearsalMark, ScoreIR } from '@rhythm-academy/score-compiler';
import type { EventJudgment, VisualFeedbackStatus } from '@rhythm-academy/judge-core';

export interface VerovioRendererHandle {
  applyJudgments: (judgments: EventJudgment[]) => void;
  clearJudgments: () => void;
  goToPage: (page: number) => void;
  setActiveEventIds: (eventIds: string[]) => void;
}

interface ElementBox {
  xmlId: string;
  page: number;
  systemIndex: number;
  x: number;
  width: number;
  topY: number;
  bottomY: number;
}

interface AnchorPoint {
  eventId: string;
  xmlId: string;
  timeMs: number;
  endTimeMs: number;
  passIndex: number;
  page: number;
  systemIndex: number;
  x: number;
  width: number;
  topY: number;
  bottomY: number;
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
  classroomMode?: boolean;
  onRehearsalMarkClick?: (mark: RehearsalMark) => void;
  className?: string;
}

let sharedModulePromise: Promise<VerovioToolkit> | null = null;
let cachedToolkit: VerovioToolkit | null = null;

async function getVerovioToolkit(): Promise<VerovioToolkit> {
  if (cachedToolkit) return cachedToolkit;
  if (!sharedModulePromise) {
    sharedModulePromise = Promise.all([
      import('verovio/wasm'),
      import('verovio/esm'),
    ]).then(async ([wasmMod, esmMod]) => {
      const createModule = wasmMod.default;
      const module = await createModule();
      const tk = new esmMod.VerovioToolkit(module);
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

function parsePassIndex(eventId: string, fallbackCount: number): number {
  const match = /__p(\d+)$/.exec(eventId);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  return fallbackCount;
}

/**
 * Measures bounding boxes for each unique xml_id on the rendered Verovio SVG page,
 * then builds a chronological AnchorPoint for every unrolled ScoreEvent `ev.id`
 * so repeats, voltas, D.C./D.S. al Fine/Coda track accurately across every pass.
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

  // Step 1: cache bounding boxes by original xml_id on this page
  const elementBoxByXmlId = new Map<string, ElementBox>();
  for (const ev of scoreIr.events) {
    if (elementBoxByXmlId.has(ev.xml_id)) continue;
    const el = findSvgElementById(svgRoot, ev.xml_id);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const sysInfo = getSystemInfo(el);
    elementBoxByXmlId.set(ev.xml_id, {
      xmlId: ev.xml_id,
      page: pageNumber,
      systemIndex: sysInfo.index,
      x: rect.left - svgRect.left + Math.min(rect.width * 0.2, 3),
      width: Math.max(8, rect.width),
      topY: sysInfo.topY,
      bottomY: sysInfo.bottomY,
    });
  }

  // Step 2: create one chronological AnchorPoint per unrolled event `ev.id`
  const occurrenceCounter = new Map<string, number>();
  const anchors: AnchorPoint[] = [];

  for (const ev of scoreIr.events) {
    const box = elementBoxByXmlId.get(ev.xml_id);
    if (!box) continue;

    const count = (occurrenceCounter.get(ev.xml_id) ?? 0) + 1;
    occurrenceCounter.set(ev.xml_id, count);
    const passIndex = parsePassIndex(ev.id, count);

    anchors.push({
      eventId: ev.id,
      xmlId: ev.xml_id,
      timeMs: ev.onset_ms,
      endTimeMs: Math.max(ev.release_ms, ev.onset_ms),
      passIndex,
      page: box.page,
      systemIndex: box.systemIndex,
      x: box.x,
      width: box.width,
      topY: box.topY,
      bottomY: box.bottomY,
    });
  }

  // Step 3: fallback to Verovio timemap only when ScoreIR xml_id lookup yielded < 2 anchors
  if (anchors.length < 2 && timemap.length > 0) {
    const maxScoreMs = Math.max(scoreIr.total_duration_ms, 1);
    const maxTmMs = Math.max(timemap[timemap.length - 1]?.tstamp ?? 1, 1);
    const scale = maxScoreMs / maxTmMs;

    for (let tIdx = 0; tIdx < timemap.length; tIdx++) {
      const entry = timemap[tIdx];
      const nextEntry = timemap[tIdx + 1];
      const ids = [...(entry.on ?? []), ...(entry.restsOn ?? [])];
      for (const id of ids) {
        let box = elementBoxByXmlId.get(id);
        if (!box) {
          const el = findSvgElementById(svgRoot, id);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const sysInfo = getSystemInfo(el);
          box = {
            xmlId: id,
            page: pageNumber,
            systemIndex: sysInfo.index,
            x: rect.left - svgRect.left + Math.min(rect.width * 0.2, 3),
            width: Math.max(8, rect.width),
            topY: sysInfo.topY,
            bottomY: sysInfo.bottomY,
          };
          elementBoxByXmlId.set(id, box);
        }

        const timeMs = entry.tstamp * scale;
        const endTimeMs = nextEntry ? Math.max(timeMs, nextEntry.tstamp * scale) : timeMs + 250;
        const count = (occurrenceCounter.get(id) ?? 0) + 1;
        occurrenceCounter.set(id, count);
        anchors.push({
          eventId: `${id}__tm${tIdx}`,
          xmlId: id,
          timeMs,
          endTimeMs,
          passIndex: count,
          page: box.page,
          systemIndex: box.systemIndex,
          x: box.x,
          width: box.width,
          topY: box.topY,
          bottomY: box.bottomY,
        });
        break;
      }
    }
  }

  anchors.sort((a, b) => a.timeMs - b.timeMs || a.passIndex - b.passIndex);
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
      classroomMode,
      onRehearsalMarkClick,
      className,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const svgHostRef = useRef<HTMLDivElement | null>(null);
    const playheadRef = useRef<HTMLDivElement | null>(null);

    const [engineLoading, setEngineLoading] = useState<boolean>(() => !cachedToolkit);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [svgMarkup, setSvgMarkup] = useState<string>('');
    const [pageCount, setPageCount] = useState(1);
    const [currentPage, setCurrentPage] = useState(1);
    const [verovioVersion, setVerovioVersion] = useState<string | null>(null);
    const [activeRehearsalIdx, setActiveRehearsalIdx] = useState<number>(-1);
    const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');

    const timemapRef = useRef<VerovioTimemapEntry[]>([]);
    const pageAnchorsRef = useRef<AnchorPoint[]>([]);
    const notePageMapRef = useRef<Map<string, number>>(new Map());
    const eventPassMapRef = useRef<Map<string, number>>(new Map());
    const passJudgmentsRef = useRef<Map<number, Map<string, VisualFeedbackStatus>>>(new Map());
    const currentXmlJudgmentRef = useRef<Map<string, VisualFeedbackStatus>>(new Map());
    const activePassRef = useRef<number>(1);
    const activeHighlightIdsRef = useRef<Set<string>>(new Set());
    const activePlayingXmlIdsRef = useRef<Set<string>>(new Set());
    const currentPageRef = useRef(1);
    const pageCountRef = useRef(1);
    const activeXmlRef = useRef<string>('');
    const measureWidthRef = useRef<number>(920);
    const lastAppliedPageSwitchRef = useRef<number>(0);

    const ZOOM_STEPS = [100, 125, 150, 175, 200] as const;

    currentPageRef.current = currentPage;
    pageCountRef.current = pageCount;

    const clearDomJudgments = useCallback(() => {
      const svg = svgHostRef.current?.querySelector('svg');
      if (!svg) return;
      svg.querySelectorAll('[data-judgment]').forEach((el) => {
        el.removeAttribute('data-judgment');
      });
      currentXmlJudgmentRef.current.clear();
    }, []);

    const paintPassJudgmentsToDom = useCallback(
      (passIndex: number) => {
        const svg = svgHostRef.current?.querySelector('svg');
        if (!svg) return;
        const passMap = passJudgmentsRef.current.get(passIndex);

        // Clear xml_ids that are no longer colored in this pass
        const prevEntries = Array.from(currentXmlJudgmentRef.current.keys());
        for (const xmlId of prevEntries) {
          if (!passMap || !passMap.has(xmlId)) {
            const el = findSvgElementById(svg, xmlId);
            if (el) el.removeAttribute('data-judgment');
            currentXmlJudgmentRef.current.delete(xmlId);
          }
        }

        if (!passMap) return;
        passMap.forEach((status, xmlId) => {
          if (currentXmlJudgmentRef.current.get(xmlId) === status) return;
          const el = findSvgElementById(svg, xmlId);
          if (el) {
            el.setAttribute('data-judgment', status);
            currentXmlJudgmentRef.current.set(xmlId, status);
          }
        });
      },
      []
    );

    const paintActiveHighlights = useCallback(() => {
      const svg = svgHostRef.current?.querySelector('svg');
      if (!svg) return;
      svg.querySelectorAll('[data-wait-active]').forEach((el) => {
        el.removeAttribute('data-wait-active');
      });
      activeHighlightIdsRef.current.forEach((xmlId) => {
        const el = findSvgElementById(svg, xmlId);
        if (el) el.setAttribute('data-wait-active', 'true');
      });
    }, []);

    const paintPlayingHighlights = useCallback((nextIds: Set<string>) => {
      const svg = svgHostRef.current?.querySelector('svg');
      if (!svg) return;
      const prevIds = activePlayingXmlIdsRef.current;

      prevIds.forEach((xmlId) => {
        if (!nextIds.has(xmlId)) {
          const el = findSvgElementById(svg, xmlId);
          if (el) el.removeAttribute('data-playing-active');
        }
      });
      nextIds.forEach((xmlId) => {
        if (!prevIds.has(xmlId)) {
          const el = findSvgElementById(svg, xmlId);
          if (el) el.setAttribute('data-playing-active', 'true');
        }
      });
      activePlayingXmlIdsRef.current = nextIds;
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
      currentXmlJudgmentRef.current.clear();
      activePlayingXmlIdsRef.current.clear();
      paintPassJudgmentsToDom(activePassRef.current);
      paintActiveHighlights();
    }, [scoreIr, paintPassJudgmentsToDom, paintActiveHighlights]);

    const renderPage = useCallback(async (pageNo: number) => {
      const tk = await getVerovioToolkit();
      const total = tk.getPageCount();
      const clamped = Math.max(1, Math.min(pageNo, Math.max(1, total)));
      const svg = tk.renderToSVG(clamped, false);
      setPageCount(total);
      setCurrentPage(clamped);
      setSvgMarkup(svg);
    }, []);

    const loadScoreIntoVerovio = useCallback(
      async (xml: string, widthPx: number) => {
        setLoading(true);
        setError(null);
        try {
          const tk = await getVerovioToolkit();
          setVerovioVersion(tk.getVersion());

          const baseScale = classroomMode
            ? widthPx < 800
              ? 68
              : 78
            : widthPx < 680
              ? 54
              : 64;
          const effectiveScale =
            zoomMode === 'fit'
              ? baseScale
              : Math.round(baseScale * (zoomMode / 100));

          const distinctMeasures = new Set<number>();
          if (scoreIr) {
            for (const ev of scoreIr.events) {
              distinctMeasures.add(ev.measure);
            }
          }
          const measureCount = Math.max(1, distinctMeasures.size);

          const fullVerovioWidth = Math.max(1000, Math.round((widthPx * 100) / effectiveScale));
          const verovioWidth =
            zoomMode === 'fit' && measureCount <= 6
              ? Math.min(fullVerovioWidth, Math.max(920, measureCount * 360))
              : fullVerovioWidth;

          tk.setOptions({
            pageWidth: verovioWidth,
            pageHeight: 1600,
            scale: effectiveScale,
            adjustPageHeight: true,
            breaks: 'auto',
            header: 'none',
            footer: 'none',
            svgViewBox: true,
            svgRemoveXlink: true,
            spacingStaff: 11,
            spacingSystem: 13,
            pageMarginTop: 36,
            pageMarginBottom: 36,
            pageMarginLeft: 32,
            pageMarginRight: 32,
          });

          const ok = tk.loadData(xml);
          if (!ok) {
            throw new Error(tk.getLog() || 'No se pudo cargar el archivo MusicXML en Verovio.');
          }

          timemapRef.current = tk.renderToTimemap({
            includeMeasures: true,
            includeRests: true,
          });

          const pageMap = new Map<string, number>();
          if (scoreIr) {
            for (const ev of scoreIr.events) {
              if (pageMap.has(ev.xml_id)) continue;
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
      [scoreIr, classroomMode, zoomMode]
    );

    // Lazy-load Verovio WASM chunk on mount
    useEffect(() => {
      if (cachedToolkit) {
        setEngineLoading(false);
        return;
      }
      let cancelled = false;
      setEngineLoading(true);
      getVerovioToolkit()
        .then((tk) => {
          if (cancelled) return;
          setVerovioVersion(tk.getVersion());
          setEngineLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          const message =
            err instanceof Error
              ? err.message
              : 'No se pudo inicializar el motor Verovio WASM.';
          setError(message);
          setEngineLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, []);

    // Precompute eventId -> passIndex map whenever scoreIr changes
    useEffect(() => {
      const passMap = new Map<string, number>();
      const occurrence = new Map<string, number>();
      if (scoreIr) {
        for (const ev of scoreIr.events) {
          const count = (occurrence.get(ev.xml_id) ?? 0) + 1;
          occurrence.set(ev.xml_id, count);
          passMap.set(ev.id, parsePassIndex(ev.id, count));
        }
      }
      eventPassMapRef.current = passMap;
      activePassRef.current = 1;
      setActiveRehearsalIdx(-1);
    }, [scoreIr]);

    // Load score whenever normalized_musicxml / rawXml / classroomMode changes
    useEffect(() => {
      const xml = scoreIr?.normalized_musicxml || rawXml;
      if (!xml) {
        setSvgMarkup('');
        setPageCount(1);
        setCurrentPage(1);
        pageAnchorsRef.current = [];
        passJudgmentsRef.current.clear();
        currentXmlJudgmentRef.current.clear();
        return;
      }

      const width = containerRef.current?.clientWidth
        ? Math.max(480, containerRef.current.clientWidth - 48)
        : 920;
      measureWidthRef.current = width;
      passJudgmentsRef.current.clear();
      currentXmlJudgmentRef.current.clear();
      activePassRef.current = 1;
      setCurrentPage(1);
      void loadScoreIntoVerovio(xml, width);
    }, [scoreIr, rawXml, loadScoreIntoVerovio]);

    useEffect(() => {
      if (!svgMarkup) return;
      const raf = requestAnimationFrame(() => {
        rebuildAnchors();
      });
      return () => cancelAnimationFrame(raf);
    }, [svgMarkup, rebuildAnchors]);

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

    useImperativeHandle(
      ref,
      () => ({
        applyJudgments(judgments: EventJudgment[]) {
          const svg = svgHostRef.current?.querySelector('svg');
          for (const j of judgments) {
            const passIdx = eventPassMapRef.current.get(j.event_id) ?? parsePassIndex(j.event_id, 1);
            let passMap = passJudgmentsRef.current.get(passIdx);
            if (!passMap) {
              passMap = new Map<string, VisualFeedbackStatus>();
              passJudgmentsRef.current.set(passIdx, passMap);
            }
            const ids = [j.xml_id, ...(j.tied_xml_ids ?? [])];
            for (const id of ids) {
              if (!id) continue;
              passMap.set(id, j.visual_status);
              if (passIdx === activePassRef.current && svg) {
                if (currentXmlJudgmentRef.current.get(id) !== j.visual_status) {
                  const el = findSvgElementById(svg, id);
                  if (el) {
                    el.setAttribute('data-judgment', j.visual_status);
                    currentXmlJudgmentRef.current.set(id, j.visual_status);
                  }
                }
              }
            }
          }
        },
        clearJudgments() {
          passJudgmentsRef.current.clear();
          activeHighlightIdsRef.current.clear();
          activePassRef.current = 1;
          clearDomJudgments();
          paintActiveHighlights();
        },
        goToPage(page: number) {
          void renderPage(page);
        },
        setActiveEventIds(eventIds: string[]) {
          const next = new Set<string>();
          if (scoreIr) {
            for (const evId of eventIds) {
              const ev = scoreIr.events.find((item) => item.id === evId);
              if (ev) {
                next.add(ev.xml_id);
                if (ev.tied_xml_ids) {
                  for (const tid of ev.tied_xml_ids) next.add(tid);
                }
              }
            }
          }
          activeHighlightIdsRef.current = next;
          paintActiveHighlights();
        },
      }),
      [renderPage, clearDomJudgments, paintActiveHighlights, scoreIr]
    );

    // Smooth playhead animation strictly driven by requestAnimationFrame + hardware audio clock
    useEffect(() => {
      let rafId = 0;

      const updatePlayhead = () => {
        const playhead = playheadRef.current;
        const scoreTimeMs = getScoreTimeMs();

        if (onFrameTick) {
          onFrameTick(scoreTimeMs);
        }

        if (scoreIr?.rehearsal_marks && scoreIr.rehearsal_marks.length > 0 && isPlaying) {
          let activeIdx = -1;
          for (let i = 0; i < scoreIr.rehearsal_marks.length; i++) {
            if (scoreTimeMs >= scoreIr.rehearsal_marks[i].time_ms - 10) {
              activeIdx = i;
            } else {
              break;
            }
          }
          setActiveRehearsalIdx((prev) => (prev === activeIdx ? prev : activeIdx));
        }

        if (playhead && scoreIr) {
          // Auto-pagination across multiple pages based on chronological unrolled events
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
            let curr = anchors[0];
            let next = anchors[anchors.length - 1];
            const lastAnchor = anchors[anchors.length - 1];

            if (scoreTimeMs <= anchors[0].timeMs) {
              curr = anchors[0];
              next = anchors[0];
            } else if (scoreTimeMs >= lastAnchor.timeMs) {
              curr = lastAnchor;
              next = lastAnchor;
            } else {
              for (let i = 0; i < anchors.length - 1; i++) {
                if (
                  scoreTimeMs >= anchors[i].timeMs &&
                  scoreTimeMs <= anchors[i + 1].timeMs
                ) {
                  curr = anchors[i];
                  next = anchors[i + 1];
                  break;
                }
              }
            }

            // Switch active pass coloring cleanly when entering a repeat/volta/DC/DS pass
            if (curr.passIndex !== activePassRef.current) {
              activePassRef.current = curr.passIndex;
              paintPassJudgmentsToDom(curr.passIndex);
            }

            let x = curr.x;
            let topY = curr.topY;
            let bottomY = curr.bottomY;

            const isBackwardOrSystemJump =
              next.x < curr.x - 4 ||
              next.systemIndex !== curr.systemIndex ||
              next.page !== curr.page ||
              next.passIndex !== curr.passIndex;

            if (curr === next && scoreTimeMs >= curr.timeMs) {
              // Smoothly travel across the final note until its full release
              const spanMs = Math.max(80, curr.endTimeMs - curr.timeMs);
              const t = Math.max(0, Math.min(1, (scoreTimeMs - curr.timeMs) / spanMs));
              x = curr.x + Math.min(Math.max(curr.width + 20, 32), 64) * t;
            } else if (next.timeMs > curr.timeMs && !isBackwardOrSystemJump) {
              const t = Math.max(
                0,
                Math.min(1, (scoreTimeMs - curr.timeMs) / (next.timeMs - curr.timeMs))
              );
              x = curr.x + (next.x - curr.x) * t;
            } else if (isBackwardOrSystemJump) {
              if (scoreTimeMs >= next.timeMs - 8) {
                // Clean jump to the repeated measure / new system
                x = next.x;
                topY = next.topY;
                bottomY = next.bottomY;
              } else {
                // Smoothly finish travelling across the current note until curr.endTimeMs
                const spanMs = Math.max(40, curr.endTimeMs - curr.timeMs);
                const t = Math.max(0, Math.min(1, (scoreTimeMs - curr.timeMs) / spanMs));
                x = curr.x + Math.min(curr.width, 32) * t;
              }
            }

            playhead.style.opacity = isPlaying && scoreTimeMs >= -10 ? '1' : '0.35';
            playhead.style.transform = `translate3d(${x.toFixed(1)}px, ${topY.toFixed(1)}px, 0)`;
            playhead.style.height = `${Math.max(40, bottomY - topY).toFixed(1)}px`;
          }

          // Live active note & syllable highlighting (diffed to avoid unnecessary DOM writes)
          if (isPlaying && scoreTimeMs >= -8) {
            const nextPlaying = new Set<string>();
            for (const ev of scoreIr.events) {
              if (ev.is_rest || ev.is_grace) continue;
              if (scoreTimeMs >= ev.onset_ms - 8 && scoreTimeMs <= ev.release_ms + 30) {
                nextPlaying.add(ev.xml_id);
                if (ev.tied_xml_ids) {
                  for (const tid of ev.tied_xml_ids) nextPlaying.add(tid);
                }
              }
            }
            let changed = nextPlaying.size !== activePlayingXmlIdsRef.current.size;
            if (!changed) {
              nextPlaying.forEach((id) => {
                if (!activePlayingXmlIdsRef.current.has(id)) changed = true;
              });
            }
            if (changed) {
              paintPlayingHighlights(nextPlaying);
            }
          } else if (activePlayingXmlIdsRef.current.size > 0) {
            paintPlayingHighlights(new Set());
          }
        }

        if (isPlaying) {
          rafId = requestAnimationFrame(updatePlayhead);
        }
      };

      if (isPlaying) {
        rafId = requestAnimationFrame(updatePlayhead);
      } else {
        if (playheadRef.current) {
          playheadRef.current.style.opacity = '0';
        }
        if (activePlayingXmlIdsRef.current.size > 0) {
          paintPlayingHighlights(new Set());
        }
      }

      return () => {
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [
      isPlaying,
      getScoreTimeMs,
      onFrameTick,
      scoreIr,
      renderPage,
      paintPassJudgmentsToDom,
      paintPlayingHighlights,
    ]);

    const hasTwoVoices = (scoreIr?.voices?.length ?? 0) >= 2;
    const hasMelodicPitch = Boolean(scoreIr?.has_melodic_pitch);
    const rehearsalMarks = scoreIr?.rehearsal_marks ?? [];
    const navCount = scoreIr?.navigation_map?.length ?? 0;

    return (
      <div className={`score-sheet-wrapper ${className ?? ''}`} ref={containerRef}>
        <div className="score-badges-bar">
          <div className="score-badges-left">
            {loopEnabled && loopStartMeasure !== undefined && loopEndMeasure !== undefined && (
              <span className="score-loop-banner">
                Bucle A-B: compás {Math.min(loopStartMeasure, loopEndMeasure)} —{' '}
                {Math.max(loopStartMeasure, loopEndMeasure)}
              </span>
            )}
            {hasTwoVoices && (
              <span className="score-feature-pill">
                2 voces ({scoreIr?.voices?.join(' · ')})
              </span>
            )}
            {hasMelodicPitch && (
              <span className="score-feature-pill melodic">Melódica (altura)</span>
            )}
            {navCount > 0 && (
              <span className="score-feature-pill">
                {navCount} marca{navCount === 1 ? '' : 's'} de navegación
              </span>
            )}
          </div>

          {svgMarkup && (
            <div className="score-zoom-controls" aria-label="Zoom de partitura">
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
                title="Ajustar partitura al ancho disponible"
              >
                Ajustar
              </button>
              {([100, 125, 150, 200] as const).map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`chip-btn tabular ${zoomMode === pct ? 'active' : ''}`}
                  onClick={() => setZoomMode(pct)}
                >
                  {pct}%
                </button>
              ))}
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
          )}
        </div>

        {rehearsalMarks.length > 0 && (
          <div className="rehearsal-bar" aria-label="Marcas de ensayo">
            <span className="rehearsal-bar-label">Ensayo</span>
            <div className="rehearsal-chips">
              {rehearsalMarks.map((mark, idx) => (
                <button
                  key={`${mark.label}-${mark.unrolled_measure}-${idx}`}
                  type="button"
                  className={`rehearsal-chip ${activeRehearsalIdx === idx ? 'active' : ''}`}
                  title={`Compás ${mark.unrolled_measure} (${(mark.time_ms / 1000).toFixed(1)} s)`}
                  onClick={() => onRehearsalMarkClick?.(mark)}
                >
                  <strong>{mark.label}</strong>
                  <span className="tabular">C.{mark.unrolled_measure}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {(engineLoading || loading) && (
          <div className="score-placeholder">
            <span className="score-spinner" />
            <span>
              {engineLoading
                ? 'Cargando motor de notación Verovio WASM…'
                : 'Compilando notación SMuFL con Verovio WASM…'}
            </span>
          </div>
        )}

        {!engineLoading && !loading && error && (
          <div className="score-error">
            <strong>Error de notación</strong>
            <p>{error}</p>
          </div>
        )}

        {!engineLoading && !loading && !error && !svgMarkup && (
          <div className="score-placeholder">
            <p className="score-empty-title">Sin partitura seleccionada</p>
            <p className="score-empty-sub">
              Selecciona una obra curricular, una partitura de referencia o carga un archivo MusicXML / MXL.
            </p>
          </div>
        )}

        {svgMarkup && (
          <div className={`score-svg-stage ${zoomMode !== 'fit' ? 'is-zoomed' : ''}`}>
            <div
              className="score-svg-container"
              style={zoomMode !== 'fit' ? { width: `${zoomMode}%`, minWidth: `${zoomMode}%` } : undefined}
            >
              <div
                ref={svgHostRef}
                dangerouslySetInnerHTML={{ __html: svgMarkup }}
              />
              <div className="score-playhead" ref={playheadRef} aria-hidden="true" />
            </div>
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
