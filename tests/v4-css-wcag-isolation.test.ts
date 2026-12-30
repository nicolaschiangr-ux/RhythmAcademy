import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(__dirname, '..');

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastAgainstWhite(hex: string): number {
  const l1 = 1.0; // #FFFFFF
  const l2 = hexToRelativeLuminance(hex);
  return (l1 + 0.05) / (l2 + 0.05);
}

describe('CSS isolation (LilyPond vs Verovio) and WCAG 2.1 AA/AAA palette', () => {
  const styles = readFileSync(resolve(ROOT_DIR, 'src/styles.css'), 'utf8');
  const verovio = readFileSync(resolve(ROOT_DIR, 'src/verovio/VerovioRenderer.tsx'), 'utf8');
  const reportView = readFileSync(resolve(ROOT_DIR, 'src/components/ReportView.tsx'), 'utf8');
  const academyView = readFileSync(
    resolve(ROOT_DIR, 'src/components/gamification/AcademyPathView.tsx'),
    'utf8'
  );

  it('scopes Verovio stroke-width: 14px strictly to .score-svg-verovio', () => {
    expect(verovio).toContain('className="score-svg-container score-svg-verovio"');
    const ruleIdx = styles.indexOf('stroke-width: 14px;');
    expect(ruleIdx).toBeGreaterThan(-1);
    const precedingBlock = styles.slice(Math.max(0, ruleIdx - 400), ruleIdx);
    expect(precedingBlock).toContain('.score-svg-container.score-svg-verovio [data-wait-active=\'true\']');
    expect(precedingBlock).not.toContain('.score-svg-lilypond');
  });

  it('defines isolated .score-svg-lilypond rules with non-scaling-stroke and clean stand mode', () => {
    expect(styles).toContain('.score-svg-lilypond');
    expect(styles).toContain('vector-effect: non-scaling-stroke;');
    expect(styles).toContain('.score-svg-lilypond.ra-clean-stand');
    expect(styles).toContain('.score-svg-lilypond .ra-selected');
    expect(styles).toContain('outline: 1.5px dashed var(--amber);');
    expect(styles).toContain('outline: 1.5px dotted var(--red);');
  });

  it('enforces WCAG 2.1 AA (>= 4.5:1) semantic colors and eliminates #ca8a04', () => {
    const verifiedPalette = {
      ink: '#111111',
      green: '#0e6027',
      amber_attention: '#005a8d',
      red_error: '#b24600',
      select_violet: '#5b21b6',
      neutral_ring: '#5c5c5c',
    };
    for (const [name, hex] of Object.entries(verifiedPalette)) {
      const ratio = contrastAgainstWhite(hex);
      expect(ratio, `${name} (${hex}) contrast=${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }

    expect(styles).toContain('--green: #0e6027;');
    expect(styles).toContain('--amber: #005a8d;');
    expect(styles).toContain('--red: #b24600;');
    expect(styles).toContain('--select-violet: #5b21b6;');
    expect(reportView).toContain('#0E6027');
    expect(reportView).toContain('#005A8D');
    expect(reportView).toContain('#B24600');
    expect(academyView.toLowerCase()).not.toContain('#ca8a04');
    expect(academyView.toLowerCase()).not.toContain('#0284c7');
  });
});
