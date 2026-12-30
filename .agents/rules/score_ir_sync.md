---
trigger: model_decision
description: Contratos de ScoreIR v1.1, sincronización audio-SVG zero-drift, reloj de hardware cpal/AudioWorklet y manejo de repeticiones en RhythmAcademy.
---

# ScoreIR v1.1 y Sincronización Audio-SVG — RhythmAcademy

## 1. Contrato de datos congelado
- `docs/score_ir_schema.json` (`ScoreIR v1.1`, retrocompatible con `1.0`) impone `"additionalProperties": false` en la raíz y subobjetos.
- **PROHIBIDO** inyectar propiedades exclusivas de LilyPond dentro de `ScoreIR v1.1` sin versionar formalmente el esquema a `v1.2`. Usar manifiesto *sidecar* `ra-manifest.json` (hash SHA-256, `lilypond_version`, `svg_pages[]`, mapeo `ra_id <-> event_ids`).

## 2. Reloj de hardware y cero deriva
- Todo tiempo musical y posición de cursor deriva exclusivamente de `cpal` (`MasterAudioClock`, `AtomicU64` -> `u128 samples_to_us`) en Desktop o `AudioContext.getOutputTimestamp()` + `AudioWorklet` en Web. **PROHIBIDO** `setInterval`, `setTimeout` o acumulación de `deltaTime`.
- En `TauriAudioEngine`, usar `TauriClockSynchronizer` con cadencia de re-anclaje `<= 32 ms`, guarda single-flight (`syncInFlight`), compensación RTT (`(reqPerf + respPerf) / 2`) y extrapolación acotada `[0, 80] ms`. No volver al sondeo de `250 ms`.

## 3. Repeticiones, voltas y overlay CSS
- Compilación dual: bloque `\layout` **plegado** (con `data-ra-id` único por grob impreso) y bloque `\unfoldRepeats \midi` **desenrollado** en todas las voces (vigilar issue `#6145` en `\repeat tremolo`).
- Correspondencia `1:N`: `id = pass > 1 ? "${ra_id}__p${pass}" : ra_id`, manteniendo `xml_id = ra_id` y mapas separados `Map<passIndex, Map<ra_id, status>>`. **PROHIBIDO** reintroducir `seenXmlIds`.
- Aislar estilos `.score-svg-lilypond` frente a `.score-svg-verovio`: la regla `stroke-width: 14px` de `[data-wait-active='true']` pertenece **solo** a Verovio. En LilyPond usar `vector-effect: non-scaling-stroke` y capas translúcidas sin alterar la tinta `#111111` de Emmentaler/Feta.
