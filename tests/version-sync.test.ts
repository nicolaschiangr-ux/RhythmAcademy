import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(__dirname, '..');

function readText(relPath: string): string {
  return readFileSync(resolve(ROOT_DIR, relPath), 'utf8');
}

function readJson<T = Record<string, unknown>>(relPath: string): T {
  return JSON.parse(readText(relPath)) as T;
}

describe('version-sync & GitHub workflow readiness', () => {
  it('passes scripts/version-sync.mjs --check with all 5 manifests aligned at 3.0.0', () => {
    const output = execFileSync(
      process.execPath,
      [resolve(ROOT_DIR, 'scripts/version-sync.mjs'), '--check'],
      { cwd: ROOT_DIR, encoding: 'utf8' }
    );
    expect(output).toContain('OK: Todos los manifiestos están sincronizados en 3.0.0');

    const rootPkg = readJson<{ version: string }>('package.json');
    const compilerPkg = readJson<{ version: string }>('packages/score-compiler/package.json');
    const judgePkg = readJson<{ version: string }>('packages/judge-core/package.json');
    const tauriConf = readJson<{ version: string }>('src-tauri/tauri.conf.json');
    const cargoToml = readText('src-tauri/Cargo.toml');

    expect(rootPkg.version).toBe('3.0.0');
    expect(compilerPkg.version).toBe('3.0.0');
    expect(judgePkg.version).toBe('3.0.0');
    expect(tauriConf.version).toBe('3.0.0');
    expect(cargoToml).toMatch(/^\[package\][\s\S]*?^version\s*=\s*"3\.0\.0"/m);

    const lockfile = readJson<{
      version: string;
      packages?: Record<string, { version?: string }>;
    }>('package-lock.json');
    expect(lockfile.version).toBe('3.0.0');
    expect(lockfile.packages?.['']?.version).toBe('3.0.0');
    expect(lockfile.packages?.['packages/score-compiler']?.version).toBe('3.0.0');
    expect(lockfile.packages?.['packages/judge-core']?.version).toBe('3.0.0');
  });

  it('includes required GitHub hygiene, CI, PR template, CHANGELOG, and workflow docs', () => {
    const requiredFiles = [
      '.gitattributes',
      '.env.example',
      '.github/PULL_REQUEST_TEMPLATE.md',
      '.github/workflows/ci.yml',
      '.github/workflows/deploy-pages.yml',
      '.github/workflows/release-desktop.yml',
      'CHANGELOG.md',
      'docs/GIT_WORKFLOW_AND_RELEASES.md',
    ];
    for (const relPath of requiredFiles) {
      expect(existsSync(resolve(ROOT_DIR, relPath)), `Missing ${relPath}`).toBe(true);
    }

    const ci = readText('.github/workflows/ci.yml');
    expect(ci).toContain('npm run version:check');
    expect(ci).toContain('npm test');
    expect(ci).toContain('npm run build:student');
    expect(ci).toContain('npm run build:teacher');
    expect(ci).toContain('cargo test --manifest-path src-tauri/Cargo.toml');

    const pages = readText('.github/workflows/deploy-pages.yml');
    expect(pages).toContain('npm run version:check');

    const release = readText('.github/workflows/release-desktop.yml');
    expect(release).toContain('npm run version:check');
    expect(release).toContain('does not match package.json version');
    expect(release).toContain('--features tauri/custom-protocol');

    const gitignore = readText('.gitignore');
    expect(gitignore).toContain('dist-pages/');
    expect(gitignore).toContain('release-out/');
    expect(gitignore).toContain('.env.local');
  });
});
