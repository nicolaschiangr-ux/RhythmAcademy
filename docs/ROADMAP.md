# Roadmap — RhythmAcademy

## Fase 0 — Bootstrap del Coordinador
- [x] Auditoría de entorno (`git 2.54`, `node 24.22`, `npm 12.2`, `python 3.15`, `MuseScore 4`; `rustc`/`cargo`/MSVC ausentes -> fallback Web Audio `AudioWorklet` activo)
- [x] Estructura de carpetas dentro de `RhythmAcademy/`
- [x] Reglas permanentes en `AGENTS.md` y `.agents/plugins/rhythm-academy-rules/`
- [x] Contrato congelado `docs/score_ir_schema.json` (`ScoreIR v1.0`)
- [x] Commit inicial en Git (`6756be9`)

## Fase 1 — Implementación paralela (Swarm)
- [x] `@score-compiler`: aritmética racional (`BigInt`), integrador analítico `TempoMap`, parser XML DOM + `.mxl`, repeticiones/voltas, ligaduras, `scripts/musescore_batch.py`, `docs/MUSESCORE_TEMPLATE_SPEC.md`
- [x] `@judge-core`: perfiles de tiempo, Gate Ratio, dinámicas/reguladores, flam/tremolo/fermata, `evaluatePerformance` + `createLiveJudge`
- [x] `@audio-dsp`: backend Rust Tauri v2 (`cpal`, `midir`, `rustfft` Spectral Flux, calibración 16 pulsos, 12 comandos IPC) + `src-tauri/IPC_CONTRACT.md`
- [x] `@notation-ui`: `AudioWorklet` sample-accurate + puente Tauri IPC, Verovio WASM SVG + `timemap`, cursor `rAF`, feedback semántico, UI minimalista/editorial, modales de calibración y reporte con gráfico de dispersión
- [x] `@qa-verifier`: 5 Golden Scores en `tests/fixtures/` + tests reales unitarios, integración y auditoría arquitectónica

## Fase 2 — Integración, verificación real y entrega
- [x] `npm test` pasando al 100% (`3/3` archivos, `18/18` tests)
- [x] `npm run build` (`tsc --noEmit && vite build`) limpio con Verovio WASM
- [x] `python scripts/musescore_batch.py --check` detectando `C:\Program Files\MuseScore 4\bin\MuseScore4.exe`
- [x] Verificación de servidor Vite local (`http://localhost:5173` -> HTTP 200)
- [x] Commit final limpio en Git

## Post-MVP (Etapas futuras)
- [ ] Instalación de `Rust` + `VS 2022 C++ Build Tools` en host y compilación nativa (`cargo test` + `npm run tauri build --debug`)
- [ ] Evaluación melódica usando el campo `pitch` ya integrado en `ScoreIR`
- [ ] Capa visual avanzada conservando la identidad editorial
