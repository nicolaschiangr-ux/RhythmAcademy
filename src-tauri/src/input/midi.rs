use crate::audio::clock::MasterAudioClock;
use crate::input::{InputEventType, InputSource, RawInputEvent};
use midir::{Ignore, MidiInput, MidiInputConnection};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Descriptor for an available system MIDI input port.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MidiPortInfo {
    pub index: usize,
    pub name: String,
}

/// Parses a raw MIDI channel message into `(event_type, velocity_norm, midi_note)`.
///
/// - `0x90` with `velocity 1..=127` -> `Onset`, `velocity / 127.0`
/// - `0x90` with `velocity == 0` -> `Release`, `0.0`
/// - `0x80` -> `Release`, `0.0`
pub fn parse_midi_message(message: &[u8]) -> Option<(InputEventType, f32, u8)> {
    if message.len() < 3 {
        return None;
    }
    let status = message[0] & 0xF0;
    let note = message[1] & 0x7F;
    let velocity = message[2] & 0x7F;

    match status {
        0x90 => {
            if velocity > 0 {
                Some((InputEventType::Onset, (velocity as f32) / 127.0, note))
            } else {
                Some((InputEventType::Release, 0.0, note))
            }
        }
        0x80 => Some((InputEventType::Release, 0.0, note)),
        _ => None,
    }
}

/// Manages enumerating and connecting to a native polyphonic MIDI input device via `midir`.
pub struct MidiInputManager {
    connection: Option<MidiInputConnection<()>>,
    connected_port: Option<MidiPortInfo>,
    melodic_pitch_enabled: Arc<AtomicBool>,
}

impl Default for MidiInputManager {
    fn default() -> Self {
        Self::new()
    }
}

impl MidiInputManager {
    pub fn new() -> Self {
        Self {
            connection: None,
            connected_port: None,
            melodic_pitch_enabled: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Enables or disables attaching exact equal-temperament `pitch_hz` to MIDI Note On events.
    pub fn set_melodic_pitch_enabled(&self, enabled: bool) {
        self.melodic_pitch_enabled.store(enabled, Ordering::Release);
    }

    /// Lists all currently available MIDI input ports.
    pub fn list_ports() -> Result<Vec<MidiPortInfo>, String> {
        let mut midi_in =
            MidiInput::new("rhythm-academy-list").map_err(|e| format!("MIDI init error: {e}"))?;
        midi_in.ignore(Ignore::None);

        let ports = midi_in.ports();
        let mut result = Vec::with_capacity(ports.len());
        for (index, port) in ports.iter().enumerate() {
            let name = midi_in
                .port_name(port)
                .unwrap_or_else(|_| format!("MIDI Port {index}"));
            result.push(MidiPortInfo { index, name });
        }
        Ok(result)
    }

    /// Connects to the specified MIDI port index and stamps events with `clock.now_us()`.
    pub fn connect<F>(
        &mut self,
        port_index: usize,
        clock: Arc<MasterAudioClock>,
        on_event: F,
    ) -> Result<MidiPortInfo, String>
    where
        F: Fn(RawInputEvent) + Send + 'static,
    {
        self.disconnect();

        let mut midi_in =
            MidiInput::new("rhythm-academy-input").map_err(|e| format!("MIDI init error: {e}"))?;
        midi_in.ignore(Ignore::Sysex | Ignore::Time | Ignore::ActiveSense);

        let ports = midi_in.ports();
        let port = ports
            .get(port_index)
            .ok_or_else(|| format!("MIDI port index {port_index} not found"))?;
        let name = midi_in
            .port_name(port)
            .unwrap_or_else(|_| format!("MIDI Port {port_index}"));
        let port_info = MidiPortInfo {
            index: port_index,
            name,
        };

        let melodic_flag = Arc::clone(&self.melodic_pitch_enabled);
        let connection = midi_in
            .connect(
                port,
                "rhythm-academy-in",
                move |_midi_stamp_us, message, _| {
                    if let Some((event_type, velocity_norm, midi_note)) =
                        parse_midi_message(message)
                    {
                        let timestamp_us = clock.now_us();
                        let mut event = RawInputEvent::new(
                            timestamp_us,
                            event_type,
                            velocity_norm,
                            Some(midi_note),
                            InputSource::Midi,
                        );
                        if event_type == InputEventType::Onset
                            && melodic_flag.load(Ordering::Acquire)
                        {
                            let freq_hz =
                                440.0 * 2.0_f32.powf((midi_note as f32 - 69.0) / 12.0);
                            event = event.with_pitch(freq_hz, midi_note, 0.0);
                        }
                        on_event(event);
                    }
                },
                (),
            )
            .map_err(|e| format!("Failed to connect MIDI port: {e}"))?;

        self.connection = Some(connection);
        self.connected_port = Some(port_info.clone());
        Ok(port_info)
    }

    /// Disconnects the currently open MIDI input port, if any.
    pub fn disconnect(&mut self) {
        if let Some(conn) = self.connection.take() {
            conn.close();
        }
        self.connected_port = None;
    }

    /// Returns metadata for the currently connected MIDI port, if any.
    pub fn connected_port(&self) -> Option<&MidiPortInfo> {
        self.connected_port.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_note_on_note_off_and_zero_velocity_note_on() {
        // Channel 1 Note On, middle C (60), velocity 100.
        let on = parse_midi_message(&[0x90, 60, 100]).unwrap();
        assert_eq!(on.0, InputEventType::Onset);
        assert!((on.1 - (100.0 / 127.0)).abs() < 1e-6);
        assert_eq!(on.2, 60);

        // Channel 4 Note On, velocity 0 -> release.
        let rel_zero = parse_midi_message(&[0x93, 64, 0]).unwrap();
        assert_eq!(rel_zero, (InputEventType::Release, 0.0, 64));

        // Channel 1 Note Off.
        let off = parse_midi_message(&[0x80, 60, 42]).unwrap();
        assert_eq!(off, (InputEventType::Release, 0.0, 60));

        // Non-note message ignored.
        assert!(parse_midi_message(&[0xB0, 64, 127]).is_none());
        assert!(parse_midi_message(&[0xF8]).is_none());
    }

    #[test]
    fn parses_all_channels_polyphony_and_handles_invalid_port() {
        for ch in 0u8..=15 {
            let on = parse_midi_message(&[0x90 | ch, 60 + (ch % 12), 110]).expect("note on");
            assert_eq!(on.0, InputEventType::Onset);
            assert_eq!(on.2, 60 + (ch % 12));

            let zero_rel = parse_midi_message(&[0x90 | ch, 60 + (ch % 12), 0]).expect("vel 0");
            assert_eq!(zero_rel.0, InputEventType::Release);

            let off = parse_midi_message(&[0x80 | ch, 72, 64]).expect("note off");
            assert_eq!(off.0, InputEventType::Release);
            assert_eq!(off.2, 72);
        }

        // 7-bit note clamping via mask
        let clamped = parse_midi_message(&[0x90, 0xFF, 0x7F]).expect("masked note on");
        assert_eq!(clamped.2, 127);

        let mut mgr = MidiInputManager::new();
        let clock = Arc::new(MasterAudioClock::new(48_000));
        let err = mgr.connect(9999, clock, |_| {});
        assert!(err.is_err(), "invalid MIDI port index must return Err");
        assert!(mgr.connected_port().is_none());
    }
}
