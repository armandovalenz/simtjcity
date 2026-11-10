// Writes fixtures/publish-parity.json: the TypeScript publish decision (ok, code, topic, payload
// bytes) for every committed RunEvent contract fixture plus 200 documents from a fixed-seed
// @simtj/contracts/testing corpus. Python replays the same inputs (Property 20, requirement 8.9).
//
// The seed below is a generator constant, not a property-test parameter.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CONTRACT_FIXTURES_DIR,
  resultManifestArbitrary,
  runEventArbitrary,
  runMetricsArbitrary,
  trajectoryChunkArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { preparePublish } from '../src/publisher/prepare.js';

export const PARITY_TARGET = { env: 'dev', projectId: 'prj-parity' } as const;
export const PARITY_CORRELATION_ID = '99999999-9999-4999-8999-999999999999';
const CORPUS_SEED = 20_261_101;

export interface ParityCase {
  source: string;
  input: unknown;
  ok: boolean;
  code: string | null;
  topic: string | null;
  payloadBase64: string | null;
}

function listJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(full));
    else if (entry.name.endsWith('.json') && !entry.name.endsWith('.expected.json')) out.push(full);
  }
  return out.sort();
}

function mutate(doc: Record<string, unknown>, how: number): Record<string, unknown> {
  const copy = { ...doc };
  switch (how % 4) {
    case 0:
      delete copy['eventId'];
      break;
    case 1:
      copy['sequence'] = -1;
      break;
    case 2:
      copy['type'] = 'run.unknown';
      break;
    default:
      copy['extra'] = 1;
  }
  return copy;
}

function decide(source: string, input: unknown): ParityCase {
  const p = preparePublish(input, PARITY_TARGET, () => PARITY_CORRELATION_ID);
  return p.ok
    ? {
        source,
        input,
        ok: true,
        code: null,
        topic: p.topic,
        payloadBase64: Buffer.from(p.payload).toString('base64'),
      }
    : { source, input, ok: false, code: p.error.code, topic: null, payloadBase64: null };
}

export function buildParityCases(): ParityCase[] {
  const cases: ParityCase[] = [];
  for (const kind of ['valid', 'invalid'] as const) {
    const dir = join(CONTRACT_FIXTURES_DIR, kind, 'run-event');
    for (const file of listJson(dir)) {
      const rel = `${kind}/run-event/${file.slice(dir.length + 1)}`;
      cases.push(decide(`fixture:${rel}`, JSON.parse(readFileSync(file, 'utf8'))));
    }
  }
  const sample = <T>(arb: fc.Arbitrary<T>, n: number, offset: number): T[] =>
    fc.sample(arb, { numRuns: n, seed: CORPUS_SEED + offset });
  sample(runEventArbitrary, 120, 0).forEach((doc, i) => {
    cases.push(decide(`corpus:valid:${String(i)}`, doc));
  });
  sample(runEventArbitrary, 40, 1).forEach((doc, i) => {
    cases.push(decide(`corpus:mutated:${String(i)}`, mutate(doc, i)));
  });
  const foreign: unknown[] = [
    ...sample(trajectoryChunkArbitrary, 14, 2),
    ...sample(resultManifestArbitrary, 13, 3),
    ...sample(runMetricsArbitrary, 13, 4),
  ];
  foreign.forEach((doc, i) => {
    cases.push(decide(`corpus:foreign:${String(i)}`, doc));
  });
  return cases;
}

export const PARITY_FIXTURE_PATH = new URL('../fixtures/publish-parity.json', import.meta.url);

export function renderParityFile(): string {
  return `${JSON.stringify(
    { target: PARITY_TARGET, correlationId: PARITY_CORRELATION_ID, cases: buildParityCases() },
    null,
    1,
  )}\n`;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(PARITY_FIXTURE_PATH, renderParityFile());
  console.log(`wrote ${PARITY_FIXTURE_PATH.pathname}`);
}
