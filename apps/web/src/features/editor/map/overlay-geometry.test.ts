// Requirement 26.2 to 26.4 on the overlay controller with FakeMap: the lane, connection and
// junction-shape layers, zoom ranges, the width expression, and the hidden-by-default aux lanes.
import { describe, expect, it } from 'vitest';
import { smallRoads } from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import { MAP_COLOR } from './palette';
import type { ImageFactory } from './images';
import { LAYER, SRC } from './layer-ids';
import { LANE_DETAIL_ZOOM, LANE_MIN_ZOOM } from './lane-style';
import {
  connectionSourceData,
  geometryLatitude,
  junctionShapeSourceData,
  laneSourceData,
} from './network-geometry';
import { createOverlay } from './overlay-controller';
import { createFakeMap } from './testing/fake-map';

const imageFactory: ImageFactory = () =>
  ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) as unknown as ImageData;
const labels = { aiSuggested: 'AI-suggested, not simulated', busLane: 'Bus' };
const geometry = smallGeometry();
const withGeometry = { labels, imageFactory, geometry: { latitude: geometryLatitude(geometry) } };

function layer(map: ReturnType<typeof createFakeMap>, id: string) {
  const found = map.layers.find((l) => l.spec.id === id);
  if (found === undefined) throw new Error(`no layer ${id}`);
  return found;
}

describe('Feature: 2d-editor lane layers (Requirements 26.2, 26.3)', () => {
  it('the one-line edges serve only the low zooms when the network has lanes', () => {
    const map = createFakeMap();
    createOverlay(map, withGeometry);
    for (const id of [LAYER.edges, LAYER.edgesContext, LAYER.edgesSelected, LAYER.edgesIssue]) {
      expect(layer(map, id).spec.maxzoom, id).toBe(LANE_MIN_ZOOM);
    }
    for (const id of [LAYER.lanesFill, LAYER.connectionsFill, LAYER.junctionShapesFill]) {
      expect(layer(map, id).spec.minzoom, id).toBe(LANE_MIN_ZOOM);
    }
    for (const id of [LAYER.laneArrows, LAYER.laneSeparators, LAYER.laneBusLabel]) {
      expect(layer(map, id).spec.minzoom, id).toBe(LANE_DETAIL_ZOOM);
    }
  });

  it('without geometry the edges draw at every zoom, as before', () => {
    const map = createFakeMap();
    createOverlay(map, { labels, imageFactory });
    for (const id of [LAYER.edges, LAYER.edgesContext, LAYER.edgesSelected, LAYER.edgesIssue]) {
      expect(layer(map, id).spec.maxzoom, id).toBeUndefined();
    }
  });

  it('at low zoom the edge width is proportional to the lane count', () => {
    const map = createFakeMap();
    createOverlay(map, withGeometry);
    expect(layer(map, LAYER.edges).spec.paint?.['line-width']).toEqual([
      '*',
      ['get', 'laneCount'],
      1.5,
    ]);
  });

  it('lane fill, casing and connections use the exponential base-2 width in meters', () => {
    const map = createFakeMap();
    createOverlay(map, withGeometry);
    for (const id of [LAYER.lanesFill, LAYER.connectionsFill, LAYER.lanesCasing]) {
      const width = layer(map, id).spec.paint?.['line-width'] as unknown[];
      expect(width.slice(0, 3), id).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
      expect(JSON.stringify(width), id).toContain('widthMeters');
    }
  });

  it('every geometry layer sits below the basemap labels except arrows and the bus label', () => {
    const map = createFakeMap();
    createOverlay(map, withGeometry);
    for (const id of [LAYER.lanesFill, LAYER.connectionsFill, LAYER.junctionShapesFill]) {
      expect(layer(map, id).beforeId, id).toBe('place-labels');
    }
    for (const id of [LAYER.laneArrows, LAYER.laneBusLabel]) {
      expect(layer(map, id).beforeId, id).toBeUndefined();
    }
  });

  it('draws bus lanes in their own color and marks traffic-light connections by a dashed line', () => {
    const map = createFakeMap();
    createOverlay(map, withGeometry);
    expect(JSON.stringify(layer(map, LAYER.lanesFill).spec.paint?.['line-color'])).toContain(
      MAP_COLOR.busLane,
    );
    const tls = layer(map, LAYER.connectionsTls).spec;
    expect(tls.filter).toEqual(['==', ['get', 'tls'], true]);
    expect(tls.paint?.['line-dasharray']).toBeDefined();
    expect(layer(map, LAYER.laneBusLabel).spec.layout?.['text-field']).toBe('Bus');
  });

  it('feeds the three sources and the counts match the document', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, withGeometry);
    overlay.setData({
      [SRC.lanes]: laneSourceData(geometry, smallRoads()),
      [SRC.connections]: connectionSourceData(geometry),
      [SRC.junctionShapes]: junctionShapeSourceData(geometry),
    });
    const count = (id: string): number =>
      (map.sources.get(id)?.data as { features: unknown[] }).features.length;
    expect(count(SRC.lanes)).toBe(geometry.counts.lanes);
    expect(count(SRC.connections)).toBe(geometry.counts.connections);
    expect(count(SRC.junctionShapes)).toBe(3);
  });
});

describe('Feature: 2d-editor closed and non-vehicle lanes (Requirement 26.3)', () => {
  const visibility = (map: ReturnType<typeof createFakeMap>, id: string): unknown =>
    layer(map, id).spec.layout?.['visibility'];

  it('are hidden by default and shown on request, and survive a style change', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, withGeometry);
    expect(visibility(map, LAYER.lanesAux)).toBe('none');
    expect(visibility(map, LAYER.connectionsAux)).toBe('none');
    // The main lane layers never include them.
    expect(JSON.stringify(layer(map, LAYER.lanesFill).spec.filter)).not.toContain('closed');
    overlay.setAuxLanesVisible(true);
    expect(visibility(map, LAYER.lanesAux)).toBe('visible');
    // A style change drops the layers; the overlay puts them back with the same visibility.
    map.layers.length = 0;
    map.sources.clear();
    map.images.clear();
    map.emit('style.load');
    expect(visibility(map, LAYER.lanesAux)).toBe('visible');
    overlay.setAuxLanesVisible(false);
    expect(visibility(map, LAYER.lanesAux)).toBe('none');
  });
});
