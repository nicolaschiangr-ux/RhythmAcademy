use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU64, Ordering};

/// Snapshot of the sample-accurate master audio clock returned over IPC.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ClockSnapshot {
    pub samples_played: u64,
    pub sample_rate: u32,
    pub raw_timestamp_us: u64,
    pub timestamp_us: u64,
    pub timestamp_ms: f64,
    pub calibration_offset_us: i64,
    pub is_running: bool,
}

/// Hardware-backed sample-accurate master audio clock.
///
/// The internal `samples_played` counter is incremented exclusively from the
/// `cpal` audio output callback. All musical timing and input event timestamps
/// derive from this counter converted with integer 128-bit arithmetic:
/// `(samples * 1_000_000) / sample_rate`, compensated by `calibration_offset_us`.
#[derive(Debug)]
pub struct MasterAudioClock {
    samples_played: AtomicU64,
    sample_rate: AtomicU32,
    calibration_offset_us: AtomicI64,
    is_running: AtomicBool,
}

impl Default for MasterAudioClock {
    fn default() -> Self {
        Self::new(48_000)
    }
}

impl MasterAudioClock {
    /// Creates a new stopped clock initialized with the given fallback sample rate.
    pub fn new(sample_rate: u32) -> Self {
        Self {
            samples_played: AtomicU64::new(0),
            sample_rate: AtomicU32::new(sample_rate.max(1)),
            calibration_offset_us: AtomicI64::new(0),
            is_running: AtomicBool::new(false),
        }
    }

    /// Converts a frame/sample count to microseconds without floating-point drift.
    #[inline]
    pub fn samples_to_us(samples: u64, sample_rate: u32) -> u64 {
        let sr = sample_rate.max(1) as u128;
        ((samples as u128) * 1_000_000u128 / sr) as u64
    }

    /// Resets the frame counter to zero and updates the active device sample rate.
    pub fn reset(&self, sample_rate: u32) {
        self.sample_rate
            .store(sample_rate.max(1), Ordering::Release);
        self.samples_played.store(0, Ordering::Release);
    }

    /// Repositions the sample counter to match `ms` milliseconds using the active sample rate.
    ///
    /// Used when anchoring Wait Mode transport to a specific score timestamp.
    pub fn set_position_ms(&self, ms: f64) {
        let clamped_ms = if ms.is_finite() { ms.max(0.0) } else { 0.0 };
        let sr = self.sample_rate.load(Ordering::Acquire).max(1) as f64;
        let samples = ((clamped_ms * sr) / 1000.0).round() as u64;
        self.samples_played.store(samples, Ordering::Release);
    }

    /// Marks the hardware output stream as running or stopped.
    pub fn set_running(&self, running: bool) {
        self.is_running.store(running, Ordering::Release);
    }

    /// Returns whether the hardware output stream is currently active.
    #[inline]
    pub fn is_running(&self) -> bool {
        self.is_running.load(Ordering::Acquire)
    }

    /// Returns the active sample rate in Hz.
    #[inline]
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate.load(Ordering::Acquire).max(1)
    }

    /// Advances the clock by `frames` output frames.
    ///
    /// MUST be called exclusively from the `cpal` output callback.
    #[inline]
    pub fn advance_samples(&self, frames: u64) {
        self.samples_played.fetch_add(frames, Ordering::Release);
    }

    /// Sets the hardware latency compensation offset in microseconds.
    ///
    /// Positive offset means user inputs arrive late relative to the audio beat,
    /// so `now_us()` subtracts `calibration_offset_us` from the raw hardware time.
    pub fn set_calibration_offset_us(&self, offset_us: i64) {
        self.calibration_offset_us
            .store(offset_us, Ordering::Release);
    }

    /// Convenience setter accepting offset in milliseconds.
    pub fn set_calibration_offset_ms(&self, offset_ms: f64) {
        let offset_us = (offset_ms * 1000.0).round() as i64;
        self.set_calibration_offset_us(offset_us);
    }

    /// Returns the current latency compensation offset in microseconds.
    #[inline]
    pub fn calibration_offset_us(&self) -> i64 {
        self.calibration_offset_us.load(Ordering::Acquire)
    }

    /// Returns raw uncompensated hardware elapsed time in microseconds.
    ///
    /// Used by `CalibrationAssistant` to measure true round-trip latency.
    #[inline]
    pub fn raw_now_us(&self) -> u64 {
        let samples = self.samples_played.load(Ordering::Acquire);
        let sr = self.sample_rate.load(Ordering::Acquire);
        Self::samples_to_us(samples, sr)
    }

    /// Returns raw uncompensated hardware elapsed time in milliseconds.
    #[inline]
    pub fn raw_now_ms(&self) -> f64 {
        self.raw_now_us() as f64 / 1000.0
    }

    /// Returns calibration-compensated timestamp in microseconds.
    #[inline]
    pub fn now_us(&self) -> u64 {
        let raw = self.raw_now_us() as i128;
        let offset = self.calibration_offset_us.load(Ordering::Acquire) as i128;
        (raw - offset).max(0) as u64
    }

    /// Returns calibration-compensated timestamp in milliseconds.
    #[inline]
    pub fn now_ms(&self) -> f64 {
        self.now_us() as f64 / 1000.0
    }

    /// Captures a coherent snapshot of clock state for IPC telemetry.
    pub fn snapshot(&self) -> ClockSnapshot {
        let samples_played = self.samples_played.load(Ordering::Acquire);
        let sample_rate = self.sample_rate.load(Ordering::Acquire).max(1);
        let calibration_offset_us = self.calibration_offset_us.load(Ordering::Acquire);
        let is_running = self.is_running.load(Ordering::Acquire);
        let raw_timestamp_us = Self::samples_to_us(samples_played, sample_rate);
        let timestamp_us = ((raw_timestamp_us as i128) - (calibration_offset_us as i128)).max(0) as u64;

        ClockSnapshot {
            samples_played,
            sample_rate,
            raw_timestamp_us,
            timestamp_us,
            timestamp_ms: timestamp_us as f64 / 1000.0,
            calibration_offset_us,
            is_running,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_samples_to_microseconds_exactly() {
        assert_eq!(MasterAudioClock::samples_to_us(48_000, 48_000), 1_000_000);
        assert_eq!(MasterAudioClock::samples_to_us(24_000, 48_000), 500_000);
        assert_eq!(MasterAudioClock::samples_to_us(44_100, 44_100), 1_000_000);
        assert_eq!(MasterAudioClock::samples_to_us(441, 44_100), 10_000);
    }

    #[test]
    fn handles_large_sample_counts_without_overflow() {
        // 100 hours at 96 kHz = 34,560,000,000 samples (exceeds u32 and would overflow u64 * 1_000_000)
        let samples = 96_000u64 * 3600 * 100;
        assert_eq!(
            MasterAudioClock::samples_to_us(samples, 96_000),
            360_000_000_000u64
        );
    }

    #[test]
    fn applies_positive_and_negative_calibration_offset() {
        let clock = MasterAudioClock::new(48_000);
        clock.set_running(true);
        clock.advance_samples(4_800); // 100 ms = 100_000 us
        assert_eq!(clock.raw_now_us(), 100_000);
        assert_eq!(clock.now_us(), 100_000);

        clock.set_calibration_offset_us(25_000); // +25 ms late hardware
        assert_eq!(clock.now_us(), 75_000);
        assert!((clock.now_ms() - 75.0).abs() < 1e-9);

        clock.set_calibration_offset_us(-10_000); // -10 ms early offset
        assert_eq!(clock.now_us(), 110_000);

        // Clamps safely at zero if raw < positive offset.
        clock.set_calibration_offset_us(250_000);
        assert_eq!(clock.now_us(), 0);
    }

    #[test]
    fn snapshot_reflects_reset_and_state() {
        let clock = MasterAudioClock::new(48_000);
        clock.set_running(true);
        clock.advance_samples(2_400);
        let snap = clock.snapshot();
        assert_eq!(snap.samples_played, 2_400);
        assert_eq!(snap.sample_rate, 48_000);
        assert_eq!(snap.raw_timestamp_us, 50_000);
        assert!(snap.is_running);

        clock.reset(44_100);
        clock.set_running(false);
        let reset_snap = clock.snapshot();
        assert_eq!(reset_snap.samples_played, 0);
        assert_eq!(reset_snap.sample_rate, 44_100);
        assert!(!reset_snap.is_running);
    }

    #[test]
    fn anchors_position_ms_accurately() {
        let clock = MasterAudioClock::new(48_000);
        clock.set_position_ms(1_250.0);
        assert_eq!(clock.snapshot().samples_played, 60_000);
        assert!((clock.raw_now_ms() - 1_250.0).abs() < 1e-6);

        // Negative or non-finite values clamp safely to 0.
        clock.set_position_ms(-42.0);
        assert_eq!(clock.snapshot().samples_played, 0);
        clock.set_position_ms(f64::NAN);
        assert_eq!(clock.snapshot().samples_played, 0);
    }
}
