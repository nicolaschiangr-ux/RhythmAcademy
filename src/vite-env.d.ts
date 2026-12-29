/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_ROLE?: 'teacher' | 'student' | 'hybrid' | 'showcase';
  readonly VITE_CLASSROOM_API_URL?: string;
  readonly VITE_APP_VERSION?: string;
  readonly VITE_BASE_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'verovio/wasm' {
  export interface VerovioEmscriptenModule {
    cwrap: (name: string, returnType: string | null, argTypes: string[]) => (...args: unknown[]) => unknown;
    _malloc: (size: number) => number;
    _free: (ptr: number) => void;
    HEAPU8: Uint8Array;
  }

  export default function createVerovioModule(options?: Record<string, unknown>): Promise<VerovioEmscriptenModule>;
}

declare module 'verovio/esm' {
  import type { VerovioEmscriptenModule } from 'verovio/wasm';

  export interface VerovioTimemapEntry {
    tstamp: number;
    qstamp?: number;
    measureOn?: string;
    on?: string[];
    off?: string[];
    restsOn?: string[];
    restsOff?: string[];
    tempo?: number;
  }

  export interface VerovioOptions {
    pageWidth?: number;
    pageHeight?: number;
    scale?: number;
    adjustPageHeight?: boolean;
    breaks?: 'auto' | 'encoded' | 'none' | 'line' | 'smart';
    font?: string;
    header?: 'auto' | 'encoded' | 'none';
    footer?: 'auto' | 'encoded' | 'none';
    svgViewBox?: boolean;
    svgRemoveXlink?: boolean;
    spacingStaff?: number;
    spacingSystem?: number;
    pageMarginTop?: number;
    pageMarginBottom?: number;
    pageMarginLeft?: number;
    pageMarginRight?: number;
    [key: string]: unknown;
  }

  export class VerovioToolkit {
    constructor(module: VerovioEmscriptenModule);
    destroy(): void;
    getVersion(): string;
    setOptions(options: VerovioOptions): boolean;
    loadData(data: string): boolean;
    loadZipDataBuffer(data: ArrayBuffer): boolean;
    redoLayout(options?: VerovioOptions): void;
    getPageCount(): number;
    getPageWithElement(xmlId: string): number;
    getTimeForElement(xmlId: string): number;
    renderToSVG(pageNo?: number, xmlDeclaration?: boolean): string;
    renderToTimemap(options?: {
      includeMeasures?: boolean;
      includeRests?: boolean;
      includeTicks?: boolean;
    }): VerovioTimemapEntry[];
    getLog(): string;
  }

  export const LOG_OFF: number;
  export const LOG_ERROR: number;
  export const LOG_WARNING: number;
  export const LOG_INFO: number;
  export const LOG_DEBUG: number;
  export function enableLog(level: number, module: VerovioEmscriptenModule): void;
}

interface Window {
  __TAURI_INTERNALS__?: Record<string, unknown>;
}
