import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { accessCaseArbitrary, expectedStatus, runAccessCase } from './testing/access-cases.js';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 7: Denied requests change nothing and read no run output
  it('Property 7: Denied requests change nothing and read no run output (Validates: Requirements 15.2, 1.1)', async () => {
    let denied = 0;
    await fc.assert(
      fc.asyncProperty(accessCaseArbitrary, async (c) => {
        const status = expectedStatus(c);
        if (status !== 403 && status !== 404) return;
        denied += 1;
        const r = await runAccessCase(c);
        expect([403, 404]).toContain(r.status);
        expect(r.world.meta.snapshot()).toBe(r.metaBefore);
        expect(r.world.blobs.snapshot()).toBe(r.blobsBefore);
        // No `get` of any run output key (anything under a run) and no write at all.
        expect(r.world.blobs.getLog.filter((k) => k.includes('/runs/'))).toEqual([]);
        expect(r.world.blobs.getLog).toEqual([]);
        expect(r.world.blobs.putLog).toEqual([]);
      }),
    );
    expect(denied).toBeGreaterThan(0);
  });

  it('example: a denied POST reads no run output and writes nothing', async () => {
    const r = await runAccessCase({
      role: 'simtj-player',
      member: true,
      project: 'exists',
      pointer: false,
      endpoint: 'POST /comparisons',
    });
    expect(r.status).toBe(403);
    expect(r.world.blobs.getLog).toEqual([]);
  });
});
