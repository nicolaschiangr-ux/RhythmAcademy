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

## v3.0 RhythmAcademy Classroom Cloud (Completado)
- [x] Esquema relacional congelado v3 (`docs/CLASSROOM_CLOUD_SPEC.md`, `src/contracts/classroomTypes.ts`, 6 hojas normalizadas: `Courses`, `Units`, `Assignments`, `Students`, `Submissions`, `AuditLog`)
- [x] **Backend gratuito Google Apps Script (`backend/apps-script/`):**
  - [x] `SchemaSetup.gs` (`setupDatabase()` en 1 clic con encabezados, formatos, validaciones y generación no destructiva de `TEACHER_API_KEY` y `HMAC_SECRET`)
  - [x] `CryptoReceipt.gs` (firma **HMAC-SHA256** canónica, código verificable `RA-YYYY-XXXX-XXXX`, comparación en tiempo constante y máscara de iniciales para verificación pública)
  - [x] `EmailTemplates.gs` (correo verificador HTML editorial + texto plano vía `MailApp` con control de cuota)
  - [x] `Code.gs` (`doGet`/`doPost` sin preflight CORS, `LockService` en escrituras, idempotencia `client_submission_uuid`, control real de `max_attempts` y `due_at_iso`, endpoint público `verify` y `course_analytics`)
- [x] **Capa cliente desacoplada y cola offline (`src/classroom/`):**
  - [x] `IClassroomBackend` con `AppsScriptBackend` y `LocalMockBackend` (seed demo `DEMO-2026`)
  - [x] `receiptCrypto.ts` (paridad byte-a-byte HMAC-SHA256 con Apps Script vía Web Crypto)
  - [x] `roleConfig.ts` (`VITE_APP_ROLE`: `student` | `teacher` | `hybrid` y filtrado estricto de controles)
  - [x] `syncQueue.ts` (cola offline resiliente basada en eventos `online`/`visibilitychange`, sello SHA-256, cero `setInterval`)
  - [x] Exportación PDF de certificado `RA-...` y libro de notas CSV (`standard` / `google_classroom`)
- [x] **UI dual Estudiante / Docente:**
  - [x] `StudentPortal.tsx` (ingreso por `join_code`, unidades/tareas, estado de sincronización y verificador `RA-...`)
  - [x] `CertificationModal.tsx` (envío, comprobante oficial, estado de correo e impresión PDF)
  - [x] `TeacherDashboard.tsx` (CRUD cursos/unidades/asignaciones, libro de notas filtrable, analítica de compases débiles, verificador `RA-...` y conexión Apps Script / Demo)
  - [x] Integración dual-role en `src/App.tsx`, `CalibrationModal.tsx` (`hideTeacherControls`) y `ReportView.tsx` (`onCertifySubmission` / `hideRawExports`)
- [x] **CI/CD gratuito GitHub Pages + Windows Tauri `.exe`:**
  - [x] `scripts/build-role.mjs`, `vite.config.ts` dinámico, scripts `build:student`/`build:teacher`/`dev:student`/`dev:teacher` y resolución de `rhythm-audio-worklet.js` por `BASE_URL`
  - [x] `.github/workflows/deploy-pages.yml` (`/` Estudiante y `/docente/` Docente)
  - [x] `.github/workflows/release-desktop.yml` (`.exe` Windows Tauri v2 `--features tauri/custom-protocol` para ambos roles)
  - [x] Guía paso a paso en español `docs/DEPLOY_CLASSROOM_GUIDE.md`
- [x] Verificación final v3: `npm test` (`8/8` archivos, `60/60` tests), `npm run build:student` OK, `npm run build:teacher` OK, `cargo test` (`22/22` tests Rust OK)

## v4.0.0 Fork `fork/v4-iclg-studio` — TonalEnergy Studio & Portafolio de Micro-Apps ICLG 2027 (Completado)
- [x] Rama fork dedicada `fork/v4-iclg-studio` (manteniendo `main` `v3.0.0` intacta) y versión sincronizada `4.0.0`
- [x] Especificación maestra unificada `docs/V4_TE_ICLG_STUDIO_SPEC.md` (enfoque complementario basado en avance real, sin escala de notas chilena ni matrices sumativas)
- [x] Contratos aditivos `src/contracts/v4StudioTypes.ts` y `src/contracts/v4PortfolioTypes.ts`
- [x] Motores DSP puros: `temperament.ts`, `spectralAnalyzer.ts` (FFT `0–10 kHz` + 8 armónicos), `waveformEnvelope.ts` (legato + `R²` + corte `> 1.5 s`)
- [x] Hábitos (`practiceStreaks.ts`), FSM Pedagógica (`pedagogicalFsm.ts` + 7 comandos `/`) y Bus de Portafolio (`src/portfolio/portfolioStore.ts` con export `.json`/`.md`)
- [x] Extensiones AudioWorklet/AudioBridge + coprocesador WebAudio en `TauriAudioEngine` para paridad completa de `Estudio TE` en el `.exe`
- [x] Vistas editoriales `TonalStudioView.tsx` y `MicroAppsPortfolioView.tsx` (7 módulos integrados: TE Tuner, PulsoLab 3:2, Metalófono 25 DUA, Oído Funcional `T–SD–D`, Radar 3D `A→B`, Soundpainting/Stop-Engine, Spotting & Crítica ABP + Ética IA)
- [x] Exportador offline `scripts/export-micro-apps.mjs` (`npm run build:micro-apps` → 8 archivos HTML autónomos `00_`–`07_` en `dist-micro-apps/01_MICRO_APPS_MUSICALES/`)
- [x] Compilador de escritorio `scripts/build-exe.mjs` (`npm run build:exe` → `release-out/RhythmAcademy-v4.0.0-Portfolio-Suite-win-x64.exe`)
- [x] Suites reales `tests/v4-tonal-studio.test.ts` y `tests/v4-portfolio-microapps.test.ts`

## Toolchain Nativo (Verificado)
- [x] `Rust` (`cargo test --manifest-path src-tauri/Cargo.toml`): **22/22** tests pasando en local
