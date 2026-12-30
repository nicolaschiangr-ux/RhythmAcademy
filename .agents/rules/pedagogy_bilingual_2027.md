---
trigger: model_decision
description: Directrices pedagógicas alineadas al Plan Maestro 2027 (7°/8°/I°–IV° Medio), terminología canónica ES/EN, paleta WCAG 2.1 y Elo 7 ejes sin estética infantil.
---

# Pedagogía, Terminología ES/EN y Plan Maestro 2027 — RhythmAcademy

## 1. Progresión vertical oficial (SSOT 2027 — sin sobrecarga cognitiva)
- **Etapa 1 (7° Básico):** T1 *Sound-Before-Sight 1A*, pulso, `2/4`, `3/4`, `4/4` y canon → T2 escala pentatónica en 3 líneas y contraste binario (cuartina `2/4`) vs. ternario (`6/8`) → T3 polirritmia `3:2` (*PulsoLab 3:2*), transición a Clave de Sol y forma **ABA**.
- **Etapa 2 (8° Básico):** T1 lectura diatónica `Do4–Do5`, semitonos naturales (*Metalófono Virtual & Semitonos*), síncopa y cifrado `C–G–Am–F` (**PROHIBIDO mezclar `6/8` en este nivel inicial**) → T2 *Lead Sheets* y cápsula modal (dórico/mixolidio) → T3 tríadas M/m, `I–V–vi–IV` y 2ª voz en 3as.
- **Etapa 3 (I°–IV° Medio):** armonía funcional `T–SD–D` (*Oído Funcional & Charts*), cifrado ampliado, navegación de Charts, cortes rítmicos (*stop*), intercambio modal (`bVII`, `iv`), micro-ritmo/*swing* humano y análisis partitural.

## 2. Evaluación, gamificación sobria y DUA
- Usar los **7 ejes Elo ortogonales** (`pulse`, `subdivision`, `articulation`, `dynamics`, `intonation`, `polyphony`, `sight_reading`) mapeados a las 5 competencias 2027, **sin piso inflacionario** (`delta >= 2` eliminado) y con `K_d` independiente por eje.
- Mantener **modo entrenamiento sin cronómetro estresante por defecto** al trabajar percepción/comprensión (`perceptionComprehensionTimed: false`).
- Soportar piso instrumental real (**metalófono cromático de 25 notas + 4 carriles DUA**) y reporte docente opt-in en **escala chilena `2,0–7,0` al `60%` (`ROUND_HALF_UP`)**.
- Estética editorial sobria: sin coronas, escudos ni lenguaje infantil; bandas *Fundamentos → Inicial → Intermedio → Avanzado → Pre-profesional → Concertista*.

## 3. Glosario ES/EN y accesibilidad WCAG 2.1
- Importar etiquetas desde `src/i18n/esMusicGlossary.ts` (58/58 términos verificados de `music-glossary.pdf`). No mezclar *subdivisión estirada*/*silencio apurado* ni confundir *ligadura de unión* (`tie`) con *de expresión* (`slur`).
- Contraste mínimo **≥ 4,5:1** contra `#FFFFFF` con doble codificación (color + forma): `#0e6027` (AAA), `#005a8d` (AAA), `#b24600` (AA), `#5b21b6` (AAA), `#5c5c5c` (AA). **PROHIBIDO** usar `#ca8a04` (2,94:1 FAIL) en texto o anillos.
