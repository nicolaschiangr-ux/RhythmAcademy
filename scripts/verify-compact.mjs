import { spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmBin = isWin ? 'npm.cmd' : 'npm';

const suites = [
  {
    name: 'version:check',
    cmd: npmBin,
    args: ['run', '--silent', 'version:check'],
  },
  {
    name: 'typecheck',
    cmd: npmBin,
    args: ['run', '--silent', 'typecheck'],
  },
  {
    name: 'vitest',
    cmd: npmBin,
    args: ['run', '--silent', 'test', '--', '--reporter=dot'],
  },
];

let hasFailure = false;

for (const suite of suites) {
  const start = performance.now();
  const res = spawnSync(suite.cmd, suite.args, {
    encoding: 'utf8',
    shell: isWin,
    windowsHide: true,
  });
  const ms = Math.round(performance.now() - start);

  if (res.status === 0) {
    process.stdout.write(`OK   ${suite.name} (${ms}ms)\n`);
  } else {
    hasFailure = true;
    process.stderr.write(`FAIL ${suite.name} (exit ${res.status ?? 'null'}, ${ms}ms)\n`);
    const out = (res.stdout || '').trim();
    const err = (res.stderr || '').trim();
    if (out) process.stderr.write(out + '\n');
    if (err) process.stderr.write(err + '\n');
  }
}

process.exit(hasFailure ? 1 : 0);
