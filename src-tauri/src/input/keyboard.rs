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

/// Stateful keyboard handler that suppresses OS auto-repeat `KeyDown` events.
#[derive(Debug, Default)]
pub struct KeyboardInputHandler {
    pressed_keys: HashSet<String>,
}

impl KeyboardInputHandler {
    pub fn new() -> Self {
        Self {
            pressed_keys: HashSet::new(),
        }
    }

    /// Processes a keyboard event, returning `None` if it is a duplicate auto-repeat press.
    pub fn handle_event(
        &mut self,
        key_code: &str,
        event_type: InputEventType,
        clock: &MasterAudioClock,
    ) -> Option<RawInputEvent> {
        match event_type {
            InputEventType::Onset => {
                if !self.pressed_keys.insert(key_code.to_string()) {
                    return None;
                }
                Some(stamp_key_down(clock))
            }
            InputEventType::Release => {
                self.pressed_keys.remove(key_code);
                Some(stamp_key_up(clock))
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
        clock.advance_samples(4_800); // 100 ms
        clock.set_calibration_offset_us(12_000); // 88 ms compensated

        let mut handler = KeyboardInputHandler::new();
        let ev1 = handler
            .handle_event("Space", InputEventType::Onset, &clock)
            .expect("first keydown must emit");
        assert_eq!(ev1.timestamp_us, 88_000);
        assert!((ev1.timestamp_ms - 88.0).abs() < 1e-9);
        assert_eq!(ev1.event_type, InputEventType::Onset);
        assert_eq!(ev1.source, InputSource::Keyboard);
        assert_eq!(ev1.velocity_norm, 1.0);
        assert_eq!(ev1.midi_note, None);

        // OS key repeat must be ignored.
        assert!(handler
            .handle_event("Space", InputEventType::Onset, &clock)
            .is_none());

        clock.advance_samples(2_400); // +50 ms -> 138 ms compensated
        let rel = handler
            .handle_event("Space", InputEventType::Release, &clock)
            .expect("keyup must emit");
        assert_eq!(rel.timestamp_us, 138_000);
        assert_eq!(rel.event_type, InputEventType::Release);
        assert_eq!(rel.velocity_norm, 0.0);
    }
}
