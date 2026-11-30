import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { findBuildingSpec, mountBuildingLayer, type BuildingMap } from './building-layer';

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
