import { useEffect, useRef } from 'react';
import { earCandy } from '../../engine/earCandy';

export interface SonicReactiveBackdropProps {
  enabled: boolean;
  micRms: number;
  pitchHz: number | null;
  pitchCents: number | null;
  isInTune: boolean;
  beatTick: number;
  beatAccent: 'strong' | 'medium' | 'weak';
}

interface RippleRing {
  xNorm: number;
  yNorm: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
}

/**
 * Fondo minimalista editorial con cuerdas de ondas estacionarias y anillos acústicos
 * reactivos en tiempo real al micrófono, al pulso del metrónomo y al motor Ear-Candy.
 * Gobernado estrictamente por `requestAnimationFrame` (cero `setInterval`).
 */
export function SonicReactiveBackdrop({
  enabled,
  micRms,
  pitchHz,
  pitchCents,
  isInTune,
  beatTick,
  beatAccent,
}: SonicReactiveBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ripplesRef = useRef<RippleRing[]>([]);
  const stateRef = useRef({ micRms, pitchHz, pitchCents, isInTune, enabled });
  const smoothRmsRef = useRef(0);
  const lastBeatTickRef = useRef(beatTick);

  useEffect(() => {
    stateRef.current = { micRms, pitchHz, pitchCents, isInTune, enabled };
  }, [micRms, pitchHz, pitchCents, isInTune, enabled]);

  // Spawn beat ripple
  useEffect(() => {
    if (!enabled || beatTick === lastBeatTickRef.current || beatTick <= 0) return;
    lastBeatTickRef.current = beatTick;
    const isStrong = beatAccent === 'strong';
    ripplesRef.current.push({
      xNorm: 0.5,
      yNorm: 0.5,
      radius: 18,
      maxRadius: isStrong ? 420 : 280,
      alpha: isStrong ? 0.14 : 0.08,
      color: isStrong ? '#111111' : '#1d4ed8',
    });
    if (ripplesRef.current.length > 14) ripplesRef.current.shift();
  }, [enabled, beatTick, beatAccent]);

  // Spawn ear-candy UI impulse ripple
  useEffect(() => {
    return earCandy.onImpulse((imp) => {
      if (!stateRef.current.enabled) return;
      ripplesRef.current.push({
        xNorm: 0.18 + Math.random() * 0.64,
        yNorm: 0.14 + Math.random() * 0.35,
        radius: 12,
        maxRadius: 200 + imp.intensity * 260,
        alpha: 0.09 + imp.intensity * 0.12,
        color: imp.color,
      });
      if (ripplesRef.current.length > 18) ripplesRef.current.shift();
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const draw = (nowMs: number) => {
      ctx.clearRect(0, 0, width, height);
      const st = stateRef.current;

      if (!st.enabled) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }

      const t = nowMs / 1000;
      smoothRmsRef.current += (Math.min(1, st.micRms * 5) - smoothRmsRef.current) * 0.12;
      const energy = smoothRmsRef.current;

      // Semantic editorial tint
      let strokeColor = 'rgba(17, 17, 17, 0.065)';
      if (energy > 0.04) {
        if (st.isInTune) strokeColor = 'rgba(21, 128, 61, 0.14)';
        else if (st.pitchCents !== null && st.pitchCents < -2)
          strokeColor = 'rgba(180, 83, 9, 0.13)';
        else if (st.pitchCents !== null && st.pitchCents > 2)
          strokeColor = 'rgba(109, 40, 217, 0.13)';
      }

      // Standing harmonic strings (3 ultra-clean lines)
      const harmonicN = st.pitchHz
        ? Math.max(1, Math.min(7, Math.round(Math.log2(st.pitchHz / 110) * 1.4)))
        : 2;

      const yAnchors = [height * 0.24, height * 0.56, height * 0.82];
      yAnchors.forEach((yBase, lineIdx) => {
        const mode = harmonicN + (lineIdx % 2);
        const amp = 5 + energy * (26 + lineIdx * 8) + Math.sin(t * 0.7 + lineIdx) * 3.5;
        const speed = 1.15 + lineIdx * 0.35 + energy * 1.8;

        ctx.beginPath();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineIdx === 1 ? 1.4 : 1.0;

        const steps = 64;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = u * width;
          const env = Math.sin(Math.PI * u); // pinned endpoints like a guitar/violin string
          const y =
            yBase +
            Math.sin(u * Math.PI * mode) * Math.cos(t * speed + lineIdx * 1.1) * amp * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });

      // Expanding acoustic ripple rings
      const ripples = ripplesRef.current;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.radius += 2.6;
        r.alpha *= 0.968;
        if (r.radius >= r.maxRadius || r.alpha < 0.006) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(r.xNorm * width, r.yNorm * height, r.radius, 0, Math.PI * 2);
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = r.alpha;
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="sonic-backdrop-canvas" aria-hidden="true" />;
}
