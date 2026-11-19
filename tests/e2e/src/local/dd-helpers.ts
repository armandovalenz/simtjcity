// Helpers for the default-demand spec. Kept out of the spec file because the spec lint forbids
// `setTimeout` (E2E_LINT_WAIT): bounded waiting lives here, on `node:timers/promises`.
import { setTimeout as sleep } from 'node:timers/promises';
import { sha256Hex } from '@simtj/contracts';
import type { APIRequestContext } from '@playwright/test';
import type { DefaultDemandStack } from './default-demand-stack.js';
import { s3Request } from './s3-lite.js';

/** Zona Río sub-boxes inside the committed fixture boundary (about 0.6 km2 and 0.0 km2). */
export const BOX_INSIDE_ZONA_RIO: readonly (readonly [number, number])[] = [
  [-117.022, 32.522],
  [-117.012, 32.522],
  [-117.012, 32.528],
  [-117.022, 32.528],
  [-117.022, 32.522],
];
/**
 * A box inside the fixture boundary whose ring has no road within the 15 m Gateway_Tolerance (found by
 * searching 20,000 boxes against fixtures/zona-rio/reference/feature-index.json; 205 qualified). The network
 * still prepares to READY because the 300 m buffer keeps the margin network, but the default zone set has
 * no gateway and no edge inside: see FINDINGS.md F-6.
 */
export const BOX_WITHOUT_ROADS: readonly (readonly [number, number])[] = [
  [-117.01999, 32.52635],
  [-117.01819, 32.52635],
  [-117.01819, 32.52848],
  [-117.01999, 32.52848],
  [-117.01999, 32.52635],
];
export const boxPolygon = (
  b: readonly (readonly [number, number])[],
): { type: 'Polygon'; coordinates: number[][][] } => ({
  type: 'Polygon',
  coordinates: [b.map((p) => [p[0], p[1]])],
});

export interface StateSample {
  readonly area: string;
  readonly defaultDemand: string | null;
}
/**
 * Resolves when no Step Functions execution is running (including executions started by those),
 * sampling the study area every `everyMs` so the PENDING -> BUILDING -> READY transitions are
 * observed rather than assumed. Rejects with `E2E_BOUND_EXCEEDED` after `boundMs`.
 */
export async function waitForChain(
  dd: DefaultDemandStack,
  api: APIRequestContext,
  path: string,
  boundMs: number,
  everyMs = 150,
): Promise<StateSample[]> {
  const samples: StateSample[] = [];
  const state = { finished: false };
  const done = dd.sfn.idle().then(() => {
    state.finished = true;
  });
  const poll = (async (): Promise<void> => {
    while (!state.finished) {
      const r = await api.get(path);
      if (r.ok()) {
        const a = (await r.json()) as { status: string; defaultDemand?: { status: string } };
        const s: StateSample = { area: a.status, defaultDemand: a.defaultDemand?.status ?? null };
        const last = samples[samples.length - 1];
        if (last?.area !== s.area || last.defaultDemand !== s.defaultDemand) samples.push(s);
      }
      await sleep(everyMs);
    }
  })();
  const bound = sleep(boundMs).then(() => {
    throw new Error('E2E_BOUND_EXCEEDED: the Step Functions chain did not go idle');
  });
  await Promise.race([Promise.all([done, poll]), bound]);
  // One final read after the last execution ended.
  const r = await api.get(path);
  const a = (await r.json()) as { status: string; defaultDemand?: { status: string } };
  const s: StateSample = { area: a.status, defaultDemand: a.defaultDemand?.status ?? null };
  const last = samples[samples.length - 1];
  if (last?.area !== s.area || last.defaultDemand !== s.defaultDemand) samples.push(s);
  return samples;
}

export async function s3Bytes(dd: DefaultDemandStack, key: string): Promise<Buffer | null> {
  const r = await s3Request(
    dd.stack.minioEndpoint,
    dd.region,
    'GET',
    `/${dd.artifactBucket}/${key}`,
  );
  return r.status === 200 ? r.bytes : null;
}
export async function s3Json(dd: DefaultDemandStack, key: string): Promise<unknown> {
  const b = await s3Bytes(dd, key);
  if (b === null) throw new Error(`E2E_ARTIFACT_MISSING: ${key}`);
  return JSON.parse(b.toString('utf8')) as unknown;
}

export interface ManifestArtifact {
  readonly role: string;
  readonly s3Key: string;
  readonly checksum: string;
  readonly bytes: number;
}
export interface ArtifactProblem {
  readonly role: string;
  readonly problem: 'MISSING' | 'CHECKSUM' | 'SIZE';
}
/** Every artifact a manifest lists must exist in the bucket with the listed size and sha256. */
export async function verifyArtifacts(
  dd: DefaultDemandStack,
  artifacts: readonly ManifestArtifact[],
): Promise<ArtifactProblem[]> {
  const problems: ArtifactProblem[] = [];
  for (const a of artifacts) {
    const bytes = await s3Bytes(dd, a.s3Key);
    if (bytes === null) problems.push({ role: a.role, problem: 'MISSING' });
    else if (`sha256:${sha256Hex(new Uint8Array(bytes))}` !== a.checksum)
      problems.push({ role: a.role, problem: 'CHECKSUM' });
    else if (bytes.length !== a.bytes) problems.push({ role: a.role, problem: 'SIZE' });
  }
  return problems;
}
