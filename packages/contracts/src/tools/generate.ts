// Generation pipeline entry point, run as `node dist/tools/generate.js [--check] [--out <dir>]`
// (Requirements 16.1, 16.2, 16.4–16.6; design "Generation pipeline and drift check",
// "Build and drift check failures").
//
// Steps, in this fixed order:
//   1. JSON Schema            (json-schema.ts)
//   2. Python constants       (python-constants.ts)
//   3. bound fixtures         (bound-fixtures.ts)
//   4. TS parity artifacts    (parity.ts) -> `fixtures/parity/ts/*.jsonl.gz`
//   5. Pydantic models        `uv run --frozen datamodel-codegen` on `_bundle.schema.json`
//   6. formatting             `uv run --frozen ruff format` on the generated Python files
//   7. Python parity          `uv run --frozen python -m simtj_contracts.tools.gen_parity`
//                             and `…dump_constants` -> `fixtures/parity/py/*`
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
import { generateTsParityArtifacts, type BinaryFile } from './parity.js';
import { DRIFT_HINT, INSTALL_GROUPS, diffTrees, listGroupFiles } from './check-generated.js';
import { assertDiscriminatorsKept } from './discriminator-guard.js';
import { assertNoUnconstrainedStr } from './str-guard.js';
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

function writeFiles(root: string, files: readonly (GeneratedFile | BinaryFile)[]): void {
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
  const models = readFileSync(join(staging, PYTHON_MODELS_FILE), 'utf8');
  // R-02: fail rather than ship plain unions if the generator drops the discriminator.
  assertDiscriminatorsKept(readFileSync(join(staging, BUNDLE_FILE), 'utf8'), models);
  // DC-24: pydantic-core accepts an unpaired surrogate only in an unconstrained `str`.
  assertNoUnconstrainedStr(models);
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

/**
 * Python parity artifacts (task 16.2): the gzipped corpora and `constants.json`
 * written by the two Python tool modules, spawned through
 * `uv run --frozen python -m simtj_contracts.tools.<name> --out <staging>`
 * after the Pydantic models exist. Each module writes under
 * `<staging>/fixtures/parity/py/`. A failure exits 1 with the module's last
 * stderr line and the artifact group, leaving the committed artifacts untouched
 * (the staging tree is installed only when every step succeeds).
 */
function generatePythonParityArtifacts(staging: string): void {
  const modules: readonly [string, string][] = [
    ['gen_parity', 'simtj_contracts.tools.gen_parity'],
    ['dump_constants', 'simtj_contracts.tools.dump_constants'],
  ];
  for (const [label, module] of modules) {
    const args = ['run', '--frozen', 'python', '-m', module, '--out', staging];
    const result = runUv(args, PYTHON_PROJECT_DIR);
    if (result.status !== 0) {
      throw new GenerationError('GEN-PYPARITY', [
        `GEN-PYPARITY ${label} failed: ${lastLine(result.stderr)}`,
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
  // TS parity artifacts (binary, gzipped): written after the bound fixtures and
  // before the Pydantic models (design "Generation pipeline", task 16.1).
  const parityFiles = generateTsParityArtifacts();
  writeFiles(staging, [...files, ...parityFiles]);
  checkEnvironment();
  generatePydanticModels(staging);
  const pythonFiles = [
    ...files
      .map((f) => f.path)
      .filter((p) => p.startsWith(`${PYTHON_GENERATED_DIR}/`) && p.endsWith('.py')),
    PYTHON_MODELS_FILE,
  ];
  formatPython(staging, pythonFiles);
  // Python parity artifacts: spawned after the Pydantic models (design
  // "Generation pipeline", task 16.2).
  generatePythonParityArtifacts(staging);
}

/** Makes every installed group under `out` equal to the staging tree. */
function install(staging: string, out: string): void {
  for (const group of INSTALL_GROUPS) {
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
