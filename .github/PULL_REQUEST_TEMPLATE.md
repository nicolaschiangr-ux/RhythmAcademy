## Resumen
<!-- Describe brevemente qué cambia este Pull Request y por qué -->

## Tipo de cambio
- [ ] `feat`: nueva funcionalidad
- [ ] `fix`: corrección de error
- [ ] `perf` / `refactor`: mejora sin cambiar comportamiento
- [ ] `ci` / `chore` / `docs`: automatización, versiones o documentación

## Checklist obligatorio — Reglas Permanentes de RhythmAcademy
- [ ] **Cero `setInterval` / `setTimeout`** para reloj musical, cursor, metrónomo o sincronización
- [ ] Aritmética racional exacta `[num, den]` sin floats aproximados en `@score-compiler`
- [ ] Parsing MusicXML exclusivamente vía DOM real (`@xmldom/xmldom`), cero regex sobre tags
- [ ] Estética editorial de alto contraste blanco/negro + colores semánticos (`#15803D`, `#B45309`, `#B91C1C`)
- [ ] `npm run version:check` en verde (si aplica cambio de versión)
- [ ] `npm test` y `cargo test --manifest-path src-tauri/Cargo.toml` en verde
