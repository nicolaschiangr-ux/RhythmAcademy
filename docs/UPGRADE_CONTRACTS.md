# Contratos Congelados v2 — RhythmAcademy (Prioridades 1, 2 y 3)

Este documento congela las interfaces compartidas y la propiedad exclusiva de archivos antes del despliegue paralelo de la ola v2.

## 1. Contratos congelados

### `ScoreIR v1.1` (`docs/score_ir_schema.json` + `packages/score-compiler/src/types.ts`)
- Retrocompatible con `v1.0` (`schema_version: '1.0' | '1.1'`).
- Nuevos campos opcionales en `ScoreIR`:
  - `rehearsal_marks?: RehearsalMark[]` (`measure`, `unrolled_measure`, `q_position`, `time_ms`, `label`)
  - `navigation_map?: NavigationMarker[]` (`segno`, `coda`, `to_coda`, `fine`, `dc`, `dc_al_fine`, `dc_al_coda`, `ds`, `ds_al_fine`, `ds_al_coda`)
  - `voices?: string[]` (ej. `['1']`, `['1', '2']`)
  - `has_melodic_pitch?: boolean`
- Nuevos campos opcionales en `ScoreEvent`:
  - `lyrics?: string[]`
  - `fingering?: string | null`
- Cada evento desenrollado conserva `id` único por pasada (`xml_id` en pasada 1, `${xml_id}__p${pass}` en pasadas posteriores) y `xml_id` apuntando al `<note id="...">` original.

### `CalibrationResult v2` (`src/contracts/v2Types.ts`)
`{ mode: 'loopback' | 'audio_only', offset_ms, mad_ms, iqr_ms, std_dev_ms, sample_count, device_type, quality: 'valid' | 'unstable' | 'out_of_range', warning: string | null, locked_by_teacher: boolean, snr_db?, confidence?, raw_errors_ms? }`.
- Umbral de rechazo en calibración humana: `MAD > 18 ms` o `SD > 18 ms` -> `quality: 'unstable'` (NO sobrescribe el offset guardado).
- Rangos físicos de alerta: `usb_keyboard` (`0–35 ms`, alerta `< -10` o `> 70`), `usb_midi` (`0–20 ms`, alerta `< -10` o `> 50`), `bluetooth` (`> 100 ms` advertencia explícita).

### `JudgeReport v2` (`packages/judge-core/src/types.ts`)
Extiende `PedagogicalReport` con:
- `centered_score`, `pure_consistency_sd_ms`, `diagnostic_summary`
- `structural_errors: StructuralError[]` (`subdivision_stretched`, `subdivision_compressed`, `rushed_rest`, `omitted_figure`)
- `voice_breakdown: Record<string, VoiceBreakdown>`
- `pitch_summary: PitchSummary | null`
- `error_counts` incluye `'pitch'` (inicializado en `0` en modo rítmico puro).
- Función adicional exportada: `evaluateWaitStep(expectedEvents, input, options?)`.

### `.rhythmpack v1.0` & `StudentSubmissionJSON` (`src/contracts/v2Types.ts`)
- Pack docente: `{ pack_id, title, author, role_mode, locked_profile, locked_tempo_pct, max_attempts, scoring_rule, items: [{ id, title, level, musicxml_path_or_inline }] }`.
- Entrega estudiante: `StudentSubmissionJSON` con puntaje consolidado (`single` / `best_of_n`) y todos los intentos por ítem.

## 2. Propiedad exclusiva de archivos (Fase 1)

| Worker | Archivos / Carpetas exclusivas |
| :--- | :--- |
| `@score-compiler` | `packages/score-compiler/src/{compiler.ts,index.ts,rational.ts,tempo.ts}`, `assets/curriculum/*` |
| `@audio-dsp` | `src/engine/**` (`AudioBridge.ts`, `src/engine/dsp/*.ts`), `public/rhythm-audio-worklet.js`, `src-tauri/**` |
| `@judge-core` | `packages/judge-core/src/{constants.ts,evaluator.ts,index.ts}` |
| `@notation-ui` | `src/verovio/VerovioRenderer.tsx`, `src/components/**`, `src/classroom/**`, `src/App.tsx`, `src/styles.css`, `src/vite-env.d.ts` |
| `@qa-verifier` | `tests/**` |

### Archivos CONGELADOS (NO editar durante Fase 1)
- `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`
- `AGENTS.md`, `docs/score_ir_schema.json`, `docs/UPGRADE_CONTRACTS.md`
- `packages/score-compiler/src/types.ts`, `packages/judge-core/src/types.ts`, `src/contracts/v2Types.ts`
