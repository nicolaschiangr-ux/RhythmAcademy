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
    "source": "midi",
    "voice": "1",
    "pitch_hz": 261.63,
    "pitch_cents_off": 0.0
  }
  ```
  - `event_type`: `"onset" | "release"`
  - `source`: `"keyboard" | "midi" | "microphone"`
  - `midi_note`: `number | null` (`0..127` para MIDI o pitch YIN detectado, `null` para teclado y micrófono rítmico)
  - `voice?`: `"1" | "2"` (activo en modo 2 manos: `KeyJ`/`Space` -> `"1"`, `KeyF` -> `"2"`)
  - `pitch_hz?`, `pitch_cents_off?`: presentes cuando `melodicPitchEnabled` está activo (YIN en micrófono o afinación temperada exacta en MIDI)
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
    subdivision_mode?: 'off' | 'eighth' | 'sixteenth' | 'triplet';
    mute_bars?: { mode: 'off' | 'periodic' | 'random'; playBars: number; muteBars: number; randomProbability?: number; seed?: number };
    count_in_beats?: number;       // default 0
    metronome_enabled?: boolean;   // default true
    beat_schedule?: Array<{ time_ms: number; accent: 'strong' | 'medium' | 'weak' | 'subdivision'; muted?: boolean; measure_index?: number }>;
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
Actualiza y persiste manualmente el offset de latencia (y opcionalmente los límites de micrófono y `device_type`). Respeta el bloqueo Docente (`locked_by_teacher`).
- **Args:** `{ payload: { latency_offset_ms: number; mic_pp_rms?: number; mic_ff_rms?: number; device_type?: 'usb_keyboard' | 'usb_midi' | 'mic' | 'bluetooth' | 'unknown' } }`
- **Retorna:** `CalibrationData`

### Comandos v2 adicionales
- **13. `audio_start_reference_playback`** (`{ payload: { count_in_duration_ms?, metronome_enabled?, events: ReferenceEvent[] } }`) — Síntesis de referencia ("Escuchar ejemplo"): Voz 1 clave (`1080/2450 Hz`), Voz 2 tom (`230 Hz` + ruido), melódico triángulo/seno (`440 * 2^((midi-69)/12)`).
- **14. `audio_stop_reference_playback`** — Detiene la reproducción de referencia.
- **15. `audio_set_wait_paused`** (`{ paused: boolean; anchorScoreMs?: number | null }`) — Congela/reanuda el transporte sample-accurate para Wait Mode.
- **16. `audio_set_two_hand_mode`** (`{ enabled: boolean }`) — Activa ruteo 2 voces (`KeyJ`/`Space` -> `"1"`, `KeyF` -> `"2"`).
- **17. `audio_set_melodic_pitch`** (`{ enabled: boolean }`) — Habilita detección de pitch YIN en vivo (mic) y frecuencia temperada en MIDI polifónico.
- **18. `audio_set_echo_gate_ms`** (`{ ms: number }`) — Configura ventana anti-eco del metrónomo sobre micrófono (default `28 ms`).
- **19. `audio_run_loopback_calibration`** — Devuelve `CalibrationResultV2` (`mode: 'loopback'`, interpolación parabólica sub-sample, `snr_db`, `confidence`).
- **20. `audio_set_calibration_device_type`** (`{ deviceType }`) — Persiste tipo de dispositivo para alertas físicas.
- **21. `audio_set_teacher_lock`** (`{ locked: boolean; pin?: string | null }`) — Bloquea/desbloquea el offset de calibración con PIN docente.
- **22. `audio_verify_teacher_pin`** (`{ pin: string }`) — Verifica el PIN docente almacenado (hash FNV-1a).
- **23. `lilypond_detect_local`** — Detección opcional de solo lectura de una instalación local de GNU LilyPond (`LILYPOND_BIN` → rutas estándar de usuario → `PATH`). Devuelve `{ available: boolean; path: string | null; version: string | null; source: string }`. En Windows usa `CREATE_NO_WINDOW` (`0x0800_0000`) para evitar destellos de consola. **Cero** binarios GPLv3/AGPLv3 se redistribuyen en el repositorio o el instalador Tauri.

---

## Compilación y pruebas nativas (Windows Tauri v2)

El backend nativo está verificado en Windows con `rustc`, `cargo` y Visual Studio 2022 Build Tools (`x64`):

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

Para compilar el ejecutable e instalador NSIS (con CSP estricta y `bundle.active: true`):

```cmd
"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 && npx --yes @tauri-apps/cli@2 build --bundles nsis
```
