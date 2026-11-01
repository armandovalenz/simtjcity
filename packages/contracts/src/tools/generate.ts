// Generation pipeline entry point, run as `node dist/tools/generate.js [--check] [--out <dir>]`
// (Requirements 16.1, 16.2, 16.4–16.6; design "Generation pipeline and drift check",
// "Build and drift check failures").
//
// Steps, in this fixed order:
//   1. JSON Schema            (json-schema.ts)
//   2. Python constants       (python-constants.ts)
//   3. bound fixtures         (bound-fixtures.ts)
//   4. Pydantic models        `uv run --frozen datamodel-codegen` on `_bundle.schema.json`
//   5. formatting             `uv run --frozen ruff format` on the generated Python files
// Parity steps are added in task 16.
//
// Every run writes into a fresh temporary directory. Files reach the output
// tree (the package root, or `--out <dir>`) only when every step succeeded, and
// stale generated files there are removed, so the output tree holds exactly
// the generated set. `--check` compares the temporary tree with the output
// tree instead, prints one `DRIFT` line per differing file and exits 1.
//
// Exit codes: 0 success, 1 generation failure or drift, 2 argument or
// environment error (`GEN-ENV`: uv missing or `uv.lock` out of date). Messages
// name the command that failed and never print environment values.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBoundFixtures } from './bound-fixtures.js';
import { DRIFT_HINT, GENERATED_GROUPS, diffTrees, listGroupFiles } from './check-generated.js';
import {
  BUNDLE_FILE,
  GenerationError,
  generateJsonSchemas,
  type GeneratedFile,
} from './json-schema.js';
import { PYTHON_GENERATED_DIR, generatePythonConstants } from './python-constants.js';

export const PYTHON_MODELS_FILE = `${PYTHON_GENERATED_DIR}/models.py`;

/** `dist/tools/generate.js` -> package root. */
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Holds `[tool.datamodel-codegen]`; datamodel-codegen reads it from its working directory. */
const PYTHON_PROJECT_DIR = join(PACKAGE_ROOT, 'python');
/** Repository root: the root `pyproject.toml` carries the ruff configuration. */
const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');
const RUFF_CONFIG = join(REPO_ROOT, 'pyproject.toml');

class EnvError extends Error {}

interface Options {
  readonly check: boolean;
  readonly out: string;
}

function parseArgs(args: readonly string[]): Options {
  let check = false;
  let out = PACKAGE_ROOT;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--out') {
      i += 1;
      const dir = args[i];
      if (dir === undefined) {
        process.stderr.write('GEN-ARGS: --out requires a directory\n');
        process.exit(2);
      }
      out = resolve(dir);
    } else {
      process.stderr.write(`GEN-ARGS: unknown argument ${String(arg)}\n`);
      process.exit(2);
    }
  }
  return { check, out };
}

function writeFiles(root: string, files: readonly GeneratedFile[]): void {
  for (const file of files) {
    const target = join(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
}

interface CommandResult {
  readonly status: number;
  readonly stderr: string;
}

/** Runs `uv <args>`; a missing `uv` binary is an environment error. */
function runUv(args: readonly string[], cwd: string): CommandResult {
  const result = spawnSync('uv', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error !== undefined) {
    throw new EnvError(`uv ${args.join(' ')}`);
  }
  return { status: result.status ?? 1, stderr: result.stderr };
}

function lastLine(text: string): string {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.at(-1) ?? '(no output)';
}

/** `uv` is on PATH and `uv.lock` matches the workspace manifests, without network access. */
function checkEnvironment(): void {
  const args = ['lock', '--check', '--offline'];
  if (runUv(args, REPO_ROOT).status !== 0) throw new EnvError(`uv ${args.join(' ')}`);
  const probe = ['run', '--frozen', 'datamodel-codegen', '--version'];
  if (runUv(probe, PYTHON_PROJECT_DIR).status !== 0) throw new EnvError(`uv ${probe.join(' ')}`);
}

function generatePydanticModels(staging: string): void {
  const args = [
    'run',
    '--frozen',
    'datamodel-codegen',
    '--input',
    join(staging, BUNDLE_FILE),
    '--output',
    join(staging, PYTHON_MODELS_FILE),
  ];
  const result = runUv(args, PYTHON_PROJECT_DIR);
  if (result.status !== 0) {
    throw new GenerationError('GEN-PYMODELS', [
      `GEN-PYMODELS datamodel-codegen failed: ${lastLine(result.stderr)}`,
    ]);
  }
  // R-02: the bundle marks discriminated unions with `discriminator`; the pinned
  // generator turns them into `Field(discriminator=...)`. Fail rather than ship
  // plain unions if a generator change stops doing so.
  const bundle = readFileSync(join(staging, BUNDLE_FILE), 'utf8');
  const models = readFileSync(join(staging, PYTHON_MODELS_FILE), 'utf8');
  if (bundle.includes('"discriminator"') && !models.includes('Field(discriminator=')) {
    throw new GenerationError('GEN-PYMODELS', [
      'GEN-PYMODELS datamodel-codegen ignored the discriminator keyword (R-02)',
    ]);
  }
}

/**
 * Sorts imports (ruff rule I001, which the root lint config selects) and then
 * formats, both with the root ruff configuration, so a later repo-wide
 * `ruff check .` and `ruff format .` change nothing. Inside the temporary
 * directory ruff cannot infer that `simtj_contracts` is first-party from the
 * package layout, so it is named explicitly; in the repository ruff infers the
 * same classification.
 */
function formatPython(staging: string, files: readonly string[]): void {
  const paths = files.map((f) => join(staging, f));
  const config = [
    '--config',
    RUFF_CONFIG,
    '--config',
    "lint.isort.known-first-party = ['simtj_contracts']",
  ];
  const steps = [
    ['run', '--frozen', 'ruff', 'check', '--quiet', '--fix', '--select', 'I001', ...config],
    ['run', '--frozen', 'ruff', 'format', '--quiet', ...config],
  ];
  for (const step of steps) {
    const result = runUv([...step, ...paths], REPO_ROOT);
    if (result.status !== 0) {
      throw new GenerationError('GEN-PYMODELS', [
        `GEN-PYMODELS ruff ${String(step[3])} failed: ${lastLine(result.stderr)}`,
      ]);
    }
  }
}

/** Runs every step into `staging`. */
function generateInto(staging: string): void {
  const files = [
    ...generateJsonSchemas(),
    ...generatePythonConstants(),
    ...generateBoundFixtures(),
  ];
  writeFiles(staging, files);
  checkEnvironment();
  generatePydanticModels(staging);
  const pythonFiles = [
    ...files
      .map((f) => f.path)
      .filter((p) => p.startsWith(`${PYTHON_GENERATED_DIR}/`) && p.endsWith('.py')),
    PYTHON_MODELS_FILE,
  ];
  formatPython(staging, pythonFiles);
}

/** Makes every generated group under `out` equal to the staging tree. */
function install(staging: string, out: string): void {
  for (const group of GENERATED_GROUPS) {
    const staged = listGroupFiles(staging, group);
    const keep = new Set(staged);
    for (const path of listGroupFiles(out, group)) {
      if (!keep.has(path)) rmSync(join(out, path));
    }
    for (const path of staged) {
      const content = readFileSync(join(staging, path));
      const target = join(out, path);
      if (existsSync(target) && readFileSync(target).equals(content)) continue;
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
}

function main(): number {
  const options = parseArgs(process.argv.slice(2));
  const staging = mkdtempSync(join(tmpdir(), 'simtj-contracts-gen-'));
  try {
    generateInto(staging);
    if (options.check) {
      const drift = diffTrees(staging, options.out);
      if (drift.length > 0) {
        process.stderr.write(`${drift.join('\n')}\n${DRIFT_HINT}\n`);
        return 1;
      }
      return 0;
    }
    install(staging, options.out);
    return 0;
  } catch (err) {
    if (err instanceof EnvError) {
      process.stderr.write(
        `GEN-ENV: uv unavailable or lockfile out of date\ncommand: ${err.message}\n`,
      );
      return 2;
    }
    if (err instanceof GenerationError) {
      process.stderr.write(`${err.message}\n`);
      return 1;
    }
    throw err;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

process.exitCode = main();
