// Edge metrics loader (Requirement 5, X-02): checksum, contract and network revision gates.
// The document is the real edge-metrics.json of the regenerated baseline-real run.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../../../shared/logging/types';
import { createRecordingLogger } from '../../../shared/logging/testing';
import type { RunResultsView } from '../chunks/types';
import { loadEdgeMetrics } from './edge-metrics';

const RUN_DIR = join(
  process.cwd(),
  '../../services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs',
);
const REAL = readFileSync(join(RUN_DIR, 'edge-metrics.json'));
const MANIFEST = JSON.parse(readFileSync(join(RUN_DIR, 'manifest.json'), 'utf8')) as Record<
  string,
  unknown
>;
const KEY = MANIFEST['edgeMetricsKey'] as string;
const URL = 'https://fixture.invalid/edge-metrics.json?X-Amz-Signature=secret';
const RUN = { runId: 'run-local-42-d6864ce0', networkRevisionId: 'net-fixture-zona-rio-v1' };
const sha = (b: Uint8Array): string => `sha256:${createHash('sha256').update(b).digest('hex')}`;

/** A view whose manifest checksums `bytes` for the edge metrics key (or omits the key). */
function viewFor(bytes: Uint8Array, over: { key?: string | null; url?: boolean } = {}) {
  const key = over.key === undefined ? KEY : over.key;
  const manifest: Record<string, unknown> = {
    ...MANIFEST,
    artifactChecksums: (
      MANIFEST['artifactChecksums'] as Array<{ s3Key: string; checksum: string }>
    ).map((a) => (a.s3Key === KEY ? { ...a, checksum: sha(bytes) } : a)),
  };
  if (key === null) delete manifest['edgeMetricsKey'];
  return {
    run: {},
    manifest,
    urls: over.url === false ? [] : [{ s3Key: KEY, url: URL, expiresAt: '2099-01-01T00:00:00Z' }],
  } as unknown as RunResultsView;
}

const serve =
  (body: Uint8Array, status = 200): typeof fetch =>
  () =>
    Promise.resolve(new Response(body.slice().buffer, { status }));

function run(
  view: RunResultsView,
  fetchFn: typeof fetch,
  networkRevisionId = RUN.networkRevisionId,
) {
  const logger = createRecordingLogger();
  const outcome = loadEdgeMetrics(
    view,
    { runId: RUN.runId, networkRevisionId },
    { fetchFn, logger, correlationId: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b' },
  );
  return { outcome, entries: logger.entries as LogEntry[] };
}

const events = (entries: LogEntry[]): string[] => entries.map((e) => e.event);

describe('loadEdgeMetrics', () => {
  it('validates the real baseline document: 645 edges, checksum from the manifest', async () => {
    const r = run(viewFor(REAL), serve(REAL));
    const outcome = await r.outcome;
    expect(outcome.status).toBe('ready');
    if (outcome.status === 'ready') {
      expect(outcome.metrics.items).toHaveLength(645);
      expect(outcome.metrics.networkRevisionId).toBe(RUN.networkRevisionId);
    }
    expect(r.entries).toEqual([]);
  });

  it('is absent, without a log entry, when the manifest has no edgeMetricsKey', async () => {
    const r = run(viewFor(REAL, { key: null }), serve(REAL));
    expect(await r.outcome).toEqual({ status: 'absent' });
    expect(r.entries).toEqual([]);
  });

  it('is unavailable when the key has no presigned URL', async () => {
    const r = run(viewFor(REAL, { url: false }), serve(REAL));
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'no-url' });
    expect(events(r.entries)).toEqual(['PLAYBACK_EDGE_METRICS_UNAVAILABLE']);
  });

  it('is unavailable on a checksum failure (a flipped byte), logging PLAYBACK_CHECKSUM_MISMATCH', async () => {
    const flipped = new Uint8Array(REAL);
    flipped[20] = (flipped[20] ?? 0) ^ 1;
    const r = run(viewFor(REAL), serve(flipped));
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'checksum' });
    expect(events(r.entries)).toEqual(['PLAYBACK_CHECKSUM_MISMATCH']);
  });

  it('is unavailable when the document is for another network revision, even with a valid checksum', async () => {
    const other = new TextEncoder().encode(
      REAL.toString('utf8').replace('net-fixture-zona-rio-v1', 'net-other-v1'),
    );
    const r = run(viewFor(other), serve(other));
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'network-revision' });
    expect(events(r.entries)).toEqual(['PLAYBACK_EDGE_METRICS_UNAVAILABLE']);
  });

  it('is unavailable when the run is on another network revision than the document', async () => {
    const r = run(viewFor(REAL), serve(REAL), 'net-run-elsewhere-v1');
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'network-revision' });
  });

  it.each([
    [
      'an out-of-range occupancy',
      (d: { items: Array<Record<string, number>> }) => {
        (d.items[0] as Record<string, number>)['occupancyPercent'] = 150;
      },
    ],
    [
      'a duplicated edge id',
      (d: { items: Array<Record<string, unknown>> }) => {
        (d.items[1] as Record<string, unknown>)['edgeId'] = (d.items[0] as Record<string, unknown>)[
          'edgeId'
        ];
      },
    ],
    [
      'an unknown field',
      (d: { items: Array<Record<string, unknown>> }) => {
        (d.items[0] as Record<string, unknown>)['extra'] = 1;
      },
    ],
  ])('rejects %s with a valid checksum as invalid', async (_name, mutate) => {
    const doc = JSON.parse(REAL.toString('utf8')) as never;
    mutate(doc);
    const bytes = new TextEncoder().encode(JSON.stringify(doc));
    const r = run(viewFor(bytes), serve(bytes));
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'invalid' });
  });

  it('rejects text that is not JSON as invalid', async () => {
    const bytes = new TextEncoder().encode('not json');
    const r = run(viewFor(bytes), serve(bytes));
    expect(await r.outcome).toEqual({ status: 'unavailable', reason: 'invalid' });
  });

  it('is unavailable on an HTTP error or a network failure, with the status logged', async () => {
    const http = run(viewFor(REAL), serve(new Uint8Array(), 403));
    expect(await http.outcome).toEqual({ status: 'unavailable', reason: 'fetch' });
    expect(http.entries[0]).toMatchObject({
      event: 'PLAYBACK_EDGE_METRICS_UNAVAILABLE',
      httpStatus: 403,
    });
    const down = run(viewFor(REAL), () => Promise.reject(new TypeError('offline')));
    expect(await down.outcome).toEqual({ status: 'unavailable', reason: 'fetch' });
  });

  it('never puts the presigned URL in a log entry', async () => {
    const r = run(viewFor(REAL), serve(new Uint8Array(), 500));
    await r.outcome;
    expect(JSON.stringify(r.entries)).not.toContain('X-Amz-Signature');
  });
});
