// The read-only live view: points to source data, the live layer on a MapPort, and the bounds.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeMap } from '../map/testing/fake-map';
import { createOverlay } from '../map/overlay-controller';
import { LANE_FILL_COLOR } from '../map/lane-style';
import { LAYER } from '../map/layer-ids';
import { smallGeometry } from '../testing/geometry';
import { smallRoads } from '../testing/fixtures';
import { createLiveLayer } from './live-layer';
import {
  LIVE_COLOR,
  LIVE_LAYER,
  LIVE_SRC,
  countLivePoints,
  livePointsLayer,
  livePointsSourceData,
  type LivePoint,
  type LivePoints,
} from './live-points';
import { networkBounds } from './SumoNetworkView';

const point = (
  lon: number,
  lat: number,
  properties: LivePoint['properties'] = null,
): LivePoint => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties,
});
const collection = (features: readonly LivePoint[]): LivePoints => ({
  type: 'FeatureCollection',
  features,
});

const featureArb = fc.record({
  lon: fc.double({ min: -180, max: 180, noNaN: true }),
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  vehicleId: fc.string({ minLength: 1, maxLength: 8 }),
  vehicleClass: fc.constantFrom('passenger', 'truck', 'bus'),
});
const pointsArb = fc
  .array(featureArb, { maxLength: 40 })
  .map((rows) =>
    collection(
      rows.map((r) =>
        point(r.lon, r.lat, { vehicleId: r.vehicleId, vehicleClass: r.vehicleClass }),
      ),
    ),
  );

describe('Feature: live view points to source data', () => {
  it('keeps coordinates and properties of a point', () => {
    const out = livePointsSourceData(
      collection([point(-117.01, 32.52, { vehicleId: 'veh1', vehicleClass: 'bus' })]),
    );
    expect(out.features).toEqual([
      point(-117.01, 32.52, { vehicleId: 'veh1', vehicleClass: 'bus' }),
    ]);
  });

  it('drops non-finite and out-of-range positions and counts only drawable points', () => {
    const input = collection([
      point(-117, 32.5),
      point(NaN, 32.5),
      point(-117, Infinity),
      point(200, 0),
    ]);
    expect(livePointsSourceData(input).features).toHaveLength(1);
    expect(countLivePoints(input)).toBe(1);
    expect(countLivePoints(undefined)).toBe(0);
    expect(livePointsSourceData(undefined).features).toEqual([]);
  });

  it('property: the mapping is lossless for valid points', () => {
    fc.assert(
      fc.property(pointsArb, (input) => {
        const out = livePointsSourceData(input);
        expect(out.features).toHaveLength(input.features.length);
        expect(countLivePoints(input)).toBe(input.features.length);
        const key = (f: LivePoint): string => JSON.stringify(f);
        expect(out.features.map(key).sort()).toEqual(input.features.map(key).sort());
      }),
    );
  });

  it('property: the result does not depend on the order of the input', () => {
    fc.assert(
      fc.property(
        pointsArb.chain((p) =>
          fc.tuple(
            fc.constant(p),
            fc.shuffledSubarray([...p.features], { minLength: p.features.length }),
          ),
        ),
        ([input, shuffled]) => {
          expect(livePointsSourceData(collection(shuffled))).toEqual(livePointsSourceData(input));
        },
      ),
    );
  });
});

describe('Feature: live layer on a map', () => {
  it('adds one source, an icon layer and a circle layer above the roads, then only calls setData', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels: { aiSuggested: 'AI' }, geometry: null });
    const live = createLiveLayer(map);
    const entry = map.sources.get(LIVE_SRC);
    expect(entry).toBeDefined();
    const liveIndex = map.layers.findIndex((l) => l.spec.id === LIVE_LAYER);
    expect(liveIndex).toBe(map.layers.length - 1);
    expect(map.layers[liveIndex]?.beforeId).toBeUndefined();
    const layersBefore = map.layers.length;
    live.setPoints(collection([point(-117, 32.5, { vehicleId: 'a', vehicleClass: 'truck' })]));
    live.setPoints(collection([point(-117.1, 32.6, { vehicleId: 'a' })]));
    expect(entry?.setDataCalls).toBe(2);
    expect((entry?.data as LivePoints).features).toHaveLength(1);
    expect(map.layers).toHaveLength(layersBefore);
    live.dispose();
    expect(map.sources.has(LIVE_SRC)).toBe(false);
    overlay.dispose();
  });

  it('draws passenger blue with a white stroke and truck and bus in other colors', () => {
    const paint = livePointsLayer().paint as Record<string, unknown>;
    expect(LIVE_COLOR.passenger).toBe('#1a73e8');
    expect(new Set(Object.values(LIVE_COLOR)).size).toBe(5);
    expect(JSON.stringify(paint['circle-color'])).toContain('#1a73e8');
    expect(paint['circle-stroke-color']).toBe('#ffffff');
  });

  it('renders the SUMO lanes as dark asphalt, not editable', () => {
    expect(LANE_FILL_COLOR).toBeDefined();
    const map = createFakeMap();
    createOverlay(map, { labels: { aiSuggested: 'AI' }, geometry: { latitude: 32.5 } });
    const lanes = map.layers.find((l) => l.spec.id === LAYER.lanesFill);
    expect(lanes).toBeDefined();
    expect(JSON.stringify(lanes?.spec.paint)).toContain('#202124');
  });
});

describe('Feature: live view bounds', () => {
  it('uses the geometry bbox when there is one', () => {
    const g = smallGeometry();
    const [w, s, e, n] = g.bboxWgs84;
    expect(networkBounds(smallRoads(), g)).toEqual([
      [w, s],
      [e, n],
    ]);
  });

  it('falls back to the extent of the roads for an old revision', () => {
    const b = networkBounds(smallRoads(), null);
    expect(b).not.toBeNull();
    expect((b?.[0][0] ?? 0) <= (b?.[1][0] ?? 0)).toBe(true);
  });
});
