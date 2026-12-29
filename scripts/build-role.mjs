import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VALID_ROLES = new Set(['student', 'teacher', 'showcase']);
const rawArgs = process.argv.slice(2);

let role = '';
let isDev = false;
const unknownArgs = [];

for (const arg of rawArgs) {
  if (arg === '--dev') {
    isDev = true;
  } else if (arg.startsWith('-')) {
    unknownArgs.push(arg);
  } else if (!role) {
    role = arg.trim().toLowerCase();
  } else {
    unknownArgs.push(arg);
  }
}

if (unknownArgs.length > 0 || !VALID_ROLES.has(role)) {
  console.error(
    `[build-role] Uso: node scripts/build-role.mjs <student|teacher|showcase> [--dev]`
  );
  if (unknownArgs.length > 0) {
    console.error(`[build-role] Argumentos inválidos: ${unknownArgs.join(', ')}`);
  } else {
    console.error(
      `[build-role] Rol inválido "${role || '(vacío)'}". Debe ser "student", "teacher" o "showcase".`
    );
  }
  process.exit(1);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const isWin = process.platform === 'win32';

const pkgVersion = JSON.parse(
  readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
).version;

const env = {
  ...process.env,
  VITE_APP_ROLE: role,
  VITE_APP_VERSION: process.env.VITE_APP_VERSION || String(pkgVersion || '3.0.0'),
  ...(role === 'showcase' ? { VITE_CLASSROOM_API_URL: '' } : {}),
};

function resolveBin(name) {
  const localBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    isWin ? `${name}.cmd` : name
  );
  if (existsSync(localBin)) {
    return {
      command: isWin && localBin.includes(' ') ? `"${localBin}"` : localBin,
      prefixArgs: [],
    };
  }
  return {
    command: 'npx',
    prefixArgs: [name],
  };
}

function runTool(name, args) {
  const { command, prefixArgs } = resolveBin(name);
  const allArgs = [...prefixArgs, ...args];
  const result = isWin
    ? spawnSync([command, ...allArgs].join(' '), {
        cwd: repoRoot,
        env,
        stdio: 'inherit',
        shell: true,
      })
    : spawnSync(command, allArgs, {
        cwd: repoRoot,
        env,
        stdio: 'inherit',
      });

  if (result.error) {
    console.error(`[build-role] Error ejecutando ${name}:`, result.error.message);
    process.exit(1);
  }

  if (typeof result.status === 'number' && result.status !== 0) {
    process.exit(result.status);
  }

  if (result.signal) {
    console.error(`[build-role] ${name} terminado por señal ${result.signal}`);
    process.exit(1);
  }
}

console.log(
  `[build-role] role=${role} version=${env.VITE_APP_VERSION} mode=${isDev ? 'dev' : 'build'} base=${env.VITE_BASE_PATH || './'} outDir=${env.VITE_OUT_DIR || 'dist'}`
);

if (isDev) {
  runTool('vite', []);
} else {
  runTool('tsc', ['--noEmit']);
  runTool('vite', ['build']);
}
