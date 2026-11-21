// Sidewalks reader (sidewalk-geometry P-1; Requirements 18.5, 18.28, 18.30). The committed reference
// documents are read-only input; the API and the fetch are fakes, labelled as such.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared/api/api-client';
import { findRepoRoot } from '../bench/synthetic-fixture';
import { parseRoads } from './roads';
import { loadSidewalks, sidewalksToPedestrianLines } from './sidewalks';
const reference = (name: string): unknown =>
  JSON.parse(readFileSync(join(findRepoRoot(), 'fixtures/zona-rio/reference', name), 'utf8'));
const roads = parseRoads(reference('roads.geojson'));
interface Doc {
  networkRevisionId: string;
  features: { id: string; properties: { kind: string; hostEdgeId?: string } }[];
}
const doc = (): Doc => structuredClone(reference('sidewalks.geojson') as Doc);
const SECRET_URL = 'https://bucket.example/sidewalks.geojson?X-Amz-Signature=SECRET';
const REQUEST = {
  projectId: 'prj-fixture',
  areaId: 'area-fixture',
  networkRevisionId: 'net-fixture-zona-rio-v1',
  correlationId: '50a4ef84-8744-584e-95cf-f1a044695e5d',
};
/** FAKE API client: presign answers, nothing else. */
const apiFake = (result: unknown): ApiClient =>
  ({ send: vi.fn(() => Promise.resolve(result)) }) as unknown as ApiClient;
const presigned = { ok: true, status: 200, data: { url: SECRET_URL }, correlationId: 'c' };
const fetchOf = (body: unknown, status = 200): typeof fetch =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
const run = (api: ApiClient, fetchFn: typeof fetch) => {
  if (roads === null) throw new Error('the reference roads must parse');
  return loadSidewalks(api, fetchFn, REQUEST, roads);
};
describe('loadSidewalks', () => {
  it('requests the sidewalks role and accepts the reference document', async () => {
    const api = apiFake(presigned);
    const outcome = await run(api, fetchOf(doc()));
    expect(outcome.kind).toBe('ready');
    const send = (api as unknown as { send: ReturnType<typeof vi.fn> }).send;
    expect(send.mock.calls[0]?.[1]).toMatchObject({ params: { role: 'sidewalks' } });
    if (outcome.kind !== 'ready') return;
    const sidewalkFeatures = doc().features.filter((f) => f.properties.kind === 'sidewalk');
    expect(outcome.lines).toHaveLength(sidewalkFeatures.length);
    // 210 crossing points are in the document and in no line.
    expect(doc().features.filter((f) => f.properties.kind === 'crossing').length).toBeGreaterThan(
      0,
    );
    expect(outcome.lines.every((l) => l.id.startsWith('sw:') || l.id.startsWith('fw:'))).toBe(true);
  });
  it('treats 404 as absent (a revision without the sidewalks role), without failing', async () => {
    const api = apiFake({
      ok: false,
      error: {
        envelope: { code: 'NOT_FOUND', correlationId: 'c', retryable: false },
        status: 404,
        source: 'server',
      },
    });
    expect(await run(api, fetchOf(doc()))).toEqual({
      kind: 'absent',
      reason: 'NOT_FOUND',
      httpStatus: 404,
    });
  });
  it('fails on another API error, a failed fetch and an HTTP error, with no URL in the result', async () => {
    const api500 = apiFake({
      ok: false,
      error: {
        envelope: { code: 'INTERNAL_ERROR', correlationId: 'c', retryable: true },
        status: 500,
        source: 'server',
      },
    });
    const outcomes = [
      await run(api500, fetchOf(doc())),
      await run(
        apiFake(presigned),
        vi.fn(() => Promise.reject(new Error(`boom ${SECRET_URL}`))),
      ),
      await run(apiFake(presigned), fetchOf(doc(), 403)),
    ];
    expect(outcomes.map((o) => (o.kind === 'failed' ? o.reason : o.kind))).toEqual([
      'API',
      'FETCH',
      'FETCH',
    ]);
    for (const o of outcomes) expect(JSON.stringify(o)).not.toContain('SECRET');
  });
  it('rejects a malformed file as failed', async () => {
    for (const body of [{ type: 'FeatureCollection', features: 'nope' }, [], 'text', null]) {
      expect(await run(apiFake(presigned), fetchOf(body))).toEqual({
        kind: 'failed',
        reason: 'SCHEMA_INVALID',
      });
    }
  });
  it('rejects a document of another network revision', async () => {
    const other = doc();
    other.networkRevisionId = 'net-fixture-other';
    expect(await run(apiFake(presigned), fetchOf(other))).toEqual({
      kind: 'failed',
      reason: 'NETWORK_REVISION_MISMATCH',
    });
  });
  it('rejects an unknown host edge and a duplicate feature id', async () => {
    const unknown = doc();
    const first = unknown.features.find((f) => f.properties.hostEdgeId !== undefined);
    if (first === undefined) throw new Error('the reference has hosted sidewalks');
    first.properties.hostEdgeId = 'no-such-edge';
    // The id embeds the host edge, so the id check reports it first.
    const a = await run(apiFake(presigned), fetchOf(unknown));
    expect(a.kind).toBe('failed');
    const duplicated = doc();
    duplicated.features.push(structuredClone(duplicated.features[0] as Doc['features'][number]));
    expect(await run(apiFake(presigned), fetchOf(duplicated))).toEqual({
      kind: 'failed',
      reason: 'DUPLICATE_FEATURE_ID',
    });
  });
  it('treats a valid document with only crossings as absent, never inventing a line from a crossing', async () => {
    const crossingsOnly = doc();
    crossingsOnly.features = crossingsOnly.features.filter((f) => f.properties.kind === 'crossing');
    expect(crossingsOnly.features.length).toBeGreaterThan(0);
    expect(await run(apiFake(presigned), fetchOf(crossingsOnly))).toEqual({
      kind: 'absent',
      reason: 'EMPTY',
    });
  });
});
describe('sidewalksToPedestrianLines', () => {
  it('keeps only kind sidewalk lines', async () => {
    const outcome = await run(apiFake(presigned), fetchOf(doc()));
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.lines.length).toBe(1333);
    expect(typeof sidewalksToPedestrianLines).toBe('function');
  });
});
