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
import type { LoopRange } from '../engine/AudioBridge';
import { scorePctToChileanGrade } from '../gamification/eloAcademyStore';
import {
  classifyLilyPondFeedback,
  computeDictationMaskIds,
  formatChileanGrade,
  getEffectiveMaskedIds,
  resolveDiagnosticModeTransition,
  type AuditMarkKind,
  type DiagnosticMode,
  type DictationMaskPreset,
  type LilyPondFeedbackKind,
} from './lilypondCatalog';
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

interface LoopBandRect {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FeedbackChipItem {
  raId: string;
  kind: LilyPondFeedbackKind;
  x: number;
  y: number;
  symbol: string;
}

interface MaskedSlotItem {
  raId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  midi: number | null;
}

interface AuditBadgeItem {
  raId: string;
  kind: AuditMarkKind;
  x: number;
  y: number;
  letter: string;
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
  speedFactor: number;
  onSpeedFactorChange: (next: number) => void;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  availableMeasures: number[];
  onLoopChange: (next: LoopRange) => void;
  mutedVoices: string[];
  soloVoice: string | null;
  onToggleMuteVoice: (voice: string) => void;
  onToggleSoloVoice: (voice: string) => void;
  gapClickEnabled: boolean;
  onToggleGapClick: (next: boolean) => void;
  onActiveMidisChange?: (midis: number[]) => void;
  revealedMidiSignal?: { midi: number; seq: number } | null;
  isAssessmentMode?: boolean;
  showInlineRehearsalControls?: boolean;
  canUseLoop?: boolean;
  canUseMuteBars?: boolean;
  onOpenPrintGuide?: () => void;
  className?: string;
}

const ZOOM_STEPS = [100, 125, 150, 175, 200] as const;
const REHEARSAL_SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25] as const;

const FEEDBACK_SYMBOL: Record<LilyPondFeedbackKind, string> = {
  exact: '✓',
  early: '←',
  late: '→',
  'wrong-pitch': '≠',
  missed: '×',
};

const AUDIT_CYCLE: Array<AuditMarkKind | null> = [null, 'pulse', 'pitch', 'reading'];
const AUDIT_LETTER: Record<AuditMarkKind, string> = {
  pulse: 'P',
  pitch: 'A',
  reading: 'L',
};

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
    if (r.width >= svgRect.width * 0.25 && r.height <= 4) {
      horizYs.push(r.top - svgRect.top);
    }
  });
  horizYs.sort((a, b) => a - b);

  const bands: SystemBand[] = [];
  for (const y of horizYs) {
    const last = bands[bands.length - 1];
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

function resolveEffectiveVoiceSet(
  voices: string[],
  mutedVoices: string[],
  soloVoice: string | null
): Set<string> {
  if (soloVoice && voices.includes(soloVoice)) {
    return new Set([soloVoice]);
  }
  const mutedSet = new Set(mutedVoices);
  const active = voices.filter((v) => !mutedSet.has(v));
  return new Set(active);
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
      speedFactor,
      onSpeedFactorChange,
      loopEnabled,
      loopStartMeasure,
      loopEndMeasure,
      availableMeasures,
      onLoopChange,
      mutedVoices,
      soloVoice,
      onToggleMuteVoice,
      onToggleSoloVoice,
      gapClickEnabled,
      onToggleGapClick,
      onActiveMidisChange,
      revealedMidiSignal,
      isAssessmentMode = false,
      showInlineRehearsalControls = true,
      canUseLoop = true,
      canUseMuteBars = true,
      onOpenPrintGuide,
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
    const feedbackKindMapRef = useRef<Map<string, LilyPondFeedbackKind>>(new Map());
    const selectedIdRef = useRef<string | null>(null);
    const lastActiveMidiSigRef = useRef<string>('');
    const lastHandledRevealSeqRef = useRef<number>(0);

    const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
    const [cleanStandMode, setCleanStandMode] = useState<boolean>(false);
    const [selectedEvent, setSelectedEvent] = useState<RaManifestEvent | null>(null);
    const [activeHalos, setActiveHalos] = useState<
      Array<{ raId: string; x: number; y: number; width: number; height: number }>
    >([]);
    const [loopBands, setLoopBands] = useState<LoopBandRect[]>([]);
    const [feedbackChips, setFeedbackChips] = useState<FeedbackChipItem[]>([]);
    const [maskedSlots, setMaskedSlots] = useState<MaskedSlotItem[]>([]);
    const [auditBadges, setAuditBadges] = useState<AuditBadgeItem[]>([]);
    const [loopPickArmed, setLoopPickArmed] = useState<boolean>(false);
    const [loopPickStart, setLoopPickStart] = useState<number | null>(null);
    const [mappedCount, setMappedCount] = useState<number>(0);

    // Phase 3: Diagnostic / Dictation state (zero recompilation)
    const [diagnosticOpen, setDiagnosticOpen] = useState<boolean>(false);
    const [diagnosticMode, setDiagnosticMode] = useState<DiagnosticMode>('off');
    const [dictationPreset, setDictationPreset] = useState<DictationMaskPreset>('odd');
    const [maskedIds, setMaskedIds] = useState<Set<string>>(new Set());
    const [initialMaskedCount, setInitialMaskedCount] = useState<number>(0);
    const [auditMarks, setAuditMarks] = useState<Map<string, AuditMarkKind>>(new Map());

    const voices = entry.manifest.score_meta.voices;
    const effectiveVoices = useMemo(
      () => resolveEffectiveVoiceSet(voices, mutedVoices, soloVoice),
      [voices, mutedVoices, soloVoice]
    );
    const effectiveMaskedIds = useMemo(
      () => getEffectiveMaskedIds(diagnosticMode, maskedIds),
      [diagnosticMode, maskedIds]
    );

    const eventById = useMemo(() => {
      const map = new Map<string, RaManifestEvent>();
      for (const ev of entry.manifest.events) {
        map.set(ev.data_ra_id, ev);
      }
      return map;
    }, [entry.manifest.events]);

    const syncOverlayPositions = useCallback(() => {
      const anchors = anchorsRef.current;

      // Loop bands
      if (!loopEnabled || anchors.length === 0) {
        setLoopBands([]);
      } else {
        const lo = Math.min(loopStartMeasure, loopEndMeasure);
        const hi = Math.max(loopStartMeasure, loopEndMeasure);
        const bySystem = new Map<number, { minX: number; maxX: number; topY: number; bottomY: number }>();
        for (const a of anchors) {
          if (a.event.measure < lo || a.event.measure > hi) continue;
          const cur = bySystem.get(a.systemIndex);
          if (!cur) {
            bySystem.set(a.systemIndex, {
              minX: a.x - 6,
              maxX: a.x + a.width + 10,
              topY: a.topY,
              bottomY: a.bottomY,
            });
          } else {
            cur.minX = Math.min(cur.minX, a.x - 6);
            cur.maxX = Math.max(cur.maxX, a.x + a.width + 10);
            cur.topY = Math.min(cur.topY, a.topY);
            cur.bottomY = Math.max(cur.bottomY, a.bottomY);
          }
        }
        const rects: LoopBandRect[] = [];
        bySystem.forEach((b, sysIdx) => {
          rects.push({
            key: `loop-sys-${sysIdx}`,
            x: Math.max(0, b.minX),
            y: b.topY,
            width: Math.max(18, b.maxX - b.minX),
            height: Math.max(36, b.bottomY - b.topY),
          });
        });
        setLoopBands(rects);
      }

      // Feedback chips
      const fbChips: FeedbackChipItem[] = [];
      for (const a of anchors) {
        const kind = feedbackKindMapRef.current.get(a.raId);
        if (kind) {
          fbChips.push({
            raId: a.raId,
            kind,
            x: a.x + a.width / 2,
            y: a.topY - 2,
            symbol: FEEDBACK_SYMBOL[kind],
          });
        }
      }
      setFeedbackChips(fbChips);

      // Masked slots (Dictation)
      const slots: MaskedSlotItem[] = [];
      if (effectiveMaskedIds.size > 0) {
        for (const a of anchors) {
          if (effectiveMaskedIds.has(a.raId)) {
            slots.push({
              raId: a.raId,
              x: a.x - 3,
              y: a.y - 3,
              width: Math.max(18, a.width + 6),
              height: Math.max(18, a.height + 6),
              midi: a.event.pitch?.midi ?? null,
            });
          }
        }
      }
      setMaskedSlots(slots);

      // Audit badges
      const badges: AuditBadgeItem[] = [];
      if (auditMarks.size > 0) {
        for (const a of anchors) {
          const kind = auditMarks.get(a.raId);
          if (kind) {
            badges.push({
              raId: a.raId,
              kind,
              x: a.x + a.width / 2,
              y: a.bottomY + 2,
              letter: AUDIT_LETTER[kind],
            });
          }
        }
      }
      setAuditBadges(badges);
    }, [loopEnabled, loopStartMeasure, loopEndMeasure, effectiveMaskedIds, auditMarks]);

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
      syncOverlayPositions();
    }, [entry.manifest.events, syncOverlayPositions]);

    // Apply data-ra-muted attribute to silenced voice glyphs
    useEffect(() => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;
      svgRoot.querySelectorAll('[data-ra-id]').forEach((node) => {
        const v = node.getAttribute('data-ra-voice') || '1';
        if (voices.length >= 2 && !effectiveVoices.has(v)) {
          node.setAttribute('data-ra-muted', 'true');
        } else {
          node.removeAttribute('data-ra-muted');
        }
      });
    }, [entry.id, voices.length, effectiveVoices]);

    // Apply data-ra-masked & data-ra-audit attributes directly on SVG DOM
    useEffect(() => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;
      svgRoot.querySelectorAll('[data-ra-id]').forEach((node) => {
        const raId = node.getAttribute('data-ra-id') || '';
        if (effectiveMaskedIds.has(raId)) {
          node.setAttribute('data-ra-masked', 'true');
        } else {
          node.removeAttribute('data-ra-masked');
        }
        const audit = auditMarks.get(raId);
        if (audit) {
          node.setAttribute('data-ra-audit', audit);
        } else {
          node.removeAttribute('data-ra-audit');
        }
      });
      syncOverlayPositions();
    }, [entry.id, effectiveMaskedIds, auditMarks, syncOverlayPositions]);

    // Reset state strictly when the active score ID changes
    useEffect(() => {
      activeIdsRef.current.clear();
      waitIdsRef.current.clear();
      judgmentMapRef.current.clear();
      feedbackKindMapRef.current.clear();
      selectedIdRef.current = null;
      lastActiveMidiSigRef.current = '';
      setSelectedEvent(null);
      setActiveHalos([]);
      setFeedbackChips([]);
      setLoopPickArmed(false);
      setLoopPickStart(null);
      setMaskedIds(new Set());
      setInitialMaskedCount(0);
      setAuditMarks(new Map());
      setDiagnosticMode('off');
    }, [entry.id]);

    // Assessment integrity: disable diagnostic/dictation and loop pickers in certified evaluations
    useEffect(() => {
      if (!isAssessmentMode) return;
      setDiagnosticOpen(false);
      setDiagnosticMode('off');
      setMaskedIds(new Set());
      setInitialMaskedCount(0);
      setLoopPickArmed(false);
      setLoopPickStart(null);
    }, [isAssessmentMode]);

    // Re-measure anchor boxes cleanly after score change
    useEffect(() => {
      const frame = requestAnimationFrame(() => {
        measureAnchors();
      });
      return () => cancelAnimationFrame(frame);
    }, [entry.id, measureAnchors]);

    // Auto-reveal one matching dictation slot strictly on a NEW Virtual Metallophone strike
    useEffect(() => {
      if (!revealedMidiSignal || revealedMidiSignal.seq === lastHandledRevealSeqRef.current) {
        return;
      }
      lastHandledRevealSeqRef.current = revealedMidiSignal.seq;
      if (diagnosticMode !== 'dictation' || maskedIds.size === 0) return;
      const matchId = anchorsRef.current.find(
        (a) => maskedIds.has(a.raId) && a.event.pitch?.midi === revealedMidiSignal.midi
      )?.raId;
      if (!matchId) return;
      setMaskedIds((prev) => {
        const next = new Set(prev);
        next.delete(matchId);
        return next;
      });
    }, [revealedMidiSignal, diagnosticMode, maskedIds]);

    // Recompute overlays when loop or diagnostic bounds change
    useEffect(() => {
      syncOverlayPositions();
    }, [syncOverlayPositions]);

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

    const applyActiveHighlights = useCallback(
      (nextIds: Set<string>) => {
        const svgRoot = svgHostRef.current?.querySelector('svg');
        if (!svgRoot) return;

        activeIdsRef.current.forEach((oldId) => {
          if (!nextIds.has(oldId)) {
            const el = findRaElement(svgRoot, oldId);
            el?.removeAttribute('data-ra-active');
          }
        });
        nextIds.forEach((id) => {
          if (!activeIdsRef.current.has(id)) {
            const el = findRaElement(svgRoot, id);
            el?.setAttribute('data-ra-active', 'true');
          }
        });

        activeIdsRef.current = nextIds;

        const halos: Array<{ raId: string; x: number; y: number; width: number; height: number }> = [];
        const midis: number[] = [];
        for (const anchor of anchorsRef.current) {
          if (nextIds.has(anchor.raId)) {
            halos.push({
              raId: anchor.raId,
              x: anchor.x - 4,
              y: anchor.y - 4,
              width: anchor.width + 8,
              height: anchor.height + 8,
            });
            if (anchor.event.pitch?.midi !== undefined) {
              midis.push(anchor.event.pitch.midi);
            }
          }
        }
        setActiveHalos(halos);

        if (onActiveMidisChange) {
          const uniq = Array.from(new Set(midis)).sort((a, b) => a - b);
          const sig = uniq.join(',');
          if (sig !== lastActiveMidiSigRef.current) {
            lastActiveMidiSigRef.current = sig;
            onActiveMidisChange(uniq);
          }
        }
      },
      [onActiveMidisChange]
    );

    const clearDomJudgments = useCallback(() => {
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (svgRoot) {
        svgRoot.querySelectorAll('[data-judgment]').forEach((el) => el.removeAttribute('data-judgment'));
        svgRoot.querySelectorAll('[data-ra-feedback]').forEach((el) => el.removeAttribute('data-ra-feedback'));
        svgRoot.querySelectorAll('[data-wait-active]').forEach((el) => el.removeAttribute('data-wait-active'));
      }
      judgmentMapRef.current.clear();
      feedbackKindMapRef.current.clear();
      waitIdsRef.current.clear();
      setFeedbackChips([]);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        applyJudgments: (judgments: EventJudgment[]) => {
          const svgRoot = svgHostRef.current?.querySelector('svg');
          if (!svgRoot) return;
          for (const j of judgments) {
            const targetId = j.xml_id || j.event_id;
            const fbKind = classifyLilyPondFeedback(j);
            const allTargetIds = [targetId, ...(j.tied_xml_ids ?? [])];
            feedbackKindMapRef.current.set(targetId, fbKind);
            for (const tid of allTargetIds) {
              const el = findRaElement(svgRoot, tid);
              if (el) {
                el.setAttribute('data-judgment', j.visual_status);
                el.setAttribute('data-ra-feedback', fbKind);
                judgmentMapRef.current.set(tid, j.visual_status);
              }
            }
          }
          syncOverlayPositions();
        },
        clearJudgments: () => {
          clearDomJudgments();
        },
        goToPage: () => {
          // AOT bank renders crisp single-page landscape SVG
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
      [clearDomJudgments, syncOverlayPositions]
    );

    // Zero-drift rAF playhead & data-ra-id highlighting driven directly by AudioBridge
    useEffect(() => {
      let rafId = 0;

      const tick = () => {
        const scoreTimeMs = getScoreTimeMs();
        onFrameTick?.(scoreTimeMs);

        const anchors = anchorsRef.current;
        const playhead = playheadRef.current;
        const hasUnrolled = Boolean(entry.manifest.unroll_measures?.length);
        const anchorByRaId = hasUnrolled
          ? new Map(anchors.map((a) => [a.raId, a]))
          : null;

        if (playhead && anchors.length > 0 && isPlaying && scoreTimeMs >= -10) {
          const timelinePoints: Array<{
            onset_ms: number;
            release_ms: number;
            anchor: RaAnchorBox;
          }> = hasUnrolled && anchorByRaId
            ? entry.scoreIr.events
                .map((ev) => {
                  const anchor = anchorByRaId.get(ev.xml_id);
                  return anchor
                    ? { onset_ms: ev.onset_ms, release_ms: ev.release_ms, anchor }
                    : null;
                })
                .filter(
                  (p): p is { onset_ms: number; release_ms: number; anchor: RaAnchorBox } =>
                    p !== null
                )
            : anchors.map((anchor) => ({
                onset_ms: anchor.event.onset_ms,
                release_ms: anchor.event.release_ms,
                anchor,
              }));

          let currPt = timelinePoints[0];
          let nextPt = timelinePoints[0];
          const lastPt = timelinePoints[timelinePoints.length - 1];
          if (currPt && lastPt) {
            if (scoreTimeMs <= currPt.onset_ms) {
              currPt = timelinePoints[0];
              nextPt = timelinePoints[0];
            } else if (scoreTimeMs >= lastPt.onset_ms) {
              currPt = lastPt;
              nextPt = lastPt;
            } else {
              for (let i = 0; i < timelinePoints.length - 1; i++) {
                if (
                  scoreTimeMs >= timelinePoints[i].onset_ms &&
                  scoreTimeMs <= timelinePoints[i + 1].onset_ms
                ) {
                  currPt = timelinePoints[i];
                  nextPt = timelinePoints[i + 1];
                  break;
                }
              }
            }

            const curr = currPt.anchor;
            const next = nextPt.anchor;
            let x = curr.x;
            let topY = curr.topY;
            let bottomY = curr.bottomY;
            const sameSystem =
              next.systemIndex === curr.systemIndex && next.x >= curr.x - 4;

            if (currPt === nextPt) {
              const span = Math.max(80, currPt.release_ms - currPt.onset_ms);
              const t = Math.max(0, Math.min(1, (scoreTimeMs - currPt.onset_ms) / span));
              x = curr.x + Math.min(Math.max(curr.width + 18, 28), 56) * t;
            } else if (sameSystem && nextPt.onset_ms > currPt.onset_ms) {
              const t = Math.max(
                0,
                Math.min(
                  1,
                  (scoreTimeMs - currPt.onset_ms) / (nextPt.onset_ms - currPt.onset_ms)
                )
              );
              x = curr.x + (next.x - curr.x) * t;
            } else if (scoreTimeMs >= nextPt.onset_ms - 8) {
              x = next.x;
              topY = next.topY;
              bottomY = next.bottomY;
            }

            playhead.style.opacity = '1';
            playhead.style.transform = `translate3d(${x.toFixed(1)}px, ${topY.toFixed(1)}px, 0)`;
            playhead.style.height = `${Math.max(36, bottomY - topY).toFixed(1)}px`;
          }
        } else if (playhead) {
          playhead.style.opacity = '0';
        }

        if (isPlaying && scoreTimeMs >= -8) {
          const nextActive = new Set<string>();
          if (hasUnrolled) {
            for (const ev of entry.scoreIr.events) {
              if (ev.is_grace) continue;
              if (voices.length >= 2 && !effectiveVoices.has(ev.voice || '1')) continue;
              if (scoreTimeMs >= ev.onset_ms - 10 && scoreTimeMs <= ev.release_ms + 30) {
                nextActive.add(ev.xml_id);
                if (ev.tied_xml_ids) {
                  for (const tiedId of ev.tied_xml_ids) nextActive.add(tiedId);
                }
              }
            }
          } else {
            for (const ev of entry.manifest.events) {
              if (ev.is_grace) continue;
              if (voices.length >= 2 && !effectiveVoices.has(ev.voice || '1')) continue;
              if (scoreTimeMs >= ev.onset_ms - 10 && scoreTimeMs <= ev.release_ms + 30) {
                nextActive.add(ev.data_ra_id);
              }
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
    }, [isPlaying, getScoreTimeMs, onFrameTick, entry.manifest.events, entry.manifest.unroll_measures, entry.scoreIr.events, voices.length, effectiveVoices, applyActiveHighlights]);

    const handleSwitchDiagnosticMode = (nextMode: DiagnosticMode) => {
      const next = resolveDiagnosticModeTransition(
        { mode: diagnosticMode, maskedIds, initialMaskedCount },
        nextMode
      );
      setDiagnosticMode(next.mode);
      setMaskedIds(next.maskedIds);
      setInitialMaskedCount(next.initialMaskedCount);
    };

    const applyDictationPreset = (preset: DictationMaskPreset) => {
      setDictationPreset(preset);
      const next = computeDictationMaskIds(entry.manifest.events, preset);
      setMaskedIds(next);
      setInitialMaskedCount(next.size);
      setDiagnosticMode('dictation');
    };

    const handleRevealSlot = (raId: string) => {
      setMaskedIds((prev) => {
        const next = new Set(prev);
        next.delete(raId);
        return next;
      });
    };

    const handleSvgClick = (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      const raNode = target?.closest?.('[data-ra-id]') ?? null;
      const svgRoot = svgHostRef.current?.querySelector('svg');
      if (!svgRoot) return;

      // 1. Clickable A-B measure loop selection directly on SVG
      if (loopPickArmed && raNode) {
        const raId = raNode.getAttribute('data-ra-id');
        const clickedEv = raId ? eventById.get(raId) : null;
        if (clickedEv) {
          if (loopPickStart === null) {
            setLoopPickStart(clickedEv.measure);
            onLoopChange({
              enabled: true,
              startMeasure: clickedEv.measure,
              endMeasure: Math.max(clickedEv.measure, loopEndMeasure),
            });
          } else {
            const start = Math.min(loopPickStart, clickedEv.measure);
            const end = Math.max(loopPickStart, clickedEv.measure);
            onLoopChange({ enabled: true, startMeasure: start, endMeasure: end });
            setLoopPickStart(null);
            setLoopPickArmed(false);
          }
        }
        return;
      }

      // 2. Dictation manual toggle mode
      if (diagnosticMode === 'dictation' && dictationPreset === 'manual' && raNode) {
        const raId = raNode.getAttribute('data-ra-id');
        if (raId) {
          setMaskedIds((prev) => {
            const next = new Set(prev);
            if (next.has(raId)) next.delete(raId);
            else next.add(raId);
            setInitialMaskedCount((c) => Math.max(c, next.size));
            return next;
          });
        }
        return;
      }

      // 3. Editorial / Performance Audit SVG mode
      if (diagnosticMode === 'audit' && raNode) {
        const raId = raNode.getAttribute('data-ra-id');
        if (raId) {
          setAuditMarks((prev) => {
            const next = new Map(prev);
            const cur = next.get(raId) ?? null;
            const nextKind = AUDIT_CYCLE[(AUDIT_CYCLE.indexOf(cur) + 1) % AUDIT_CYCLE.length];
            if (nextKind === null) next.delete(raId);
            else next.set(raId, nextKind);
            return next;
          });
        }
        return;
      }

      // 4. Default event inspector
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
    const effectiveBpm = Math.round(entry.manifest.score_meta.initial_bpm * speedFactor);
    const minMeasure = availableMeasures[0] ?? 1;
    const maxMeasure =
      availableMeasures[availableMeasures.length - 1] ?? entry.manifest.score_meta.total_measures;
    const revealedCount = Math.max(0, initialMaskedCount - maskedIds.size);
    const effectiveUntimed = !isAssessmentMode && untimedTrainingMode;
    const showRehearsalBar =
      !isAssessmentMode &&
      (showInlineRehearsalControls || canUseLoop || voices.length >= 2);

    return (
      <div className={`score-sheet-wrapper lilypond-wrapper ${className ?? ''}`}>
        <div className="score-badges-bar lilypond-toolbar">
          <div className="score-badges-left">
            <span className="score-feature-pill ra-engine-pill">
              LilyPond {entry.manifest.lilypond_version} AOT
            </span>
            <span className="score-feature-pill">{entry.level}</span>
            <span className="score-feature-pill melodic">
              {entry.scoreIr.events.filter((e) => !e.is_rest).length} eventos · 0 textedit://
            </span>
            {entry.manifest.pedagogy.forbids_6_8 && (
              <span className="score-feature-pill">Sin 6/8</span>
            )}
          </div>

          <div className="lilypond-mode-toggles">
            {isAssessmentMode ? (
              <span className="score-feature-pill">Modo Evaluación certificada (ms)</span>
            ) : showInlineRehearsalControls ? (
              <button
                type="button"
                className={`chip-btn ${effectiveUntimed ? 'active' : ''}`}
                aria-pressed={effectiveUntimed}
                disabled={isPlaying}
                title="Alterna entre Entrenamiento guiado paso a paso (sin cronómetro) y A Tempo cronometrado"
                onClick={() => onToggleUntimedTraining(!effectiveUntimed)}
              >
                {effectiveUntimed ? 'Entrenamiento: Sin cronómetro' : 'Modo A Tempo (ms)'}
              </button>
            ) : null}

            <button
              type="button"
              className={`chip-btn ${chileanGradeEnabled ? 'active' : ''}`}
              aria-pressed={chileanGradeEnabled}
              title="Escala chilena opt-in 2,0–7,0 al 60% de exigencia (ROUND_HALF_UP)"
              onClick={() => onToggleChileanGrade(!chileanGradeEnabled)}
            >
              Escala 2,0–7,0 (60%)
            </button>

            {!isAssessmentMode && (
              <button
                type="button"
                className={`chip-btn ${diagnosticOpen ? 'active' : ''}`}
                aria-pressed={diagnosticOpen}
                title="Dictado (enmascarar notas SVG) y Auditoría de errores sin recompilar .ly"
                onClick={() => setDiagnosticOpen((v) => !v)}
              >
                Diagnóstico / Dictado
              </button>
            )}

            <button
              type="button"
              className={`chip-btn ${cleanStandMode ? 'active' : ''}`}
              aria-pressed={cleanStandMode}
              title="Oculta marcas de diagnóstico para lectura pura en atril"
              onClick={() => setCleanStandMode((v) => !v)}
            >
              Atril limpio
            </button>

            {onOpenPrintGuide && (
              <button
                type="button"
                className="chip-btn no-print"
                title="Abrir hoja imprimible Carta (US Letter) con encabezado institucional y SVG Emmentaler/Feta"
                onClick={onOpenPrintGuide}
              >
                Imprimir / PDF Guía
              </button>
            )}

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

        {/* Phase 3 Zero-Drift Rehearsal Controls Bar (deduplicated with top control-strip) */}
        {showRehearsalBar && (
          <div className="ra-rehearsal-bar" role="group" aria-label="Controles de ensayo zero-drift">
            {showInlineRehearsalControls && (
              <div className="ra-rehearsal-group">
                <span className="ra-rehearsal-label">Tempo</span>
                <input
                  type="range"
                  aria-label="Tempo de ensayo (50% a 125%)"
                  className="slider-editorial ra-speed-slider"
                  min={0.5}
                  max={1.25}
                  step={0.05}
                  disabled={isPlaying}
                  value={Math.max(0.5, Math.min(1.25, speedFactor))}
                  onChange={(e) => onSpeedFactorChange(Number(e.target.value))}
                />
                <span className="ra-rehearsal-readout tabular">
                  {Math.round(speedFactor * 100)}% · ♩={effectiveBpm}
                </span>
                <div className="speed-presets">
                  {REHEARSAL_SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isPlaying}
                      className={`chip-btn tabular ${Math.abs(speedFactor - preset) < 0.01 ? 'active' : ''}`}
                      onClick={() => onSpeedFactorChange(preset)}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {canUseLoop && (
              <div className="ra-rehearsal-group">
                {showInlineRehearsalControls && (
                  <>
                    <button
                      type="button"
                      disabled={isPlaying}
                      className={`chip-btn ${loopEnabled ? 'active' : ''}`}
                      aria-pressed={loopEnabled}
                      onClick={() =>
                        onLoopChange({
                          enabled: !loopEnabled,
                          startMeasure: Math.min(loopStartMeasure, loopEndMeasure) || minMeasure,
                          endMeasure: Math.max(loopStartMeasure, loopEndMeasure) || maxMeasure,
                        })
                      }
                    >
                      Bucle A–B
                    </button>
                    <select
                      aria-label="Compás inicial A"
                      className="select-editorial select-compact tabular"
                      disabled={isPlaying}
                      value={loopStartMeasure}
                      onChange={(e) => {
                        const nextStart = Number(e.target.value);
                        onLoopChange({
                          enabled: true,
                          startMeasure: nextStart,
                          endMeasure: Math.max(nextStart, loopEndMeasure),
                        });
                      }}
                    >
                      {availableMeasures.map((m) => (
                        <option key={`lp-a-${m}`} value={m}>
                          A: C.{m}
                        </option>
                      ))}
                    </select>
                    <span className="range-sep">–</span>
                    <select
                      aria-label="Compás final B"
                      className="select-editorial select-compact tabular"
                      disabled={isPlaying}
                      value={loopEndMeasure}
                      onChange={(e) => {
                        const nextEnd = Number(e.target.value);
                        onLoopChange({
                          enabled: true,
                          startMeasure: Math.min(loopStartMeasure, nextEnd),
                          endMeasure: nextEnd,
                        });
                      }}
                    >
                      {availableMeasures.map((m) => (
                        <option key={`lp-b-${m}`} value={m}>
                          B: C.{m}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button
                  type="button"
                  disabled={isPlaying}
                  className={`chip-btn ${loopPickArmed ? 'active' : ''}`}
                  aria-pressed={loopPickArmed}
                  title="Haz clic en 2 notas del SVG para fijar los compases A y B"
                  onClick={() => {
                    setLoopPickArmed((prev) => !prev);
                    setLoopPickStart(null);
                  }}
                >
                  {loopPickArmed
                    ? loopPickStart === null
                      ? 'Clic compás A…'
                      : `A=C.${loopPickStart} · Clic B…`
                    : 'Marcar A–B en SVG'}
                </button>
              </div>
            )}

            {showInlineRehearsalControls && canUseMuteBars && (
              <div className="ra-rehearsal-group">
                <button
                  type="button"
                  disabled={isPlaying}
                  className={`chip-btn ${gapClickEnabled ? 'active' : ''}`}
                  aria-pressed={gapClickEnabled}
                  title="Alterna 1 compás con clic y 1 compás en silencio para entrenar pulso interno (PulsoLab)"
                  onClick={() => onToggleGapClick(!gapClickEnabled)}
                >
                  Gap-Click (1+1)
                </button>
              </div>
            )}

            {voices.length >= 2 && (
              <div className="ra-rehearsal-group ra-voice-controls" aria-label="Control por voz Mute y Solo">
                <span className="ra-rehearsal-label">Voces</span>
                {voices.map((v) => {
                  const isMuted = mutedVoices.includes(v);
                  const isSolo = soloVoice === v;
                  const audible = effectiveVoices.has(v);
                  return (
                    <div key={v} className={`ra-voice-pill ${audible ? '' : 'is-silenced'}`}>
                      <span>Voz {v}</span>
                      <button
                        type="button"
                        disabled={isPlaying}
                        className={`ra-ms-btn ${isMuted ? 'active-mute' : ''}`}
                        aria-pressed={isMuted}
                        title={`Silenciar Voz ${v}`}
                        onClick={() => onToggleMuteVoice(v)}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        disabled={isPlaying}
                        className={`ra-ms-btn ${isSolo ? 'active-solo' : ''}`}
                        aria-pressed={isSolo}
                        title={`Solo Voz ${v}`}
                        onClick={() => onToggleSoloVoice(v)}
                      >
                        S
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Phase 3 Diagnostic / Dictation panel (zero .ly recompilation) */}
        {!isAssessmentMode && diagnosticOpen && (
          <div className="ra-diagnostic-panel" role="region" aria-label="Modo Diagnóstico y Dictado sobre SVG">
            <div className="ra-rehearsal-group">
              <span className="ra-rehearsal-label">Modo</span>
              <button
                type="button"
                className={`chip-btn ${diagnosticMode === 'dictation' ? 'active' : ''}`}
                onClick={() => applyDictationPreset(dictationPreset)}
              >
                Dictado (ocultar notas)
              </button>
              <button
                type="button"
                className={`chip-btn ${diagnosticMode === 'audit' ? 'active' : ''}`}
                onClick={() => handleSwitchDiagnosticMode('audit')}
              >
                Auditoría SVG (marcar errores)
              </button>
              <button
                type="button"
                className={`chip-btn ${diagnosticMode === 'off' ? 'active' : ''}`}
                onClick={() => handleSwitchDiagnosticMode('off')}
              >
                Inspector
              </button>
            </div>

            {diagnosticMode === 'dictation' && (
              <div className="ra-rehearsal-group">
                <button
                  type="button"
                  className={`chip-btn ${dictationPreset === 'odd' ? 'active' : ''}`}
                  onClick={() => applyDictationPreset('odd')}
                >
                  Impares (50%)
                </button>
                <button
                  type="button"
                  className={`chip-btn ${dictationPreset === 'even_measures' ? 'active' : ''}`}
                  onClick={() => applyDictationPreset('even_measures')}
                >
                  Compases pares
                </button>
                <button
                  type="button"
                  className={`chip-btn ${dictationPreset === 'cadence' ? 'active' : ''}`}
                  onClick={() => applyDictationPreset('cadence')}
                >
                  Cadencia final
                </button>
                <button
                  type="button"
                  className={`chip-btn ${dictationPreset === 'manual' ? 'active' : ''}`}
                  onClick={() => {
                    setDictationPreset('manual');
                    setDiagnosticMode('dictation');
                  }}
                >
                  Manual (clic)
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => setMaskedIds(new Set())}
                >
                  Revelar todo
                </button>
                <span className="ra-diagnostic-stat tabular">
                  {initialMaskedCount > 0
                    ? `${revealedCount}/${initialMaskedCount} reveladas`
                    : 'Clic en una nota para ocultar'}
                </span>
              </div>
            )}

            {diagnosticMode === 'audit' && (
              <div className="ra-rehearsal-group">
                <span className="ra-diagnostic-stat">
                  Clic en nota: Pulso (<strong>P</strong>) → Altura (<strong>A</strong>) → Lectura (<strong>L</strong>)
                </span>
                <span className="ra-diagnostic-stat tabular">
                  {auditMarks.size} marca{auditMarks.size === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  className="chip-btn"
                  disabled={auditMarks.size === 0}
                  onClick={() => setAuditMarks(new Map())}
                >
                  Limpiar marcas
                </button>
              </div>
            )}
          </div>
        )}

        <div className={`ra-pedagogy-strip ${effectiveUntimed ? 'is-training' : 'is-eval'}`}>
          <span className="ra-pedagogy-note">
            {effectiveUntimed ? (
              <>
                <strong>Modo Entrenamiento sin cronómetro:</strong> lectura y percepción guiada paso a paso · {entry.manifest.pedagogy.focus}.
              </>
            ) : (
              <>
                <strong>{isAssessmentMode ? 'Evaluación certificada (ms):' : 'Modo A Tempo (ms):'}</strong> juicio rítmico y de altura sincronizado al reloj de hardware con registro en Elo de 7 ejes.
              </>
            )}
          </span>
          <div className="ra-pedagogy-right">
            {feedbackChips.length > 0 && !cleanStandMode && (
              <span className="ra-feedback-legend tabular">
                <span className="fb-exact">✓ Exacto</span>
                <span className="fb-early">←/→ Adel./Atr.</span>
                <span className="fb-wrong-pitch">≠ Altura</span>
                <span className="fb-missed">× Omitido</span>
              </span>
            )}
            {chileanGradeEnabled && (
              <span className="ra-grade-chip tabular">
                Nota (60% = 4,0 · ROUND_HALF_UP):{' '}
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
        </div>

        <div className={`score-svg-stage ${zoomMode !== 'fit' ? 'is-zoomed' : ''}`}>
          <div
            ref={svgContainerRef}
            className={`score-svg-container score-svg-lilypond ${cleanStandMode ? 'ra-clean-stand' : ''} ${loopPickArmed ? 'ra-loop-pick-mode' : ''}`}
            style={zoomMode !== 'fit' ? { width: `${zoomMode}%`, minWidth: `${zoomMode}%` } : undefined}
            onClick={handleSvgClick}
          >
            <div ref={svgHostRef} dangerouslySetInnerHTML={{ __html: entry.svgMarkup }} />

            {loopBands.length > 0 && (
              <div className="ra-loop-layer" aria-hidden="true">
                {loopBands.map((band) => (
                  <div
                    key={band.key}
                    className="ra-loop-band"
                    style={{
                      transform: `translate3d(${band.x.toFixed(1)}px, ${band.y.toFixed(1)}px, 0)`,
                      width: `${band.width.toFixed(1)}px`,
                      height: `${band.height.toFixed(1)}px`,
                    }}
                  />
                ))}
              </div>
            )}

            {diagnosticMode === 'dictation' && maskedSlots.length > 0 && (
              <div className="ra-dictation-layer">
                {maskedSlots.map((slot) => (
                  <button
                    key={slot.raId}
                    type="button"
                    className="ra-dictation-mask"
                    title="Clic para revelar nota oculta"
                    style={{
                      transform: `translate3d(${slot.x.toFixed(1)}px, ${slot.y.toFixed(1)}px, 0)`,
                      width: `${slot.width.toFixed(1)}px`,
                      height: `${slot.height.toFixed(1)}px`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRevealSlot(slot.raId);
                    }}
                  >
                    ?
                  </button>
                ))}
              </div>
            )}

            {!cleanStandMode && feedbackChips.length > 0 && (
              <div className="ra-feedback-layer" aria-hidden="true">
                {feedbackChips.map((chip) => (
                  <span
                    key={`fb-${chip.raId}`}
                    className={`ra-feedback-chip fb-${chip.kind}`}
                    style={{
                      transform: `translate3d(${(chip.x - 8).toFixed(1)}px, ${Math.max(0, chip.y - 14).toFixed(1)}px, 0)`,
                    }}
                  >
                    {chip.symbol}
                  </span>
                ))}
              </div>
            )}

            {!cleanStandMode && auditBadges.length > 0 && (
              <div className="ra-audit-layer" aria-hidden="true">
                {auditBadges.map((b) => (
                  <span
                    key={`aud-${b.raId}`}
                    className={`ra-audit-badge audit-${b.kind}`}
                    style={{
                      transform: `translate3d(${(b.x - 8).toFixed(1)}px, ${b.y.toFixed(1)}px, 0)`,
                    }}
                  >
                    {b.letter}
                  </span>
                ))}
              </div>
            )}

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
