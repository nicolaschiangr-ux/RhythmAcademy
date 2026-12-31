import type { LilyPondScoreEntry } from '../lilypond/types';

export interface InstitutionalPrintConfig {
  institution: string;
  subject: string;
  course: string;
  trimester: string;
  objective: string;
  gradingScaleLabel: string;
  footerMotto: string;
  includeStudentBox: boolean;
  includeGradeBox: boolean;
  showPedagogicalFocus: boolean;
}

export const PRINT_CONFIG_STORAGE_KEY = 'ra_institutional_print_config_v1';

export const DEFAULT_INSTITUTIONAL_PRINT_CONFIG: InstitutionalPrintConfig = {
  institution: 'RhythmAcademy · Guía Pedagógica Institucional 2027',
  subject: 'Educación Musical',
  course: '',
  trimester: '2027',
  objective: '',
  gradingScaleLabel: 'Escala 2,0–7,0 · 60% exigencia',
  footerMotto: 'RhythmAcademy · Material pedagógico imprimible · Tipografía Emmentaler/Feta (GNU LilyPond 2.26.0)',
  includeStudentBox: true,
  includeGradeBox: true,
  showPedagogicalFocus: true,
};

/**
 * Strips control characters, normalizes whitespace, and bounds field length
 * for safe editorial rendering and storage.
 */
export function sanitizePrintField(raw: string, maxLen = 220): string {
  const cleaned = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

/**
 * Strict HTML escaping covering text and quoted attribute contexts.
 */
export function escapeHtmlStrict(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizePrintConfig(
  partial: Partial<InstitutionalPrintConfig> | null | undefined,
  scoreEntry?: Pick<LilyPondScoreEntry, 'manifest'> | null
): InstitutionalPrintConfig {
  const defaultCourse = scoreEntry?.manifest.grade ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.course;
  const defaultTrimester = scoreEntry?.manifest.trimester
    ? `${scoreEntry.manifest.trimester} · 2027`
    : DEFAULT_INSTITUTIONAL_PRINT_CONFIG.trimester;
  const defaultObjective = scoreEntry?.manifest.pedagogy.focus ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.objective;

  const institution =
    sanitizePrintField(partial?.institution ?? '', 140) ||
    DEFAULT_INSTITUTIONAL_PRINT_CONFIG.institution;
  const subject =
    sanitizePrintField(partial?.subject ?? '', 100) ||
    DEFAULT_INSTITUTIONAL_PRINT_CONFIG.subject;
  const course = sanitizePrintField(partial?.course ?? defaultCourse, 80);
  const trimester = sanitizePrintField(partial?.trimester ?? defaultTrimester, 60);
  const objective = sanitizePrintField(partial?.objective ?? defaultObjective, 260);
  const gradingScaleLabel =
    sanitizePrintField(partial?.gradingScaleLabel ?? '', 80) ||
    DEFAULT_INSTITUTIONAL_PRINT_CONFIG.gradingScaleLabel;
  const footerMotto =
    sanitizePrintField(partial?.footerMotto ?? '', 200) ||
    DEFAULT_INSTITUTIONAL_PRINT_CONFIG.footerMotto;

  return {
    institution,
    subject,
    course,
    trimester,
    objective,
    gradingScaleLabel,
    footerMotto,
    includeStudentBox: partial?.includeStudentBox ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.includeStudentBox,
    includeGradeBox: partial?.includeGradeBox ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.includeGradeBox,
    showPedagogicalFocus:
      partial?.showPedagogicalFocus ?? DEFAULT_INSTITUTIONAL_PRINT_CONFIG.showPedagogicalFocus,
  };
}

export function loadSavedPrintConfig(): Partial<InstitutionalPrintConfig> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PRINT_CONFIG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<InstitutionalPrintConfig>;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function savePrintConfig(config: InstitutionalPrintConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PRINT_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

const TRANSIENT_SVG_ATTRS = [
  'data-ra-active',
  'data-ra-masked',
  'data-ra-muted',
  'data-ra-audit',
  'data-ra-feedback',
  'data-judgment',
  'data-wait-active',
];

/**
 * Cleans a precompiled LilyPond SVG string for crisp, safe, stateless US Letter printing:
 * - Removes any `<script>` or `<foreignObject>` tags and inline `on*` event handlers.
 * - Strips transient interactive DOM states (active cursor, dictation mask, judgment color).
 * - Normalizes `<svg>` width/height styling so vector Emmentaler/Feta glyphs scale sharply
 *   across the printable Letter column without clipping.
 */
export function sanitizeLilyPondSvgForPrint(svgMarkup: string): string {
  let cleaned = String(svgMarkup ?? '');
  // Strip any script or foreignObject blocks defensively
  cleaned = cleaned.replace(/<script[\s\S]*?<\/script>/gi, '');
  cleaned = cleaned.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  // Strip inline event handlers like onclick="..."
  cleaned = cleaned.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Strip javascript: / textedit: hrefs
  cleaned = cleaned.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|textedit:)[^"]*"|'\s*(?:javascript:|textedit:)[^']*')/gi,
    ''
  );
  // Strip transient runtime attributes
  for (const attr of TRANSIENT_SVG_ATTRS) {
    const re = new RegExp(`\\s+${attr}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'gi');
    cleaned = cleaned.replace(re, '');
  }
  // Inject responsive crisp vector print sizing on root <svg>
  cleaned = cleaned.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    const withoutSize = rawAttrs
      .replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+class\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    return `<svg${withoutSize} class="print-lilypond-svg" style="width:100%;height:auto;max-width:100%;display:block;" preserveAspectRatio="xMidYMid meet">`;
  });
  return cleaned;
}

/**
 * Generates a standalone US Letter editorial HTML sheet ready for crisp client-side
 * printing or "Save as PDF" using the already-bundled Emmentaler/Feta vector SVG.
 */
export function buildInstitutionalScorePrintHTML(
  entry: LilyPondScoreEntry,
  rawConfig?: Partial<InstitutionalPrintConfig>
): string {
  const cfg = normalizePrintConfig(rawConfig, entry);
  const safeSvg = sanitizeLilyPondSvgForPrint(entry.svgMarkup);
  const meter = `${entry.manifest.score_meta.initial_meter.numerator}/${entry.manifest.score_meta.initial_meter.denominator}`;
  const bpm = Math.round(entry.manifest.score_meta.initial_bpm);
  const measures = entry.manifest.score_meta.total_measures;
  const voicesLabel =
    entry.manifest.score_meta.voices.length >= 2
      ? `${entry.manifest.score_meta.voices.length} voces`
      : '1 voz';
  const focusText = cfg.objective || entry.manifest.pedagogy.focus;

  const studentBoxHtml = cfg.includeStudentBox
    ? `<table class="student-box" aria-label="Datos del estudiante y evaluación">
        <tbody>
          <tr>
            <td class="cell-wide"><strong>Nombre:</strong> <span class="blank-line"></span></td>
            <td class="cell-course"><strong>Curso:</strong> ${cfg.course ? escapeHtmlStrict(cfg.course) : '<span class="blank-line-short"></span>'}</td>
            <td class="cell-date"><strong>Fecha:</strong> ____/____/2027</td>
          </tr>
          ${
            cfg.includeGradeBox
              ? `<tr>
                  <td><strong>Nivel / Trimestre:</strong> ${escapeHtmlStrict(entry.level)}${cfg.trimester ? ` · ${escapeHtmlStrict(cfg.trimester)}` : ''}</td>
                  <td><strong>Puntaje:</strong> _____ / 100 pts</td>
                  <td><strong>Nota (${escapeHtmlStrict(cfg.gradingScaleLabel)}):</strong> ______</td>
                </tr>`
              : `<tr>
                  <td colspan="3"><strong>Nivel / Trimestre:</strong> ${escapeHtmlStrict(entry.level)}${cfg.trimester ? ` · ${escapeHtmlStrict(cfg.trimester)}` : ''} · <strong>Compás:</strong> ${escapeHtmlStrict(meter)} · ♩ = ${bpm} · ${measures} compases · ${escapeHtmlStrict(voicesLabel)}</td>
                </tr>`
          }
        </tbody>
      </table>`
    : cfg.includeGradeBox
      ? `<table class="student-box" aria-label="Recuadro de calificación">
          <tbody>
            <tr>
              <td><strong>Puntaje:</strong> _____ / 100 pts</td>
              <td><strong>Exigencia:</strong> ${escapeHtmlStrict(cfg.gradingScaleLabel)}</td>
              <td><strong>Nota Final:</strong> ______</td>
            </tr>
          </tbody>
        </table>`
      : '';

  const objectiveHtml =
    cfg.showPedagogicalFocus && focusText
      ? `<div class="objective-line"><strong>Objetivo pedagógico:</strong> ${escapeHtmlStrict(focusText)}</div>`
      : '';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${escapeHtmlStrict(entry.manifest.title)} — Guía Imprimible Carta</title>
<style>
  @page { size: letter portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    font-family: Arial, Helvetica, sans-serif;
    color: #000000;
    background: #ffffff;
    margin: 0;
    padding: 0;
    line-height: 1.35;
    font-size: 10.5pt;
  }
  .print-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px 16px;
    border-bottom: 1px solid #d4d4d4;
    background: #f5f5f5;
  }
  .print-actions button {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 12px;
    padding: 6px 12px;
    border: 1px solid #000000;
    background: #ffffff;
    color: #000000;
    cursor: pointer;
    border-radius: 3px;
  }
  .print-actions button.primary {
    background: #000000;
    color: #ffffff;
  }
  .sheet {
    max-width: 188mm;
    margin: 0 auto;
    padding: 16px 0 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .inst-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    border-bottom: 1.5pt solid #000000;
    padding-bottom: 5px;
    font-size: 9pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .student-box {
    width: 100%;
    border-collapse: collapse;
    border: 1pt solid #000000;
    font-size: 9.5pt;
  }
  .student-box td {
    border: 1pt solid #000000;
    padding: 6px 8px;
    vertical-align: middle;
  }
  .cell-wide { width: 48%; }
  .cell-course { width: 26%; }
  .cell-date { width: 26%; }
  .blank-line {
    display: inline-block;
    width: 68%;
    border-bottom: 0.75pt solid #000000;
    height: 11px;
  }
  .blank-line-short {
    display: inline-block;
    width: 58%;
    border-bottom: 0.75pt solid #000000;
    height: 11px;
  }
  .score-title-block {
    text-align: center;
    padding: 4px 0 2px;
  }
  .score-title-block h1 {
    margin: 0 0 3px;
    font-size: 16pt;
    line-height: 1.2;
    font-weight: 700;
  }
  .score-subtitle {
    margin: 0;
    font-size: 10pt;
    color: #222222;
  }
  .score-meta-row {
    margin-top: 5px;
    font-size: 8.5pt;
    color: #333333;
  }
  .objective-line {
    border: 1pt solid #000000;
    padding: 6px 10px;
    font-size: 9pt;
    background: #fafafa;
  }
  .svg-frame {
    border: 1pt solid #000000;
    padding: 10px 8px;
    background: #ffffff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .print-lilypond-svg {
    width: 100% !important;
    height: auto !important;
    max-width: 100% !important;
    display: block;
    color: #000000;
  }
  .notes-box {
    border: 1pt solid #000000;
    padding: 8px 10px;
    min-height: 54px;
    font-size: 9pt;
    break-inside: avoid;
  }
  .notes-line {
    border-bottom: 0.6pt dashed #666666;
    height: 18px;
  }
  .sheet-footer {
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1pt solid #000000;
    display: flex;
    justify-content: space-between;
    font-size: 8pt;
    color: #222222;
  }
  @media print {
    .no-print { display: none !important; }
    .sheet { max-width: none; padding: 0; }
    .objective-line { background: #ffffff; }
  }
</style>
</head>
<body>
  <div class="print-actions no-print">
    <button type="button" onclick="window.close()">Cerrar</button>
    <button type="button" class="primary" onclick="window.print()">Imprimir / Guardar PDF (Carta)</button>
  </div>
  <main class="sheet">
    <header class="inst-header">
      <strong>${escapeHtmlStrict(cfg.institution)}</strong>
      <span>${escapeHtmlStrict(cfg.subject)}${cfg.trimester ? ` · ${escapeHtmlStrict(cfg.trimester)}` : ''}</span>
    </header>

    ${studentBoxHtml}

    <section class="score-title-block">
      <h1>${escapeHtmlStrict(entry.manifest.title)}</h1>
      <p class="score-subtitle">${escapeHtmlStrict(entry.manifest.subtitle)}</p>
      <div class="score-meta-row">
        Compás: <strong>${escapeHtmlStrict(meter)}</strong> · Tempo base: <strong>♩ = ${bpm}</strong> ·
        Extensión: <strong>${measures} compases</strong> · Textura: <strong>${escapeHtmlStrict(voicesLabel)}</strong> ·
        Grabado: <strong>GNU LilyPond ${escapeHtmlStrict(entry.manifest.lilypond_version)} (Emmentaler/Feta)</strong>
      </div>
    </section>

    ${objectiveHtml}

    <section class="svg-frame" aria-label="Partitura vectorial Emmentaler/Feta">
      ${safeSvg}
    </section>

    <section class="notes-box">
      <strong>Observaciones / Autoevaluación de pulso y lectura:</strong>
      <div class="notes-line"></div>
      <div class="notes-line"></div>
    </section>

    <footer class="sheet-footer">
      <span>${escapeHtmlStrict(cfg.footerMotto)}</span>
      <span>${escapeHtmlStrict(cfg.gradingScaleLabel)}</span>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Opens a clean US Letter print preview window with the standalone institutional
 * score sheet. Returns false if popups are blocked or window is unavailable.
 */
export function printInstitutionalScoreSheet(
  entry: LilyPondScoreEntry,
  rawConfig?: Partial<InstitutionalPrintConfig>
): boolean {
  if (typeof window === 'undefined') return false;
  const html = buildInstitutionalScorePrintHTML(entry, rawConfig);
  const popup = window.open('', '_blank', 'width=900,height=780');
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}
