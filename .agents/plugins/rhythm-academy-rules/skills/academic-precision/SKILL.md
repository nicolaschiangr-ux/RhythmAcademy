---
name: academic-precision
description: Reglas permanentes de precisión académica rítmica, reloj de audio hardware, aritmética racional exacta, integración analítica de tempo y evaluación matemática de articulaciones y dinámicas en RhythmAcademy.
---

# Academic Precision — Reglas Permanentes de RhythmAcademy

## 1. Reglas Inviolables
1. **Reloj de hardware de audio exclusivo:** PROHIBIDO usar `setInterval`, `setTimeout` o acumulación de `deltaTime` de frames para calcular tiempo musical. Todo tiempo de juego deriva exclusivamente del reloj de hardware de audio (contador de samples en `cpal` / `AudioContext.currentTime` + `AudioWorklet` en fallback web) compensado por el offset de calibración.
2. **Aritmética racional exacta:** PROHIBIDO almacenar duraciones o posiciones musicales como `float` aproximados en el compilador. Usar pares racionales reducidos `[num, den]` con `den > 0` y `gcd(|num|, den) === 1` antes de proyectar a milisegundos mediante el integrador analítico del `TempoMap`.
3. **Parsing XML real:** PROHIBIDO parsear MusicXML con expresiones regulares. Usar parser XML DOM real (`@xmldom/xmldom`) y descompresión ZIP real (`fflate`) para `.mxl`, soportando múltiples voces (`<backup>`/`<forward>`), ligaduras de prolongación (`ties`), repeticiones/casillas (`voltas`) y cambios de métrica.
4. **Evaluación matemática explícita de articulación y dinámica:** Cada articulación y dinámica se evalúa con ataque, liberación, Gate Ratio, nivel de intensidad normalizado y pendiente real en reguladores (`crescendo`/`diminuendo`).
5. **Preparación melódica desde el día 1:** Incluir el campo opcional `pitch: { step, alter, octave, midi } | null` en cada evento de `ScoreIR` para habilitar lectura melódica futura sin reescribir el núcleo.
6. **Tests reales y estética editorial:** Cero código simulado o mocks falsos en pruebas de compilación/juicio; todos los tests deben ejecutarse realmente y pasar al 100%. Estética UI estrictamente minimalista/editorial (alto contraste blanco/negro + colores semánticos de precisión).

## 2. Contrato de Datos, Alcance y Guardrails
- **Contrato congelado:** `docs/score_ir_schema.json` (`ScoreIR v1.0`). No romper compatibilidad del esquema ni omitir `pitch`, `id` o `xml_id`.
- **Propiedad de archivos:** Mantener todos los cambios estrictamente dentro del repositorio de RhythmAcademy; nunca modificar archivos fuera de la carpeta del proyecto.
- **Guardrails activos (`hooks.json` + `scripts/guard-invariants.mjs`):**
  - Bloquea `setInterval(` en `packages/`, `src/` y `public/`.
  - Bloquea `seenXmlIds` en `VerovioRenderer.tsx`.
  - Bloquea expresiones regulares sobre tags XML en `packages/score-compiler/`.
  - Bloquea `api_key` dentro de `doGet` en `Code.gs`.

## 3. Integración Analítica de `TempoMap`
Para un segmento `[q0, q1]` con BPM inicial `B0` y final `B1`:
- **Constante (`step`, `fermata` o `|B1 - B0| < 1e-12`):**
  - `Δt_ms = (60000 / B0) * (q - q0)`
  - `q = q0 + (B0 / 60000) * (t - t0)`
- **Rampa lineal (`linear`, `k = (B1 - B0) / (q1 - q0) ≠ 0`):**
  - `Δt_ms = (60000 / k) * ln((B0 + k * (q - q0)) / B0)`
  - `q = q0 + (B0 / k) * (exp((k * (t - t0)) / 60000) - 1)`

## 4. Tablas de Referencia de Evaluación

### Ventanas temporales (ms, con signo `-` temprano / `+` tarde)
| Perfil | Perfecto | Bien | Aceptable |
| :--- | :---: | :---: | :---: |
| Conservatorio | ±15 ms | ±35 ms | ±65 ms |
| Académico | ±25 ms | ±55 ms | ±95 ms |
| Estudiante | ±40 ms | ±80 ms | ±135 ms |

### Gate Ratio (`duración_real / duración_escrita`)
| Articulación | Objetivo | Rango válido |
| :--- | :---: | :---: |
| `staccatissimo` | ~25% | 0.08 – 0.36 |
| `staccato` | ~45% | 0.32 – 0.60 |
| `marcato` | ~70% | 0.52 – 0.86 (+35% vel) |
| `tenuto` | >=90% | 0.88 – 1.20 |
| `legato` | 100% | 0.93 – 1.20 |

### Checklist anti-patrones
- [ ] Sin `setInterval` / `setTimeout` en reloj musical, cursor o metrónomo.
- [ ] Sin regex sobre tags MusicXML en `packages/score-compiler/`.
- [ ] Sin acumulación de floats para tiempos o duraciones en `packages/score-compiler/`.
- [ ] Sin `seenXmlIds` en `VerovioRenderer.tsx` ni `api_key` en `doGet` de `Code.gs`.
- [ ] Todos los eventos exponen `pitch` y `id`/`xml_id` vinculado a Verovio.
