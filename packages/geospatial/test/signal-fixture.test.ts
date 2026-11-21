// X-03: the committed baseline run fixture with signal states (fixtures/zona-rio/run-baseline).
// Read-only consumer. Checks the manifest, every chunk, the checksums and the SUMO excerpt.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseContract, type ResultManifest, type SignalStateChunk } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../src/fixtures.js';
const DIR = join(ZONA_RIO_FIXTURE_DIR, 'run-baseline');
const read = (name: string): Buffer => readFileSync(join(DIR, name));
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(read('manifest.json').toString('utf8')) as ResultManifest;
const signalKeys = manifest.signalStateKeys ?? [];
const ranges = manifest.signalStateChunks ?? [];
const checksums = manifest.artifactChecksums;
const chunkNames = signalKeys.map((key) => key.split('/').pop() as string);
const chunks = chunkNames.map(
  (name) => JSON.parse(gunzipSync(read(name)).toString('utf8')) as unknown,
);
/** The state at time t: the last change with change.t <= t, else initial (SignalStateChunk rule). */
function stateAt(chunk: SignalStateChunk, tlsId: string, t: number): string {
  const signal = chunk.signals.find((s) => s.tlsId === tlsId);
  if (!signal) throw new Error(`tls ${tlsId} not in chunk ${String(chunk.chunkIndex)}`);
  let state = signal.initial;
  for (const change of signal.changes) if (change.t <= t) state = change.state;
  return state;
}
describe('run-baseline fixture (X-03): manifest', () => {
  it('passes parseContract as a ResultManifest and carries the signal fields', () => {
    const parsed = parseContract('ResultManifest', manifest);
    expect(parsed.ok, JSON.stringify(parsed.ok ? [] : parsed.issues)).toBe(true);
    expect(manifest.status).toBe('SUCCEEDED');
    expect(manifest.labels).toEqual(['SIMULATED', 'SYNTHETIC_DEMAND']);
    expect(manifest.seed).toBe(42);
    expect(manifest.durationSeconds).toBe(3600);
    expect(manifest.sumoVersion).toBe('1.28.0');
    expect(manifest.inputSummary?.signalizedJunctionCount).toBe(40);
    expect(manifest.signalStateKeys).toHaveLength(6);
    expect(manifest.signalStateChunks).toEqual(
      [0, 1, 2, 3, 4, 5].map((k) => ({
        chunkIndex: k + 1,
        startSeconds: k * 600,
        endSeconds: (k + 1) * 600,
      })),
    );
  });
  it('rejects the manifest when a signal key loses its chunk range entry', () => {
    const broken = { ...manifest, signalStateChunks: ranges.slice(1) };
    expect(parseContract('ResultManifest', broken).ok).toBe(false);
  });
});
describe('run-baseline fixture (X-03): signal chunks', () => {
  it.each(chunkNames.map((name, i) => [name, i] as const))(
    '%s passes parseContract as a SignalStateChunk and matches the manifest',
    (_name, i) => {
      const parsed = parseContract('SignalStateChunk', chunks[i]);
      expect(parsed.ok, JSON.stringify(parsed.ok ? [] : parsed.issues)).toBe(true);
      const chunk = chunks[i] as SignalStateChunk;
      const range = ranges[i] as (typeof ranges)[number];
      expect(chunk.chunkIndex).toBe(range.chunkIndex);
      expect(chunk.endSeconds).toBe(range.endSeconds);
      expect(chunk.runId).toBe(manifest.runId);
      expect(chunk.networkRevisionId).toBe(manifest.networkRevisionId);
      expect(chunk.signals).toHaveLength(40);
    },
  );
  it('manifest artifactChecksums equal the SHA-256 of each committed chunk', () => {
    for (const [i, key] of signalKeys.entries()) {
      const entry = checksums.find((a) => a.s3Key === key);
      expect(entry, key).toBeDefined();
      expect(entry?.checksum).toBe(`sha256:${sha256(read(chunkNames[i] as string))}`);
    }
  });
  it('every tlsId is a tlLogic of the reference network, and all 40 are covered', () => {
    // tlsId is SUMO's traffic-light id. Joined or clustered lights have ids that are not
    // junction ids, so `network-id-index.json` signalizedJunctionIds cannot be used for this check.
    const net = gunzipSync(
      readFileSync(join(ZONA_RIO_FIXTURE_DIR, 'reference', 'network.net.xml.gz')),
    ).toString('utf8');
    const tlLogicIds = new Set([...net.matchAll(/<tlLogic id="([^"]+)"/g)].map((m) => m[1]));
    const chunkIds = new Set((chunks[0] as SignalStateChunk).signals.map((s) => s.tlsId));
    expect(tlLogicIds.size).toBe(manifest.inputSummary?.signalizedJunctionCount);
    expect(chunkIds).toEqual(tlLogicIds);
  });
});
describe('run-baseline fixture (X-03): SUMO tls-states excerpt', () => {
  const rows = [
    ...read('tls-states.excerpt.xml')
      .toString('utf8')
      .matchAll(/<tlsState time="([0-9.]+)" id="([^"]+)" [^>]*state="([^"]+)"\/>/g),
  ].map((m) => ({ t: Number(m[1]), id: m[2] as string, state: m[3] as string }));
  it('holds 3 traffic lights, one row per second, 0 to 600 s', () => {
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    expect(rows).toHaveLength(3 * 601);
    expect(Math.max(...rows.map((r) => r.t))).toBe(600);
  });
  it('chunk 1 replays to exactly the excerpt state at every row', () => {
    const chunk = chunks[0] as SignalStateChunk;
    let mismatches = 0;
    for (const row of rows) if (stateAt(chunk, row.id, row.t) !== row.state) mismatches += 1;
    expect(mismatches).toBe(0);
  });
});
