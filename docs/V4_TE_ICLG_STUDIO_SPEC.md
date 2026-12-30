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

### 4.2 Catálogo `01_MICRO_APPS_MUSICALES/` (Exportación Offline v4.0.0)
| Archivo generado en `dist-micro-apps/01_MICRO_APPS_MUSICALES/` | Nivel ICLG 2027 | Estado en v4.0.0 |
| :--- | :--- | :--- |
| `01_TE_Tuner_Espectral_ICLG.html` | Transversal (`7°–IV° Medio`) | **Exportable offline** |
| `02_PulsoLab_3_2_Asistente.html` | `7° Básico` T1–T3 (y transversal) | **Exportable offline** |
| `03_Metalofono_Virtual_25_DUA.html` | `7° Básico` T2–T3 / `8° Básico` T1–T3 | **Exportable offline** |
| `INDEX_MICRO_APPS_2027.json` | Índice curricular y metadatos | **Generado automáticamente** |
| `README_01_MICRO_APPS_MUSICALES.md` | Guía de despliegue en Drive/sala | **Generado automáticamente** |

### 4.3 Hoja de Ruta Olas 2 y 3 (Planificada)
- **Ola 2 — Evaluación Chilena & Rúbricas Oficiales 2027:**
  - Calculadora inmutable `2,0–7,0` al `60%` de exigencia con redondeo `ROUND_HALF_UP` a 1 decimal (cortes exactos: `20→12,0`, `24→14,4`, `30→18,0`, `40→24,0`).
  - Las **4 Matrices Oficiales de Rúbrica Nota 2 (30 pts, 80% Docente / 10% Auto / 10% Co, sin "Ambiente de aula propicio")**: Tipo 1 Interpretación/Ensamble, Tipo 2 Creación Escrita/Híbrida, Tipo 3 Producción DAW, Tipo 4 Obra de Egreso ABP.
  - Micro-App **Oído Funcional & Charts (`T–SD–D`)** (`8° T3` – `I° T1`).
- **Ola 3 — Vanguardia Media (`I°–IV° Medio`):**
  - **Radar 3D Interactivo** (`EQ` vertical, `Paneo` horizontal, `Volumen/Reverb` profundidad, contraste `A→B`).
  - **Tablero Soundpainting / Stop-Engine** (`II° T1`) y **Spotting & Crítica ABP** (`II° T2–IV° S2`, protocolo *Peer Critique* y *Declaración Ética de IA*).
  - **Auto Exercise Creator (AEC)** completo (intervalos, escalas con *Galamian Turn*, *Lip Slurs* y colecciones exportables) + **TE String Tuner** visual.
