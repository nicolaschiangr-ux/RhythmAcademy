pub mod audio;
pub mod input;

use crate::audio::calibration::{
    CalibrationAssistant, CalibrationData, CalibrationStatus, CalibrationTapResult,
    DEFAULT_MIC_FF_RMS, DEFAULT_MIC_PP_RMS,
};
use crate::audio::clock::{ClockSnapshot, MasterAudioClock};
use crate::audio::metronome::{AccentLevel, MetronomeConfig, ScheduledBeat};
use crate::audio::{AudioOutputHost, AudioSessionInfo};
use crate::input::keyboard::KeyboardInputHandler;
use crate::input::midi::{MidiInputManager, MidiPortInfo};
use crate::input::mic_onset::{MicCalibration, MicInputHost, MicSessionInfo, SharedMicCalibration};
use crate::input::{InputEventType, RawInputEvent};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

/// IPC event channel emitted whenever a timestamped performance event is captured.
pub const INPUT_EVENT_NAME: &str = "rhythm://input-event";
const CALIBRATION_FILENAME: &str = "calibration.json";

/// Shared application state managed by Tauri.
///
/// All fields are strictly `Send + Sync + 'static`: `cpal` streams live inside
/// dedicated audio threads owned by `AudioOutputHost` and `MicInputHost`.
pub struct AppState {
    pub clock: Arc<MasterAudioClock>,
    pub output_host: Mutex<AudioOutputHost>,
    pub keyboard: Mutex<KeyboardInputHandler>,
    pub midi: Mutex<MidiInputManager>,
    pub mic_calibration: Arc<SharedMicCalibration>,
    pub mic_host: Mutex<MicInputHost>,
    pub calibration: Mutex<CalibrationAssistant>,
}

impl Default for AppState {
    fn default() -> Self {
        let mic_calibration = Arc::new(SharedMicCalibration::new(
            DEFAULT_MIC_PP_RMS,
            DEFAULT_MIC_FF_RMS,
        ));
        Self {
            clock: Arc::new(MasterAudioClock::default()),
            output_host: Mutex::new(AudioOutputHost::new()),
            keyboard: Mutex::new(KeyboardInputHandler::new()),
            midi: Mutex::new(MidiInputManager::new()),
            mic_host: Mutex::new(MicInputHost::new(Arc::clone(&mic_calibration))),
            mic_calibration,
            calibration: Mutex::new(CalibrationAssistant::new()),
        }
    }
}

/// Optional payload for `audio_start_session`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StartSessionPayload {
    pub bpm: Option<f64>,
    pub speed_factor: Option<f64>,
    pub accent_pattern: Option<Vec<AccentLevel>>,
    pub subdivisions_per_beat: Option<u8>,
    pub count_in_beats: Option<u32>,
    pub metronome_enabled: Option<bool>,
    pub beat_schedule: Option<Vec<ScheduledBeat>>,
}

/// Optional payload for `audio_start_latency_calibration`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StartCalibrationPayload {
    pub bpm: Option<f64>,
}

/// Payload for `audio_record_key_event`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyEventPayload {
    pub event_type: InputEventType,
    #[serde(default)]
    pub key_code: Option<String>,
}

/// Payload for `audio_set_mic_calibration`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MicCalibrationPayload {
    pub pp_rms: f32,
    pub ff_rms: f32,
}

/// Payload for `audio_set_calibration`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetCalibrationPayload {
    pub latency_offset_ms: f64,
    #[serde(default)]
    pub mic_pp_rms: Option<f32>,
    #[serde(default)]
    pub mic_ff_rms: Option<f32>,
}

fn calibration_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CALIBRATION_FILENAME))
}

fn emit_input_event(app: &AppHandle, event: &RawInputEvent) {
    if let Err(err) = app.emit(INPUT_EVENT_NAME, event) {
        eprintln!("[RhythmAcademy] failed to emit {INPUT_EVENT_NAME}: {err}");
    }
}

fn lock_err<T>(msg: &str) -> impl FnOnce(T) -> String + '_ {
    move |_| format!("Failed to acquire state lock: {msg}")
}

/// Starts (or restarts) the native `cpal` output stream, master clock, and metronome.
#[tauri::command]
pub fn audio_start_session(
    state: State<'_, AppState>,
    payload: Option<StartSessionPayload>,
) -> Result<AudioSessionInfo, String> {
    let opts = payload.unwrap_or_default();
    let config = MetronomeConfig {
        enabled: opts.metronome_enabled.unwrap_or(true),
        bpm: opts.bpm.unwrap_or(120.0),
        speed_factor: opts.speed_factor.unwrap_or(1.0),
        accent_pattern: opts.accent_pattern.unwrap_or_else(|| {
            vec![
                AccentLevel::Strong,
                AccentLevel::Weak,
                AccentLevel::Weak,
                AccentLevel::Weak,
            ]
        }),
        subdivisions_per_beat: opts.subdivisions_per_beat.unwrap_or(1),
        count_in_beats: opts.count_in_beats.unwrap_or(0),
        beat_schedule: opts.beat_schedule,
    };

    if let Ok(mut kb) = state.keyboard.lock() {
        kb.reset();
    }

    let mut host = state
        .output_host
        .lock()
        .map_err(lock_err("output_host"))?;
    host.start(Arc::clone(&state.clock), config)
}

/// Stops the native audio output stream, microphone stream, and resets pressed keys.
#[tauri::command]
pub fn audio_stop_session(state: State<'_, AppState>) -> Result<ClockSnapshot, String> {
    {
        let mut host = state
            .output_host
            .lock()
            .map_err(lock_err("output_host"))?;
        host.stop(state.clock.as_ref());
    }
    if let Ok(mut mic) = state.mic_host.lock() {
        mic.stop();
    }
    if let Ok(mut kb) = state.keyboard.lock() {
        kb.reset();
    }
    Ok(state.clock.snapshot())
}

/// Returns a coherent snapshot of the sample-accurate master audio clock.
#[tauri::command]
pub fn audio_get_clock_snapshot(state: State<'_, AppState>) -> ClockSnapshot {
    state.clock.snapshot()
}

/// Stamps a keyboard `onset`/`release` event with `MasterAudioClock::now_us()` and emits it.
#[tauri::command]
pub fn audio_record_key_event(
    app: AppHandle,
    state: State<'_, AppState>,
    event_type: InputEventType,
    key_code: Option<String>,
) -> Result<Option<RawInputEvent>, String> {
    let mut kb = state.keyboard.lock().map_err(lock_err("keyboard"))?;
    let event = if let Some(code) = key_code.as_deref() {
        kb.handle_event(code, event_type, state.clock.as_ref())
    } else {
        Some(crate::input::keyboard::stamp_key_event(
            state.clock.as_ref(),
            event_type,
        ))
    };

    if let Some(ref ev) = event {
        emit_input_event(&app, ev);
    }
    Ok(event)
}

/// Lists all available native MIDI input ports via `midir`.
#[tauri::command]
pub fn audio_list_midi_ports() -> Result<Vec<MidiPortInfo>, String> {
    MidiInputManager::list_ports()
}

/// Connects to the MIDI input port at `port_index` and streams events via `"rhythm://input-event"`.
#[tauri::command]
pub fn audio_connect_midi(
    app: AppHandle,
    state: State<'_, AppState>,
    port_index: usize,
) -> Result<MidiPortInfo, String> {
    let mut midi = state.midi.lock().map_err(lock_err("midi"))?;
    let clock = Arc::clone(&state.clock);
    midi.connect(port_index, clock, move |event| {
        emit_input_event(&app, &event);
    })
}

/// Starts `cpal` microphone onset/release detection and streams events via `"rhythm://input-event"`.
#[tauri::command]
pub fn audio_start_mic(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<MicSessionInfo, String> {
    let mut mic = state.mic_host.lock().map_err(lock_err("mic_host"))?;
    let clock = Arc::clone(&state.clock);
    mic.start(clock, move |event| {
        emit_input_event(&app, &event);
    })
}

/// Updates live microphone RMS/peak dynamic normalization bounds `[pp_rms, ff_rms]`.
#[tauri::command]
pub fn audio_set_mic_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
    pp_rms: f32,
    ff_rms: f32,
) -> Result<MicCalibration, String> {
    state.mic_calibration.set(pp_rms, ff_rms);
    let updated = state.mic_calibration.get();

    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    cal.set_mic_calibration(updated.pp_rms, updated.ff_rms);
    if let Some(path) = calibration_file_path(&app) {
        let _ = cal.save_to_file(&path);
    }

    Ok(updated)
}

/// Starts the 16-beat hardware latency calibration procedure (discards first 4 taps).
#[tauri::command]
pub fn audio_start_latency_calibration(
    state: State<'_, AppState>,
    payload: Option<StartCalibrationPayload>,
) -> Result<CalibrationStatus, String> {
    let bpm = payload.and_then(|p| p.bpm).unwrap_or(100.0);

    // Ensure the native output stream and steady metronome grid are active.
    let session_config = MetronomeConfig {
        enabled: true,
        bpm,
        speed_factor: 1.0,
        accent_pattern: vec![
            AccentLevel::Strong,
            AccentLevel::Weak,
            AccentLevel::Weak,
            AccentLevel::Weak,
        ],
        subdivisions_per_beat: 1,
        count_in_beats: 0,
        beat_schedule: None,
    };

    {
        let mut host = state
            .output_host
            .lock()
            .map_err(lock_err("output_host"))?;
        host.start(Arc::clone(&state.clock), session_config)?;
    }

    let start_ms = state.clock.raw_now_ms();
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    cal.start(start_ms, bpm);
    Ok(cal.status())
}

/// Records one calibration tap using the uncompensated hardware clock time.
///
/// Automatically applies and persists the median offset upon completion of tap 16.
#[tauri::command]
pub fn audio_tap_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalibrationTapResult, String> {
    let raw_ms = state.clock.raw_now_ms();
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    let result = cal.record_tap_at(raw_ms)?;

    if result.completed {
        let data = cal.data();
        state.clock.set_calibration_offset_us(data.latency_offset_us);
        if let Some(path) = calibration_file_path(&app) {
            let _ = cal.save_to_file(&path);
        }
    }

    Ok(result)
}

/// Returns the current latency and microphone calibration data.
#[tauri::command]
pub fn audio_get_calibration(state: State<'_, AppState>) -> Result<CalibrationData, String> {
    let cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    Ok(cal.data().clone())
}

/// Manually sets and persists latency offset (and optionally mic `[pp_rms, ff_rms]`).
#[tauri::command]
pub fn audio_set_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: SetCalibrationPayload,
) -> Result<CalibrationData, String> {
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    cal.set_latency_offset_ms(payload.latency_offset_ms);
    if let (Some(pp), Some(ff)) = (payload.mic_pp_rms, payload.mic_ff_rms) {
        cal.set_mic_calibration(pp, ff);
        state.mic_calibration.set(pp, ff);
    }

    let data = cal.data().clone();
    state.clock.set_calibration_offset_us(data.latency_offset_us);
    if let Some(path) = calibration_file_path(&app) {
        let _ = cal.save_to_file(&path);
    }
    Ok(data)
}

/// Builds and launches the Tauri v2 application runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::default();

    tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            // Load persisted calibration JSON if it exists in app data directory.
            if let Some(path) = calibration_file_path(app.handle()) {
                if path.exists() {
                    let state: State<'_, AppState> = app.state();
                    if let Ok(mut cal) = state.calibration.lock() {
                        if let Ok(data) = cal.load_from_file(&path) {
                            state.clock.set_calibration_offset_us(data.latency_offset_us);
                            state.mic_calibration.set(data.mic_pp_rms, data.mic_ff_rms);
                        }
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            audio_start_session,
            audio_stop_session,
            audio_get_clock_snapshot,
            audio_record_key_event,
            audio_list_midi_ports,
            audio_connect_midi,
            audio_start_mic,
            audio_set_mic_calibration,
            audio_start_latency_calibration,
            audio_tap_calibration,
            audio_get_calibration,
            audio_set_calibration,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RhythmAcademy Tauri application");
}
