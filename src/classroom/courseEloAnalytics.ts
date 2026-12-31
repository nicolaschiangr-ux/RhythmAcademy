import type {
  AssignmentRecord,
  SubmissionRecord,
} from '../contracts/classroomTypes';
import type {
  EloDomainAxis,
  EloLeagueInfo,
} from '../contracts/v4GamificationTypes';
import {
  COMPETENCY_2027_LABELS,
  COMPETENCY_2027_MAPPING,
  ELO_DOMAIN_LABELS,
  ELO_DOMAIN_ORDER,
  computeEloMatchUpdate,
  getEloLeague,
  scorePctToChileanGrade,
} from '../gamification/eloAcademyStore';
import { findLilyPondScoreByPackItem } from '../lilypond/activeExercise';
import { resolveLilyPondEloDomain } from '../lilypond/lilypondCatalog';

const BASE_ELO = 1000;
const VALID_DOMAINS = new Set<string>(ELO_DOMAIN_ORDER);

export interface StudentEloTimelinePoint {
  submissionId: string;
  timestampIso: string;
  assignmentId: string;
  domain: EloDomainAxis;
  scorePct: number;
  chileanGrade: number;
  globalElo: number;
  domainElo: number;
  delta: number;
}

export interface StudentEloEvolution {
  studentEmail: string;
  studentName: string;
  submissionsCount: number;
  globalElo: number;
  eloDelta: number;
  league: EloLeagueInfo;
  domainElo: Record<EloDomainAxis, number>;
  avgScorePct: number;
  bestScorePct: number;
  chileanGrade: number;
  trend: 'up' | 'stable' | 'down';
  lastSubmissionIso: string | null;
  timeline: StudentEloTimelinePoint[];
}

export interface CourseEloTimelinePoint {
  index: number;
  timestampIso: string;
  label: string;
  avgGlobalElo: number;
  avgScorePct: number;
  avgChileanGrade: number;
  submissionsSoFar: number;
}

export interface CourseEloAxisSummary {
  axis: EloDomainAxis;
  label: string;
  competencyLabel: string;
  avgElo: number;
  deltaFromBase: number;
}

export interface CourseEloSummary {
  courseName: string;
  studentCount: number;
  submissionCount: number;
  courseAvgGlobalElo: number;
  courseLeague: EloLeagueInfo;
  courseAvgScorePct: number;
  courseAvgChileanGrade: number;
  courseDomainAverages: Record<EloDomainAxis, number>;
  axes: CourseEloAxisSummary[];
  courseTimeline: CourseEloTimelinePoint[];
  students: StudentEloEvolution[];
}

function makeAxisRecord(value: number): Record<EloDomainAxis, number> {
  return {
    pulse: value,
    subdivision: value,
    articulation: value,
    dynamics: value,
    intonation: value,
    polyphony: value,
    sight_reading: value,
  };
}

function challengeEloForProfile(profile: AssignmentRecord['locked_profile'] | undefined): number {
  switch (profile) {
    case 'Conservatorio':
      return 1320;
    case 'Académico':
      return 1150;
    case 'Estudiante':
    default:
      return 1020;
  }
}

export function resolveSubmissionEloDomain(
  submission: SubmissionRecord,
  assignment?: AssignmentRecord
): EloDomainAxis {
  // 1. Explicit domain tag in summary_json
  try {
    const parsedSummary = JSON.parse(submission.summary_json || '{}') as {
      elo_domain?: unknown;
    };
    if (typeof parsedSummary.elo_domain === 'string' && VALID_DOMAINS.has(parsedSummary.elo_domain)) {
      return parsedSummary.elo_domain as EloDomainAxis;
    }
  } catch {
    // ignore malformed summary_json
  }

  // 2. Linked LilyPond AOT assignment score
  if (assignment?.pack_json) {
    try {
      const pack = JSON.parse(assignment.pack_json) as {
        items?: Array<{ id?: string; musicxml_path_or_inline?: string }>;
      };
      const firstItem = pack.items?.[0];
      if (firstItem) {
        const lpEntry = findLilyPondScoreByPackItem({
          id: String(firstItem.id ?? ''),
          musicxml_path_or_inline: String(firstItem.musicxml_path_or_inline ?? ''),
        });
        if (lpEntry) {
          return resolveLilyPondEloDomain(lpEntry);
        }
      }
    } catch {
      // ignore malformed pack_json
    }
  }

  // 3. Deterministic heuristic fallback
  if (submission.pitch_accuracy_pct !== null && submission.pitch_accuracy_pct !== undefined) {
    return 'intonation';
  }
  if (submission.structural_error_count > 0) {
    return 'subdivision';
  }
  return 'pulse';
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function meanOfAxes(axes: Record<EloDomainAxis, number>): number {
  let sum = 0;
  for (const axis of ELO_DOMAIN_ORDER) {
    sum += axes[axis];
  }
  return Math.round(sum / ELO_DOMAIN_ORDER.length);
}

/**
 * Pure, deterministic course & student ELO evolution engine across the 7 orthogonal axes.
 * Replays chronological submissions with NO inflationary floor and independent per-axis K_d,
 * pairing ELO ratings with Chilean 2,0–7,0 grades at 60% exigencia (ROUND_HALF_UP).
 */
export function computeCourseEloAnalytics(params: {
  courseName: string;
  assignments: AssignmentRecord[];
  submissions: SubmissionRecord[];
}): CourseEloSummary {
  const assignmentById = new Map<string, AssignmentRecord>();
  for (const asg of params.assignments) {
    assignmentById.set(asg.assignment_id, asg);
  }

  const sortedAll = [...params.submissions].sort((a, b) => {
    const tCmp = String(a.server_timestamp_iso).localeCompare(String(b.server_timestamp_iso));
    if (tCmp !== 0) return tCmp;
    if (a.attempt_number !== b.attempt_number) return a.attempt_number - b.attempt_number;
    return a.submission_id.localeCompare(b.submission_id);
  });

  const byStudent = new Map<string, SubmissionRecord[]>();
  for (const sub of sortedAll) {
    const key = sub.student_email.trim().toLowerCase();
    const list = byStudent.get(key) ?? [];
    list.push(sub);
    byStudent.set(key, list);
  }

  // Track running course state chronologically as well
  const runningDomainByStudent = new Map<string, Record<EloDomainAxis, number>>();
  const runningMatchesByStudent = new Map<string, Record<EloDomainAxis, number>>();
  const runningScoreSum = { sum: 0, count: 0 };
  const courseTimeline: CourseEloTimelinePoint[] = [];

  const studentTimelines = new Map<string, StudentEloTimelinePoint[]>();

  for (let idx = 0; idx < sortedAll.length; idx++) {
    const sub = sortedAll[idx];
    const emailKey = sub.student_email.trim().toLowerCase();
    const asg = assignmentById.get(sub.assignment_id);
    const domain = resolveSubmissionEloDomain(sub, asg);
    const challengeElo = challengeEloForProfile(asg?.locked_profile);

    const domainElo = runningDomainByStudent.get(emailKey) ?? makeAxisRecord(BASE_ELO);
    const domainMatches = runningMatchesByStudent.get(emailKey) ?? makeAxisRecord(0);
    const prevGlobal = meanOfAxes(domainElo);

    const update = computeEloMatchUpdate(
      domainElo[domain],
      challengeElo,
      sub.total_score,
      domainMatches[domain]
    );
    domainElo[domain] = update.nextElo;
    domainMatches[domain] += 1;
    runningDomainByStudent.set(emailKey, domainElo);
    runningMatchesByStudent.set(emailKey, domainMatches);

    const nextGlobal = meanOfAxes(domainElo);
    const studentPoint: StudentEloTimelinePoint = {
      submissionId: sub.submission_id,
      timestampIso: sub.server_timestamp_iso,
      assignmentId: sub.assignment_id,
      domain,
      scorePct: sub.total_score,
      chileanGrade: scorePctToChileanGrade(sub.total_score, 0.6),
      globalElo: nextGlobal,
      domainElo: update.nextElo,
      delta: nextGlobal - prevGlobal,
    };
    const tl = studentTimelines.get(emailKey) ?? [];
    tl.push(studentPoint);
    studentTimelines.set(emailKey, tl);

    runningScoreSum.sum += sub.total_score;
    runningScoreSum.count += 1;
    let totalGlobalSum = 0;
    for (const axes of runningDomainByStudent.values()) {
      totalGlobalSum += meanOfAxes(axes);
    }
    const avgGlobal = Math.round(totalGlobalSum / Math.max(1, runningDomainByStudent.size));
    const avgScorePct = round1(runningScoreSum.sum / runningScoreSum.count);
    const dateObj = new Date(sub.server_timestamp_iso);
    const label = Number.isNaN(dateObj.getTime())
      ? `#${idx + 1}`
      : dateObj.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' });

    courseTimeline.push({
      index: idx + 1,
      timestampIso: sub.server_timestamp_iso,
      label,
      avgGlobalElo: avgGlobal,
      avgScorePct,
      avgChileanGrade: scorePctToChileanGrade(avgScorePct, 0.6),
      submissionsSoFar: runningScoreSum.count,
    });
  }

  const students: StudentEloEvolution[] = [];
  for (const [emailKey, subs] of byStudent.entries()) {
    const latestSub = subs[subs.length - 1];
    const domainElo = { ...(runningDomainByStudent.get(emailKey) ?? makeAxisRecord(BASE_ELO)) };
    const globalElo = meanOfAxes(domainElo);
    const eloDelta = globalElo - BASE_ELO;
    const scoreSum = subs.reduce((acc, s) => acc + s.total_score, 0);
    const avgScorePct = round1(scoreSum / subs.length);
    const bestScorePct = round1(Math.max(...subs.map((s) => s.total_score)));
    const chileanGrade = scorePctToChileanGrade(avgScorePct, 0.6);
    const timeline = studentTimelines.get(emailKey) ?? [];
    const totalAxisDelta = ELO_DOMAIN_ORDER.reduce(
      (acc, axis) => acc + (domainElo[axis] - BASE_ELO),
      0
    );
    const trend: StudentEloEvolution['trend'] =
      totalAxisDelta > 0 ? 'up' : totalAxisDelta < 0 ? 'down' : 'stable';

    students.push({
      studentEmail: emailKey,
      studentName: latestSub.student_name || emailKey,
      submissionsCount: subs.length,
      globalElo,
      eloDelta,
      league: getEloLeague(globalElo),
      domainElo,
      avgScorePct,
      bestScorePct,
      chileanGrade,
      trend,
      lastSubmissionIso: latestSub.server_timestamp_iso ?? null,
      timeline,
    });
  }

  students.sort((a, b) => b.globalElo - a.globalElo || b.avgScorePct - a.avgScorePct);

  const courseDomainAverages = makeAxisRecord(BASE_ELO);
  if (students.length > 0) {
    for (const axis of ELO_DOMAIN_ORDER) {
      const axisSum = students.reduce((acc, st) => acc + st.domainElo[axis], 0);
      courseDomainAverages[axis] = Math.round(axisSum / students.length);
    }
  }

  const courseAvgGlobalElo =
    students.length > 0 ? meanOfAxes(courseDomainAverages) : BASE_ELO;
  const courseAvgScorePct =
    sortedAll.length > 0
      ? round1(sortedAll.reduce((acc, s) => acc + s.total_score, 0) / sortedAll.length)
      : 0;
  const courseAvgChileanGrade =
    sortedAll.length > 0 ? scorePctToChileanGrade(courseAvgScorePct, 0.6) : 2.0;

  const axes: CourseEloAxisSummary[] = ELO_DOMAIN_ORDER.map((axis) => ({
    axis,
    label: ELO_DOMAIN_LABELS[axis],
    competencyLabel: COMPETENCY_2027_LABELS[COMPETENCY_2027_MAPPING[axis]],
    avgElo: courseDomainAverages[axis],
    deltaFromBase: courseDomainAverages[axis] - BASE_ELO,
  }));

  return {
    courseName: params.courseName,
    studentCount: students.length,
    submissionCount: sortedAll.length,
    courseAvgGlobalElo,
    courseLeague: getEloLeague(courseAvgGlobalElo),
    courseAvgScorePct,
    courseAvgChileanGrade,
    courseDomainAverages,
    axes,
    courseTimeline,
    students,
  };
}

/**
 * Generates an editorial, WCAG-compliant inline SVG sparkline depicting
 * course average ELO evolution across chronological submissions.
 */
export function buildCourseEloSparklineSVG(timeline: CourseEloTimelinePoint[]): string {
  const width = 680;
  const height = 160;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (timeline.length === 0) {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="max-width:680px;height:auto;display:block;font-family:Arial,sans-serif">` +
      `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#FAFAFA" stroke="#D4D4D4" stroke-width="1"/>` +
      `<text x="${padL + plotW / 2}" y="${padT + plotH / 2 + 4}" text-anchor="middle" font-size="11" fill="#5C5C5C">Sin entregas registradas para graficar tendencia ELO</text>` +
      `</svg>`
    );
  }

  const values = timeline.map((p) => p.avgGlobalElo);
  const rawMin = Math.min(BASE_ELO, ...values);
  const rawMax = Math.max(BASE_ELO, ...values);
  const padRange = Math.max(10, Math.ceil((rawMax - rawMin) * 0.25));
  const yMin = rawMin - padRange;
  const yMax = rawMax + padRange;

  const yToSvg = (val: number) =>
    padT + ((yMax - val) / Math.max(1, yMax - yMin)) * plotH;
  const xToSvg = (idx: number) =>
    timeline.length === 1
      ? padL + plotW / 2
      : padL + (idx / (timeline.length - 1)) * plotW;

  const baseY = yToSvg(BASE_ELO);
  const pathPts = timeline
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xToSvg(idx).toFixed(1)} ${yToSvg(pt.avgGlobalElo).toFixed(1)}`)
    .join(' ');
  const dots = timeline
    .map((pt, idx) => {
      const cx = xToSvg(idx).toFixed(1);
      const cy = yToSvg(pt.avgGlobalElo).toFixed(1);
      const color = pt.avgGlobalElo >= BASE_ELO ? '#0E6027' : '#B24600';
      return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${color}" stroke="#FFFFFF" stroke-width="1"/>`;
    })
    .join('');

  const xLabels = timeline
    .filter((_, idx) => idx === 0 || idx === timeline.length - 1 || (timeline.length <= 8 && idx % 1 === 0) || idx === Math.floor(timeline.length / 2))
    .map((pt) => {
      const origIdx = timeline.indexOf(pt);
      return `<text x="${xToSvg(origIdx).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="9.5" fill="#5C5C5C">${pt.label}</text>`;
    })
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="max-width:680px;height:auto;display:block;font-family:Arial,sans-serif">`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#FFFFFF" stroke="#D4D4D4" stroke-width="1"/>`,
    `<line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${padL + plotW}" y2="${baseY.toFixed(1)}" stroke="#5C5C5C" stroke-dasharray="4 3" stroke-width="1"/>`,
    `<text x="${padL - 6}" y="${(padT + 4).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#5C5C5C">${yMax}</text>`,
    `<text x="${padL - 6}" y="${(baseY + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="700" fill="#111111">${BASE_ELO}</text>`,
    `<text x="${padL - 6}" y="${(padT + plotH).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#5C5C5C">${yMin}</text>`,
    `<path d="${pathPts}" fill="none" stroke="#111111" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`,
    dots,
    xLabels,
    `</svg>`,
  ].join('');
}
