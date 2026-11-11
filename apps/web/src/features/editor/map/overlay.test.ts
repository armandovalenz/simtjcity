// Task 10.6: overlay unit tests with FakeMap (Requirements 1.4, 2.6, 6.3, 8.1 to 8.3).
import { must } from '../testing/fixtures';
import { describe, expect, it } from 'vitest';
import { smallContext, smallRoads } from '../testing/fixtures';
import { createFakeMap } from './testing/fake-map';
import { desiredFeatureState, featureStateDiff } from './feature-state';
import { IMAGE_SPECS, registerImages, type ImageFactory } from './images';
import { LAYER, PROMOTE_ID, SRC } from './layer-ids';
import { firstSymbolLayerId, networkLayers } from './layers';
import { clickToEvent } from './interactions';
import { createOverlay } from './overlay-controller';
import { edgeSourceData, boundsOfFeatures } from './sources';
import { FEATURE_INDEX_STUB } from '../testing/fixtures';

const imageFactory: ImageFactory = () =>
  ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) as unknown as ImageData;
const labels = { aiSuggested: 'AI-suggested, not simulated' };

describe('Feature: 2d-editor overlay (FakeMap)', () => {
  it('every source has promoteId "fid"', () => {
    const map = createFakeMap();
    createOverlay(map, { labels, imageFactory });
    expect([...map.sources.keys()].sort()).toEqual(Object.values(SRC).sort());
    for (const source of map.sources.values()) expect(source.spec.promoteId).toBe(PROMOTE_ID);
  });

  it('every line and fill layer sits before the first basemap symbol layer; symbols go on top', () => {
    const map = createFakeMap();
    createOverlay(map, { labels, imageFactory });
    const first = firstSymbolLayerId(map.getStyle());
    expect(first).toBe('place-labels');
    for (const { spec, beforeId } of map.layers) {
      if (spec.type === 'line' || spec.type === 'fill' || spec.type === 'circle') {
        expect(beforeId, spec.id).toBe('place-labels');
      } else {
        expect(beforeId, spec.id).toBeUndefined();
      }
    }
    expect(map.layers.map((l) => l.spec.id).sort()).toEqual(Object.values(LAYER).sort());
  });

  it('a second style.load re-registers images without an addImage error', () => {
    const map = createFakeMap();
    createOverlay(map, { labels, imageFactory });
    expect(map.images.size).toBe(IMAGE_SPECS.length);
    expect(() => {
      map.emit('style.load');
    }).not.toThrow();
    expect(map.images.size).toBe(IMAGE_SPECS.length);
    // A style change dropped everything: the overlay puts it back.
    map.layers.length = 0;
    map.sources.clear();
    map.images.clear();
    map.emit('style.load');
    expect(map.layers.length).toBe(Object.values(LAYER).length);
    expect(map.images.size).toBe(IMAGE_SPECS.length);
  });

  it('registerImages skips an image that exists (guarded by hasImage)', () => {
    const map = createFakeMap();
    registerImages(map, imageFactory);
    expect(() => {
      registerImages(map, imageFactory);
    }).not.toThrow();
    expect(() => {
      map.addImage(must(IMAGE_SPECS[0]).id, {} as ImageData);
    }).toThrow();
  });

  it('a SUMO ID such as -123#1 gets feature state', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels, imageFactory });
    const roads = smallRoads();
    const ctx = smallContext(roads);
    // Re-id one edge to a SUMO-style ID with # and a leading minus.
    const sumo = { ...ctx, edges: new Map(ctx.edges) };
    const info = must(ctx.edges.get('L'));
    sumo.edges.set('-123#1', { ...info, edgeId: '-123#1', canonicalEdgeId: '-123#1' });
    overlay.setFeatureState(desiredFeatureState(sumo, { kind: 'edge', id: '-123#1' }, []));
    expect(map.featureState.get(`${SRC.edges}|-123#1`)).toEqual({ selected: true });
  });

  it('feature state follows selection and clears when it goes', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels, imageFactory });
    const ctx = smallContext();
    overlay.setFeatureState(desiredFeatureState(ctx, { kind: 'edge', id: 'E' }, ['b']));
    // The twin shares the selection, and the issue highlight marks the intersection.
    expect(map.featureState.get(`${SRC.edges}|E`)).toEqual({ selected: true });
    expect(map.featureState.get(`${SRC.edges}|-E`)).toEqual({ selected: true });
    expect(map.featureState.get(`${SRC.junctions}|b`)).toEqual({ issue: true });
    overlay.setFeatureState(desiredFeatureState(ctx, null, []));
    expect(map.featureState.get(`${SRC.edges}|E`)).toEqual({});
    expect(map.featureState.get(`${SRC.junctions}|b`)).toEqual({});
  });

  it('featureStateDiff sets what is new and clears what went', () => {
    const ctx = smallContext();
    const a = desiredFeatureState(ctx, { kind: 'edge', id: 'L' }, []);
    const b = desiredFeatureState(ctx, { kind: 'junction', id: 'b' }, []);
    const diff = featureStateDiff(a, b);
    expect(diff.set).toEqual([{ source: SRC.junctions, id: 'b', key: 'selected' }]);
    expect(diff.clear).toEqual([{ source: SRC.edges, id: 'L', key: 'selected' }]);
    expect(featureStateDiff(a, a)).toEqual({ set: [], clear: [] });
  });

  it('setData replaces source data and later layers read it', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels, imageFactory });
    const data = edgeSourceData(smallRoads(), smallContext());
    overlay.setData({ [SRC.edges]: data });
    expect(map.sources.get(SRC.edges)?.data).toBe(data);
    expect(map.sources.get(SRC.edges)?.setDataCalls).toBe(1);
  });

  it('unmount removes every layer and source', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels, imageFactory });
    overlay.dispose();
    expect(map.layers).toEqual([]);
    expect(map.sources.size).toBe(0);
    expect(map.handlers.get('style.load')?.size ?? 0).toBe(0);
  });

  it('layers never encode meaning by color alone: dashes, arrows and icons are present', () => {
    const plan = networkLayers(labels);
    const byId = new Map(plan.map((p) => [p.spec.id, p.spec]));
    expect(byId.get(LAYER.edgesContext)?.paint?.['line-dasharray']).toBeDefined();
    expect(byId.get(LAYER.changesOutline)?.paint?.['line-dasharray']).toBeDefined();
    expect(byId.get(LAYER.changesArrows)?.layout?.['icon-image']).toBeDefined();
    expect(byId.get(LAYER.signals)?.layout?.['icon-image']).toBe('ed-signal');
    expect(byId.get(LAYER.previewLabel)?.layout?.['text-field']).toBe(
      'AI-suggested, not simulated',
    );
  });

  it('boundsOfFeatures covers the named features and is null for unknown IDs', () => {
    const roads = smallRoads();
    expect(boundsOfFeatures(roads, ['nope'])).toBeNull();
    const [[w, s], [e, n]] = must(boundsOfFeatures(roads, ['E', 'b']));
    expect(w).toBeLessThan(e);
    expect(s).toBeLessThanOrEqual(n);
  });
});

describe('Feature: 2d-editor map clicks (Requirements 8.1 to 8.3)', () => {
  it('a click inside the index that reaches no feature clears the selection and announces it', () => {
    expect(
      clickToEvent(FEATURE_INDEX_STUB, 'net-unit-0001', { lng: -116.9965, lat: 32.5004 }),
    ).toEqual({
      type: 'selectionCleared',
      announce: 'noFeature',
    });
  });

  it('a click on a road segment selects it; the reducer normalizes a twin to its canonical side', () => {
    const event = clickToEvent(FEATURE_INDEX_STUB, 'net-unit-0001', { lng: -116.9995, lat: 32.5 });
    expect(event).toMatchObject({ type: 'select', selection: { kind: 'edge' } });
  });

  it('a match from another network revision is rejected (8.3)', () => {
    expect(
      clickToEvent(FEATURE_INDEX_STUB, 'net-other-0002', { lng: -116.9995, lat: 32.5 }),
    ).toEqual({
      type: 'networkMismatchOnClick',
    });
  });

  it('a click with a non-finite point is ignored', () => {
    expect(
      clickToEvent(FEATURE_INDEX_STUB, 'net-unit-0001', { lng: Number.NaN, lat: 0 }),
    ).toBeNull();
  });
});
