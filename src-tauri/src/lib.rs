pub mod audio;
pub mod input;

use crate::audio::calibration::{
    CalibrationAssistant, CalibrationData, CalibrationDeviceType, CalibrationQuality,
    CalibrationResultV2, CalibrationStatus, CalibrationTapResult, DEFAULT_MIC_FF_RMS,
    DEFAULT_MIC_PP_RMS,
};
use crate::audio::clock::{ClockSnapshot, MasterAudioClock};
use crate::audio::metronome::{
    AccentLevel, MetronomeConfig, MuteBarsConfig, ReferenceEvent, ScheduledBeat, SubdivisionMode,
};
use crate::audio::{AudioOutputHost, AudioSessionInfo};
use crate::input::keyboard::KeyboardInputHandler;
use crate::input::mic_onset::{
    MicCalibration, MicInputHost, MicSessionInfo, SharedMicCalibration, SharedMicDspControls,
};
use crate::input::midi::{MidiInputManager, MidiPortInfo};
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
    pub mic_controls: Arc<SharedMicDspControls>,
    pub mic_host: Mutex<MicInputHost>,
    pub calibration: Mutex<CalibrationAssistant>,
}

impl Default for AppState {
    fn default() -> Self {
        let mic_calibration = Arc::new(SharedMicCalibration::new(
            DEFAULT_MIC_PP_RMS,
            DEFAULT_MIC_FF_RMS,
        ));
        let output_host = AudioOutputHost::new();
        let mic_controls = Arc::new(SharedMicDspControls::new(
            output_host.last_click_sample_handle(),
        ));
        Self {
            clock: Arc::new(MasterAudioClock::default()),
            output_host: Mutex::new(output_host),
            keyboard: Mutex::new(KeyboardInputHandler::new()),
            midi: Mutex::new(MidiInputManager::new()),
            mic_host: Mutex::new(MicInputHost::new(
                Arc::clone(&mic_calibration),
                Arc::clone(&mic_controls),
            )),
            mic_calibration,
            mic_controls,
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
    pub subdivision_mode: Option<SubdivisionMode>,
    pub mute_bars: Option<MuteBarsConfig>,
    pub count_in_beats: Option<u32>,
    pub count_in_duration_ms: Option<f64>,
    pub metronome_enabled: Option<bool>,
    pub beat_schedule: Option<Vec<ScheduledBeat>>,
    pub beat_schedule_is_absolute_ms: Option<bool>,
}

/// Payload for `audio_start_reference_playback`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StartReferencePlaybackPayload {
    pub bpm: Option<f64>,
    pub speed_factor: Option<f64>,
    pub count_in_beats: Option<u32>,
    pub count_in_duration_ms: Option<f64>,
    pub metronome_enabled: Option<bool>,
    pub accent_pattern: Option<Vec<AccentLevel>>,
    pub beat_schedule: Option<Vec<ScheduledBeat>>,
    pub beat_schedule_is_absolute_ms: Option<bool>,
    pub events: Vec<ReferenceEvent>,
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
    #[serde(default)]
    pub device_type: Option<CalibrationDeviceType>,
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

pub mod commands {
    use super::*;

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
        subdivision_mode: opts.subdivision_mode.unwrap_or_default(),
        mute_bars: opts.mute_bars,
        count_in_beats: opts.count_in_beats.unwrap_or(0),
        beat_schedule: opts.beat_schedule,
        beat_schedule_is_absolute_ms: opts.beat_schedule_is_absolute_ms.unwrap_or(false),
        reference_schedule: None,
        count_in_duration_ms_override: opts.count_in_duration_ms,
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

/// Builds the metronome configuration for reference playback ("Escuchar ejemplo"),
/// unconditionally disabling `mute_bars` and forcing `muted = false` on all scheduled beats.
pub(crate) fn build_reference_metronome_config(
    payload: StartReferencePlaybackPayload,
) -> MetronomeConfig {
    let count_in_beats = payload.count_in_beats.unwrap_or(0);
    let enable_metronome = payload.metronome_enabled.unwrap_or(false) || count_in_beats > 0;
    let sanitized_schedule = payload.beat_schedule.map(|schedule| {
        schedule
            .into_iter()
            .map(|mut beat| {
                beat.muted = false;
                beat
            })
            .collect()
    });
    MetronomeConfig {
        enabled: enable_metronome,
        bpm: payload.bpm.unwrap_or(120.0),
        speed_factor: payload.speed_factor.unwrap_or(1.0),
        accent_pattern: payload.accent_pattern.unwrap_or_else(|| {
            vec![
                AccentLevel::Strong,
                AccentLevel::Weak,
                AccentLevel::Weak,
                AccentLevel::Weak,
            ]
        }),
        mute_bars: None,
        count_in_beats,
        beat_schedule: sanitized_schedule,
        beat_schedule_is_absolute_ms: payload.beat_schedule_is_absolute_ms.unwrap_or(false),
        reference_schedule: Some(payload.events),
        count_in_duration_ms_override: payload.count_in_duration_ms,
        ..Default::default()
    }
}

/// Starts synthesized reference playback ("Escuchar ejemplo") on the native output stream.
#[tauri::command]
pub fn audio_start_reference_playback(
    state: State<'_, AppState>,
    payload: StartReferencePlaybackPayload,
) -> Result<AudioSessionInfo, String> {
    let config = build_reference_metronome_config(payload);

    let mut host = state
        .output_host
        .lock()
        .map_err(lock_err("output_host"))?;
    host.start(Arc::clone(&state.clock), config)
}

/// Stops reference playback and returns the clock snapshot.
#[tauri::command]
pub fn audio_stop_reference_playback(state: State<'_, AppState>) -> Result<ClockSnapshot, String> {
    let mut host = state
        .output_host
        .lock()
        .map_err(lock_err("output_host"))?;
    host.stop(state.clock.as_ref());
    Ok(state.clock.snapshot())
}

/// Pauses or resumes Wait Mode transport on the native output stream.
#[tauri::command]
pub fn audio_set_wait_paused(
    state: State<'_, AppState>,
    paused: bool,
    _anchor_score_ms: Option<f64>,
) -> Result<(), String> {
    let host = state
        .output_host
        .lock()
        .map_err(lock_err("output_host"))?;
    host.set_wait_paused(paused);
    Ok(())
}

/// Enables or disables two-hand voice routing (`KeyJ`->`"1"`, `KeyF`->`"2"`, `Space`->`"1"`).
#[tauri::command]
pub fn audio_set_two_hand_mode(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    let mut kb = state.keyboard.lock().map_err(lock_err("keyboard"))?;
    kb.set_two_hand_mode(enabled);
    Ok(())
}

/// Enables or disables live melodic pitch detection (YIN on mic, equal temperament on MIDI).
#[tauri::command]
pub fn audio_set_melodic_pitch(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    state.mic_controls.set_melodic_pitch(enabled);
    if let Ok(midi) = state.midi.lock() {
        midi.set_melodic_pitch_enabled(enabled);
    }
    Ok(())
}

/// Updates the anti-echo gate window in milliseconds (default 28 ms) applied after clicks.
#[tauri::command]
pub fn audio_set_echo_gate_ms(state: State<'_, AppState>, ms: f32) -> Result<(), String> {
    state.mic_controls.set_echo_gate_ms(ms);
    Ok(())
}

/// Stops the native audio output stream, microphone stream, cancels active calibration,
/// and resets pressed keys.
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
    if let Ok(mut cal) = state.calibration.lock() {
        cal.stop();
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
        ..Default::default()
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

/// Stops any active calibration metronome output and marks the assistant inactive (idempotent).
pub fn stop_calibration_on_state(state: &AppState) -> Result<ClockSnapshot, String> {
    {
        let mut host = state
            .output_host
            .lock()
            .map_err(lock_err("output_host"))?;
        host.stop(state.clock.as_ref());
    }
    {
        let mut cal = state
            .calibration
            .lock()
            .map_err(lock_err("calibration"))?;
        cal.stop();
    }
    Ok(state.clock.snapshot())
}

/// Records one calibration tap at `raw_ms`, persists valid unlocked offsets, and ALWAYS stops
/// the native metronome output stream once all 16 taps complete (accepted OR rejected).
pub fn record_calibration_tap_on_state(
    state: &AppState,
    raw_ms: f64,
    save_path: Option<&std::path::Path>,
) -> Result<CalibrationTapResult, String> {
    let result = {
        let mut cal = state
            .calibration
            .lock()
            .map_err(lock_err("calibration"))?;
        let res = cal.record_tap_at(raw_ms)?;

        if res.completed {
            let should_persist = res
                .result_v2
                .as_ref()
                .map(|r| r.quality != CalibrationQuality::Unstable && !r.locked_by_teacher)
                .unwrap_or(false);
            if should_persist {
                let data = cal.data();
                state.clock.set_calibration_offset_us(data.latency_offset_us);
                if let Some(path) = save_path {
                    let _ = cal.save_to_file(path);
                }
            }
        }

        res
    };

    // Unconditionally stop the native metronome when calibration finishes (accepted OR rejected).
    // Lock `calibration` was already dropped above to prevent lock-order deadlocks.
    if result.completed {
        let mut host = state
            .output_host
            .lock()
            .map_err(lock_err("output_host"))?;
        host.stop(state.clock.as_ref());
    }

    Ok(result)
}

/// Records one calibration tap using the uncompensated hardware clock time.
///
/// Enforces v2 stability guard (`MAD/SD <= 18 ms`), teacher lock before persisting,
/// and unconditionally stops the native metronome once all 16 taps complete.
#[tauri::command]
pub fn audio_tap_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CalibrationTapResult, String> {
    let raw_ms = state.clock.raw_now_ms();
    let save_path = calibration_file_path(&app);
    record_calibration_tap_on_state(&state, raw_ms, save_path.as_deref())
}

/// Runs native acoustic loopback calibration (placeholder hook returning structured v2 result
/// when full-duplex WASAPI loopback capture is unavailable).
#[tauri::command]
pub fn audio_run_loopback_calibration(
    state: State<'_, AppState>,
) -> Result<CalibrationResultV2, String> {
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    let locked = cal.data().locked_by_teacher;
    let res = CalibrationResultV2 {
        mode: "loopback".to_string(),
        offset_ms: cal.data().latency_offset_ms,
        mad_ms: 0.0,
        iqr_ms: 0.0,
        std_dev_ms: 0.0,
        sample_count: 0,
        device_type: CalibrationDeviceType::Mic,
        quality: CalibrationQuality::Unstable,
        warning: Some(
            "Usa la calibración loopback en el modo Web Audio o ejecuta la calibración acústica manual."
                .to_string(),
        ),
        locked_by_teacher: locked,
        snr_db: Some(0.0),
        confidence: Some(0.0),
        raw_errors_ms: Some(Vec::new()),
    };
    Ok(cal.apply_loopback_result(res))
}

/// Sets the calibration device type used for physical latency range validation.
#[tauri::command]
pub fn audio_set_calibration_device_type(
    app: AppHandle,
    state: State<'_, AppState>,
    device_type: CalibrationDeviceType,
) -> Result<(), String> {
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    cal.set_device_type(device_type);
    if let Some(path) = calibration_file_path(&app) {
        let _ = cal.save_to_file(&path);
    }
    Ok(())
}

/// Locks or unlocks calibration offset updates with an optional teacher PIN.
#[tauri::command]
pub fn audio_set_teacher_lock(
    app: AppHandle,
    state: State<'_, AppState>,
    locked: bool,
    pin: Option<String>,
) -> Result<bool, String> {
    let mut cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    let ok = cal.set_teacher_lock(locked, pin.as_deref());
    if ok {
        if let Some(path) = calibration_file_path(&app) {
            let _ = cal.save_to_file(&path);
        }
    }
    Ok(ok)
}

/// Verifies whether `pin` matches the stored teacher lock PIN.
#[tauri::command]
pub fn audio_verify_teacher_pin(state: State<'_, AppState>, pin: String) -> Result<bool, String> {
    let cal = state
        .calibration
        .lock()
        .map_err(lock_err("calibration"))?;
    Ok(cal.verify_teacher_pin(&pin))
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
    if let Some(device_type) = payload.device_type {
        cal.set_device_type(device_type);
    }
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

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct LocalLilyPondStatus {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: String,
}

/// Resolves optional local GNU LilyPond binary candidates without bundling any
/// GPLv3/AGPLv3 runtime inside the Tauri package.
pub fn resolve_lilypond_candidates(env_override: Option<String>) -> Vec<(std::path::PathBuf, &'static str)> {
    let mut candidates = Vec::new();
    if let Some(raw) = env_override {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            candidates.push((std::path::PathBuf::from(trimmed), "env:LILYPOND_BIN"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let profile_path = std::path::PathBuf::from(profile);
            let dev_tools = profile_path.join("01_Dev").join("Tools");
            candidates.push((
                dev_tools
                    .join("lilypond-2.26.0-mingw-x86_64")
                    .join("lilypond-2.26.0")
                    .join("bin")
                    .join("lilypond.exe"),
                "local-dev-tools-nested",
            ));
            candidates.push((
                dev_tools
                    .join("lilypond-2.26.0-mingw-x86_64")
                    .join("bin")
                    .join("lilypond.exe"),
                "local-dev-tools",
            ));

            let downloads = profile_path.join("Downloads");
            candidates.push((
                downloads
                    .join("lilypond-2.26.0-mingw-x86_64")
                    .join("lilypond-2.26.0")
                    .join("bin")
                    .join("lilypond.exe"),
                "local-downloads-nested",
            ));
            candidates.push((
                downloads
                    .join("lilypond-2.26.0-mingw-x86_64")
                    .join("bin")
                    .join("lilypond.exe"),
                "local-downloads",
            ));
        }
        candidates.push((std::path::PathBuf::from("lilypond.exe"), "PATH"));
    }

    #[cfg(not(target_os = "windows"))]
    {
        candidates.push((std::path::PathBuf::from("/usr/bin/lilypond"), "system-usr-bin"));
        candidates.push((std::path::PathBuf::from("/usr/local/bin/lilypond"), "system-usr-local-bin"));
        candidates.push((std::path::PathBuf::from("lilypond"), "PATH"));
    }

    candidates
}

pub(crate) fn probe_lilypond_version(bin: &std::path::Path) -> Option<String> {
    let mut cmd = std::process::Command::new(bin);
    cmd.arg("--version");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let first_line = text.lines().next()?.trim();
    if first_line.is_empty() {
        None
    } else {
        Some(first_line.to_string())
    }
}

pub fn detect_lilypond_from_candidates(
    candidates: &[(std::path::PathBuf, &'static str)],
) -> LocalLilyPondStatus {
    for (candidate, source) in candidates {
        if let Some(version) = probe_lilypond_version(candidate) {
            return LocalLilyPondStatus {
                available: true,
                path: Some(candidate.to_string_lossy().to_string()),
                version: Some(version),
                source: (*source).to_string(),
            };
        }
    }
    LocalLilyPondStatus {
        available: false,
        path: None,
        version: None,
        source: "none".to_string(),
    }
}

pub fn detect_lilypond_with_env(env_override: Option<String>) -> LocalLilyPondStatus {
    let candidates = resolve_lilypond_candidates(env_override);
    detect_lilypond_from_candidates(&candidates)
}

/// Optional read-only detection of a user-installed local GNU LilyPond binary.
#[tauri::command]
pub fn lilypond_detect_local() -> LocalLilyPondStatus {
    let env_bin = std::env::var("LILYPOND_BIN").ok();
    detect_lilypond_with_env(env_bin)
}
}

/// Builds and launches the Tauri v2 application runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::default();

    tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            if let Some(path) = calibration_file_path(app.handle()) {
                if path.exists() {
                    let state: State<'_, AppState> = app.state();
                    if let Ok(mut cal) = state.calibration.lock() {
                        if let Ok(data) = cal.load_from_file(&path) {
                            state.clock.set_calibration_offset_us(data.latency_offset_us);
                            state.mic_calibration.set(data.mic_pp_rms, data.mic_ff_rms);
                        }
                    };
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::audio_start_session,
            commands::audio_stop_session,
            commands::audio_start_reference_playback,
            commands::audio_stop_reference_playback,
            commands::audio_set_wait_paused,
            commands::audio_set_two_hand_mode,
            commands::audio_set_melodic_pitch,
            commands::audio_set_echo_gate_ms,
            commands::audio_get_clock_snapshot,
            commands::audio_record_key_event,
            commands::audio_list_midi_ports,
            commands::audio_connect_midi,
            commands::audio_start_mic,
            commands::audio_set_mic_calibration,
            commands::audio_start_latency_calibration,
            commands::audio_tap_calibration,
            commands::audio_run_loopback_calibration,
            commands::audio_set_calibration_device_type,
            commands::audio_set_teacher_lock,
            commands::audio_verify_teacher_pin,
            commands::audio_get_calibration,
            commands::audio_set_calibration,
            commands::lilypond_detect_local,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RhythmAcademy Tauri application");
}

#[cfg(test)]
mod tests {
    use super::commands::{
        detect_lilypond_from_candidates, detect_lilypond_with_env, probe_lilypond_version,
        resolve_lilypond_candidates,
    };

    #[test]
    fn env_override_has_highest_priority_for_lilypond_detection() {
        let candidates = resolve_lilypond_candidates(Some("C:\\custom\\lilypond.exe".to_string()));
        assert!(!candidates.is_empty());
        assert_eq!(candidates[0].1, "env:LILYPOND_BIN");
        assert_eq!(candidates[0].0.to_string_lossy(), "C:\\custom\\lilypond.exe");
    }

    #[test]
    fn missing_lilypond_binary_reports_none_gracefully() {
        let missing = std::path::Path::new("non_existent_lilypond_binary_ra_check.exe");
        assert!(probe_lilypond_version(missing).is_none());
    }

    #[test]
    fn detect_lilypond_from_missing_candidates_fails_cleanly() {
        let candidates = vec![(
            std::path::PathBuf::from("non_existent_lilypond_a_ra_check.exe"),
            "env:LILYPOND_BIN",
        )];
        let status = detect_lilypond_from_candidates(&candidates);
        assert!(!status.available);
        assert!(status.path.is_none());
        assert!(status.version.is_none());
        assert_eq!(status.source, "none");
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn dev_tools_precedes_downloads_fallback_on_windows() {
        let candidates = resolve_lilypond_candidates(Some("C:\\custom\\lilypond.exe".to_string()));
        let sources: Vec<&'static str> = candidates.iter().map(|(_, s)| *s).collect();
        assert_eq!(
            sources,
            vec![
                "env:LILYPOND_BIN",
                "local-dev-tools-nested",
                "local-dev-tools",
                "local-downloads-nested",
                "local-downloads",
                "PATH",
            ]
        );
    }

    #[test]
    fn detect_local_lilypond_2_26_when_installed() {
        let dev_tools_path = std::path::Path::new(
            r"C:\Users\Nico Chiang\01_Dev\Tools\lilypond-2.26.0-mingw-x86_64\lilypond-2.26.0\bin\lilypond.exe",
        );
        let downloads_path = std::path::Path::new(
            r"C:\Users\Nico Chiang\Downloads\lilypond-2.26.0-mingw-x86_64\lilypond-2.26.0\bin\lilypond.exe",
        );
        let verified_path = if dev_tools_path.exists() {
            dev_tools_path
        } else if downloads_path.exists() {
            downloads_path
        } else {
            // Skip cleanly on CI runners without local GNU LilyPond installed.
            return;
        };

        let by_env = detect_lilypond_with_env(Some(verified_path.to_string_lossy().to_string()));
        assert!(by_env.available, "expected LILYPOND_BIN detection to succeed");
        assert_eq!(by_env.source, "env:LILYPOND_BIN");
        assert!(
            by_env.version.as_deref().unwrap_or("").contains("2.26.0"),
            "unexpected version: {:?}",
            by_env.version
        );

        let by_scan = detect_lilypond_with_env(None);
        assert!(by_scan.available, "expected automatic local scan to succeed");
        assert!(by_scan.path.is_some());
        if dev_tools_path.exists() {
            assert_eq!(by_scan.source, "local-dev-tools-nested");
            assert!(
                by_scan.path.as_deref().unwrap_or("").contains(r"01_Dev\Tools"),
                "expected scanned path under 01_Dev\\Tools, got: {:?}",
                by_scan.path
            );
        }
        assert!(
            by_scan.version.as_deref().unwrap_or("").contains("2.26.0"),
            "unexpected scanned version: {:?}",
            by_scan.version
        );
    }

    #[test]
    fn calibration_completion_stops_clock_when_accepted() {
        use super::audio::calibration::{CalibrationDeviceType, CalibrationQuality};
        use super::commands::record_calibration_tap_on_state;
        use super::AppState;

        let state = AppState::default();
        {
            let mut cal = state.calibration.lock().unwrap();
            cal.set_device_type(CalibrationDeviceType::UsbKeyboard);
            cal.start(0.0, 100.0); // 600 ms per beat
        }
        state.clock.set_running(true);

        let mut last_res = None;
        for beat in 0..16 {
            let tap_ms = beat as f64 * 600.0 + 20.0;
            last_res = Some(record_calibration_tap_on_state(&state, tap_ms, None).unwrap());
        }

        let final_res = last_res.expect("expected final tap result");
        assert!(final_res.completed);
        let v2 = final_res.result_v2.expect("expected v2 result");
        assert_eq!(v2.quality, CalibrationQuality::Valid);
        assert!(!state.clock.snapshot().is_running);
        assert_eq!(state.clock.calibration_offset_us(), 20_000);
        assert!(!state.calibration.lock().unwrap().status().active);
    }

    #[test]
    fn calibration_completion_stops_clock_when_rejected_unstable() {
        use super::audio::calibration::{CalibrationDeviceType, CalibrationQuality};
        use super::commands::record_calibration_tap_on_state;
        use super::AppState;

        let state = AppState::default();
        {
            let mut cal = state.calibration.lock().unwrap();
            cal.set_device_type(CalibrationDeviceType::UsbMidi);
            cal.set_latency_offset_ms(12.0);
            state.clock.set_calibration_offset_us(12_000);
            cal.start(0.0, 100.0); // 600 ms per beat
        }
        state.clock.set_running(true);

        let mut last_res = None;
        for beat in 0..16 {
            let jitter = if beat % 2 == 0 { 120.0 } else { -120.0 };
            let tap_ms = beat as f64 * 600.0 + jitter;
            last_res = Some(record_calibration_tap_on_state(&state, tap_ms, None).unwrap());
        }

        let final_res = last_res.expect("expected final tap result");
        assert!(final_res.completed);
        let v2 = final_res.result_v2.expect("expected v2 result");
        assert_eq!(v2.quality, CalibrationQuality::Unstable);
        assert!(!state.clock.snapshot().is_running);
        assert_eq!(state.clock.calibration_offset_us(), 12_000);
        assert!((state.calibration.lock().unwrap().data().latency_offset_ms - 12.0).abs() < 1e-6);
        assert!(!state.calibration.lock().unwrap().status().active);
    }

    #[test]
    fn calibration_stop_is_idempotent_and_cancels_active_session() {
        use super::commands::{record_calibration_tap_on_state, stop_calibration_on_state};
        use super::AppState;

        let state = AppState::default();
        state.calibration.lock().unwrap().start(0.0, 100.0);
        state.clock.set_running(true);

        for beat in 0..5 {
            record_calibration_tap_on_state(&state, beat as f64 * 600.0 + 10.0, None).unwrap();
        }
        assert!(state.calibration.lock().unwrap().status().active);

        let snap1 = stop_calibration_on_state(&state).unwrap();
        let snap2 = stop_calibration_on_state(&state).unwrap();
        assert!(!snap1.is_running);
        assert!(!snap2.is_running);
        assert!(!state.calibration.lock().unwrap().status().active);
        assert!(record_calibration_tap_on_state(&state, 5.0 * 600.0 + 10.0, None).is_err());
    }

    #[test]
    fn reference_playback_config_never_mutes_scheduled_beats() {
        use super::audio::metronome::{AccentLevel, MetronomeEngine, ScheduledBeat};
        use super::commands::build_reference_metronome_config;
        use super::StartReferencePlaybackPayload;

        let payload = StartReferencePlaybackPayload {
            bpm: Some(120.0),
            speed_factor: Some(1.0),
            count_in_beats: Some(1),
            count_in_duration_ms: Some(500.0),
            metronome_enabled: Some(true),
            accent_pattern: Some(vec![AccentLevel::Strong, AccentLevel::Weak]),
            beat_schedule: Some(vec![
                ScheduledBeat { time_ms: 0.0, accent: AccentLevel::Strong, muted: true, measure_index: Some(0) },
                ScheduledBeat { time_ms: 500.0, accent: AccentLevel::Strong, muted: true, measure_index: Some(1) },
                ScheduledBeat { time_ms: 1000.0, accent: AccentLevel::Weak, muted: true, measure_index: Some(2) },
                ScheduledBeat { time_ms: 1500.0, accent: AccentLevel::Strong, muted: true, measure_index: Some(3) },
            ]),
            beat_schedule_is_absolute_ms: Some(true),
            events: vec![],
        };

        let config = build_reference_metronome_config(payload);
        assert!(config.mute_bars.is_none());
        assert!(config.beat_schedule_is_absolute_ms);
        assert!(config
            .beat_schedule
            .as_ref()
            .unwrap()
            .iter()
            .all(|b| !b.muted));

        let mut engine = MetronomeEngine::new(48_000, config);
        for _ in 0..(48_000 * 2) {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 4);
    }
}
