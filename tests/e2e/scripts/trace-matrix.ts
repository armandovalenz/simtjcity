// CLI for the Trace_Generator. Usage: node --import ./scripts/register-ts.mjs scripts/trace-matrix.ts [--check]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTrace } from '../src/trace/cli.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f !== '');

const result = runTrace(
  {
    listFiles: () => tracked,
    read: (p) => readFileSync(join(root, p), 'utf8'),
    readOptional: (p) => {
      try {
        return readFileSync(join(root, p), 'utf8');
      } catch {
        return null;
      }
    },
  },
  process.argv.includes('--check'),
);
for (const [path, text] of Object.entries(result.writes)) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
for (const l of result.stdout) console.log(l);
for (const l of result.stderr) console.error(l);
process.exit(result.exitCode);
