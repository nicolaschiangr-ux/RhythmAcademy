import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const JSON_MANIFESTS = [
  'package.json',
  'packages/score-compiler/package.json',
  'packages/judge-core/package.json',
  'src-tauri/tauri.conf.json',
];
const CARGO_TOML_PATH = 'src-tauri/Cargo.toml';
const LOCKFILE_PATH = 'package-lock.json';
const LOCK_WORKSPACE_KEYS = [
  '',
  'packages/score-compiler',
  'packages/judge-core',
];

function abs(relPath) {
  return path.join(repoRoot, relPath);
}

function readJson(relPath) {
  return JSON.parse(readFileSync(abs(relPath), 'utf8'));
}

function writeJson(relPath, obj) {
  writeFileSync(abs(relPath), `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

function readCargoPackageVersion(content) {
  const lines = content.split(/\r?\n/);
  let inPackage = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^\[.+\]$/.test(trimmed)) {
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage) {
      const m = /^version\s*=\s*"([^"]+)"\s*$/.exec(trimmed);
      if (m) return m[1];
    }
  }
  throw new Error(`No se encontró version dentro de [package] en ${CARGO_TOML_PATH}`);
}

function replaceCargoPackageVersion(content, nextVersion) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  let inPackage = false;
  let replaced = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^\[.+\]$/.test(trimmed)) {
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage && /^version\s*=\s*"[^"]+"\s*$/.test(trimmed)) {
      lines[i] = lines[i].replace(/"[^"]+"/, `"${nextVersion}"`);
      replaced = true;
      break;
    }
  }

  if (!replaced) {
    throw new Error(`No se pudo actualizar version en [package] de ${CARGO_TOML_PATH}`);
  }
  return lines.join(eol);
}

function readAllVersions() {
  const entries = [];
  for (const relPath of JSON_MANIFESTS) {
    const data = readJson(relPath);
    entries.push({ file: relPath, version: String(data.version ?? '') });
  }
  const cargoRaw = readFileSync(abs(CARGO_TOML_PATH), 'utf8');
  entries.push({
    file: CARGO_TOML_PATH,
    version: readCargoPackageVersion(cargoRaw),
  });
  return entries;
}

function bumpVersion(current, spec) {
  const m = SEMVER_RE.exec(current);
  if (!m) {
    throw new Error(`Versión actual inválida (no SemVer): "${current}"`);
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);

  if (spec === 'major') return `${major + 1}.0.0`;
  if (spec === 'minor') return `${major}.${minor + 1}.0`;
  if (spec === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (SEMVER_RE.test(spec)) return spec;

  throw new Error(
    `Argumento inválido "${spec}". Usa "--check", "major", "minor", "patch" o una versión SemVer (ej. 3.0.0).`
  );
}

function runCheck() {
  const entries = readAllVersions();
  const invalid = entries.filter((e) => !SEMVER_RE.test(e.version));
  const unique = new Set(entries.map((e) => e.version));

  console.log('[version-sync] Manifiestos verificados:');
  for (const e of entries) {
    console.log(`  - ${e.file}: ${e.version}`);
  }

  if (invalid.length > 0) {
    console.error('[version-sync] ERROR: Versiones SemVer inválidas detectadas.');
    process.exit(1);
  }

  if (unique.size !== 1) {
    console.error('[version-sync] ERROR: Desfase de versiones entre manifiestos.');
    process.exit(1);
  }

  const unified = entries[0].version;
  console.log(`[version-sync] OK: Todos los manifiestos están sincronizados en ${unified}`);
}

function runBump(spec) {
  const rootPkg = readJson('package.json');
  const current = String(rootPkg.version ?? '');
  const next = bumpVersion(current, spec);

  for (const relPath of JSON_MANIFESTS) {
    const data = readJson(relPath);
    data.version = next;
    writeJson(relPath, data);
  }

  const cargoRaw = readFileSync(abs(CARGO_TOML_PATH), 'utf8');
  writeFileSync(
    abs(CARGO_TOML_PATH),
    replaceCargoPackageVersion(cargoRaw, next),
    'utf8'
  );

  // Keep package-lock.json aligned so `npm ci` stays consistent
  const lock = readJson(LOCKFILE_PATH);
  lock.version = next;
  if (lock.packages && typeof lock.packages === 'object') {
    for (const key of LOCK_WORKSPACE_KEYS) {
      if (lock.packages[key] && typeof lock.packages[key] === 'object') {
        lock.packages[key].version = next;
      }
    }
  }
  writeJson(LOCKFILE_PATH, lock);

  console.log(`[version-sync] Versión actualizada: ${current} -> ${next}`);
  for (const relPath of [...JSON_MANIFESTS, CARGO_TOML_PATH, LOCKFILE_PATH]) {
    console.log(`  ✓ ${relPath}`);
  }
  console.log('\nSiguientes pasos sugeridos para publicar:');
  console.log(`  1. Actualiza CHANGELOG.md con los cambios de ${next}`);
  console.log(`  2. git add -A && git commit -m "chore(release): v${next}"`);
  console.log(`  3. git tag -a v${next} -m "Release v${next}"`);
  console.log('  4. git push origin main --follow-tags');
}

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Uso: node scripts/version-sync.mjs <--check | major | minor | patch | X.Y.Z>');
  process.exit(1);
}

try {
  if (args[0] === '--check') {
    runCheck();
  } else {
    runBump(args[0]);
  }
} catch (err) {
  console.error(`[version-sync] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
