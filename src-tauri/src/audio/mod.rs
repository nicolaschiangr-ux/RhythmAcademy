pub mod calibration;
pub mod clock;
pub mod metronome;

use crate::audio::clock::MasterAudioClock;
use crate::audio::metronome::{MetronomeConfig, MetronomeEngine};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

/// Metadata describing an active `cpal` output stream session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSessionInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub host_name: String,
    pub device_name: String,
    pub sample_format: String,
}

/// Manages the dedicated audio output thread so `cpal::Stream` never crosses threads.
///
/// This keeps the Tauri `AppState` strictly `Send + Sync + 'static` on Windows WASAPI
/// (where `cpal::Stream` is not guaranteed `Send`).
pub struct AudioOutputHost {
    stop_tx: Option<Sender<()>>,
    join_handle: Option<JoinHandle<()>>,
    last_session: Option<AudioSessionInfo>,
    last_click_sample: Arc<AtomicU64>,
    wait_paused: Arc<AtomicBool>,
    pending_anchor_score_ms_bits: Arc<AtomicU64>,
    active_speed_factor: f64,
    active_count_in_ms: f64,
}

impl Default for AudioOutputHost {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioOutputHost {
    pub fn new() -> Self {
        Self {
            stop_tx: None,
            join_handle: None,
            last_session: None,
            last_click_sample: Arc::new(AtomicU64::new(u64::MAX)),
            wait_paused: Arc::new(AtomicBool::new(false)),
            pending_anchor_score_ms_bits: Arc::new(AtomicU64::new(u64::MAX)),
            active_speed_factor: 1.0,
            active_count_in_ms: 0.0,
        }
    }

    /// Lock-free atomic sample index of the most recently synthesized audible click.
    pub fn last_click_sample_handle(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.last_click_sample)
    }

    /// Pauses or resumes output scheduling for Wait Mode, optionally anchoring `score_ms`.
    pub fn set_wait_paused(
        &self,
        paused: bool,
        anchor_score_ms: Option<f64>,
        clock: &MasterAudioClock,
    ) {
        if let Some(score_ms) = anchor_score_ms {
            if score_ms.is_finite() {
                let clamped = score_ms.max(0.0);
                self.pending_anchor_score_ms_bits
                    .store(clamped.to_bits(), Ordering::Release);
                let speed = self.active_speed_factor.max(0.01);
                let target_ms = self.active_count_in_ms + (clamped / speed);
                clock.set_position_ms(target_ms);
            }
        }
        self.wait_paused.store(paused, Ordering::Release);
    }

    /// Returns whether Wait Mode currently pauses the audio transport.
    pub fn is_wait_paused(&self) -> bool {
        self.wait_paused.load(Ordering::Acquire)
    }

    /// Selects WASAPI on Windows with safe fallback to `cpal::default_host()`.
    pub fn preferred_host() -> (cpal::Host, &'static str) {
        #[cfg(target_os = "windows")]
        {
            if let Ok(host) = cpal::host_from_id(cpal::HostId::Wasapi) {
                return (host, "WASAPI");
            }
        }
        (cpal::default_host(), "Default")
    }

    /// Starts (or restarts) the `cpal` output stream and binds it to `clock`.
    pub fn start(
        &mut self,
        clock: Arc<MasterAudioClock>,
        metronome_config: MetronomeConfig,
    ) -> Result<AudioSessionInfo, String> {
        self.stop(clock.as_ref());
        self.last_click_sample.store(u64::MAX, Ordering::Release);
        self.wait_paused.store(false, Ordering::Release);
        self.pending_anchor_score_ms_bits
            .store(u64::MAX, Ordering::Release);

        let speed_factor = metronome_config.speed_factor.clamp(0.40, 1.20);
        let bpm = metronome_config.bpm.clamp(20.0, 360.0);
        let count_in_ms = metronome_config
            .count_in_duration_ms_override
            .map(|ms| ms.max(0.0))
            .unwrap_or_else(|| {
                (metronome_config.count_in_beats as f64) * 60_000.0 / (bpm * speed_factor)
            });
        self.active_speed_factor = speed_factor;
        self.active_count_in_ms = count_in_ms;

        let last_click_sample = Arc::clone(&self.last_click_sample);
        let wait_paused = Arc::clone(&self.wait_paused);
        let wait_paused_stream = Arc::clone(&wait_paused);
        let pending_anchor = Arc::clone(&self.pending_anchor_score_ms_bits);
        let (ready_tx, ready_rx) = mpsc::channel::<Result<AudioSessionInfo, String>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();

        let handle = thread::Builder::new()
            .name("rhythm-audio-output".to_string())
            .spawn(move || {
                let (host, host_name) = Self::preferred_host();
                let device = match host.default_output_device() {
                    Some(d) => d,
                    None => {
                        let _ = ready_tx.send(Err("No default audio output device found".to_string()));
                        return;
                    }
                };
                let device_name = device
                    .name()
                    .unwrap_or_else(|_| "Unknown output device".to_string());
                let supported_config = match device.default_output_config() {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("Failed to query output config: {e}")));
                        return;
                    }
                };

                let sample_format = supported_config.sample_format();
                let stream_config: cpal::StreamConfig = supported_config.into();
                let sample_rate = stream_config.sample_rate.0.max(1);
                let channels = stream_config.channels.max(1);

                clock.reset(sample_rate);

                let engine = MetronomeEngine::new(sample_rate, metronome_config)
                    .with_shared_controls(last_click_sample, wait_paused)
                    .with_wait_anchor(pending_anchor);
                let stream_result = match sample_format {
                    cpal::SampleFormat::F32 => {
                        build_typed_output_stream::<f32, _>(
                            &device,
                            &stream_config,
                            Arc::clone(&clock),
                            engine,
                            Arc::clone(&wait_paused_stream),
                            |s| s.clamp(-1.0, 1.0),
                        )
                    }
                    cpal::SampleFormat::I16 => {
                        build_typed_output_stream::<i16, _>(
                            &device,
                            &stream_config,
                            Arc::clone(&clock),
                            engine,
                            Arc::clone(&wait_paused_stream),
                            |s| (s.clamp(-1.0, 1.0) * (i16::MAX as f32)) as i16,
                        )
                    }
                    cpal::SampleFormat::U16 => {
                        build_typed_output_stream::<u16, _>(
                            &device,
                            &stream_config,
                            Arc::clone(&clock),
                            engine,
                            Arc::clone(&wait_paused_stream),
                            |s| ((s.clamp(-1.0, 1.0) * 0.5 + 0.5) * (u16::MAX as f32)) as u16,
                        )
                    }
                    other => Err(format!("Unsupported output sample format: {other:?}")),
                };

                let stream = match stream_result {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                        return;
                    }
                };

                if let Err(e) = stream.play() {
                    let _ = ready_tx.send(Err(format!("Failed to start audio output stream: {e}")));
                    return;
                }

                clock.set_running(true);
                let info = AudioSessionInfo {
                    sample_rate,
                    channels,
                    host_name: host_name.to_string(),
                    device_name,
                    sample_format: format!("{sample_format:?}"),
                };
                let _ = ready_tx.send(Ok(info));

                // Keep stream alive on this thread until stop is signaled.
                let _ = stop_rx.recv();
                drop(stream);
                clock.set_running(false);
            })
            .map_err(|e| format!("Failed to spawn audio output thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(info)) => {
                self.stop_tx = Some(stop_tx);
                self.join_handle = Some(handle);
                self.last_session = Some(info.clone());
                Ok(info)
            }
            Ok(Err(err)) => {
                let _ = handle.join();
                Err(err)
            }
            Err(_) => {
                let _ = handle.join();
                Err("Audio output thread terminated before initializing".to_string())
            }
        }
    }

    /// Stops the active output stream cleanly and joins the worker thread.
    pub fn stop(&mut self, clock: &MasterAudioClock) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
        clock.set_running(false);
    }

    /// Returns metadata for the most recent session, if any.
    pub fn last_session(&self) -> Option<&AudioSessionInfo> {
        self.last_session.as_ref()
    }
}

impl Drop for AudioOutputHost {
    fn drop(&mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

fn build_typed_output_stream<T, F>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    clock: Arc<MasterAudioClock>,
    mut metronome: MetronomeEngine,
    wait_paused: Arc<AtomicBool>,
    convert: F,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    F: Fn(f32) -> T + Send + 'static,
{
    let channels = config.channels.max(1) as usize;
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                let frames = (data.len() / channels) as u64;
                for frame in data.chunks_mut(channels) {
                    let s = metronome.render_sample();
                    let converted = convert(s);
                    for sample in frame.iter_mut() {
                        *sample = converted;
                    }
                }
                // MasterAudioClock advances exclusively inside the cpal output callback
                // unless Wait Mode explicitly pauses transport.
                if !wait_paused.load(Ordering::Acquire) {
                    clock.advance_samples(frames);
                }
            },
            |err| {
                eprintln!("[RhythmAcademy] cpal output stream error: {err}");
            },
            None,
        )
        .map_err(|e| format!("Failed to build output stream: {e}"))
}
