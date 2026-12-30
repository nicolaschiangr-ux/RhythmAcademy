/**
 * RhythmAcademy v4.0.0 — Compilador local de ejecutables Windows (Tauri v2).
 *
 * Modos:
 *   node scripts/build-exe.mjs          -> suite (hybrid: Docente + Estudiante + Estudio TE + Portafolio)
 *   node scripts/build-exe.mjs teacher  -> solo rol Docente
 *   node scripts/build-exe.mjs student  -> solo rol Estudiante
 *   node scripts/build-exe.mjs all      -> suite + teacher + student
 */

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const releaseDir = path.join(repoRoot, 'release-out');
const pkgVersion = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

const mode = (process.argv[2] || 'suite').trim().toLowerCase();
const TARGET_MAP = {
  suite: [{ role: 'hybrid', filename: `RhythmAcademy-v${pkgVersion}-Portfolio-Suite-win-x64.exe` }],
  teacher: [{ role: 'teacher', filename: `RhythmAcademy-v${pkgVersion}-teacher-win-x64.exe` }],
  student: [{ role: 'student', filename: `RhythmAcademy-v${pkgVersion}-student-win-x64.exe` }],
  all: [
    { role: 'hybrid', filename: `RhythmAcademy-v${pkgVersion}-Portfolio-Suite-win-x64.exe` },
    { role: 'teacher', filename: `RhythmAcademy-v${pkgVersion}-teacher-win-x64.exe` },
    { role: 'student', filename: `RhythmAcademy-v${pkgVersion}-student-win-x64.exe` },
  ],
};

if (!TARGET_MAP[mode]) {
  console.error('[build-exe] Modo inválido. Usa: suite | teacher | student | all');
  process.exit(1);
}

const VS_DEV_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\Common7\\Tools\\VsDevCmd.bat',
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\18\\BuildTools\\Common7\\Tools\\VsDevCmd.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\Tools\\VsDevCmd.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\Common7\\Tools\\VsDevCmd.bat',
];

function findVsDevCmd() {
  for (const p of VS_DEV_CANDIDATES) {
    if (existsSync(p)) return p;
  }
  return null;
}

function runFrontendBuild(role) {
  const env = {
    ...process.env,
    VITE_APP_ROLE: role,
    VITE_APP_VERSION: String(pkgVersion),
    VITE_BASE_PATH: './',
    VITE_OUT_DIR: 'dist',
  };
  const cmd =
    process.platform === 'win32'
      ? `"${path.join(repoRoot, 'node_modules', '.bin', 'tsc.cmd')}" --noEmit && "${path.join(repoRoot, 'node_modules', '.bin', 'vite.cmd')}" build`
      : 'npx tsc --noEmit && npx vite build';

  console.log(`[build-exe] Compilando frontend (role=${role}, version=${pkgVersion})...`);
  const res = spawnSync(cmd, { cwd: repoRoot, env, stdio: 'inherit', shell: true });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function runCargoRelease() {
  const cargoArgs = 'cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol';
  const vsDev = process.platform === 'win32' ? findVsDevCmd() : null;
  const cmd = vsDev ? `"${vsDev}" -arch=x64 -host_arch=x64 && ${cargoArgs}` : cargoArgs;
  console.log(`[build-exe] Compilando binario nativo Rust Tauri v2 (release)...`);
  const res = spawnSync(cmd, {
    cwd: repoRoot,
    env: process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32' ? 'cmd.exe' : true,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

mkdirSync(releaseDir, { recursive: true });
const builtExePath = path.join(repoRoot, 'src-tauri', 'target', 'release', 'rhythm-academy-native.exe');

for (const target of TARGET_MAP[mode]) {
  runFrontendBuild(target.role);
  runCargoRelease();
  const dest = path.join(releaseDir, target.filename);
  copyFileSync(builtExePath, dest);
  console.log(`[build-exe] OK: ${dest}`);
}
