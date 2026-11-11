import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BlobStore, MetaStore } from './app/ports.js';
import { createHandler } from './handler.js';
import { CONTEXT, eventFor, SUBS, World } from './testing/world.js';
import { worldCaseArbitrary } from './testing/world-arbitraries.js';

const PROJECT = 'prj-00000000000000000000000001';
const TIMINGS = ['never', 'beforeRequest', 'afterStep5', 'afterS3Write'] as const;

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 42: A deleting project gets no comparison
  it('Property 42: A deleting project gets no comparison (Validates: Requirements 1.6, 6.3, 6.4)', async () => {
    await fc.assert(
      fc.asyncProperty(
        worldCaseArbitrary(),
        fc.constantFrom(...TIMINGS),
        fc.boolean(),
        async ({ snaps }, timing, duplicate) => {
          const [baseline, ...candidates] = snaps;
          if (baseline === undefined) throw new Error('no baseline');
          const w = new World();
          w.seedProject(PROJECT);
          for (const s of snaps) w.seedSnapshot(s);
          let fired = false;
          const fire = (): void => {
            if (!fired) {
              fired = true;
              w.meta.setDeleting(PROJECT);
            }
          };
          const meta: MetaStore = {
            get: (t, k, o) => {
              // The first run-item read happens right after step 5.
              if (timing === 'afterStep5' && t === 'simulations') fire();
              return w.meta.get(t, k, o);
            },
            putPointerIfProjectActive: (i, p) => w.meta.putPointerIfProjectActive(i, p),
            queryGsi1: (t, q) => w.meta.queryGsi1(t, q),
          };
          const blobs: BlobStore = {
            get: (k) => w.blobs.get(k),
            putIfAbsent: async (k, b, m) => {
              const out = await w.blobs.putIfAbsent(k, b, m);
              if (timing === 'afterS3Write') fire();
              return out;
            },
            deleteWritten: (k) => w.blobs.deleteWritten(k),
          };
          if (timing === 'beforeRequest') fire();
          const h = createHandler({ ...w.ports(), meta, blobs });
          const event = eventFor('POST /comparisons', {
            sub: SUBS.admin,
            groups: ['simtj-admin'],
            body: {
              projectId: PROJECT,
              baselineRunId: baseline.run.runId,
              comparisonRunIds: candidates.map((c) => c.run.runId),
            },
          });
          const responses = await Promise.all(
            (duplicate ? [event, event] : [event]).map((e) => h(e, CONTEXT)),
          );
          const pointers = (
            JSON.parse(w.meta.snapshot()) as { projects: [string, Record<string, unknown>][] }
          ).projects
            .filter(([k]) => k.startsWith('COMPARISON#'))
            .map(([, v]) => v);
          const objects = (JSON.parse(w.blobs.snapshot()) as [string, string][]).filter(([k]) =>
            k.includes('/comparisons/'),
          );
          if (timing === 'never') {
            expect(responses.every((r) => r.statusCode === 200 || r.statusCode === 201)).toBe(true);
            expect(responses.filter((r) => r.statusCode === 201)).toHaveLength(1);
            expect(pointers).toHaveLength(1);
            expect(pointers[0]?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${PROJECT}`);
            expect(objects).toHaveLength(1);
            return;
          }
          // No stranded object: an object survives only when a pointer references it.
          expect(objects.length).toBe(pointers.length);
          for (const r of responses) {
            if (r.statusCode === 404) {
              expect((JSON.parse(r.body) as { message: string }).message).toBe('Not found.');
            } else {
              // A success is possible only when a duplicate's pointer was written first.
              expect([200, 201]).toContain(r.statusCode);
              expect(duplicate).toBe(true);
              expect(pointers.length).toBe(1);
            }
          }
          if (!duplicate || timing === 'beforeRequest' || timing === 'afterStep5') {
            // Deleting was set before any pointer transaction of this request.
            if (!duplicate || timing === 'beforeRequest') {
              expect(responses.every((r) => r.statusCode === 404)).toBe(true);
              expect(pointers).toHaveLength(0);
              expect(objects).toHaveLength(0);
            }
          }
        },
      ),
    );
  });

  it('example: a project that starts deleting after the S3 write gets 404 and the object is removed', async () => {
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
    const blobs: BlobStore = {
      get: (k) => w.blobs.get(k),
      putIfAbsent: async (k, b, m) => {
        const out = await w.blobs.putIfAbsent(k, b, m);
        w.meta.setDeleting(PROJECT);
        return out;
      },
      deleteWritten: (k) => w.blobs.deleteWritten(k),
    };
    const res = await createHandler({ ...w.ports(), blobs })(
      eventFor('POST /comparisons', {
        sub: SUBS.admin,
        groups: ['simtj-admin'],
        body: {
          projectId: PROJECT,
          baselineRunId: snaps[0]?.run.runId,
          comparisonRunIds: [snaps[1]?.run.runId],
        },
      }),
      CONTEXT,
    );
    expect(res.statusCode).toBe(404);
    expect(w.blobs.deleteLog).toHaveLength(1);
  });
});
