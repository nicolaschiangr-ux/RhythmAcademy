import type { CSSProperties } from 'react';
import type { EloLeagueId } from '../../contracts/v4GamificationTypes';

export interface TeIconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

const baseProps = (size: number, className?: string, style?: CSSProperties) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  style,
  'aria-hidden': true as const,
});

/** Camino serpenteante de nodos + estrella superior (Academia & ELO) */
export function IconAcademyPath({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="17.5" cy="12" r="2.2" />
      <circle cx="7.5" cy="5.5" r="2.2" />
      <path d="M8.1 17.2c4.5-1 5.2-3.4 7.3-4.6" />
      <path d="M15.4 10.6c-2.6-1.8-3.6-3.3-5.8-4.4" />
      <path d="M18 3.2l.8 1.7 1.8.2-1.3 1.2.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.2 1.8-.2z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Rueda cromática de 12 divisiones + carita central + corchetes laterales de volumen */
export function IconTargetWheel({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="4.2" fill="#15803d" stroke="none" opacity="0.9" />
      <path d="M2.5 9a10.5 10.5 0 0 0 0 6" stroke="#1d4ed8" strokeWidth="2" />
      <path d="M21.5 9a10.5 10.5 0 0 1 0 6" stroke="#1d4ed8" strokeWidth="2" />
      <circle cx="10.6" cy="11.2" r="0.6" fill="#fff" stroke="none" />
      <circle cx="13.4" cy="11.2" r="0.6" fill="#fff" stroke="none" />
      <path d="M10.4 13.1c.9 1 2.3 1 3.2 0" stroke="#fff" strokeWidth="1.2" />
    </svg>
  );
}

/** 5 anillos concéntricos + medalla en las 12h (Daily Goal Rings) */
export function IconDailyRings({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <circle cx="12" cy="12" r="9.2" stroke="#ca8a04" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="6.8" stroke="#1d4ed8" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4.4" stroke="#b91c1c" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="2.1" fill="#15803d" stroke="none" />
      <circle cx="12" cy="2.8" r="1.4" fill="#0284c7" stroke="none" />
    </svg>
  );
}

/** Cúpulas semicirculares naranja/roja + círculo verde central (Estadísticas de afinación) */
export function IconTuningDomes({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M3.5 12a8.5 8.5 0 0 1 17 0" fill="#b91c1c" stroke="none" />
      <path d="M6.2 12a5.8 5.8 0 0 1 11.6 0" fill="#ea580c" stroke="none" />
      <path d="M7.5 12a4.5 4.5 0 0 0 9 0" fill="#b91c1c" stroke="none" opacity="0.85" />
      <circle cx="12" cy="12" r="3.4" fill="#15803d" stroke="#fff" strokeWidth="0.9" />
    </svg>
  );
}

/** Metrónomo triangular con aguja inclinada + signo '+' */
export function IconMetronomePlus({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M4.5 20L9 4h3l4.5 16z" />
      <line x1="10.5" y1="16.5" x2="15.5" y2="7" />
      <line x1="19" y1="6" x2="19" y2="12" strokeWidth="2" />
      <line x1="16" y1="9" x2="22" y2="9" strokeWidth="2" />
    </svg>
  );
}

/** Tubos acústicos cruzados de referencia tonal (Sound / Pitch Pipe) */
export function IconPitchPipe({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <rect x="4" y="9" width="16" height="4.2" rx="2.1" transform="rotate(-24 12 11.1)" />
      <rect x="4" y="10.8" width="16" height="4.2" rx="2.1" transform="rotate(24 12 12.9)" />
    </svg>
  );
}

/** Pentagrama de 5 líneas + corcheas + lápiz diagonal (Auto Exercise Creator) */
export function IconStaffPencil({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M3 6h12M3 9.5h12M3 13h10M3 16.5h8" strokeWidth="1.2" opacity="0.65" />
      <circle cx="6.2" cy="14.6" r="1.6" fill="currentColor" stroke="none" />
      <path d="M7.6 14.6V7.5l3.6-1v6.2" />
      <circle cx="9.8" cy="12.7" r="1.4" fill="currentColor" stroke="none" />
      <path d="M14 18.8l5.8-5.8 1.9 1.9-5.8 5.8-2.4.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 4 cuerdas verticales con columna iluminada (TE String Tuner) */
export function IconStringPegs({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <rect x="8.6" y="4" width="4.4" height="16" rx="1.2" fill="#15803d" opacity="0.28" stroke="#15803d" strokeWidth="1" />
      <line x1="5.8" y1="3.5" x2="5.8" y2="20.5" strokeWidth="1.9" />
      <line x1="10.8" y1="3.5" x2="10.8" y2="20.5" strokeWidth="1.6" />
      <line x1="15.2" y1="3.5" x2="15.2" y2="20.5" strokeWidth="1.3" />
      <line x1="19" y1="3.5" x2="19" y2="20.5" strokeWidth="1.1" />
    </svg>
  );
}

/** Curva espectral + línea vertical naranja en el 1er parcial */
export function IconSpectralPeak({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M2.5 18l3-3 2.5 1.5 2-11 2.2 10.5 2.3-4.5 2.2 4 2.3-2 2.5 4.5" stroke="#15803d" strokeWidth="1.8" />
      <line x1="10" y1="3" x2="10" y2="20" stroke="#ea580c" strokeWidth="1.9" />
    </svg>
  );
}

/** 4 barras escalonadas de serie armónica */
export function IconHarmonicBars({ size = 18, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <rect x="3" y="5" width="3.4" height="15" rx="0.8" fill="currentColor" stroke="none" />
      <rect x="8" y="9" width="3.4" height="11" rx="0.8" fill="currentColor" stroke="none" />
      <rect x="13" y="12.5" width="3.4" height="7.5" rx="0.8" fill="currentColor" stroke="none" />
      <rect x="18" y="15.5" width="3.2" height="4.5" rx="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Rayo de racha */
export function IconStreakBolt({ size = 16, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M13 2L4.5 13h6l-1 9L19.5 11h-6z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Escudo protector de racha (Streak Freeze) */
export function IconShieldFreeze({ size = 16, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M12 2.5l7 2.8v5.8c0 4.6-2.9 8.6-7 10.4-4.1-1.8-7-5.8-7-10.4V5.3z" fill="#0284c7" fillOpacity="0.16" stroke="#0284c7" />
      <path d="M12 7v8M8.5 11h7" stroke="#0284c7" strokeWidth="1.6" />
    </svg>
  );
}

/** Corona de maestría (0..3 coronas) */
export function IconCrown({
  size = 14,
  filled = false,
  className,
  style,
}: TeIconProps & { filled?: boolean }) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path
        d="M3 17l1.8-9.5L9.5 12 12 5.5 14.5 12l4.7-4.5L21 17z"
        fill={filled ? '#d97706' : 'none'}
        stroke={filled ? '#b45309' : 'currentColor'}
      />
      <line x1="4.5" y1="20" x2="19.5" y2="20" stroke={filled ? '#b45309' : 'currentColor'} />
    </svg>
  );
}

const LEAGUE_COLORS: Record<EloLeagueId, { fill: string; stroke: string }> = {
  bronce: { fill: '#b45309', stroke: '#78350f' },
  plata: { fill: '#64748b', stroke: '#334155' },
  oro: { fill: '#ca8a04', stroke: '#854d0e' },
  platino: { fill: '#0284c7', stroke: '#075985' },
  diamante: { fill: '#6d28d9', stroke: '#4c1d95' },
  maestro: { fill: '#111111', stroke: '#d97706' },
};

/** Escudo heráldico de Liga ELO */
export function IconEloCrest({
  size = 28,
  tier = 'bronce',
  className,
  style,
}: TeIconProps & { tier?: EloLeagueId }) {
  const palette = LEAGUE_COLORS[tier];
  return (
    <svg {...baseProps(size, className, style)}>
      <path
        d="M12 2.2l8 3.2v6.1c0 5-3.3 9.2-8 10.7-4.7-1.5-8-5.7-8-10.7V5.4z"
        fill={palette.fill}
        stroke={palette.stroke}
        strokeWidth="1.6"
      />
      <path
        d="M12 6.8l1.6 3.2 3.5.5-2.5 2.4.6 3.5-3.2-1.7-3.2 1.7.6-3.5-2.5-2.4 3.5-.5z"
        fill="#ffffff"
        stroke="none"
      />
    </svg>
  );
}

/** Onda sónica minimalista */
export function IconSoundWave({ size = 16, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M2 12c2.2-5 4.4-5 6.6 0s4.4 5 6.6 0 4.4-5 6.8 0" />
    </svg>
  );
}

/** Icono Ear-Candy (audio UI audiófilo) */
export function IconEarCandy({ size = 16, className, style }: TeIconProps) {
  return (
    <svg {...baseProps(size, className, style)}>
      <path d="M5 10v4h3.5L13 18V6L8.5 10z" fill="currentColor" stroke="none" opacity="0.9" />
      <path d="M16 9.2a4.2 4.2 0 0 1 0 5.6" />
      <path d="M18.6 6.8a7.6 7.6 0 0 1 0 10.4" />
    </svg>
  );
}

/** Resolver de icono para nodos de misión */
export function renderMissionIcon(iconName: string, size = 20) {
  switch (iconName) {
    case 'target':
      return <IconTargetWheel size={size} />;
    case 'rings':
      return <IconDailyRings size={size} />;
    case 'domes':
      return <IconTuningDomes size={size} />;
    case 'metro':
      return <IconMetronomePlus size={size} />;
    case 'pipe':
      return <IconPitchPipe size={size} />;
    case 'staff':
      return <IconStaffPencil size={size} />;
    case 'strings':
      return <IconStringPegs size={size} />;
    case 'spectral':
      return <IconSpectralPeak size={size} />;
    case 'harmonic':
      return <IconHarmonicBars size={size} />;
    case 'wave':
      return <IconSoundWave size={size} />;
    case 'academy':
    default:
      return <IconAcademyPath size={size} />;
  }
}
