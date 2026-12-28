# Contrato IPC — RhythmAcademy (`src-tauri` ↔ `src/engine/AudioBridge.ts`)

Este documento congela los nombres exactos de comandos, argumentos, respuestas y eventos Tauri v2 expuestos por `rhythm-academy-native`.

## Evento emitido por Rust

- **Nombre:** `rhythm://input-event`
- **Payload:** `RawInputEvent`
  ```json
  {
    "timestamp_us": 124500,
    "timestamp_ms": 124.5,
    "event_type": "onset",
    "velocity_norm": 0.7874,
    "midi_note": 60,
    "source": "midi"
  }
  ```
  - `event_type`: `"onset" | "release"`
  - `source`: `"keyboard" | "midi" | "microphone"`
  - `midi_note`: `number | null` (`0..127` para MIDI, `null` para teclado y micrófono)
  - `timestamp_us`: tiempo compensado del `MasterAudioClock` (`(samples * 1_000_000) / sample_rate - calibration_offset_us`)

---

## Comandos `#[tauri::command]`

> Nota Tauri v2: los argumentos de funciones Rust en `snake_case` se invocan desde JS/TS con `invoke('comando', { ... })` usando `camelCase` por defecto de Tauri (`eventType`, `keyCode`, `portIndex`, `ppRms`, `ffRms`).

### 1. `audio_start_session`
Inicia (o reinicia) el stream de salida `cpal` (WASAPI en Windows con fallback seguro), el `MasterAudioClock` y el `MetronomeEngine`.
- **Args:** `{ payload?: StartSessionPayload }`
  ```ts
  interface StartSessionPayload {
    bpm?: number;                  // default 120.0
    speed_factor?: number;         // clamped 0.40..1.20 (default 1.0)
    accent_pattern?: Array<'strong' | 'medium' | 'weak' | 'subdivision'>;
    subdivisions_per_beat?: number;// clamped 1..8 (default 1)
    count_in_beats?: number;       // default 0
    metronome_enabled?: boolean;   // default true
    beat_schedule?: Array<{ time_ms: number; accent: 'strong' | 'medium' | 'weak' | 'subdivision' }>;
  }
  ```
- **Retorna:** `AudioSessionInfo`
  ```ts
  interface AudioSessionInfo {
    sample_rate: number;
    channels: number;
    host_name: string;
    device_name: string;
    sample_format: string;
  }
  ```

### 2. `audio_stop_session`
Detiene la salida `cpal`, la captura de micrófono y limpia teclas activas.
- **Args:** ninguno
- **Retorna:** `ClockSnapshot`

### 3. `audio_get_clock_snapshot`
Devuelve el estado actual del reloj de hardware de audio.
- **Args:** ninguno
- **Retorna:** `ClockSnapshot`
  ```ts
  interface ClockSnapshot {
    samples_played: number;
    sample_rate: number;
    raw_timestamp_us: number;
    timestamp_us: number;
    timestamp_ms: number;
    calibration_offset_us: number;
    is_running: boolean;
  }
  ```

### 4. `audio_record_key_event`
Estampa un evento de teclado con `MasterAudioClock::now_us()` (filtrando auto-repeat si se envía `keyCode`) y emite `rhythm://input-event`.
- **Args:** `{ eventType: 'onset' | 'release', keyCode?: string }`
- **Retorna:** `RawInputEvent | null` (`null` si fue un auto-repeat ignorado)

### 5. `audio_list_midi_ports`
Enumera puertos de entrada MIDI disponibles con `midir`.
- **Args:** ninguno
- **Retorna:** `Array<{ index: number; name: string }>`

### 6. `audio_connect_midi`
Conecta al puerto MIDI `portIndex`, parseando `0x90` (`vel 1..127 -> vel/127.0`), `0x80` / `0x90 vel=0 -> release`, y emite `rhythm://input-event`.
- **Args:** `{ portIndex: number }`
- **Retorna:** `{ index: number; name: string }`

### 7. `audio_start_mic`
Inicia la captura `cpal` de micrófono con ventana Hann de 512 muestras, Spectral Flux vía `rustfft`, umbral mediano adaptativo, ventana RMS/pico de 30 ms e histéresis de liberación. Emite `rhythm://input-event`.
- **Args:** ninguno
- **Retorna:**
  ```ts
  interface MicSessionInfo {
    sample_rate: number;
    channels: number;
    device_name: string;
    sample_format: string;
    calibration: { pp_rms: number; ff_rms: number };
  }
  ```

### 8. `audio_set_mic_calibration`
Actualiza en vivo (sin cortes) los límites `[pp_rms, ff_rms]` de normalización dinámica del micrófono y los persiste en `calibration.json`.
- **Args:** `{ ppRms: number, ffRms: number }`
- **Retorna:** `{ pp_rms: number; ff_rms: number }`

### 9. `audio_start_latency_calibration`
Inicia el asistente de calibración de latencia de 16 pulsos (descarta los primeros 4, mediana exacta de pulsos 5..16) y arranca el metrónomo fijo.
- **Args:** `{ payload?: { bpm?: number } }`
- **Retorna:** `CalibrationStatus`
  ```ts
  interface CalibrationStatus {
    active: boolean;
    completed: boolean;
    bpm: number;
    tap_count: number;
    total_beats: number;       // 16
    discarded_beats: number;   // 4
    kept_deltas_ms: number[];
    median_ms: number | null;
    data: CalibrationData;
  }
  ```

### 10. `audio_tap_calibration`
Registra un golpe contra la grilla del metrónomo usando el reloj **sin compensación** (`raw_now_ms()`). Al completar el golpe 16, aplica automáticamente la mediana al reloj y guarda `calibration.json`.
- **Args:** ninguno
- **Retorna:**
  ```ts
  interface CalibrationTapResult {
    tap_index: number;
    total_beats: number;
    discarded: boolean;
    delta_ms: number;
    kept_deltas_ms: number[];
    current_median_ms: number | null;
    completed: boolean;
  }
  ```

### 11. `audio_get_calibration`
Devuelve la calibración persistida actual.
- **Args:** ninguno
- **Retorna:** `CalibrationData`
  ```ts
  interface CalibrationData {
    latency_offset_ms: number;
    latency_offset_us: number;
    mic_pp_rms: number;
    mic_ff_rms: number;
    sample_count: number;
    discarded_count: number;
  }
  ```

### 12. `audio_set_calibration`
Actualiza y persiste manualmente el offset de latencia (y opcionalmente los límites de micrófono).
- **Args:** `{ payload: { latency_offset_ms: number; mic_pp_rms?: number; mic_ff_rms?: number } }`
- **Retorna:** `CalibrationData`

---

## Notas de compilación nativa (Windows)

`rustc`, `cargo` y Visual Studio C++ Build Tools no están instalados en el entorno de desarrollo actual. Cuando el usuario los instale:

```powershell
cd src-tauri
cargo test
```

Y desde la raíz de `RhythmAcademy`:

```powershell
npx tauri dev
```
