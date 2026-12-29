# RhythmAcademy — Reglas Inviolables

1. **Reloj de audio hardware exclusivo:** PROHIBIDO `setInterval`, `setTimeout` o acumulación de `deltaTime` para tiempo musical. Usar `cpal` / `AudioContext.currentTime` + `AudioWorklet` con offset de calibración.
2. **Aritmética racional exacta:** PROHIBIDO usar `float` aproximados para duraciones o posiciones en el compilador. Usar `[num, den]` reducido (`den > 0`) + integrador analítico de `TempoMap`.
3. **Parsing MusicXML DOM real:** PROHIBIDO regex sobre tags XML en `packages/score-compiler/`. Usar `@xmldom/xmldom` + `fflate` (`.mxl`), voces, `ties`, `voltas` y cambios de métrica.
4. **Articulación y dinámica matemáticas:** Evaluar ataque, liberación, Gate Ratio, intensidad normalizada y pendiente real en reguladores.
5. **Campo `pitch` obligatorio desde el día 1:** `pitch: { step, alter, octave, midi } | null` en cada evento (`docs/score_ir_schema.json`, `ScoreIR v1.0`).
6. **Tests reales y UI editorial:** Cero mocks falsos en compilación/juicio (100% pass). UI minimalista alto contraste + colores semánticos.
7. **Guardrails automáticos:** Nunca introducir `seenXmlIds` en `VerovioRenderer.tsx` ni `api_key` en `doGet` de `Code.gs`.

> Detalles matemáticos, tablas de evaluación y checklist: `.agents/plugins/rhythm-academy-rules/skills/academic-precision/SKILL.md`.

## Comandos

| Comando | Uso |
| :--- | :--- |
| `npm run verify:compact` | Verificación rápida (`version:check` + `typecheck` + `vitest --reporter=dot`) |
| `npm run version:check` | Valida sincronía de versiones |
| `npm run typecheck` | Chequeo de tipos TypeScript (`tsc --noEmit`) |
| `npm test` | Ejecuta la suite completa de Vitest |
| `npm run build` | Typecheck + build de producción (`vite build`) |
| `npm run dev` | Servidor de desarrollo Vite |
| `npm run dev:student` / `dev:teacher` | Dev por rol (`scripts/build-role.mjs`) |
| `npm run build:student` / `build:teacher` | Build por rol (`scripts/build-role.mjs`) |
