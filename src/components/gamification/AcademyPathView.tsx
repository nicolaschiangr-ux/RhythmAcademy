import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AcademyGamificationState,
  AcademyMissionNode,
  EloDomainAxis,
} from '../../contracts/v4GamificationTypes';
import type { ProfessionalPortfolioState } from '../../contracts/v4PortfolioTypes';
import type { PracticeStreakPayload } from '../../contracts/v4StudioTypes';
import {
  ACADEMY_COURSES,
  ELO_DOMAIN_LABELS,
  ELO_DOMAIN_ORDER,
  evaluateAchievements,
  getEloLeague,
  getRecommendedMission,
} from '../../gamification/eloAcademyStore';
import { earCandy } from '../../engine/earCandy';
import {
  IconCrown,
  IconEloCrest,
  IconShieldFreeze,
  IconStreakBolt,
  renderMissionIcon,
} from '../icons/TeIcons';

export interface AcademyPathViewProps {
  gamification: AcademyGamificationState;
  streakPayload: PracticeStreakPayload;
  portfolio: ProfessionalPortfolioState;
  onLaunchMission: (node: AcademyMissionNode) => void;
}

const DOMAIN_ORDER: readonly EloDomainAxis[] = ELO_DOMAIN_ORDER;

const RING_SPECS = [
  { key: 'practice_time', label: 'Práctica', color: '#5c5c5c', r: 52 },
  { key: 'metronome', label: 'Metrónomo', color: '#005a8d', r: 43 },
  { key: 'recorder', label: 'Tomas', color: '#b24600', r: 34 },
  { key: 'analysis', label: 'Análisis', color: '#5b21b6', r: 25 },
  { key: 'te_sounds', label: 'Sonidos TE', color: '#0e6027', r: 16 },
] as const;

const DAY_LABELS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export function AcademyPathView({
  gamification,
  streakPayload,
  portfolio,
  onLaunchMission,
}: AcademyPathViewProps) {
  const [achFilter, setAchFilter] = useState<'all' | 'unlocked' | 'progress'>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const coursesColRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selectedNodeId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedNodeId(null);
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.path-node-slot.is-expanded')) return;
      setSelectedNodeId(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [selectedNodeId]);

  const league = useMemo(() => getEloLeague(gamification.globalElo), [gamification.globalElo]);
  const recommended = useMemo(() => getRecommendedMission(gamification), [gamification]);
  const achievements = useMemo(
    () => evaluateAchievements(gamification, streakPayload, portfolio),
    [gamification, streakPayload, portfolio]
  );

  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const achGlobalPct = Math.round((unlockedCount / Math.max(1, achievements.length)) * 100);
  const filteredAchievements = achievements.filter((a) =>
    achFilter === 'unlocked' ? a.unlocked : achFilter === 'progress' ? !a.unlocked : true
  );

  const totalCrowns = Object.values(gamification.nodeProgress).reduce((acc, n) => acc + n.crowns, 0);
  const maxTotalCrowns = useMemo(
    () => ACADEMY_COURSES.reduce((acc, c) => acc + c.nodes.length * 3, 0),
    []
  );
  const lastDelta = gamification.eloHistory[gamification.eloHistory.length - 1]?.delta ?? 0;

  // XP level bar progress
  const currentLevelFloor = (gamification.level - 1) ** 2 * 65;
  const nextLevelFloor = gamification.level ** 2 * 65;
  const xpPct = Math.max(
    0,
    Math.min(100, Math.round(((gamification.totalXp - currentLevelFloor) / Math.max(1, nextLevelFloor - currentLevelFloor)) * 100))
  );

  // Heptagonal Radar SVG points (7 orthogonal Elo/IRT axes with generous horizontal margin)
  const radarCenterX = 136;
  const radarCenterY = 110;
  const radarMaxR = 56;
  const radarPoints = DOMAIN_ORDER.map((axis, idx) => {
    const angle = (Math.PI * 2 * idx) / DOMAIN_ORDER.length - Math.PI / 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const elo = gamification.domainElo[axis] ?? 1000;
    const uncertainty = gamification.domainUncertainty?.[axis] ?? 120;
    const norm = Math.max(0.18, Math.min(1, (elo - 800) / 1000));
    const textAnchor: 'start' | 'middle' | 'end' =
      cosA > 0.25 ? 'start' : cosA < -0.25 ? 'end' : 'middle';
    const labelOffsetX = cosA > 0.25 ? 10 : cosA < -0.25 ? -10 : 0;
    const labelOffsetY = sinA > 0.6 ? 18 : sinA < -0.6 ? -16 : 0;
    return {
      axis,
      label: ELO_DOMAIN_LABELS[axis],
      elo,
      uncertainty,
      textAnchor,
      x: radarCenterX + cosA * radarMaxR * norm,
      y: radarCenterY + sinA * radarMaxR * norm,
      lx: radarCenterX + cosA * radarMaxR + labelOffsetX,
      ly: radarCenterY + sinA * radarMaxR + labelOffsetY,
    };
  });

  const radarPolygon = radarPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // ELO Sparkline
  const hist = gamification.eloHistory;
  const minH = Math.min(...hist.map((h) => h.globalElo), 950);
  const maxH = Math.max(...hist.map((h) => h.globalElo), minH + 60);
  const sparkPath = hist
    .map((h, i) => {
      const x = (i / Math.max(1, hist.length - 1)) * 220;
      const y = 46 - ((h.globalElo - minH) / Math.max(1, maxH - minH)) * 38;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  // Last 7 days strip
  const weekStrip = useMemo(() => {
    const set = new Set(gamification.weeklyActivityDays);
    const out: Array<{ key: string; label: string; active: boolean }> = [];
    const now = new Date();
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dow = (d.getDay() + 6) % 7;
      out.push({ key, label: DAY_LABELS[dow], active: set.has(key) });
    }
    return out;
  }, [gamification.weeklyActivityDays]);

  return (
    <div className="academy-shell">
      {/* HERO: ELO + League + Streak + Recommended Mission */}
      <section className="academy-hero-card">
        <div className="academy-hero-left">
          <div className="academy-crest-wrap">
            <IconEloCrest size={52} tier={league.id} />
          </div>
          <div>
            <div className="academy-league-row">
              <span className="academy-league-badge" style={{ borderColor: league.color, color: league.color }}>
                {league.title}
              </span>
              <span className="academy-lvl-pill tabular">Nivel {gamification.level}</span>
            </div>
            <div className="academy-elo-big tabular">
              {gamification.globalElo} <small>ELO Musical</small>
              {lastDelta !== 0 && (
                <span className={`elo-delta-pill ${lastDelta > 0 ? 'pos' : 'neg'}`}>
                  {lastDelta > 0 ? `+${lastDelta}` : lastDelta}
                </span>
              )}
            </div>
            <div className="academy-xp-wrap">
              <div className="academy-xp-bar">
                <div className="academy-xp-fill" style={{ width: `${xpPct}%` }} />
              </div>
              <span className="studio-sub tabular">
                {gamification.totalXp} XP · {league.nextMinElo ? `${league.progressToNextPct}% hacia siguiente liga (${league.nextMinElo})` : 'Liga máxima alcanzada'}
              </span>
            </div>
          </div>
        </div>

        <div className="academy-hero-stats tabular">
          <div className="hero-pill streak">
            <IconStreakBolt size={16} />
            <strong>{streakPayload.current_streak_days} d</strong>
            <span>Racha</span>
          </div>
          <div className="hero-pill freeze">
            <IconShieldFreeze size={16} />
            <strong>{gamification.streakFreezes}</strong>
            <span>Escudos</span>
          </div>
          <div className="hero-pill crowns">
            <IconCrown size={15} filled />
            <strong>{totalCrowns}/{maxTotalCrowns}</strong>
            <span>Coronas</span>
          </div>
          <button
            type="button"
            className="btn-primary academy-cta"
            onClick={() => {
              earCandy.playNavSelect(3);
              onLaunchMission(recommended);
            }}
          >
            Continuar: {recommended.title} →
          </button>
        </div>
      </section>

      <div className="academy-main-grid">
        {/* LEFT COLUMN: 8 GUIDED MODULES ALIGNED TO PLAN MAESTRO 2027 */}
        <div className="academy-courses-col" ref={coursesColRef}>
          {ACADEMY_COURSES.map((course) => {
            const courseCrowns = course.nodes.reduce(
              (acc, n) => acc + (gamification.nodeProgress[n.id]?.crowns ?? 0),
              0
            );
            const coursePct = Math.round((courseCrowns / (course.nodes.length * 3)) * 100);
            const hasOpenPopover = course.nodes.some((n) => n.id === selectedNodeId);
            return (
              <section
                key={course.id}
                className={`course-path-card ${hasOpenPopover ? 'has-open-popover' : ''}`}
                data-course-code={course.code}
              >
                <div className="course-path-header" style={{ borderLeftColor: course.accentColor }}>
                  <div>
                    <div className="course-code-row">
                      <span className="course-code-pill" style={{ background: course.accentColor }}>
                        {course.code}
                      </span>
                      <span className="course-level-tag">{course.levelTag}</span>
                    </div>
                    <h3 className="course-title">{course.title}</h3>
                    <p className="studio-sub">{course.description}</p>
                  </div>
                  <div className="course-progress-badge tabular">
                    <IconCrown size={14} filled={courseCrowns > 0} />
                    <strong>
                      {courseCrowns}/{course.nodes.length * 3}
                    </strong>
                    <span>({coursePct}%)</span>
                  </div>
                </div>

                <div className="winding-path-row">
                  {course.nodes.map((node, idx) => {
                    const prog = gamification.nodeProgress[node.id];
                    const crowns = prog?.crowns ?? 0;
                    const isRecommended = recommended.id === node.id;
                    const isExpanded = selectedNodeId === node.id;
                    const verticalOffset = idx % 2 === 1 ? 'path-node-offset' : '';
                    const alignClass =
                      idx % 4 === 0
                        ? 'popover-align-left'
                        : idx % 4 === 3
                          ? 'popover-align-right'
                          : '';

                    return (
                      <div
                        key={node.id}
                        className={`path-node-slot ${verticalOffset} ${isExpanded ? 'is-expanded' : ''} ${alignClass}`.trim()}
                        data-node-id={node.id}
                      >
                        <button
                          type="button"
                          className={`path-node-btn ${crowns > 0 ? 'completed' : ''} ${isRecommended ? 'recommended' : ''}`}
                          style={crowns > 0 ? { borderColor: course.accentColor } : undefined}
                          aria-expanded={isExpanded}
                          aria-controls={`node-popover-${node.id}`}
                          onMouseEnter={() => earCandy.playHoverTick()}
                          onClick={() => {
                            setSelectedNodeId(isExpanded ? null : node.id);
                            earCandy.playNavSelect(idx);
                          }}
                        >
                          <div className="path-node-icon" style={{ color: crowns > 0 ? course.accentColor : '#111111' }}>
                            {renderMissionIcon(node.icon, 22)}
                          </div>
                          <div className="path-node-crowns">
                            {[1, 2, 3].map((c) => (
                              <IconCrown key={c} size={11} filled={crowns >= c} />
                            ))}
                          </div>
                        </button>
                        <strong className="path-node-title">{node.title}</strong>
                        <span className="path-node-elo tabular">
                          {ELO_DOMAIN_LABELS[node.domain]} · {node.challengeElo}
                        </span>

                        {isExpanded && (
                          <div
                            id={`node-popover-${node.id}`}
                            className="node-popover-card"
                            role="region"
                            aria-label={`Detalle de misión: ${node.title}`}
                          >
                            <p className="studio-sub">{node.target.goalHint}</p>
                            <div className="node-popover-meta tabular">
                              <span>+{node.xpReward} XP</span>
                              <span>Mejor: {prog?.bestScorePct ?? 0}%</span>
                            </div>
                            <button
                              type="button"
                              className="btn-primary btn-sm"
                              onClick={() => {
                                earCandy.playToggle(true);
                                onLaunchMission(node);
                              }}
                            >
                              Iniciar Misión →
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* RIGHT COLUMN: DEEP STATS (RADAR ELO, SPARKLINE, RINGS, 18 ACHIEVEMENTS) */}
        <aside className="academy-stats-col">
          {/* Radar ELO 7 Ejes (Plan Maestro 2027) */}
          <section className="studio-card">
            <h3 className="studio-section-title">Perfil de Competencia (7 Ejes)</h3>
            <svg viewBox="0 0 272 220" className="elo-radar-svg" aria-label="Radar heptagonal de 7 ejes Elo/IRT">
              {[0.35, 0.65, 1.0].map((lvl) => {
                const poly = DOMAIN_ORDER.map((_, i) => {
                  const a = (Math.PI * 2 * i) / DOMAIN_ORDER.length - Math.PI / 2;
                  return `${(radarCenterX + Math.cos(a) * radarMaxR * lvl).toFixed(1)},${(radarCenterY + Math.sin(a) * radarMaxR * lvl).toFixed(1)}`;
                }).join(' ');
                return (
                  <polygon key={lvl} points={poly} fill="none" stroke="#e5e5e5" strokeWidth="1" />
                );
              })}
              <polygon
                points={radarPolygon}
                fill="rgba(0, 90, 141, 0.14)"
                stroke="#005a8d"
                strokeWidth="2"
              />
              {radarPoints.map((p) => (
                <g key={p.axis}>
                  <circle cx={p.x} cy={p.y} r="3.5" fill="#111111" />
                  <text x={p.lx} y={p.ly} textAnchor={p.textAnchor} fontSize="10" fontWeight="700" fill="#111111">
                    {p.label}
                  </text>
                  <text x={p.lx} y={p.ly + 11.5} textAnchor={p.textAnchor} fontSize="9" fill="#5c5c5c">
                    {p.elo} ±{p.uncertainty}
                  </text>
                </g>
              ))}
            </svg>

            <div className="sparkline-box">
              <div className="sparkline-head tabular">
                <span>Evolución ELO ({gamification.matchesPlayed} sesiones)</span>
                <strong>{gamification.globalElo}</strong>
              </div>
              <svg viewBox="0 0 220 52" className="sparkline-svg">
                <path d={sparkPath} fill="none" stroke="#0e6027" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </div>
          </section>

          {/* Daily Rings + Week Calendar */}
          <section className="studio-card">
            <h3 className="studio-section-title">Anillos TE &amp; Semana Activa</h3>
            <div className="academy-rings-row">
              <svg viewBox="0 0 124 124" className="mini-rings-svg">
                {RING_SPECS.map((ring) => {
                  const circ = 2 * Math.PI * ring.r;
                  const pct = Math.min(100, streakPayload.rings_completion_percentage[ring.key]);
                  const offset = circ * (1 - pct / 100);
                  return (
                    <g key={ring.key}>
                      <circle cx="62" cy="62" r={ring.r} fill="none" stroke="#f1f5f9" strokeWidth="6" />
                      <circle
                        cx="62"
                        cy="62"
                        r={ring.r}
                        fill="none"
                        stroke={ring.color}
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={circ}
                        strokeDashoffset={offset}
                        transform="rotate(-90 62 62)"
                      />
                    </g>
                  );
                })}
              </svg>
              <div className="mini-ring-legend tabular">
                {RING_SPECS.map((r) => (
                  <div key={r.key} className="mini-ring-item">
                    <i className="dot" style={{ background: r.color }} />
                    <span>{r.label}</span>
                    <strong>{streakPayload.rings_completion_percentage[r.key].toFixed(0)}%</strong>
                  </div>
                ))}
              </div>
            </div>

            <div className="week-calendar-strip">
              {weekStrip.map((d) => (
                <div key={d.key} className={`week-day-pill ${d.active ? 'active' : ''}`}>
                  <span>{d.label}</span>
                </div>
              ))}
            </div>
          </section>

          {/* 18 Achievements Vault */}
          <section className="studio-card">
            <div className="studio-card-head">
              <div>
                <h3 className="studio-section-title">Bóveda de Logros</h3>
                <p className="studio-sub tabular">
                  {unlockedCount}/{achievements.length} desbloqueados ({achGlobalPct}%)
                </p>
              </div>
              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${achFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setAchFilter('all')}
                >
                  Todos
                </button>
                <button
                  type="button"
                  className={`seg-btn ${achFilter === 'unlocked' ? 'active' : ''}`}
                  onClick={() => setAchFilter('unlocked')}
                >
                  ✓
                </button>
                <button
                  type="button"
                  className={`seg-btn ${achFilter === 'progress' ? 'active' : ''}`}
                  onClick={() => setAchFilter('progress')}
                >
                  %
                </button>
              </div>
            </div>

            <div className="achievements-vault-list tabular">
              {filteredAchievements.map((ach) => (
                <div key={ach.id} className={`ach-card ${ach.unlocked ? 'unlocked' : ''}`}>
                  <div className="ach-card-top">
                    <strong>{ach.title}</strong>
                    <span className={`ach-pct ${ach.unlocked ? 'done' : ''}`}>
                      {ach.progressPct}%
                    </span>
                  </div>
                  <p className="ach-desc">{ach.description}</p>
                  <div className="portfolio-progress-track">
                    <div
                      className="portfolio-progress-fill"
                      style={{
                        width: `${ach.progressPct}%`,
                        background: ach.unlocked ? '#0e6027' : '#005a8d',
                      }}
                    />
                  </div>
                  <span className="ach-meta">
                    {ach.currentValueLabel} / {ach.targetValueLabel}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
