#!/usr/bin/env node
// Verifies the root .gitignore against a frozen case table (Requirement 12.6).
// Exit 0: every case matches. Exit 1: at least one mismatch. Exit 2: internal error.
// Prints only paths, expectations and criterion numbers; never file contents or env values.
import { spawnSync } from 'node:child_process';

const BULK_EXTENSIONS = Object.freeze([
  '.osm',
  '.osm.xml',
  '.osm.pbf',
  '.net.xml',
  '.rou.xml',
  '.net.xml.gz',
  '.rou.xml.gz',
  '.mbtiles',
  '.pmtiles',
]);

const ignored = (path, criterion) => Object.freeze({ path, expect: 'ignored', criterion });
const notIgnored = (path, criterion) => Object.freeze({ path, expect: 'not-ignored', criterion });

const CASES = Object.freeze([
  // 12.1 Bulk extensions outside any Fixture_Path.
  ...BULK_EXTENSIONS.flatMap((ext) => [
    ignored(`data/sample${ext}`, '12.1'),
    ignored(`services/api/sample${ext}`, '12.1'),
  ]),
  // 12.1 Look-alike directory that is not a Fixture_Path.
  ignored('fixtures-old/area.net.xml', '12.1'),
  // 12.2 Fixture allowlist.
  notIgnored('fixtures/zona-rio/area.osm.xml', '12.2'),
  notIgnored('fixtures/zona-rio/area.net.xml', '12.2'),
  notIgnored('fixtures/zona-rio/area.rou.xml', '12.2'),
  notIgnored('packages/contracts/fixtures/sample.net.xml', '12.2'),
  // 12.3 Tiles inside fixtures.
  ignored('fixtures/zona-rio/tiles.mbtiles', '12.3'),
  ignored('fixtures/zona-rio/tiles.pmtiles', '12.3'),
  ignored('fixtures/zona-rio/tile-cache/0.png', '12.3'),
  // 12.4 Secrets and build output.
  ignored('.env', '12.4'),
  ignored('.env.local', '12.4'),
  ignored('cdk.out/x', '12.4'),
  ignored('node_modules/x', '12.4'),
  ignored('.venv/x', '12.4'),
  ignored('foo.pem', '12.4'),
  ignored('foo-private.pem.key', '12.4'),
  // 12.5 Env template.
  notIgnored('.env.example', '12.5'),
  // 7.18 Hypothesis database.
  ignored('.hypothesis/examples/x', '7.18'),
  ignored('packages/demand/.hypothesis/x', '7.18'),
  // Sanity: guards against an over-broad rule.
  notIgnored('packages/contracts/src/index.ts', '12.6'),
  notIgnored('pyproject.toml', '12.6'),
]);

function internalError(message) {
  process.stderr.write(`internal error: ${message}\n`);
  process.exit(2);
}

function runGit(args, options = {}) {
  const result = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) {
    const reason =
      result.error.code === 'ENOENT'
        ? 'git executable not found'
        : (result.error.code ?? 'spawn failed');
    internalError(`cannot run git (${reason})`);
  }
  return result;
}

function repoRoot() {
  const result = runGit(['rev-parse', '--show-toplevel']);
  const root = result.status === 0 ? result.stdout.trim() : '';
  if (!root) internalError('not inside a git repository');
  return root;
}

function checkIgnore(root, paths) {
  const result = runGit(
    ['check-ignore', '--no-index', '--verbose', '--non-matching', '-z', '--stdin'],
    {
      cwd: root,
      input: paths.map((p) => `${p}\0`).join(''),
    },
  );
  // 0: at least one path ignored; 1: none ignored. Anything else is a git failure.
  if (result.status !== 0 && result.status !== 1) {
    internalError(`git check-ignore exited with status ${result.status ?? 'null'}`);
  }
  const fields = result.stdout.split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 4 !== 0) internalError('unexpected git check-ignore output format');

  const verdicts = new Map();
  for (let i = 0; i < fields.length; i += 4) {
    const pattern = fields[i + 2];
    const path = fields[i + 3];
    verdicts.set(path, pattern !== '' && !pattern.startsWith('!') ? 'ignored' : 'not-ignored');
  }
  return verdicts;
}

const root = repoRoot();
const verdicts = checkIgnore(
  root,
  CASES.map((c) => c.path),
);

let failures = 0;
for (const { path, expect, criterion } of CASES) {
  const got = verdicts.get(path);
  if (got === undefined) internalError(`git check-ignore returned no record for ${path}`);
  if (got !== expect) {
    failures += 1;
    process.stdout.write(
      `IGN ${path}: expected ${expect}, got ${got} (Requirement ${criterion})\n`,
    );
  }
}

process.exit(failures > 0 ? 1 : 0);
