// D-15 hardening: the pre-write manifest read must not abort a reserved zone set creation when the
// role lacks s3:ListBucket (S3 answers 403 for an absent key), and a failure that is not a
// DomainError logs a sanitized cause. In-memory ports; the 403 is an injected, labeled fake.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AxisAlignedBox, type FeatureIndex, type NetworkIdIndex } from '@simtj/contracts';
import { ZONA_RIO_FIXTURE_DIR } from '@simtj/geospatial/fixtures';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AREA,
  PROJECT,
  defaultItems,
  seedReadyArea,
} from '../../test/support/default-demand-world.js';
import { harness, type Harness } from '../../test/support/harness.js';
import type { Blob } from '../ports/blob.js';
import { startDefaultDemand } from './default-demand.js';

const CORRELATION = '22222222-2222-4222-8222-222222222222';
const fixtureJson = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(ZONA_RIO_FIXTURE_DIR, ...parts), 'utf8')) as unknown;

async function world(h: Harness): Promise<void> {
  const featureIndex = fixtureJson('reference', 'feature-index.json') as FeatureIndex;
  await seedReadyArea(h, {
    boundary: fixtureJson('boundary.geojson') as AxisAlignedBox,
    networkRevisionId: featureIndex.networkRevisionId,
    featureIndex,
    networkIdIndex: fixtureJson('reference', 'network-id-index.json') as NetworkIdIndex,
  });
}

/** What the AWS SDK throws for a GetObject on an absent key without s3:ListBucket. */
function sdkError(name: string, status: number): Error {
  return Object.assign(new Error('Access Denied arn:aws:s3:::secret-bucket/secret'), {
    name,
    $fault: 'client',
    $metadata: { httpStatusCode: status },
  });
}

/**
 * A Blob that behaves like S3 without s3:ListBucket: `get` of an absent zone set manifest throws
 * `error` (403 instead of 404), while an existing object reads normally.
 */
function manifestReadFails(blob: Blob, error: Error): Blob {
  return new Proxy(blob, {
    get(target, property, receiver): unknown {
      if (property === 'get') {
        return async (key: string) => {
          const found = await target.get(key);
          if (found === null && key.includes('manifest') && key.includes('zone')) throw error;
          return found;
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const run = (h: Harness, blob: Blob) =>
  startDefaultDemand(
    { ...h.deps, blob, logger: h.logger },
    { projectId: PROJECT, areaId: AREA, correlationId: CORRELATION },
  );

describe('reserved zone set with a 403 on the manifest read (D-15)', () => {
  it('REGRESSION: AccessDenied/403 on the manifest key does not abort creation', async () => {
    const h = harness();
    await world(h);
    const result = await run(h, manifestReadFails(h.ports.blob, sdkError('AccessDenied', 403)));
    expect(result.defaultDemand.status).toBe('BUILDING');
    expect(defaultItems(h, 'ZONESET#')).toHaveLength(1);
  });

  it('a retry after a crash that left the manifest adopts it: one zone set, same createdAt', async () => {
    const h = harness();
    await world(h);
    const denied = manifestReadFails(h.ports.blob, sdkError('AccessDenied', 403));
    const first = await run(h, denied);
    expect(first.defaultDemand.status).toBe('BUILDING');
    const [pointer] = defaultItems(h, 'ZONESET#');
    // Simulate the crash: the manifest and objects exist, the pointer and the claim do not.
    await h.ports.db.delete({ PK: pointer?.['PK'] as string, SK: pointer?.['SK'] as string });
    const { studyAreaKey } = await import('../store/items.js');
    await h.ports.db.update(studyAreaKey(PROJECT, AREA), {
      set: {
        defaultDemand: {
          status: 'FAILED',
          assumptionsVersion: first.defaultDemand.assumptionsVersion,
          failure: { code: 'SERVICE_UNAVAILABLE', retryable: true },
        },
      },
    });
    h.ports.clock.advanceMs(60_000);
    const retry = await run(h, denied);
    expect(retry.defaultDemand.status).toBe('BUILDING');
    const [again] = defaultItems(h, 'ZONESET#');
    expect(again?.['createdAt']).toBe(pointer?.['createdAt']);
    expect(again?.['manifestChecksum']).toBe(pointer?.['manifestChecksum']);
  });

  it('a read failure that is not an access denial still fails the job and is not masked', async () => {
    const h = harness();
    await world(h);
    const result = await run(h, manifestReadFails(h.ports.blob, sdkError('InternalError', 500)));
    expect(result.defaultDemand).toMatchObject({ status: 'FAILED' });
    expect(defaultItems(h, 'ZONESET#')).toHaveLength(0);
  });

  it('PROPERTY: any denial name with status 403 is tolerated, any other status fails the job', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('AccessDenied', 'AccessDeniedException', 'Forbidden'),
        fc.constantFrom(403, 500, 503, 400),
        async (name, status) => {
          const h = harness();
          await world(h);
          const result = await run(h, manifestReadFails(h.ports.blob, sdkError(name, status)));
          const tolerated = status === 403 || name.startsWith('AccessDenied');
          expect(result.defaultDemand.status).toBe(tolerated ? 'BUILDING' : 'FAILED');
        },
      ),
      { numRuns: 24 },
    );
  });
});

describe('failure log diagnostics (D-15)', () => {
  // A 403 on the feature index read happens before createZoneSet, so it fails the job.
  const failingFeatureIndex = (blob: Blob, error: Error): Blob =>
    new Proxy(blob, {
      get(target, property, receiver): unknown {
        if (property === 'get') {
          return (key: string) =>
            key.includes('feature-index') ||
            key.includes('feature_index') ||
            key.includes('featureIndex')
              ? Promise.reject(error)
              : target.get(key);
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  it('logs errorName and httpStatusCode next to errorCode, with no message or stack', async () => {
    const h = harness();
    await world(h);
    const result = await run(h, failingFeatureIndex(h.ports.blob, sdkError('AccessDenied', 403)));
    expect(result.defaultDemand.failure?.code).toBe('INTERNAL_ERROR');
    const line = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l['message'] === 'default_demand.job' && l['outcome'] === 'FAILED');
    expect(line).toMatchObject({
      errorCode: 'INTERNAL_ERROR',
      errorName: 'AccessDenied',
      httpStatusCode: 403,
      failureCategory: 'DEPENDENCY_ACCESS_DENIED',
    });
    const raw = JSON.stringify(line);
    expect(raw).not.toContain('secret-bucket');
    expect(raw).not.toContain('arn:aws');
    // The stored machine-readable contract is unchanged.
    expect(Object.keys(result.defaultDemand.failure ?? {}).sort()).toEqual(['code', 'retryable']);
  });

  it('a DomainError failure carries no cause fields', async () => {
    const h = harness();
    await world(h);
    const { JobStartFailed } = await import('../ports/services.js');
    const jobs = { start: () => Promise.reject(new JobStartFailed('boom')) };
    const result = await startDefaultDemand(
      { ...h.deps, jobs, logger: h.logger },
      { projectId: PROJECT, areaId: AREA, correlationId: CORRELATION },
    );
    expect(result.defaultDemand.failure?.code).toBe('SERVICE_UNAVAILABLE');
    const failed = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['outcome'] === 'FAILED');
    expect(failed).toHaveLength(1);
    for (const l of failed) {
      expect(l).not.toHaveProperty('errorName');
      expect(l).not.toHaveProperty('failureCategory');
    }
  });
});
