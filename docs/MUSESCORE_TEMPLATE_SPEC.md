# Guía de Plantillas Compatibles — MuseScore 4 → RhythmAcademy

Esta especificación define cómo autorizar plantillas rítmicas en **MuseScore 4** para que el compilador (`@rhythm-academy/score-compiler`) genere un `ScoreIR v1.0` exacto sin pérdidas ni ambigüedades.

## 1. Configuración de la partitura
- Crea un único pentagrama (percusión sin altura determinada o un instrumento monofónico/polifónico limpio).
- Completa **Título** y **Compositor** en *Archivo → Propiedades de la partitura* (`metadata.title`, `metadata.composer`).
- Si la obra inicia en **anacrusa**, usa la opción nativa *Añadir → Compases → Compás inicial incompleto* (`implicit="yes"`).

## 2. Métricas simples, compuestas y aditivas
- **Simples / compuestas**: `2/4`, `3/4`, `4/4`, `6/8`, `9/8`, `12/8`.
- **Irregulares / aditivas**: usa el diálogo de compás personalizado en MuseScore (`5/8`, `7/8`, `11/16`) e indica el agrupamiento explícito (p. ej. `2+2+3` sobre `8`). El compilador exporta `grouping` y `accent_pattern` alineados con cada macro-pulso.
- **Cambios de métrica**: insértalos normalmente en el compás donde cambien; se propagan de forma exacta al `meter_map` desenrollado.

## 3. Voces, silencios y grupos irregulares (tuplets)
- Usa `<backup>` / `<forward>` nativos separando líneas simultáneas en **Voz 1** y **Voz 2**.
- Usa **silencios de compás completo** nativos cuando un compás esté vacío.
- Los **tresillos (`3:2`), quintillos (`5:4`), septillos (`7:4`)** deben crearse con la herramienta de grupo irregular de MuseScore para emitir `<time-modification>` exacto.

## 4. Repeticiones, casillas y ligaduras
- Coloca barras de repetición (`|:`, `:|`) y casillas/voltas (`1.`, `2.`, `1,2.`).
- El compilador **desenrolla repeticiones y voltas antes de fusionar ligaduras**, por lo que las ligaduras que cruzan desde un compás común hacia casilla `1.` y casilla `2.` se resuelven correctamente.
- Usa **ligaduras de prolongación** (*Tie*, tecla `T`) para unir ataques en un único evento continuo (`tie_merged: true`).
- Usa **ligaduras de expresión** (*Slur*, tecla `S`) únicamente cuando desees marcar fraseo `legato`.

## 5. Dinámicas y reguladores
- Soportados: `ppp`, `pp`, `p`, `mp`, `mf`, `f`, `ff`, `fff`, `fp`, `sfz`.
- Coloca **reguladores** (*hairpins* `<` y `>`) entre una dinámica inicial y una dinámica objetivo; el compilador interpola `expected_dynamic.norm` linealmente entre inicio y fin.

## 6. Articulaciones y adornos
| Notación en MuseScore | Campo `articulations[]` |
| --- | --- |
| Staccato (`.`) | `staccato` |
| Staccatissimo | `staccatissimo` |
| Tenuto (`-`) | `tenuto` |
| Ligadura de expresión (*slur*) | `legato` |
| Acento (`>`) | `accent` |
| Marcato (`^`) | `marcato` |
| Calderon (*fermata*) | `fermata` (duplica el lapso racional del evento) |
| Mordente / apoyatura breve (`grace`) | `flam` (en la nota principal del mismo pulso) |
| Trémolo | `tremolo` |

## 7. Tempo variable
- **Tempo fijo / cambio súbito**: usa la marca de metrónomo de la paleta *Tempo* (ej. `♩ = 120`).
- **Accelerando / Ritardando**: añade el texto de sistema `accel.`, `accelerando`, `rit.`, `ritardando` o `rall.` en el punto de inicio y coloca la marca de metrónomo objetivo al final de la transición. Para volver al pulso anterior usa `a tempo`.
- El `tempo_map` resultante se integra analíticamente (`60000 / BPM(q)`) sin acumulación de drift.

## 8. Exportación y conversión por lotes
- Exportación manual: *Archivo → Exportar → MusicXML (sin comprimir `.musicxml` o comprimido `.mxl`)*.
- Conversión automática por lotes desde `.mscz`:

```powershell
# Verificar instalación de MuseScore
python scripts/musescore_batch.py --check

# Convertir una carpeta a .musicxml
python scripts/musescore_batch.py --input templates/mscz --output templates/musicxml

# Convertir a .mxl comprimido
python scripts/musescore_batch.py --input templates/mscz --output templates/mxl --format mxl
```
