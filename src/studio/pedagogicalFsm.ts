import type {
  AgentCommandExecutionResult,
  AudioBufferAnalysisPayload,
  CurrentPitchPayload,
  FsmCommandLogEntry,
  HarmonicPartialsPayload,
  InstrumentFamilyMode,
  PedagogicalFsmSnapshot,
  PedagogicalFsmState,
  StudioMutableConfig,
  TemperamentType,
  TunerDampingMode,
  TunerToleranceRange,
} from '../contracts/v4StudioTypes';
import {
  createDefaultTunerConfig,
  parseKeyCenterName,
} from '../engine/dsp/temperament';

export function createDefaultStudioMutableConfig(): StudioMutableConfig {
  return {
    tuner: createDefaultTunerConfig(),
    metronome_bpm: 90,
    metronome_meter: '4/4',
    metronome_accent: true,
    bar_silencing: {
      mode: 'Off',
      audible: 2,
      silent: 2,
    },
    random_beat_silencing_pct: 0,
    active_exercise: null,
    spectral_freeze_requested: false,
    record_internal_action: 'idle',
  };
}

function parseDirectiveParams(rawArgs: string): Record<string, string> {
  const params: Record<string, string> = {};
  const tokenRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(\[[^\]]*\]|"[^"]*"|'[^']*'|[^\s]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(rawArgs)) !== null) {
    const key = match[1];
    const value = match[2].replace(/^["']|["']$/g, '');
    params[key] = value;
  }
  return params;
}

/**
 * Intérprete y ejecutor determinista de los 7 comandos `/` de la Sección 8.1.
 */
export function parseAndApplyAgentDirective(
  commandLine: string,
  config: StudioMutableConfig
): AgentCommandExecutionResult {
  const trimmed = commandLine.trim();
  const spaceIdx = trimmed.indexOf(' ');
  const command = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
  const rawArgs = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1);
  const params = parseDirectiveParams(rawArgs);

  const next: StudioMutableConfig = {
    ...config,
    tuner: { ...config.tuner },
    bar_silencing: { ...config.bar_silencing },
    active_exercise: config.active_exercise ? { ...config.active_exercise } : null,
  };

  switch (command) {
    case '/set-temperament': {
      const tempInput = (params.type ?? 'Equal').toLowerCase();
      const tempMap: Record<string, TemperamentType> = {
        equal: 'Equal',
        just: 'Just',
        orchestralstrings: 'OrchestralStrings',
        custom: 'Custom',
      };
      next.tuner.temperament = tempMap[tempInput] ?? 'Equal';
      if (params.key_center) {
        next.tuner.key_center_pc = parseKeyCenterName(params.key_center);
      }
      return {
        ok: true,
        command,
        message: `Temperamento fijado en ${next.tuner.temperament}${params.key_center ? ` (Key Center ${params.key_center})` : ''}.`,
        config: next,
      };
    }

    case '/configure-tuner': {
      const modeMap: Record<string, InstrumentFamilyMode> = {
        wind: 'Wind',
        strings: 'Strings',
        voice: 'Voice',
      };
      const rangeMap: Record<string, TunerToleranceRange> = {
        wide: 'Wide',
        medium: 'Medium',
        fine: 'Fine',
        'ultra-fine': 'Ultra-Fine',
        ultrafine: 'Ultra-Fine',
      };
      const dampMap: Record<string, TunerDampingMode> = {
        slow: 'Slow',
        normal: 'Normal',
        fast: 'Fast',
      };
      if (params.mode) next.tuner.mode = modeMap[params.mode.toLowerCase()] ?? next.tuner.mode;
      if (params.range)
        next.tuner.range = rangeMap[params.range.toLowerCase()] ?? next.tuner.range;
      if (params.damping)
        next.tuner.damping = dampMap[params.damping.toLowerCase()] ?? next.tuner.damping;

      return {
        ok: true,
        command,
        message: `Afinador configurado: ${next.tuner.mode} / ${next.tuner.range} / Damping ${next.tuner.damping}.`,
        config: next,
      };
    }

    case '/start-metronome': {
      const bpm = Number(params.bpm);
      if (Number.isFinite(bpm) && bpm >= 20 && bpm <= 320) {
        next.metronome_bpm = Math.round(bpm);
      }
      if (params.meter) next.metronome_meter = params.meter;
      if (params.accent !== undefined) {
        next.metronome_accent = params.accent.toLowerCase() === 'true';
      }
      return {
        ok: true,
        command,
        message: `Metrónomo iniciado: ${next.metronome_bpm} BPM, ${next.metronome_meter}, acento ${next.metronome_accent ? 'ON' : 'OFF'}.`,
        config: next,
      };
    }

    case '/run-assistant': {
      const modeLower = (params.mode ?? '').toLowerCase();
      if (modeLower === 'barsilencing' || modeLower === 'bar_silencing') {
        next.bar_silencing = {
          mode: 'Consistent',
          audible: Math.max(1, Number(params.audible_bars) || 2),
          silent: Math.max(1, Number(params.silent_bars) || 2),
        };
        return {
          ok: true,
          command,
          message: `Bar Silencing activo (${next.bar_silencing.audible} audibles / ${next.bar_silencing.silent} silenciosos).`,
          config: next,
        };
      }
      if (modeLower === 'randombeatsilencing' || modeLower === 'random_beat_silencing') {
        next.random_beat_silencing_pct = Math.max(
          5,
          Math.min(95, Number(params.probability) || 35)
        );
        return {
          ok: true,
          command,
          message: `Random Beat Silencing al ${next.random_beat_silencing_pct}%.`,
          config: next,
        };
      }
      return {
        ok: true,
        command,
        message: 'Asistente de metrónomo actualizado.',
        config: next,
      };
    }

    case '/generate-exercise': {
      const typeVal = params.type ?? 'Harmonic Series';
      const directionVal = params.direction ?? 'Up/Down';
      let rules: string[] = [];
      if (params.rules) {
        rules = params.rules
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((r) => r.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
      next.active_exercise = {
        type:
          typeVal === 'Interval' || typeVal === 'Scale' || typeVal === 'Harmonic Series'
            ? typeVal
            : 'Harmonic Series',
        direction:
          directionVal === 'Up' ||
          directionVal === 'Down' ||
          directionVal === 'Up/Down' ||
          directionVal === 'Down/Up'
            ? directionVal
            : 'Up/Down',
        rules,
      };
      return {
        ok: true,
        command,
        message: `Ejercicio AEC generado: ${next.active_exercise.type} (${next.active_exercise.direction})${rules.length ? ` [${rules.join(', ')}]` : ''}.`,
        config: next,
      };
    }

    case '/analyze-spectral': {
      next.spectral_freeze_requested =
        (params.action ?? 'freeze_comparison').toLowerCase().includes('freeze');
      return {
        ok: true,
        command,
        message: next.spectral_freeze_requested
          ? 'Captura espectral congelada para comparación A/B.'
          : 'Análisis espectral en vivo reanudado.',
        config: next,
      };
    }

    case '/record-internal': {
      const act = (params.action ?? 'stop_and_save').toLowerCase();
      next.record_internal_action = act === 'start' ? 'start' : 'stop_and_save';
      return {
        ok: true,
        command,
        message:
          next.record_internal_action === 'start'
            ? 'Grabación de audio interno iniciada.'
            : 'Grabación interna detenida y registrada en perfil de hábitos.',
        config: next,
      };
    }

    default:
      return {
        ok: false,
        command,
        message: `Comando desconocido: "${command}".`,
        config,
      };
  }
}

export interface FsmStepInput {
  pitch: CurrentPitchPayload | null;
  harmonics: HarmonicPartialsPayload | null;
  audioBuffer: AudioBufferAnalysisPayload;
  beatVariancePct: number;
  metronomeBpm: number;
  audioTimeSec: number;
}

/**
 * FSM Pedagógica Orchestrator Neon (Sección 8.3).
 * Ventanas gobernadas exclusivamente por `audioTimeSec`.
 */
export class PedagogicalFsmEngine {
  private state: PedagogicalFsmState = 'DIAGNOSTIC_STATE';
  private previousState: PedagogicalFsmState | null = null;
  private lastAudioTimeSec: number | null = null;
  private outOfTuneDurationSec = 0;
  private stableDurationSec = 0;
  private evaluatedDurationSec = 0;
  private evalSamples = 0;
  private evalInTuneSamples = 0;
  private lastReason = 'Monitoreando entonación y parciales armónicos.';
  private commandLog: FsmCommandLogEntry[] = [];

  reset(): void {
    this.state = 'DIAGNOSTIC_STATE';
    this.previousState = null;
    this.lastAudioTimeSec = null;
    this.outOfTuneDurationSec = 0;
    this.stableDurationSec = 0;
    this.evaluatedDurationSec = 0;
    this.evalSamples = 0;
    this.evalInTuneSamples = 0;
    this.lastReason = 'Monitoreando entonación y parciales armónicos.';
    this.commandLog = [];
  }

  getSnapshot(): PedagogicalFsmSnapshot {
    const inTunePct =
      this.evalSamples > 0
        ? Math.round((this.evalInTuneSamples / this.evalSamples) * 1000) / 10
        : 0;
    return {
      state: this.state,
      previous_state: this.previousState,
      out_of_tune_duration_sec: Math.round(this.outOfTuneDurationSec * 100) / 100,
      stable_duration_sec: Math.round(this.stableDurationSec * 100) / 100,
      evaluated_duration_sec: Math.round(this.evaluatedDurationSec * 100) / 100,
      in_tune_pct_window: inTunePct,
      last_reason: this.lastReason,
      emitted_commands: this.commandLog.slice(0, 6).map((e) => e.command),
      command_log: this.commandLog.slice(0, 20),
    };
  }

  step(input: FsmStepInput): { snapshot: PedagogicalFsmSnapshot; newCommands: string[] } {
    const dt =
      this.lastAudioTimeSec !== null && input.audioTimeSec >= this.lastAudioTimeSec
        ? Math.min(0.5, input.audioTimeSec - this.lastAudioTimeSec)
        : 0;
    this.lastAudioTimeSec = input.audioTimeSec;

    const newCommands: string[] = [];
    const emit = (command: string, reason: string, targetState: PedagogicalFsmState) => {
      newCommands.push(command);
      this.commandLog.unshift({
        command,
        reason,
        state: targetState,
        audio_time_sec: Math.round(input.audioTimeSec * 100) / 100,
      });
      if (this.commandLog.length > 50) this.commandLog.pop();
    };

    const absCents = input.pitch ? Math.abs(input.pitch.cents_deviation) : 0;

    if (this.state === 'DIAGNOSTIC_STATE') {
      if (input.pitch && absCents > 8.0) {
        this.outOfTuneDurationSec += dt;
        this.stableDurationSec = 0;
        if (this.outOfTuneDurationSec > 2.0) {
          this.previousState = this.state;
          this.state = 'REMEDIATION_STATE';
          this.lastReason = `Desviación sostenida (${input.pitch.cents_deviation.toFixed(1)} cents) > ±8.0c por > 2.0 s.`;
          emit(
            '/configure-tuner mode:"Wind" range:"Fine" damping:"Slow"',
            this.lastReason,
            'REMEDIATION_STATE'
          );
          emit(
            `/set-temperament type:"Just" key_center:${input.pitch.note}`,
            'Ajuste a Temperamento Justo para centrar intervalo.',
            'REMEDIATION_STATE'
          );
          emit(
            '/generate-exercise type:"Harmonic Series" direction:"Up/Down" rules:["2xRootLength"]',
            'Remediación de columna de aire y armónicos.',
            'REMEDIATION_STATE'
          );
          emit(
            '/analyze-spectral action:"freeze_comparison"',
            'Congelar espectro de referencia para comparación A/B.',
            'REMEDIATION_STATE'
          );
          this.outOfTuneDurationSec = 0;
        }
      } else if (input.pitch && input.pitch.is_in_tune) {
        this.outOfTuneDurationSec = 0;
        this.stableDurationSec += dt;
        if (this.stableDurationSec >= 1.5) {
          this.previousState = this.state;
          this.state = 'EVALUATION_STATE';
          this.evaluatedDurationSec = 0;
          this.evalSamples = 0;
          this.evalInTuneSamples = 0;
          this.lastReason = 'Estabilidad tonal inicial lograda. Evaluando pulso y legato.';
        }
      }
    } else if (this.state === 'REMEDIATION_STATE') {
      if (input.pitch && absCents <= 5.0) {
        this.stableDurationSec += dt;
        if (this.stableDurationSec >= 1.5) {
          this.previousState = this.state;
          this.state = 'EVALUATION_STATE';
          this.evaluatedDurationSec = 0;
          this.evalSamples = 0;
          this.evalInTuneSamples = 0;
          this.stableDurationSec = 0;
          this.lastReason = 'Entonación remediada (≤ ±5.0c). Re-evaluando ejecución.';
        }
      } else if (input.pitch) {
        this.stableDurationSec = 0;
      }
    } else if (this.state === 'EVALUATION_STATE') {
      this.evaluatedDurationSec += dt;
      if (input.pitch) {
        this.evalSamples += 1;
        if (input.pitch.is_in_tune) {
          this.evalInTuneSamples += 1;
        }
      }

      if (input.beatVariancePct > 5.0 || input.audioBuffer.legato_gaps_count > 3) {
        this.previousState = this.state;
        this.state = 'REMEDIATION_STATE';
        this.stableDurationSec = 0;
        this.lastReason =
          input.beatVariancePct > 5.0
            ? `Varianza de pulso (${input.beatVariancePct.toFixed(1)}%) supera 5%.`
            : `Vacíos de legato (${input.audioBuffer.legato_gaps_count}) superan umbral de 3.`;
        emit(
          `/start-metronome bpm:${Math.round(input.metronomeBpm)} meter:"4/4" accent:true`,
          this.lastReason,
          'REMEDIATION_STATE'
        );
        emit(
          '/run-assistant mode:"BarSilencing" audible_bars:2 silent_bars:2',
          'Carga cognitiva rítmica: 2 compases audibles / 2 silenciosos.',
          'REMEDIATION_STATE'
        );
      } else if (this.evaluatedDurationSec >= 3.0 && this.evalSamples > 0) {
        const inTunePct = (this.evalInTuneSamples / this.evalSamples) * 100;
        if (inTunePct > 85.0) {
          this.previousState = this.state;
          this.state = 'LOGGING_STATE';
          this.lastReason = `Objetivo cumplido (${inTunePct.toFixed(1)}% in-tune > 85%). Guardando registro.`;
          emit('/record-internal action:"stop_and_save"', this.lastReason, 'LOGGING_STATE');
        }
      }
    } else if (this.state === 'LOGGING_STATE') {
      // Estado terminal del ciclo; permanece hasta reset() o nueva práctica.
    }

    return {
      snapshot: this.getSnapshot(),
      newCommands,
    };
  }
}
