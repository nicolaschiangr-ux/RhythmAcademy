# Roadmap — RhythmAcademy

## v1.0 MVP (Completado)
- [x] Fase 0: Bootstrap, reglas permanentes (`AGENTS.md`, plugin local), contrato `ScoreIR v1.0` y commit inicial (`6756be9`)
- [x] Fase 1: `@score-compiler`, `@judge-core`, `@audio-dsp` (`src-tauri/`), `@notation-ui` (Verovio WASM + `AudioWorklet`) y `@qa-verifier` (5 Golden Scores + 18 tests)
- [x] Fase 2: `npm test`, `npm run build`, `musescore_batch.py --check`, probe Vite HTTP 200 y commit `098ef4e`

## v2.0 Actualización Integral — Prioridades 1, 2 y 3 (Completado)
- [x] Contratos congelados (`docs/UPGRADE_CONTRACTS.md`, `docs/score_ir_schema.json` v1.1 retrocompatible, `src/contracts/v2Types.ts`, commit `31bc064`)
- [x] **Prioridad 1 — Calibración blindada, precisión real y cursor en repeticiones:**
  - [x] Timestamp de evento nativo (`e.timeStamp` proyectado contra `AudioContext.getOutputTimestamp()`)
  - [x] Calibración acústica **Loopback** por correlación cruzada sub-sample (`generateLoopbackProbeSignal` + `estimateLoopbackLatency`, error `< 0.5 ms`)
  - [x] Calibración humana **Solo Oído** (flash visual desactivado por defecto) con control **MAD / IQR / SD** (rechazo automático si `> 18 ms`), alerta de rango físico/Bluetooth y **Candado de Docente (PIN)** + presets
  - [x] Gate anti-eco de metrónomo en micrófono (`~28 ms` configurable)
  - [x] Fix definitivo del cursor en repeticiones/voltas/`D.C.`/`D.S.` (eliminado `seenXmlIds` en `VerovioRenderer.tsx`)
  - [x] **Precisión Centrada (Consistencia Pura)**, **Errores Estructurales** (`subdivision_stretched`, `subdivision_compressed`, `rushed_rest`, `omitted_figure`) y **Diagnóstico Pedagógico** automático en `JudgeReport v2`
- [x] **Prioridad 2 — Herramientas de Aula:**
  - [x] Navegación `D.C. al Fine`, `D.C. al Coda`, `D.S. al Fine`, `D.S. al Coda`, `Segno`, `Coda`, `rehearsal_marks`, `lyrics` y `fingering` en `ScoreIR v1.1`
  - [x] Síntesis de referencia **"Escuchar ejemplo"** integrada en `AudioWorklet` (Voz 1 / Voz 2 / Melódico)
  - [x] **Subdivisión audible** (`off` / `eighth` / `sixteenth` / `triplet`) y **Mute Bars** programables (`off` / `periodic` / `random`)
  - [x] **Wait Mode** (`evaluateWaitStep` + pausa/reanudación sample-accurate)
  - [x] Evaluación e independencia **2 Voces / 2 Manos** (`J` Voz 1, `F` Voz 2) + `voice_breakdown`
  - [x] Banco curricular graduado de 6 obras en `assets/curriculum/` (`curriculum_index.json`)
  - [x] **Classroom Mode (Proyector de aula)** pantalla completa de alto contraste
  - [x] **`.rhythmpack` v1.0** (Constructor Docente + Ejecución Estudiante + Historial local) y exportación **JSON / CSV / PDF imprimible**
- [x] **Prioridad 3 — Capa Melódica y Paridad Nativa Tauri v2:**
  - [x] Detector de pitch **YIN** en TypeScript (`src/engine/dsp/yinPitch.ts`) y en vivo en `rhythm-audio-worklet.js` + MIDI polifónico
  - [x] Evaluación conjunta **altura + ritmo** (`evaluatePitch: true` -> `pitch_summary`, `error_counts.pitch`)
  - [x] Paridad completa en backend Rust Tauri v2 (`src-tauri/`) actualizada con 2 voces, subdivisión/Mute Bars, referencia auditiva, loopback + guardia MAD/SD `18 ms`, pitch YIN/MIDI e `IPC_CONTRACT.md`
- [x] Verificación final v2: `npm test` (`7/7` archivos, `34/34` tests), `npm run build` limpio, `musescore_batch.py --check` OK y servidor Vite HTTP 200

## Pendiente externo (requiere toolchain en el equipo)
- [ ] Instalar `Rust` (`Rustlang.Rustup`) y `VS 2022 C++ Build Tools` para ejecutar `cargo test` y compilar el binario nativo `npm run tauri build --debug`
