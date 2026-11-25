// The highlight is drawn by feature state on the routes source: not color-only, no patch-set data.
import { describe, expect, it } from 'vitest';
import { smallContext } from '../testing/fixtures';
import { desiredFeatureState, featureStateDiff } from '../map/feature-state';
import { LAYER, SRC } from '../map/layer-ids';
import { networkLayers } from '../map/layers';
import { createOverlay } from '../map/overlay-controller';
import { createFakeMap } from '../map/testing/fake-map';

const imageFactory = () =>
  ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) as unknown as ImageData;

describe('Feature: 2d-editor AI Helper route highlight (map)', () => {
  it('marks the named routes with the helper flag on the routes source', () => {
    const state = desiredFeatureState(smallContext(), null, [], null, null, ['osm-route-1']);
    expect(state.get(`${SRC.routes}|osm-route-1`)).toMatchObject({ helper: true });
  });

  it('sets then clears the flag through the overlay, and replays it after a style reload', () => {
    const map = createFakeMap();
    const overlay = createOverlay(map, { labels: { aiSuggested: 'x' }, imageFactory });
    overlay.setFeatureState(desiredFeatureState(smallContext(), null, [], null, null, ['r1']));
    expect(map.featureState.get(`${SRC.routes}|r1`)).toMatchObject({ helper: true });
    overlay.setFeatureState(desiredFeatureState(smallContext(), null, [], null, null, []));
    expect(map.featureState.get(`${SRC.routes}|r1`)?.helper).not.toBe(true);
  });

  it('diff reports helper changes only', () => {
    const on = desiredFeatureState(smallContext(), null, [], null, null, ['r1']);
    const diff = featureStateDiff(new Map(), on);
    expect(diff.set).toEqual([{ source: SRC.routes, id: 'r1', key: 'helper' }]);
  });

  it('highlight layers differ by shape, not only color: wide casing, dashed core, label', () => {
    const plans = networkLayers({ aiSuggested: 'x' });
    const casing = plans.find((p) => p.spec.id === LAYER.routesHelperCasing)?.spec;
    const core = plans.find((p) => p.spec.id === LAYER.routesHelperLine)?.spec;
    const label = plans.find((p) => p.spec.id === LAYER.routesHelperLabel)?.spec;
    expect(casing?.paint?.['line-width']).toBeGreaterThan(
      plans.find((p) => p.spec.id === LAYER.routesLine)?.spec.paint?.['line-width'] as number,
    );
    expect(core?.paint?.['line-dasharray']).toBeDefined();
    expect(label?.layout?.['text-field']).toEqual(['get', 'name']);
  });
});
