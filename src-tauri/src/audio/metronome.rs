use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

/// Musical accent weight for a synthesized metronome pulse.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AccentLevel {
    /// Primary downbeat (1320 Hz).
    Strong,
    /// Secondary group accent, e.g. `7/8 = 2+2+3` (990 Hz).
    Medium,
    /// Regular weak pulse (660 Hz).
    Weak,
    /// Internal subdivision tick (880 Hz, short low-amplitude envelope).
    Subdivision,
}

impl AccentLevel {
    /// Base oscillator frequency in Hz for the synthesized click.
    #[inline]
    pub const fn frequency_hz(self) -> f32 {
        match self {
            AccentLevel::Strong => 1320.0,
            AccentLevel::Medium => 990.0,
            AccentLevel::Weak => 660.0,
            AccentLevel::Subdivision => 880.0,
        }
    }

    /// Peak amplitude scaling for clear dynamic separation without clipping.
    #[inline]
    pub const fn gain(self) -> f32 {
        match self {
            AccentLevel::Strong => 0.72,
            AccentLevel::Medium => 0.50,
            AccentLevel::Weak => 0.34,
            AccentLevel::Subdivision => 0.16,
        }
    }

    /// Exponential decay time constant in milliseconds.
    #[inline]
    pub const fn decay_ms(self) -> f32 {
        match self {
            AccentLevel::Strong => 14.0,
            AccentLevel::Medium => 11.0,
            AccentLevel::Weak => 9.0,
            AccentLevel::Subdivision => 5.5,
        }
    }

    /// Total active duration in milliseconds before the click voice terminates.
    #[inline]
    pub const fn duration_ms(self) -> f32 {
        match self {
            AccentLevel::Strong => 48.0,
            AccentLevel::Medium => 38.0,
            AccentLevel::Weak => 30.0,
            AccentLevel::Subdivision => 18.0,
        }
    }
}

/// Explicitly scheduled click event (in unscaled or already-scaled session ms).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScheduledBeat {
    pub time_ms: f64,
    pub accent: AccentLevel,
}

/// Configuration used to initialize a `MetronomeEngine` inside the audio thread.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetronomeConfig {
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default = "default_bpm")]
    pub bpm: f64,
    #[serde(default = "default_speed_factor")]
    pub speed_factor: f64,
    #[serde(default = "default_accent_pattern")]
    pub accent_pattern: Vec<AccentLevel>,
    #[serde(default = "default_subdivisions")]
    pub subdivisions_per_beat: u8,
    #[serde(default)]
    pub count_in_beats: u32,
    #[serde(default)]
    pub beat_schedule: Option<Vec<ScheduledBeat>>,
}

fn default_enabled() -> bool {
    true
}

fn default_bpm() -> f64 {
    120.0
}

fn default_speed_factor() -> f64 {
    1.0
}

fn default_accent_pattern() -> Vec<AccentLevel> {
    vec![
        AccentLevel::Strong,
        AccentLevel::Weak,
        AccentLevel::Weak,
        AccentLevel::Weak,
    ]
}

fn default_subdivisions() -> u8 {
    1
}

impl Default for MetronomeConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            bpm: 120.0,
            speed_factor: 1.0,
            accent_pattern: default_accent_pattern(),
            subdivisions_per_beat: 1,
            count_in_beats: 0,
            beat_schedule: None,
        }
    }
}

/// Helper to build an accent pattern from an additive grouping (e.g. `&[2, 2, 3]` for 7/8).
pub fn accent_pattern_from_grouping(grouping: &[usize]) -> Vec<AccentLevel> {
    let mut pattern = Vec::new();
    for (group_idx, &group_len) in grouping.iter().enumerate() {
        let len = group_len.max(1);
        for pos in 0..len {
            let level = if group_idx == 0 && pos == 0 {
                AccentLevel::Strong
            } else if pos == 0 {
                AccentLevel::Medium
            } else {
                AccentLevel::Weak
            };
            pattern.push(level);
        }
    }
    if pattern.is_empty() {
        pattern.push(AccentLevel::Strong);
    }
    pattern
}

#[derive(Debug, Clone, Copy)]
struct ClickVoice {
    active: bool,
    accent: AccentLevel,
    sample_pos: u32,
    total_samples: u32,
    attack_samples: f32,
    decay_samples: f32,
    phase: f32,
    phase_inc: f32,
}

impl ClickVoice {
    const fn inactive() -> Self {
        Self {
            active: false,
            accent: AccentLevel::Weak,
            sample_pos: 0,
            total_samples: 0,
            attack_samples: 1.0,
            decay_samples: 1.0,
            phase: 0.0,
            phase_inc: 0.0,
        }
    }

    fn trigger(&mut self, accent: AccentLevel, sample_rate: u32) {
        let sr = sample_rate.max(1) as f32;
        self.active = true;
        self.accent = accent;
        self.sample_pos = 0;
        self.total_samples = ((accent.duration_ms() * 0.001) * sr).ceil().max(1.0) as u32;
        self.attack_samples = (0.0005 * sr).max(1.0); // 0.5 ms crisp transient
        self.decay_samples = ((accent.decay_ms() * 0.001) * sr).max(1.0);
        self.phase = 0.0;
        self.phase_inc = TAU * accent.frequency_hz() / sr;
    }

    #[inline]
    fn next_sample(&mut self) -> f32 {
        if !self.active {
            return 0.0;
        }
        if self.sample_pos >= self.total_samples {
            self.active = false;
            return 0.0;
        }

        let pos = self.sample_pos as f32;
        let attack = if pos < self.attack_samples {
            pos / self.attack_samples
        } else {
            1.0
        };
        let decay = (-pos / self.decay_samples).exp();
        let envelope = attack * decay * self.accent.gain();

        // Fundamental sine plus subtle 2nd harmonic for crisp editorial woodblock tone.
        let body = self.phase.sin() + 0.18 * (2.0 * self.phase).sin();

        self.phase += self.phase_inc;
        if self.phase >= TAU {
            self.phase -= TAU;
        }
        self.sample_pos += 1;

        body * envelope * 0.85
    }
}

const MAX_VOICES: usize = 4;

/// Allocation-free (during callback rendering) synthesized metronome engine.
///
/// Supports periodic beats with irregular accent patterns (e.g. `7/8 = 2+2+3`),
/// optional subdivisions, configurable count-in, and explicit pre-scheduled beat
/// lists for variable-tempo scores.
pub struct MetronomeEngine {
    sample_rate: u32,
    enabled: bool,
    bpm: f64,
    speed_factor: f64,
    accent_pattern: Vec<AccentLevel>,
    subdivisions_per_beat: u8,
    count_in_beats: u32,
    current_sample: u64,
    subdivision_step_samples: f64,
    next_trigger_sample: f64,
    subdivision_index: u64,
    beat_schedule: Option<Vec<ScheduledBeat>>,
    next_schedule_idx: usize,
    voices: [ClickVoice; MAX_VOICES],
    next_voice_slot: usize,
    total_triggers: u64,
    last_trigger_accent: Option<AccentLevel>,
    last_trigger_sample: Option<u64>,
}

impl MetronomeEngine {
    /// Creates a new metronome engine calibrated to `sample_rate`.
    pub fn new(sample_rate: u32, config: MetronomeConfig) -> Self {
        let sr = sample_rate.max(1);
        let bpm = config.bpm.clamp(20.0, 360.0);
        let speed_factor = config.speed_factor.clamp(0.40, 1.20);
        let subdivisions_per_beat = config.subdivisions_per_beat.clamp(1, 8);
        let accent_pattern = if config.accent_pattern.is_empty() {
            default_accent_pattern()
        } else {
            config.accent_pattern
        };

        let effective_bpm = bpm * speed_factor;
        let beat_samples = (sr as f64) * 60.0 / effective_bpm;
        let subdivision_step_samples = beat_samples / (subdivisions_per_beat as f64);

        let beat_schedule = config.beat_schedule.map(|mut schedule| {
            schedule.sort_by(|a, b| {
                a.time_ms
                    .partial_cmp(&b.time_ms)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            schedule
        });

        Self {
            sample_rate: sr,
            enabled: config.enabled,
            bpm,
            speed_factor,
            accent_pattern,
            subdivisions_per_beat,
            count_in_beats: config.count_in_beats,
            current_sample: 0,
            subdivision_step_samples,
            next_trigger_sample: 0.0,
            subdivision_index: 0,
            beat_schedule,
            next_schedule_idx: 0,
            voices: [ClickVoice::inactive(); MAX_VOICES],
            next_voice_slot: 0,
            total_triggers: 0,
            last_trigger_accent: None,
            last_trigger_sample: None,
        }
    }

    /// Returns the total count of triggered click events (for telemetry/tests).
    pub fn total_triggers(&self) -> u64 {
        self.total_triggers
    }

    /// Returns the accent level of the most recently triggered click, if any.
    pub fn last_trigger_accent(&self) -> Option<AccentLevel> {
        self.last_trigger_accent
    }

    /// Returns the sample index of the most recently triggered click, if any.
    pub fn last_trigger_sample(&self) -> Option<u64> {
        self.last_trigger_sample
    }

    /// Returns the effective beat interval in samples (accounting for `speed_factor`).
    pub fn beat_interval_samples(&self) -> f64 {
        (self.sample_rate as f64) * 60.0 / (self.bpm * self.speed_factor)
    }

    /// Returns total configured count-in duration in milliseconds.
    pub fn count_in_duration_ms(&self) -> f64 {
        (self.count_in_beats as f64) * 60_000.0 / (self.bpm * self.speed_factor)
    }

    #[inline]
    fn trigger_voice(&mut self, accent: AccentLevel) {
        let slot = self.next_voice_slot % MAX_VOICES;
        self.voices[slot].trigger(accent, self.sample_rate);
        self.next_voice_slot = self.next_voice_slot.wrapping_add(1);
        self.total_triggers += 1;
        self.last_trigger_accent = Some(accent);
        self.last_trigger_sample = Some(self.current_sample);
    }

    #[inline]
    fn check_triggers(&mut self) {
        if !self.enabled {
            return;
        }

        if let Some(schedule) = self.beat_schedule.as_ref() {
            // Check count-in beats before the scheduled score begins.
            let count_in_subdivs = (self.count_in_beats as u64) * (self.subdivisions_per_beat as u64);
            if self.subdivision_index < count_in_subdivs {
                if (self.current_sample as f64) + 0.5 >= self.next_trigger_sample {
                    let sub_pos = (self.subdivision_index % (self.subdivisions_per_beat as u64)) as u8;
                    let accent = if sub_pos == 0 {
                        let beat_idx = (self.subdivision_index / (self.subdivisions_per_beat as u64)) as usize;
                        if beat_idx == 0 {
                            AccentLevel::Strong
                        } else {
                            AccentLevel::Weak
                        }
                    } else {
                        AccentLevel::Subdivision
                    };
                    self.subdivision_index += 1;
                    self.next_trigger_sample += self.subdivision_step_samples;
                    self.trigger_voice(accent);
                }
                return;
            }

            let count_in_ms = self.count_in_duration_ms();
            let now_ms = (self.current_sample as f64 * 1000.0) / (self.sample_rate as f64);
            while self.next_schedule_idx < schedule.len() {
                let target_ms = count_in_ms + (schedule[self.next_schedule_idx].time_ms / self.speed_factor);
                if now_ms + (500.0 / self.sample_rate as f64) >= target_ms {
                    let accent = schedule[self.next_schedule_idx].accent;
                    self.next_schedule_idx += 1;
                    self.trigger_voice(accent);
                } else {
                    break;
                }
            }
            return;
        }

        // Continuous periodic mode (used for steady practice and latency calibration).
        if (self.current_sample as f64) + 0.5 >= self.next_trigger_sample {
            let sub = self.subdivisions_per_beat as u64;
            let sub_pos = self.subdivision_index % sub;
            let beat_idx = (self.subdivision_index / sub) as usize;
            let accent = if sub_pos == 0 {
                if self.count_in_beats > 0 && beat_idx < (self.count_in_beats as usize) {
                    if beat_idx == 0 {
                        AccentLevel::Strong
                    } else {
                        AccentLevel::Weak
                    }
                } else {
                    let pattern_beat = beat_idx.saturating_sub(self.count_in_beats as usize);
                    self.accent_pattern[pattern_beat % self.accent_pattern.len()]
                }
            } else {
                AccentLevel::Subdivision
            };

            self.subdivision_index += 1;
            self.next_trigger_sample += self.subdivision_step_samples;
            self.trigger_voice(accent);
        }
    }

    /// Renders a single mono sample and advances the internal sample counter by 1.
    #[inline]
    pub fn render_sample(&mut self) -> f32 {
        self.check_triggers();
        let mut sum = 0.0f32;
        for voice in &mut self.voices {
            sum += voice.next_sample();
        }
        self.current_sample += 1;
        sum.clamp(-1.0, 1.0)
    }

    /// Renders an interleaved output block (`data.len() / channels` frames).
    pub fn render_block(&mut self, data: &mut [f32], channels: usize) {
        let ch = channels.max(1);
        for frame in data.chunks_mut(ch) {
            let s = self.render_sample();
            for sample in frame.iter_mut() {
                *sample = s;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accent_frequencies_match_specification() {
        assert!((AccentLevel::Strong.frequency_hz() - 1320.0).abs() < 1e-6);
        assert!((AccentLevel::Medium.frequency_hz() - 990.0).abs() < 1e-6);
        assert!((AccentLevel::Weak.frequency_hz() - 660.0).abs() < 1e-6);
    }

    #[test]
    fn irregular_seven_eight_grouping_builds_exact_accent_pattern() {
        let pattern = accent_pattern_from_grouping(&[2, 2, 3]);
        assert_eq!(
            pattern,
            vec![
                AccentLevel::Strong,
                AccentLevel::Weak,
                AccentLevel::Medium,
                AccentLevel::Weak,
                AccentLevel::Medium,
                AccentLevel::Weak,
                AccentLevel::Weak,
            ]
        );
    }

    #[test]
    fn periodic_metronome_triggers_expected_accents_and_subdivisions() {
        let sr = 48_000;
        let config = MetronomeConfig {
            enabled: true,
            bpm: 120.0, // 0.5 s = 24_000 samples per beat
            speed_factor: 1.0,
            accent_pattern: accent_pattern_from_grouping(&[2, 2, 3]),
            subdivisions_per_beat: 2, // 12_000 samples per subdivision
            count_in_beats: 0,
            beat_schedule: None,
        };
        let mut engine = MetronomeEngine::new(sr, config);

        // First sample triggers Strong downbeat with audible signal.
        let mut saw_nonzero = false;
        for _ in 0..100 {
            if engine.render_sample().abs() > 0.05 {
                saw_nonzero = true;
            }
        }
        assert!(saw_nonzero);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));
        assert_eq!(engine.total_triggers(), 1);

        // Advance past first subdivision (12_000 total samples).
        for _ in 100..12_100 {
            engine.render_sample();
        }
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Subdivision));
        assert_eq!(engine.total_triggers(), 2);

        // Advance past second beat (24_000 total samples) -> Weak.
        for _ in 12_100..24_100 {
            engine.render_sample();
        }
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Weak));
        assert_eq!(engine.total_triggers(), 3);

        // Advance past third beat (48_000 total samples) -> Medium (start of 2nd group in 2+2+3).
        for _ in 24_100..48_100 {
            engine.render_sample();
        }
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Medium));
        assert_eq!(engine.total_triggers(), 5);
    }

    #[test]
    fn scheduled_metronome_respects_count_in_and_speed_factor() {
        let sr = 48_000;
        let config = MetronomeConfig {
            enabled: true,
            bpm: 120.0,
            speed_factor: 0.5, // 1000 ms per beat -> count-in of 2 beats = 2000 ms
            accent_pattern: vec![AccentLevel::Strong],
            subdivisions_per_beat: 1,
            count_in_beats: 2,
            beat_schedule: Some(vec![
                ScheduledBeat {
                    time_ms: 0.0,
                    accent: AccentLevel::Strong,
                },
                ScheduledBeat {
                    time_ms: 500.0, // at speed 0.5 -> +1000 ms -> 3000 ms total
                    accent: AccentLevel::Medium,
                },
            ]),
        };
        let mut engine = MetronomeEngine::new(sr, config);

        // t=0: count-in beat 1 (Strong)
        engine.render_sample();
        assert_eq!(engine.total_triggers(), 1);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));

        // t=1000ms (48_000 samples): count-in beat 2 (Weak)
        for _ in 1..48_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 2);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Weak));

        // t=2000ms (96_000 samples): scheduled beat 1 (Strong)
        for _ in 48_100..96_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 3);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));

        // t=3000ms (144_000 samples): scheduled beat 2 (Medium)
        for _ in 96_100..144_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 4);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Medium));
    }

    #[test]
    fn voice_decays_to_silence_between_clicks() {
        let mut engine = MetronomeEngine::new(
            48_000,
            MetronomeConfig {
                enabled: true,
                bpm: 60.0,
                speed_factor: 1.0,
                accent_pattern: vec![AccentLevel::Strong],
                subdivisions_per_beat: 1,
                count_in_beats: 0,
                beat_schedule: None,
            },
        );
        // After 60 ms (2880 samples), a Strong click (48 ms duration) must be silent.
        for _ in 0..2_880 {
            engine.render_sample();
        }
        assert_eq!(engine.render_sample(), 0.0);
    }
}
