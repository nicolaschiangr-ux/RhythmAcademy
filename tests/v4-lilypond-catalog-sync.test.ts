import { describe, expect, it } from 'vitest';
import { gcd } from '@rhythm-academy/score-compiler';
import {
  LILYPOND_SCORES,
  findLilyPondScoreById,
  formatChileanGrade,
  lilypondManifestToScoreIR,
} from '../src/lilypond/lilypondCatalog';
import { scorePctToChileanGrade } from '../src/gamification/eloAcademyStore';

describe('LilyPond catalog & ScoreIR v1.1 synchronization contract', () => {
  it('loads all 6 compiled LilyPond AOT scores into the frontend catalog', () => {
    expect(LILYPOND_SCORES.length).toBe(6);
    expect(findLilyPondScoreById('lp:01_7b_t1_lectura_1a')).not.toBeNull();
    expect(findLilyPondScoreById('lp:05_8b_t3_triadas_segunda_voz')).not.toBeNull();
    expect(findLilyPondScoreById('lp:06_1m_2m_chart_funcional_stop')).not.toBeNull();
  });

  it('projects every LilyPond manifest to strict ScoreIR v1.1 with reduced rationals and 1:1 data-ra-id', () => {
    for (const entry of LILYPOND_SCORES) {
      const ir = lilypondManifestToScoreIR(entry.manifest);
      expect(ir.schema_version).toBe('1.1');
      expect(ir.total_duration_ms).toBeGreaterThan(0);
      expect(ir.events.length).toBe(entry.manifest.events.length);

      let prevOnset = -1;
      for (const ev of ir.events) {
        expect(ev.id).toBe(ev.xml_id);
        expect(ev.id.startsWith('ra_')).toBe(true);
        expect(gcd(Math.abs(ev.onset_rational[0]), ev.onset_rational[1])).toBe(1);
        expect(gcd(Math.abs(ev.duration_rational[0]), ev.duration_rational[1])).toBe(1);
        const onsetFloat = ev.onset_rational[0] / ev.onset_rational[1];
        expect(onsetFloat).toBeGreaterThanOrEqual(prevOnset - 1e-12);
        prevOnset = onsetFloat;
        expect(ev.release_ms).toBeGreaterThanOrEqual(ev.onset_ms);
      }

      // Check SVG payload integrity
      expect(entry.svgMarkup).toContain('data-ra-id=');
      expect(entry.svgMarkup.toLowerCase()).not.toContain('textedit://');
    }
  });

  it('formats opt-in Chilean grades (2,0–7,0 at 60%, ROUND_HALF_UP) with decimal comma', () => {
    expect(formatChileanGrade(scorePctToChileanGrade(0, 0.6))).toBe('2,0');
    expect(formatChileanGrade(scorePctToChileanGrade(60, 0.6))).toBe('4,0');
    expect(formatChileanGrade(scorePctToChileanGrade(80, 0.6))).toBe('5,5');
    expect(formatChileanGrade(scorePctToChileanGrade(100, 0.6))).toBe('7,0');
  });
});
