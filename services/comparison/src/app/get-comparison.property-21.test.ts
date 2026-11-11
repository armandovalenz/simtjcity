import { canonicalJson, comparisonResultKey } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RunSnapshot } from '../engine/snapshots.js';
import { checksumOf } from '../eligibility/run-artifacts.js';
import { SUBS, World } from '../testing/world.js';
import {
  buildWorldSnapshots,
  NO_WORLD_DIFF,
  worldCaseArbitrary,
} from '../testing/world-arbitraries.js';
import { createComparison } from './create-comparison.js';
import { checkStoredResult, getComparison } from './get-comparison.js';
import { parsePointer, pointerKey, type ComparisonPointerItem } from './pointer.js';

const PROJECT = 'prj-00000000000000000000000001';
const CID = '00000000-0000-4000-8000-0000000000c1';
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

async function stored(snaps: {
  snaps: RunSnapshot[];
}): Promise<{ bytes: Uint8Array; pointer: ComparisonPointerItem }> {
  const w = new World();
  w.seedProject(PROJECT);
  for (const s of snaps.snaps) w.seedSnapshot(s);
  const [baseline, ...candidates] = snaps.snaps;
  if (baseline === undefined) throw new Error('no baseline');
  const out = await createComparison(
    { meta: w.meta, blobs: w.blobs, clock: w.clock },
    {
      caller: { sub: SUBS.admin, role: 'simtj-admin' },
      correlationId: '00000000-0000-4000-8000-0000000000c1',
      request: {
        projectId: PROJECT,
        baselineRunId: baseline.run.runId,
        comparisonRunIds: candidates.map((c) => c.run.runId),
      },
    },
  );
  if (!('body' in out)) throw new Error('create failed');
  const item = await w.meta.get('projects', pointerKey(out.body.comparisonId));
  const bytes = await w.blobs.get(
    comparisonResultKey({ projectId: PROJECT, comparisonId: out.body.comparisonId }),
  );
  if (item === null || bytes === null) throw new Error('nothing stored');
  return { bytes, pointer: parsePointer(item) };
}

const mutationArbitrary = fc.constantFrom(
  'none',
  'flip',
  'truncate',
  'contract',
  'otherComparisonId',
  'otherProjectId',
  'missing',
);

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 21: Stored results are returned only when intact
  it('Property 21: Stored results are returned only when intact (Validates: Requirements 6.9, 6.11)', async () => {
    await fc.assert(
      fc.asyncProperty(
        worldCaseArbitrary(),
        mutationArbitrary,
        fc.nat(),
        async (world, mutation, at) => {
          const { bytes, pointer } = await stored(world);
          let b: Uint8Array | null = bytes;
          let p = pointer;
          let expected: string | null = null;
          if (mutation === 'flip') {
            b = new Uint8Array(bytes);
            const i = at % b.length;
            b[i] = (b[i] ?? 0) ^ 0x01;
            expected = 'CHECKSUM';
          } else if (mutation === 'truncate') {
            b = bytes.slice(0, at % bytes.length);
            expected = 'CHECKSUM';
          } else if (mutation === 'contract') {
            const doc = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
            b = enc(canonicalJson({ ...doc, unexpected: 1 }));
            p = { ...pointer, resultChecksum: checksumOf(b) };
            expected = 'CONTRACT';
          } else if (mutation === 'otherComparisonId') {
            p = { ...pointer, comparisonId: `cmp-${'0'.repeat(26)}` };
            expected = 'IDENTITY';
          } else if (mutation === 'otherProjectId') {
            p = { ...pointer, projectId: 'prj-00000000000000000000000002' };
            expected = 'IDENTITY';
          } else if (mutation === 'missing') {
            b = null;
            expected = 'MISSING';
          }
          const checked = checkStoredResult({ bytes: b, pointer: p });
          if (expected === null) {
            expect(checked.ok).toBe(true);
            if (checked.ok)
              expect(canonicalJson(checked.result)).toBe(new TextDecoder().decode(bytes));
            return;
          }
          expect(checked).toEqual({ ok: false, failedCheck: expected });
          // getComparison answers 500 with no result field in the body.
          const w = new World();
          if (b !== null) w.blobs.seed(p.resultS3Key, b);
          const out = await getComparison(
            { blobs: w.blobs },
            { pointer: p, correlationId: '00000000-0000-4000-8000-0000000000c1' },
          );
          expect(out.status).toBe(500);
          if (!('envelope' in out)) throw new Error('expected an envelope');
          const text = JSON.stringify(out.envelope);
          expect(text).not.toMatch(/deltas|provenance|mismatches|baselineRunId|comparisonRunIds/);
          expect(out.envelope.code).toBe('INTERNAL_ERROR');
          expect(out.log.failureCategory).toBe('COMPARISON_ARTIFACT_INVALID');
        },
      ),
    );
  });

  it('example: an intact result is returned with 200; a missing object is 500 INTERNAL_ERROR', async () => {
    const draw = {
      meanTravelTimeSeconds: 10,
      meanWaitingTimeSeconds: 5,
      totalDelaySeconds: 100,
      throughputVehicles: 50,
      meanStopCount: 2,
    };
    const world = {
      flags: [NO_WORLD_DIFF],
      snaps: buildWorldSnapshots([NO_WORLD_DIFF], [draw, draw]),
    };
    const { bytes, pointer } = await stored(world);
    const w = new World();
    w.blobs.seed(pointer.resultS3Key, bytes);
    const ok = await getComparison({ blobs: w.blobs }, { pointer, correlationId: CID });
    expect(ok.status).toBe(200);
    const missing = await getComparison(
      { blobs: new World().blobs },
      { pointer, correlationId: CID },
    );
    expect(missing.status).toBe(500);
    expect(missing.log.failedCheck).toBe('MISSING');
  });
});
