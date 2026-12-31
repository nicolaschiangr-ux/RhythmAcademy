---
trigger: model_decision
description: Reglas de grabado SVG, CLI verificado y Scheme para integrar GNU LilyPond 2.26.0 en RhythmAcademy sin errores de metadatos ni seguridad.
---

# Contratos LilyPond 2.26.0 + SVG DOM — RhythmAcademy

## 1. Flags CLI verificados en binario real (`2.26.0`, Guile `3.0.11`)
- **Siempre** compilar SVG interactivo con **`-dbackend=svg --svg -dno-point-and-click -dwarning-as-error`**. Omitir `--svg` provoca intento de formato PDF no soportado y falla con `-dwarning-as-error`.
- **PROHIBIDO** usar `-dbackend=cairo --svg` para partituras interactivas: la prueba canario confirmó **`0` nodos `data-ra-id`** (y SVG `2,86x` más pesado).
- **PROHIBIDO** usar `-dsafe` (eliminado desde LilyPond `2.23.12`; devuelve error fatal) y no asumir `-dsvg-woff` (ausente en `2.26.0`).
- **Python de utilidades:** invocar `musicxml2ly.py` y `convert-ly.py` exclusivamente con el `bin\python.exe` incrustado en el bundle (`3.14.3`), nunca con `C:\Python315\python.exe` (conflicto `pyexpat.pyd` / `python314.dll`).
- **Rutas Windows locales canónicas:** binario en `C:\Users\Nico Chiang\01_Dev\Tools\lilypond-2.26.0-mingw-x86_64\lilypond-2.26.0\bin\lilypond.exe` (`LILYPOND_BIN` tiene prioridad; `Downloads\` queda como fallback secundario) e índice FTS5 en `C:\Users\Nico Chiang\01_Dev\Tools\lilypond\.lilypond-docs-index\scripts\query_docs.py`.
- **Rutas Windows con espacios y tilde (`Música Apps`):** verificado `EXIT=0` nativo en `2.26.0` (no requiere staging ASCII obligatorio).

## 2. Sintaxis, modularidad y metadatos SVG
- Declarar `\version "2.26.0"` y preferir `\fixed c'` en plantillas generadas. Si se usa `\relative`, aplicarlo **antes** de `\keepWithTag` / `\removeWithTag`.
- Prefijar con `ra_` todo archivo `\include` propio (`ra_sync_engraver.ily`, `ra_base.ily`) porque los archivos de instalación de LilyPond tienen precedencia ante colisión de nombre.
- Inyectar metadatos mediante `output-attributes` (`grob-interface`, `internals.pdf §3.2.62`) en `NoteHead`, `Rest`, `NoteColumn`, `BarLine` y `MultiMeasureRest`: `data-ra-id`, `data-ra-measure`, `data-ra-onset` (racional exacto `num/den`), `data-ra-grace`.
- Instalar `ra-id-engraver` **en contexto `\Score`** (nunca en `\Voice`) para garantizar un contador monotónico único sin colisiones entre voces polifónicas.
- En Scheme `2.26.0`, usar **`ly:duration->moment`** (no `ly:duration-length`, inexistente) y `(+ 60 (ly:pitch-semitones pitch))` para MIDI.
- Mantener **`\new ChordNames` exclusivamente en `\layout`** (omitido en `\midi`) para conservar paridad `1:1` (`≤ 0.001 ms`) entre notas del SVG y `note_on` del MIDI.
- Para estudios con *swing* `2:1` verificables en MIDI/SVG, escribir tresillos explícitos `\tuplet 3/2 { ...4 ...8 }`.
- Usar `make-translator` / `make-engraver` con callbacks directos en `listeners`; **no** usar `ly:make-listener` (envoltorio de compatibilidad obsoleto en `2.26.0`).
- En `-dbackend=svg --svg`, las fuentes de texto **no se embeben**: usar familias genéricas (`serif`, `sans-serif`, `monospace`) o WOFF2 propias vía `@font-face`.

## 3. Seguridad y aislamiento
- **PROHIBIDO** compilar archivos `.ly` arbitrarios enviados por terceros en servidor público o PC docente. CI corre en contenedor aislado; Desktop solo compila plantillas propias parametrizadas con *allowlist*.
- En pruebas y CI validar ausencia total de `href="textedit://"` en los SVG generados y parsear con parser XML DOM real (nunca regex).
- Mantener el modo `--check` (`npm run score:verify`) **100 % stdlib Python** (importación perezosa de `mido` solo al compilar) para que CI valide integridad SHA-256, `data-ra-id` `1:1` y `0 textedit://` sin instalar `lilypond.exe` ni paquetes extra.
- En React (`LilyPondRenderer.tsx`), implementar Dictado, Auditoría SVG, Mute visual y Feedback WCAG mediante **atributos DOM y capas overlay** (`data-ra-masked`, `data-ra-audit`, `data-ra-muted`, `data-ra-feedback`) sin recompilar `.ly`, y aislar siempre el `useEffect` de reseteo por partitura estrictamente en `[entry.id]` (sin callbacks derivados de overlays).
