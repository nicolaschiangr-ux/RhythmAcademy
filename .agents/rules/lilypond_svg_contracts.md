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
- **Rutas Windows con espacios y tilde (`Música Apps`):** verificado `EXIT=0` nativo en `2.26.0` (no requiere staging ASCII obligatorio).

## 2. Sintaxis, modularidad y metadatos SVG
- Declarar `\version "2.26.0"` y preferir `\fixed c'` en plantillas generadas. Si se usa `\relative`, aplicarlo **antes** de `\keepWithTag` / `\removeWithTag`.
- Prefijar con `ra_` todo archivo `\include` propio (`ra_sync_engraver.ily`, `ra_base.ily`) porque los archivos de instalación de LilyPond tienen precedencia ante colisión de nombre.
- Inyectar metadatos mediante `output-attributes` (`grob-interface`, `internals.pdf §3.2.62`) en `NoteHead`, `Rest`, `NoteColumn`, `BarLine` y `MultiMeasureRest`: `data-ra-id`, `data-ra-measure`, `data-ra-onset` (racional exacto `num/den`), `data-ra-grace`.
- Usar `make-translator` / `make-engraver` con callbacks directos en `listeners`; **no** usar `ly:make-listener` (envoltorio de compatibilidad obsoleto en `2.26.0`).
- En `-dbackend=svg --svg`, las fuentes de texto **no se embeben**: usar familias genéricas (`serif`, `sans-serif`, `monospace`) o WOFF2 propias vía `@font-face`.

## 3. Seguridad y aislamiento
- **PROHIBIDO** compilar archivos `.ly` arbitrarios enviados por terceros en servidor público o PC docente. CI corre en contenedor aislado; Desktop solo compila plantillas propias parametrizadas con *allowlist*.
- En pruebas y CI validar ausencia total de `href="textedit://"` en los SVG generados y parsear con parser XML DOM real (nunca regex).
