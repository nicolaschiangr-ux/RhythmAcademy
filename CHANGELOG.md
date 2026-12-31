# Changelog — RhythmAcademy

Todos los cambios notables de este proyecto se documentan aquí siguiendo [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico (SemVer)](https://semver.org/lang/es/).

## [Unreleased]
- Tag `v4.4.0` pendiente tras validación manual de despliegue de Google Apps Script en producción.

## [4.4.0] — 2026-12-31
### Agregado (Fase 5 — Aula 2027 en Producción)
- **Fase 5A — Classroom Cloud listo para producción + Analítica ELO por curso:**
  - Enriquecido `handleHealth_()` en `backend/apps-script/Code.gs` (`sheets_ready`, `missing_sheets`, `remaining_email_quota`, soporte `doPost` `health`) y corregido bug de lectura de filtro anidado `body.filter` en `doPost` `list_submissions`.
  - Añadido módulo `src/classroom/endpointDiagnostics.ts` + asistente de 3 pasos y botón **Probar conexión / Diagnóstico en vivo** en `TeacherDashboard` (`Conexión`), manteniendo degradación limpia a `DEMO-2026`.
  - Añadido motor `src/classroom/courseEloAnalytics.ts` y pestaña **`Evolución ELO`** en `TeacherDashboard` (7 ejes ortogonales sin piso inflacionario, sparkline histórico SVG, desglose por estudiante y escala chilena `2,0–7,0` al `60%` `ROUND_HALF_UP`), exportable vía `courseEloToCSV` y en el resumen Carta (`buildGradebookSummaryHTML`).
  - Añadida suite real `tests/v4-phase5a-classroom-elo.test.ts` (VM sandbox completo de Apps Script + diagnósticos + analítica ELO).
- **Fase 5B — Expansión del banco AOT 2027 (`15 → 18` obras GNU LilyPond 2.26.0):**
  - `16_7b_t2_compas_6_8_progresivo` (`7° Básico · T2`, negra con punto, tres corcheas y saltillo, `diff=0.000 ms`).
  - `17_8b_t3_ensamble_dos_voces_melodicas` (`8° Básico · T3`, canon y contramelodía en 3as/6as, `Voz 1` y `Voz 2` con Mute/Solo independiente, `diff=0.001 ms`).
  - `18_3m_4m_ensamble_hibrido_cortes` (`III°–IV° Medio`, intro, cifrado funcional, cortes *stop* `bVII`/`IV` y coda, `diff=0.001 ms`).
  - Corregido el filtro `Currículo Base` en `src/lilypond/projectorHelpers.ts` (`Todos 18`, `7° Básico 6`, `8° Básico 6`, `I°–IV° Medio 6`, `Currículo Base 6`), enlazadas las 3 nuevas obras en `Academia & ELO` (`34` nodos, `19/19` nodos con partitura = `18/18` AOT) y verificada generación PDF Carta con `-dbackend=cairo --pdf`.
- **Fase 5C — Polish Desktop (`src-tauri/icons/` y `release-desktop.yml`) y cierre `v4.4.0`:**
  - Generador `scripts/generate_desktop_icons.py` y nuevo set multi-resolución editorial en `src-tauri/icons/` (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.ico`, `icon.icns`) sincronizado en `src-tauri/tauri.conf.json`.
  - Endurecido `.github/workflows/release-desktop.yml` con verificación de iconos y empaquetado portátil `.exe` + instalador Windows NSIS (`*-setup-win-x64.exe`) para Estudiante y Docente.
  - Versión del monorepo y manifiestos sincronizada en **`4.4.0`**.

## [4.3.0] — 2026-12-30
### Agregado (Fase 4C — Endurecimiento Desktop Tauri, Captura Continua y Cierre `v4.3.0`)
- **Endurecimiento de `src-tauri/tauri.conf.json` y empaquetado Windows NSIS:**
  - CSP estricta explícita (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `connect-src 'self' data: blob: https://script.google.com https://script.googleusercontent.com`, `object-src 'none'`, sin `'unsafe-eval'`) compatible con AudioWorklet, SVGs LilyPond AOT, Verovio WASM, impresión Carta y Classroom Cloud.
  - `bundle.active: true`, `targets: ["nsis"]`, iconos, metadatos `MIT` y cero `bundle.resources` / `bundle.externalBin` GPLv3/AGPLv3.
- **Detección local opcional `lilypond_detect_local` y diagnóstico discreto en UI (`src-tauri/src/lib.rs`, `src/lilypond/localLilyPondBridge.ts`):**
  - `probe_lilypond_version` con `CREATE_NO_WINDOW` (`0x0800_0000`) en Windows y helpers testeables `detect_lilypond_from_candidates` / `detect_lilypond_with_env`, verificados en local contra **GNU LilyPond 2.26.0** tanto vía `LILYPOND_BIN` como por escaneo automático.
  - Indicador discreto de estado (y degradación limpia `Modo Web AOT`) en `InstitutionalPrintModal` y la pestaña `Conexión` de `TeacherDashboard`, además de contrato IPC #23 en `src-tauri/IPC_CONTRACT.md`.
- **Pipeline nativo de micrófono/YIN, puerta anti-eco y Web MIDI (`src-tauri/src/input/mic_onset.rs`, `src-tauri/src/audio/clock.rs`, `src/engine/AudioBridge.ts`):**
  - Integrada detección YIN en `MicOnsetDetector` y `SharedMicDspControls` (modo melódico + compuerta anti-eco por `samples_played`) dentro de `MicInputHost`.
  - Extraído `parseWebMidiMessage` (`noteon` con velocidad `0` tratado como `noteoff`, filtro de mensajes no-nota) y reconexión automática limpia mediante `midiAccess.onstatechange` en `WebAudioEngine`.
- **Tests de captura continua y Desktop (`tests/v4-phase4c-capture-desktop.test.ts` + tests Rust):**
  - Cobertura automatizada de `cents` continuos (visibles en `ReportView` y hoja Carta solo en micrófono/YIN, `0` apariciones de `cents`/`¢` en teclado PC y MIDI), persistencia y compensación de calibración loopback sin romper conteo ni transporte, Web MIDI hot-plug, CSP estricta y puente `localLilyPondBridge` (**21/21** archivos Vitest, **123/123** tests; **31/31** tests Rust).

### Agregado (Fase 4B — Exportación Editorial Carta y `Proyector Aula`)
- **Generador CLI local de guías `.pdf` institucionales Carta (`assets/lilypond/includes/ra_print_sheet.ily`, `scripts/build_lilypond_pdfs.py`, `npm run score:pdf`):**
  - Compila las **15** fuentes `.ly` existentes a PDF tamaño **Carta (US Letter)** en `dist-print/` (ignorado por Git) con encabezado institucional configurable, recuadro `1 pt` de `Nombre / Curso / Fecha / Nivel / Puntaje / Nota (2,0–7,0 · 60%)` y pie editorial con numeración.
  - Benchmark verificado en LilyPond `2.26.0` (`npm run score:pdf:sample`): **`-dbackend=cairo --pdf`** seleccionado por defecto frente a `--pdf` (PS + Ghostscript) por eliminar la dependencia de Ghostscript, embeber *Emmentaler/Feta*, reducir el peso **`29,2%–35,4%`** (`52–59 KB` vs. `74–89 KB`) y compilar ~17% más rápido.
  - `compute_source_hash` en `scripts/build_lilypond_assets.py` excluye `ra_print_sheet.ily` preservando intacto el caché SHA-256 de las `15/15` obras SVG/MIDI (`0 compiled, 15 cached`).
- **Hoja imprimible Carta client-side (`src/print/institutionalPrint.ts`, `src/components/InstitutionalPrintModal.tsx`):**
  - Vista previa y botón **`Imprimir / PDF Guía`** directo en `Partitura & Juez` (`LilyPondRenderer`), `Proyector Aula` y `Consola Docente` (`TeacherDashboard`), reutilizando los SVG vectoriales *Emmentaler/Feta* ya empaquetados (`0 KB` extra en Git) con sanitización estricta de campos/SVG y reglas `@page { size: letter; margin: 14mm; }`.
- **Flujo docente mejorado en `Proyector Aula` (`src/lilypond/projectorHelpers.ts`, `src/App.tsx`, `src/styles.css`):**
  - Filtros por nivel sobre las `15` obras AOT (`Todos`, `7° Básico`, `8° Básico`, `I°–IV° Medio`, `Currículo Base`), **Pantalla completa** real (`Fullscreen API`), presets visuales de sala (`Estándar`, `Alto contraste`, `Atril grande`) y atajos documentados sin colisión con el metalófono `A–K` (`Espacio`, `R`, `M`, `G`, `L`, `F`).
- **Exportación editorial unificada en `Reporte Pedagógico v2` y `Libro de Notas` (`src/classroom/exporters.ts`, `ReportView.tsx`, `TeacherDashboard.tsx`):**
  - `buildEditorialReportHTML` migrado a formato Carta con rigor académico unificado (escala chilena `2,0–7,0` al `60%`, 0 `cents`/`¢` en entrada discreta, `¢` continuo en micrófono, dispersión SVG WCAG, desglose de voces y tabla completa por compás).
  - Añadidos `buildGradebookSummaryHTML`, **`Imprimir / PDF Resumen`** y **`Vista previa Carta`** en `TeacherDashboard` (`/RhythmAcademy/docente/`).
- **Tests:** nueva suite `tests/v4-phase4b-print-projector.test.ts` cubriendo filtros, colisiones de atajos, sanitización SVG/HTML, salida Carta de reportes y `--self-test` stdlib del generador PDF CLI.

### Agregado (Fase 4A — sin bump de versión, se mantiene `4.2.1` hasta Fase 4C)
- **Migración curricular AOT `9 → 15` obras GNU LilyPond 2.26.0 (`assets/lilypond/`):**
  - Creadas las 6 fuentes `.ly` fieles al contenido musical exacto: `10_L1_01_pulso_negras_corcheas`, `11_L2_01_sincopa_ligaduras_dc`, `12_L3_01_dinamicas_articulaciones`, `13_L4_01_polirritmia_dos_manos`, `14_L5_01_metricas_irregulares` y `15_L_MEL_01_solfeo_do_mayor`.
  - Ampliado `ra-id-engraver` (`assets/lilypond/includes/ra_sync_engraver.ily`) con detección `tie-interface` (`data-ra-tie-stop="true"`) y soporte `unroll_measures` en `scripts/build_lilypond_assets.py` (manteniendo `--check` **100 % stdlib Python**), logrando `0` warnings, `0 textedit://`, LF puro y paridad MIDI `≤ 0.001 ms` en las `15/15` obras (`0 compiled, 15 cached` en 2.ª corrida).
  - Enlazadas las 6 nuevas obras en `Academia & ELO` (`src/gamification/eloAcademyStore.ts`), alcanzando **`16/16` (100%)** cobertura GNU LilyPond 2.26.0 AOT en nodos con partitura.
- **Integración en `LIBRARY_OPTIONS`, Evaluación certificada y Classroom Cloud:**
  - Expuesto el banco completo de `15` obras LilyPond AOT + `5` Golden Scores Verovio (ADR-001) en `LIBRARY_OPTIONS`, selector `Partitura & Juez`, `RhythmPackModal` y `TeacherDashboard`.
  - Añadidos `findLilyPondScoreByPackItem` y `buildClassroomLibraryOptions` (`src/lilypond/activeExercise.ts`) para rendir evaluaciones certificadas nativamente sobre `LilyPondRenderer.tsx` (manteniendo bloqueados `Sin cronómetro`, `Paso a paso / Wait` y `Diagnóstico / Dictado`).
  - Actualizado el seed `DEMO-2026` (`asg_demo_1` → `lp:10_L1_01_pulso_negras_corcheas`, `asg_demo_2` → `lp:15_L_MEL_01_solfeo_do_mayor`) con migración automática de seeds legacy no editados.
- **Soporte de `D.C. al Fine` y ligaduras en `LilyPondRenderer.tsx` / `lilypondCatalog.ts`:** desenrollado fiel en `ScoreIR v1.1` con fusión `tie_merged`, `tied_xml_ids` y cursor continuo en ambas pasadas.
- **Tests:** ampliadas `v4-lilypond-aot-integrity.test.ts`, `v4-lilypond-catalog-sync.test.ts`, `v4-pedagogy-elo-2027.test.ts` y `v4-report-academic-rigor.test.ts` para validar las `15/15` obras, `16/16` cobertura de Academia, `LIBRARY_OPTIONS`, evaluación certificada sobre LilyPond AOT y regresión CSS/JSX de popovers.

### Corregido (Fase 4A)
- **Solapamiento de popovers en `Academia & ELO` (`AcademyPathView.tsx`, `src/styles.css`):** elevado el `z-index` / stacking context en `.course-path-card.has-open-popover` (`40`), `.path-node-slot.is-expanded` (`30`) y `.node-popover-card` (`50`) con alineación lateral adaptativa y cierre por `Escape` / `pointerdown` externo, evitando que `E2.2` cubra el botón `Iniciar Misión →` de `E2.1`.

## [4.2.1] — 2026-12-30
### Corregido
- **Motor de audio, `AudioWorklet` y transporte en producción GitHub Pages (`src/engine/AudioBridge.ts`, `public/rhythm-audio-worklet.js`):**
  - Desacoplada la creación de `AudioContext` en `playPreviewNote()` de la inicialización del `AudioWorklet` (antes, tocar el metalófono primero creaba `this.ctx` sin `workletNode`, haciendo que `init()` omitiera `addModule()` y lanzara `AudioWorklet no inicializado` al pulsar `Escuchar ejemplo`, `▶ Reproducir` o `▶ Iniciar evaluación`).
  - Añadido resolvedor robusto `resolvePublicAssetUrl()` para `BASE_URL` (`/RhythmAcademy/`, `/RhythmAcademy/docente/`, `/`, `./` incluso sin barra final) y fallback automático seguro a un scheduler Web Audio de alta precisión (`requestAnimationFrame` + `AudioContext.currentTime`, cero `setInterval`) si `AudioWorklet` no puede inicializarse.
  - Garantizado `audioContext.resume()` en gesto del usuario, margen de seguridad `currentFrame + 128` en el worklet para no omitir el pulso 0 del conteo, conteo previo audible cuando no está en `Sin conteo` y conteo analítico en `getClockSnapshot()`.
- **Fuente única de verdad del ejercicio activo (`src/lilypond/activeExercise.ts`, `src/App.tsx`, `src/lilypond/LilyPondRenderer.tsx`):**
  - Unificado el estado de carga de partituras (`loadCompiledScore` + `createLilyPondExercise` / `createMusicXmlExercise`) para limpiar siempre `activeLilyPondScore` al cargar ejercicios MusicXML (asignaciones de aula `L1-01`/`L-MEL-01`, packs, archivos locales o ejercicios AEC), eliminando el choque visual entre cabecera y visor LilyPond.
  - Sincronizado `Modo` (`A Tempo` vs. `Paso a paso / Wait`) con `Entrenamiento: Sin cronómetro` para que `A Tempo` no se congele silenciosamente en modo espera con conteo y metrónomo silenciados.
- **Integridad de Evaluación certificada, deduplicación de controles y colisión de teclado (`src/App.tsx`, `src/lilypond/LilyPondRenderer.tsx`, `src/lilypond/VirtualMetallophone25.tsx`):**
  - En Evaluación certificada (`role_mode === 'assessment'`), se desactivan y ocultan `Entrenamiento: Sin cronómetro`, `Paso a paso (Wait)`, `Diagnóstico / Dictado` y ayudas de ensayo; el estudiante inicia con conteo real, completa el ejercicio y recibe reporte con calificación `2,0–7,0` al `60%` y comprobante HMAC-SHA256 `RA-...`.
  - Unificados los controles duplicados de Velocidad/Tempo y Bucle A–B en pantalla (mostrando controles inline en `LilyPondRenderer` solo cuando la barra superior está colapsada en Proyector Aula).
  - Resuelta la colisión de atajos entre `Espacio / J / F` (ritmo) y `A–K` (metalófono cromático de 25 placas, ahora disponible tanto en partituras LilyPond como MusicXML/Verovio) con exclusión mutua en `keydown`/`keyup` e indicador claro en cabecera y pie de página.
- **Revisión post-deploy (verificación en build de producción `/RhythmAcademy/`):**
  - Eliminado el conteo fantasma en modo `Sin conteo` exigiendo `hasCountIn && rawElapsedRealMs < 0` en `getClockSnapshot()` (Web y Tauri).
  - En Wait Mode con fallback scheduler, el guard de pausa se movió antes del drenaje de pulsos y se purgan `fallbackPendingBeats` y la ganancia para evitar clics residuales en pausa.
  - Prevenido el scroll/disparo accidental de botones con `Espacio` durante reproducción melódica cuando los atajos de ritmo están deshabilitados.
  - Añadido modo `melodic_pointer` en `resolveKeyboardBindingMode` para que ejercicios melódicos sin teclado de metalófono no caigan en modo rítmico perdiendo la evaluación de altura.
  - Capturado `wasRef = isReferenceRef.current` antes de limpiar el flag en `handleStop` y limpiados `waitGroupsRef`/`waitJudgmentsRef` y el estado de barras activas al iniciar/detener.
  - Sincronizado el resaltado del metalófono virtual para partituras Verovio melódicas (`lastVerovioActiveMidiSigRef`).
  - Restringida la barra inline y `Mute Bars` en `LilyPondRenderer` a `showInlineRehearsalControls` para eliminar controles duplicados.
- **Tests de regresión (`tests/v4-hotfix-production-regression.test.ts`):** cobertura para resolución de rutas `BASE_URL`, resiliencia `playPreviewNote` + fallback scheduler, ausencia de conteo fantasma con `Sin conteo`, coherencia ejercicio↔partitura, integridad de evaluación, exclusividad de teclado (incluyendo `melodic_pointer`) y guardas Wait/stop.

## [4.2.0] — 2026-12-30
### Agregado
- **Integración GNU LilyPond 2.26.0 AOT — Fases 0–3 (`scripts/build_lilypond_assets.py`, `assets/lilypond/`):**
  - Pipeline reproducible con caché incremental SHA-256, `ra-id-engraver` instalado en contexto `\Score`, flags estrictos `-dbackend=svg --svg -dno-point-and-click -dwarning-as-error`, `0` enlaces `textedit://`, paridad MIDI verificada `≤ 0.001 ms` (`\new ChordNames` solo en `\layout`) y verificación CI `--check` (`npm run score:verify`) **100 % stdlib Python** (importación perezosa de `mido`).
  - **Banco curricular 2027 completo de 9 partituras AOT** (`01_7b_t1_lectura_1a` a `09_3m_4m_microritmo_swing`, `7° Básico` → `IV° Medio`): lectura 1a, contraste pentatónico `2/4` ↔ `6/8`, polirritmia `3:2` ABA, diatónica/síncopa (`Sin 6/8`), tríadas con 2ª voz, chart funcional `T–SD–D` con corte `STOP!`, lead sheet modal dórico/mixolidio, contraste estructural `A→B` con intercambio modal (`bVII`/`iv`) y estudio comparativo cuantización estricta vs. swing explícito `2:1` (`\tuplet 3/2`), cableadas a la Academia Gamificada y al Proyector Aula.
  - **Visor `LilyPondRenderer` zero-drift (`src/lilypond/LilyPondRenderer.tsx`, `src/lilypond/lilypondCatalog.ts`):** sincronización `AudioBridge` sin deriva (`50–125%`), bucle A–B clicable sobre SVG, Mute/Solo por voz, Gap-Click (`1+1`), Modo Atril Limpio y panel Diagnóstico / Dictado sobre DOM sin recompilar `.ly`.
  - **Pedagogía 2027, Metalófono DUA y Evaluación:** Metalófono Virtual cromático de 25 barras (`C4–C6` / MIDI `60–84`), feedback visual soberbio WCAG 2.1 AA/AAA (`≥ 4.5:1`) aislado de las reglas Verovio `14px`, Elo calibrado de 7 ejes ortogonales, glosario musical ES/EN verificado (`58/58` términos de `music-glossary.pdf`), Entrenamiento sin cronómetro por defecto y escala chilena opt-in `2,0–7,0` al `60%` (`ROUND_HALF_UP`).
  - **Decisión legal GPLv3 / AGPLv3 y Tauri:** cero redistribución de binarios `lilypond.exe`, `ghostscript` ni bibliotecas GPLv3/AGPLv3 dentro del repositorio ni del paquete Tauri (los SVG/MIDI/JSON AOT generados están libres de copyleft gracias a la *Special Font Exception* de Emmentaler). Detección opcional de instalación local en `src-tauri/src/lib.rs` y test automatizado de higiene de licencias (`tests/v4-lilypond-aot-integrity.test.ts`).
  - **Reglas y skill de ingeniería actualizadas:** `.agents/rules/lilypond_svg_contracts.md` y `.agents/skills/lilypond-rhythm-engraving/SKILL.md` con aprendizajes verificados de Fases 2 y 3.
  - **CI actualizado:** `.github/workflows/ci.yml` ejecuta `npm run score:verify` sin requerir `lilypond.exe` ni `mido`.

### Corregido
- **Transición `Dictado → Auditoría SVG` (`src/lilypond/LilyPondRenderer.tsx`, `src/lilypond/lilypondCatalog.ts`):** limpia u oculta automáticamente las máscaras `?` activas y remueve `data-ra-masked` al cambiar de modo sin requerir clic previo en `Revelar todo` (cubierto con test unitario).
- **Espaciado canónico en obra `09` (`assets/lilypond/sources/09_3m_4m_microritmo_swing.ly`):** ajuste de `RehearsalMark.padding`/`outside-staff-padding`, `MetronomeMark.padding`/`outside-staff-padding` y `ChordNames` `VerticalAxisGroup.nonstaff-relatedstaff-spacing.padding` para separar claramente el cuadro `A` (y `B`) respecto a `♩ = 108` y `CΔ7`.
- **Estabilidad de `LilyPondRenderer`:** aislamiento del `useEffect` de reseteo por partitura estrictamente en `[entry.id]` para evitar bucles de re-renderizado.

## [4.1.0] — 2026-12-29
### Agregado
- **Academia Gamificada estilo Duolingo + ELO Musical (`src/components/gamification/AcademyPathView.tsx`, `src/gamification/eloAcademyStore.ts`, `src/contracts/v4GamificationTypes.ts`):**
  - Vista de entrada unificada con **6 Cursos Guiados (24 nodos de misión en camino serpenteante)** cubriendo `7° Básico` → `IV° Medio` y `Núcleo TE`.
  - Sistema real de **ELO Musical** (Global + 5 ejes de dominio: Ritmo, Afinación, Oído, Espacio 3D, Creación) con **6 Ligas** (`Bronce Acústico` a `Maestro Concertista`), Radar Pentagonal SVG, Sparkline de historial, coronas (`0..3`), XP/Nivel, Racha con **Escudos (`Streak Freeze`)**, calendario semanal y **Bóveda de 18 Logros** con porcentaje exacto (`0–100%`).
- **Iconografía vectorial inspirada en TonalEnergy (`src/components/icons/TeIcons.tsx`):** 16 iconos SVG minimalistas propios (`TargetWheel`, `DailyRings`, `TuningDomes`, `MetronomePlus`, `PitchPipe`, `StaffPencil`, `StringPegs`, `SpectralPeak`, `HarmonicBars`, `EloCrest`, etc.).
- **Estudio TE ampliado (`src/components/studio/TonalStudioView.tsx`, `src/studio/aecGenerator.ts`):**
  - **Rueda Cromática Radial de 12 segmentos** en el Target Wheel Tuner.
  - **TE String Tuner (`Cuerdas TE`)** para Violín, Viola, Violonchelo, Contrabajo y Guitarra DUA con referencia audible.
  - **Auto Exercise Creator (`AEC`)** exportando MusicXML 4.0 real (Escalas con *Galamian Turn*, Intervalos con *2x Root* / *Return to Root* y *Lip Slurs*) listo para abrirse en `Partitura & Juez` (Verovio WASM).
- **Ingeniería Sonora "Ear-Candy" & Fondo Sónico Reactivo:**
  - `src/engine/earCandy.ts`: síntesis procedural audiófila Web Audio (marimba-celesta FM, campanas en **Temperamento Justo**, micro-reflexiones estéreo velvet y compresor suave) con modos `studio`/`subtle`/`off` y *auto-ducking* automático en captura de micrófono.
  - `src/components/sonic/SonicReactiveBackdrop.tsx`: `<canvas>` minimalista a 60 fps (`requestAnimationFrame`) con ondas estacionarias y anillos acústicos reactivos al micrófono, pulso de metrónomo y sonidos de UI.
- **Pruebas:** suite real `tests/v4-gamification-earcandy-aec.test.ts` (ELO, 18 logros, compilación MusicXML real del AEC y frecuencias puras de Ear-Candy).

## [4.0.0] — 2026-12-29
### Agregado
- **Rama fork dedicada `fork/v4-iclg-studio`** (respaldo inmutable `main` en `v3.0.0`).
- **Núcleo TonalEnergy Studio (Ola 1):**
  - Contratos aditivos `src/contracts/v4StudioTypes.ts` compatibles con los handles `@current_pitch`, `@harmonic_partials`, `@practice_streak`, `@metronome_preset` y `@audio_buffer`.
  - Motor de temperamentos y notación (`src/engine/dsp/temperament.ts`): Igual, Justo (`P5 +2.0c`, `M3 -14.0c`, `m3 +16.0c`), Cuerdas Orquestales (`5as` puras encadenadas desde `A`), Custom, calibración `A4`, transposición instrumental (`Concierto`, `Si♭`, `Mi♭`, `Fa`, `Metalófono DUA`), Inglés/Solfeo Fijo/Solfeo Movible/Germánico, `detectTriadKeyCenter` (fundamental, 1ª y 2ª inversión) y `DampedPitchTracker` gobernado por `audioTimeSec`.
  - Analizador espectral FFT Radix-2 Cooley-Tukey (`src/engine/dsp/spectralAnalyzer.ts`): `0–10,000 Hz`, interpolación parabólica de los primeros 8 parciales armónicos (`dB` y `cents_offset`), criterio de dominancia del 1er parcial (vientos sinfónicos), `Tone Meter` calibrable y `Freeze` comparativo A/B.
  - Envolvente y legato (`src/engine/dsp/waveformEnvelope.ts`): buffer circular `20 ms – 60 s`, linealidad dinámica `R²`, conteo de gaps de legato (`35–1500 ms`) y segmentación de `Timed Events` por silencio `> 1.5 s`.
  - Hábitos y actividad (`src/studio/practiceStreaks.ts`): racha `Current`/`Best`, 5 Anillos Concéntricos Diarios (Práctica, Metrónomo, Grabador, Análisis, Sonidos TE), estado `line_smile`/`open_big_smile`, `Chromatic Tile Grid`, `Vertical Pitch List` ordenable y `PracticeCountdownTimer` por `audioTimeSec`.
  - FSM Pedagógica Orchestrator Neon (`src/studio/pedagogicalFsm.ts`): transiciones `DIAGNOSTIC_STATE → REMEDIATION_STATE → EVALUATION_STATE → LOGGING_STATE` y ejecutor de los 7 comandos `/`.
  - Extensiones retrocompatibles en `public/rhythm-audio-worklet.js` y `src/engine/AudioBridge.ts`: Drones/Auto Reference Notes (hasta 3 intervalos), streaming espectral `analysis-window` y `Bluetooth Keep-Alive` (`-78 dBFS`).
  - Vista editorial `src/components/studio/TonalStudioView.tsx` integrada en `src/App.tsx`.
- **Portafolio Profesional Convergente de Micro-Apps (`Portfolio Hub v4`):**
  - Enfoque complementario basado en el avance real en la app (sin escala chilena de notas ni matrices sumativas individuales).
  - Contratos y almacén unificado (`src/contracts/v4PortfolioTypes.ts`, `src/portfolio/portfolioStore.ts`) compartiendo `localStorage['rhythm_academy_portfolio_v4']`, exportación/importación `.json` y dossier `.md`.
  - Vista integrada `src/components/portfolio/MicroAppsPortfolioView.tsx` con los 7 módulos (TE Tuner, PulsoLab 3:2/Gap-Click, Metalófono 25 DUA, Oído Funcional `T–SD–D` & Charts, Radar 3D `4 Stems A→B`, Soundpainting/Stop-Engine, Spotting & Crítica ABP + Ética IA).
  - Coprocesador WebAudio en `TauriAudioEngine` (`src/engine/AudioBridge.ts`) para paridad total de afinación, espectro y drones dentro del ejecutable `.exe`.
  - Compilador de escritorio `scripts/build-exe.mjs` (`npm run build:exe`).
- **Exportador Offline ICLG 2027 (`scripts/export-micro-apps.mjs`, `npm run build:micro-apps`):** genera el launcher `00_Portafolio_Musical_ICLG_Launcher.html` + las 7 Micro-Apps HTML5/JS/WebAudio 100% autónomas en `dist-micro-apps/01_MICRO_APPS_MUSICALES/` sin CDN externos ni `setInterval`.
- **Documentación y tests:** `docs/V4_TE_ICLG_STUDIO_SPEC.md`, `tests/v4-tonal-studio.test.ts` y `tests/v4-portfolio-microapps.test.ts`.

## [3.0.0] — 2026-12-29
### Agregado
- **Classroom Cloud (esquema relacional v3):** 6 entidades normalizadas (`Courses`, `Units`, `Assignments`, `Students`, `Submissions`, `AuditLog`) congeladas en `docs/CLASSROOM_CLOUD_SPEC.md` y `src/contracts/classroomTypes.ts`.
- **Backend gratuito Google Apps Script (`backend/apps-script/`):** `setupDatabase()` en 1 clic, firma `HMAC-SHA256`, código verificable `RA-YYYY-XXXX-XXXX`, correo verificador HTML vía `MailApp`, idempotencia por `client_submission_uuid`, control de `max_attempts` y `due_at_iso`, bloqueo de concurrencia con `LockService` y analítica docente.
- **Capa cliente desacoplada (`src/classroom/`):** interfaz `IClassroomBackend` con `AppsScriptBackend` y `LocalMockBackend` (`DEMO-2026`), criptografía Web Crypto con paridad byte-a-byte con Apps Script, y cola offline `syncQueue.ts` basada en eventos `online`/`visibilitychange` (cero `setInterval`).
- **Arquitectura dual Estudiante / Docente (`VITE_APP_ROLE`):** `StudentPortal`, `CertificationModal`, `TeacherDashboard`, control de permisos por rol (`roleConfig.ts`), certificado imprimible PDF y exportación CSV para Excel / Google Classroom.
- **CI/CD y gestión de versiones:**
  - `scripts/version-sync.mjs` (`version:check`, `version:bump`) sincronizando TypeScript, workspaces y Tauri/Rust.
  - Workflows de GitHub Actions: `ci.yml`, `deploy-pages.yml` (`/` Estudiante y `/docente/` Docente) y `release-desktop.yml` (`.exe` Windows Tauri v2 con guardia de coincidencia tag/versión).
  - `.gitattributes`, `.env.example`, plantilla de Pull Request y guía de flujo remoto `docs/GIT_WORKFLOW_AND_RELEASES.md`.
- **Pruebas:** suite v3 (`tests/v3-classroom-cloud.test.ts`), verificación de sincronización de versiones y suite nativa Rust (`22/22` tests).

### Cambiado
- Resolución dinámica de `rhythm-audio-worklet.js` usando `import.meta.env.BASE_URL` para compatibilidad con subrutas de GitHub Pages.
- Rama principal unificada en `main` y versión del monorepo unificada en `3.0.0` (incluyendo `packages/*`, `src-tauri/tauri.conf.json` y `src-tauri/Cargo.toml`).

## [2.1.0] — 2026-12-27
### Agregado
- Mejoras de motor de audio Web AudioWorklet / Tauri, zoom editorial en `VerovioRenderer`, iconos y esquemas ACL/capabilities de Tauri v2.

## [2.0.0] — 2026-12-26
### Agregado
- Calibración acústica **Loopback** por correlación cruzada y calibración humana **Solo Oído** con guardia **MAD/IQR/SD (`18 ms`)** y candado docente por PIN.
- Precisión Centrada, errores estructurales y diagnóstico pedagógico en `JudgeReport v2`.
- Navegación `D.C.` / `D.S.` / `Segno` / `Coda`, síntesis de referencia *"Escuchar ejemplo"*, subdivisión audible, *Mute Bars*, *Wait Mode*, modo 2 manos (`F` / `J`), modo Classroom Proyector, `.rhythmpack v1.0` y banco curricular de 6 obras.
- Detector de pitch **YIN** en vivo (TS + AudioWorklet + Rust) y evaluación conjunta altura + ritmo.

## [1.0.0] — 2026-12-25
### Agregado
- Compilador MusicXML/MXL racional exacto (`@rhythm-academy/score-compiler`), juez en vivo (`@rhythm-academy/judge-core`), motor de audio dual (Web AudioWorklet + Rust/Tauri v2), renderizador Verovio WASM y 5 Golden Scores.
