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

## v4.2.0 Integración GNU LilyPond 2.26.0 AOT & Pedagogía 2027 (Completado)
- [x] **Fase 0–1 — Fundaciones, Reglas, Glosario y Elo 7 ejes:**
  - [x] Reglas/skill LilyPond 2.26.0 actualizadas con aprendizajes verificados de Fases 2 y 3 (`.agents/rules/lilypond_svg_contracts.md`, `.agents/skills/lilypond-rhythm-engraving/SKILL.md`)
  - [x] Fix de deriva de reloj `250 ms` en Tauri, aislamiento CSS/SVG (`Verovio 14px` vs. `.score-svg-lilypond`) y paleta WCAG 2.1 AA/AAA (`≥ 4.5:1`)
  - [x] Glosario ES/EN verificado (`58/58` términos de `music-glossary.pdf`), Elo calibrado de 7 ejes ortogonales, `7° Básico` T1–T3 separados y `8° Básico` T2–T3 alineado al plan 2027 (`Sin 6/8` inicial)
- [x] **Fase 2 — Pipeline AOT, Visor y Banco Piloto:**
  - [x] Pipeline reproducible `scripts/build_lilypond_assets.py` (caché SHA-256, `ra-id-engraver` en contexto `\Score`, flags `-dbackend=svg --svg -dno-point-and-click -dwarning-as-error`, `0 textedit://`, paridad MIDI `≤ 0.001 ms`)
  - [x] Modo `--check` (`npm run score:verify`) **100 % stdlib Python** integrado en CI
  - [x] Visor `LilyPondRenderer` zero-drift sincronizado con `AudioBridge` + detección opcional de LilyPond local en `src-tauri/src/lib.rs` (cero binarios GPLv3/AGPLv3 redistribuidos en repo/Tauri; SVGs AOT libres de copyleft por *Special Font Exception* de Emmentaler)
- [x] **Fase 3 — Pedagogía 2027, Banco Completo 9 Obras y QA:**
  - [x] Controles de ensayo zero-drift: Tempo `50–125%`, bucle A–B clicable sobre SVG, Mute/Solo por voz y Gap-Click (`1+1`)
  - [x] Metalófono Virtual DUA de 25 barras (`C4–C6` / MIDI `60–84`), feedback visual WCAG en vivo, Entrenamiento sin cronómetro por defecto y escala chilena opt-in `2,0–7,0` al `60%` (`ROUND_HALF_UP`)
  - [x] Banco AOT ampliado a **9 partituras 2027 verificadas** (`01_7b_t1_lectura_1a` a `09_3m_4m_microritmo_swing`, incluyendo lead sheets modales y swing explícito `2:1`)
  - [x] QA `/browser` resuelto: limpieza automática de máscaras `?` en `Dictado → Auditoría SVG` y ajuste canónico de `RehearsalMark` / `MetronomeMark` / `ChordNames` en obra `09`
- [x] Versión del monorepo y manifiestos sincronizada en **`4.2.0`**

## v4.2.1 Hotfix de producción GitHub Pages (Completado)
- [x] Fix de inicialización de `AudioWorklet` tras `playPreviewNote` + resolución `BASE_URL` + fallback scheduler Web Audio
- [x] Conteo y metrónomo audibles; `Escuchar ejemplo` / `▶ Reproducir` / `▶ Iniciar evaluación` operativos
- [x] Fuente única de verdad ejercicio↔partitura
- [x] Integridad de la Evaluación certificada (sin `Entrenamiento: Sin cronómetro`, Wait ni Diagnóstico) con nota `2,0–7,0` al `60%`
- [x] Controles Velocidad/Bucle sin duplicados y exclusión de teclado `Espacio/J/F` vs `A–K`
- [x] Verificado contra el build de producción servido bajo `/RhythmAcademy/` (0 errores 404 y 0 errores de consola)

## v4.3.0 — Fase 4 (Completado · Tag `v4.3.0` publicado en `2f19eec`)
> Formalización oficial basada en auditoría real sobre `04884dc`, alineada al Plan Maestro 2027 y a `lilypond_rhythm_academy_master_plan.md`. Versión sincronizada en **`4.3.0`** tras cerrar los hitos automatizados de **Fase 4C**.

### Cobertura real tras Fase 4A (GNU LilyPond 2.26.0 AOT vs. Verovio / SMuFL)

| Superficie | Total | GNU LilyPond 2.26.0 AOT | Verovio / SMuFL (MusicXML) | Otros (Estudio / Micro-Apps) |
| :--- | :---: | :---: | :---: | :---: |
| **`Academia & ELO`** (`8` cursos / `34` nodos) | `34` | **`19`** (`01`–`18`, `L1_01` ×2) | **`0`** (`0%` en nodos con partitura) | `2` Estudio TE (`tuner`, `aec` → Verovio) + `13` Portafolio/Micro-Apps (`metalofono-25` ×3, `pulsolab-3-2` ×2, `oido-funcional` ×1, `radar-3d` ×2, `stop-engine` ×2, `spotting-abp` ×3) |
| **Subconjunto nodos con partitura en Academia** | `19` | **`19/19` (100%)** | **`0/19` (0%)** | — |
| **`Práctica` — Selector `Partitura & Juez`** | `23` | **`18/23` (78%)** (Banco 2027 + Curricular `L1_01`–`L_MEL_01` + Fase 5B `16`–`18`) | **`5/23` (22%)** (Golden Scores por ADR-001) | — |
| **`Evaluación / Classroom Cloud` (`LIBRARY_OPTIONS`)** | `23` | **`18/23` (78%)** | **`5/23` (22%)** (Golden Scores por ADR-001) | — |
| **Seed demo `DEMO-2026` (`asg_demo_1`, `asg_demo_2`)** | `2` | **`2/2` (100%)** (`L1_01`, `L_MEL_01`) | **`0/2` (0%)** | — |

### Subfases planificadas y verificables
- [x] **Fase 4A — Migración del catálogo prioritario Verovio → GNU LilyPond 2.26.0 AOT:**
  - [x] Corregido apilamiento (`z-index` / stacking context) de popovers en `Academia & ELO` (`E2.1` nunca queda cubierto por `E2.2`), con cierre por `Escape` y `pointerdown` externo.
  - [x] Migradas las 6 obras curriculares prioritarias (`L1_01`, `L2_01`, `L3_01`, `L4_01`, `L5_01`, `L_MEL_01`) a fuentes `.ly` AOT (`10_L1_01`–`15_L_MEL_01`) con `data-ra-id` único, `data-ra-tie-stop`, `0 textedit://`, LF puro y paridad MIDI `≤ 0.001 ms` (`15/15` en `catalog.json`, `0 compiled, 15 cached` en 2.ª corrida).
  - [x] Expuesto el banco completo de `15` obras LilyPond AOT en `LIBRARY_OPTIONS` (Estudiante y Docente / Classroom Cloud), Evaluación certificada nativa sobre `LilyPondRenderer.tsx` y seed `DEMO-2026` (`asg_demo_1` → `L1_01`, `asg_demo_2` → `L_MEL_01`).
  - [x] Conservado **Verovio WASM** únicamente para MusicXML/`.mxl` dinámicos subidos por el usuario, ejercicios AEC y Golden Scores de regresión del compilador (ADR-001).
- [x] **Fase 4B — Exportación pedagógica imprimible (`.pdf` institucional desde las mismas fuentes `.ly`) y mejoras de flujo docente:**
  - [x] Plantilla `assets/lilypond/includes/ra_print_sheet.ily` + generador CLI `scripts/build_lilypond_pdfs.py` (`npm run score:pdf`, salida en `dist-print/` ignorada por Git) generando **15/15** PDFs institucionales **Carta (US Letter)** con tipografía *Emmentaler/Feta* y tabla `Nombre/Curso/Fecha/Puntaje/Nota 2,0–7,0 (60%)` desde las mismas fuentes `.ly` (`--self-test` 100 % stdlib Python; `compute_source_hash` preserva caché `0 compiled, 15 cached` en SVGs).
  - [x] Hallazgo técnico verificado en GNU LilyPond `2.26.0`: **`-dbackend=cairo --pdf`** supera a `--pdf` (PS + Ghostscript) con salida Carta limpia, fuentes *Emmentaler* embebidas, **0** warnings, **0** dependencia de Ghostscript, **`29,2%–35,4%` menor tamaño** y **~17% más rápido** (`01`: `52,4 KB` vs. `73,9 KB`; `06`: `56,1 KB` vs. `86,9 KB`; `13`: `58,5 KB` vs. `89,3 KB`).
  - [x] Hoja imprimible Carta client-side (`src/print/institutionalPrint.ts` + `InstitutionalPrintModal.tsx`) con **`Imprimir / PDF Guía`** directo en `Partitura & Juez`, `Proyector Aula` y `Consola Docente` (`0 KB` extra en el repo).
  - [x] `Proyector Aula` actualizado (`src/lilypond/projectorHelpers.ts`): filtros por nivel (`Todos`, `7° Básico`, `8° Básico`, `I°–IV° Medio`, `Currículo Base`), modo **Pantalla completa** (`Fullscreen API`), presets de contraste/escala (`Estándar`, `Alto contraste`, `Atril grande`) y atajos de sala sin colisiones con metalófono `A–K` (`Espacio`, `R`, `M`, `G`, `L`, `F`).
  - [x] Exportación editorial unificada tamaño Carta para **`Reporte Pedagógico v2`** (`ReportView.tsx` / `buildEditorialReportHTML`: 0 `cents`/`¢` en entrada discreta, continuo en micrófono, dispersión SVG, tabla completa por compás y nota `2,0–7,0` al `60%`) y resumen docente de calificaciones (`TeacherDashboard.tsx` / `buildGradebookSummaryHTML` + vista previa Carta).
- [x] **Fase 4C — Validación automatizada de captura continua, endurecimiento Desktop Tauri y cierre `v4.3.0`:**
  - [x] `src-tauri/tauri.conf.json` endurecido con CSP estricta explícita (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `connect-src 'self' data: blob: https://script.google.com https://script.googleusercontent.com`, `object-src 'none'`, cero `'unsafe-eval'`), `bundle.active: true`, `targets: ["nsis"]`, metadatos de licencia MIT y cero `resources`/`externalBin` GPLv3/AGPLv3.
  - [x] `lilypond_detect_local` endurecido en Rust (`CREATE_NO_WINDOW` en Windows, `detect_lilypond_from_candidates`, `detect_lilypond_with_env`) y verificado localmente contra GNU LilyPond `2.26.0` (vía `LILYPOND_BIN` y escaneo automático) más puente frontend `src/lilypond/localLilyPondBridge.ts` con indicador discreto en `InstitutionalPrintModal` y `TeacherDashboard` (degradación limpia en Web).
  - [x] Cobertura automatizada de captura continua (`src-tauri` + `tests/v4-phase4c-capture-desktop.test.ts`): YIN y puerta anti-eco conectados en `MicInputHost` / `MicOnsetDetector`, `cents` continuos mostrados solo en entrada micrófono/YIN (`0` apariciones de `cents`/`¢` en teclado PC y MIDI), persistencia y compensación de calibración loopback sin romper conteo ni transporte, y `parseWebMidiMessage` + reconexión `onstatechange` en Web MIDI.
  - [x] Versión del monorepo sincronizada en **`4.3.0`** (`npm run version:check` verde en los 5 manifiestos), manteniendo **cero** binarios GPLv3/AGPLv3 en el repositorio o instalador Tauri.
  - [x] Tag anotado `v4.3.0` creado y publicado en `origin` sobre `2f19eec` para disparar `.github/workflows/release-desktop.yml`.

## v4.4.0 — Fase 5: Aula 2027 en Producción (Completado)
> Puesta en producción real de Aula 2027 sobre tres ejes verificables con commits atómicos. Versión sincronizada en **`4.4.0`**.

- [x] **Fase 5A — Classroom Cloud listo para producción + Analítica ELO por curso:**
  - [x] Auditoría y corrección de `backend/apps-script/` (`Code.gs` filtro anidado en `list_submissions`, `health` enriquecido con estado de hojas y cuota `MailApp`, verificación HMAC-SHA256 `RA-...` y CORS `text/plain`).
  - [x] Asistente de configuración de endpoint real + botón **Probar conexión / Diagnóstico en vivo** dentro de `TeacherDashboard` (`/RhythmAcademy/docente/`), manteniendo degradación limpia a `DEMO-2026`.
  - [x] Vista **Evolución ELO por curso y estudiante** (7 ejes ortogonales, tendencia histórica SVG y promedio en escala chilena `2,0–7,0` al `60%` `ROUND_HALF_UP`), exportable en CSV y en la hoja Carta editorial.
- [x] **Fase 5B — Expansión pedagógica del banco AOT 2027 (`15 → 18` obras GNU LilyPond 2.26.0):**
  - [x] `16_7b_t2_compas_6_8_progresivo`: estudio progresivo de `6/8` (pulso compuesto, negra con punto, tres corcheas y saltillo) para `7° Básico · T2`.
  - [x] `17_8b_t3_ensamble_dos_voces_melodicas`: lectura melódica a 2 voces independientes (canon/contramelodía en 3as y 6as, `Voz 1` y `Voz 2` con Mute/Solo) para `8° Básico · T3`.
  - [x] `18_3m_4m_ensamble_hibrido_cortes`: arreglo de ensamble híbrido con intro, cifrado funcional, cortes *stop* y coda para `III°–IV° Medio`.
  - [x] Enlace en `Academia & ELO` (`19/19` nodos con partitura = `18/18` obras AOT), `Proyector Aula` (`Todos 18`, `7° Básico 6`, `8° Básico 6`, `I°–IV° Medio 6`, `Currículo Base 6`) y `LIBRARY_OPTIONS` (`18/23`), más verificación PDF Carta con `npm run score:pdf:sample`.
- [x] **Fase 5C — Polish Desktop (`src-tauri/icons/` y `release-desktop.yml`) y cierre `v4.4.0`:**
  - [x] Set multi-resolución profesional y sobrio de iconos en `src-tauri/icons/` (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.ico`, `icon.icns`) sincronizado con `tauri.conf.json`.
  - [x] Endurecimiento de `.github/workflows/release-desktop.yml` (verificación de iconos y empaquetado portátil + instalador NSIS para Estudiante y Docente).
  - [x] Bump sincronizado de versión `4.3.0 → 4.4.0` y actualización de `CHANGELOG.md`.

## Toolchain Nativo (Verificado)
- [x] `Rust` (`cargo test --manifest-path src-tauri/Cargo.toml`): **31/31** tests pasando en local
