// Map declutter (scenario-setup-ux R9.1 to R9.4): zone and gateway layers carry no per-gateway text,
// one label per zone carries the name and the entrance and exit counts, and the box layers draw the
// handles and the size (R13.2, R13.4).
import type { ZoneSet } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { AUX_LAYER } from './layer-ids';
import { boxLayers, zoneLayers } from './layers';
import { boxSourceData, gatewaySourceData, zoneSourceData } from './sources';
import { planZoneLabels, polygonSize, type ZoneLabelInput } from './zone-label-plan';
import { zoneCounts } from '../zones/zone-counts';

const BOX = { west: -117.02, south: 32.52, east: -117.0, north: 32.54 };

const zoneSet: ZoneSet = {
  schemaVersion: '1.0.0',
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-0001',
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.1, 32.4],
            [-117.09, 32.4],
            [-117.09, 32.41],
            [-117.1, 32.4],
          ],
        ],
      },
      properties: {
        zoneId: 'zone-a',
        name: 'Norte',
        kind: 'SURROUNDING',
        gatewayEdgeIds: ['e1', 'e2'],
        sourceEdgeIds: [],
        sinkEdgeIds: [],
      },
    },
  ],
};

describe('zone and gateway layers (R9.1)', () => {
  const plans = zoneLayers();
  const byId = (id: string) => plans.find((p) => p.spec.id === id);

  it('draws no per-gateway text label: the gateway-label layer is gone and no gateway layer has a text field', () => {
    expect(plans.some((p) => p.spec.id === 'ed-gateway-label')).toBe(false);
    for (const id of [AUX_LAYER.gatewayDiamond, AUX_LAYER.trafficInput]) {
      const layout = byId(id)?.spec.layout ?? {};
      expect(
        Object.keys(layout).some((k) => k.startsWith('text-')),
        id,
      ).toBe(false);
      expect(layout['icon-image'], id).toBeDefined();
    }
  });

  it('draws one label layer for zones, fed by the planned text and gated by the budget', () => {
    const label = byId(AUX_LAYER.zonesLabel)?.spec;
    expect(label?.layout?.['text-field']).toEqual(['get', 'text']);
    expect(label?.filter).toEqual(['==', ['get', 'labeled'], true]);
  });
});

describe('zone and gateway sources (R9.2, R9.3)', () => {
  it('a zone feature carries its planned text and budget flag, and defaults to its name', () => {
    const plain = zoneSourceData(zoneSet).features[0];
    expect(plain?.properties['text']).toBe('Norte');
    expect(plain?.properties['labeled']).toBe(true);
    const planned = zoneSourceData(
      zoneSet,
      new Map([['zone-a', { text: 'Norte\n2 entrances, 1 exits', labeled: false }]]),
    ).features[0];
    expect(planned?.properties['text']).toBe('Norte\n2 entrances, 1 exits');
    expect(planned?.properties['labeled']).toBe(false);
  });

  it('gateway markers name their zone and edge for the popover', () => {
    const geometries = new Map([
      [
        'e1',
        [
          [-117.03, 32.53],
          [-117.019, 32.53],
        ] as [number, number][],
      ],
      [
        'e2',
        [
          [-117.03, 32.525],
          [-117.019, 32.525],
        ] as [number, number][],
      ],
    ]);
    const data = gatewaySourceData(
      zoneSet,
      geometries,
      BOX,
      [{ edgeId: 'e1', zoneId: 'zone-a', direction: 'BOTH' }],
      { gateway: (n) => `Entrance or exit road of ${n}`, enters: 'in', leaves: 'out' },
    );
    for (const f of data.features) {
      expect(f.properties['zoneName']).toBe('Norte');
      expect(f.properties['edgeId']).toMatch(/^e[12]$/);
    }
    expect(data.features.filter((f) => f.properties['kind'] === 'gateway')).toHaveLength(2);
    expect(data.features.filter((f) => f.properties['kind'] === 'input')).toHaveLength(2);
  });
});

describe('zoneCounts (R9.2)', () => {
  it('an internal zone counts its source and sink edges', () => {
    expect(
      zoneCounts(
        { zoneId: 'z', kind: 'INTERNAL', sourceEdgeIds: ['a', 'b'], sinkEdgeIds: ['c'] },
        [],
      ),
    ).toEqual({ entrances: 2, exits: 1 });
  });
  it('a surrounding zone counts its traffic inputs by direction, BOTH in each', () => {
    const inputs = [
      { zoneId: 'z', direction: 'SOURCE' },
      { zoneId: 'z', direction: 'BOTH' },
      { zoneId: 'z', direction: 'SINK' },
      { zoneId: 'other', direction: 'BOTH' },
    ];
    expect(
      zoneCounts({ zoneId: 'z', kind: 'SURROUNDING', sourceEdgeIds: [], sinkEdgeIds: [] }, inputs),
    ).toEqual({ entrances: 2, exits: 2 });
  });
});

describe('zone label plan (R9.4)', () => {
  const zone = (i: number, over: Partial<ZoneLabelInput> = {}): ZoneLabelInput => ({
    zoneId: `z${String(i).padStart(2, '0')}`,
    kind: 'INTERNAL',
    name: `Place ${String(i)}`,
    badge: null,
    size: 1,
    selected: false,
    anchor: { x: i * 200, y: 0 },
    ...over,
  });

  it('keeps at most 12 labels of 20 spread-out zones', () => {
    const plan = planZoneLabels(Array.from({ length: 20 }, (_, i) => zone(i)));
    expect([...plan.values()].filter((p) => p.labeled)).toHaveLength(12);
  });

  it('puts the badge on a second line and drops a label that collides with a selected one', () => {
    const plan = planZoneLabels([
      zone(1, { badge: '2 entrances, 1 exits', anchor: { x: 100, y: 100 } }),
      zone(2, { selected: true, anchor: { x: 104, y: 102 } }),
    ]);
    expect(plan.get('z02')?.labeled).toBe(true);
    expect(plan.get('z01')?.labeled).toBe(false);
    expect(plan.get('z01')?.text).toBe('Place 1\n2 entrances, 1 exits');
  });

  it('without a map projection only the cap applies', () => {
    const plan = planZoneLabels(Array.from({ length: 15 }, (_, i) => zone(i, { anchor: null })));
    expect([...plan.values()].filter((p) => p.labeled)).toHaveLength(12);
  });

  it('polygonSize is the bounding-box area of the ring', () => {
    expect(
      polygonSize([
        [0, 0],
        [2, 0],
        [2, 3],
        [0, 0],
      ]),
    ).toBe(6);
    expect(polygonSize([])).toBe(0);
  });
});

describe('study area box layers and source (R13.2, R13.4, R13.14)', () => {
  it('draws the fill, the eight handles and the size next to the box; the fixture outline is thin', () => {
    const ids = boxLayers({ fixture: 'Available area (Zona Río)' }).map((p) => p.spec.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        AUX_LAYER.boxFill,
        AUX_LAYER.boxHandles,
        AUX_LAYER.boxSize,
        AUX_LAYER.fixtureLabel,
      ]),
    );
    const outline = boxLayers({ fixture: 'x' }).find((p) => p.spec.id === AUX_LAYER.fixtureOutline);
    expect(outline?.spec.paint?.['line-width']).toBeLessThan(2);
  });

  it('adds the polygon fill, the handle points and the size text only when asked', () => {
    const box = { west: -117.02, south: 32.52, east: -117.01, north: 32.53 };
    const bare = boxSourceData(box, BOX, true);
    expect(bare.features.some((f) => f.properties['kind'] === 'boxFill')).toBe(true);
    expect(bare.features.some((f) => f.properties['kind'] === 'handle')).toBe(false);
    expect(bare.features.some((f) => f.properties['kind'] === 'size')).toBe(false);
    const full = boxSourceData(box, BOX, false, {
      sizeText: '1.00 km² of 4 km² allowed',
      handles: [
        ['nw', [box.west, box.north]],
        ['se', [box.east, box.south]],
      ],
    });
    expect(full.features.filter((f) => f.properties['kind'] === 'handle')).toHaveLength(2);
    expect(full.features.find((f) => f.properties['kind'] === 'size')?.properties['text']).toBe(
      '1.00 km² of 4 km² allowed',
    );
    expect(boxSourceData(null, BOX, true).features.map((f) => f.properties['kind'])).toEqual([
      'mask',
      'fixture',
    ]);
  });
});
