import {
  CALIBRATION_DISCARD_TAPS,
  evaluateHumanCalibration,
  type CalibrationDeviceType,
  type CalibrationResultV2,
  type CalibrationStatus,
  type IAudioEngine,
} from '../engine/AudioBridge';

export type CalibrationModalTab = 'loopback' | 'audio_only' | 'microphone';

export interface CalibrationControllerCallbacks {
  onCalibratingChange?: (calibrating: boolean) => void;
  onLoopbackRunningChange?: (running: boolean) => void;
  onMicActiveChange?: (active: boolean) => void;
  onStatusChange?: (status: CalibrationStatus) => void;
  onResultChange?: (result: CalibrationResultV2 | null) => void;
  onDraftOffsetChange?: (offsetMs: number) => void;
  onTabChange?: (tab: CalibrationModalTab) => void;
}

export interface CalibrationModalController {
  isCalibrating(): boolean;
  isLoopbackRunning(): boolean;
  startAudioOnly(bpm?: number): Promise<void>;
  recordTap(params: {
    deviceType: CalibrationDeviceType;
    locked: boolean;
    savedOffsetMs: number;
  }): Promise<CalibrationStatus | null>;
  stopCalibration(): Promise<void>;
  switchTab(
    nextTab: CalibrationModalTab,
    currentTab: CalibrationModalTab,
    micActive: boolean
  ): Promise<void>;
  teardown(micActive: boolean): Promise<void>;
}

/**
 * Pure lifecycle coordinator for CalibrationModal so every exit, completion,
 * rejection, tab change, Escape, or unmount deterministically halts audio.
 */
export function createCalibrationModalController(
  engine: Pick<
    IAudioEngine,
    | 'startLatencyCalibration'
    | 'tapCalibration'
    | 'stopLatencyCalibration'
    | 'stopMic'
    | 'getInputSource'
  >,
  callbacks: CalibrationControllerCallbacks = {}
): CalibrationModalController {
  let calibrating = false;
  let loopbackRunning = false;
  let tapInFlight = false;
  let stopPromise: Promise<void> | null = null;

  const setCalibrating = (next: boolean) => {
    calibrating = next;
    callbacks.onCalibratingChange?.(next);
  };

  const setLoopbackRunning = (next: boolean) => {
    loopbackRunning = next;
    callbacks.onLoopbackRunningChange?.(next);
  };

  const stopCalibration = async (): Promise<void> => {
    setCalibrating(false);
    setLoopbackRunning(false);
    if (stopPromise) {
      await stopPromise;
      return;
    }
    stopPromise = Promise.resolve(engine.stopLatencyCalibration())
      .catch(() => undefined)
      .finally(() => {
        stopPromise = null;
      });
    await stopPromise;
  };

  const stopTempMicIfNeeded = async (micActive: boolean): Promise<void> => {
    if (micActive && engine.getInputSource() !== 'microphone') {
      callbacks.onMicActiveChange?.(false);
      await Promise.resolve(engine.stopMic()).catch(() => undefined);
    }
  };

  return {
    isCalibrating: () => calibrating,
    isLoopbackRunning: () => loopbackRunning,

    async startAudioOnly(bpm = 100): Promise<void> {
      // Prevent duplicate metronome loops when restarting after a rejection or error.
      await stopCalibration();
      setCalibrating(true);
      try {
        await engine.startLatencyCalibration(bpm);
      } catch (err) {
        setCalibrating(false);
        throw err;
      }
    },

    async recordTap({
      deviceType,
      locked,
      savedOffsetMs,
    }): Promise<CalibrationStatus | null> {
      if (!calibrating || locked || tapInFlight) return null;
      tapInFlight = true;
      try {
        const next = await engine.tapCalibration();
        callbacks.onStatusChange?.(next);
        if (next.complete) {
          // Immediately deactivate and stop audio for BOTH accepted and rejected outcomes.
          setCalibrating(false);
          const evalResult =
            next.result ??
            evaluateHumanCalibration(next.rawErrorsMs, deviceType, {
              discardCount: CALIBRATION_DISCARD_TAPS,
              lockedByTeacher: locked,
            });
          callbacks.onResultChange?.(evalResult);
          if (evalResult.quality !== 'unstable') {
            callbacks.onDraftOffsetChange?.(evalResult.offset_ms);
          } else {
            callbacks.onDraftOffsetChange?.(savedOffsetMs);
          }
          await stopCalibration();
        }
        return next;
      } finally {
        tapInFlight = false;
      }
    },

    stopCalibration,

    async switchTab(nextTab, currentTab, micActive): Promise<void> {
      if (nextTab === currentTab) return;
      if (calibrating || loopbackRunning) {
        await stopCalibration();
      }
      if (currentTab === 'microphone' && nextTab !== 'microphone') {
        await stopTempMicIfNeeded(micActive);
      }
      callbacks.onTabChange?.(nextTab);
    },

    async teardown(micActive): Promise<void> {
      await stopCalibration();
      await stopTempMicIfNeeded(micActive);
    },
  };
}
