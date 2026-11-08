import {
  networkBoundaryKey,
  networkManifestKey,
  runMetricsKey,
  scenarioInterventionsKey,
  zoneSetGeojsonKey,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryBlob, MemoryDb, TestClock } from '../adapters/memory/index.js';
import { createCapturingLogger } from '../log/logger.js';
import { scenarioVersionKey, studyAreaKey, zoneSetPointerKey } from '../store/items.js';
import { sweep } from './orphan-sweeper.js';

const P = 'prj-01aaaa';
const HOUR = 3_600_000;

function world(pageSize = 1000) {
  const clock = new TestClock();
  const blob = new MemoryBlob({ clock, listPageSize: pageSize });
  const db = new MemoryDb({ clock });
  const logger = createCapturingLogger();
  return { clock, blob, db, logger, deps: { clock, blob, db, logger } };
}
const put = (blob: MemoryBlob, key: string) =>
  blob.putImmutable(key, new Uint8Array([1]), 'application/json');

describe('orphan-sweeper handler', () => {
  it('deletes only old unreferenced swept objects and logs key and age', async () => {
    const w = world();
    const orphanNet = networkManifestKey({
      projectId: P,
      areaId: 'area-1',
      networkRevisionId: 'net-1',
    });
    const keptNet = networkManifestKey({
      projectId: P,
      areaId: 'area-2',
      networkRevisionId: 'net-2',
    });
    const boundary = networkBoundaryKey({
      projectId: P,
      areaId: 'area-3',
      networkRevisionId: 'net-3',
    });
    const zone = zoneSetGeojsonKey({
      projectId: P,
      areaId: 'area-2',
      zoneSetRevisionId: 'zones-1',
    });
    const version = scenarioInterventionsKey({
      projectId: P,
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
    });
    const run = runMetricsKey({ projectId: P, runId: 'run-1' });
    for (const k of [orphanNet, keptNet, boundary, zone, version, run, 'projects/weird'])
      await put(w.blob, k);
    await w.db.put({
      ...studyAreaKey(P, 'area-2'),
      status: 'READY',
      networkRevisionId: 'net-2',
      boundaryS3Key: 'x',
    });
    await w.db.put({ ...studyAreaKey(P, 'area-3'), status: 'FAILED', boundaryS3Key: boundary });
    w.clock.advanceMs(25 * HOUR);
    const young = networkManifestKey({
      projectId: P,
      areaId: 'area-9',
      networkRevisionId: 'net-9',
    });
    await put(w.blob, young);

    const summary = await sweep(w.deps);
    expect(summary).toMatchObject({ deleted: 3, truncated: false, unparsed: 1 });
    expect(w.blob.currentKeys().sort()).toEqual(
      [boundary, keptNet, young, run, 'projects/weird'].sort(),
    );
    const log = w.logger.lines.join('\n');
    expect(log).toContain('"outcome":"DELETED"');
    expect(log).toContain('"ageHours":25');
  });

  it('pages through the listing', async () => {
    const w = world(2);
    for (let i = 1; i <= 5; i += 1) {
      await put(
        w.blob,
        networkManifestKey({
          projectId: P,
          areaId: `area-${String(i)}`,
          networkRevisionId: 'net-1',
        }),
      );
    }
    w.clock.advanceMs(30 * HOUR);
    expect((await sweep(w.deps)).deleted).toBe(5);
  });

  it('stops cleanly with truncated when the budget is spent', async () => {
    const w = world();
    for (let i = 1; i <= 3; i += 1) {
      await put(
        w.blob,
        networkManifestKey({
          projectId: P,
          areaId: `area-${String(i)}`,
          networkRevisionId: 'net-1',
        }),
      );
    }
    w.clock.advanceMs(30 * HOUR);
    const summary = await sweep(w.deps, { getRemainingTimeInMillis: () => 30_000 });
    expect(summary.truncated).toBe(true);
    expect(summary.deleted).toBe(0);
    expect(w.logger.lines.join('\n')).toContain('"outcome":"TRUNCATED"');
  });

  it('keeps a zone set and a version that have items, and deletes nothing when a lookup fails', async () => {
    const w = world();
    const zone = zoneSetGeojsonKey({
      projectId: P,
      areaId: 'area-2',
      zoneSetRevisionId: 'zones-1',
    });
    const version = scenarioInterventionsKey({
      projectId: P,
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
    });
    await put(w.blob, zone);
    await put(w.blob, version);
    await w.db.put({ ...zoneSetPointerKey(P, 'zones-1') });
    await w.db.put({ ...scenarioVersionKey('scn-1', 'v000001') });
    w.clock.advanceMs(30 * HOUR);
    expect((await sweep(w.deps)).deleted).toBe(0);

    const failingDb = Object.create(w.db) as MemoryDb;
    failingDb.get = () => Promise.reject(new Error('boom'));
    const failing = Object.assign({}, w.deps, { db: failingDb });
    const summary = await sweep(failing);
    expect(summary).toMatchObject({ deleted: 0, errors: 2 });
    expect(w.blob.currentKeys()).toHaveLength(2);
  });
});
