// Task 4.7: Property 21 for the Zone_Validator.
import type { Position } from '@simtj/contracts';
import { MAX_ZONES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SCENARIO_FAR_EDGE_ID,
  bruteForceWithin,
  zoneSetScenarioArbitrary,
  type ScenarioZoneFeature,
  type ZoneSetScenario,
} from '../testing/index.js';
import { validateZones, type ZoneFailureCode } from './zone-validator.js';

const LATTICE = 100_000;

const DEFECTS = [
  'UNCLOSED_OR_SHORT_RING',
  'SELF_CROSSING_RING',
  'POSITION_OUTSIDE_REGION',
  'INTERNAL_VERTEX_OUTSIDE_BOX',
  'SURROUNDING_OVERLAPS_BOX',
  'UNKNOWN_GATEWAY_EDGE',
  'DISTANT_GATEWAY_EDGE',
  'DUPLICATE_ID',
  'DUPLICATE_NAME',
  'TOO_MANY_ZONES',
  'ZONE_WITHOUT_EDGES',
] as const;
type Defect = (typeof DEFECTS)[number];

interface Injected {
  readonly features: ScenarioZoneFeature[];
  readonly featureIndex: ZoneSetScenario['featureIndex'];
  readonly path: string;
  readonly code: ZoneFailureCode;
  readonly edgeId?: string;
}

function inject(
  scenario: ZoneSetScenario,
  defect: Defect,
  pick: number,
  pick2: number,
  variant: boolean,
): Injected {
  const features = structuredClone(scenario.features);
  let featureIndex = scenario.featureIndex;
  const indexesOf = (kind: 'INTERNAL' | 'SURROUNDING') =>
    features.flatMap((f, i) => (f.properties.kind === kind ? [i] : []));
  const choose = (candidates: number[], salt: number): number =>
    candidates[salt % candidates.length] as number;
  const at = (i: number): ScenarioZoneFeature => features[i] as ScenarioZoneFeature;
  const pathOf = (i: number) => `/zones/features/${String(i)}`;
  const anyZone = choose(
    features.map((_, i) => i),
    pick,
  );
  const outer = (i: number): Position[] => at(i).geometry.coordinates[0] as Position[];

  switch (defect) {
    case 'UNCLOSED_OR_SHORT_RING': {
      const ring = outer(anyZone);
      at(anyZone).geometry.coordinates = [variant ? ring.slice(0, -1) : ring.slice(0, 3)];
      return { features, featureIndex, path: pathOf(anyZone), code: 'INVALID_POLYGON' };
    }
    case 'SELF_CROSSING_RING': {
      const ring = outer(anyZone);
      const lons = ring.map((q) => q[0]);
      const lats = ring.map((q) => q[1]);
      const [w, e] = [Math.min(...lons), Math.max(...lons)];
      const [s, n] = [Math.min(...lats), Math.max(...lats)];
      at(anyZone).geometry.coordinates = [
        [
          [w, s],
          [e, n],
          [e, s],
          [w, n],
          [w, s],
        ],
      ];
      return { features, featureIndex, path: pathOf(anyZone), code: 'SELF_INTERSECTING' };
    }
    case 'POSITION_OUTSIDE_REGION': {
      const ring = [...outer(anyZone)];
      const bad: Position = [-118, (ring[0] as Position)[1]];
      ring[0] = bad;
      ring[ring.length - 1] = bad;
      at(anyZone).geometry.coordinates = [ring, ...at(anyZone).geometry.coordinates.slice(1)];
      return { features, featureIndex, path: pathOf(anyZone), code: 'OUTSIDE_SERVICE_REGION' };
    }
    case 'INTERNAL_VERTEX_OUTSIDE_BOX': {
      const target = choose(indexesOf('INTERNAL'), pick);
      const ring = [...outer(target)];
      const bad: Position = [
        scenario.box.east + (1 + (pick2 % 50)) / LATTICE,
        (ring[0] as Position)[1],
      ];
      ring[0] = bad;
      ring[ring.length - 1] = bad;
      at(target).geometry.coordinates = [ring, ...at(target).geometry.coordinates.slice(1)];
      return {
        features,
        featureIndex,
        path: pathOf(target),
        code: 'INTERNAL_ZONE_OUTSIDE_STUDY_AREA',
      };
    }
    case 'SURROUNDING_OVERLAPS_BOX': {
      const target = choose(indexesOf('SURROUNDING'), pick);
      const { west, south } = scenario.box;
      const x = (v: number): number => west + v / LATTICE;
      const y = (v: number): number => south + v / LATTICE;
      at(target).geometry.coordinates = [
        [
          [x(-200), y(100)],
          [x(500), y(100)],
          [x(500), y(900)],
          [x(-200), y(900)],
          [x(-200), y(100)],
        ],
      ];
      return {
        features,
        featureIndex,
        path: pathOf(target),
        code: 'SURROUNDING_ZONE_INSIDE_STUDY_AREA',
      };
    }
    case 'UNKNOWN_GATEWAY_EDGE': {
      const target = choose(indexesOf('SURROUNDING'), pick);
      at(target).properties.gatewayEdgeIds.push('ghost-edge');
      return {
        features,
        featureIndex,
        path: pathOf(target),
        code: 'GATEWAY_EDGE_UNKNOWN',
        edgeId: 'ghost-edge',
      };
    }
    case 'DISTANT_GATEWAY_EDGE': {
      const target = choose(indexesOf('SURROUNDING'), pick);
      at(target).properties.gatewayEdgeIds.push(SCENARIO_FAR_EDGE_ID);
      return {
        features,
        featureIndex,
        path: pathOf(target),
        code: 'GATEWAY_EDGE_NOT_ON_BOUNDARY',
        edgeId: SCENARIO_FAR_EDGE_ID,
      };
    }
    case 'DUPLICATE_ID': {
      const later = 1 + (pick % (features.length - 1));
      at(later).properties.zoneId = at(pick2 % later).properties.zoneId;
      return { features, featureIndex, path: pathOf(later), code: 'DUPLICATE_ZONE_ID' };
    }
    case 'DUPLICATE_NAME': {
      const later = 1 + (pick % (features.length - 1));
      const original = at(pick2 % later).properties.name;
      // Differs from the original only by case, or only by Unicode normalization form.
      at(later).properties.name = variant ? original.toUpperCase() : original.normalize('NFD');
      return { features, featureIndex, path: pathOf(later), code: 'DUPLICATE_ZONE_NAME' };
    }
    case 'TOO_MANY_ZONES': {
      while (features.length <= MAX_ZONES) features.push(structuredClone(at(0)));
      return { features, featureIndex, path: '/zones/features', code: 'TOO_MANY_ZONES' };
    }
    case 'ZONE_WITHOUT_EDGES': {
      const target = anyZone;
      if (at(target).properties.kind === 'SURROUNDING') {
        at(target).properties.gatewayEdgeIds = [];
      } else {
        const polygon = at(target).geometry;
        featureIndex = {
          ...featureIndex,
          edges: featureIndex.edges.map((e) =>
            bruteForceWithin(e.coordinates, polygon) ? { ...e, allowsVehicles: false } : e,
          ),
        };
      }
      return { features, featureIndex, path: pathOf(target), code: 'ZONE_HAS_NO_EDGES' };
    }
  }
}

describe('Zone_Validator injected defects', () => {
  it('Property 21: A single injected defect is reported with its code — Validates: Requirements 26.33, 26.7, 26.8, 26.9, 26.10, 26.11, 26.12, 26.13, 26.14, 26.15, 26.16', () => {
    fc.assert(
      fc.property(
        zoneSetScenarioArbitrary,
        fc.constantFrom(...DEFECTS),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        (scenario, defect, pick, pick2, variant) => {
          const validate = (features: unknown[], featureIndex: ZoneSetScenario['featureIndex']) =>
            validateZones({
              zones: { type: 'FeatureCollection', features },
              studyArea: scenario.studyArea,
              networkIdIndex: scenario.networkIdIndex,
              featureIndex,
              gatewayToleranceMeters: scenario.gatewayToleranceMeters,
            });
          // The unmodified set is accepted, so any failure below comes from the injected defect.
          expect(validate(scenario.features, scenario.featureIndex)).toMatchObject({ ok: true });

          const injected = inject(scenario, defect, pick, pick2, variant);
          const result = validate(injected.features, injected.featureIndex);
          expect(result.ok).toBe(false);
          if (result.ok) return;
          const match = result.failures.find(
            (f) =>
              f.path === injected.path &&
              f.code === injected.code &&
              (injected.edgeId === undefined || f.edgeId === injected.edgeId),
          );
          expect(match, JSON.stringify(result.failures)).toBeDefined();
        },
      ),
    );
  });
});
