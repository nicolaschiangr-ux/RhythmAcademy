# Reglas Permanentes — RhythmAcademy

1. **PROHIBIDO usar `setInterval`, `setTimeout` o acumulación de `deltaTime` de frames para calcular el tiempo musical.** Todo tiempo de juego deriva exclusivamente del reloj de hardware de audio (contador de samples en `cpal` / `AudioContext.currentTime` + `AudioWorklet` en fallback web) compensado por el offset de calibración.
2. **PROHIBIDO almacenar duraciones o posiciones musicales como `float` aproximados en el compilador.** Usar aritmética racional exacta (`[num, den]` reducido por MCD con `den > 0`) antes de proyectar a milisegundos mediante el integrador analítico del `TempoMap`.
3. **PROHIBIDO parsear MusicXML con expresiones regulares.** Usar un parser XML DOM real (`@xmldom/xmldom`) y soportar compresión `.mxl` (ZIP vía `fflate`), múltiples voces (`<backup>`/`<forward>`), ligaduras de prolongación (`ties`), repeticiones/casillas (`voltas`) y cambios de métrica.
4. **Toda articulación y dinámica tiene evaluación matemática explícita** (ataque + liberación / Gate Ratio + nivel de intensidad normalizado y pendiente real en `crescendo`/`diminuendo`).
5. **Incluir desde el día 1 el campo opcional `pitch: { step, alter, octave, midi } | null`** en cada evento para habilitar lectura melódica en el futuro sin reescribir el núcleo.
6. **Cero código simulado o mocks falsos en pruebas de compilación/juicio**; todos los tests deben ejecutarse realmente y pasar al 100%. Estética UI estrictamente minimalista/editorial (alto contraste blanco/negro + colores semánticos de precisión).

## Propiedad de archivos y entorno
- Todo el proyecto reside exclusivamente dentro de `C:\Users\Nico Chiang\Downloads\Música Apps\RhythmAcademy`. Nunca tocar archivos fuera de esta carpeta.
- Contrato de datos congelado: `docs/score_ir_schema.json` (`ScoreIR v1.0`).
