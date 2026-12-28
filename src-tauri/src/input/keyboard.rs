use crate::audio::clock::MasterAudioClock;
use crate::input::{InputEventType, InputSource, RawInputEvent};
use std::collections::HashSet;

/// Stamps a keyboard `KeyDown` (`Onset`) or `KeyUp` (`Release`) using `MasterAudioClock::now_us()`.
pub fn stamp_key_event(clock: &MasterAudioClock, event_type: InputEventType) -> RawInputEvent {
    let timestamp_us = clock.now_us();
    let velocity_norm = match event_type {
        InputEventType::Onset => 1.0,
        InputEventType::Release => 0.0,
    };
    RawInputEvent::new(
        timestamp_us,
        event_type,
        velocity_norm,
        None,
        InputSource::Keyboard,
    )
}

/// Convenience helper for key-down onset events.
pub fn stamp_key_down(clock: &MasterAudioClock) -> RawInputEvent {
    stamp_key_event(clock, InputEventType::Onset)
}

/// Convenience helper for key-up release events.
pub fn stamp_key_up(clock: &MasterAudioClock) -> RawInputEvent {
    stamp_key_event(clock, InputEventType::Release)
}

/// Stateful keyboard handler that suppresses OS auto-repeat `KeyDown` events
/// and supports two-hand voice routing (`KeyJ` -> `"1"`, `KeyF` -> `"2"`, `Space` -> `"1"`).
#[derive(Debug, Default)]
pub struct KeyboardInputHandler {
    pressed_keys: HashSet<String>,
    two_hand_mode: bool,
}

impl KeyboardInputHandler {
    pub fn new() -> Self {
        Self {
            pressed_keys: HashSet::new(),
            two_hand_mode: false,
        }
    }

    /// Enables or disables two-hand voice routing.
    pub fn set_two_hand_mode(&mut self, enabled: bool) {
        self.two_hand_mode = enabled;
    }

    /// Returns whether two-hand voice routing is enabled.
    pub fn is_two_hand_mode(&self) -> bool {
        self.two_hand_mode
    }

    fn resolve_voice(&self, key_code: &str) -> Option<String> {
        if !self.two_hand_mode {
            return None;
        }
        match key_code {
            "KeyJ" | "Space" => Some("1".to_string()),
            "KeyF" => Some("2".to_string()),
            _ => None,
        }
    }

    /// Processes a keyboard event, returning `None` if it is a duplicate auto-repeat press.
    pub fn handle_event(
        &mut self,
        key_code: &str,
        event_type: InputEventType,
        clock: &MasterAudioClock,
    ) -> Option<RawInputEvent> {
        let voice = self.resolve_voice(key_code);
        match event_type {
            InputEventType::Onset => {
                if !self.pressed_keys.insert(key_code.to_string()) {
                    return None;
                }
                Some(stamp_key_down(clock).with_voice(voice))
            }
            InputEventType::Release => {
                self.pressed_keys.remove(key_code);
                Some(stamp_key_up(clock).with_voice(voice))
            }
        }
    }

    /// Clears tracked pressed keys (e.g. on session stop or window blur).
    pub fn reset(&mut self) {
        self.pressed_keys.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamps_keyboard_events_from_master_clock_and_filters_repeats() {
        let clock = MasterAudioClock::new(48_000);
        clock.set_running(true);
        clock.advance_samples(4_800);
        clock.set_calibration_offset_us(12_000);

        let mut handler = KeyboardInputHandler::new();
        let ev1 = handler
            .handle_event("Space", InputEventType::Onset, &clock)
            .expect("first keydown must emit");
        assert_eq!(ev1.timestamp_us, 88_000);
        assert!((ev1.timestamp_ms - 88.0).abs() < 1e-9);
        assert_eq!(ev1.event_type, InputEventType::Onset);
        assert_eq!(ev1.source, InputSource::Keyboard);
        assert_eq!(ev1.voice, None);

        assert!(handler
            .handle_event("Space", InputEventType::Onset, &clock)
            .is_none());

        clock.advance_samples(2_400);
        let rel = handler
            .handle_event("Space", InputEventType::Release, &clock)
            .expect("keyup must emit");
        assert_eq!(rel.timestamp_us, 138_000);
        assert_eq!(rel.event_type, InputEventType::Release);
    }

    #[test]
    fn routes_two_hand_mode_keys_to_voices() {
        let clock = MasterAudioClock::new(48_000);
        let mut handler = KeyboardInputHandler::new();
        handler.set_two_hand_mode(true);

        let right = handler
            .handle_event("KeyJ", InputEventType::Onset, &clock)
            .unwrap();
        let left = handler
            .handle_event("KeyF", InputEventType::Onset, &clock)
            .unwrap();
        let space = handler
            .handle_event("Space", InputEventType::Onset, &clock)
            .unwrap();

        assert_eq!(right.voice.as_deref(), Some("1"));
        assert_eq!(left.voice.as_deref(), Some("2"));
        assert_eq!(space.voice.as_deref(), Some("1"));
    }
}
