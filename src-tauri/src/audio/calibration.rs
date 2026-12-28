use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

pub const TOTAL_CALIBRATION_BEATS: usize = 16;
pub const DISCARDED_CALIBRATION_BEATS: usize = 4;
pub const DEFAULT_MIC_PP_RMS: f32 = 0.015;
pub const DEFAULT_MIC_FF_RMS: f32 = 0.25;

/// Persisted audio latency and microphone dynamic calibration data.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalibrationData {
    pub latency_offset_ms: f64,
    pub latency_offset_us: i64,
    pub mic_pp_rms: f32,
    pub mic_ff_rms: f32,
    pub sample_count: usize,
    pub discarded_count: usize,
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

/// Computes the exact median of a slice of finite `f64` values.
pub fn compute_median(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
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

/// 16-beat audio latency calibration assistant.
///
/// Records up to 16 taps against a steady metronome grid, discards the first 4
/// warm-up taps, and computes the exact median offset (in ms) across taps 5..=16.
#[derive(Debug, Clone)]
pub struct CalibrationAssistant {
    active: bool,
    completed: bool,
    start_ms: f64,
    bpm: f64,
    beat_interval_ms: f64,
    raw_deltas_ms: Vec<f64>,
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
            data: CalibrationData::default(),
        }
    }

    /// Initializes a new 16-beat calibration run anchored at `start_ms`.
    pub fn start(&mut self, start_ms: f64, bpm: f64) {
        let clamped_bpm = bpm.clamp(40.0, 200.0);
        self.active = true;
        self.completed = false;
        self.start_ms = start_ms;
        self.bpm = clamped_bpm;
        self.beat_interval_ms = 60_000.0 / clamped_bpm;
        self.raw_deltas_ms.clear();
    }

    /// Records a tap using the uncompensated hardware clock timestamp in ms.
    ///
    /// Aligns the tap against the nearest expected beat on the calibration grid.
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

    /// Records an already-computed beat error delta in ms (`actual_ms - expected_ms`).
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

        if completed {
            self.active = false;
            self.completed = true;
            if let Some(median) = current_median_ms {
                self.data.latency_offset_ms = median;
                self.data.latency_offset_us = (median * 1000.0).round() as i64;
                self.data.sample_count = kept_deltas_ms.len();
                self.data.discarded_count = DISCARDED_CALIBRATION_BEATS;
            }
        }

        Ok(CalibrationTapResult {
            tap_index,
            total_beats: TOTAL_CALIBRATION_BEATS,
            discarded,
            delta_ms,
            kept_deltas_ms,
            current_median_ms,
            completed,
        })
    }

    /// Returns taps 5..=16 (after discarding the first 4 warm-up taps).
    pub fn kept_deltas(&self) -> &[f64] {
        if self.raw_deltas_ms.len() <= DISCARDED_CALIBRATION_BEATS {
            &[]
        } else {
            &self.raw_deltas_ms[DISCARDED_CALIBRATION_BEATS..]
        }
    }

    /// Returns the persisted calibration payload.
    pub fn data(&self) -> &CalibrationData {
        &self.data
    }

    /// Updates latency offset manually (e.g. restored from frontend storage or user tweak).
    pub fn set_latency_offset_ms(&mut self, offset_ms: f64) -> CalibrationData {
        let clamped = offset_ms.clamp(-500.0, 500.0);
        self.data.latency_offset_ms = clamped;
        self.data.latency_offset_us = (clamped * 1000.0).round() as i64;
        self.data.clone()
    }

    /// Updates microphone dynamic calibration bounds `[pp_rms, ff_rms]`.
    pub fn set_mic_calibration(&mut self, pp_rms: f32, ff_rms: f32) -> CalibrationData {
        let safe_pp = pp_rms.max(1e-5);
        let safe_ff = ff_rms.max(safe_pp + 1e-4);
        self.data.mic_pp_rms = safe_pp;
        self.data.mic_ff_rms = safe_ff;
        self.data.clone()
    }

    /// Replaces the current calibration data wholesale.
    pub fn set_data(&mut self, mut data: CalibrationData) -> CalibrationData {
        data.latency_offset_ms = data.latency_offset_ms.clamp(-500.0, 500.0);
        data.latency_offset_us = (data.latency_offset_ms * 1000.0).round() as i64;
        let safe_pp = data.mic_pp_rms.max(1e-5);
        data.mic_pp_rms = safe_pp;
        data.mic_ff_rms = data.mic_ff_rms.max(safe_pp + 1e-4);
        self.data = data.clone();
        data
    }

    /// Returns a full status snapshot suitable for IPC responses.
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

    /// Serializes calibration data as pretty JSON.
    pub fn to_json_string(&self) -> Result<String, String> {
        serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())
    }

    /// Loads calibration data from a JSON string.
    pub fn load_from_json(&mut self, json: &str) -> Result<CalibrationData, String> {
        let parsed: CalibrationData = serde_json::from_str(json).map_err(|e| e.to_string())?;
        Ok(self.set_data(parsed))
    }

    /// Persists calibration JSON to disk, creating parent directories if needed.
    pub fn save_to_file(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let json = self.to_json_string()?;
        fs::write(path, json).map_err(|e| e.to_string())
    }

    /// Loads calibration JSON from disk into this assistant.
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
        assistant.start(0.0, 100.0); // 600 ms interval

        // First 4 taps contain extreme outliers that must be discarded.
        let warmup = [999.0, -450.0, 300.0, -250.0];
        for (idx, delta) in warmup.iter().enumerate() {
            let res = assistant.record_delta_ms(*delta).unwrap();
            assert_eq!(res.tap_index, idx + 1);
            assert!(res.discarded);
            assert!(res.kept_deltas_ms.is_empty());
            assert_eq!(res.current_median_ms, None);
            assert!(!res.completed);
        }

        // Next 12 taps (unsorted): sorted = [28, 30, 31, 32, 34, 36, 38, 40, 41, 42, 45, 50]
        // Median = (36 + 38) / 2 = 37.0 ms
        let kept = [
            42.0, 30.0, 50.0, 34.0, 28.0, 38.0, 45.0, 32.0, 40.0, 31.0, 41.0, 36.0,
        ];
        let mut last = None;
        for (idx, delta) in kept.iter().enumerate() {
            let res = assistant.record_delta_ms(*delta).unwrap();
            assert_eq!(res.tap_index, 5 + idx);
            assert!(!res.discarded);
            assert_eq!(res.kept_deltas_ms.len(), idx + 1);
            last = Some(res);
        }

        let final_res = last.unwrap();
        assert!(final_res.completed);
        assert_eq!(final_res.kept_deltas_ms.len(), 12);
        assert!((final_res.current_median_ms.unwrap() - 37.0).abs() < 1e-9);
        assert!((assistant.data().latency_offset_ms - 37.0).abs() < 1e-9);
        assert_eq!(assistant.data().latency_offset_us, 37_000);
        assert_eq!(assistant.data().sample_count, 12);
        assert_eq!(assistant.data().discarded_count, 4);
    }

    #[test]
    fn record_tap_at_aligns_to_nearest_beat_grid() {
        let mut assistant = CalibrationAssistant::new();
        assistant.start(1000.0, 120.0); // 500 ms interval: beats at 1000, 1500, 2000, ...

        for beat in 0..16 {
            let tap_ms = 1000.0 + (beat as f64) * 500.0 + if beat < 4 { 180.0 } else { 42.5 };
            let res = assistant.record_tap_at(tap_ms).unwrap();
            if beat == 15 {
                assert!(res.completed);
                assert!((res.current_median_ms.unwrap() - 42.5).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn serializes_and_deserializes_calibration_json() {
        let mut assistant = CalibrationAssistant::new();
        assistant.set_latency_offset_ms(34.25);
        assistant.set_mic_calibration(0.02, 0.35);

        let json = assistant.to_json_string().unwrap();

        let mut loaded = CalibrationAssistant::new();
        let data = loaded.load_from_json(&json).unwrap();
        assert!((data.latency_offset_ms - 34.25).abs() < 1e-9);
        assert_eq!(data.latency_offset_us, 34_250);
        assert!((data.mic_pp_rms - 0.02).abs() < 1e-6);
        assert!((data.mic_ff_rms - 0.35).abs() < 1e-6);
    }

    #[test]
    fn median_helper_handles_empty_odd_and_even_slices() {
        assert_eq!(compute_median(&[]), None);
        assert_eq!(compute_median(&[12.0]), Some(12.0));
        assert_eq!(compute_median(&[30.0, 10.0, 20.0]), Some(20.0));
        assert_eq!(compute_median(&[40.0, 10.0, 20.0, 30.0]), Some(25.0));
    }
}
