import { SCENE_LAYER_IDS, SCENE_LAYER_ORDER, SCENE_SOURCE_IDS } from '@simtj/playback';
import { describe, expect, it, vi } from 'vitest';
import { BASE_STYLE, FakeSceneMap } from '../testing/fake-scene-map';
import {
  ALL_SCENE_LAYER_IDS,
  chooseSceneAnchor,
  GROUP_LAYERS,
  HEAD_LAYER_IDS,
  markingWidthExpression,
  mountScene,
  mountSimplifiedRoads,
  removeSceneLayers,
} from './scene-layers';

const data = {
  surfaces: { type: 'FeatureCollection', features: [] },
  markings: { type: 'FeatureCollection', features: [] },
  arrows: { type: 'FeatureCollection', features: [] },
  heads: { type: 'FeatureCollection', features: [] },
};
const options = (over: Partial<Parameters<typeof mountScene>[2]> = {}) => ({
  latitude: 32.5,
  headsEnabled: true,
  onAnchorMissing: vi.fn(),
  ...over,
});

describe('scene layers', () => {
  it('adds the layers bottom to top below the building layer, ids prefixed scene- (12.1, 12.6)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    mountScene(map, data, options());
    const ids = map.ids();
    const scene = ids.filter((id) => id.startsWith('scene-'));
    expect(scene).toEqual([...SCENE_LAYER_ORDER.slice(0, 6), ...Object.values(HEAD_LAYER_IDS)]);
    expect(ids.indexOf('scene-surface-lane')).toBeLessThan(ids.indexOf('building'));
    expect(ids.indexOf(HEAD_LAYER_IDS.unknown)).toBeLessThan(ids.indexOf('building'));
    expect(ids.indexOf('roads')).toBeLessThan(ids.indexOf('scene-surface-lane'));
    expect([...map.sources.keys()].every((id) => id.startsWith('scene-'))).toBe(true);
    for (const spec of ALL_SCENE_LAYER_IDS) expect(spec.startsWith('scene-')).toBe(true);
  });

  it('keeps the vehicle layer above every scene layer when it is added last (12.2)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    mountScene(map, data, options());
    // The vehicle layer is added before the first symbol layer, after the scene.
    map.addLayer({ id: 'simtj-pb-vehicles', type: 'custom' }, 'labels');
    const ids = map.ids();
    expect(ids.indexOf('simtj-pb-vehicles')).toBeGreaterThan(ids.indexOf(HEAD_LAYER_IDS.unknown));
    expect(ids.indexOf('simtj-pb-vehicles')).toBeGreaterThan(ids.indexOf('building'));
  });

  it('goes below an already mounted playback layer, so the scene never covers the vehicles', () => {
    const style = [
      ...BASE_STYLE.slice(0, 3),
      { id: 'simtj-pb-buildings', type: 'fill-extrusion' },
      { id: 'simtj-pb-vehicles', type: 'custom' },
      BASE_STYLE[3] as (typeof BASE_STYLE)[number],
    ];
    const map = new FakeSceneMap(style);
    mountScene(map, data, options());
    const ids = map.ids();
    expect(ids.indexOf(HEAD_LAYER_IDS.unknown)).toBeLessThan(ids.indexOf('simtj-pb-buildings'));
    expect(ids.indexOf('simtj-pb-vehicles')).toBeGreaterThan(ids.indexOf(HEAD_LAYER_IDS.unknown));
  });

  it('puts an already mounted congestion overlay back under the markings (28.4)', () => {
    const style = [
      ...BASE_STYLE.slice(0, 3),
      { id: 'simtj-pb-congestion', type: 'line' },
      BASE_STYLE[3] as (typeof BASE_STYLE)[number],
    ];
    const map = new FakeSceneMap(style);
    mountScene(map, data, options());
    const ids = map.ids();
    expect(ids.indexOf('simtj-pb-congestion')).toBeGreaterThan(ids.indexOf('scene-surface-lane'));
    expect(ids.indexOf('simtj-pb-congestion')).toBeLessThan(ids.indexOf('scene-marking-solid'));
  });
  it('inserts above the last layer and logs once when there is no anchor (12.4)', () => {
    const onAnchorMissing = vi.fn();
    const map = new FakeSceneMap([{ id: 'water', type: 'fill' }]);
    const scene = mountScene(map, data, options({ onAnchorMissing }));
    scene.ensure();
    expect(map.ids()[0]).toBe('water');
    expect(map.ids().length).toBe(1 + ALL_SCENE_LAYER_IDS.length - 1);
    expect(onAnchorMissing).toHaveBeenCalledTimes(1);
    expect(chooseSceneAnchor([])).toEqual({ beforeId: undefined, missing: true });
  });

  it('is idempotent and does not duplicate ids after a style reload (12.5)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const scene = mountScene(map, data, options());
    scene.ensure();
    expect(map.ids().filter((id) => id === 'scene-surface-lane')).toHaveLength(1);
    map.reloadStyle(BASE_STYLE);
    map.emit('styledata');
    const ids = map.ids();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('scene-surface-lane');
    expect(map.sources.has(SCENE_SOURCE_IDS.surfaces)).toBe(true);
  });

  it('reapplies head states after a style reload', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const scene = mountScene(map, data, options());
    scene.setHeadAppearances([{ headId: 'J:0', appearance: 'green' }]);
    map.featureStates.length = 0;
    map.reloadStyle(BASE_STYLE);
    map.emit('styledata');
    expect(map.featureStates).toEqual([
      { source: SCENE_SOURCE_IDS.heads, id: 'J:0', state: { appearance: 'green' } },
    ]);
  });

  it('removes layers, sources and images, twice without error (12.5)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const scene = mountScene(map, data, options());
    scene.remove();
    scene.remove();
    removeSceneLayers(map);
    expect(map.ids()).toEqual(BASE_STYLE.map((l) => l.id));
    expect(map.sources.size).toBe(0);
    expect(map.images.size).toBe(0);
  });

  it('a switch changes only the visibility of its own layers (17.2)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const scene = mountScene(map, data, options());
    scene.setGroupVisible('arrows', false);
    expect(map.visibility.get(SCENE_LAYER_IDS.arrows)).toBe('none');
    for (const id of [...GROUP_LAYERS.lanes, ...GROUP_LAYERS.signals]) {
      expect(map.visibility.get(id)).toBe('visible');
    }
    scene.setGroupVisible('signals', false);
    for (const id of GROUP_LAYERS.signals) expect(map.visibility.get(id)).toBe('none');
    expect(map.visibility.get(SCENE_LAYER_IDS.surfaceLane)).toBe('visible');
  });

  it('hides the heads for a network without signals even when the switch is on (10.2)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    mountScene(map, data, options({ headsEnabled: false }));
    for (const id of GROUP_LAYERS.signals) expect(map.visibility.get(id)).toBe('none');
  });

  it('updates the feature state of the changed heads only (8.8)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const scene = mountScene(map, data, options());
    scene.setHeadAppearances([
      { headId: 'J:0', appearance: 'red' },
      { headId: 'J:3', appearance: 'yellow' },
    ]);
    expect(map.setFeatureState).toHaveBeenCalledTimes(2);
  });

  it('draws the simplified roads and removes them, below the anchor (3.1)', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const off = mountSimplifiedRoads(
      map,
      [
        {
          id: 'E1',
          coordinates: [
            [-117, 32.5],
            [-117, 32.51],
          ],
        },
      ],
      {
        onAnchorMissing: vi.fn(),
      },
    );
    expect(map.ids().indexOf(SCENE_LAYER_IDS.roads)).toBeLessThan(map.ids().indexOf('building'));
    off();
    expect(map.ids()).toEqual(BASE_STYLE.map((l) => l.id));
    expect(map.sources.size).toBe(0);
  });

  it('computes a marking width that is 0.15 m on the ground at zoom 17 and doubles per zoom', () => {
    const expr = markingWidthExpression(32.5) as [
      string,
      unknown,
      unknown,
      number,
      number,
      number,
      number,
    ];
    const w17 = expr[4];
    const w22 = expr[6];
    const metersPerPixel = (78271.517 * Math.cos((32.5 * Math.PI) / 180)) / 2 ** 17;
    expect(w17 * metersPerPixel).toBeCloseTo(0.15, 6);
    expect(w22 / w17).toBeCloseTo(32, 6);
  });
});

describe('removal after the map was removed by its provider', () => {
  const gone = (): never => {
    throw new TypeError("Cannot read properties of undefined (reading 'getImage')");
  };
  const removedMap = (): FakeSceneMap => {
    const map = new FakeSceneMap(BASE_STYLE);
    mountScene(map, data, options()).remove();
    return Object.assign(map, { hasImage: gone, getLayer: gone, getSource: gone });
  };

  it('remove() does not throw and stays idempotent when hasImage/getLayer/getSource throw', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const handle = mountScene(map, data, options());
    Object.assign(map, { hasImage: gone, getLayer: gone, getSource: gone });
    expect(() => {
      handle.remove();
    }).not.toThrow();
    expect(() => {
      handle.remove();
    }).not.toThrow();
  });

  it('removeSceneLayers and the roads remover tolerate a removed map and repeat safely', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    const removeRoads = mountSimplifiedRoads(map, [], { onAnchorMissing: vi.fn() });
    Object.assign(map, { hasImage: gone, getLayer: gone, getSource: gone });
    expect(() => {
      removeSceneLayers(map);
    }).not.toThrow();
    expect(() => {
      removeRoads();
    }).not.toThrow();
    expect(() => {
      removeRoads();
    }).not.toThrow();
    expect(() => {
      removeSceneLayers(removedMap());
    }).not.toThrow();
  });

  it('still surfaces an error that is not a removed-map TypeError', () => {
    const map = new FakeSceneMap(BASE_STYLE);
    mountScene(map, data, options());
    map.getLayer = (): never => {
      throw new Error('boom');
    };
    expect(() => {
      removeSceneLayers(map);
    }).toThrow('boom');
  });
});
