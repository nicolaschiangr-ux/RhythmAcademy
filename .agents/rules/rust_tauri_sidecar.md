---
trigger: model_decision
description: Reglas de integración opcional de GNU LilyPond 2.26.0 como subproceso externo en Rust/Tauri v2, empaquetado y cumplimiento GPLv3/AGPLv3.
---

# Sidecar Opcional LilyPond en Rust/Tauri v2 — RhythmAcademy

## 1. Frontera legal y de empaquetado (verificada en bundle `2.26.0`)
- El bundle oficial `lilypond-2.26.0-mingw-x86_64` pesa **`123,55 MB`** e incluye:
  - `lilypond-2.26.0.COPYING` (**GNU GPL v3**).
  - `fonts/svg/emmentaler-20.svg` (**GPL + Special Font Exception** — los SVG/PDF generados no heredan copyleft).
  - `ghostscript-10.06.0.COPYING` y `urw-base35-fonts-20200910.COPYING` (**GNU AGPL v3**).
  - `guile-3.0.11.COPYING.LESSER` (**LGPL v3**), `tg2_501otf` (**GUST/LPPL**), Python `3.14.3` (**PSF**).
- **Decisión obligatoria:** **NO empaquetar** el bundle de `123,55 MB` dentro del instalador Desktop Tauri por defecto. Proveer detección local opcional (orden de prioridad: `LILYPOND_BIN` → `%USERPROFILE%\01_Dev\Tools\lilypond-2.26.0-mingw-x86_64\...` → `%USERPROFILE%\Downloads\lilypond-2.26.0-mingw-x86_64\...` → `PATH`) o descarga oficial bajo demanda verificada por SHA-256 en modo Docente/Studio.
- Los assets AOT (SVG/MIDI/JSON) generados en build-time son **libres de contagio GPL/AGPL**.

## 2. Invocación segura desde Rust
- Invocar `lilypond.exe` exclusivamente como **proceso externo independiente** (`std::process::Command`), sin enlace estático ni dinámico.
- **PROHIBIDO** modificar el `PATH` global del sistema o ejecutar `.ly` no confiable (sin `-dsafe` ni `--jail` en Windows).
- Validar entradas con *allowlist* estricta, timeout de proceso y captura separada de `stdout`/`stderr`.
- Antes de publicar un instalador Desktop con integración de subproceso, activar `bundle.active` y configurar una política `csp` explícita en `src-tauri/tauri.conf.json`.
