import { comparisonResultKey } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pointerKey } from './app/pointer.js';
import { createHandler } from './handler.js';
import { fixedSnapshot } from './testing/fixed-snapshots.js';
import { CONTEXT, eventFor, GROUP_OF, SUBS, World } from './testing/world.js';

const PROJECT = 'prj-00000000000000000000000001';
const snaps = [
  fixedSnapshot({ n: 1, scenarioVersionId: 'v000001' }),
  ...[2, 3, 4, 5].map((n) =>
    fixedSnapshot({
      n,
      scenarioVersionId: `v${String(n).padStart(6, '0')}`,
      metrics: { meanTravelTimeSeconds: n },
    }),
  ),
];
const [baseline, ...others] = snaps;
const CALLERS = [
  { sub: SUBS.admin, role: 'simtj-admin' as const },
  { sub: SUBS.scenarioAdmin, role: 'simtj-scenario-admin' as const },
  { sub: SUBS.runner, role: 'simtj-scenario-runner' as const },
];

// A set is a non-empty subset of the four candidates in any order.
const setArbitrary = fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 });

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 5: One stored object and one pointer per comparisonId
  it('Property 5: One stored object and one pointer per comparisonId (Validates: Requirements 6.12, 6.5, 6.14, 6.15, 16.10)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(setArbitrary, { minLength: 1, maxLength: 5 }),
        fc.array(fc.record({ set: fc.nat(), caller: fc.integer({ min: 0, max: 2 }) }), {
          minLength: 1,
          maxLength: 30,
        }),
        fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 30 }),
        async (sets, requests, batchSizes) => {
          if (baseline === undefined) throw new Error('no baseline');
          const w = new World();
          w.seedProject(PROJECT);
          for (const s of snaps) w.seedSnapshot(s);
          for (const c of CALLERS) w.seedMember(PROJECT, c.sub);
          const handler = createHandler(w.ports());
          const sent = requests.map((r) => {
            const set = sets[r.set % sets.length] ?? [0];
            const caller = CALLERS[r.caller] ?? CALLERS[0];
            return {
              key: [...set].sort((a, b) => a - b).join(','),
              caller: caller as (typeof CALLERS)[number],
              event: eventFor('POST /comparisons', {
                sub: caller?.sub,
                groups: [GROUP_OF[caller?.role ?? 'simtj-admin']],
                body: {
                  projectId: PROJECT,
                  baselineRunId: baseline.run.runId,
                  comparisonRunIds: set.map((i) => others[i]?.run.runId),
                },
              }),
            };
          });
          const results: {
            key: string;
            caller: string;
            status: number;
            body: Record<string, unknown>;
          }[] = [];
          let at = 0;
          for (let b = 0; at < sent.length; b += 1) {
            const size = batchSizes[b % batchSizes.length] ?? 1;
            const batch = sent.slice(at, at + size);
            at += size;
            const responses = await Promise.all(batch.map((s) => handler(s.event, CONTEXT)));
            responses.forEach((res, k) => {
              const s = batch[k];
              if (s === undefined) return;
              results.push({
                key: s.key,
                caller: s.caller.sub,
                status: res.statusCode,
                body: JSON.parse(res.body) as Record<string, unknown>,
              });
            });
          }
          const byId = new Map<string, typeof results>();
          for (const r of results) {
            expect([200, 201]).toContain(r.status);
            const id = r.body['comparisonId'] as string;
            byId.set(id, [...(byId.get(id) ?? []), r]);
          }
          // One id per Input_Set.
          expect(byId.size).toBe(new Set(results.map((r) => r.key)).size);
          const objects = w.blobs.putLog.length;
          expect(objects).toBeGreaterThanOrEqual(byId.size);
          for (const [id, rs] of byId) {
            // Same body for every successful response; exactly one 201 (the create).
            for (const r of rs) expect(r.body).toEqual(rs[0]?.body);
            expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
            const winner = rs.find((r) => r.status === 201);
            const pointer = await w.meta.get('projects', pointerKey(id));
            expect(pointer?.['createdBy']).toBe(winner?.caller);
            expect(pointer?.['comparisonKind']).toBe(rs[0]?.body['comparisonKind']);
            expect(pointer?.['comparisonKind']).toBe('STREET_CHANGE');
            expect(w.blobs.has(comparisonResultKey({ projectId: PROJECT, comparisonId: id }))).toBe(
              true,
            );
          }
          // At most one object and one pointer per id: the stores hold exactly byId.size of each.
          const pointers = (
            JSON.parse(w.meta.snapshot()) as { projects: [string, unknown][] }
          ).projects.filter(([k]) => k.startsWith('COMPARISON#'));
          expect(pointers).toHaveLength(byId.size);
          const blobs = (JSON.parse(w.blobs.snapshot()) as [string, string][]).filter(([k]) =>
            k.includes('/comparisons/'),
          );
          expect(blobs).toHaveLength(byId.size);
        },
      ),
    );
  });

  it('example: the same Input_Set in another order and from another caller is the same comparison', async () => {
    if (baseline === undefined) throw new Error('no baseline');
    const w = new World();
    w.seedProject(PROJECT);
    for (const s of snaps) w.seedSnapshot(s);
    const h = createHandler(w.ports());
    const send = (ids: string[], sub: string): ReturnType<typeof h> =>
      h(
        eventFor('POST /comparisons', {
          sub,
          groups: ['simtj-admin'],
          body: { projectId: PROJECT, baselineRunId: baseline.run.runId, comparisonRunIds: ids },
        }),
        CONTEXT,
      );
    const a = others[0]?.run.runId ?? '';
    const b = others[1]?.run.runId ?? '';
    const first = await send([a, b], SUBS.admin);
    const second = await send([b, a], SUBS.scenarioAdmin);
    expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
    expect(JSON.parse(first.body)).toEqual(JSON.parse(second.body));
  });
});
