import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PORTFOLIO_CATALOG,
  computeOverallPortfolioSummary,
  createInitialPortfolioState,
  exportPortfolioJSON,
  exportPortfolioMarkdown,
  importPortfolioJSON,
  recordMicroAppMilestone,
} from '../src/portfolio/portfolioStore';

const ROOT_DIR = resolve(__dirname, '..');

describe('v4.0.0 — Unified Professional Portfolio Hub & Offline Micro-Apps', () => {
  it('tracks progress across the 7 Micro-Apps and exports/imports JSON & Markdown dossiers', () => {
    expect(PORTFOLIO_CATALOG.length).toBe(7);

    let state = createInitialPortfolioState(new Date('2026-12-29T22:00:00Z'));
    state.ownerName = 'Estudiante Demo';
    state.ownerLevel = 'II° Medio';

    state = recordMicroAppMilestone(state, 'pulsolab-3-2', 'polyrhythm_3_2_played', 60);
    state = recordMicroAppMilestone(state, 'pulsolab-3-2', 'gap_click_practiced', 60);
    state = recordMicroAppMilestone(state, 'radar-3d', 'blind_test_solved', 90);

    state.technicalDecisions = [
      'Paneo de armonía a R+0.55 en Escena B',
      'Corte drop/stop de 2 compases antes del cierre',
    ];
    state.spottingMarkers = [
      { id: 's1', timestampSec: 12.5, section: 'B', cueNote: 'Entrada de contramelodía' },
    ];
    state.peerCritiques = [
      {
        id: 'p1',
        createdAtIso: '2026-12-29T22:05:00Z',
        author: 'Par A',
        projectTitle: 'Paisaje 3D',
        technicalStrength: 'Buena separación vertical EQ entre bajo y melodía',
        openQuestion: '¿Podría contrastar más la reverberación en B?',
        actionableSuggestion: 'Reducir profundidad del stem melodía en sección B',
        aiEthicsMode: 'assistive_only',
        aiToolsDeclared: 'Separación de stems para referencia',
      },
    ];

    const summary = computeOverallPortfolioSummary(state);
    expect(summary.totalModules).toBe(7);
    expect(summary.modulesStarted).toBe(2);
    expect(summary.totalMilestonesUnlocked).toBe(3);
    expect(summary.totalActiveMinutes).toBe(3.5);
    expect(summary.overallProgressPct).toBeGreaterThan(0);

    // JSON round-trip
    const rawJson = exportPortfolioJSON(state);
    const reimported = importPortfolioJSON(rawJson);
    expect(reimported.ownerName).toBe('Estudiante Demo');
    expect(reimported.modules['pulsolab-3-2'].milestonesUnlocked).toEqual([
      'polyrhythm_3_2_played',
      'gap_click_practiced',
    ]);
    expect(reimported.spottingMarkers.length).toBe(1);
    expect(reimported.peerCritiques[0].aiEthicsMode).toBe('assistive_only');

    // Markdown dossier
    const md = exportPortfolioMarkdown(state);
    expect(md).toContain('# Portafolio Musical Profesional — RhythmAcademy v4.0.0');
    expect(md).toContain('Estudiante Demo');
    expect(md).toContain('Entrada de contramelodía');
    expect(md).toContain('IA asistiva declarada');
    expect(md).not.toContain('2,0–7,0');
  });

  it('exports launcher + all 7 offline HTML5 Micro-Apps without external URLs or setInterval', () => {
    execFileSync(process.execPath, [resolve(ROOT_DIR, 'scripts/export-micro-apps.mjs')], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });

    const outDir = resolve(ROOT_DIR, 'dist-micro-apps/01_MICRO_APPS_MUSICALES');
    const htmlFiles = [
      '00_Portafolio_Musical_ICLG_Launcher.html',
      '01_TE_Tuner_Espectral_ICLG.html',
      '02_PulsoLab_3_2_Asistente.html',
      '03_Metalofono_Virtual_25_DUA.html',
      '04_Oido_Funcional_Charts_TSDD.html',
      '05_Radar_3D_4Stems_AB.html',
      '06_Soundpainting_Stop_Engine.html',
      '07_Spotting_Critica_ABP_IA.html',
    ];

    for (const file of htmlFiles) {
      const full = resolve(outDir, file);
      expect(existsSync(full), `Missing ${file}`).toBe(true);
      const html = readFileSync(full, 'utf8');
      expect(html).not.toMatch(/setInterval\s*\(/);
      expect(html).not.toMatch(/https?:\/\//);
      expect(html).toContain('rhythm_academy_portfolio_v4');
    }
  });
});
