// Feature: 2d-editor, Properties 39, 41, 42, 9 (zone ids) and 43 over the pure zone modules.
import {
  parseContract,
  type FieldError,
  type Position,
  type ZoneKind,
  type ZoneSet,
  type ZoneSetPointer,
} from '@simtj/contracts';
import fc from 'fast-check';
import { newRouteId } from '@simtj/scenario-engine';
import { describe, expect, it } from 'vitest';
import { chooseActiveZoneSet, newestReadyPointer } from './active-zone-set';
import {
  MIN_VERTICES,
  applyVertexOp,
  distinctVertexCount,
  newZoneId,
  setZoneKind,
  toCreateZoneSetRequest,
  zoneDraftEquals,
  zoneDraftFromZoneSet,
  type VertexOp,
  type ZoneDraftZone,
} from './zone-draft';
import { zoneSetErrorRows } from './zone-errors';

const pad = (n: number, w: number): string => String(n).padStart(w, '0');
const arbTimestamp = fc
  .record({
    day: fc.integer({ min: 1, max: 28 }),
    hour: fc.integer({ min: 0, max: 23 }),
    millis: fc.option(fc.integer({ min: 0, max: 999 }), { nil: null }),
  })
  .map(
    ({ day, hour, millis }) =>
      `2026-10-${pad(day, 2)}T${pad(hour, 2)}:00:00${millis === null ? '' : `.${pad(millis, 3)}`}Z`,
  );

function pointer(id: string, createdAt: string): ZoneSetPointer {
  return {
    schemaVersion: '1.0.0',
    projectId: 'prj-test0001',
    areaId: 'area-test0001',
    zoneSetRevisionId: id,
    parentZoneSetRevisionId: null,
    networkRevisionId: 'net-test0001',
    manifestS3Key: 'k',
    manifestChecksum: `sha256:${'0'.repeat(64)}`,
    status: 'READY',
    createdBy: '11111111-1111-4111-8111-111111111111',
    createdAt,
  };
}

const arbPointers = fc
  .uniqueArray(fc.integer({ min: 1, max: 999 }), { maxLength: 6 })
  .chain((ids) =>
    fc
      .array(arbTimestamp, { minLength: ids.length, maxLength: ids.length })
      .map((times) => ids.map((n, i) => pointer(`zones-${pad(n, 4)}`, times[i] as string))),
  );
const arbChoice = fc.option(fc.constantFrom('zones-0900', 'zones-0901'), { nil: null });

describe('Feature: 2d-editor', () => {
  it('Property 39: the Active_Zone_Set follows its precedence (Validates: Requirements 19.1)', () => {
    fc.assert(
      fc.property(arbChoice, arbChoice, arbPointers, (userChoice, versionDemandZoneSet, ready) => {
        const chosen = chooseActiveZoneSet({
          userChoice,
          versionDemandZoneSet,
          readyPointers: ready,
        });
        if (userChoice !== null) expect(chosen).toBe(userChoice);
        else if (versionDemandZoneSet !== null) expect(chosen).toBe(versionDemandZoneSet);
        else if (ready.length === 0) expect(chosen).toBeNull();
        else {
          const newest = newestReadyPointer(ready);
          expect(chosen).toBe(newest?.zoneSetRevisionId);
          // No other pointer is strictly newer.
          const time = (p: ZoneSetPointer): number => Date.parse(p.createdAt);
          for (const p of ready)
            expect(time(p)).toBeLessThanOrEqual(time(newest as ZoneSetPointer));
        }
      }),
    );
  });
});

// --- Zone sets ---------------------------------------------------------------------------------
const arbVertex: fc.Arbitrary<Position> = fc
  .tuple(
    fc.integer({ min: -1_171_000_000, max: -1_169_000_000 }),
    fc.integer({ min: 325_000_000, max: 326_000_000 }),
  )
  .map(([lon, lat]) => [lon / 1e7, lat / 1e7]);
const arbRing = fc.uniqueArray(arbVertex, {
  minLength: 3,
  maxLength: 8,
  selector: (p) => `${String(p[0])}|${String(p[1])}`,
});
const arbEdgeIds = fc.uniqueArray(fc.stringMatching(/^e-[0-9]{1,4}$/), { maxLength: 4 });

const arbZoneSet: fc.Arbitrary<ZoneSet> = fc
  .uniqueArray(fc.integer({ min: 1, max: 99 }), { minLength: 0, maxLength: 5 })
  .chain((ids) =>
    fc
      .tuple(
        ...ids.map(() =>
          fc.tuple(arbRing, arbEdgeIds, fc.constantFrom<ZoneKind>('INTERNAL', 'SURROUNDING')),
        ),
      )
      .map((zones) => ({
        schemaVersion: '1.0.0',
        zoneSetRevisionId: 'zones-0001',
        networkRevisionId: 'net-test0001',
        type: 'FeatureCollection' as const,
        features: zones.map(([ring, gateways, kind], i) => ({
          type: 'Feature' as const,
          geometry: { type: 'Polygon' as const, coordinates: [[...ring, ring[0] as Position]] },
          properties: {
            zoneId: `zone-${String(ids[i])}`,
            name: `Zone ${String(ids[i])}`,
            kind,
            gatewayEdgeIds: kind === 'INTERNAL' ? [] : gateways,
            sourceEdgeIds: [],
            sinkEdgeIds: [],
          },
        })),
      })),
  );

describe('Feature: 2d-editor', () => {
  it('Property 41: a Zone_Draft round-trips to the stored zones (Validates: Requirements 20.3)', () => {
    fc.assert(
      fc.property(arbZoneSet, (zs) => {
        const draft = zoneDraftFromZoneSet(zs, zs.zoneSetRevisionId);
        const request = toCreateZoneSetRequest(draft);
        expect(request.parentZoneSetRevisionId).toBe(zs.zoneSetRevisionId);
        expect(request.zones.features).toHaveLength(zs.features.length);
        request.zones.features.forEach((feature, i) => {
          const stored = zs.features[i] as ZoneSet['features'][number];
          expect(feature.geometry).toEqual(stored.geometry);
          expect(feature.properties).toEqual({
            zoneId: stored.properties.zoneId,
            name: stored.properties.name,
            kind: stored.properties.kind,
            gatewayEdgeIds: stored.properties.gatewayEdgeIds,
          });
        });
        // The request is one the contract accepts whenever the stored zones were valid.
        expect(parseContract('CreateZoneSetRequest', request).ok).toBe(
          parseContract('ZoneSet', zs).ok,
        );
        // The draft built from the same zone set is equal to itself and to its own rebuild.
        expect(zoneDraftEquals(draft, zoneDraftFromZoneSet(zs, zs.zoneSetRevisionId))).toBe(true);
      }),
    );
  });

  it('Property 42: vertex edits keep a polygon, and internal zones have no gateways (Validates: Requirements 20.7, 20.10)', () => {
    const arbOp: fc.Arbitrary<VertexOp> = fc.oneof(
      fc.record({
        kind: fc.constant('add' as const),
        after: fc.integer({ min: -1, max: 10 }),
        at: arbVertex,
      }),
      fc.record({ kind: fc.constant('remove' as const), index: fc.integer({ min: -1, max: 10 }) }),
      fc.record({
        kind: fc.constant('move' as const),
        index: fc.integer({ min: -1, max: 10 }),
        to: arbVertex,
      }),
      fc.record({
        kind: fc.constantFrom('up' as const, 'down' as const),
        index: fc.integer({ min: -1, max: 10 }),
      }),
    );
    fc.assert(
      fc.property(
        arbRing,
        arbEdgeIds,
        fc.constantFrom<ZoneKind>('INTERNAL', 'SURROUNDING'),
        fc.array(arbOp, { maxLength: 20 }),
        (ring, gateways, kind, ops) => {
          let zone: ZoneDraftZone = {
            zoneId: 'zone-a',
            name: 'A',
            kind,
            vertices: ring,
            gatewayEdgeIds: kind === 'INTERNAL' ? [] : gateways,
          };
          for (const op of ops) {
            const before = zone;
            const result = applyVertexOp(zone, op);
            if (result.ok) zone = result.zone;
            else expect(zone).toBe(before);
            // A polygon always keeps at least three distinct vertices.
            expect(zone.vertices.length).toBeGreaterThanOrEqual(MIN_VERTICES);
            expect(distinctVertexCount(zone.vertices)).toBeGreaterThanOrEqual(MIN_VERTICES);
          }
          const internal = setZoneKind(zone, 'INTERNAL');
          expect(internal.zone.gatewayEdgeIds).toEqual([]);
          expect(internal.gatewaysCleared).toBe(zone.gatewayEdgeIds.length > 0);
          const surrounding = setZoneKind(zone, 'SURROUNDING');
          expect(surrounding.zone.gatewayEdgeIds).toEqual(zone.gatewayEdgeIds);
          expect(surrounding.gatewaysCleared).toBe(false);
        },
      ),
    );
  });

  it('refuses to drop below three distinct vertices (20.7)', () => {
    const triangle: ZoneDraftZone = {
      zoneId: 'zone-a',
      name: 'A',
      kind: 'INTERNAL',
      vertices: [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      gatewayEdgeIds: [],
    };
    expect(applyVertexOp(triangle, { kind: 'remove', index: 0 })).toEqual({
      ok: false,
      reason: 'MIN_VERTICES',
    });
    expect(applyVertexOp(triangle, { kind: 'remove', index: 9 })).toEqual({
      ok: false,
      reason: 'OUT_OF_RANGE',
    });
  });

  it('Property 9: generated route and zone IDs are fresh (zone IDs; Validates: Requirements 4.1, 20.8)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^zone-[a-z0-9]{1,8}$/), { maxLength: 30 }),
        fc.oneof(
          fc.constant(() => 0),
          fc.constant(() => 0.999999),
          fc.integer().map((seed) => {
            let s = seed >>> 0;
            return () => {
              s = (s * 1664525 + 1013904223) >>> 0;
              return s / 2 ** 32;
            };
          }),
        ),
        (takenList, random) => {
          const taken = new Set(takenList);
          // Even a source that returns the same value forever never yields a taken ID.
          const first = newZoneId(taken, random);
          expect(taken.has(first)).toBe(false);
          taken.add(first);
          const second = newZoneId(taken, random);
          expect(taken.has(second)).toBe(false);
          expect(second).not.toBe(first);
          // Route IDs from the engine follow the same rule and never collide with base routes (4.1).
          const routes = new Set([
            'osm-route-1',
            ...takenList.map((t) => t.replace('zone-', 'route-')),
          ]);
          let freshRoute: string | null = null;
          try {
            freshRoute = newRouteId(routes, random);
          } catch {
            // A constant source can exhaust the engine's redraws; that is a thrown error, never a taken ID.
            freshRoute = null;
          }
          if (freshRoute !== null) expect(routes.has(freshRoute)).toBe(false);
        },
      ),
    );
  });

  it('Property 43: zone set field errors are listed by zone name (Validates: Requirements 20.12)', () => {
    const arbCode = fc.constantFrom(
      'INVALID_POLYGON',
      'SELF_INTERSECTING',
      'DUPLICATE_ZONE_NAME',
      'GATEWAY_EDGE_UNKNOWN',
      'TOO_MANY_ZONES',
      'NETWORK_NOT_READY',
      'OUT_OF_RANGE',
    );
    fc.assert(
      fc.property(
        arbZoneSet,
        fc.array(
          fc.record({
            index: fc.option(fc.integer({ min: 0, max: 7 }), { nil: null }),
            code: arbCode,
            tail: fc.constantFrom(
              '',
              '/geometry',
              '/properties/name',
              '/properties/gatewayEdgeIds/0',
            ),
          }),
          { maxLength: 8 },
        ),
        (zs, specs) => {
          const draft = zoneDraftFromZoneSet(zs, null);
          const errors = specs.map((s): FieldError => ({
            path:
              s.index === null ? '/zones/features' : `/zones/features/${String(s.index)}${s.tail}`,
            code: s.code,
            message: 'x',
          }));
          const rows = zoneSetErrorRows(errors, draft);
          expect(rows).toHaveLength(errors.length);
          rows.forEach((row, i) => {
            const spec = specs[i] as (typeof specs)[number];
            const zone = spec.index === null ? undefined : draft.zones[spec.index];
            expect(row.path).toBe((errors[i] as FieldError).path);
            expect(row.code).toBe(spec.code);
            expect(row.zoneName).toBe(zone?.name ?? null);
            if (row.zoneName !== null) expect(row.params['zoneName']).toBe(row.zoneName);
            else expect(row.params['zoneName']).toBeUndefined();
          });
        },
      ),
    );
  });
});
