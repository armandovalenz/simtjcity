#!/usr/bin/env node
// Structural checks for the TS_Workspace, run by `pnpm lint`.
// Check IDs: WS-NAME (2.3), WS-SET (2.2), WS-PRIVATE (2.6), WS-PROTO (2.5), WS-CATALOG (7.1),
// WS-TSCONFIG (4.3, 4.4), WS-TEST (6.1), WS-E2E (10.3), WS-PBT (7.10), WS-REGION (11.4).
// Exit 0: no failure. Exit 1: at least one failure. Exit 2: internal error.
// Prints only paths, rule IDs, offending specifiers and criterion numbers; never file contents.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** The ten TS_Package directories from the requirements glossary (2.2). */
const EXPECTED_PACKAGES = Object.freeze([
  'apps/web',
  'packages/contracts',
  'packages/geospatial',
  'packages/scenario-engine',
  'packages/playback',
  'services/api',
  'services/simulation',
  'services/realtime',
  'services/comparison',
  'infrastructure/cdk',
  'tests/e2e', // R-RS-1: @simtj/e2e (integrated-e2e)
]);

/** Expected package names; `infrastructure/cdk` is the A-05 exception (2.3). */
const expectedName = (dir) =>
  dir === 'infrastructure/cdk' ? '@simtj/infrastructure' : `@simtj/${dir.split('/').at(-1)}`;

/** Directories never walked: dependencies, build output, caches. */
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  'dist',
  'build',
  'out',
  'coverage',
  'cdk.out',
  '.venv',
  'venv',
  '.hypothesis',
  '.pytest_cache',
  '.ruff_cache',
  '.mypy_cache',
  '__pycache__',
  'test-results',
  'playwright-report',
  'blob-report',
  '.turbo',
  '.vite',
]);

const DEPENDENCY_FIELDS = Object.freeze([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

class InternalError extends Error {}

const failures = [];
const fail = (id, path, message, criterion) => {
  failures.push(`${id} ${path}: ${message} (Requirement ${criterion})`);
};

function repoRoot() {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (result.error) {
    const reason =
      result.error.code === 'ENOENT'
        ? 'git executable not found'
        : (result.error.code ?? 'spawn failed');
    throw new InternalError(`cannot run git (${reason})`);
  }
  const root = result.status === 0 ? result.stdout.trim() : '';
  if (!root) throw new InternalError('not inside a git repository');
  return root;
}

/** Repository-relative POSIX path. */
const rel = (root, abs) => relative(root, abs).split(sep).join('/');

/** Every file under `dir`, skipping SKIP_DIRS, as absolute paths. */
function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(join(current, entry.name));
      } else if (entry.isFile()) {
        out.push(join(current, entry.name));
      }
    }
  }
  return out;
}

/** Reads the `packages:` list from pnpm-workspace.yaml (flat list of scalars only). */
function readWorkspaceGlobs(root) {
  const file = join(root, 'pnpm-workspace.yaml');
  if (!existsSync(file)) throw new InternalError('pnpm-workspace.yaml not found');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const globs = [];
  let inPackages = false;
  for (const line of lines) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    if (/^\S/.test(line)) break; // next top-level key
    const item = /^\s+-\s+(.+?)\s*$/.exec(line.replace(/\s+#.*$/, ''));
    if (item?.[1]) globs.push(item[1].replace(/^(['"])(.*)\1$/, '$2'));
  }
  if (globs.length === 0) throw new InternalError('pnpm-workspace.yaml lists no packages');
  return globs;
}

/** Converts a pnpm workspace glob (`*`, `**`) to an anchored RegExp over relative dirs. */
function globToRegExp(glob) {
  const segments = glob.replace(/^\.\//, '').replace(/\/+$/, '').split('/');
  let body = '';
  let afterGlobstar = false;
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '**') {
      if (i === 0) body += last ? '.*' : '(?:.*/)?';
      else body += last ? '(?:/.*)?' : '/(?:.*/)?';
      afterGlobstar = true;
      return;
    }
    if (i > 0 && !afterGlobstar) body += '/';
    afterGlobstar = false;
    body += segment
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*');
  });
  return new RegExp(`^${body}$`);
}

/** Directories that contain a package.json and match the workspace globs. */
function workspaceDirs(root, allFiles) {
  const globs = readWorkspaceGlobs(root);
  const include = globs.filter((g) => !g.startsWith('!')).map(globToRegExp);
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => globToRegExp(g.slice(1)));
  return allFiles
    .filter((f) => f.endsWith(`${sep}package.json`))
    .map((f) => rel(root, dirname(f)))
    .filter((d) => d !== '' && include.some((r) => r.test(d)) && !exclude.some((r) => r.test(d)))
    .sort();
}

function readJson(root, file, onError) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    onError(rel(root, file));
    return undefined;
  }
}

// ---------- WS-SET, WS-NAME, WS-PRIVATE, WS-PROTO, WS-CATALOG, WS-TEST ----------

function checkManifests(root, dirs) {
  const expected = new Set(EXPECTED_PACKAGES);
  const actual = new Set(dirs);
  for (const dir of EXPECTED_PACKAGES) {
    if (!actual.has(dir)) {
      fail('WS-SET', dir, 'expected TS_Package has no package.json in the workspace', '2.2');
    }
  }
  for (const dir of dirs) {
    if (!expected.has(dir)) {
      fail('WS-SET', `${dir}/package.json`, 'unexpected workspace package', '2.2');
    }
  }

  const manifests = [];
  for (const dir of dirs) {
    const manifest = readJson(root, join(root, dir, 'package.json'), (path) => {
      fail('WS-SET', path, 'package.json is not valid JSON', '2.2');
    });
    if (manifest !== undefined) manifests.push({ dir, path: `${dir}/package.json`, manifest });
  }

  // WS-NAME: `@simtj/<dir>`; only infrastructure/cdk matches `--filter infrastructure`.
  for (const { dir, path, manifest } of manifests) {
    const want = expected.has(dir) ? expectedName(dir) : undefined;
    if (want !== undefined && manifest.name !== want) {
      fail('WS-NAME', path, `name '${String(manifest.name)}' must be '${want}'`, '2.3');
    }
    const lastSegment = typeof manifest.name === 'string' ? manifest.name.split('/').at(-1) : '';
    if (lastSegment === 'infrastructure' && dir !== 'infrastructure/cdk') {
      fail('WS-NAME', path, `name '${manifest.name}' collides with --filter infrastructure`, '2.3');
    }
  }

  // WS-PRIVATE
  for (const { path, manifest } of manifests) {
    if (manifest.private !== true) fail('WS-PRIVATE', path, '"private" must be true', '2.6');
  }

  const rootPath = 'package.json';
  const rootManifest = readJson(root, join(root, rootPath), (path) => {
    fail('WS-CATALOG', path, 'root package.json is not valid JSON', '7.1');
  });
  const withRoot = rootManifest
    ? [{ dir: '', path: rootPath, manifest: rootManifest }, ...manifests]
    : manifests;

  for (const { path, manifest } of withRoot) {
    // WS-PROTO: inter-package dependencies use workspace:*.
    for (const field of DEPENDENCY_FIELDS) {
      const deps = manifest[field] ?? {};
      for (const [name, spec] of Object.entries(deps)) {
        if (name.startsWith('@simtj/') && spec !== 'workspace:*') {
          fail('WS-PROTO', path, `${field}['${name}'] must be 'workspace:*'`, '2.5');
        }
      }
    }
    // WS-CATALOG: external devDependencies use catalog:, fast-check everywhere.
    const devDeps = manifest.devDependencies ?? {};
    for (const [name, spec] of Object.entries(devDeps)) {
      if (!name.startsWith('@simtj/') && spec !== 'catalog:') {
        fail('WS-CATALOG', path, `devDependencies['${name}'] must be 'catalog:'`, '7.1');
      }
    }
    if (!Object.hasOwn(devDeps, 'fast-check')) {
      fail('WS-CATALOG', path, "devDependencies must declare 'fast-check'", '7.1');
    }
  }

  // WS-TEST: single-run Vitest, never watch.
  for (const { dir, path, manifest } of manifests) {
    // @simtj/e2e (R-RS-1): `test` is Playwright by spec; its Vitest run is `test:unit`.
    if (dir === 'tests/e2e') {
      const unit = manifest.scripts?.['test:unit'];
      if (typeof unit !== 'string' || !/(^|[\s;&|])vitest run(\s|$)/.test(unit)) {
        fail('WS-TEST', path, '"test:unit" must be "vitest run"', '6.1');
      }
      continue;
    }
    const test = manifest.scripts?.test;
    if (typeof test !== 'string') {
      fail('WS-TEST', path, 'missing "test" script', '6.1');
      continue;
    }
    const singleRun = /(^|[\s;&|])vitest run(\s|$)/.test(test) || /\bvitest\b.*--run\b/.test(test);
    if (!singleRun || /--watch\b/.test(test)) {
      fail(
        'WS-TEST',
        path,
        'test script must be "vitest run" or "vitest --run", no --watch',
        '6.1',
      );
    }
  }

  // WS-E2E: root test:e2e never opens UI or watch mode.
  if (rootManifest) {
    const e2e = rootManifest.scripts?.['test:e2e'];
    if (typeof e2e !== 'string') {
      fail('WS-E2E', rootPath, 'missing "test:e2e" script', '10.3');
    } else {
      for (const flag of ['--ui', '--watch']) {
        if (new RegExp(`${flag}(?![\\w-])`).test(e2e)) {
          fail('WS-E2E', rootPath, `"test:e2e" must not pass ${flag}`, '10.3');
        }
      }
    }
  }
}

// ---------- WS-TSCONFIG ----------

/** Resolves one `extends` entry to an absolute file, or undefined. */
function resolveExtends(configFile, spec) {
  const base = dirname(configFile);
  if (spec.startsWith('.') || isAbsolute(spec)) {
    const abs = resolve(base, spec);
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
    if (existsSync(`${abs}.json`)) return `${abs}.json`;
    return undefined;
  }
  try {
    return createRequire(configFile).resolve(spec);
  } catch {
    return undefined;
  }
}

function checkTsconfigs(ts, root, dirs, allFiles) {
  const baseConfig = join(root, 'tsconfig.base.json');
  const dirSet = new Set(dirs);
  const configs = allFiles.filter((f) => {
    if (!/^tsconfig.*\.json$/.test(f.split(sep).at(-1) ?? '')) return false;
    const relPath = rel(root, f);
    return [...dirSet].some((d) => relPath.startsWith(`${d}/`));
  });
  for (const dir of dirs) {
    if (!existsSync(join(root, dir, 'tsconfig.json'))) {
      fail('WS-TSCONFIG', `${dir}/tsconfig.json`, 'missing tsconfig.json', '4.3');
    }
  }

  for (const file of configs.sort()) {
    const path = rel(root, file);
    // Walk the extends chain with ts.readConfigFile (tolerates comments).
    let reachesBase = false;
    let unreadable = false;
    const visited = new Set();
    const queue = [file];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || visited.has(current)) continue;
      visited.add(current);
      if (current === baseConfig) {
        reachesBase = true;
        break;
      }
      const { config, error } = ts.readConfigFile(current, ts.sys.readFile);
      if (error || config === undefined) {
        unreadable = true;
        break;
      }
      const ext = config.extends;
      const specs = typeof ext === 'string' ? [ext] : Array.isArray(ext) ? ext : [];
      for (const spec of specs) {
        if (typeof spec !== 'string') continue;
        const target = resolveExtends(current, spec);
        if (target === undefined) {
          fail('WS-TSCONFIG', path, `extends '${spec}' cannot be resolved`, '4.3');
        } else {
          queue.push(target);
        }
      }
    }
    if (unreadable) {
      fail('WS-TSCONFIG', path, 'cannot be parsed', '4.3');
      continue;
    }
    if (!reachesBase) {
      fail('WS-TSCONFIG', path, 'does not extend tsconfig.base.json', '4.4');
    }
    const { config } = ts.readConfigFile(file, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config, ts.sys, dirname(file), undefined, file);
    if (parsed.options.strict !== true) {
      fail('WS-TSCONFIG', path, 'strict is not true', '4.4');
    }
  }
}

// ---------- WS-PBT ----------

// `numRuns` is never a domain field name, so it is flagged wherever it appears
// as an object key. `seed` is a legitimate Contract field (the run fingerprint
// seed of Requirement 21.1, provenance entries, `SINGLE_SEED` limitations), so a
// bare `seed:` in a data literal must NOT be flagged; only a fast-check run-count
// override is. A real fast-check override reaches a run through
// `fc.assert`/`fc.check`/`fc.sample`/`fc.statistics`/`fc.configureGlobal`, so the
// `seed` pattern requires one of those calls on the same source line.
const TS_OVERRIDES = [
  /\bnumRuns\s*:/g, // { numRuns: 5 } — never a domain field
  /[{,]\s*numRuns\s*(?=[,}])/g, // shorthand { numRuns }
  // `seed` only when the line calls a fast-check runner/config that accepts it.
  /\bfc\.(?:assert|check|sample|statistics|configureGlobal)\b[^\n]*?\bseed\s*:/g,
];
const PY_OVERRIDES = [
  /@settings\b/g,
  /\bmax_examples\s*=/g,
  /(?<![\w.@])settings\s*\(/g, // settings(...) but not @settings(, load_settings( or obj.settings(
];

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

/**
 * Blanks comments and string/template/docstring literals to spaces (newlines
 * kept, so line numbers are preserved), so the WS-PBT scan never matches an
 * override word that is only mentioned in prose — e.g. a docstring that says
 * a docstring that says it pins no seed, or a seed mentioned in a comment. Only
 * real code is scanned. A deliberately simple state machine over line comments,
 * block comments, single/double/template strings and triple-quoted Python
 * strings; it does not need to parse, only to erase non-code spans.
 */
function blankCommentsAndStrings(text, isPy) {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };
  while (i < n) {
    const c = text[i];
    const c2 = text[i + 1];
    // Line comment: `//` (TS) or `#` (Py).
    if ((!isPy && c === '/' && c2 === '/') || (isPy && c === '#')) {
      let j = i;
      while (j < n && text[j] !== '\n') j += 1;
      blank(i, j);
      i = j;
      continue;
    }
    // Block comment: `/* ... */` (TS only).
    if (!isPy && c === '/' && c2 === '*') {
      let j = i + 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j += 1;
      blank(i, Math.min(j + 2, n));
      i = j + 2;
      continue;
    }
    // Triple-quoted string / docstring (Py): `"""` or `'''`.
    if (isPy && (c === '"' || c === "'") && text[i + 1] === c && text[i + 2] === c) {
      const q = c + c + c;
      let j = i + 3;
      while (j < n && text.slice(j, j + 3) !== q) j += 1;
      blank(i, Math.min(j + 3, n));
      i = j + 3;
      continue;
    }
    // Single/double/template string literal.
    if (c === '"' || c === "'" || (!isPy && c === '`')) {
      let j = i + 1;
      while (j < n && text[j] !== c) {
        if (text[j] === '\\') j += 1; // skip escaped char
        j += 1;
      }
      blank(i, Math.min(j + 1, n));
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

function checkPbt(root, allFiles) {
  for (const file of allFiles) {
    const name = file.split(sep).at(-1) ?? '';
    const isTs = /\.test\.tsx?$/.test(name);
    const isPy = /^test_.*\.py$/.test(name);
    if (!isTs && !isPy) continue;
    const raw = readFileSync(file, 'utf8');
    // Scan code only: prose in comments and string/docstring literals cannot
    // trip the override patterns (WS-PBT is about test code, not documentation).
    const text = blankCommentsAndStrings(raw, isPy);
    const path = rel(root, file);
    const seen = new Set();
    for (const pattern of isTs ? TS_OVERRIDES : PY_OVERRIDES) {
      for (const match of text.matchAll(pattern)) {
        const label = match[0].includes('numRuns')
          ? 'numRuns'
          : match[0].includes('seed')
            ? 'seed'
            : match[0].trim();
        const line = lineOf(text, match.index);
        const key = `${String(line)}:${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        fail(
          'WS-PBT',
          `${path}:${String(line)}`,
          `property run-count/seed override '${label}' is not allowed`,
          '7.10',
        );
      }
    }
  }
}

// ---------- WS-REGION ----------

function checkRegion(root) {
  for (const sub of ['infrastructure/cdk/bin', 'infrastructure/cdk/lib']) {
    for (const file of walkFiles(join(root, sub))) {
      // Test fixtures need a concrete region to build stacks; Req 11.4 governs
      // deployable source, so only `*.test.ts` files are exempt.
      if (file.endsWith('.test.ts')) continue;
      const text = readFileSync(file, 'utf8');
      const index = text.indexOf('us-west-2');
      if (index !== -1) {
        fail(
          'WS-REGION',
          `${rel(root, file)}:${String(lineOf(text, index))}`,
          "literal 'us-west-2' found; read the region from CDK context or the environment",
          '11.4',
        );
      }
    }
  }
}

// ---------- main ----------

async function main() {
  const root = repoRoot();
  let ts;
  try {
    ts = (await import('typescript')).default;
  } catch {
    throw new InternalError("cannot load 'typescript'; run pnpm install");
  }
  const allFiles = walkFiles(root);
  const dirs = workspaceDirs(root, allFiles);
  checkManifests(root, dirs);
  checkTsconfigs(ts, root, dirs, allFiles);
  checkPbt(root, allFiles);
  checkRegion(root);
}

try {
  await main();
} catch (error) {
  const message =
    error instanceof InternalError ? error.message : 'unexpected failure while checking';
  process.stderr.write(`internal error: ${message}\n`);
  process.exit(2);
}

for (const line of failures) process.stdout.write(`${line}\n`);
process.exit(failures.length > 0 ? 1 : 0);
