import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { buildPlaybackLog } from '../logging';
import {
  findBuildingSpec,
  mountBuildingLayer,
  toExpression,
  type BuildingMap,
} from './building-layer';
import { FakeStyleMap } from '../testing/fake-style-map';

const STYLE = {
  version: 8,
  sources: {},
  layers: [
    { id: 'b3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building' },
    { id: 'label', type: 'symbol', source: 'omt', 'source-layer': 'name' },
  ],
} as unknown as StyleSpecification;

function colorPaint(heightExpr: unknown): unknown {
  const added: unknown[] = [];
  const map: BuildingMap = {
    getLayer: () => undefined,
    addLayer: (l) => added.push(l),
    removeLayer: vi.fn(),
    getLayoutProperty: vi.fn(),
    setLayoutProperty: vi.fn(),
  };
  mountBuildingLayer(map, {
    source: 'omt',
    sourceLayer: 'building',
    heightExpr,
    baseExpr: 0,
    beforeId: undefined,
    hideIds: [],
  });
  return (added[0] as { paint: Record<string, unknown> }).paint['fill-extrusion-color'];
}

// `@maplibre/maplibre-gl-style-spec` is not a dependency of this app, so the expression is checked
// structurally against the style-spec grammar: ['interpolate', ['linear'], <number input>, stop,
// color, ...] with strictly ascending numeric stops and literal colour outputs.
const parses = (value: unknown): boolean => {
  if (!Array.isArray(value) || value[0] !== 'interpolate') return false;
  if (JSON.stringify(value[1]) !== '["linear"]') return false;
  const input: unknown = value[2];
  if (!Array.isArray(input) || input[0] !== 'to-number') return false;
  const stops = (value as unknown[]).slice(3);
  if (stops.length < 2 || stops.length % 2 !== 0) return false;
  let last = -Infinity;
  for (let i = 0; i < stops.length; i += 2) {
    const at: unknown = stops[i];
    const color: unknown = stops[i + 1];
    if (typeof at !== 'number' || at <= last) return false;
    if (typeof color !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(color)) return false;
    last = at;
  }
  return true;
};

describe('building layer colour', () => {
  it.each([
    ['constant', 24],
    ['expression', ['coalesce', ['get', 'render_height'], 0]],
    ['style expression', ['*', ['get', 'height'], 2]],
  ])('is a valid height interpolate for a %s height', (_n, heightExpr) => {
    const color = colorPaint(heightExpr) as unknown[];
    expect(color.slice(0, 2)).toEqual(['interpolate', ['linear']]);
    expect(color[2]).toEqual(['to-number', heightExpr, 0]);
    expect(parses(color)).toBe(true);
  });

  it('uses the default height expression when the style has none', () => {
    const spec = findBuildingSpec(STYLE);
    expect(spec).not.toBeNull();
    expect(parses(colorPaint(spec?.heightExpr))).toBe(true);
  });
});

// The exact layers of the MapTiler Streets v2 style (verified 2026-11-30).
const MAPTILER_BUILDING_FILL = {
  id: 'Building',
  type: 'fill',
  source: 'maptiler_planet',
  'source-layer': 'building',
  minzoom: 13,
  maxzoom: 15,
  paint: { 'fill-color': 'hsl(30,6%,73%)', 'fill-opacity': 0.3 },
};
const MAPTILER_BUILDING_3D = {
  id: 'Building 3D',
  type: 'fill-extrusion',
  source: 'maptiler_planet',
  'source-layer': 'building',
  minzoom: 15,
  filter: ['!has', 'hide_3d'],
  layout: { visibility: 'visible' },
  paint: {
    'fill-extrusion-base': { property: 'render_min_height', type: 'identity' },
    'fill-extrusion-color': 'hsl(44,14%,79%)',
    'fill-extrusion-height': { property: 'render_height', type: 'identity' },
    'fill-extrusion-opacity': 0.4,
  },
};
const MAPTILER_STYLE = {
  version: 8,
  sources: { maptiler_planet: { type: 'vector', url: 'https://tiles.invalid/planet.json' } },
  layers: [
    MAPTILER_BUILDING_FILL,
    MAPTILER_BUILDING_3D,
    {
      id: 'Road labels',
      type: 'symbol',
      source: 'maptiler_planet',
      'source-layer': 'transportation_name',
    },
  ],
} as unknown as StyleSpecification;

describe('toExpression', () => {
  const FALLBACK = ['coalesce', ['get', 'x'], 0];
  it.each([
    [{ property: 'render_height', type: 'identity' }, ['coalesce', ['get', 'render_height'], 0]],
    [{ property: 'render_height' }, ['coalesce', ['get', 'render_height'], 0]],
    [12, 12],
    [
      ['get', 'h'],
      ['get', 'h'],
    ],
  ])('normalizes %j', (input, expected) => {
    expect(toExpression(input, FALLBACK)).toEqual(expected);
  });
  it.each([
    ['legacy stops function', { property: 'h', stops: [[0, 1]] }],
    ['legacy exponential type', { property: 'h', type: 'exponential' }],
    ['missing', undefined],
    ['null', null],
    ['NaN', Number.NaN],
    ['string', 'tall'],
    ['empty property', { property: '', type: 'identity' }],
  ])('falls back for %s', (_n, input) => {
    expect(toExpression(input, FALLBACK)).toBe(FALLBACK);
  });
});

describe('MapTiler Streets v2 building layers', () => {
  it('normalizes the legacy identity functions and keeps the filter', () => {
    const spec = findBuildingSpec(MAPTILER_STYLE);
    expect(spec).toEqual({
      source: 'maptiler_planet',
      sourceLayer: 'building',
      heightExpr: ['coalesce', ['get', 'render_height'], 0],
      baseExpr: ['coalesce', ['get', 'render_min_height'], 0],
      filter: ['!has', 'hide_3d'],
      beforeId: 'Road labels',
      hideIds: ['Building 3D'],
    });
  });

  it('produces a paint with no legacy object and a valid colour ramp', () => {
    const map = new FakeStyleMap();
    mountBuildingLayer(
      map,
      findBuildingSpec(MAPTILER_STYLE) as NonNullable<ReturnType<typeof findBuildingSpec>>,
    );
    const spec = map.layers.find((l) => l.id === 'simtj-pb-buildings')?.spec as {
      minzoom: number;
      filter: unknown;
      paint: Record<string, unknown>;
    };
    expect(spec.minzoom).toBe(14);
    expect(spec.filter).toEqual(['!has', 'hide_3d']);
    expect(spec.paint['fill-extrusion-height']).toEqual(['coalesce', ['get', 'render_height'], 0]);
    expect(spec.paint['fill-extrusion-base']).toEqual([
      'coalesce',
      ['get', 'render_min_height'],
      0,
    ]);
    expect(spec.paint['fill-extrusion-opacity']).toBe(0.85);
    expect(spec.paint['fill-extrusion-vertical-gradient']).toBe(true);
    expect(parses(spec.paint['fill-extrusion-color'])).toBe(true);
    expect(JSON.stringify(spec.paint)).not.toContain('"identity"');
    expect(JSON.stringify(spec.paint)).not.toContain('"property"');
  });
});

describe('mountBuildingLayer safety', () => {
  const logger = () => {
    const entries: unknown[] = [];
    return {
      entries,
      log: (e: unknown) => {
        entries.push(e);
      },
      debug: vi.fn(),
    };
  };
  const spec = () =>
    findBuildingSpec(MAPTILER_STYLE) as NonNullable<ReturnType<typeof findBuildingSpec>>;

  it('leaves the style layers visible and warns when addLayer throws', () => {
    const map = new FakeStyleMap();
    map.addLayer({ id: 'Building 3D', type: 'fill-extrusion' });
    map.setLayoutProperty('Building 3D', 'visibility', 'visible');
    map.addLayer = () => {
      throw new Error('invalid paint');
    };
    const l = logger();
    const off = mountBuildingLayer(map, spec(), l as never);
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('visible');
    expect(l.entries).toEqual([buildPlaybackLog('PLAYBACK_BUILDINGS_UNAVAILABLE', {})]);
    expect(() => {
      off();
    }).not.toThrow();
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('visible');
  });

  it('leaves the style layers visible and warns when the layer is missing after addLayer', () => {
    const map = new FakeStyleMap();
    map.addLayer({ id: 'Building 3D', type: 'fill-extrusion' });
    map.setLayoutProperty('Building 3D', 'visibility', 'visible');
    map.addLayer = () => undefined; // MapLibre reports a bad layer through an 'error' event only
    const l = logger();
    mountBuildingLayer(map, spec(), l as never);
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('visible');
    expect(l.entries).toHaveLength(1);
  });

  it('hides the style layers only on success and does not warn', () => {
    const map = new FakeStyleMap();
    map.addLayer({ id: 'Building 3D', type: 'fill-extrusion' });
    map.setLayoutProperty('Building 3D', 'visibility', 'visible');
    const l = logger();
    const off = mountBuildingLayer(map, spec(), l as never);
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('none');
    expect(l.entries).toHaveLength(0);
    off();
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('visible');
  });
});
