use crate::audio::calibration::{DEFAULT_MIC_FF_RMS, DEFAULT_MIC_PP_RMS};
use crate::audio::clock::MasterAudioClock;
use crate::input::{InputEventType, InputSource, RawInputEvent};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

pub const FFT_SIZE: usize = 512;
pub const HOP_SIZE: usize = 128;
pub const ENERGY_WINDOW_MS: f64 = 30.0;
pub const FLUX_HISTORY_LEN: usize = 21;
pub const DEFAULT_ECHO_GATE_MS: f32 = 28.0;
pub const YIN_WINDOW_SIZE: usize = 2048;
pub const YIN_HOP_SIZE: usize = 256;
pub const LEGATO_MIN_CLARITY: f32 = 0.80;
pub const LEGATO_DELTA_CENTS: f64 = 60.0;
pub const LEGATO_CANDIDATE_TOLERANCE_CENTS: f64 = 45.0;
pub const LEGATO_SUSTAIN_MS: f64 = 40.0;
pub const STABLE_WINDOW_START_MS: f64 = 40.0;
pub const STABLE_WINDOW_END_MS: f64 = 20.0;
pub const STABLE_WINDOW_MIN_SAMPLES: usize = 3;

#[inline]
fn freq_to_exact_cents(freq_hz: f32) -> f64 {
    100.0 * (69.0 + 12.0 * (freq_hz as f64 / 440.0).log2())
}

#[inline]
fn exact_cents_to_pitch(exact_cents: f64) -> (f32, u8, f32) {
    let exact_midi = exact_cents / 100.0;
    let midi_note = exact_midi.round().clamp(0.0, 127.0) as u8;
    let cents_off = (((exact_midi - midi_note as f64) * 1000.0).round() / 10.0) as f32;
    let freq_hz = (440.0 * 2.0_f64.powf((exact_midi - 69.0) / 12.0)) as f32;
    (freq_hz, midi_note, cents_off)
}

fn median_f64(values: &mut [f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = values.len() / 2;
    if values.len() % 2 == 1 {
        Some(values[mid])
    } else {
        Some(0.5 * (values[mid - 1] + values[mid]))
    }
}

/// Converts a frequency in Hz to nearest MIDI note and cents deviation relative to `A4 = 440 Hz`.
pub fn frequency_to_midi_cents(freq_hz: f32) -> (u8, f32) {
    if !freq_hz.is_finite() || freq_hz <= 0.0 {
        return (0, 0.0);
    }
    let exact_midi = 69.0 + 12.0 * (freq_hz / 440.0).log2();
    let midi_rounded = exact_midi.round();
    let cents_off = ((exact_midi - midi_rounded) * 1000.0).round() / 10.0;
    (midi_rounded.clamp(0.0, 127.0) as u8, cents_off)
}

/// Full YIN fundamental frequency detector returning `(freq_hz, midi_note, cents_off, clarity)`.
pub fn detect_pitch_yin(
    samples: &[f32],
    sample_rate: u32,
    threshold: f32,
    min_freq_hz: f32,
    max_freq_hz: f32,
) -> Option<(f32, u8, f32, f32)> {
    if samples.len() < 32 || sample_rate == 0 {
        return None;
    }
    let sr = sample_rate as f64;
    let min_f = (min_freq_hz.max(20.0)) as f64;
    let max_f = (max_freq_hz.min(sample_rate as f32 * 0.45)) as f64;
    if max_f <= min_f {
        return None;
    }

    let rms = (samples.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / samples.len() as f64).sqrt();
    if rms < 0.008 {
        return None;
    }

    let tau_min = (sr / max_f).floor().max(2.0) as usize;
    let tau_max = (samples.len() / 2).min((sr / min_f).ceil() as usize);
    if tau_max <= tau_min + 2 {
        return None;
    }
    let win_len = samples.len() - tau_max;
    if win_len < 16 {
        return None;
    }

    let mut diff = vec![0.0_f64; tau_max + 1];
    let mut cmndf = vec![0.0_f64; tau_max + 1];
    cmndf[0] = 1.0;

    let mut running_sum = 0.0_f64;
    for tau in 1..=tau_max {
        let mut sum = 0.0_f64;
        for j in 0..win_len {
            let d = samples[j] as f64 - samples[j + tau] as f64;
            sum += d * d;
        }
        diff[tau] = sum;
        running_sum += sum;
        cmndf[tau] = if running_sum > 0.0 {
            (sum * tau as f64) / running_sum
        } else {
            1.0
        };
    }

    let thresh = threshold as f64;
    let mut tau_est: Option<usize> = None;
    for tau in tau_min..=tau_max {
        if cmndf[tau] < thresh {
            let mut best = tau;
            while best + 1 <= tau_max && cmndf[best + 1] < cmndf[best] {
                best += 1;
            }
            tau_est = Some(best);
            break;
        }
    }

    let tau_best = tau_est?;
    let mut better_tau = tau_best as f64;
    if tau_best > 1 && tau_best < tau_max {
        let s0 = diff[tau_best - 1];
        let s1 = diff[tau_best];
        let s2 = diff[tau_best + 1];
        let denom = 2.0 * (s0 - 2.0 * s1 + s2);
        if denom.abs() > 1e-18 {
            let shift = (s0 - s2) / denom;
            if (-1.0..=1.0).contains(&shift) {
                better_tau = tau_best as f64 + shift;
            }
        }
    }

    let freq_hz = (sr / better_tau) as f32;
    if !freq_hz.is_finite() || (freq_hz as f64) < min_f * 0.9 || (freq_hz as f64) > max_f * 1.1 {
        return None;
    }
    let clarity = (1.0 - cmndf[tau_best]).clamp(0.0, 1.0) as f32;
    let (midi_note, cents_off) = frequency_to_midi_cents(freq_hz);
    Some((freq_hz, midi_note, cents_off, clarity))
}

/// Shared lock-free runtime switches for live microphone DSP.
#[derive(Debug)]
pub struct SharedMicDspControls {
    pub melodic_pitch_enabled: AtomicBool,
    echo_gate_ms_bits: AtomicU32,
    pub last_click_sample: Arc<AtomicU64>,
}

impl SharedMicDspControls {
    pub fn new(last_click_sample: Arc<AtomicU64>) -> Self {
        Self {
            melodic_pitch_enabled: AtomicBool::new(false),
            echo_gate_ms_bits: AtomicU32::new(DEFAULT_ECHO_GATE_MS.to_bits()),
            last_click_sample,
        }
    }

    pub fn set_melodic_pitch(&self, enabled: bool) {
        self.melodic_pitch_enabled.store(enabled, Ordering::Release);
    }

    pub fn melodic_pitch_enabled(&self) -> bool {
        self.melodic_pitch_enabled.load(Ordering::Acquire)
    }

    pub fn set_echo_gate_ms(&self, ms: f32) {
        let clamped = ms.clamp(0.0, 120.0);
        self.echo_gate_ms_bits.store(clamped.to_bits(), Ordering::Release);
    }

    pub fn echo_gate_ms(&self) -> f32 {
        f32::from_bits(self.echo_gate_ms_bits.load(Ordering::Acquire))
    }

    pub fn is_inside_echo_gate(&self, current_sample: u64, sample_rate: u32) -> bool {
        let gate_ms = self.echo_gate_ms();
        if gate_ms <= 0.0 {
            return false;
        }
        let last = self.last_click_sample.load(Ordering::Acquire);
        if last == u64::MAX || current_sample < last {
            return false;
        }
        let gate_samples = ((sample_rate as f32) * (gate_ms / 1000.0)) as u64;
        current_sample.saturating_sub(last) < gate_samples
    }
}

/// Dynamic calibration bounds for microphone RMS/peak velocity normalization.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct MicCalibration {
    pub pp_rms: f32,
    pub ff_rms: f32,
}

impl Default for MicCalibration {
    fn default() -> Self {
        Self {
            pp_rms: DEFAULT_MIC_PP_RMS,
            ff_rms: DEFAULT_MIC_FF_RMS,
        }
    }
}

/// Shared lock-free dynamic bounds readable directly from the `cpal` input callback.
#[derive(Debug)]
pub struct SharedMicCalibration {
    pp_rms_bits: AtomicU32,
    ff_rms_bits: AtomicU32,
}

impl SharedMicCalibration {
    pub fn new(pp_rms: f32, ff_rms: f32) -> Self {
        let safe_pp = pp_rms.max(1e-5);
        let safe_ff = ff_rms.max(safe_pp + 1e-4);
        Self {
            pp_rms_bits: AtomicU32::new(safe_pp.to_bits()),
            ff_rms_bits: AtomicU32::new(safe_ff.to_bits()),
        }
    }

    pub fn set(&self, pp_rms: f32, ff_rms: f32) {
        let safe_pp = pp_rms.max(1e-5);
        let safe_ff = ff_rms.max(safe_pp + 1e-4);
        self.pp_rms_bits.store(safe_pp.to_bits(), Ordering::Release);
        self.ff_rms_bits.store(safe_ff.to_bits(), Ordering::Release);
    }

    pub fn get(&self) -> MicCalibration {
        let pp_rms = f32::from_bits(self.pp_rms_bits.load(Ordering::Acquire));
        let ff_rms = f32::from_bits(self.ff_rms_bits.load(Ordering::Acquire));
        MicCalibration { pp_rms, ff_rms }
    }
}

/// Metadata returned when microphone capture starts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MicSessionInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub device_name: String,
    pub sample_format: String,
    pub calibration: MicCalibration,
}

/// Tuning parameters for `MicOnsetDetector`.
#[derive(Debug, Clone)]
pub struct MicOnsetConfig {
    pub sample_rate: u32,
    pub pp_rms: f32,
    pub ff_rms: f32,
    pub flux_threshold_multiplier: f32,
    pub min_flux_floor: f32,
    pub release_ratio: f32,
    pub release_hold_frames: usize,
    pub refractory_ms: f64,
    pub melodic_pitch_enabled: bool,
    pub yin_threshold: f32,
}

impl MicOnsetConfig {
    pub fn with_sample_rate(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(1),
            pp_rms: DEFAULT_MIC_PP_RMS,
            ff_rms: DEFAULT_MIC_FF_RMS,
            flux_threshold_multiplier: 2.6,
            min_flux_floor: 0.015,
            release_ratio: 0.28,
            release_hold_frames: 4,
            refractory_ms: 45.0,
            melodic_pitch_enabled: false,
            yin_threshold: 0.12,
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct TimedPitchSample {
    timestamp_us: u64,
    exact_cents: f64,
}

#[derive(Debug, Clone, Copy)]
struct PendingOnset {
    timestamp_us: u64,
    samples_collected: usize,
    sum_sq: f64,
    peak: f32,
}

/// Real-time microphone onset/release detector using:
/// - 512-sample Hann window
/// - `rustfft` positive rectified Spectral Flux
/// - Adaptive median threshold over recent flux frames
/// - 30 ms RMS/peak energy window normalized against calibrated `[pp_rms, ff_rms]`
/// - Release hysteresis with hold frame count to avoid chatter
pub struct MicOnsetDetector {
    config: MicOnsetConfig,
    hann_window: [f32; FFT_SIZE],
    fft: Arc<dyn Fft<f32>>,
    fft_buffer: Vec<Complex<f32>>,
    prev_magnitudes: Vec<f32>,
    ring_buffer: [f32; FFT_SIZE],
    ring_pos: usize,
    samples_since_hop: usize,
    flux_history: VecDeque<f32>,
    energy_window_samples: usize,
    pending_onset: Option<PendingOnset>,
    is_active: bool,
    active_onset_energy: f32,
    below_release_count: usize,
    last_onset_us: Option<u64>,
    hop_sum_sq: f64,
    hop_count: usize,
    // Melodic pitch-driven legato onset & median cents stabilization state
    yin_ring: Vec<f32>,
    yin_window: Vec<f32>,
    yin_ring_pos: usize,
    yin_hop_counter: usize,
    active_onset_us: u64,
    active_pitch_ref_cents: f64,
    active_pitch_samples: Vec<TimedPitchSample>,
    cand_active: bool,
    cand_start_us: u64,
    cand_ref_cents: f64,
    cand_samples: Vec<TimedPitchSample>,
    cand_rms_sum: f64,
    cand_peak: f32,
}

impl MicOnsetDetector {
    pub fn new(config: MicOnsetConfig) -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);

        let mut hann_window = [0.0f32; FFT_SIZE];
        let denom = (FFT_SIZE - 1) as f32;
        for (n, coeff) in hann_window.iter_mut().enumerate() {
            *coeff = 0.5 * (1.0 - ((2.0 * PI * (n as f32)) / denom).cos());
        }

        let energy_window_samples = ((config.sample_rate as f64) * (ENERGY_WINDOW_MS / 1000.0))
            .round()
            .max(1.0) as usize;

        Self {
            config,
            hann_window,
            fft,
            fft_buffer: vec![Complex::new(0.0, 0.0); FFT_SIZE],
            prev_magnitudes: vec![0.0; FFT_SIZE / 2 + 1],
            ring_buffer: [0.0; FFT_SIZE],
            ring_pos: 0,
            samples_since_hop: 0,
            flux_history: VecDeque::with_capacity(FLUX_HISTORY_LEN),
            energy_window_samples,
            pending_onset: None,
            is_active: false,
            active_onset_energy: 0.0,
            below_release_count: 0,
            last_onset_us: None,
            hop_sum_sq: 0.0,
            hop_count: 0,
            yin_ring: vec![0.0; YIN_WINDOW_SIZE],
            yin_window: vec![0.0; YIN_WINDOW_SIZE],
            yin_ring_pos: 0,
            yin_hop_counter: 0,
            active_onset_us: 0,
            active_pitch_ref_cents: 0.0,
            active_pitch_samples: Vec::with_capacity(128),
            cand_active: false,
            cand_start_us: 0,
            cand_ref_cents: 0.0,
            cand_samples: Vec::with_capacity(16),
            cand_rms_sum: 0.0,
            cand_peak: 0.0,
        }
    }

    /// Enables or disables YIN pitch-driven legato onsets and median cents stabilization.
    pub fn set_melodic_pitch_enabled(&mut self, enabled: bool) {
        if self.config.melodic_pitch_enabled != enabled {
            self.config.melodic_pitch_enabled = enabled;
            if !enabled {
                self.reset_candidate();
                self.active_pitch_samples.clear();
            }
        }
    }

    fn reset_candidate(&mut self) {
        self.cand_active = false;
        self.cand_samples.clear();
        self.cand_rms_sum = 0.0;
        self.cand_peak = 0.0;
    }

    fn compute_stable_pitch(&self, release_us: u64) -> Option<(f32, u8, f32)> {
        if self.active_pitch_samples.is_empty() {
            return None;
        }
        let onset_ms = self.active_onset_us as f64 / 1000.0;
        let release_ms = release_us as f64 / 1000.0;
        let win_start_ms = onset_ms + STABLE_WINDOW_START_MS;
        let win_end_ms = release_ms - STABLE_WINDOW_END_MS;

        let mut inner: Vec<f64> = if win_end_ms >= win_start_ms {
            self.active_pitch_samples
                .iter()
                .filter(|s| {
                    let t_ms = s.timestamp_us as f64 / 1000.0;
                    t_ms >= win_start_ms && t_ms <= win_end_ms
                })
                .map(|s| s.exact_cents)
                .collect()
        } else {
            Vec::new()
        };

        let med_cents = if inner.len() >= STABLE_WINDOW_MIN_SAMPLES {
            median_f64(&mut inner)?
        } else {
            let mut all: Vec<f64> = self
                .active_pitch_samples
                .iter()
                .map(|s| s.exact_cents)
                .collect();
            median_f64(&mut all)?
        };
        Some(exact_cents_to_pitch(med_cents))
    }

    fn emit_release(&mut self, timestamp_us: u64, out: &mut Vec<RawInputEvent>) {
        let mut ev = RawInputEvent::new(
            timestamp_us,
            InputEventType::Release,
            0.0,
            None,
            InputSource::Microphone,
        );
        if self.config.melodic_pitch_enabled {
            if let Some((freq_hz, midi, cents)) = self.compute_stable_pitch(timestamp_us) {
                ev = ev.with_pitch(freq_hz, midi, cents);
            }
        }
        self.active_pitch_samples.clear();
        self.active_pitch_ref_cents = 0.0;
        out.push(ev);
    }

    fn run_yin_hop(&mut self, timestamp_us: u64, out: &mut Vec<RawInputEvent>) {
        let mut sq_sum = 0.0_f64;
        let mut peak = 0.0_f32;
        for i in 0..YIN_WINDOW_SIZE {
            let s = self.yin_ring[(self.yin_ring_pos + i) % YIN_WINDOW_SIZE];
            self.yin_window[i] = s;
            sq_sum += (s as f64) * (s as f64);
            let a = s.abs();
            if a > peak {
                peak = a;
            }
        }

        let rms = (sq_sum / YIN_WINDOW_SIZE as f64).sqrt() as f32;
        let noise_floor = (self.config.pp_rms * 0.45).max(0.004);
        if rms < noise_floor {
            self.reset_candidate();
            return;
        }

        let Some((freq_hz, _midi, _cents, clarity)) = detect_pitch_yin(
            &self.yin_window,
            self.config.sample_rate,
            self.config.yin_threshold,
            65.0,
            1200.0,
        ) else {
            return;
        };
        if clarity < LEGATO_MIN_CLARITY {
            return;
        }

        let exact_cents = freq_to_exact_cents(freq_hz);
        let sample_pt = TimedPitchSample {
            timestamp_us,
            exact_cents,
        };
        let sustain_us = (LEGATO_SUSTAIN_MS * 1000.0).round() as u64;
        let window_shift_us =
            ((YIN_WINDOW_SIZE as f64 / self.config.sample_rate.max(1) as f64) * 250_000.0) as u64;
        let refractory_us = (self.config.refractory_ms * 1000.0).round() as u64;

        if !self.is_active && self.pending_onset.is_none() {
            if !self.cand_active {
                self.cand_active = true;
                self.cand_start_us = timestamp_us;
                self.cand_ref_cents = exact_cents;
                self.cand_samples.clear();
                self.cand_samples.push(sample_pt);
                self.cand_rms_sum = rms as f64;
                self.cand_peak = peak;
            } else if (exact_cents - self.cand_ref_cents).abs() <= LEGATO_CANDIDATE_TOLERANCE_CENTS {
                self.cand_samples.push(sample_pt);
                self.cand_rms_sum += rms as f64;
                if peak > self.cand_peak {
                    self.cand_peak = peak;
                }
                let mut cvals: Vec<f64> = self.cand_samples.iter().map(|s| s.exact_cents).collect();
                if let Some(m) = median_f64(&mut cvals) {
                    self.cand_ref_cents = m;
                }

                if timestamp_us.saturating_sub(self.cand_start_us) >= sustain_us {
                    let onset_us = self.cand_start_us.saturating_sub(window_shift_us);
                    let avg_rms = (self.cand_rms_sum / self.cand_samples.len().max(1) as f64) as f32;
                    let vel = self.normalize_energy(avg_rms, self.cand_peak);
                    let (est_hz, est_midi, est_cents) = exact_cents_to_pitch(self.cand_ref_cents);

                    self.is_active = true;
                    self.active_onset_us = onset_us;
                    self.last_onset_us = Some(onset_us);
                    self.active_onset_energy = avg_rms.max(self.config.pp_rms);
                    self.below_release_count = 0;
                    self.active_pitch_ref_cents = self.cand_ref_cents;
                    self.active_pitch_samples = self.cand_samples.drain(..).collect();
                    self.reset_candidate();

                    let ev = RawInputEvent::new(
                        onset_us,
                        InputEventType::Onset,
                        vel,
                        None,
                        InputSource::Microphone,
                    )
                    .with_pitch(est_hz, est_midi, est_cents);
                    out.push(ev);
                }
            } else {
                self.cand_start_us = timestamp_us;
                self.cand_ref_cents = exact_cents;
                self.cand_samples.clear();
                self.cand_samples.push(sample_pt);
                self.cand_rms_sum = rms as f64;
                self.cand_peak = peak;
            }
            return;
        }

        if self.is_active {
            if self.active_pitch_samples.is_empty() {
                self.active_pitch_ref_cents = exact_cents;
                self.active_pitch_samples.push(sample_pt);
                self.reset_candidate();
                return;
            }

            if (exact_cents - self.active_pitch_ref_cents).abs() >= LEGATO_DELTA_CENTS {
                if !self.cand_active {
                    self.cand_active = true;
                    self.cand_start_us = timestamp_us;
                    self.cand_ref_cents = exact_cents;
                    self.cand_samples.clear();
                    self.cand_samples.push(sample_pt);
                    self.cand_rms_sum = rms as f64;
                    self.cand_peak = peak;
                } else if (exact_cents - self.cand_ref_cents).abs()
                    <= LEGATO_CANDIDATE_TOLERANCE_CENTS
                {
                    self.cand_samples.push(sample_pt);
                    self.cand_rms_sum += rms as f64;
                    if peak > self.cand_peak {
                        self.cand_peak = peak;
                    }
                    let mut cvals: Vec<f64> =
                        self.cand_samples.iter().map(|s| s.exact_cents).collect();
                    if let Some(m) = median_f64(&mut cvals) {
                        self.cand_ref_cents = m;
                    }

                    let cooled_down = self
                        .last_onset_us
                        .map(|prev| timestamp_us.saturating_sub(prev) >= refractory_us)
                        .unwrap_or(true);
                    if timestamp_us.saturating_sub(self.cand_start_us) >= sustain_us && cooled_down {
                        if self.pending_onset.is_some() {
                            self.finalize_pending_onset(out);
                        }
                        let transition_us = self
                            .cand_start_us
                            .saturating_sub(window_shift_us)
                            .max(self.active_onset_us.saturating_add(refractory_us));

                        self.emit_release(transition_us, out);

                        let avg_rms =
                            (self.cand_rms_sum / self.cand_samples.len().max(1) as f64) as f32;
                        let vel = self.normalize_energy(avg_rms, self.cand_peak);
                        let (est_hz, est_midi, est_cents) =
                            exact_cents_to_pitch(self.cand_ref_cents);

                        self.active_onset_us = transition_us;
                        self.last_onset_us = Some(transition_us);
                        self.active_onset_energy = avg_rms.max(self.config.pp_rms);
                        self.below_release_count = 0;
                        self.active_pitch_ref_cents = self.cand_ref_cents;
                        self.active_pitch_samples = self.cand_samples.drain(..).collect();
                        self.reset_candidate();

                        let ev = RawInputEvent::new(
                            transition_us,
                            InputEventType::Onset,
                            vel,
                            None,
                            InputSource::Microphone,
                        )
                        .with_pitch(est_hz, est_midi, est_cents);
                        out.push(ev);
                    }
                } else {
                    self.cand_start_us = timestamp_us;
                    self.cand_ref_cents = exact_cents;
                    self.cand_samples.clear();
                    self.cand_samples.push(sample_pt);
                    self.cand_rms_sum = rms as f64;
                    self.cand_peak = peak;
                }
            } else {
                self.reset_candidate();
                self.active_pitch_samples.push(sample_pt);
                if self.active_pitch_samples.len() >= 3 {
                    let mut cvals: Vec<f64> = self
                        .active_pitch_samples
                        .iter()
                        .map(|s| s.exact_cents)
                        .collect();
                    if let Some(m) = median_f64(&mut cvals) {
                        self.active_pitch_ref_cents = m;
                    }
                }
            }
        }
    }

    /// Updates dynamic normalization bounds `[pp_rms, ff_rms]` without reallocating.
    pub fn set_calibration(&mut self, pp_rms: f32, ff_rms: f32) {
        let safe_pp = pp_rms.max(1e-5);
        self.config.pp_rms = safe_pp;
        self.config.ff_rms = ff_rms.max(safe_pp + 1e-4);
    }

    /// Normalizes a combined RMS/peak energy measure into `[0.0, 1.0]` against `[pp_rms, ff_rms]`.
    #[inline]
    pub fn normalize_energy(&self, rms: f32, peak: f32) -> f32 {
        let combined = rms.max(peak * 0.35);
        let pp = self.config.pp_rms.max(1e-5);
        let ff = self.config.ff_rms.max(pp + 1e-4);
        ((combined - pp) / (ff - pp)).clamp(0.0, 1.0)
    }

    fn median_flux(&self) -> f32 {
        if self.flux_history.is_empty() {
            return 0.0;
        }
        let mut sorted: Vec<f32> = self.flux_history.iter().copied().collect();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let mid = sorted.len() / 2;
        if sorted.len() % 2 == 0 {
            (sorted[mid - 1] + sorted[mid]) * 0.5
        } else {
            sorted[mid]
        }
    }

    fn finalize_pending_onset(&mut self, out: &mut Vec<RawInputEvent>) {
        if let Some(pending) = self.pending_onset.take() {
            let count = pending.samples_collected.max(1) as f64;
            let rms = (pending.sum_sq / count).sqrt() as f32;
            let combined_energy = rms.max(pending.peak * 0.35);
            let velocity_norm = self.normalize_energy(rms, pending.peak);

            self.active_onset_energy = combined_energy.max(self.config.pp_rms);
            self.active_onset_us = pending.timestamp_us;
            self.active_pitch_samples.clear();
            self.is_active = true;
            self.below_release_count = 0;

            let mut ev = RawInputEvent::new(
                pending.timestamp_us,
                InputEventType::Onset,
                velocity_norm,
                None,
                InputSource::Microphone,
            );
            if self.config.melodic_pitch_enabled {
                if let Some((freq_hz, midi, cents, clarity)) = detect_pitch_yin(
                    &self.yin_window,
                    self.config.sample_rate,
                    self.config.yin_threshold,
                    65.0,
                    1200.0,
                ) {
                    if clarity >= LEGATO_MIN_CLARITY {
                        ev = ev.with_pitch(freq_hz, midi, cents);
                        self.active_pitch_ref_cents = freq_to_exact_cents(freq_hz);
                        self.active_pitch_samples.push(TimedPitchSample {
                            timestamp_us: pending.timestamp_us,
                            exact_cents: self.active_pitch_ref_cents,
                        });
                    }
                }
            }
            out.push(ev);
        }
    }

    fn process_hop(&mut self, timestamp_us: u64, out: &mut Vec<RawInputEvent>) {
        // Fill FFT buffer in chronological order with 512-sample Hann window.
        for i in 0..FFT_SIZE {
            let idx = (self.ring_pos + i) % FFT_SIZE;
            let windowed = self.ring_buffer[idx] * self.hann_window[i];
            self.fft_buffer[i] = Complex::new(windowed, 0.0);
        }

        self.fft.process(&mut self.fft_buffer);

        // Positive rectified spectral flux across bins 1..=N/2.
        let half = FFT_SIZE / 2;
        let mut flux = 0.0f32;
        for bin in 1..=half {
            let mag = self.fft_buffer[bin].norm() / (FFT_SIZE as f32);
            let diff = mag - self.prev_magnitudes[bin];
            if diff > 0.0 {
                flux += diff;
            }
            self.prev_magnitudes[bin] = mag;
        }

        // Compute adaptive median threshold BEFORE pushing the current frame flux.
        let median = self.median_flux();
        let threshold = (median * self.config.flux_threshold_multiplier) + self.config.min_flux_floor;

        if self.flux_history.len() >= FLUX_HISTORY_LEN {
            self.flux_history.pop_front();
        }
        self.flux_history.push_back(flux);

        let hop_rms = if self.hop_count > 0 {
            (self.hop_sum_sq / (self.hop_count as f64)).sqrt() as f32
        } else {
            0.0
        };
        self.hop_sum_sq = 0.0;
        self.hop_count = 0;

        let refractory_us = (self.config.refractory_ms * 1000.0).round() as u64;
        let cooled_down = self
            .last_onset_us
            .map(|prev| timestamp_us.saturating_sub(prev) >= refractory_us)
            .unwrap_or(true);

        // In melodic mode, while a note is already sounding continuously, suppress
        // spectral-flux re-triggers caused by pure frequency shifts (legato changes
        // without an amplitude re-attack) so YIN pitch-driven legato detection handles
        // the transition cleanly once the 2048-sample window settles on the new pitch.
        let suppress_legato_flux = self.config.melodic_pitch_enabled
            && self.is_active
            && hop_rms <= self.active_onset_energy * 1.45;

        if flux > threshold
            && cooled_down
            && hop_rms >= self.config.pp_rms * 0.45
            && !suppress_legato_flux
        {
            if self.pending_onset.is_some() {
                self.finalize_pending_onset(out);
            } else if self.is_active {
                self.emit_release(timestamp_us, out);
            }
            self.reset_candidate();
            self.pending_onset = Some(PendingOnset {
                timestamp_us,
                samples_collected: 0,
                sum_sq: 0.0,
                peak: 0.0,
            });
            self.last_onset_us = Some(timestamp_us);
            self.below_release_count = 0;
            return;
        }

        // Release hysteresis while a note is active.
        if self.is_active && self.pending_onset.is_none() {
            let release_threshold =
                (self.active_onset_energy * self.config.release_ratio).max(self.config.pp_rms * 0.45);
            if hop_rms < release_threshold {
                self.below_release_count += 1;
                if self.below_release_count >= self.config.release_hold_frames {
                    self.is_active = false;
                    self.below_release_count = 0;
                    self.reset_candidate();
                    self.emit_release(timestamp_us, out);
                }
            } else {
                self.below_release_count = 0;
            }
        }
    }

    /// Processes a single mono sample stamped at `timestamp_us`.
    pub fn process_sample(&mut self, sample: f32, timestamp_us: u64, out: &mut Vec<RawInputEvent>) {
        // Update YIN ring buffer when melodic pitch-driven onset tracking is enabled.
        if self.config.melodic_pitch_enabled {
            self.yin_ring[self.yin_ring_pos] = sample;
            self.yin_ring_pos = (self.yin_ring_pos + 1) % YIN_WINDOW_SIZE;
            self.yin_hop_counter += 1;
            if self.yin_hop_counter >= YIN_HOP_SIZE {
                self.yin_hop_counter = 0;
                self.run_yin_hop(timestamp_us, out);
            }
        }

        // Update 30 ms energy accumulator for a pending onset first.
        if let Some(pending) = self.pending_onset.as_mut() {
            let s = sample as f64;
            pending.sum_sq += s * s;
            let abs_s = sample.abs();
            if abs_s > pending.peak {
                pending.peak = abs_s;
            }
            pending.samples_collected += 1;
            if pending.samples_collected >= self.energy_window_samples {
                self.finalize_pending_onset(out);
            }
        }

        self.ring_buffer[self.ring_pos] = sample;
        self.ring_pos = (self.ring_pos + 1) % FFT_SIZE;

        let s64 = sample as f64;
        self.hop_sum_sq += s64 * s64;
        self.hop_count += 1;
        self.samples_since_hop += 1;

        if self.samples_since_hop >= HOP_SIZE {
            self.samples_since_hop = 0;
            self.process_hop(timestamp_us, out);
        }
    }

    /// Processes a contiguous mono block starting at `start_timestamp_us`.
    pub fn process_block(
        &mut self,
        samples: &[f32],
        start_timestamp_us: u64,
        out: &mut Vec<RawInputEvent>,
    ) {
        let sr = self.config.sample_rate.max(1) as u128;
        for (idx, &sample) in samples.iter().enumerate() {
            let delta_us = ((idx as u128) * 1_000_000u128 / sr) as u64;
            self.process_sample(sample, start_timestamp_us.saturating_add(delta_us), out);
        }
    }
}

/// Manages the dedicated `cpal` microphone input thread so `cpal::Stream` stays thread-local.
pub struct MicInputHost {
    stop_tx: Option<Sender<()>>,
    join_handle: Option<JoinHandle<()>>,
    calibration: Arc<SharedMicCalibration>,
    dsp_controls: Option<Arc<SharedMicDspControls>>,
}

impl Default for MicInputHost {
    fn default() -> Self {
        Self::new(Arc::new(SharedMicCalibration::new(
            DEFAULT_MIC_PP_RMS,
            DEFAULT_MIC_FF_RMS,
        )))
    }
}

impl MicInputHost {
    pub fn new(calibration: Arc<SharedMicCalibration>) -> Self {
        Self {
            stop_tx: None,
            join_handle: None,
            calibration,
            dsp_controls: None,
        }
    }

    pub fn with_controls(
        calibration: Arc<SharedMicCalibration>,
        dsp_controls: Arc<SharedMicDspControls>,
    ) -> Self {
        Self {
            stop_tx: None,
            join_handle: None,
            calibration,
            dsp_controls: Some(dsp_controls),
        }
    }

    /// Updates live microphone `[pp_rms, ff_rms]` calibration without stopping capture.
    pub fn set_calibration(&self, pp_rms: f32, ff_rms: f32) {
        self.calibration.set(pp_rms, ff_rms);
    }

    /// Returns current microphone dynamic calibration bounds.
    pub fn calibration(&self) -> MicCalibration {
        self.calibration.get()
    }

    /// Starts microphone onset detection stamped exclusively with `clock.now_us()`.
    pub fn start<F>(
        &mut self,
        clock: Arc<MasterAudioClock>,
        on_event: F,
    ) -> Result<MicSessionInfo, String>
    where
        F: Fn(RawInputEvent) + Send + 'static,
    {
        self.stop();

        let calibration = Arc::clone(&self.calibration);
        let dsp_controls = self.dsp_controls.clone();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<MicSessionInfo, String>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();

        let handle = thread::Builder::new()
            .name("rhythm-mic-input".to_string())
            .spawn(move || {
                let (host, _) = crate::audio::AudioOutputHost::preferred_host();
                let device = match host.default_input_device() {
                    Some(d) => d,
                    None => {
                        let _ = ready_tx.send(Err("No default microphone input device found".to_string()));
                        return;
                    }
                };
                let device_name = device
                    .name()
                    .unwrap_or_else(|_| "Unknown input device".to_string());
                let supported_config = match device.default_input_config() {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("Failed to query input config: {e}")));
                        return;
                    }
                };

                let sample_format = supported_config.sample_format();
                let stream_config: cpal::StreamConfig = supported_config.into();
                let sample_rate = stream_config.sample_rate.0.max(1);
                let channels = stream_config.channels.max(1);

                let initial_cal = calibration.get();
                let mut config = MicOnsetConfig::with_sample_rate(sample_rate);
                config.pp_rms = initial_cal.pp_rms;
                config.ff_rms = initial_cal.ff_rms;
                if let Some(ref ctrl) = dsp_controls {
                    config.melodic_pitch_enabled = ctrl.melodic_pitch_enabled();
                }
                let detector = MicOnsetDetector::new(config);

                let stream_result = match sample_format {
                    cpal::SampleFormat::F32 => build_typed_input_stream::<f32, _, _>(
                        &device,
                        &stream_config,
                        clock,
                        detector,
                        Arc::clone(&calibration),
                        dsp_controls.clone(),
                        |s| s,
                        on_event,
                    ),
                    cpal::SampleFormat::I16 => build_typed_input_stream::<i16, _, _>(
                        &device,
                        &stream_config,
                        clock,
                        detector,
                        Arc::clone(&calibration),
                        dsp_controls.clone(),
                        |s| (s as f32) / (i16::MAX as f32),
                        on_event,
                    ),
                    cpal::SampleFormat::U16 => build_typed_input_stream::<u16, _, _>(
                        &device,
                        &stream_config,
                        clock,
                        detector,
                        Arc::clone(&calibration),
                        dsp_controls.clone(),
                        |s| ((s as f32) / (u16::MAX as f32)) * 2.0 - 1.0,
                        on_event,
                    ),
                    other => Err(format!("Unsupported input sample format: {other:?}")),
                };

                let stream = match stream_result {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                        return;
                    }
                };

                if let Err(e) = stream.play() {
                    let _ = ready_tx.send(Err(format!("Failed to start microphone stream: {e}")));
                    return;
                }

                let info = MicSessionInfo {
                    sample_rate,
                    channels,
                    device_name,
                    sample_format: format!("{sample_format:?}"),
                    calibration: initial_cal,
                };
                let _ = ready_tx.send(Ok(info));

                let _ = stop_rx.recv();
                drop(stream);
            })
            .map_err(|e| format!("Failed to spawn microphone thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(info)) => {
                self.stop_tx = Some(stop_tx);
                self.join_handle = Some(handle);
                Ok(info)
            }
            Ok(Err(err)) => {
                let _ = handle.join();
                Err(err)
            }
            Err(_) => {
                let _ = handle.join();
                Err("Microphone thread terminated before initializing".to_string())
            }
        }
    }

    /// Stops microphone capture cleanly.
    pub fn stop(&mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for MicInputHost {
    fn drop(&mut self) {
        self.stop();
    }
}

fn build_typed_input_stream<T, Conv, OnEvent>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    clock: Arc<MasterAudioClock>,
    mut detector: MicOnsetDetector,
    calibration: Arc<SharedMicCalibration>,
    dsp_controls: Option<Arc<SharedMicDspControls>>,
    to_f32: Conv,
    on_event: OnEvent,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    Conv: Fn(T) -> f32 + Send + 'static,
    OnEvent: Fn(RawInputEvent) + Send + 'static,
{
    let channels = config.channels.max(1) as usize;
    let sample_rate = config.sample_rate.0.max(1) as u128;
    let mut events = Vec::with_capacity(8);

    device
        .build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                let cal = calibration.get();
                detector.set_calibration(cal.pp_rms, cal.ff_rms);
                if let Some(ref ctrl) = dsp_controls {
                    detector.set_melodic_pitch_enabled(ctrl.melodic_pitch_enabled());
                }
                let buffer_start_us = clock.now_us();
                events.clear();

                for (frame_idx, frame) in data.chunks(channels).enumerate() {
                    let mut mono = 0.0f32;
                    for &sample in frame {
                        mono += to_f32(sample);
                    }
                    mono /= channels as f32;
                    let delta_us = ((frame_idx as u128) * 1_000_000u128 / sample_rate) as u64;
                    detector.process_sample(
                        mono,
                        buffer_start_us.saturating_add(delta_us),
                        &mut events,
                    );
                }

                for ev in events.drain(..) {
                    on_event(ev);
                }
            },
            |err| {
                eprintln!("[RhythmAcademy] cpal input stream error: {err}");
            },
            None,
        )
        .map_err(|e| format!("Failed to build input stream: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn make_percussive_burst(sr: u32, duration_ms: usize, amplitude: f32) -> Vec<f32> {
        let len = (sr as usize * duration_ms) / 1000;
        let mut out = Vec::with_capacity(len);
        for n in 0..len {
            let t = n as f32 / sr as f32;
            let env = (-t / 0.025).exp();
            let sig = (TAU * 440.0 * t).sin() + 0.5 * (TAU * 1320.0 * t).sin();
            out.push(sig * env * amplitude * 0.6);
        }
        out
    }

    #[test]
    fn silence_emits_no_events() {
        let sr = 48_000;
        let mut detector = MicOnsetDetector::new(MicOnsetConfig::with_sample_rate(sr));
        let silence = vec![0.0f32; 24_000];
        let mut events = Vec::new();
        detector.process_block(&silence, 0, &mut events);
        assert!(events.is_empty());
    }

    #[test]
    fn detects_onset_and_hysteresis_release_on_burst() {
        let sr = 48_000;
        let mut detector = MicOnsetDetector::new(MicOnsetConfig::with_sample_rate(sr));
        let mut signal = vec![0.0f32; 4_800]; // 100 ms silence
        signal.extend(make_percussive_burst(sr, 60, 0.35));
        signal.extend(vec![0.0f32; 9_600]); // 200 ms silence for release hysteresis

        let mut events = Vec::new();
        detector.process_block(&signal, 0, &mut events);

        let onsets: Vec<&RawInputEvent> = events
            .iter()
            .filter(|e| e.event_type == InputEventType::Onset)
            .collect();
        let releases: Vec<&RawInputEvent> = events
            .iter()
            .filter(|e| e.event_type == InputEventType::Release)
            .collect();

        assert_eq!(onsets.len(), 1, "expected exactly 1 onset, got {events:?}");
        assert_eq!(releases.len(), 1, "expected exactly 1 release, got {events:?}");
        assert_eq!(onsets[0].source, InputSource::Microphone);
        assert!(onsets[0].timestamp_ms >= 98.0 && onsets[0].timestamp_ms <= 115.0);
        assert!(releases[0].timestamp_ms > onsets[0].timestamp_ms);
        assert!(onsets[0].velocity_norm > 0.2);
    }

    #[test]
    fn louder_burst_yields_higher_normalized_velocity() {
        let sr = 48_000;
        let run_with_amp = |amp: f32| -> f32 {
            let mut detector = MicOnsetDetector::new(MicOnsetConfig::with_sample_rate(sr));
            let mut signal = vec![0.0f32; 4_800];
            signal.extend(make_percussive_burst(sr, 60, amp));
            signal.extend(vec![0.0f32; 4_800]);
            let mut events = Vec::new();
            detector.process_block(&signal, 0, &mut events);
            events
                .iter()
                .find(|e| e.event_type == InputEventType::Onset)
                .expect("expected onset")
                .velocity_norm
        };

        let soft = run_with_amp(0.10);
        let loud = run_with_amp(0.45);
        assert!(
            loud > soft + 0.15,
            "expected loud ({loud}) > soft ({soft}) + 0.15"
        );
    }

    #[test]
    fn calibration_bounds_remap_energy_accurately() {
        let mut detector = MicOnsetDetector::new(MicOnsetConfig::with_sample_rate(48_000));
        detector.set_calibration(0.05, 0.25);
        assert!((detector.normalize_energy(0.05, 0.0) - 0.0).abs() < 1e-6);
        assert!((detector.normalize_energy(0.15, 0.0) - 0.5).abs() < 1e-6);
        assert!((detector.normalize_energy(0.25, 0.0) - 1.0).abs() < 1e-6);
        assert!((detector.normalize_energy(0.90, 0.0) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn yin_detects_pure_sine_pitches_within_one_cent() {
        let sr = 48_000;
        let cases = [(440.0_f32, 69u8), (261.63_f32, 60u8), (392.0_f32, 67u8)];
        for (freq, expected_midi) in cases {
            let sig: Vec<f32> = (0..YIN_WINDOW_SIZE)
                .map(|n| (TAU * freq * (n as f32) / (sr as f32)).sin() * 0.6)
                .collect();
            let (est_hz, midi, cents, _clarity) =
                detect_pitch_yin(&sig, sr, 0.12, 65.0, 1200.0).expect("pitch detected");
            let err_cents = (1200.0 * (est_hz / freq).log2()).abs();
            assert_eq!(midi, expected_midi);
            assert!(err_cents < 1.0, "freq={freq} est={est_hz} err={err_cents}c cents={cents}");
        }
    }

    #[test]
    fn detects_legato_pitch_driven_onset_without_silence() {
        let sr = 48_000;
        let mut config = MicOnsetConfig::with_sample_rate(sr);
        config.melodic_pitch_enabled = true;
        let mut detector = MicOnsetDetector::new(config);

        // Continuous phase-coherent sine: 400 ms at A4 (440 Hz) -> 400 ms at C5 (523.25 Hz), no silence
        let total_samples = (sr as usize * 800) / 1000;
        let switch_sample = (sr as usize * 400) / 1000;
        let mut sig = Vec::with_capacity(total_samples);
        let mut phase = 0.0_f64;
        for n in 0..total_samples {
            let freq = if n < switch_sample { 440.0_f64 } else { 523.25_f64 };
            phase += (TAU as f64) * freq / (sr as f64);
            sig.push((phase.sin() * 0.4) as f32);
        }

        let mut events = Vec::new();
        detector.process_block(&sig, 0, &mut events);

        let onsets: Vec<&RawInputEvent> = events
            .iter()
            .filter(|e| e.event_type == InputEventType::Onset)
            .collect();
        let releases: Vec<&RawInputEvent> = events
            .iter()
            .filter(|e| e.event_type == InputEventType::Release)
            .collect();

        assert_eq!(onsets.len(), 2, "expected 2 melodic onsets, got {events:?}");
        assert_eq!(releases.len(), 1, "expected 1 synthetic release between legato notes, got {events:?}");
        assert_eq!(onsets[0].midi_note, Some(69));
        assert_eq!(releases[0].midi_note, Some(69));
        assert_eq!(onsets[1].midi_note, Some(72));
        assert!(onsets[1].timestamp_ms >= 390.0 && onsets[1].timestamp_ms <= 460.0);
    }

    #[test]
    fn stabilizes_intonation_median_ignoring_initial_scoop() {
        let sr = 48_000;
        let mut config = MicOnsetConfig::with_sample_rate(sr);
        config.melodic_pitch_enabled = true;
        let mut detector = MicOnsetDetector::new(config);

        // 300 ms A4 with -45 cents scoop during first 35 ms, then pure 440 Hz, then silence for release
        let scoop_len = (sr as usize * 35) / 1000;
        let steady_len = (sr as usize * 265) / 1000;
        let scoop_hz = 440.0_f64 * 2.0_f64.powf(-45.0 / 1200.0);
        let mut sig = Vec::with_capacity(scoop_len + steady_len + 4_800);
        let mut phase = 0.0_f64;
        for n in 0..(scoop_len + steady_len) {
            let freq = if n < scoop_len { scoop_hz } else { 440.0_f64 };
            phase += (TAU as f64) * freq / (sr as f64);
            sig.push((phase.sin() * 0.4) as f32);
        }
        sig.extend(vec![0.0_f32; 4_800]);

        let mut events = Vec::new();
        detector.process_block(&sig, 0, &mut events);

        let release = events
            .iter()
            .find(|e| e.event_type == InputEventType::Release)
            .expect("expected release with stabilized pitch");
        assert_eq!(release.midi_note, Some(69));
        let cents = release.pitch_cents_off.expect("expected stabilized cents");
        assert!(cents.abs() < 5.0, "expected median cents near 0, got {cents}");
    }
}
