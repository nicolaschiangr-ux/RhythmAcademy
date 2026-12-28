# Roadmap — RhythmAcademy

## Fase 0 — Bootstrap del Coordinador
- [x] Auditoría de entorno (`git`, `node`, `npm`, `python`, `MuseScore 4`; `rustc`/`cargo`/MSVC ausentes -> fallback Web Audio activo)
- [x] Estructura de carpetas dentro de `RhythmAcademy/`
- [x] Reglas permanentes en `AGENTS.md` y `.agents/plugins/rhythm-academy-rules/`
- [x] Contrato congelado `docs/score_ir_schema.json` (`ScoreIR v1.0`)
- [ ] Commit inicial en Git

## Fase 1 — Implementación paralela (Swarm)
- [ ] `@score-compiler`: aritmética racional, integrador analítico `TempoMap`, parser XML DOM + `.mxl`, repeticiones/voltas, ligaduras, `scripts/musescore_batch.py`, `docs/MUSESCORE_TEMPLATE_SPEC.md`
- [ ] `@judge-core`: perfiles de tiempo, Gate Ratio, dinámicas/reguladores, flam/tremolo/fermata, `evaluatePerformance` + `createLiveJudge`
- [ ] `@audio-dsp`: backend Rust Tauri v2 (`cpal`, `midir`, `rustfft` Spectral Flux, calibración 16 pulsos, comandos IPC) + `src-tauri/IPC_CONTRACT.md`
- [ ] `@notation-ui`: `AudioWorklet` sample-accurate + puente Tauri IPC, Verovio WASM SVG + `timemap`, cursor `rAF`, feedback semántico, UI minimalista/editorial, modales de calibración y reporte con gráfico de dispersión
- [ ] `@qa-verifier`: 5 Golden Scores en `tests/fixtures/` + tests reales unitarios, integración y auditoría arquitectónica

## Fase 2 — Integración, verificación real y entrega
- [ ] `npm test` pasando al 100%
- [ ] `npm run build` (`tsc --noEmit && vite build`) limpio
- [ ] `python scripts/musescore_batch.py --check` detectando MuseScore 4
- [ ] Verificación de servidor Vite local (`http://localhost:5173`)
- [ ] Commit final limpio en Git

## Post-MVP (Etapas futuras)
- [ ] Instalación de `Rust` + `VS 2022 C++ Build Tools` en host y compilación nativa (`cargo test` + `npm run tauri build --debug`)
- [ ] Evaluación melódica usando el campo `pitch` ya integrado en `ScoreIR`
- [ ] Capa visual avanzada conservando la identidad editorial
