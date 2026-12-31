use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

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

/// Audible subdivision mode for metronome clicks.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum SubdivisionMode {
    #[default]
    Off,
    Eighth,
    Sixteenth,
    Triplet,
}

impl SubdivisionMode {
    #[inline]
    pub const fn subdivisions_per_beat(self) -> u8 {
        match self {
            SubdivisionMode::Off => 1,
            SubdivisionMode::Eighth => 2,
            SubdivisionMode::Triplet => 3,
            SubdivisionMode::Sixteenth => 4,
        }
    }
}

/// Mute Bars mode to train internal pulse without silencing count-in or measure 1.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum MuteBarsMode {
    #[default]
    Off,
    Periodic,
    Random,
}

/// Configuration for Mute Bars.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MuteBarsConfig {
    #[serde(default)]
    pub mode: MuteBarsMode,
    #[serde(default = "default_play_bars")]
    pub play_bars: u32,
    #[serde(default = "default_mute_bars")]
    pub mute_bars: u32,
    #[serde(default)]
    pub random_probability: Option<f64>,
    #[serde(default)]
    pub seed: Option<u64>,
}

fn default_play_bars() -> u32 {
    2
}

fn default_mute_bars() -> u32 {
    1
}

impl Default for MuteBarsConfig {
    fn default() -> Self {
        Self {
            mode: MuteBarsMode::Off,
            play_bars: 2,
            mute_bars: 1,
            random_probability: None,
            seed: None,
        }
    }
}

/// Determines whether a 0-based measure index should be muted.
/// Rule: NEVER mute count-in or measure 1 (`measure_index == 0`).
pub fn is_measure_muted(measure_index: usize, config: Option<&MuteBarsConfig>) -> bool {
    let Some(cfg) = config else {
        return false;
    };
    if cfg.mode == MuteBarsMode::Off || measure_index == 0 {
        return false;
    }

    match cfg.mode {
        MuteBarsMode::Off => false,
        MuteBarsMode::Periodic => {
            let play = cfg.play_bars.max(1) as usize;
            let mute = cfg.mute_bars as usize;
            if mute == 0 {
                false
            } else {
                (measure_index % (play + mute)) >= play
            }
        }
        MuteBarsMode::Random => {
            let prob = cfg.random_probability.unwrap_or(0.35).clamp(0.0, 0.95);
            // Deterministic hash per (seed, measure_index)
            let mut x = cfg.seed.unwrap_or(1337).wrapping_add((measure_index as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
            x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            x ^= x >> 31;
            let unit = (x as f64) / (u64::MAX as f64);
            unit < prob
        }
    }
}

/// Explicitly scheduled click event (in unscaled or already-scaled session ms).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScheduledBeat {
    pub time_ms: f64,
    pub accent: AccentLevel,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub measure_index: Option<u32>,
}

/// Synthesized reference playback event ("Escuchar ejemplo").
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReferenceEvent {
    pub time_ms: f64,
    pub duration_ms: f64,
    #[serde(default = "default_voice_one")]
    pub voice: String,
    #[serde(default)]
    pub midi: Option<u8>,
    #[serde(default = "default_velocity")]
    pub velocity_norm: f32,
    #[serde(default)]
    pub is_melodic: bool,
    #[serde(default)]
    pub accent: bool,
}

fn default_voice_one() -> String {
    "1".to_string()
}

fn default_velocity() -> f32 {
    0.72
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
    pub subdivision_mode: SubdivisionMode,
    #[serde(default)]
    pub mute_bars: Option<MuteBarsConfig>,
    #[serde(default)]
    pub count_in_beats: u32,
    #[serde(default)]
    pub beat_schedule: Option<Vec<ScheduledBeat>>,
    #[serde(default)]
    pub beat_schedule_is_absolute_ms: bool,
    #[serde(default)]
    pub reference_schedule: Option<Vec<ReferenceEvent>>,
    #[serde(default)]
    pub count_in_duration_ms_override: Option<f64>,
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
            subdivision_mode: SubdivisionMode::Off,
            mute_bars: None,
            count_in_beats: 0,
            beat_schedule: None,
            beat_schedule_is_absolute_ms: false,
            reference_schedule: None,
            count_in_duration_ms_override: None,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RefVoiceKind {
    Clave,
    Tom,
    Melodic,
}

#[derive(Debug, Clone, Copy)]
struct ReferenceSynthVoice {
    active: bool,
    kind: RefVoiceKind,
    sample_pos: u32,
    total_samples: u32,
    attack_samples: u32,
    note_samples: u32,
    release_samples: u32,
    phase: f32,
    phase_inc: f32,
    phase2: f32,
    phase_inc2: f32,
    phase3: f32,
    phase_inc3: f32,
    env: f32,
    decay: f32,
    harm_env: f32,
    harm_decay: f32,
    sustain_level: f32,
    sustain_env: f32,
    sustain_decay: f32,
    release_start_amp: f32,
    noise_env: f32,
    noise_decay: f32,
    pitch_sweep_start: f32,
    pitch_sweep_end: f32,
    gain: f32,
    sample_rate: f32,
    noise_seed: u32,
}

impl ReferenceSynthVoice {
    const fn inactive() -> Self {
        Self {
            active: false,
            kind: RefVoiceKind::Clave,
            sample_pos: 0,
            total_samples: 0,
            attack_samples: 16,
            note_samples: 1000,
            release_samples: 500,
            phase: 0.0,
            phase_inc: 0.0,
            phase2: 0.0,
            phase_inc2: 0.0,
            phase3: 0.0,
            phase_inc3: 0.0,
            env: 0.0,
            decay: 0.999,
            harm_env: 0.0,
            harm_decay: 0.999,
            sustain_level: 0.62,
            sustain_env: 1.0,
            sustain_decay: 0.9999,
            release_start_amp: 0.0,
            noise_env: 0.0,
            noise_decay: 0.995,
            pitch_sweep_start: 220.0,
            pitch_sweep_end: 148.0,
            gain: 0.0,
            sample_rate: 48_000.0,
            noise_seed: 0x1234_5678,
        }
    }

    fn trigger(&mut self, ev: &ReferenceEvent, sample_rate: u32) {
        let sr = sample_rate.max(1) as f32;
        let vel = ev.velocity_norm.clamp(0.08, 1.0);
        let accent_boost = if ev.accent { 1.18 } else { 1.0 };
        let dur_sec = (ev.duration_ms as f32 * 0.001).clamp(0.035, 8.0);

        self.active = true;
        self.sample_pos = 0;
        self.phase = 0.0;
        self.phase2 = 0.0;
        self.phase3 = 0.0;
        self.sample_rate = sr;

        if ev.is_melodic {
            if let Some(midi) = ev.midi {
                let freq = 440.0 * 2.0_f32.powf((midi as f32 - 69.0) / 12.0);
                let attack_sec = if ev.accent { 0.009 } else { 0.012 };
                let release_sec = (dur_sec * 0.28).clamp(0.065, 0.19);
                self.kind = RefVoiceKind::Melodic;
                self.phase_inc = TAU * freq / sr;
                self.phase_inc2 = TAU * (freq * 2.0) / sr;
                self.phase_inc3 = TAU * (freq * 3.0) / sr;
                self.attack_samples = (attack_sec * sr).max(16.0) as u32;
                self.note_samples = (dur_sec * sr).max((self.attack_samples + 32) as f32) as u32;
                self.release_samples = (release_sec * sr).max(64.0) as u32;
                self.total_samples = self.note_samples + self.release_samples;
                self.sustain_level = 0.62;
                self.env = 1.0;
                self.decay = (-1.0 / (0.17 * sr)).exp();
                self.sustain_env = 1.0;
                self.sustain_decay = (-1.0 / (2.2 * sr)).exp();
                self.harm_env = 1.0;
                self.harm_decay = (-1.0 / (0.22 * sr)).exp();
                self.release_start_amp = 0.0;
                self.gain = 0.36 * vel * accent_boost;
                return;
            }
        }

        if ev.voice == "2" {
            // Voice 2: warm hand drum / tom (220 -> 148 Hz + gentle skin transient)
            let decay_sec = (dur_sec * 0.72).clamp(0.075, 0.24);
            self.kind = RefVoiceKind::Tom;
            self.pitch_sweep_start = if ev.accent { 236.0 } else { 220.0 };
            self.pitch_sweep_end = 148.0;
            self.phase_inc = TAU * 220.0 / sr;
            self.attack_samples = (0.0018 * sr).max(8.0) as u32;
            self.env = 1.0;
            self.decay = (-1.0 / (decay_sec * sr)).exp();
            self.noise_env = 1.0;
            self.noise_decay = (-1.0 / (0.01 * sr)).exp();
            self.total_samples = (decay_sec * 5.2 * sr) as u32;
            self.gain = 0.44 * vel * accent_boost;
        } else {
            // Voice 1: warm woodblock / clave (980 Hz + 2310 Hz harmonic decaying 2.2x faster)
            let decay_sec = (dur_sec * 0.48).clamp(0.04, 0.15);
            self.kind = RefVoiceKind::Clave;
            self.phase_inc = TAU * 980.0 / sr;
            self.phase_inc2 = TAU * 2310.0 / sr;
            self.attack_samples = (0.0018 * sr).max(8.0) as u32;
            self.env = 1.0;
            self.decay = (-1.0 / (decay_sec * sr)).exp();
            self.harm_env = 1.0;
            self.harm_decay = (-1.0 / ((decay_sec / 2.2) * sr)).exp();
            self.total_samples = (decay_sec * 5.2 * sr) as u32;
            self.gain = 0.40 * vel * accent_boost;
        }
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

        let out = match self.kind {
            RefVoiceKind::Clave => {
                let att = if self.sample_pos < self.attack_samples {
                    0.5 - 0.5 * (std::f32::consts::PI * self.sample_pos as f32 / self.attack_samples.max(1) as f32).cos()
                } else {
                    1.0
                };
                let s = (self.phase.sin() * 0.78 + self.phase2.sin() * 0.22 * self.harm_env)
                    * att
                    * self.env
                    * self.gain;
                self.phase += self.phase_inc;
                self.phase2 += self.phase_inc2;
                self.env *= self.decay;
                self.harm_env *= self.harm_decay;
                s
            }
            RefVoiceKind::Tom => {
                let att = if self.sample_pos < self.attack_samples {
                    0.5 - 0.5 * (std::f32::consts::PI * self.sample_pos as f32 / self.attack_samples.max(1) as f32).cos()
                } else {
                    1.0
                };
                let norm = self.sample_pos as f32 / (self.total_samples as f32 * 0.32).max(1.0);
                let freq = self.pitch_sweep_end
                    + (self.pitch_sweep_start - self.pitch_sweep_end) * (-norm * 3.2).exp();
                self.phase += TAU * freq / self.sample_rate;
                let noise = if self.noise_env > 0.002 {
                    self.noise_seed = self.noise_seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let n = (((self.noise_seed as f32) / (u32::MAX as f32)) * 2.0 - 1.0)
                        * 0.14
                        * self.noise_env;
                    self.noise_env *= self.noise_decay;
                    n
                } else {
                    0.0
                };
                let s = (self.phase.sin() * 0.88 + noise) * att * self.env * self.gain;
                self.env *= self.decay;
                s
            }
            RefVoiceKind::Melodic => {
                let pos = self.sample_pos;
                let amp = if pos < self.note_samples {
                    let att = if pos < self.attack_samples {
                        0.5 - 0.5 * (std::f32::consts::PI * pos as f32 / self.attack_samples.max(1) as f32).cos()
                    } else {
                        1.0
                    };
                    let ds = (self.sustain_level + (1.0 - self.sustain_level) * self.env)
                        * self.sustain_env;
                    let val = att * ds;
                    self.env *= self.decay;
                    self.sustain_env *= self.sustain_decay;
                    if pos == self.note_samples.saturating_sub(1) {
                        self.release_start_amp = val;
                    }
                    val
                } else {
                    let rel_pos = pos - self.note_samples;
                    let rel_norm = (rel_pos as f32 / self.release_samples.max(1) as f32).clamp(0.0, 1.0);
                    let rel_shape = 0.5 + 0.5 * (std::f32::consts::PI * rel_norm).cos();
                    self.release_start_amp * rel_shape
                };
                let h1 = self.phase.sin() * 0.68;
                let h2 = self.phase2.sin() * 0.22 * self.harm_env;
                let h3 = self.phase3.sin() * 0.075 * self.harm_env * self.harm_env;
                self.phase += self.phase_inc;
                self.phase2 += self.phase_inc2;
                self.phase3 += self.phase_inc3;
                self.harm_env *= self.harm_decay;
                (h1 + h2 + h3) * amp * self.gain
            }
        };

        self.sample_pos += 1;
        out
    }
}

const MAX_VOICES: usize = 4;
const MAX_REF_VOICES: usize = 12;

/// Allocation-free (during callback rendering) synthesized metronome & reference engine.
pub struct MetronomeEngine {
    sample_rate: u32,
    enabled: bool,
    bpm: f64,
    speed_factor: f64,
    accent_pattern: Vec<AccentLevel>,
    subdivisions_per_beat: u8,
    mute_bars: Option<MuteBarsConfig>,
    count_in_beats: u32,
    count_in_duration_ms_override: Option<f64>,
    current_sample: u64,
    subdivision_step_samples: f64,
    next_trigger_sample: f64,
    subdivision_index: u64,
    beat_schedule: Option<Vec<ScheduledBeat>>,
    beat_schedule_is_absolute_ms: bool,
    next_schedule_idx: usize,
    reference_schedule: Option<Vec<ReferenceEvent>>,
    next_ref_idx: usize,
    voices: [ClickVoice; MAX_VOICES],
    ref_voices: [ReferenceSynthVoice; MAX_REF_VOICES],
    next_voice_slot: usize,
    next_ref_slot: usize,
    total_triggers: u64,
    last_trigger_accent: Option<AccentLevel>,
    last_trigger_sample: Option<u64>,
    shared_last_click_sample: Option<Arc<AtomicU64>>,
    shared_wait_paused: Option<Arc<AtomicBool>>,
}

impl MetronomeEngine {
    /// Creates a new metronome engine calibrated to `sample_rate`.
    pub fn new(sample_rate: u32, config: MetronomeConfig) -> Self {
        let sr = sample_rate.max(1);
        let bpm = config.bpm.clamp(20.0, 360.0);
        let speed_factor = config.speed_factor.clamp(0.40, 1.25);
        let subdivisions_per_beat = if config.subdivision_mode != SubdivisionMode::Off {
            config.subdivision_mode.subdivisions_per_beat()
        } else {
            config.subdivisions_per_beat.clamp(1, 8)
        };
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

        let reference_schedule = config.reference_schedule.map(|mut schedule| {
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
            mute_bars: config.mute_bars,
            count_in_beats: config.count_in_beats,
            count_in_duration_ms_override: config.count_in_duration_ms_override,
            current_sample: 0,
            subdivision_step_samples,
            next_trigger_sample: 0.0,
            subdivision_index: 0,
            beat_schedule,
            beat_schedule_is_absolute_ms: config.beat_schedule_is_absolute_ms,
            next_schedule_idx: 0,
            reference_schedule,
            next_ref_idx: 0,
            voices: [ClickVoice::inactive(); MAX_VOICES],
            ref_voices: [ReferenceSynthVoice::inactive(); MAX_REF_VOICES],
            next_voice_slot: 0,
            next_ref_slot: 0,
            total_triggers: 0,
            last_trigger_accent: None,
            last_trigger_sample: None,
            shared_last_click_sample: None,
            shared_wait_paused: None,
        }
    }

    /// Attaches lock-free atomics for echo gate notification and Wait Mode pausing.
    pub fn with_shared_controls(
        mut self,
        last_click_sample: Arc<AtomicU64>,
        wait_paused: Arc<AtomicBool>,
    ) -> Self {
        self.shared_last_click_sample = Some(last_click_sample);
        self.shared_wait_paused = Some(wait_paused);
        self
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
        if let Some(ms) = self.count_in_duration_ms_override {
            return ms.max(0.0);
        }
        (self.count_in_beats as f64) * 60_000.0 / (self.bpm * self.speed_factor)
    }

    #[inline]
    fn is_wait_paused(&self) -> bool {
        self.shared_wait_paused
            .as_ref()
            .map(|flag| flag.load(Ordering::Acquire))
            .unwrap_or(false)
    }

    #[inline]
    fn trigger_voice(&mut self, accent: AccentLevel) {
        let slot = self.next_voice_slot % MAX_VOICES;
        self.voices[slot].trigger(accent, self.sample_rate);
        self.next_voice_slot = self.next_voice_slot.wrapping_add(1);
        self.total_triggers += 1;
        self.last_trigger_accent = Some(accent);
        self.last_trigger_sample = Some(self.current_sample);
        if let Some(ref shared) = self.shared_last_click_sample {
            shared.store(self.current_sample, Ordering::Release);
        }
    }

    #[inline]
    fn trigger_ref_voice(&mut self, ev: &ReferenceEvent) {
        let slot = self.next_ref_slot % MAX_REF_VOICES;
        self.ref_voices[slot].trigger(ev, self.sample_rate);
        self.next_ref_slot = self.next_ref_slot.wrapping_add(1);
    }

    #[inline]
    fn check_triggers(&mut self) {
        if self.is_wait_paused() {
            return;
        }

        let now_ms = (self.current_sample as f64 * 1000.0) / (self.sample_rate as f64);
        let half_sample_ms = 500.0 / (self.sample_rate as f64);

        // Reference playback events ("Escuchar ejemplo")
        if let Some(ref ref_sched) = self.reference_schedule {
            let count_in_ms = self.count_in_duration_ms();
            let mut to_trigger: Vec<usize> = Vec::new();
            while self.next_ref_idx < ref_sched.len() {
                let target_ms = count_in_ms + ref_sched[self.next_ref_idx].time_ms;
                if now_ms + half_sample_ms >= target_ms {
                    to_trigger.push(self.next_ref_idx);
                    self.next_ref_idx += 1;
                } else {
                    break;
                }
            }
            for idx in to_trigger {
                let ev = self.reference_schedule.as_ref().unwrap()[idx].clone();
                self.trigger_ref_voice(&ev);
            }
        }

        if !self.enabled {
            return;
        }

        if self.beat_schedule.is_some() {
            if self.beat_schedule_is_absolute_ms {
                loop {
                    let next_ev = {
                        let schedule = self.beat_schedule.as_ref().unwrap();
                        if self.next_schedule_idx < schedule.len() {
                            let ev = &schedule[self.next_schedule_idx];
                            Some((ev.time_ms, ev.accent, ev.muted))
                        } else {
                            None
                        }
                    };
                    let Some((target_ms, accent, ev_muted)) = next_ev else {
                        break;
                    };
                    if now_ms + half_sample_ms >= target_ms {
                        self.next_schedule_idx += 1;
                        if !ev_muted {
                            self.trigger_voice(accent);
                        }
                    } else {
                        break;
                    }
                }
                return;
            }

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
            loop {
                let next_ev = {
                    let schedule = self.beat_schedule.as_ref().unwrap();
                    if self.next_schedule_idx < schedule.len() {
                        let ev = &schedule[self.next_schedule_idx];
                        Some((ev.time_ms, ev.accent, ev.measure_index, ev.muted))
                    } else {
                        None
                    }
                };
                let Some((time_ms, accent, measure_index, ev_muted)) = next_ev else {
                    break;
                };
                let target_ms = count_in_ms + (time_ms / self.speed_factor);
                if now_ms + half_sample_ms >= target_ms {
                    let m_idx = measure_index.map(|m| m.saturating_sub(1) as usize).unwrap_or(0);
                    let muted = ev_muted || is_measure_muted(m_idx, self.mute_bars.as_ref());
                    self.next_schedule_idx += 1;
                    if !muted {
                        self.trigger_voice(accent);
                    }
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
            let in_count_in = self.count_in_beats > 0 && beat_idx < (self.count_in_beats as usize);
            let pattern_len = self.accent_pattern.len().max(1);
            let pattern_beat = beat_idx.saturating_sub(self.count_in_beats as usize);
            let measure_idx = pattern_beat / pattern_len;
            let muted = !in_count_in && is_measure_muted(measure_idx, self.mute_bars.as_ref());

            let accent = if sub_pos == 0 {
                if in_count_in {
                    if beat_idx == 0 {
                        AccentLevel::Strong
                    } else {
                        AccentLevel::Weak
                    }
                } else {
                    self.accent_pattern[pattern_beat % pattern_len]
                }
            } else {
                AccentLevel::Subdivision
            };

            self.subdivision_index += 1;
            self.next_trigger_sample += self.subdivision_step_samples;
            if !muted {
                self.trigger_voice(accent);
            }
        }
    }

    /// Renders a single mono sample and advances the internal sample counter by 1 (unless Wait Mode paused).
    #[inline]
    pub fn render_sample(&mut self) -> f32 {
        self.check_triggers();
        let mut sum = 0.0f32;
        for voice in &mut self.voices {
            sum += voice.next_sample();
        }
        for ref_voice in &mut self.ref_voices {
            sum += ref_voice.next_sample();
        }
        if !self.is_wait_paused() {
            self.current_sample += 1;
        }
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
            bpm: 120.0,
            speed_factor: 1.0,
            accent_pattern: accent_pattern_from_grouping(&[2, 2, 3]),
            subdivisions_per_beat: 2,
            ..Default::default()
        };
        let mut engine = MetronomeEngine::new(sr, config);

        let mut saw_nonzero = false;
        for _ in 0..100 {
            if engine.render_sample().abs() > 0.05 {
                saw_nonzero = true;
            }
        }
        assert!(saw_nonzero);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));
        assert_eq!(engine.total_triggers(), 1);

        for _ in 100..12_100 {
            engine.render_sample();
        }
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Subdivision));
        assert_eq!(engine.total_triggers(), 2);

        for _ in 12_100..24_100 {
            engine.render_sample();
        }
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Weak));
        assert_eq!(engine.total_triggers(), 3);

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
            speed_factor: 0.5,
            accent_pattern: vec![AccentLevel::Strong],
            subdivisions_per_beat: 1,
            count_in_beats: 2,
            beat_schedule: Some(vec![
                ScheduledBeat {
                    time_ms: 0.0,
                    accent: AccentLevel::Strong,
                    muted: false,
                    measure_index: Some(1),
                },
                ScheduledBeat {
                    time_ms: 500.0,
                    accent: AccentLevel::Medium,
                    muted: false,
                    measure_index: Some(1),
                },
            ]),
            ..Default::default()
        };
        let mut engine = MetronomeEngine::new(sr, config);

        engine.render_sample();
        assert_eq!(engine.total_triggers(), 1);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));

        for _ in 1..48_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 2);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Weak));

        for _ in 48_100..96_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 3);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Strong));

        for _ in 96_100..144_100 {
            engine.render_sample();
        }
        assert_eq!(engine.total_triggers(), 4);
        assert_eq!(engine.last_trigger_accent(), Some(AccentLevel::Medium));
    }

    #[test]
    fn mute_bars_never_mutes_measure_one() {
        let periodic = MuteBarsConfig {
            mode: MuteBarsMode::Periodic,
            play_bars: 2,
            mute_bars: 1,
            random_probability: None,
            seed: None,
        };
        assert!(!is_measure_muted(0, Some(&periodic)));
        assert!(!is_measure_muted(1, Some(&periodic)));
        assert!(is_measure_muted(2, Some(&periodic)));
        assert!(!is_measure_muted(3, Some(&periodic)));

        let random = MuteBarsConfig {
            mode: MuteBarsMode::Random,
            play_bars: 1,
            mute_bars: 1,
            random_probability: Some(0.95),
            seed: Some(42),
        };
        assert!(!is_measure_muted(0, Some(&random)));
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
                ..Default::default()
            },
        );
        for _ in 0..2_880 {
            engine.render_sample();
        }
        assert_eq!(engine.render_sample(), 0.0);
    }

    #[test]
    fn reference_synth_produces_audible_melodic_tone() {
        let mut engine = MetronomeEngine::new(
            48_000,
            MetronomeConfig {
                enabled: false,
                reference_schedule: Some(vec![ReferenceEvent {
                    time_ms: 0.0,
                    duration_ms: 250.0,
                    voice: "1".to_string(),
                    midi: Some(69),
                    velocity_norm: 0.85,
                    is_melodic: true,
                    accent: true,
                }]),
                ..Default::default()
            },
        );
        let mut peak = 0.0f32;
        for _ in 0..2_400 {
            peak = peak.max(engine.render_sample().abs());
        }
        assert!(peak > 0.1, "expected audible melodic tone, peak={peak}");
    }

    #[test]
    fn mixed_meter_absolute_schedule_emits_all_25_score_beats_plus_count_in_without_gaps() {
        let sr: u32 = 48_000;
        let bpm: f64 = 88.0;
        let accents: Vec<AccentLevel> = vec![
            // Count-in (2/4)
            AccentLevel::Strong, AccentLevel::Weak,
            // m1-m2 (2/4)
            AccentLevel::Strong, AccentLevel::Weak,
            AccentLevel::Strong, AccentLevel::Weak,
            // m3-m5 (3/4)
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Weak,
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Weak,
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Weak,
            // m6-m8 (4/4)
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Medium, AccentLevel::Weak,
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Medium, AccentLevel::Weak,
            AccentLevel::Strong, AccentLevel::Weak, AccentLevel::Medium, AccentLevel::Weak,
        ];

        for speed_factor in [1.0_f64, 0.75_f64] {
            let step_ms = 60_000.0 / bpm / speed_factor;
            let schedule: Vec<ScheduledBeat> = accents
                .iter()
                .enumerate()
                .map(|(idx, &accent)| ScheduledBeat {
                    time_ms: idx as f64 * step_ms,
                    accent,
                    muted: false,
                    measure_index: Some(if idx < 2 { 0 } else { 1 }),
                })
                .collect();

            let total_ms = (accents.len() as f64) * step_ms + 20.0;
            let total_samples = ((total_ms / 1000.0) * sr as f64).ceil() as usize;

            let mut engine = MetronomeEngine::new(
                sr,
                MetronomeConfig {
                    enabled: true,
                    bpm,
                    speed_factor,
                    count_in_beats: 2,
                    count_in_duration_ms_override: Some(2.0 * step_ms),
                    beat_schedule: Some(schedule.clone()),
                    beat_schedule_is_absolute_ms: true,
                    mute_bars: Some(MuteBarsConfig {
                        mode: MuteBarsMode::Periodic,
                        play_bars: 2,
                        mute_bars: 2,
                        random_probability: None,
                        seed: None,
                    }),
                    ..Default::default()
                },
            );

            let mut triggered: Vec<(u64, AccentLevel)> = Vec::new();
            let mut prev_count = 0u64;
            for _ in 0..total_samples {
                engine.render_sample();
                let count = engine.total_triggers();
                if count > prev_count {
                    prev_count = count;
                    triggered.push((
                        engine.last_trigger_sample().unwrap(),
                        engine.last_trigger_accent().unwrap(),
                    ));
                }
            }

            assert_eq!(
                triggered.len(),
                27,
                "expected 2 count-in + 25 score beats at speed={speed_factor}"
            );
            for (idx, (sample, accent)) in triggered.iter().enumerate() {
                let expected_sample = (schedule[idx].time_ms * sr as f64 / 1000.0).round() as i64;
                assert!(
                    (*sample as i64 - expected_sample).abs() <= 1,
                    "speed={speed_factor} beat={idx}: sample={sample}, expected={expected_sample}"
                );
                assert_eq!(*accent, accents[idx], "speed={speed_factor} beat={idx} accent mismatch");
            }
        }
    }
}
