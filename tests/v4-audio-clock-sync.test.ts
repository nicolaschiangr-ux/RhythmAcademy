import { describe, expect, it } from 'vitest';
import {
  TAURI_CLOCK_MAX_EXTRAPOLATION_MS,
  TAURI_CLOCK_SYNC_INTERVAL_MS,
  TauriClockSynchronizer,
} from '../src/engine/AudioBridge';

describe('TauriClockSynchronizer — zero-drift anchored hardware clock', () => {
  it('enforces <= 32 ms re-anchor cadence and <= 80 ms bounded extrapolation', () => {
    expect(TAURI_CLOCK_SYNC_INTERVAL_MS).toBeLessThanOrEqual(32);
    expect(TAURI_CLOCK_MAX_EXTRAPOLATION_MS).toBeLessThanOrEqual(80);
  });

  it('maintains zero accumulated drift across a simulated 10-minute session with ±150 ppm clock skew and variable IPC RTT', () => {
    const sync = new TauriClockSynchronizer();
    sync.reset(0, 0);

    const SESSION_MS = 600_000; // 10 minutes
    const FRAME_MS = 16;
    const SKEW_PPM = 150; // 0.015% drift between UI perf.now() and hardware cpal clock
    let pending: { sessionId: number; reqPerfMs: number; arrivePerfMs: number; hwAtMid: number } | null = null;
    let maxAbsErrMs = 0;
    let finalAbsErrMs = 0;
    let syncCount = 0;

    for (let tPerf = 0; tPerf <= SESSION_MS; tPerf += FRAME_MS) {
      const trueHardwareMs = tPerf * (1 + SKEW_PPM / 1_000_000);

      if (pending && tPerf >= pending.arrivePerfMs) {
        // In runtime, `.then()` captures performance.now() at actual IPC arrival.
        sync.completeSync(
          pending.sessionId,
          pending.reqPerfMs,
          pending.arrivePerfMs,
          pending.hwAtMid,
          true
        );
        pending = null;
      }

      if (sync.shouldSync(tPerf)) {
        const req = sync.beginSync(tPerf);
        const rttMs = 2 + ((syncCount * 7) % 17); // deterministic 2..18 ms RTT
        const midPerf = tPerf + rttMs / 2;
        const hwAtMid = midPerf * (1 + SKEW_PPM / 1_000_000);
        pending = {
          sessionId: req.sessionId,
          reqPerfMs: req.requestPerfMs,
          arrivePerfMs: tPerf + rttMs,
          hwAtMid,
        };
        syncCount += 1;
      }

      const estimatedMs = sync.readElapsedMs(tPerf);
      const errMs = Math.abs(estimatedMs - trueHardwareMs);
      if (errMs > maxAbsErrMs) maxAbsErrMs = errMs;
      finalAbsErrMs = errMs;
    }

    expect(syncCount).toBeGreaterThan(10_000);
    // Without re-anchoring, 150 ppm over 10 min drifts by 90 ms.
    // Anchored sync must stay well under 2 ms peak and near 0 ms at end.
    expect(maxAbsErrMs).toBeLessThan(2.0);
    expect(finalAbsErrMs).toBeLessThan(1.0);
  });

  it('prevents overlapping IPC calls (single-flight) and clears in-flight on failure', () => {
    const sync = new TauriClockSynchronizer(24, 80);
    sync.reset(100, 50);

    expect(sync.shouldSync(100)).toBe(true);
    const first = sync.beginSync(100);
    expect(sync.isSyncInFlight()).toBe(true);
    expect(sync.shouldSync(130)).toBe(false);
    expect(sync.shouldSync(500)).toBe(false);

    sync.failSync(first.sessionId);
    expect(sync.isSyncInFlight()).toBe(false);
    expect(sync.shouldSync(500)).toBe(true);
  });

  it('caps extrapolation at maxExtrapolationMs (80 ms) if IPC stops responding', () => {
    const sync = new TauriClockSynchronizer(24, 80);
    sync.reset(0, 1000);

    expect(sync.readElapsedMs(40)).toBe(1040);
    expect(sync.readElapsedMs(80)).toBe(1080);
    expect(sync.readElapsedMs(250)).toBe(1080);
    expect(sync.readElapsedMs(10_000)).toBe(1080);
  });

  it('freezes cleanly during Wait Mode pause and discards stale snapshots from previous sessions', () => {
    const sync = new TauriClockSynchronizer(24, 80);
    sync.reset(0, 0);

    const stale = sync.beginSync(10);
    sync.reset(200, 500);
    // Stale IPC from previous session must be ignored completely.
    expect(sync.completeSync(stale.sessionId, stale.requestPerfMs, 250, 12, true)).toBe(false);
    expect(sync.getAnchorHardwareMs()).toBe(500);

    const t1 = sync.readElapsedMs(230);
    expect(t1).toBe(530);
    sync.setPaused(true, 230);
    expect(sync.shouldSync(300)).toBe(false);
    expect(sync.readElapsedMs(900)).toBe(530);

    sync.setPaused(false, 900);
    expect(sync.shouldSync(900)).toBe(true);
  });
});
