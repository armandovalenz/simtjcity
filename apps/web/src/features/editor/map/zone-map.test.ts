// Tests of the zone sources, layers and controller (scenario-setup-ux tasks 8.3 and 8.4, 2d-editor
// Requirements 19.5, 19.8, 23). Pure builders plus a FakeMap; no WebGL. Property 40 and the
// Map_Focus dimming (at most 30 percent, never removed) live here.
import type { TrafficInput } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ZoneDraftZone } from '../zones/zone-draft';
import { DIM_OPACITY } from '../setup/focus/map-focus';
import { MAX_LABELS, overlaps } from '../setup/labels/label-budget';
import { createZoneController, scaledOpacity, type ZonePort } from './zone-controller';
import { ZONE_LAYER, ZONE_SRC, zoneLayers } from './zone-layers';
import {
  desireLineSourceData,
  drawingSourceData,
  gatewaySourceData,
  labelRect,
  zoneLabels,
  zonePolygonData,
} from './zone-sources';
import { createFakeMap } from './testing/fake-map';
import { must } from '../testing/fixtures';

const square = (x: number, y: number, d = 0.001): ZoneDraftZone['vertices'] => [
  [x - d, y - d],
  [x + d, y - d],
  [x + d, y + d],
  [x - d, y + d],
];

const inside: ZoneDraftZone = {
  zoneId: 'z-in',
  name: 'Zona Río',
  kind: 'INTERNAL',
  vertices: square(-117, 32.5),
  gatewayEdgeIds: [],
};
const west: ZoneDraftZone = {
  zoneId: 'z-west',
  name: 'Acceso oeste',
  kind: 'SURROUNDING',
  vertices: square(-117.02, 32.5),
  gatewayEdgeIds: ['g1', 'g2'],
};
const geoms = new Map<string, readonly [number, number][]>([
  [
    'g1',
    [
      [-117.015, 32.5],
      [-117.005, 32.5],
    ],
  ],
  [
    'g2',
    [
      [-117.015, 32.501],
      [-117.012, 32.502],
    ],
  ],
]);

function fakeZoneMap(): ReturnType<typeof createFakeMap> &
  ZonePort & { paint: Map<string, unknown> } {
  const fake = createFakeMap();
  const paint = new Map<string, unknown>();
  return Object.assign(fake, {
    paint,
    setPaintProperty(layerId: string, name: string, value: unknown) {
      paint.set(`${layerId}|${name}`, value);
    },
  });
}

describe('zone sources', () => {
  it('Property 40: zone and gateway sources mirror the zone set. Validates: Requirements 19.5, 19.8', () => {
    fc.assert(
      fc.property(
        fc.subarray([inside, west], { minLength: 0 }),
        fc.subarray(['g1', 'g2']),
        (zones, marked) => {
          const inputs: TrafficInput[] = marked.map((edgeId, i) => ({
            edgeId,
            zoneId: 'z-west',
            direction: i % 2 === 0 ? 'SOURCE' : 'SINK',
          }));
          const polygons = zonePolygonData(zones, null);
          expect(polygons.features.map((f) => f.id)).toEqual(zones.map((z) => z.zoneId));
          const gw = gatewaySourceData(zones, inputs, geoms, [-117, 32.5], null);
          const expected = zones.flatMap((z) =>
            z.kind === 'SURROUNDING' ? z.gatewayEdgeIds.map((e) => `${z.zoneId}|${e}`) : [],
          );
          expect(gw.features.map((f) => f.id)).toEqual(expected);
          // every marker is an icon; the state carries the shape, never text
          for (const f of gw.features) {
            expect(Object.keys(f.properties)).not.toContain('text');
            expect(typeof f.properties['icon']).toBe('string');
          }
          return true;
        },
      ),
      { numRuns: 100 },
    );
  });

  it('places a gateway icon at the end of the road nearer to the study area', () => {
    const gw = gatewaySourceData([west], [], geoms, [-117, 32.5], null);
    expect(gw.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [-117.005, 32.5] });
  });

  it('uses a different icon for enter, leave, both and not marked', () => {
    const inputs: TrafficInput[] = [
      { edgeId: 'g1', zoneId: 'z-west', direction: 'BOTH' },
      { edgeId: 'g2', zoneId: 'z-west', direction: 'SOURCE' },
    ];
    const icons = gatewaySourceData([west], inputs, geoms, [-117, 32.5], null).features.map(
      (f) => f.properties['icon'],
    );
    expect(new Set(icons).size).toBe(2);
    const none = gatewaySourceData([west], [], geoms, [-117, 32.5], null).features.map(
      (f) => f.properties['icon'],
    );
    expect(new Set([...icons, ...none]).size).toBe(3);
  });

  it('Label budget: never more than 12 labels and no two overlap. Validates: Requirements 9.4', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 1, max: 200 }),
        (n, spacing) => {
          const zones: ZoneDraftZone[] = Array.from({ length: n }, (_, i) => ({
            zoneId: `z${String(i)}`,
            name: `Lugar ${String(i)}`,
            kind: i % 2 === 0 ? 'INTERNAL' : 'SURROUNDING',
            vertices: square(-117 + i * 0.0001, 32.5),
            gatewayEdgeIds: [],
          }));
          const out = zoneLabels({
            zones,
            inputs: [],
            selectedZoneId: null,
            project: (p) => ({ x: (p[0] + 117) * 1e6 * (spacing / 100), y: 100 }),
            text: (z) => z.name,
          });
          expect(out.data.features.length).toBeLessThanOrEqual(MAX_LABELS);
          const rects = out.data.features.map((f) => {
            const [x, y] = f.geometry.type === 'Point' ? f.geometry.coordinates : [0, 0];
            return labelRect(
              { x: (x + 117) * 1e6 * (spacing / 100), y: y * 0 + 100 },
              String(f.properties['text']),
            );
          });
          for (let i = 0; i < rects.length; i += 1) {
            for (let j = i + 1; j < rects.length; j += 1) {
              expect(overlaps(must(rects[i]), must(rects[j]))).toBe(false);
            }
          }
          expect(out.plan.placed.length + out.plan.dropped).toBe(out.plan.candidates);
          return true;
        },
      ),
      { numRuns: 100 },
    );
  });

  it('draws the place being drawn: corners, and an outline from the second corner', () => {
    expect(drawingSourceData(null).features).toHaveLength(0);
    expect(drawingSourceData([[0, 0]]).features).toHaveLength(1);
    const three = drawingSourceData([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
    expect(three.features.filter((f) => f.properties['kind'] === 'corner')).toHaveLength(3);
    const line = three.features.find((f) => f.properties['kind'] === 'outline');
    expect(line?.geometry.type === 'LineString' && line.geometry.coordinates).toHaveLength(4);
  });

  it('desire lines: width follows volume, through traffic is flagged, nothing at zero', () => {
    const other: ZoneDraftZone = { ...west, zoneId: 'z-east', vertices: square(-116.98, 32.5) };
    const data = desireLineSourceData(
      [
        {
          originZoneId: 'z-west',
          destinationZoneId: 'z-in',
          vehicleClass: 'passenger',
          vehiclesPerHour: 200,
        },
        {
          originZoneId: 'z-west',
          destinationZoneId: 'z-in',
          vehicleClass: 'truck',
          vehiclesPerHour: 100,
        },
        {
          originZoneId: 'z-west',
          destinationZoneId: 'z-east',
          vehicleClass: 'passenger',
          vehiclesPerHour: 100,
        },
        {
          originZoneId: 'z-in',
          destinationZoneId: 'z-west',
          vehicleClass: 'passenger',
          vehiclesPerHour: 0,
        },
      ],
      [inside, west, other],
      'z-west>z-in',
    );
    expect(data.features).toHaveLength(2);
    const toIn = data.features.find((f) => f.properties['to'] === 'z-in');
    const toEast = data.features.find((f) => f.properties['to'] === 'z-east');
    expect(toIn?.properties['volume']).toBe(300);
    expect(toIn?.properties['widthPx']).toBe(12);
    expect(toIn?.properties['selected']).toBe(true);
    expect(toEast?.properties['through']).toBe(true);
    expect(toEast?.properties['widthPx']).toBe(4);
  });
});

describe('zone layers and controller', () => {
  it('draws places and lines below the basemap labels, icons and badges above them', () => {
    const map = fakeZoneMap();
    createZoneController(map, { imageFactory: () => null });
    const byId = new Map(map.layers.map((l) => [l.spec.id, l]));
    for (const plan of zoneLayers()) {
      const added = byId.get(plan.spec.id);
      expect(added, plan.spec.id).toBeDefined();
      expect(added?.beforeId).toBe(plan.placement === 'belowLabels' ? 'place-labels' : undefined);
    }
    expect([...map.sources.keys()].sort()).toEqual(Object.values(ZONE_SRC).sort());
  });

  it('the gateway layer has no text field, so a marker never draws text', () => {
    const gateway = zoneLayers().find((l) => l.spec.id === ZONE_LAYER.gateways);
    expect(gateway?.spec.type).toBe('symbol');
    expect(Object.keys(gateway?.spec.layout ?? {})).not.toContain('text-field');
    // the only layer with text is the place badge
    const withText = zoneLayers().filter((l) => 'text-field' in (l.spec.layout ?? {}));
    expect(withText.map((l) => l.spec.id)).toEqual([ZONE_LAYER.badge]);
  });

  it('dims a group to 30 percent without removing it, and restores it', () => {
    const map = fakeZoneMap();
    const c = createZoneController(map, { imageFactory: () => null });
    c.setOpacity('zones', DIM_OPACITY);
    expect(map.paint.get(`${ZONE_LAYER.outline}|line-opacity`)).toBe(DIM_OPACITY);
    expect(map.paint.get(`${ZONE_LAYER.fill}|fill-opacity`)).toBeCloseTo(0.08 * DIM_OPACITY, 10);
    expect(map.getLayer(ZONE_LAYER.outline)).toBeDefined();
    // another group is not touched
    expect(map.paint.get(`${ZONE_LAYER.gateways}|icon-opacity`)).toBe(1);
    c.setOpacity('zones', 1);
    expect(map.paint.get(`${ZONE_LAYER.outline}|line-opacity`)).toBe(1);
  });

  it('dims the road network layers that exist, and leaves selection highlights alone', () => {
    const map = fakeZoneMap();
    map.addSource('ed-edges', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({ id: 'ed-edges', type: 'line', source: 'ed-edges' });
    map.addLayer({ id: 'ed-edges-selected', type: 'line', source: 'ed-edges' });
    const c = createZoneController(map, { imageFactory: () => null });
    c.setNetworkOpacity(DIM_OPACITY);
    expect(map.paint.get('ed-edges|line-opacity')).toBe(DIM_OPACITY);
    expect(map.paint.has('ed-edges-selected|line-opacity')).toBe(false);
    // a layer the overlay has not added yet is skipped, not an error
    expect(map.paint.has('ed-junctions|circle-opacity')).toBe(false);
  });

  it('scales an expression base by the factor', () => {
    expect(scaledOpacity(['case', true, 1, 0.7], 0.3)).toEqual(['*', 0.3, ['case', true, 1, 0.7]]);
    expect(scaledOpacity(0.5, 0.3)).toBeCloseTo(0.15, 10);
  });

  it('is idempotent across style.load and removes everything on dispose', () => {
    const map = fakeZoneMap();
    const c = createZoneController(map, { imageFactory: () => null });
    c.setData(ZONE_SRC.zones, zonePolygonData([inside], null));
    const before = map.layers.length;
    map.emit('style.load');
    expect(map.layers.length).toBe(before);
    c.dispose();
    expect(map.layers).toHaveLength(0);
    expect(map.sources.size).toBe(0);
  });
});
