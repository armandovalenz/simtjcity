// Runs the suite's own lint rules (source rules and the quarantine lint) over tests/e2e.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuarantineListSchema, lintQuarantine } from '../src/lint/quarantine-lint.js';
import { formatViolation, lintE2eSource, parseSelectorAllowances } from '../src/lint/source-lint.js';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.output', 'fixtures']);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (name.endsWith('.ts')) yield p;
  }
}

const allow = { testIds: parseSelectorAllowances(readFileSync(join(pkg, 'config/selectors.md'), 'utf8')) };
const problems: string[] = [];
for (const f of walk(pkg)) {
  const rel = relative(pkg, f).split('\\').join('/');
  // Only Playwright specs and the harness entry points are held to the spec rules; src/ helpers
  // that implement the rules mention the forbidden calls by name.
  if (!rel.endsWith('.spec.ts') && !rel.startsWith('global-')) continue;
  for (const v of lintE2eSource(rel, readFileSync(f, 'utf8'), allow)) problems.push(formatViolation(v));
}
const list = QuarantineListSchema.parse(JSON.parse(readFileSync(join(pkg, 'quarantine.json'), 'utf8')));
const commitDate = execFileSync('git', ['show', '-s', '--format=%cI', 'HEAD'], { cwd: pkg, encoding: 'utf8' }).trim();
for (const q of lintQuarantine(list, commitDate)) problems.push(`${q.rule} quarantine.json ${q.testId}`);
for (const p of problems) console.error(p);
if (problems.length > 0) process.exit(1);
console.log('lint:rules ok');
