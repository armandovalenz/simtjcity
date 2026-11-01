#!/usr/bin/env node
// Phantom-dependency check for the TS_Workspace, run by `pnpm typecheck` (Requirement 3.6).
// Check ID: IMP-PHANTOM (3.6). A bare import in a TS_Package must name a package declared in
// that package's own package.json, a Node built-in, or the package itself. Root devDependencies
// resolve by walking up to /node_modules, so tsc alone cannot catch them.
// Exit 0: no failure. Exit 1: at least one failure. Exit 2: internal error.
// Prints only paths, rule IDs, offending package names and criterion numbers; never file contents.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

/** Directories never walked when discovering workspace packages. */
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

const DECLARING_FIELDS = Object.freeze(['dependencies', 'devDependencies', 'peerDependencies']);

const BUILTINS = new Set(builtinModules);

class InternalError extends Error {}

const failures = [];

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

/** Every package.json under `dir`, skipping SKIP_DIRS, as absolute paths. */
function findManifests(dir) {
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
      } else if (entry.isFile() && entry.name === 'package.json') {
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

/** TS_Package directories: contain package.json and tsconfig.json, match the workspace globs. */
function tsPackageDirs(root) {
  const globs = readWorkspaceGlobs(root);
  const include = globs.filter((g) => !g.startsWith('!')).map(globToRegExp);
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => globToRegExp(g.slice(1)));
  return findManifests(root)
    .map((f) => rel(root, dirname(f)))
    .filter((d) => d !== '' && include.some((r) => r.test(d)) && !exclude.some((r) => r.test(d)))
    .filter((d) => existsSync(join(root, d, 'tsconfig.json')))
    .sort();
}

/** Reduces a bare specifier to its package name, or undefined for relative/absolute paths. */
function packageNameOf(specifier) {
  if (specifier === '' || specifier.startsWith('.') || isAbsolute(specifier)) return undefined;
  if (specifier.startsWith('#')) return undefined; // package.json "imports" subpath
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : undefined;
  return parts[0];
}

function isBuiltin(name) {
  return name.startsWith('node:') || BUILTINS.has(name);
}

/** Absolute paths of the .ts/.tsx files the package tsconfig.json includes. */
function includedFiles(ts, root, dir) {
  const configFile = join(root, dir, 'tsconfig.json');
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error || config === undefined) {
    throw new InternalError(`cannot parse ${dir}/tsconfig.json`);
  }
  const parsed = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    dirname(configFile),
    undefined,
    configFile,
  );
  return parsed.fileNames.filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f));
}

function checkPackage(ts, root, dir) {
  const manifestPath = `${dir}/package.json`;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, manifestPath), 'utf8'));
  } catch {
    throw new InternalError(`cannot parse ${manifestPath}`);
  }
  const declared = new Set();
  for (const field of DECLARING_FIELDS) {
    for (const name of Object.keys(manifest[field] ?? {})) declared.add(name);
  }
  if (typeof manifest.name === 'string') declared.add(manifest.name);

  for (const file of includedFiles(ts, root, dir)) {
    const info = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    const specifiers = [...info.importedFiles, ...info.typeReferenceDirectives].map(
      (ref) => ref.fileName,
    );
    const reported = new Set();
    for (const specifier of specifiers) {
      const name = packageNameOf(specifier);
      if (name === undefined || isBuiltin(name) || declared.has(name) || reported.has(name)) {
        continue;
      }
      reported.add(name);
      failures.push(
        `IMP-PHANTOM ${rel(root, file)}: imports '${name}' which is not declared in ${manifestPath} (Requirement 3.6)`,
      );
    }
  }
}

async function main() {
  const root = repoRoot();
  let ts;
  try {
    ts = (await import('typescript')).default;
  } catch {
    throw new InternalError("cannot load 'typescript'; run pnpm install");
  }
  const dirs = tsPackageDirs(root);
  if (dirs.length === 0) throw new InternalError('no TS_Package with a tsconfig.json found');
  for (const dir of dirs) checkPackage(ts, root, dir);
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
