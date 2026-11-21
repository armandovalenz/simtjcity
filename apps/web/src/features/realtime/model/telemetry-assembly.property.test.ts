// Part assembly (ADR-013, DC-45). Parts of one sample take consecutive sequences and share
// `simTimeSeconds`; the assembled sample must not depend on delivery order.
import type { TelemetrySample, TelemetryVehicle } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { foldTelemetryPart, type AssemblyInput, type AssemblyOutput } from './telemetry-assembly';

const EMPTY: AssemblyInput = {
  publishedSequence: null,
  published: null,
  assembly: null,
  partialSamples: 0,
};
const veh = (id: string): TelemetryVehicle => ({
  vehicleId: id,
  position: [-117, 32],
  speedMps: 1,
  headingDeg: 0,
});
interface Part {
  sequence: number;
  sample: TelemetrySample;
}
/** One sample of `counts.length` parts; part i carries `counts[i]` unique vehicles. */
function partsOf(simTime: number, firstSeq: number, counts: number[], tag: string): Part[] {
  return counts.map((c, i) => ({
    sequence: firstSeq + i,
    sample: {
      simTimeSeconds: simTime,
      part: i + 1,
      partCount: counts.length,
      vehicles: Array.from({ length: c }, (_, k) => veh(tag + '-' + String(i) + '-' + String(k))),
    },
  }));
}
const feed = (
  parts: Part[],
  from: AssemblyInput = EMPTY,
): { out: AssemblyOutput; flushes: number } => {
  let cur: AssemblyInput = from;
  let out: AssemblyOutput = { ...from, accepted: false, partialFlushed: false };
  let flushes = 0;
  for (const p of parts) {
    out = foldTelemetryPart(cur, p);
    if (out.partialFlushed) flushes += 1;
    cur = out;
  }
  return { out, flushes };
};
const countsArb = fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 8 });

describe('Feature: realtime-mqtt telemetry part assembly', () => {
  it('Property: any delivery order of one sample assembles the same complete sample', () => {
    fc.assert(
      fc.property(
        countsArb,
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 5000 }),
        fc.nat(),
        (counts, firstSeq, simTime, shuffleSeed) => {
          const parts = partsOf(simTime, firstSeq, counts, 'a');
          const inOrder = feed(parts).out;
          const shuffled = [...parts]
            .map((p, i) => ({ p, k: (i * 7919 + shuffleSeed) % 104729 }))
            .sort((x, y) => x.k - y.k)
            .map((x) => x.p);
          const got = feed(shuffled).out;
          expect(got.assembly).toBeNull();
          expect(got.published?.part).toBe(counts.length);
          expect(got.published?.partCount).toBe(counts.length);
          expect(got.published?.vehicles).toEqual(inOrder.published?.vehicles);
          expect(got.published?.vehicles.length).toBe(counts.reduce((a, b) => a + b, 0));
          expect(got.publishedSequence).toBe(firstSeq + counts.length - 1);
          expect(got.partialSamples).toBe(0);
        },
      ),
    );
  });

  it('Property: an early next sample publishes the incomplete one and counts it', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 2, maxLength: 8 }),
        fc.nat(),
        (counts, cut) => {
          const got = 1 + (cut % (counts.length - 1)); // 1..n-1 parts of A arrive
          const a = partsOf(10, 100, counts, 'a').slice(0, got);
          const b = partsOf(12, 200, [1, 1], 'b');
          const { out, flushes } = feed([...a, b[0] as Part]);
          expect(flushes).toBe(1);
          expect(out.partialSamples).toBe(1);
          expect(out.published?.simTimeSeconds).toBe(10);
          expect(out.published?.part).toBe(got);
          expect(out.published?.partCount).toBe(counts.length);
          expect(out.published?.vehicles.length).toBe(
            counts.slice(0, got).reduce((x, y) => x + y, 0),
          );
          expect(out.assembly?.simTimeSeconds).toBe(12);
          // B then completes normally and replaces the partial one.
          const done = feed([b[1] as Part], out).out;
          expect(done.published?.simTimeSeconds).toBe(12);
          expect(done.published?.part).toBe(2);
          expect(done.partialSamples).toBe(1);
        },
      ),
    );
  });

  it('Property: stale parts (published sequence or older time) never change the state', () => {
    fc.assert(
      fc.property(countsArb, (counts) => {
        const a = partsOf(10, 100, counts, 'a');
        const done = feed(a).out;
        for (const p of a) {
          const again = foldTelemetryPart(done, p);
          expect(again.accepted).toBe(false);
          expect(again.published).toBe(done.published);
          expect(again.assembly).toBe(done.assembly);
        }
        const older = partsOf(5, 500, [1], 'o')[0] as Part;
        expect(foldTelemetryPart(done, older).accepted).toBe(false);
      }),
    );
  });

  it('a duplicate part inside an open assembly is ignored', () => {
    const [p1] = partsOf(10, 1, [2, 2], 'a') as [Part, Part];
    const once = foldTelemetryPart(EMPTY, p1);
    expect(foldTelemetryPart(once, p1).accepted).toBe(false);
  });

  it('a single-part sample completes immediately', () => {
    const out = foldTelemetryPart(EMPTY, partsOf(3, 7, [4], 'a')[0] as Part);
    expect(out.published?.vehicles).toHaveLength(4);
    expect(out.publishedSequence).toBe(7);
    expect(out.assembly).toBeNull();
  });
});
