// Layer example tests (task 17.7). Style fixtures are small and hand-written: they follow the shape
// of a vector-tile style (a `building` source layer, symbol layers on top), not any paid style.
import type { StyleSpecification } from 'maplibre-gl';
import { render, screen } from '@testing-library/react';
import { DEFAULT_CONGESTION_RAMP } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import { FakeStyleMap } from '../testing/fake-style-map';
import { parseRoads, roadKey } from '../session/roads';
import { buildCongestionGeoJson, mountCongestionLayer } from './congestion-layer';
import { CongestionLegend } from './CongestionLegend';
import { findBuildingSpec, mountBuildingLayer } from './building-layer';
import { mountHighlightLayer } from './highlight-layer';
import { LAYER_IDS } from './layer-ids';
import { TELEMETRY_STROKE_COLOR, mountTelemetryLayer } from './telemetry-layer';

const style = (layers: unknown[]): StyleSpecification =>
  ({
    version: 8,
    sources: { omt: { type: 'vector', url: 'https://tiles.invalid/omt.json' } },
    layers,
  }) as StyleSpecification;

const BG = { id: 'background', type: 'background' };
const BUILDING_FILL = { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building' };
const LABEL = {
  id: 'label-road',
  type: 'symbol',
  source: 'omt',
  'source-layer': 'transportation_name',
};

describe('findBuildingSpec', () => {
  it('uses the default height expressions for a plain building fill layer (2.1)', () => {
    const spec = findBuildingSpec(style([BG, BUILDING_FILL, LABEL]));
    expect(spec).toMatchObject({
      source: 'omt',
      sourceLayer: 'building',
      beforeId: 'label-road',
      heightExpr: ['coalesce', ['get', 'render_height'], 0],
      baseExpr: ['coalesce', ['get', 'render_min_height'], 0],
      hideIds: [],
    });
  });

  it('copies the expressions of an existing fill-extrusion layer and hides it', () => {
    const extrusion = {
      ...BUILDING_FILL,
      id: 'building-3d',
      type: 'fill-extrusion',
      paint: { 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'] },
    };
    const spec = findBuildingSpec(style([BG, extrusion, LABEL]));
    expect(spec).toMatchObject({
      heightExpr: ['get', 'h'],
      baseExpr: ['get', 'b'],
      hideIds: ['building-3d'],
    });
  });

  it('returns null when the style has no building source layer (2.3)', () => {
    expect(findBuildingSpec(style([BG, LABEL]))).toBeNull();
  });

  it('mounts below the first symbol layer and restores a hidden style layer on unmount', () => {
    const map = new FakeStyleMap();
    map.addLayer({ id: 'building-3d', type: 'fill-extrusion' });
    map.addLayer({ id: 'label-road', type: 'symbol' });
    map.setLayoutProperty('building-3d', 'visibility', 'visible');
    const spec = findBuildingSpec(
      style([BG, { ...BUILDING_FILL, id: 'building-3d', type: 'fill-extrusion' }, LABEL]),
    );
    const unmount = mountBuildingLayer(map, spec as NonNullable<typeof spec>);
    expect(map.layers.map((l) => l.id)).toEqual(['building-3d', LAYER_IDS.buildings, 'label-road']);
    expect(map.getLayoutProperty('building-3d', 'visibility')).toBe('none');
    unmount();
    expect(map.layers.map((l) => l.id)).toEqual(['building-3d', 'label-road']);
    expect(map.getLayoutProperty('building-3d', 'visibility')).toBe('visible');
  });
});

describe('telemetry layer', () => {
  it('draws dots as ringed circles and clears them on removal (7.3, 7.5)', () => {
    const map = new FakeStyleMap();
    const layer = mountTelemetryLayer(map);
    expect(map.layers[0]?.spec['type']).toBe('circle');
    expect(map.layers[0]?.spec['paint']).toMatchObject({
      'circle-radius': 5,
      'circle-color': '#FFFFFF',
      'circle-stroke-color': TELEMETRY_STROKE_COLOR,
    });
    layer.setDots([{ vehicleId: 'v1', position: [-117.02, 32.52], vehicleType: 'bus' }]);
    expect(JSON.stringify(TELEMETRY_STROKE_COLOR)).toContain('"bus"');
    expect((map.dataOf('simtj-pb-telemetry') as { features: unknown[] }).features).toHaveLength(1);
    layer.remove();
    expect(map.layers).toHaveLength(0);
    expect(map.sources.size).toBe(0);
  });
});

const ROADS = parseRoads({
  features: [
    {
      id: 'e1',
      type: 'Feature',
      properties: { kind: 'edge', name: 'Calle Uno' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.02, 32.52],
          [-117.01, 32.52],
        ],
      },
    },
    {
      id: 'e2',
      type: 'Feature',
      properties: { kind: 'edge' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.02, 32.53],
          [-117.01, 32.53],
        ],
      },
    },
    {
      id: 'j1',
      type: 'Feature',
      properties: { kind: 'junction' },
      geometry: { type: 'Point', coordinates: [-117.02, 32.52] },
    },
  ],
});

describe('highlight layer', () => {
  it('returns false for an ID absent from the roads collection and clears the highlight (1.7)', () => {
    const map = new FakeStyleMap();
    const layer = mountHighlightLayer(map);
    layer.setRoads(ROADS);
    expect(layer.setSelected({ kind: 'edge', id: 'e1' })).toBe(true);
    expect((map.dataOf('simtj-pb-highlight') as { features: unknown[] }).features).toHaveLength(1);
    expect(layer.setSelected({ kind: 'edge', id: 'missing' })).toBe(false);
    expect((map.dataOf('simtj-pb-highlight') as { features: unknown[] }).features).toHaveLength(0);
    expect(layer.setSelected({ kind: 'junction', id: 'j1' })).toBe(true);
  });

  it('parses the roads document by kind and ID', () => {
    expect(ROADS?.byKey.has(roadKey('edge', 'e1'))).toBe(true);
    expect(ROADS?.byKey.has(roadKey('junction', 'e1'))).toBe(false);
  });
});

const env: LocaleEnvironment = {
  storage: null,
  languages: ['en-US'],
  document: { documentElement: document.documentElement },
};

describe('congestion layer', () => {
  const metrics = {
    schemaVersion: '1.0.0',
    networkRevisionId: 'net-x',
    items: [{ edgeId: 'e1', meanSpeedMps: 5, meanWaitingTimeSeconds: 1, occupancyPercent: 10 }],
  };

  it('draws an edge without a value in the neutral gray #9E9E9E (5.4)', () => {
    const data = buildCongestionGeoJson(ROADS as NonNullable<typeof ROADS>, metrics) as {
      features: Array<{ properties: { edgeId: string; color: string } }>;
    };
    const colors = Object.fromEntries(
      data.features.map((f) => [f.properties.edgeId, f.properties.color]),
    );
    expect(colors['e2']).toBe('#9E9E9E');
    expect(colors['e1']).toBe('#3B528B'); // the 10 % breakpoint returns its stop color exactly
  });

  it('paints from the color property so no other input reaches the color (5.6)', () => {
    const map = new FakeStyleMap();
    const unmount = mountCongestionLayer(map, { type: 'FeatureCollection', features: [] });
    expect(map.layers[0]?.spec['paint']).toMatchObject({ 'line-color': ['get', 'color'] });
    unmount();
    expect(map.layers).toHaveLength(0);
  });

  it('shows the metric, each breakpoint, No data and the disclaimer in the legend (5.2, 5.3)', () => {
    render(
      <I18nProvider environment={env}>
        <CongestionLegend />
      </I18nProvider>,
    );
    expect(screen.getByText('Mean occupancy over the run (%)')).toBeTruthy();
    for (const stop of DEFAULT_CONGESTION_RAMP.stops)
      expect(screen.getByText(`${String(stop.value)} %`)).toBeTruthy();
    expect(screen.getByText('No data')).toBeTruthy();
    expect(screen.getByText(/^Whole-run averages for each road segment/)).toBeTruthy();
    expect(
      screen.getByText('Simulated conditions over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
  });
});
