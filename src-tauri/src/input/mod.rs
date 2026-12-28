pub mod keyboard;
pub mod midi;
pub mod mic_onset;

use serde::{Deserialize, Serialize};

/// Type of captured rhythmic performance event.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum InputEventType {
    Onset,
    Release,
}

/// Physical capture source for a raw input event.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum InputSource {
    Keyboard,
    Midi,
    Microphone,
}

/// Standardized raw input event emitted over `"rhythm://input-event"`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RawInputEvent {
    pub timestamp_us: u64,
    pub timestamp_ms: f64,
    pub event_type: InputEventType,
    pub velocity_norm: f32,
    pub midi_note: Option<u8>,
    pub source: InputSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pitch_hz: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pitch_cents_off: Option<f32>,
}

impl RawInputEvent {
    /// Builds a normalized `RawInputEvent` from a clock timestamp in microseconds.
    pub fn new(
        timestamp_us: u64,
        event_type: InputEventType,
        velocity_norm: f32,
        midi_note: Option<u8>,
        source: InputSource,
    ) -> Self {
        let clamped_velocity = if velocity_norm.is_finite() {
            velocity_norm.clamp(0.0, 1.0)
        } else {
            0.0
        };
        Self {
            timestamp_us,
            timestamp_ms: timestamp_us as f64 / 1000.0,
            event_type,
            velocity_norm: clamped_velocity,
            midi_note,
            source,
            voice: None,
            pitch_hz: None,
            pitch_cents_off: None,
        }
    }

    /// Attaches a rhythmic voice identifier (e.g. `"1"` or `"2"` in two-hand mode).
    pub fn with_voice(mut self, voice: Option<String>) -> Self {
        self.voice = voice;
        self
    }

    /// Attaches live pitch detection metadata (Hz, MIDI note, cents deviation from A4=440 Hz).
    pub fn with_pitch(
        mut self,
        pitch_hz: f32,
        midi_note: u8,
        pitch_cents_off: f32,
    ) -> Self {
        self.pitch_hz = Some(pitch_hz);
        self.midi_note = Some(midi_note);
        self.pitch_cents_off = Some(pitch_cents_off);
        self
    }
}
