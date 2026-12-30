# RhythmAcademy v4.0.0 — Especificación Maestra Unificada (TonalEnergy Studio + Plan Maestro ICLG 2027)

## 1. Propósito y Estrategia de Fork
- **Rama dedicada:** `fork/v4-iclg-studio` (derivada de `main` `v3.0.0`, manteniendo `main` intacta como respaldo estable).
- **Objetivo:** Evolucionar RhythmAcademy hacia una suite pedagógica integral que integra:
  1. El motor de lectura rítmica/melódica de precisión exacta (`ScoreIR v1.1` + Verovio WASM + `judge-core`).
  2. La capa de aula y certificación verificable (`Classroom Cloud v3` con HMAC-SHA256 y Google Apps Script).
  3. El **Núcleo TonalEnergy Studio (Ola 1 — v4.0.0)**: afinador cromático `±0.1 cent`, temperamentos (`Equal`, `Just`, `OrchestralStrings`, `Custom`), drones/Auto Reference Notes, espectrómetro FFT `0–10,000 Hz`, serie de energía armónica (8 parciales), Waveform + Plot Pitch con gaps de legato y linealidad dinámica `R²`, hábitos diarios (`Streaks & 5 Rings`), `Activity Page` con `Timed Events` (`> 1.5 s` silencio) y **FSM Pedagógica Orchestrator Neon**.
  4. El exportador autónomo de **Micro-Apps HTML5/JS/WebAudio 100% offline** (`npm run build:micro-apps` → `dist-micro-apps/01_MICRO_APPS_MUSICALES/`), listo para copiarse al repositorio oficial `01_MICRO_APPS_MUSICALES/` del Plan Maestro ICLG 2027.

---

## 2. Principios de Ingeniería Inviolables
1. **Reloj de hardware exclusivo:** Cero `setInterval` o acumulación de `deltaTime` en tiempo musical, suavizado exponencial (*damping*), `Practice Timer`, segmentación de silencios `> 1.5 s` o ventanas `> 2.0 s` de la FSM. Todo deriva de `audioTimeSec` (`AudioContext.currentTime` / `currentFrame / sampleRate`).
2. **Retrocompatibilidad total:** `docs/score_ir_schema.json` (`ScoreIR v1.1`) y `src/contracts/classroomTypes.ts` (`v3`) permanecen intactos; `src/contracts/v4StudioTypes.ts` es estrictamente aditivo.
3. **Estética editorial minimalista:** Alto contraste blanco/negro (`#ffffff` / `#111111`), tipografía serif (`Georgia`) + sans geométrica (`Inter` con `tabular-nums`) y colores semánticos de precisión (`#15803d` verde in-tune, `#b45309` ámbar bemol, `#b91c1c` rojo fuera de rango/grabador, `#6d28d9` púrpura análisis/sostenido, `#1d4ed8` azul metrónomo, `#0284c7` azul claro sonidos TE, `#ca8a04` amarillo tiempo de práctica).

---

## 3. Arquitectura Funcional TonalEnergy Studio (Ola 1 — Implementada en v4.0.0)

| Módulo TE | Implementación en RhythmAcademy v4 | Contrato / Archivo |
| :--- | :--- | :--- |
| **1. Streaks & 5 Daily Goal Rings** | `current_streak_days`, `best_streak_days`, `Today vs Yesterday`, preferencia de apertura (`every_launch`/`once_a_day`/`once_a_week`/`never`), 5 anillos concéntricos (Amarillo Práctica, Azul Metrónomo, Rojo Grabador/Tomas, Púrpura Análisis, Azul Claro Sonidos TE) y emblema central (`line_smile` → `open_big_smile`). | `src/studio/practiceStreaks.ts` |
| **1.2 Activity Page & Timed Events** | Barras `All Active Performance`, `This Session Active Performance` y `Timed Event` (segmentación automática por silencio `> 1.5 s`), `Chromatic Tile Grid`, `Vertical Pitch List` (ordenación por nota, afinación % y tiempo + `hideVeryShortNotes < 0.25 s`) y `Practice Timer` regresivo por `audioTimeSec`. | `src/studio/practiceStreaks.ts` |
| **2. Target/Bar Tuner & Cent Display** | Visualización dual `Target Tuner` SVG concéntrico (emblema verde expansivo por estabilidad + púrpura fuera de rango + arcos sharp/flat) y `Bar Tuner`, resolución `±0.1 cent`, `Volume Meter`, `Tone Meter` calibrable (brillo armónicos 1–6 vs sobretonos + consistencia tímbrica), `noteStartCents` e intervalo previo. | `src/engine/dsp/temperament.ts`, `src/components/studio/TonalStudioView.tsx` |
| **2.2 Mode, Range & Damping** | `Wind`/`Strings`/`Voice`; `Wide` (`±20c`), `Medium` (`±10c`), `Fine` (`±5c`), `Ultra-Fine` (`±2c`); `Slow` (`0.45s`), `Normal` (`0.18s`), `Fast` (`0.06s`) exponencial sobre `dt` del reloj de audio. | `src/engine/dsp/temperament.ts` |
| **2.3–2.4 Temperamentos, A4 y Cuerdas** | `Equal`, `Just` (`P5 +2.0c`, `M3 -14.0c`, `m3 +16.0c`), `OrchestralStrings` (quintas puras encadenadas desde `A` en cuerdas al aire; igual en pisadas), `Custom` (12 offsets), `A4` configurable (`415–466 Hz`), transposición (`Concierto`, `Bb`, `Eb`, `F`, `Metalófono DUA`) y `detectTriadKeyCenter` (fundamental, 1ª y 2ª inversión). | `src/engine/dsp/temperament.ts` |
| **2.5 Drones & Auto Reference Notes** | Hasta 3 frecuencias armónicas simultáneas con envolvente anti-click de coseno en `AudioWorklet`, seguimiento automático opcional del micrófono e inyección `Bluetooth Keep-Alive` (`-78 dBFS` LCG). | `public/rhythm-audio-worklet.js`, `src/engine/AudioBridge.ts` |
| **5.1 Waveform & Plot Pitch** | Buffer circular `20 ms – 60 s`, envolvente azul, trazado de entonación (`verde`/`ámbar-púrpura`/`rojo`), detección de gaps de legato (`35–1500 ms`), coeficiente `R²` de linealidad dinámica triangular y `Freeze`. | `src/engine/dsp/waveformEnvelope.ts` |
| **5.2–5.3 Espectro `0–10 kHz` & 8 Armónicos** | FFT Radix-2 Cooley-Tukey con ventana Hann (`Float64Array`), interpolación parabólica de picos para los primeros 8 parciales (`dB` relativo al parcial 1 y `cents_offset`), criterio `fundamental_dominance_ok` (viento sinfónico) y comparación espectral `Freeze A/B`. | `src/engine/dsp/spectralAnalyzer.ts` |
| **7.1 Sistemas de Notación** | Inglés (`C–D–E`), Solfeo Fijo (`Do–Re–Mi`), Solfeo Movible (relativo a `Key Center`) y Germánico (`C–Cis–H`). | `src/engine/dsp/temperament.ts` |
| **8.1–8.3 FSM Orchestrator Neon & `/` Commands** | Máquina de Estados Finitos (`DIAGNOSTIC_STATE` → `REMEDIATION_STATE` → `EVALUATION_STATE` → `LOGGING_STATE`), payloads `@current_pitch`, `@harmonic_partials`, `@practice_streak`, `@metronome_preset`, `@audio_buffer` e intérprete de los 7 comandos `/`. | `src/studio/pedagogicalFsm.ts` |

---

## 4. Alineación Multinivel con el Plan Maestro de Educación Musical ICLG 2027 (7° Básico a IV° Medio)

### 4.1 Parque Instrumental DUA en 4 Carriles
- **Piso Mínimo Universal:** Metalófono cromático de 25 placas (`C4–C6` o `C5–C7` transposable, con sostenidos) + cuaderno con Bitácora de Firmas.
- **Carril 1 (Base / Pulso / Fundamentales):** Percusión corporal/menor, bajo eléctrico o fundamentales graves → apoyado por **PulsoLab 3:2**.
- **Carril 2 (Soporte Armónico):** Guitarras/teclados/pads (acordes/voicings) o arpegios/bicordios en metalófono → apoyado por **Metalófono Virtual 25 DUA** (`I–V–vi–IV`).
- **Carril 3 (Melodía Principal):** Voz, metalófono, melódica, teclado o guitarra melódica → apoyado por **TE Tuner & Espectral**.
- **Carril 4 (Contramelodía / Solista / Dirección):** Segunda voz, riffs, improvisación o dirección por señas → apoyado por **Stop-Engine / Soundpainting** (Ola 2).

### 4.2 Catálogo `01_MICRO_APPS_MUSICALES/` — Convergencia en Portafolio Profesional (`Portfolio Hub v4`)
El ecosistema **no calcula calificaciones escolares chilenas (`2,0–7,0`) ni matrices sumativas de 30 pts**, sino que actúa como **plataforma complementaria basada en el avance real dentro de la app** (minutos efectivos medidos por reloj de hardware, hitos técnicos desbloqueados por módulo, escenas/dossiers guardados y evidencia sonora/estética).

Cada módulo opera tanto **integrado en `RhythmAcademy v4`** (`.exe` y Web) como **exportable a `.html` offline autónomo** compartiendo la clave `localStorage['rhythm_academy_portfolio_v4']`:

| Archivo generado en `dist-micro-apps/01_MICRO_APPS_MUSICALES/` | Nivel ICLG 2027 | Carriles / Competencias | Estado en v4.0.0 |
| :--- | :--- | :--- | :--- |
| `00_Portafolio_Musical_ICLG_Launcher.html` | Transversal (`7°–IV°`) | Hub unificado de avance + export `.json`/`.md` | **Integrado y exportable** |
| `01_TE_Tuner_Espectral_ICLG.html` | Transversal (`7°–IV°`) | Afinación `±0.1c`, Igual/Justo, FFT `0–10 kHz`, 8 parciales | **Integrado y exportable** |
| `02_PulsoLab_3_2_Asistente.html` | `7° Básico` T1–T3 (y transversal) | Carril 1 · Polirritmia `3:2`, Bar/Random Silencing, Tap SD | **Integrado y exportable** |
| `03_Metalofono_Virtual_25_DUA.html` | `7°–8° Básico` T1–T3 | Carril 2/3 · 25 placas `C4–C6`, Clave de Sol, `I–V–vi–IV` | **Integrado y exportable** |
| `04_Oido_Funcional_Charts_TSDD.html` | `8° T3` – `I° T1` | Funciones `T–SD–D` sin cronómetro + navegación de Charts | **Integrado y exportable** |
| `05_Radar_3D_4Stems_AB.html` | `I° T2` – `II° T2` | 4 stems (`EQ`/`Pan`/`Profundidad`), escenas `A→B` y reto ciego | **Integrado y exportable** |
| `06_Soundpainting_Stop_Engine.html` | `II° T1` – `II° T3` | Carril 4 · 8 señas + Count-In 2 comp. + Drop/Stop `1–4` comp. | **Integrado y exportable** |
| `07_Spotting_Critica_ABP_IA.html` | `II° T2` – `IV° S2` | Spotting (`45–180s`), `≥5` decisiones, *Peer Critique* y Ética IA | **Integrado y exportable** |
| `INDEX_MICRO_APPS_2027.json` | Índice curricular y metadatos | Esquema unificado `ICLG_2027_MICRO_APPS_v2` | **Generado automáticamente** |
| `README_01_MICRO_APPS_MUSICALES.md` | Guía de despliegue en Drive/sala | Instrucciones de uso offline y respaldo | **Generado automáticamente** |

### 4.3 Arquitectura de Convergencia hacia un Solo Portafolio Profesional
- **Bus de progreso único (`src/contracts/v4PortfolioTypes.ts` + `src/portfolio/portfolioStore.ts`):** Todas las Micro-Apps escriben sobre `ProfessionalPortfolioState` (`modules[appId]`, `radarScenes`, `spottingMarkers`, `technicalDecisions`, `peerCritiques`).
- **Portabilidad total:** Exportación/importación en **`.json`** (respaldo y migración entre salas/equipos o hacia la app `.exe`) y dossier legible en **`.md`** (resumen profesional de avance, decisiones técnico-estéticas, Peer Critique y Declaración Ética de IA).
- **Compilación nativa de escritorio (`npm run build:exe`):** Empaqueta `Partitura & Juez` + `Estudio TE & Análisis` + `Portafolio Micro-Apps` en un ejecutable Windows x64 (`RhythmAcademy-v4.0.0-Portfolio-Suite-win-x64.exe`).
