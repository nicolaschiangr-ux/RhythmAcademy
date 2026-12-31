use serde::{Deserialize, Serialize};
use std::f64::consts::PI;
use std::fs;
use std::path::Path;

pub const TOTAL_CALIBRATION_BEATS: usize = 16;
pub const DISCARDED_CALIBRATION_BEATS: usize = 4;
pub const MAX_STABLE_MAD_MS: f64 = 18.0;
pub const MAX_STABLE_STD_DEV_MS: f64 = 18.0;
pub const DEFAULT_MIC_PP_RMS: f32 = 0.015;
pub const DEFAULT_MIC_FF_RMS: f32 = 0.25;
const DEFAULT_TEACHER_PIN: &str = "1234";

/// Device category used to validate physical latency bounds.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationDeviceType {
    #[default]
    UsbKeyboard,
    UsbMidi,
    Mic,
    Bluetooth,
    Unknown,
}

/// Quality classification for calibration v2 results.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationQuality {
    Valid,
    Unstable,
    OutOfRange,
}

/// Shared v2 calibration result matching `src/contracts/v2Types.ts`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationResultV2 {
    pub mode: String, // "loopback" | "audio_only"
    pub offset_ms: f64,
    pub mad_ms: f64,
    pub iqr_ms: f64,
    pub std_dev_ms: f64,
    pub sample_count: usize,
    pub device_type: CalibrationDeviceType,
    pub quality: CalibrationQuality,
    pub warning: Option<String>,
    pub locked_by_teacher: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snr_db: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_errors_ms: Option<Vec<f64>>,
}

/// Persisted audio latency and microphone dynamic calibration data.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationData {
    pub latency_offset_ms: f64,
    pub latency_offset_us: i64,
    pub mic_pp_rms: f32,
    pub mic_ff_rms: f32,
    pub sample_count: usize,
    pub discarded_count: usize,
    #[serde(default)]
    pub device_type: CalibrationDeviceType,
    #[serde(default)]
    pub locked_by_teacher: bool,
    #[serde(default)]
    pub teacher_pin_hash: Option<String>,
}

impl Default for CalibrationData {
    fn default() -> Self {
        Self {
            latency_offset_ms: 0.0,
            latency_offset_us: 0,
            mic_pp_rms: DEFAULT_MIC_PP_RMS,
            mic_ff_rms: DEFAULT_MIC_FF_RMS,
            sample_count: 0,
            discarded_count: 0,
            device_type: CalibrationDeviceType::UsbKeyboard,
            locked_by_teacher: false,
            teacher_pin_hash: None,
        }
    }
}

/// Result returned after recording one tap during the 16-beat calibration procedure.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationTapResult {
    pub tap_index: usize,
    pub total_beats: usize,
    pub discarded: bool,
    pub delta_ms: f64,
    pub kept_deltas_ms: Vec<f64>,
    pub current_median_ms: Option<f64>,
    pub completed: bool,
    #[serde(default)]
    pub result_v2: Option<CalibrationResultV2>,
}

/// Current state of the 16-beat latency calibration assistant.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationStatus {
    pub active: bool,
    pub completed: bool,
    pub bpm: f64,
    pub tap_count: usize,
    pub total_beats: usize,
    pub discarded_beats: usize,
    pub kept_deltas_ms: Vec<f64>,
    pub median_ms: Option<f64>,
    pub data: CalibrationData,
}

/// Acoustic loopback probe generated for speaker-to-mic correlation.
#[derive(Debug, Clone)]
pub struct LoopbackProbeSignal {
    pub signal: Vec<f32>,
    pub template: Vec<f32>,
    pub pulse_emit_frames: Vec<usize>,
    pub sample_rate: u32,
}

fn fnv1a_pin_hash(pin: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in pin.trim().bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

/// Computes the exact median of a slice of finite `f64` values.
pub fn compute_median(values: &[f64]) -> Option<f64> {
    let mut sorted: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if sorted.is_empty() {
        return None;
    }
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 0 {
        Some((sorted[mid - 1] + sorted[mid]) * 0.5)
    } else {
        Some(sorted[mid])
    }
}

/// Computes the Median Absolute Deviation (MAD) around the median.
pub fn compute_mad(values: &[f64], median: Option<f64>) -> f64 {
    let clean: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if clean.is_empty() {
        return 0.0;
    }
    let med = median.unwrap_or_else(|| compute_median(&clean).unwrap_or(0.0));
    let devs: Vec<f64> = clean.iter().map(|v| (v - med).abs()).collect();
    compute_median(&devs).unwrap_or(0.0)
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let idx = (sorted.len() - 1) as f64 * p.clamp(0.0, 1.0);
    let lo = idx.floor() as usize;
    let hi = idx.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        let frac = idx - lo as f64;
        sorted[lo] * (1.0 - frac) + sorted[hi] * frac
    }
}

/// Computes the Interquartile Range (`Q3 - Q1`).
pub fn compute_iqr(values: &[f64]) -> f64 {
    let mut sorted: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if sorted.len() < 2 {
        return 0.0;
    }
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    percentile_sorted(&sorted, 0.75) - percentile_sorted(&sorted, 0.25)
}

/// Computes the population standard deviation.
pub fn compute_std_dev(values: &[f64]) -> f64 {
    let clean: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if clean.is_empty() {
        return 0.0;
    }
    let mean = clean.iter().sum::<f64>() / clean.len() as f64;
    let var = clean.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / clean.len() as f64;
    var.sqrt()
}

/// Evaluates human tap-along calibration with MAD/SD stability guard (`<= 18 ms`)
/// and physical device bounds validation.
pub fn evaluate_human_calibration(
    raw_errors_ms: &[f64],
    device_type: CalibrationDeviceType,
    discard_count: usize,
    locked_by_teacher: bool,
) -> CalibrationResultV2 {
    let kept: Vec<f64> = if raw_errors_ms.len() > discard_count {
        raw_errors_ms[discard_count..]
            .iter()
            .copied()
            .filter(|v| v.is_finite())
            .collect()
    } else {
        Vec::new()
    };

    if kept.is_empty() {
        return CalibrationResultV2 {
            mode: "audio_only".to_string(),
            offset_ms: 0.0,
            mad_ms: 0.0,
            iqr_ms: 0.0,
            std_dev_ms: 0.0,
            sample_count: 0,
            device_type,
            quality: CalibrationQuality::Unstable,
            warning: Some(
                "Se necesitan más golpes válidos tras descartar los pulsos de calentamiento."
                    .to_string(),
            ),
            locked_by_teacher,
            snr_db: None,
            confidence: None,
            raw_errors_ms: Some(raw_errors_ms.to_vec()),
        };
    }

    let raw_med = compute_median(&kept).unwrap_or(0.0);
    let raw_mad = compute_mad(&kept, Some(raw_med));
    let raw_iqr = compute_iqr(&kept);
    let raw_sd = compute_std_dev(&kept);

    let offset_ms = (raw_med * 10.0).round() / 10.0;
    let mad_ms = (raw_mad * 100.0).round() / 100.0;
    let iqr_ms = (raw_iqr * 100.0).round() / 100.0;
    let std_dev_ms = (raw_sd * 100.0).round() / 100.0;

    let (alert_min, alert_max, label) = match device_type {
        CalibrationDeviceType::UsbKeyboard => (-10.0, 70.0, "Teclado USB"),
        CalibrationDeviceType::UsbMidi => (-10.0, 50.0, "MIDI USB"),
        CalibrationDeviceType::Mic => (-10.0, 110.0, "Micrófono"),
        CalibrationDeviceType::Bluetooth => (-10.0, 100.0, "Bluetooth"),
        CalibrationDeviceType::Unknown => (-10.0, 100.0, "Dispositivo genérico"),
    };

    let (quality, warning) = if raw_mad > MAX_STABLE_MAD_MS || raw_sd > MAX_STABLE_STD_DEV_MS {
        (
            CalibrationQuality::Unstable,
            Some(format!(
                "Calibración inestable (MAD {mad_ms:.1} ms, DE {std_dev_ms:.1} ms; límite 18 ms). No se sobrescribió el offset guardado."
            )),
        )
    } else if device_type == CalibrationDeviceType::Bluetooth {
        let msg = if offset_ms > 100.0 {
            format!(
                "Latencia Bluetooth elevada ({offset_ms:.1} ms > 100 ms). Usa conexión USB con cable para evaluación precisa."
            )
        } else {
            format!(
                "Dispositivo Bluetooth detectado ({offset_ms:.1} ms). Se recomienda conexión USB con cable."
            )
        };
        (CalibrationQuality::OutOfRange, Some(msg))
    } else if offset_ms < alert_min || offset_ms > alert_max || offset_ms > 100.0 {
        (
            CalibrationQuality::OutOfRange,
            Some(format!(
                "Offset fuera del rango físico esperado para {label} ({offset_ms:.1} ms)."
            )),
        )
    } else {
        (CalibrationQuality::Valid, None)
    };

    CalibrationResultV2 {
        mode: "audio_only".to_string(),
        offset_ms,
        mad_ms,
        iqr_ms,
        std_dev_ms,
        sample_count: kept.len(),
        device_type,
        quality,
        warning,
        locked_by_teacher,
        snr_db: None,
        confidence: None,
        raw_errors_ms: Some(raw_errors_ms.to_vec()),
    }
}

/// Generates 8 short Hann-windowed chirps (`800 Hz -> 4200 Hz`, ~12 ms) for acoustic loopback.
pub fn generate_loopback_probe_signal(
    sample_rate: u32,
    pulse_count: usize,
    interval_sec: f64,
) -> LoopbackProbeSignal {
    let sr = sample_rate.max(8_000);
    let count = pulse_count.max(1);
    let interval = interval_sec.max(0.08);
    let chirp_dur = 0.012_f64;
    let f0 = 800.0_f64;
    let f1 = 4200.0_f64;

    let chirp_len = ((sr as f64) * chirp_dur).round().max(16.0) as usize;
    let mut template = Vec::with_capacity(chirp_len);
    for n in 0..chirp_len {
        let t = n as f64 / sr as f64;
        let norm = if chirp_len > 1 {
            n as f64 / (chirp_len - 1) as f64
        } else {
            0.0
        };
        let hann = 0.5 * (1.0 - (2.0 * PI * norm).cos());
        let phase = 2.0 * PI * (f0 * t + 0.5 * (f1 - f0) * t * t / chirp_dur);
        template.push((phase.sin() * hann * 0.78) as f32);
    }

    let lead = ((sr as f64) * 0.05).round() as usize;
    let step = ((sr as f64) * interval).round() as usize;
    let tail = ((sr as f64) * 0.28).round() as usize;
    let total = lead + (count - 1) * step + chirp_len + tail;
    let mut signal = vec![0.0_f32; total];
    let mut pulse_emit_frames = Vec::with_capacity(count);

    for p in 0..count {
        let emit = lead + p * step;
        pulse_emit_frames.push(emit);
        signal[emit..emit + chirp_len].copy_from_slice(&template);
    }

    LoopbackProbeSignal {
        signal,
        template,
        pulse_emit_frames,
        sample_rate: sr,
    }
}

/// Estimates round-trip acoustic loopback latency with parabolic sub-sample interpolation
/// and MAD outlier rejection (`median ± 2.5 * max(1, MAD)`).
pub fn estimate_loopback_latency(
    recorded: &[f32],
    template: &[f32],
    pulse_emit_frames: &[usize],
    sample_rate: u32,
    min_lag_ms: f64,
    max_lag_ms: f64,
    locked_by_teacher: bool,
) -> CalibrationResultV2 {
    let sr = sample_rate.max(8_000) as f64;
    let tpl_len = template.len();
    let tpl_energy: f64 = template.iter().map(|&s| (s as f64) * (s as f64)).sum();

    if tpl_len == 0 || tpl_energy < 1e-12 || recorded.len() < tpl_len + 2 {
        return CalibrationResultV2 {
            mode: "loopback".to_string(),
            offset_ms: 0.0,
            mad_ms: 0.0,
            iqr_ms: 0.0,
            std_dev_ms: 0.0,
            sample_count: 0,
            device_type: CalibrationDeviceType::Mic,
            quality: CalibrationQuality::Unstable,
            warning: Some("Señal de loopback insuficiente o vacía.".to_string()),
            locked_by_teacher,
            snr_db: Some(0.0),
            confidence: Some(0.0),
            raw_errors_ms: Some(Vec::new()),
        };
    }

    let min_lag = ((min_lag_ms / 1000.0) * sr).floor().max(1.0) as usize;
    let max_lag = ((max_lag_ms / 1000.0) * sr).ceil().max((min_lag + 1) as f64) as usize;

    let mut pulse_lags = Vec::new();
    let mut peak_corrs = Vec::new();
    let mut snrs = Vec::new();

    for &emit in pulse_emit_frames {
        if emit + min_lag + tpl_len >= recorded.len() {
            continue;
        }
        let eff_max = max_lag.min(recorded.len() - emit - tpl_len);
        if eff_max <= min_lag + 1 {
            continue;
        }
        let corr_len = eff_max - min_lag + 1;
        let win_total = corr_len + tpl_len;
        let base_start = emit + min_lag;

        let mut prefix_sq = vec![0.0_f64; win_total + 1];
        for i in 0..win_total {
            let s = recorded[base_start + i] as f64;
            prefix_sq[i + 1] = prefix_sq[i] + s * s;
        }

        let mut corr = vec![0.0_f64; corr_len];
        let mut best_pos_idx = 0usize;
        let mut best_pos = f64::NEG_INFINITY;
        let mut best_neg_idx = 0usize;
        let mut best_neg = f64::INFINITY;

        for idx in 0..corr_len {
            let b = base_start + idx;
            let mut dot = 0.0_f64;
            for j in 0..tpl_len {
                dot += (recorded[b + j] as f64) * (template[j] as f64);
            }
            let win_e = prefix_sq[idx + tpl_len] - prefix_sq[idx];
            let denom = (tpl_energy * win_e).sqrt();
            let ncc = if denom > 1e-12 { dot / denom } else { 0.0 };
            corr[idx] = ncc;
            if ncc > best_pos {
                best_pos = ncc;
                best_pos_idx = idx;
            }
            if ncc < best_neg {
                best_neg = ncc;
                best_neg_idx = idx;
            }
        }

        let use_neg = best_neg.abs() > best_pos * 1.1;
        let best_idx = if use_neg { best_neg_idx } else { best_pos_idx };
        let sign = if use_neg { -1.0 } else { 1.0 };
        let peak_corr = (sign * corr[best_idx]).max(0.0);

        let mut delta = 0.0_f64;
        if best_idx > 0 && best_idx + 1 < corr_len {
            let y0 = sign * corr[best_idx - 1];
            let y1 = sign * corr[best_idx];
            let y2 = sign * corr[best_idx + 1];
            let denom = y0 - 2.0 * y1 + y2;
            if denom.abs() > 1e-12 {
                delta = (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5);
            }
        }

        let lag_ms = ((min_lag as f64 + best_idx as f64 + delta) / sr) * 1000.0;
        let peak_rms = ((prefix_sq[best_idx + tpl_len] - prefix_sq[best_idx]).max(0.0) / tpl_len as f64).sqrt();
        let g_left = best_idx.saturating_sub(tpl_len);
        let g_right = (best_idx + 2 * tpl_len).min(win_total);
        let bg_e = prefix_sq[g_left] + (prefix_sq[win_total] - prefix_sq[g_right]);
        let bg_cnt = g_left + (win_total - g_right);
        let bg_rms = if bg_cnt > 0 { (bg_e.max(0.0) / bg_cnt as f64).sqrt() } else { 0.0 };
        let snr_db = if peak_rms < 1e-7 {
            -20.0
        } else if bg_rms < 1e-7 {
            60.0
        } else {
            (20.0 * (peak_rms / bg_rms).log10()).clamp(-20.0, 80.0)
        };

        pulse_lags.push((lag_ms * 100.0).round() / 100.0);
        peak_corrs.push(peak_corr);
        snrs.push(snr_db);
    }

    if pulse_lags.len() < 2 {
        return CalibrationResultV2 {
            mode: "loopback".to_string(),
            offset_ms: 0.0,
            mad_ms: 0.0,
            iqr_ms: 0.0,
            std_dev_ms: 0.0,
            sample_count: pulse_lags.len(),
            device_type: CalibrationDeviceType::Mic,
            quality: CalibrationQuality::Unstable,
            warning: Some("No se capturaron suficientes pulsos de loopback.".to_string()),
            locked_by_teacher,
            snr_db: Some(compute_median(&snrs).unwrap_or(0.0)),
            confidence: Some(0.0),
            raw_errors_ms: Some(pulse_lags),
        };
    }

    let init_med = compute_median(&pulse_lags).unwrap_or(0.0);
    let init_mad = compute_mad(&pulse_lags, Some(init_med));
    let half_w = 2.5 * init_mad.max(1.0);

    let mut kept_lags = Vec::new();
    let mut kept_corrs = Vec::new();
    let mut kept_snrs = Vec::new();
    for i in 0..pulse_lags.len() {
        if (pulse_lags[i] - init_med).abs() <= half_w {
            kept_lags.push(pulse_lags[i]);
            kept_corrs.push(peak_corrs[i]);
            kept_snrs.push(snrs[i]);
        }
    }

    let use_lags = if kept_lags.is_empty() { &pulse_lags } else { &kept_lags };
    let use_corrs = if kept_corrs.is_empty() { &peak_corrs } else { &kept_corrs };
    let use_snrs = if kept_snrs.is_empty() { &snrs } else { &kept_snrs };

    let raw_med = compute_median(use_lags).unwrap_or(0.0);
    let raw_mad = compute_mad(use_lags, Some(raw_med));
    let raw_iqr = compute_iqr(use_lags);
    let raw_sd = compute_std_dev(use_lags);
    let mean_corr = use_corrs.iter().sum::<f64>() / use_corrs.len() as f64;
    let snr_db = ((compute_median(use_snrs).unwrap_or(0.0)) * 10.0).round() / 10.0;
    let inlier_ratio = kept_lags.len() as f64 / pulse_lags.len() as f64;
    let snr_norm = ((snr_db - 3.0) / 20.0).clamp(0.0, 1.0);
    let confidence = ((0.45 * mean_corr + 0.30 * inlier_ratio + 0.25 * snr_norm).clamp(0.0, 1.0) * 100.0).round() / 100.0;

    let offset_ms = (raw_med * 100.0).round() / 100.0;
    let mad_ms = (raw_mad * 100.0).round() / 100.0;
    let iqr_ms = (raw_iqr * 100.0).round() / 100.0;
    let std_dev_ms = (raw_sd * 100.0).round() / 100.0;

    let (quality, warning) = if kept_lags.len() < 3 || mean_corr < 0.25 || snr_db < 4.0 {
        (
            CalibrationQuality::Unstable,
            Some(format!("Señal de loopback débil (SNR {snr_db:.1} dB).")),
        )
    } else if raw_mad > 5.0 || raw_sd > 10.0 {
        (
            CalibrationQuality::Unstable,
            Some(format!("Dispersión alta en loopback (MAD {mad_ms:.2} ms).")),
        )
    } else if offset_ms < min_lag_ms || offset_ms > max_lag_ms {
        (
            CalibrationQuality::OutOfRange,
            Some(format!("Latencia loopback fuera de rango ({offset_ms:.2} ms).")),
        )
    } else {
        (CalibrationQuality::Valid, None)
    };

    CalibrationResultV2 {
        mode: "loopback".to_string(),
        offset_ms,
        mad_ms,
        iqr_ms,
        std_dev_ms,
        sample_count: kept_lags.len(),
        device_type: CalibrationDeviceType::Mic,
        quality,
        warning,
        locked_by_teacher,
        snr_db: Some(snr_db),
        confidence: Some(confidence),
        raw_errors_ms: Some(pulse_lags),
    }
}

/// 16-beat audio latency calibration assistant with v2 stability & teacher-lock guards.
#[derive(Debug, Clone)]
pub struct CalibrationAssistant {
    active: bool,
    completed: bool,
    start_ms: f64,
    bpm: f64,
    beat_interval_ms: f64,
    raw_deltas_ms: Vec<f64>,
    last_result_v2: Option<CalibrationResultV2>,
    data: CalibrationData,
}

impl Default for CalibrationAssistant {
    fn default() -> Self {
        Self::new()
    }
}

impl CalibrationAssistant {
    pub fn new() -> Self {
        Self {
            active: false,
            completed: false,
            start_ms: 0.0,
            bpm: 100.0,
            beat_interval_ms: 600.0,
            raw_deltas_ms: Vec::with_capacity(TOTAL_CALIBRATION_BEATS),
            last_result_v2: None,
            data: CalibrationData::default(),
        }
    }

    pub fn start(&mut self, start_ms: f64, bpm: f64) {
        let clamped_bpm = bpm.clamp(40.0, 200.0);
        self.active = true;
        self.completed = false;
        self.start_ms = start_ms;
        self.bpm = clamped_bpm;
        self.beat_interval_ms = 60_000.0 / clamped_bpm;
        self.raw_deltas_ms.clear();
    }

    pub fn stop(&mut self) {
        self.active = false;
    }

    pub fn record_tap_at(&mut self, tap_raw_ms: f64) -> Result<CalibrationTapResult, String> {
        if !self.active {
            return Err("Calibration session is not active".to_string());
        }
        let elapsed = tap_raw_ms - self.start_ms;
        let nearest_beat = (elapsed / self.beat_interval_ms).round().max(0.0);
        let expected_ms = self.start_ms + nearest_beat * self.beat_interval_ms;
        let delta_ms = tap_raw_ms - expected_ms;
        self.record_delta_ms(delta_ms)
    }

    pub fn record_delta_ms(&mut self, delta_ms: f64) -> Result<CalibrationTapResult, String> {
        if !self.active {
            return Err("Calibration session is not active".to_string());
        }
        if !delta_ms.is_finite() {
            return Err("Calibration delta must be finite".to_string());
        }
        if self.raw_deltas_ms.len() >= TOTAL_CALIBRATION_BEATS {
            return Err("Calibration already collected all 16 taps".to_string());
        }

        self.raw_deltas_ms.push(delta_ms);
        let tap_index = self.raw_deltas_ms.len();
        let discarded = tap_index <= DISCARDED_CALIBRATION_BEATS;
        let kept_deltas_ms = self.kept_deltas().to_vec();
        let current_median_ms = compute_median(&kept_deltas_ms);
        let completed = tap_index == TOTAL_CALIBRATION_BEATS;
        let mut result_v2 = None;

        if completed {
            self.active = false;
            self.completed = true;
            let evaluated = evaluate_human_calibration(
                &self.raw_deltas_ms,
                self.data.device_type,
                DISCARDED_CALIBRATION_BEATS,
                self.data.locked_by_teacher,
            );
            // Guard: NEVER overwrite saved offset when unstable or locked by teacher.
            if evaluated.quality != CalibrationQuality::Unstable && !self.data.locked_by_teacher {
                self.data.latency_offset_ms = evaluated.offset_ms;
                self.data.latency_offset_us = (evaluated.offset_ms * 1000.0).round() as i64;
                self.data.sample_count = evaluated.sample_count;
                self.data.discarded_count = DISCARDED_CALIBRATION_BEATS;
            }
            self.last_result_v2 = Some(evaluated.clone());
            result_v2 = Some(evaluated);
        }

        Ok(CalibrationTapResult {
            tap_index,
            total_beats: TOTAL_CALIBRATION_BEATS,
            discarded,
            delta_ms,
            kept_deltas_ms,
            current_median_ms,
            completed,
            result_v2,
        })
    }

    pub fn apply_loopback_result(&mut self, result: CalibrationResultV2) -> CalibrationResultV2 {
        if result.quality == CalibrationQuality::Valid && !self.data.locked_by_teacher {
            self.data.latency_offset_ms = (result.offset_ms * 10.0).round() / 10.0;
            self.data.latency_offset_us = (self.data.latency_offset_ms * 1000.0).round() as i64;
            self.data.sample_count = result.sample_count;
            self.data.discarded_count = 0;
        }
        self.last_result_v2 = Some(result.clone());
        result
    }

    pub fn kept_deltas(&self) -> &[f64] {
        if self.raw_deltas_ms.len() <= DISCARDED_CALIBRATION_BEATS {
            &[]
        } else {
            &self.raw_deltas_ms[DISCARDED_CALIBRATION_BEATS..]
        }
    }

    pub fn data(&self) -> &CalibrationData {
        &self.data
    }

    pub fn last_result_v2(&self) -> Option<&CalibrationResultV2> {
        self.last_result_v2.as_ref()
    }

    pub fn set_device_type(&mut self, device_type: CalibrationDeviceType) {
        self.data.device_type = device_type;
    }

    pub fn verify_teacher_pin(&self, pin: &str) -> bool {
        let expected = self
            .data
            .teacher_pin_hash
            .clone()
            .unwrap_or_else(|| fnv1a_pin_hash(DEFAULT_TEACHER_PIN));
        fnv1a_pin_hash(pin) == expected
    }

    pub fn set_teacher_lock(&mut self, locked: bool, pin: Option<&str>) -> bool {
        if locked {
            if let Some(p) = pin {
                if !p.trim().is_empty() {
                    self.data.teacher_pin_hash = Some(fnv1a_pin_hash(p));
                }
            }
            self.data.locked_by_teacher = true;
            return true;
        }
        if let Some(p) = pin {
            if !p.is_empty() && !self.verify_teacher_pin(p) {
                return false;
            }
        }
        self.data.locked_by_teacher = false;
        true
    }

    pub fn set_latency_offset_ms(&mut self, offset_ms: f64) -> CalibrationData {
        if !self.data.locked_by_teacher {
            let clamped = offset_ms.clamp(-500.0, 500.0);
            self.data.latency_offset_ms = clamped;
            self.data.latency_offset_us = (clamped * 1000.0).round() as i64;
        }
        self.data.clone()
    }

    pub fn set_mic_calibration(&mut self, pp_rms: f32, ff_rms: f32) -> CalibrationData {
        let safe_pp = pp_rms.max(1e-5);
        let safe_ff = ff_rms.max(safe_pp + 1e-4);
        self.data.mic_pp_rms = safe_pp;
        self.data.mic_ff_rms = safe_ff;
        self.data.clone()
    }

    pub fn set_data(&mut self, mut data: CalibrationData) -> CalibrationData {
        data.latency_offset_ms = data.latency_offset_ms.clamp(-500.0, 500.0);
        data.latency_offset_us = (data.latency_offset_ms * 1000.0).round() as i64;
        let safe_pp = data.mic_pp_rms.max(1e-5);
        data.mic_pp_rms = safe_pp;
        data.mic_ff_rms = data.mic_ff_rms.max(safe_pp + 1e-4);
        self.data = data.clone();
        data
    }

    pub fn status(&self) -> CalibrationStatus {
        let kept = self.kept_deltas().to_vec();
        CalibrationStatus {
            active: self.active,
            completed: self.completed,
            bpm: self.bpm,
            tap_count: self.raw_deltas_ms.len(),
            total_beats: TOTAL_CALIBRATION_BEATS,
            discarded_beats: DISCARDED_CALIBRATION_BEATS,
            median_ms: compute_median(&kept),
            kept_deltas_ms: kept,
            data: self.data.clone(),
        }
    }

    pub fn to_json_string(&self) -> Result<String, String> {
        serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())
    }

    pub fn load_from_json(&mut self, json: &str) -> Result<CalibrationData, String> {
        let parsed: CalibrationData = serde_json::from_str(json).map_err(|e| e.to_string())?;
        Ok(self.set_data(parsed))
    }

    pub fn save_to_file(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let json = self.to_json_string()?;
        fs::write(path, json).map_err(|e| e.to_string())
    }

    pub fn load_from_file(&mut self, path: &Path) -> Result<CalibrationData, String> {
        let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
        self.load_from_json(&content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discards_first_four_taps_and_computes_exact_median_of_twelve() {
        let mut assistant = CalibrationAssistant::new();
        assistant.set_device_type(CalibrationDeviceType::Mic);
        assistant.start(0.0, 100.0);

        let warmup = [999.0, -450.0, 300.0, -250.0];
        for (idx, delta) in warmup.iter().enumerate() {
            let res = assistant.record_delta_ms(*delta).unwrap();
            assert_eq!(res.tap_index, idx + 1);
            assert!(res.discarded);
            assert!(res.kept_deltas_ms.is_empty());
            assert_eq!(res.current_median_ms, None);
            assert!(!res.completed);
        }

        let kept = [
            42.0, 30.0, 50.0, 34.0, 28.0, 38.0, 45.0, 32.0, 40.0, 31.0, 41.0, 36.0,
        ];
        let mut last = None;
        for delta in kept.iter() {
            let res = assistant.record_delta_ms(*delta).unwrap();
            last = Some(res);
        }

        let final_res = last.unwrap();
        assert!(final_res.completed);
        assert_eq!(final_res.kept_deltas_ms.len(), 12);
        assert!((final_res.current_median_ms.unwrap() - 37.0).abs() < 1e-9);
        assert!((assistant.data().latency_offset_ms - 37.0).abs() < 1e-9);
        assert_eq!(assistant.data().latency_offset_us, 37_000);
        assert_eq!(
            final_res.result_v2.unwrap().quality,
            CalibrationQuality::Valid
        );
    }

    #[test]
    fn rejects_unstable_calibration_without_overwriting_offset() {
        let mut assistant = CalibrationAssistant::new();
        assistant.set_latency_offset_ms(22.0);
        assistant.start(0.0, 100.0);

        let unstable = [
            0.0, 0.0, 0.0, 0.0, // warmup
            -40.0, 50.0, -35.0, 45.0, -50.0, 60.0, -25.0, 55.0, -45.0, 40.0, -30.0, 65.0,
        ];
        let mut last = None;
        for d in unstable {
            last = Some(assistant.record_delta_ms(d).unwrap());
        }
        let v2 = last.unwrap().result_v2.unwrap();
        assert_eq!(v2.quality, CalibrationQuality::Unstable);
        assert!((assistant.data().latency_offset_ms - 22.0).abs() < 1e-9);
    }

    #[test]
    fn loopback_estimates_exact_sample_delay() {
        let sr = 48_000;
        let delay_samples = 1_680usize; // 35.0 ms
        let probe = generate_loopback_probe_signal(sr, 8, 0.26);
        let mut recorded = vec![0.0_f32; probe.signal.len() + delay_samples + 100];
        for (i, &s) in probe.signal.iter().enumerate() {
            recorded[i + delay_samples] = s * 0.65;
        }
        let res = estimate_loopback_latency(
            &recorded,
            &probe.template,
            &probe.pulse_emit_frames,
            sr,
            1.0,
            220.0,
            false,
        );
        assert_eq!(res.quality, CalibrationQuality::Valid);
        assert!((res.offset_ms - 35.0).abs() < 0.1, "got {}", res.offset_ms);
    }

    #[test]
    fn loopback_calibration_persists_and_compensates_master_clock() {
        let sr = 48_000;
        let delay_samples = 1_800usize; // 37.5 ms
        let probe = generate_loopback_probe_signal(sr, 8, 0.26);
        let mut recorded = vec![0.0_f32; probe.signal.len() + delay_samples + 256];
        for (i, sample) in recorded.iter_mut().enumerate() {
            // Deterministic low-amplitude pseudo-noise
            let n = ((i.wrapping_mul(1103515245).wrapping_add(12345) >> 16) & 0x7fff) as f32;
            *sample = (n / 32767.0 * 2.0 - 1.0) * 0.01;
        }
        for (i, &s) in probe.signal.iter().enumerate() {
            recorded[i + delay_samples] += s * 0.72;
        }

        let res = estimate_loopback_latency(
            &recorded,
            &probe.template,
            &probe.pulse_emit_frames,
            sr,
            1.0,
            220.0,
            false,
        );
        assert_eq!(res.quality, CalibrationQuality::Valid);
        assert!(
            (res.offset_ms - 37.5).abs() < 0.5,
            "expected ~37.5 ms, got {}",
            res.offset_ms
        );

        let mut assistant = CalibrationAssistant::new();
        assistant.apply_loopback_result(res);
        let clock = crate::audio::clock::MasterAudioClock::new(sr);
        clock.set_running(true);
        clock.set_calibration_offset_us(assistant.data().latency_offset_us);
        clock.advance_samples(4_800); // 100.0 ms raw hardware time
        assert!((clock.raw_now_ms() - 100.0).abs() < 0.05);
        assert!(
            (clock.now_ms() - 62.5).abs() < 0.5,
            "expected compensated ~62.5 ms, got {}",
            clock.now_ms()
        );

        let tmp_path = std::env::temp_dir().join(format!(
            "ra_phase4c_cal_{}.json",
            std::process::id()
        ));
        assistant.save_to_file(&tmp_path).expect("save calibration");
        let mut reloaded = CalibrationAssistant::new();
        let data = reloaded.load_from_file(&tmp_path).expect("load calibration");
        let _ = std::fs::remove_file(&tmp_path);
        assert!((data.latency_offset_ms - assistant.data().latency_offset_ms).abs() < 1e-6);
        assert_eq!(data.latency_offset_us, assistant.data().latency_offset_us);
    }
}
