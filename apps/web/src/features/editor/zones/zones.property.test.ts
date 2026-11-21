// Property tests of the pure zone logic (2d-editor design Correctness Properties 9, 39, 41, 42).
// 100 runs each (testing.md default). No DOM, no network.
import { CreateZoneSetRequestSchema } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chooseActiveZoneSet, type ZoneSetPointerRecord } from './active-zone-set';
import {
  MIN_VERTICES,
  applyVertexOp,
  newZoneId,
  setZoneKind,
  toCreateZoneSetRequest,
  zoneDraftEquals,
  type Position,
  type VertexOp,
  type ZoneDraft,
  type ZoneDraftZone,
} from './zone-draft';

const position = fc
  .tuple(
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => -117 + n / 1_000_000),
    fc.integer({ min: -1_000_000, max: 1_000_000 }).map((n) => 32.5 + n / 1_000_000),
  )
  .map(([a, b]): Position => [a, b]);

/** A convex-ish open ring of distinct points: a square scaled and shifted, so the polygon is valid. */
const ring = fc
  .tuple(position, fc.integer({ min: 1, max: 500 }))
  .map(([c, k]): readonly Position[] => {
    const d = k / 100_000;
    return [
      [c[0] - d, c[1] - d],
      [c[0] + d, c[1] - d],
      [c[0] + d, c[1] + d],
      [c[0] - d, c[1] + d],
    ];
  });

const zoneArb = (i: number): fc.Arbitrary<ZoneDraftZone> =>
  fc
    .record({
      zoneId: fc.constant(`zone-${String(i)}`),
      name: fc.constant(`Place ${String(i)}`),
      kind: fc.constantFrom('INTERNAL' as const, 'SURROUNDING' as const),
      vertices: ring,
      gatewayEdgeIds: fc.uniqueArray(fc.constantFrom('e1', 'e2', 'e3', '-e1'), { maxLength: 4 }),
    })
    .map((z) => (z.kind === 'INTERNAL' ? { ...z, gatewayEdgeIds: [] } : z));

const draftArb: fc.Arbitrary<ZoneDraft> = fc
  .integer({ min: 1, max: 6 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => zoneArb(i))))
  .map((zones) => ({ parentZoneSetRevisionId: null, zones }));

const pointer = (i: number, createdAt: string): ZoneSetPointerRecord => ({
  schemaVersion: '1.0.0',
  projectId: 'prj-x',
  areaId: 'area-x',
  zoneSetRevisionId: `zones-${String(i)}`,
  parentZoneSetRevisionId: null,
  networkRevisionId: 'net-x',
  manifestS3Key: 'k',
  manifestChecksum: `sha256:${'a'.repeat(64)}`,
  status: 'READY',
  createdBy: '11111111-1111-4111-8111-111111111111',
  createdAt,
});

describe('Feature: 2d-editor, zone logic', () => {
  it('Property 39: The Active_Zone_Set follows its precedence. Validates: Requirements 19.1', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom('zones-choice', 'zones-other'), { nil: null }),
        fc.option(fc.constant('zones-version'), { nil: null }),
        fc.uniqueArray(fc.integer({ min: 0, max: 59 }), { maxLength: 8 }),
        (userChoice, versionDemandZoneSet, minutes) => {
          const pointers = minutes.map((m, i) =>
            pointer(i, `2026-10-30T20:${String(m).padStart(2, '0')}:00Z`),
          );
          const got = chooseActiveZoneSet({
            userChoice,
            versionDemandZoneSet,
            readyPointers: pointers,
          });
          if (userChoice !== null) return got === userChoice;
          if (versionDemandZoneSet !== null) return got === versionDemandZoneSet;
          if (pointers.length === 0) return got === null;
          const newest = pointers.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
          return got === newest.zoneSetRevisionId;
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property 41: A Zone_Draft round-trips to the stored zones. Validates: Requirements 20.3', () => {
    fc.assert(
      fc.property(draftArb, (draft) => {
        const request = toCreateZoneSetRequest(draft);
        // The request is a valid contract body and each ring is closed.
        expect(CreateZoneSetRequestSchema.safeParse(request).success).toBe(true);
        const back: ZoneDraft = {
          parentZoneSetRevisionId: request.parentZoneSetRevisionId,
          zones: request.zones.features.map((f) => ({
            zoneId: f.properties.zoneId,
            name: f.properties.name,
            kind: f.properties.kind,
            vertices: (f.geometry.coordinates[0] ?? [])
              .slice(0, -1)
              .map((p): Position => [p[0], p[1]]),
            gatewayEdgeIds: f.properties.gatewayEdgeIds,
          })),
        };
        for (const f of request.zones.features) {
          const r = f.geometry.coordinates[0] ?? [];
          expect(r[0]).toEqual(r.at(-1));
        }
        return zoneDraftEquals(back, draft);
      }),
      { numRuns: 100 },
    );
  });

  it('Property 42: Vertex edits keep a polygon, and internal zones have no gateways. Validates: Requirements 20.7, 20.10', () => {
    const op: fc.Arbitrary<VertexOp> = fc.oneof(
      fc.record({
        kind: fc.constant('add' as const),
        after: fc.integer({ min: -1, max: 6 }),
        at: position,
      }),
      fc.record({ kind: fc.constant('remove' as const), index: fc.integer({ min: -1, max: 6 }) }),
      fc.record({
        kind: fc.constant('move' as const),
        index: fc.integer({ min: -1, max: 6 }),
        to: position,
      }),
      fc.record({
        kind: fc.constantFrom('up' as const, 'down' as const),
        index: fc.integer({ min: -1, max: 6 }),
      }),
    );
    fc.assert(
      fc.property(zoneArb(0), fc.array(op, { maxLength: 12 }), (zone, ops) => {
        let z = zone;
        for (const o of ops) {
          const r = applyVertexOp(z, o);
          if (r.ok) z = r.zone;
          else expect(['MIN_VERTICES', 'OUT_OF_RANGE']).toContain(r.reason);
          expect(z.vertices.length).toBeGreaterThanOrEqual(MIN_VERTICES);
        }
        const internal = setZoneKind(
          { ...z, kind: 'SURROUNDING', gatewayEdgeIds: ['e1'] },
          'INTERNAL',
        );
        return internal.zone.gatewayEdgeIds.length === 0 && internal.gatewaysCleared;
      }),
      { numRuns: 100 },
    );
  });

  it('Property 9: Generated zone IDs are fresh. Validates: Requirements 20.8', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.integer({ min: 0, max: 20 }).map((n) => `zone-${n.toString(16).padStart(8, '0')}`),
          { maxLength: 15 },
        ),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }), {
          minLength: 1,
          maxLength: 5,
        }),
        (taken, randoms) => {
          let i = 0;
          const id = newZoneId(new Set(taken), () => randoms[i++ % randoms.length] ?? 0);
          return !taken.includes(id) && /^[!-.0-~]{1,64}$/.test(id);
        },
      ),
      { numRuns: 100 },
    );
  });
});
