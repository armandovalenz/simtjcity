import { comparisonResultKey, sha256Hex } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createComparison } from './app/create-comparison.js';
import { pointerKey } from './app/pointer.js';
import { createHandler } from './handler.js';
import { CONTEXT, eventFor, SUBS, World } from './testing/world.js';
import { worldCaseArbitrary } from './testing/world-arbitraries.js';

const PROJECT = 'prj-00000000000000000000000001';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 20: Retries complete a half-written comparison
  it('Property 20: Retries complete a half-written comparison (Validates: Requirements 6.6, 6.7)', async () => {
    await fc.assert(
      fc.asyncProperty(
        worldCaseArbitrary(),
        fc.constantFrom('pointerFault', 'objectWithoutPointer'),
        async ({ snaps }, fault) => {
          const [baseline, ...candidates] = snaps;
          if (baseline === undefined) throw new Error('no baseline');
          const request = {
            projectId: PROJECT,
            baselineRunId: baseline.run.runId,
            comparisonRunIds: candidates.map((c) => c.run.runId),
          };
          const w = new World();
          w.seedProject(PROJECT);
          for (const s of snaps) w.seedSnapshot(s);
          if (fault === 'objectWithoutPointer') {
            // Another request wrote the object and never wrote the pointer.
            const prior = new World();
            prior.seedProject(PROJECT);
            for (const s of snaps) prior.seedSnapshot(s);
            const made = await createComparison(
              { meta: prior.meta, blobs: prior.blobs, clock: prior.clock },
              {
                caller: { sub: SUBS.scenarioAdmin, role: 'simtj-admin' },
                correlationId: '00000000-0000-4000-8000-0000000000c9',
                request,
              },
            );
            if (!('body' in made)) throw new Error('setup failed');
            const key = comparisonResultKey({
              projectId: PROJECT,
              comparisonId: made.body.comparisonId,
            });
            const bytes = await prior.blobs.get(key);
            if (bytes === null) throw new Error('setup stored nothing');
            w.blobs.seed(key, bytes);
          } else {
            w.meta.failNext('putPointerIfProjectActive');
          }
          const h = createHandler(w.ports());
          const send = () =>
            h(
              eventFor('POST /comparisons', {
                sub: SUBS.admin,
                groups: ['simtj-admin'],
                body: request,
              }),
              CONTEXT,
            );
          const first = await send();
          if (fault === 'pointerFault') {
            expect(first.statusCode).toBe(503);
            const env = JSON.parse(first.body) as { code: string; retryable: boolean };
            expect(env).toMatchObject({ code: 'SERVICE_UNAVAILABLE', retryable: true });
          } else {
            // The pointer is completed from the existing object.
            expect(first.statusCode).toBe(201);
          }
          const retry = await send();
          expect([200, 201]).toContain(retry.statusCode);
          const body = JSON.parse(retry.body) as { comparisonId: string };
          const key = comparisonResultKey({ projectId: PROJECT, comparisonId: body.comparisonId });
          const stored = await w.blobs.get(key);
          if (stored === null) throw new Error('object missing');
          // The retry returns the stored object, and exactly one object exists for the id.
          expect(JSON.parse(new TextDecoder().decode(stored))).toEqual(body);
          const objects = (JSON.parse(w.blobs.snapshot()) as [string, string][]).filter(([k]) =>
            k.includes('/comparisons/'),
          );
          expect(objects).toHaveLength(1);
          const pointer = await w.meta.get('projects', pointerKey(body.comparisonId));
          expect(pointer?.['resultChecksum']).toBe(`sha256:${sha256Hex(stored)}`);
        },
      ),
    );
  });

  it('example: an S3 write fault before the object exists is 503 and a retry creates it once', async () => {
    const { buildWorldSnapshots, NO_WORLD_DIFF } = await import('./testing/world-arbitraries.js');
    const draw = {
      meanTravelTimeSeconds: 1,
      meanWaitingTimeSeconds: 1,
      totalDelaySeconds: 1,
      throughputVehicles: 1,
      meanStopCount: 1,
    };
    const snaps = buildWorldSnapshots([NO_WORLD_DIFF], [draw, draw]);
    const w = new World();
    w.seedProject(PROJECT);
    for (const s of snaps) w.seedSnapshot(s);
    w.blobs.failNext('putIfAbsent');
    const h = createHandler(w.ports());
    const event = eventFor('POST /comparisons', {
      sub: SUBS.admin,
      groups: ['simtj-admin'],
      body: {
        projectId: PROJECT,
        baselineRunId: snaps[0]?.run.runId,
        comparisonRunIds: [snaps[1]?.run.runId],
      },
    });
    expect((await h(event, CONTEXT)).statusCode).toBe(503);
    expect((await h(event, CONTEXT)).statusCode).toBe(201);
  });
});
