import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gcd } from '@rhythm-academy/score-compiler';
import type { EventJudgment } from '@rhythm-academy/judge-core';
import {
  LILYPOND_SCORES,
  classifyLilyPondFeedback,
  computeDictationMaskIds,
  findLilyPondScoreById,
  formatChileanGrade,
  getEffectiveMaskedIds,
  lilypondManifestToScoreIR,
  resolveDiagnosticModeTransition,
  resolveLilyPondEloDomain,
} from '../src/lilypond/lilypondCatalog';
import {
  METALLOPHONE_25_BARS,
  METALLOPHONE_MIDI_END,
  METALLOPHONE_MIDI_START,
} from '../src/lilypond/VirtualMetallophone25';
import {
  buildMetronomeSchedule,
  buildReferenceSchedule,
  filterScoreForVoices,
  projectScoreForSpeed,
} from '../src/engine/AudioBridge';
import { findLilyPondScoreByPackItem } from '../src/lilypond/activeExercise';
import { scorePctToChileanGrade } from '../src/gamification/eloAcademyStore';

describe('LilyPond catalog & ScoreIR v1.1 synchronization contract', () => {
  it('loads all 18 compiled LilyPond AOT scores into the frontend catalog', () => {
    expect(LILYPOND_SCORES.length).toBe(18);
    expect(findLilyPondScoreById('lp:01_7b_t1_lectura_1a')).not.toBeNull();
    expect(findLilyPondScoreById('lp:05_8b_t3_triadas_segunda_voz')).not.toBeNull();
    expect(findLilyPondScoreById('lp:06_1m_2m_chart_funcional_stop')).not.toBeNull();
    expect(findLilyPondScoreById('lp:07_8b_t2_lead_sheet_modal')).not.toBeNull();
    expect(findLilyPondScoreById('lp:08_2m_t2_contraste_ab_modal')).not.toBeNull();
    expect(findLilyPondScoreById('lp:09_3m_4m_microritmo_swing')).not.toBeNull();
    expect(findLilyPondScoreById('lp:10_L1_01_pulso_negras_corcheas')).not.toBeNull();
    expect(findLilyPondScoreById('lp:11_L2_01_sincopa_ligaduras_dc')).not.toBeNull();
    expect(findLilyPondScoreById('lp:12_L3_01_dinamicas_articulaciones')).not.toBeNull();
    expect(findLilyPondScoreById('lp:13_L4_01_polirritmia_dos_manos')).not.toBeNull();
    expect(findLilyPondScoreById('lp:14_L5_01_metricas_irregulares')).not.toBeNull();
    expect(findLilyPondScoreById('lp:15_L_MEL_01_solfeo_do_mayor')).not.toBeNull();
    expect(findLilyPondScoreById('lp:16_7b_t2_compas_6_8_progresivo')).not.toBeNull();
    expect(findLilyPondScoreById('lp:17_8b_t3_ensamble_dos_voces_melodicas')).not.toBeNull();
    expect(findLilyPondScoreById('lp:18_3m_4m_ensamble_hibrido_cortes')).not.toBeNull();
  });

  it('projects every LilyPond manifest to strict ScoreIR v1.1 with reduced rationals and 1:1 data-ra-id', () => {
    for (const entry of LILYPOND_SCORES) {
      const ir = lilypondManifestToScoreIR(entry.manifest);
      expect(ir.schema_version).toBe('1.1');
      expect(ir.total_duration_ms).toBeGreaterThan(0);

      if (entry.manifest.unroll_measures?.length) {
        // Unrolled D.C. al Fine score merges tie continuations and keeps unique ev.id per pass
        expect(Math.max(...ir.events.map((e) => e.unrolled_measure))).toBe(entry.manifest.unroll_measures.length);
        expect(ir.events.some((e) => e.tie_merged)).toBe(true);
        expect(ir.events.some((e) => e.id.includes('__p2'))).toBe(true);
        expect(new Set(ir.events.map((e) => e.id)).size).toBe(ir.events.length);
      } else {
        expect(ir.events.length).toBe(entry.manifest.events.length);
      }

      let prevOnset = -1;
      for (const ev of ir.events) {
        if (!entry.manifest.unroll_measures?.length) {
          expect(ev.id).toBe(ev.xml_id);
        }
        expect(ev.id.startsWith('ra_')).toBe(true);
        expect(ev.xml_id.startsWith('ra_')).toBe(true);
        expect(gcd(Math.abs(ev.onset_rational[0]), ev.onset_rational[1])).toBe(1);
        expect(gcd(Math.abs(ev.duration_rational[0]), ev.duration_rational[1])).toBe(1);
        const onsetFloat = ev.onset_rational[0] / ev.onset_rational[1];
        expect(onsetFloat).toBeGreaterThanOrEqual(prevOnset - 1e-12);
        prevOnset = onsetFloat;
        expect(ev.release_ms).toBeGreaterThanOrEqual(ev.onset_ms);
      }

      expect(entry.svgMarkup).toContain('data-ra-id=');
      expect(entry.svgMarkup.toLowerCase()).not.toContain('textedit://');
    }
  });

  it('scales ScoreIR timestamps accurately from 50% to 125% tempo without drift', () => {
    const entry = findLilyPondScoreById('lp:01_7b_t1_lectura_1a')!;
    const base = entry.scoreIr.total_duration_ms;

    expect(projectScoreForSpeed(entry.scoreIr, 0.5).total_duration_ms).toBeCloseTo(base * 2.0, 2);
    expect(projectScoreForSpeed(entry.scoreIr, 0.75).total_duration_ms).toBeCloseTo(base / 0.75, 2);
    expect(projectScoreForSpeed(entry.scoreIr, 1.0).total_duration_ms).toBeCloseTo(base, 2);
    expect(projectScoreForSpeed(entry.scoreIr, 1.25).total_duration_ms).toBeCloseTo(base / 1.25, 2);
  });

  it('supports independent voice Mute/Solo on polyphonic scores 03, 05, 13 and 17', () => {
    for (const id of [
      'lp:03_7b_t3_polirritmia_3_2_aba',
      'lp:05_8b_t3_triadas_segunda_voz',
      'lp:13_L4_01_polirritmia_dos_manos',
      'lp:17_8b_t3_ensamble_dos_voces_melodicas',
    ]) {
      const entry = findLilyPondScoreById(id)!;
      const v1Only = filterScoreForVoices(entry.scoreIr, ['1']);
      const v2Only = filterScoreForVoices(entry.scoreIr, ['2']);
      expect(v1Only.events.length).toBeGreaterThan(0);
      expect(v2Only.events.length).toBeGreaterThan(0);
      expect(v1Only.events.every((e) => e.voice === '1')).toBe(true);
      expect(v2Only.events.every((e) => e.voice === '2')).toBe(true);

      const refAll = buildReferenceSchedule(entry.scoreIr, 1.0);
      const refV1 = buildReferenceSchedule(entry.scoreIr, 1.0, undefined, ['1']);
      const refV2 = buildReferenceSchedule(entry.scoreIr, 1.0, undefined, ['2']);
      expect(refV1.every((n) => n.voice === '1')).toBe(true);
      expect(refV2.every((n) => n.voice === '2')).toBe(true);
      expect(refV1.length + refV2.length).toBe(refAll.length);
    }
  });

  it('alternates audible and muted measures in Gap-Click (1+1) without muting count-in or bar 1', () => {
    const entry = findLilyPondScoreById('lp:05_8b_t3_triadas_segunda_voz')!;
    const sched = buildMetronomeSchedule(
      entry.scoreIr,
      4,
      1.0,
      { enabled: false, startMeasure: 1, endMeasure: 8 },
      { muteBars: { mode: 'periodic', playBars: 1, muteBars: 1 } }
    );
    expect(sched.countInEvents.every((c) => !c.muted)).toBe(true);
    expect(sched.scoreEvents.filter((c) => c.measureNumber === 1).every((c) => !c.muted)).toBe(true);
    expect(sched.scoreEvents.filter((c) => c.measureNumber === 2).every((c) => c.muted)).toBe(true);
    expect(sched.scoreEvents.filter((c) => c.measureNumber === 3).every((c) => !c.muted)).toBe(true);
    expect(sched.scoreEvents.filter((c) => c.measureNumber === 4).every((c) => c.muted)).toBe(true);
  });

  it('classifies WCAG feedback states, Elo domains, dictation masks, and 25-bar metallophone range', () => {
    const baseJ: EventJudgment = {
      event_id: 'ra_m1_0',
      xml_id: 'ra_m1_0',
      tied_xml_ids: [],
      measure: 1,
      unrolled_measure: 1,
      expected_onset_ms: 0,
      expected_release_ms: 500,
      expected_duration_ms: 500,
      actual_onset_ms: 0,
      actual_release_ms: null,
      actual_duration_ms: null,
      timing_offset_ms: 0,
      timing_rating: 'perfect',
      gate_ratio: null,
      expected_gate_range: null,
      articulations: [],
      articulation_passed: true,
      expected_dynamic_level: 'mf',
      expected_dynamic_norm: 0.65,
      expected_ramp: 'none',
      actual_velocity_norm: 0.7,
      dynamics_passed: true,
      visual_status: 'green',
      errors: [],
    };
    expect(classifyLilyPondFeedback(baseJ)).toBe('exact');
    expect(classifyLilyPondFeedback({ ...baseJ, visual_status: 'yellow', timing_rating: 'good', timing_offset_ms: -42 })).toBe('early');
    expect(classifyLilyPondFeedback({ ...baseJ, visual_status: 'yellow', timing_rating: 'good', timing_offset_ms: 38 })).toBe('late');
    expect(classifyLilyPondFeedback({ ...baseJ, visual_status: 'red', errors: ['pitch'], pitch_passed: false })).toBe('wrong-pitch');
    expect(classifyLilyPondFeedback({ ...baseJ, visual_status: 'red', timing_rating: 'miss', actual_onset_ms: null })).toBe('missed');

    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:04_8b_t1_diatonica_sincopa')!)).toBe('intonation');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:08_2m_t2_contraste_ab_modal')!)).toBe('dynamics');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:09_3m_4m_microritmo_swing')!)).toBe('subdivision');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:10_L1_01_pulso_negras_corcheas')!)).toBe('pulse');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:11_L2_01_sincopa_ligaduras_dc')!)).toBe('subdivision');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:12_L3_01_dinamicas_articulaciones')!)).toBe('articulation');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:13_L4_01_polirritmia_dos_manos')!)).toBe('polyphony');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:14_L5_01_metricas_irregulares')!)).toBe('subdivision');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:15_L_MEL_01_solfeo_do_mayor')!)).toBe('sight_reading');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:16_7b_t2_compas_6_8_progresivo')!)).toBe('subdivision');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:17_8b_t3_ensamble_dos_voces_melodicas')!)).toBe('polyphony');
    expect(resolveLilyPondEloDomain(findLilyPondScoreById('lp:18_3m_4m_ensamble_hibrido_cortes')!)).toBe('sight_reading');

    // Pack / Classroom Cloud resolver prefers LilyPond AOT and preserves MusicXML fallback
    expect(
      findLilyPondScoreByPackItem({
        id: 'lp:10_L1_01_pulso_negras_corcheas',
        musicxml_path_or_inline: 'lp:10_L1_01_pulso_negras_corcheas',
      })?.id
    ).toBe('10_L1_01_pulso_negras_corcheas');
    expect(
      findLilyPondScoreByPackItem({
        id: 'lp:15_L_MEL_01_solfeo_do_mayor',
        musicxml_path_or_inline: 'ref',
      })?.id
    ).toBe('15_L_MEL_01_solfeo_do_mayor');
    expect(
      findLilyPondScoreByPackItem({
        id: 'custom_xml',
        musicxml_path_or_inline: '<score-partwise version="4.0"></score-partwise>',
      })
    ).toBeNull();

    const s4 = findLilyPondScoreById('lp:04_8b_t1_diatonica_sincopa')!;
    expect(computeDictationMaskIds(s4.manifest.events, 'odd').size).toBeGreaterThan(10);
    expect(computeDictationMaskIds(s4.manifest.events, 'even_measures').size).toBeGreaterThan(5);
    expect(computeDictationMaskIds(s4.manifest.events, 'cadence').size).toBeGreaterThan(2);
    expect(computeDictationMaskIds(s4.manifest.events, 'manual').size).toBe(0);

    expect(METALLOPHONE_25_BARS.length).toBe(25);
    expect(METALLOPHONE_MIDI_START).toBe(60);
    expect(METALLOPHONE_MIDI_END).toBe(84);
  });

  it('formats opt-in Chilean grades (2,0–7,0 at 60%, ROUND_HALF_UP) with decimal comma', () => {
    expect(formatChileanGrade(scorePctToChileanGrade(0, 0.6))).toBe('2,0');
    expect(formatChileanGrade(scorePctToChileanGrade(60, 0.6))).toBe('4,0');
    expect(formatChileanGrade(scorePctToChileanGrade(80, 0.6))).toBe('5,5');
    expect(formatChileanGrade(scorePctToChileanGrade(100, 0.6))).toBe('7,0');
  });

  it('clears active dictation masks automatically when switching directly from Dictation to Audit SVG', () => {
    const s4 = findLilyPondScoreById('lp:04_8b_t1_diatonica_sincopa')!;
    const maskedIds = computeDictationMaskIds(s4.manifest.events, 'odd');
    expect(maskedIds.size).toBeGreaterThan(0);

    const auditState = resolveDiagnosticModeTransition(
      { mode: 'dictation', maskedIds, initialMaskedCount: maskedIds.size },
      'audit'
    );
    expect(auditState.mode).toBe('audit');
    expect(auditState.maskedIds.size).toBe(0);
    expect(auditState.initialMaskedCount).toBe(0);
    expect(getEffectiveMaskedIds('audit', maskedIds).size).toBe(0);
    expect(getEffectiveMaskedIds('dictation', maskedIds).size).toBe(maskedIds.size);

    const offState = resolveDiagnosticModeTransition(
      { mode: 'dictation', maskedIds, initialMaskedCount: maskedIds.size },
      'off'
    );
    expect(offState.mode).toBe('off');
    expect(offState.maskedIds.size).toBe(0);
    expect(offState.initialMaskedCount).toBe(0);

    const rendererSrc = readFileSync(
      resolve(__dirname, '../src/lilypond/LilyPondRenderer.tsx'),
      'utf8'
    );
    expect(rendererSrc).toContain("handleSwitchDiagnosticMode('audit')");
    expect(rendererSrc).toContain('if (effectiveMaskedIds.has(raId))');
    expect(rendererSrc).toContain("diagnosticMode === 'dictation' && maskedSlots.length > 0");
  });
});
