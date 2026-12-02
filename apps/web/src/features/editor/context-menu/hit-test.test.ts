// @vitest-environment node
// #308: what a click on the map hits when overlays sit on top of road segments. The Feature_Index
// is the real small fixture; `queryRenderedFeatures` is a labeled fake that reports, per layer,
// what MapLibre would report as rendered under the pointer (a hidden layer reports nothing).
import { describe, expect, it } from 'vitest';
import { AUX_LAYER, LAYER } from '../map/layer-ids';
import type { RenderedFeature } from '../map/map-port';
import { NET_ID, smallFeatureIndex } from '../testing/fixtures';
import { hitTestTarget, overlayTargetAt, type HitInput } from './hit-test';
/** The middle of road segment L (no twin), 47 m from either intersection. */
const ON_ROAD = { lng: -116.9985, lat: 32.5 };
/** About 110 m north of every road segment. */
const OFF_ROAD = { lng: -116.9985, lat: 32.501 };
/** Fake: the features each layer has rendered under the pointer. */
function fakePort(rendered: Readonly<Record<string, string>>): HitInput['port'] {
  return {
    queryRenderedFeatures: (_box, options): RenderedFeature[] =>
      options.layers.flatMap((layer) => {
        const fid = rendered[layer];
        return fid === undefined ? [] : [{ layer: { id: layer }, properties: { fid } }];
      }),
  };
}
const input = (
  lngLat: { lng: number; lat: number },
  rendered: Readonly<Record<string, string>> = {},
  networkRevisionId = NET_ID,
): HitInput => ({
  featureIndex: smallFeatureIndex(),
  networkRevisionId,
  lngLat,
  point: { x: 100, y: 100 },
  toleranceMeters: 10,
  port: fakePort(rendered),
});
describe('Feature: 2d-editor map hit-test precedence (#308)', () => {
  it('a plain road segment still selects the edge', () => {
    expect(hitTestTarget(input(ON_ROAD))).toEqual({ kind: 'edge', id: 'L' });
    expect(overlayTargetAt(input(ON_ROAD))).toBeNull();
  });
  it('a bus route drawn over a road segment wins over the road segment', () => {
    const hit = input(ON_ROAD, { [LAYER.routesLine]: 'osm-route-1' });
    expect(hitTestTarget(hit)).toEqual({ kind: 'route', id: 'osm-route-1' });
    expect(overlayTargetAt(hit)).toEqual({ kind: 'route', id: 'osm-route-1' });
  });
  it('a trip line over a road segment wins over the road segment, solid or dashed', () => {
    for (const layer of [AUX_LAYER.desireSolid, AUX_LAYER.desireDashed]) {
      expect(hitTestTarget(input(ON_ROAD, { [layer]: 'line-1' }))).toEqual({
        kind: 'desireLine',
        id: 'line-1',
      });
    }
  });
  it('orders stop, then route, then trip line', () => {
    const lineAndZone = {
      [AUX_LAYER.desireSolid]: 'line-1',
      [AUX_LAYER.zonesHatch]: 'zone-1',
    };
    const noStop = { ...lineAndZone, [LAYER.routesLine]: 'osm-route-1' };
    const all = { ...noStop, [LAYER.stops]: 'stop-a' };
    expect(hitTestTarget(input(ON_ROAD, all))).toEqual({ kind: 'stop', id: 'stop-a' });
    expect(hitTestTarget(input(ON_ROAD, noStop))).toEqual({ kind: 'route', id: 'osm-route-1' });
    expect(hitTestTarget(input(ON_ROAD, lineAndZone))).toEqual({
      kind: 'desireLine',
      id: 'line-1',
    });
  });
  it('a zone answers only where nothing else does', () => {
    const zone = { [AUX_LAYER.zonesHatch]: 'zone-1' };
    expect(hitTestTarget(input(ON_ROAD, zone))).toEqual({ kind: 'edge', id: 'L' });
    expect(hitTestTarget(input(OFF_ROAD, zone))).toEqual({ kind: 'zone', id: 'zone-1' });
    expect(overlayTargetAt(input(OFF_ROAD, zone))).toEqual({ kind: 'zone', id: 'zone-1' });
  });
  it('a hidden overlay reports nothing rendered, so the road segment under it is selected', () => {
    // MapLibre's queryRenderedFeatures skips layers with visibility none.
    expect(hitTestTarget(input(ON_ROAD, {}))).toEqual({ kind: 'edge', id: 'L' });
  });
  it('empty map is null; a non-string fid is ignored', () => {
    expect(hitTestTarget(input(OFF_ROAD))).toBeNull();
    const odd: HitInput = {
      ...input(OFF_ROAD),
      port: {
        queryRenderedFeatures: () => [{ layer: { id: LAYER.routesLine }, properties: { fid: 7 } }],
      },
    };
    expect(hitTestTarget(odd)).toBeNull();
  });
  it('an overlay is still reachable when the road index is from another network revision', () => {
    const hit = input(ON_ROAD, { [LAYER.routesLine]: 'osm-route-1' }, 'net-other-0001');
    expect(hitTestTarget(hit)).toEqual({ kind: 'route', id: 'osm-route-1' });
    expect(hitTestTarget(input(ON_ROAD, {}, 'net-other-0001'))).toBeNull();
  });
  it('with a road tool the road segment under a route or trip line wins; a stop still wins', () => {
    const over = {
      [LAYER.routesLine]: 'osm-route-1',
      [AUX_LAYER.desireSolid]: 'line-1',
      [AUX_LAYER.zonesHatch]: 'zone-1',
    };
    const network = (rendered: Readonly<Record<string, string>>, at = ON_ROAD): HitInput => ({
      ...input(at, rendered),
      prefer: 'network',
    });
    expect(hitTestTarget(network(over))).toEqual({ kind: 'edge', id: 'L' });
    expect(hitTestTarget(network({ ...over, [LAYER.stops]: 'stop-b' }))).toEqual({
      kind: 'stop',
      id: 'stop-b',
    });
    expect(hitTestTarget(network(over, OFF_ROAD))).toEqual({ kind: 'route', id: 'osm-route-1' });
  });
});
