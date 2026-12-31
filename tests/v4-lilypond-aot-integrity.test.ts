import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(__dirname, '..');
const COMPILED_DIR = resolve(ROOT_DIR, 'assets/lilypond/compiled');
const CATALOG_PATH = resolve(COMPILED_DIR, 'catalog.json');

const RATIONAL_RE = /^-?\d+\/[1-9]\d*$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const FORBIDDEN_BINARY_NAMES = new Set([
  'lilypond.exe',
  'gs.exe',
  'gswin64c.exe',
  'gswin32c.exe',
  'libguile-3.0-1.dll',
  'liblilypond.dll',
]);

interface CatalogScore {
  id: string;
  order: number;
  title: string;
  level_tag: string;
  svg_file: string;
  midi_file: string;
  manifest_file: string;
  source_hash_sha256: string;
  svg_bytes: number;
  midi_bytes: number;
  total_event_count: number;
  note_event_count: number;
  voices: string[];
  max_onset_diff_ms: number;
  textedit_links: number;
}

interface Catalog {
  schema_version: string;
  lilypond_version: string;
  score_count: number;
  scores: CatalogScore[];
}

interface ManifestEvent {
  data_ra_id: string;
  kind: 'note' | 'rest';
  measure: number;
  beat: number;
  voice: string;
  is_rest: boolean;
  is_grace: boolean;
  onset_rational_whole: string;
  duration_rational_whole: string;
  onset_quarter_rational: [number, number];
  duration_quarter_rational: [number, number];
  onset_sec: number;
  duration_sec: number;
  onset_ms: number;
  release_ms: number;
  pitch: { step: string; alter: number; octave: number; midi: number; label: string } | null;
}

interface Manifest {
  id: string;
  source_hash_sha256: string;
  assets: {
    textedit_links: number;
    svg_sha256: string;
    midi_sha256: string;
  };
  pedagogy: {
    forbids_6_8: boolean;
    default_untimed_training: boolean;
  };
  score_meta: {
    voices: string[];
    total_event_count: number;
    note_event_count: number;
  };
  midi_verification: {
    midi_note_count: number;
    svg_note_count: number;
    matched_midi_notes: number;
    unmatched_midi_notes: number;
    max_onset_diff_ms: number;
  };
  meter_map: Array<{ measure: number; numerator: number; denominator: number; grouping: number[] }>;
  tempo_map: Array<{ bpm_start: number; bpm_end: number }>;
  unroll_measures?: number[];
  events: ManifestEvent[];
}

function collectForbiddenBinaries(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (entry === 'target' || entry === 'node_modules') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectForbiddenBinaries(full, out);
    } else if (FORBIDDEN_BINARY_NAMES.has(entry.toLowerCase())) {
      out.push(full);
    }
  }
}

describe('LilyPond 2.26.0 AOT Pilot Bank — Integrity, 1:1 DOM Mapping & License Hygiene', () => {
  const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as Catalog;

  it('ships 18 compiled AOT scores with valid metadata', () => {
    expect(catalog.lilypond_version).toBe('2.26.0');
    expect(catalog.score_count).toBe(18);
    expect(catalog.scores.length).toBe(catalog.score_count);
  });

  it('guarantees 0 textedit:// links, 0 collisions, valid rationals, and 1:1 SVG <-> JSON mapping', () => {
    for (const entry of catalog.scores) {
      const svgPath = resolve(ROOT_DIR, entry.svg_file);
      const midiPath = resolve(ROOT_DIR, entry.midi_file);
      const manifestPath = resolve(ROOT_DIR, entry.manifest_file);

      expect(existsSync(svgPath), `Missing SVG ${entry.svg_file}`).toBe(true);
      expect(existsSync(midiPath), `Missing MIDI ${entry.midi_file}`).toBe(true);
      expect(existsSync(manifestPath), `Missing manifest ${entry.manifest_file}`).toBe(true);

      const svgRaw = readFileSync(svgPath, 'utf8');
      expect(svgRaw.toLowerCase(), `${entry.id} contains textedit://`).not.toContain('textedit://');

      const parseErrors: string[] = [];
      const doc = new DOMParser({
        errorHandler: {
          warning: () => {},
          error: (msg) => parseErrors.push(String(msg)),
          fatalError: (msg) => parseErrors.push(String(msg)),
        },
      }).parseFromString(svgRaw, 'image/svg+xml');
      expect(parseErrors, `${entry.id} XML parse errors`).toEqual([]);

      const allEls = doc.getElementsByTagName('*');
      const svgIds = new Set<string>();
      for (let i = 0; i < allEls.length; i++) {
        const el = allEls[i];
        const raId = el.getAttribute('data-ra-id');
        if (!raId) continue;
        expect(svgIds.has(raId), `${entry.id}: duplicate data-ra-id ${raId}`).toBe(false);
        svgIds.add(raId);

        const onset = el.getAttribute('data-ra-onset') ?? '';
        const dur = el.getAttribute('data-ra-duration') ?? '';
        const meas = Number.parseInt(el.getAttribute('data-ra-measure') ?? '0', 10);
        expect(RATIONAL_RE.test(onset), `${entry.id} ${raId} invalid onset=${onset}`).toBe(true);
        expect(RATIONAL_RE.test(dur), `${entry.id} ${raId} invalid duration=${dur}`).toBe(true);
        expect(meas, `${entry.id} ${raId} invalid measure`).toBeGreaterThanOrEqual(1);
      }

      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
      expect(SHA256_RE.test(manifest.source_hash_sha256), `${entry.id} hash`).toBe(true);
      expect(manifest.assets.textedit_links).toBe(0);
      expect(manifest.midi_verification.unmatched_midi_notes).toBe(0);
      expect(manifest.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(2.0);

      const manifestIds = new Set(manifest.events.map((e) => e.data_ra_id));
      expect(manifestIds.size, `${entry.id} unique manifest ids`).toBe(manifest.events.length);
      expect(svgIds.size, `${entry.id} 1:1 count mismatch`).toBe(manifestIds.size);
      for (const id of svgIds) {
        expect(manifestIds.has(id), `${entry.id}: ${id} missing in manifest`).toBe(true);
      }

      for (const ev of manifest.events) {
        expect(ev.onset_sec).toBeGreaterThanOrEqual(0);
        expect(ev.duration_sec).toBeGreaterThan(0);
        expect(ev.release_ms).toBeGreaterThanOrEqual(ev.onset_ms);
      }

      // MIDI header check ('MThd')
      const midiBuf = readFileSync(midiPath);
      expect(midiBuf.subarray(0, 4).toString('ascii'), `${entry.id} MIDI header`).toBe('MThd');
    }
  });

  it('enforces 2027 curriculum rules on all 18 compiled AOT scores', () => {
    const loadManifest = (id: string) =>
      JSON.parse(readFileSync(resolve(COMPILED_DIR, `${id}.ra-manifest.json`), 'utf8')) as Manifest & {
        score_meta: { has_melodic_pitch: boolean; rest_event_count: number };
      };

    const s1 = loadManifest('01_7b_t1_lectura_1a');
    expect(s1.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['2/4', '3/4', '4/4']);

    const s2 = loadManifest('02_7b_t2_contraste_pentatonica');
    expect(s2.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['2/4', '6/8']);

    const s3 = loadManifest('03_7b_t3_polirritmia_3_2_aba');
    expect(s3.score_meta.voices.length).toBeGreaterThanOrEqual(2);

    const s4 = loadManifest('04_8b_t1_diatonica_sincopa');
    expect(s4.pedagogy.forbids_6_8).toBe(true);
    expect(s4.meter_map.some((m) => m.numerator === 6 && m.denominator === 8)).toBe(false);
    for (const ev of s4.events) {
      if (ev.pitch) {
        expect(ev.pitch.midi).toBeGreaterThanOrEqual(60); // Do4
        expect(ev.pitch.midi).toBeLessThanOrEqual(72); // Do5
      }
    }

    const s5 = loadManifest('05_8b_t3_triadas_segunda_voz');
    expect(s5.score_meta.voices.length).toBeGreaterThanOrEqual(2);

    const s6 = loadManifest('06_1m_2m_chart_funcional_stop');
    expect(s6.events.some((e) => e.is_rest)).toBe(true);

    // Phase 3 scores (07, 08, 09)
    const s7 = loadManifest('07_8b_t2_lead_sheet_modal');
    expect(s7.pedagogy.forbids_6_8).toBe(true);
    expect(s7.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);
    expect(s7.events.some((e) => e.pitch?.midi === 71)).toBe(true); // B natural (6th in D dorian)

    const s8 = loadManifest('08_2m_t2_contraste_ab_modal');
    expect(s8.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);
    expect(s8.events.some((e) => e.is_rest)).toBe(true); // STOP break
    expect(s8.events.some((e) => e.pitch?.midi === 70)).toBe(true); // Bb (bVII)
    expect(s8.events.some((e) => e.pitch?.midi === 68)).toBe(true); // Ab (iv)

    const s9 = loadManifest('09_3m_4m_microritmo_swing');
    expect(s9.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);
    // Explicit swing 2:1 emits exact triplet rationals with denominator divisible by 3
    expect(s9.events.some((e) => e.duration_quarter_rational[1] % 3 === 0)).toBe(true);

    // Phase 4A migrated curriculum scores (10–15)
    const s10 = loadManifest('10_L1_01_pulso_negras_corcheas');
    expect(s10.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s10.score_meta.has_melodic_pitch).toBe(false);
    expect(s10.score_meta.note_event_count).toBe(18);
    expect(s10.score_meta.rest_event_count).toBe(1);
    expect(s10.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s11 = loadManifest('11_L2_01_sincopa_ligaduras_dc');
    expect(s11.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s11.unroll_measures).toEqual([1, 2, 3, 4, 1, 2]);
    expect((s11.events as Array<ManifestEvent & { is_tie_stop?: boolean }>).filter((e) => e.is_tie_stop).length).toBe(2);
    expect(s11.midi_verification.matched_midi_notes).toBe(24);
    expect(s11.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s12 = loadManifest('12_L3_01_dinamicas_articulaciones');
    expect(s12.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s12.score_meta.note_event_count).toBe(13);
    expect(s12.score_meta.rest_event_count).toBe(1);
    expect(s12.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s13 = loadManifest('13_L4_01_polirritmia_dos_manos');
    expect(s13.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s13.score_meta.voices).toEqual(['1', '2']);
    expect(s13.score_meta.note_event_count).toBe(40);
    expect(s13.score_meta.rest_event_count).toBe(1);
    expect(s13.events.some((e) => e.duration_quarter_rational[1] % 3 === 0)).toBe(true);
    expect(s13.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s14 = loadManifest('14_L5_01_metricas_irregulares');
    expect(s14.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['5/8', '7/8']);
    expect(s14.meter_map.map((m) => m.grouping)).toEqual([[3, 2], [2, 2, 3]]);
    expect(s14.tempo_map.map((t) => Math.round(t.bpm_start))).toEqual([108, 132, 84]);
    expect(s14.score_meta.note_event_count).toBe(23);
    expect(s14.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s15 = loadManifest('15_L_MEL_01_solfeo_do_mayor');
    expect(s15.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s15.score_meta.has_melodic_pitch).toBe(true);
    expect(s15.events.filter((e) => !e.is_rest).map((e) => e.pitch?.midi)).toEqual([
      60, 62, 64, 65, 67, 69, 67, 64, 60,
    ]);
    expect(s15.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    // Phase 5B scores (16, 17, 18)
    const s16 = loadManifest('16_7b_t2_compas_6_8_progresivo');
    expect(s16.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['6/8']);
    expect(s16.pedagogy.forbids_6_8).toBe(false);
    expect(s16.events.some((e) => e.duration_rational_whole === '3/16')).toBe(true); // saltillo
    expect(s16.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s17 = loadManifest('17_8b_t3_ensamble_dos_voces_melodicas');
    expect(s17.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s17.pedagogy.forbids_6_8).toBe(true);
    expect(s17.score_meta.voices).toEqual(['1', '2']);
    expect(s17.score_meta.has_melodic_pitch).toBe(true);
    expect(s17.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);

    const s18 = loadManifest('18_3m_4m_ensamble_hibrido_cortes');
    expect(s18.meter_map.map((m) => `${m.numerator}/${m.denominator}`)).toEqual(['4/4']);
    expect(s18.events.some((e) => e.is_rest)).toBe(true); // STOP breaks
    expect(s18.events.some((e) => e.pitch?.midi === 70)).toBe(true); // Bb (bVII)
    expect(s18.midi_verification.max_onset_diff_ms).toBeLessThanOrEqual(0.001);
  });

  it('keeps zero GPLv3/AGPLv3 LilyPond or Ghostscript binaries inside repo assets/tauri', () => {
    const hits: string[] = [];
    collectForbiddenBinaries(resolve(ROOT_DIR, 'src-tauri'), hits);
    collectForbiddenBinaries(resolve(ROOT_DIR, 'assets'), hits);
    collectForbiddenBinaries(resolve(ROOT_DIR, 'public'), hits);
    expect(hits, `Forbidden binaries found: ${hits.join(', ')}`).toEqual([]);
  });

  it('stores all 18 SVGs, manifests, and catalog.json with pure LF endings and passes CI --check without LilyPond', () => {
    expect(readFileSync(CATALOG_PATH).includes(Buffer.from('\r\n'))).toBe(false);

    for (const entry of catalog.scores) {
      const svgBytes = readFileSync(resolve(ROOT_DIR, entry.svg_file));
      const manifestBytes = readFileSync(resolve(ROOT_DIR, entry.manifest_file));
      expect(svgBytes.includes(Buffer.from('\r\n')), `${entry.id}.svg contains CRLF`).toBe(false);
      expect(manifestBytes.includes(Buffer.from('\r\n')), `${entry.id}.ra-manifest.json contains CRLF`).toBe(false);

      const manifest = JSON.parse(manifestBytes.toString('utf8')) as Manifest;
      const svgSha = createHash('sha256').update(svgBytes).digest('hex');
      expect(svgSha, `${entry.id} raw SVG SHA-256 mismatch`).toBe(manifest.assets.svg_sha256);
    }

    // Simulate Linux CI environment without LILYPOND_BIN
    const cleanEnv = { ...process.env };
    delete cleanEnv.LILYPOND_BIN;
    const output = execFileSync(
      'python',
      [resolve(ROOT_DIR, 'scripts/build_lilypond_assets.py'), '--check'],
      { cwd: ROOT_DIR, env: cleanEnv, encoding: 'utf8' }
    );
    expect(output).toContain(`VERIFIED: ${catalog.score_count}/${catalog.score_count}`);
  });
});
