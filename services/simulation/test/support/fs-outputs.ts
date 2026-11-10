// Reads run inputs and outputs that the Python runner wrote to a directory in the S3 key
// layout (Local_Runner_Mode, task 19.4) and builds the TypeScript-side view of that run.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseContract, type Run, type RunInputManifest } from '@simtj/contracts';
import type { ObjectReader } from '../../src/finalize/verify.js';

/** Every file under `<dir>/projects/`, keyed by its S3 key. */
export function loadKeyTree(dir: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(dir, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path)));
    }
  };
  walk(join(dir, 'projects'));
  return files;
}

export function fsReader(files: ReadonlyMap<string, Uint8Array>): ObjectReader {
  return { get: (key) => Promise.resolve(files.get(key) ?? null) };
}

export interface LocalRunInfo {
  readonly runId: string;
  readonly projectId: string;
  readonly correlationId: string;
  readonly runInputManifestKey: string;
  readonly outputPrefix: string;
  readonly maxRuntimeSeconds: number;
}

/** `local-run.json` as `cli.py build-inputs` writes it (`maxRuntimeSeconds` is a string there). */
export function readLocalRun(dir: string): LocalRunInfo {
  const raw = JSON.parse(readFileSync(join(dir, 'local-run.json'), 'utf8')) as Record<
    string,
    string
  >;
  return {
    runId: raw['runId'] as string,
    projectId: raw['projectId'] as string,
    correlationId: raw['correlationId'] as string,
    runInputManifestKey: raw['runInputManifestKey'] as string,
    outputPrefix: raw['outputPrefix'] as string,
    maxRuntimeSeconds: Number(raw['maxRuntimeSeconds']),
  };
}

export function readRunInput(
  files: ReadonlyMap<string, Uint8Array>,
  key: string,
): RunInputManifest {
  const bytes = files.get(key);
  if (bytes === undefined) throw new Error('run-input.json is missing from the key tree');
  const parsed = parseContract('RunInputManifest', JSON.parse(new TextDecoder().decode(bytes)));
  if (!parsed.ok) throw new Error('run-input.json is not a RunInputManifest');
  return parsed.value;
}

/** `resultManifestChecksum` recorded by the runner in `run-item.json`. */
export function readManifestChecksum(dir: string): string | null {
  const item = JSON.parse(readFileSync(join(dir, 'run-item.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const checksum = item['resultManifestChecksum'];
  return typeof checksum === 'string' ? checksum : null;
}

/** The Run item the lifecycle would hold for a run described by `input`, in `status`. */
export function runOfInput(input: RunInputManifest, status: Run['status'] = 'FINALIZING'): Run {
  const parsed = parseContract('Run', {
    schemaVersion: '1.0.0',
    runId: input.runId,
    projectId: input.projectId,
    scenarioId: input.scenarioId,
    scenarioVersionId: input.scenarioVersionId,
    networkRevisionId: input.networkRevisionId,
    demandRevisionId: input.demandRevisionId,
    seed: input.seed,
    durationSeconds: input.durationSeconds,
    status,
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: input.correlationId,
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    ...(status === 'FAILED'
      ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } }
      : {}),
  });
  if (!parsed.ok) throw new Error('could not build a Run from the run input manifest');
  return parsed.value;
}
