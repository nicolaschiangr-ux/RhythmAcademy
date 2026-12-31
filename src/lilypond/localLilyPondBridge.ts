import { invoke } from '@tauri-apps/api/core';
import { isTauriEnvironment } from '../engine/AudioBridge';

export interface LocalLilyPondStatus {
  available: boolean;
  path: string | null;
  version: string | null;
  source: string;
  runtime: 'tauri' | 'web';
}

export interface LocalLilyPondBadge {
  label: string;
  tone: 'ok' | 'info' | 'muted';
  detail: string;
}

const VERSION_NUMBER_RE = /\b(\d+\.\d+\.\d+)\b/;

/**
 * Extracts a SemVer-like numeric version (e.g. "2.26.0") from `lilypond --version` stdout.
 */
export function parseLilyPondVersionNumber(rawVersion: string | null | undefined): string | null {
  if (!rawVersion) return null;
  const match = VERSION_NUMBER_RE.exec(rawVersion);
  return match ? match[1] : null;
}

/**
 * Optional read-only detection of a user-installed GNU LilyPond binary via Tauri IPC.
 * Degrades cleanly on Web builds without throwing or blocking UI rendering.
 */
export async function detectLocalLilyPond(options?: {
  isTauri?: boolean;
  invokeFn?: <T>(cmd: string) => Promise<T>;
}): Promise<LocalLilyPondStatus> {
  const inTauri = options?.isTauri ?? isTauriEnvironment();
  if (!inTauri) {
    return {
      available: false,
      path: null,
      version: null,
      source: 'web-aot-only',
      runtime: 'web',
    };
  }

  const runInvoke = options?.invokeFn ?? (<T>(cmd: string) => invoke<T>(cmd));
  try {
    const res = await runInvoke<{
      available?: boolean;
      path?: string | null;
      version?: string | null;
      source?: string;
    }>('lilypond_detect_local');

    return {
      available: Boolean(res?.available),
      path: typeof res?.path === 'string' && res.path.trim().length > 0 ? res.path : null,
      version:
        typeof res?.version === 'string' && res.version.trim().length > 0 ? res.version : null,
      source: typeof res?.source === 'string' && res.source.trim().length > 0 ? res.source : 'none',
      runtime: 'tauri',
    };
  } catch {
    return {
      available: false,
      path: null,
      version: null,
      source: 'ipc-unavailable',
      runtime: 'tauri',
    };
  }
}

/**
 * Formats a discreet status badge for Desktop and Teacher diagnostic surfaces.
 */
export function formatLocalLilyPondBadge(status: LocalLilyPondStatus): LocalLilyPondBadge {
  if (status.runtime === 'web') {
    return {
      label: 'Modo Web AOT · Emmentaler/Feta (15 obras)',
      tone: 'info',
      detail:
        'Las partituras vectoriales GNU LilyPond 2.26.0 AOT y la impresión Carta funcionan sin requerir instalación local.',
    };
  }

  if (status.available) {
    const ver = parseLilyPondVersionNumber(status.version) ?? status.version ?? 'local';
    const pathInfo = status.path ? ` (${status.path})` : '';
    return {
      label: `LilyPond local ${ver} detectado`,
      tone: 'ok',
      detail: `Binario opcional detectado vía ${status.source}${pathInfo}. Sin binarios GPLv3/AGPLv3 empaquetados.`,
    };
  }

  if (status.source === 'ipc-unavailable') {
    return {
      label: 'Motor local LilyPond no disponible · Usando AOT',
      tone: 'muted',
      detail:
        'La detección IPC no respondió; la app continúa operando con normalidad sobre el banco SVG Emmentaler/Feta AOT.',
    };
  }

  return {
    label: 'LilyPond local no instalado · Usando AOT',
    tone: 'muted',
    detail:
      'No se detectó una instalación local de GNU LilyPond (opcional). La lectura e impresión Carta usan los SVG AOT precompilados.',
  };
}
