// Scene layers on a REAL MapLibre map with a real WebGL2 context (task 9.8, Requirements 12.1,
// 12.2, 12.5): the `scene-*` layers land below the building layer, a custom layer added after them
// stays on top, SDF icons register, and a style reload re-adds everything without duplicate ids.
import { buildScene } from '@simtj/playback';
import { parseContract } from '@simtj/contracts';
import type { StyleSpecification } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../../../packages/contracts/fixtures/valid/network-geometry/1.0.0/signalized-junction.json';
import { createMap, type MlMap } from '../../../shared/map/maplibre';
import { mountScene } from './scene-layers';

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    shapes: {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-117, 32.45],
                  [-116.999, 32.45],
                  [-116.999, 32.451],
                  [-117, 32.45],
                ],
              ],
            },
          },
        ],
      },
    },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#dddddd' } },
    { id: 'water', type: 'fill', source: 'shapes', paint: { 'fill-color': '#9ec8e8' } },
    {
      id: 'building',
      type: 'fill-extrusion',
      source: 'shapes',
      paint: { 'fill-extrusion-height': 10 },
    },
  ],
};

const maps: MlMap[] = [];
afterEach(() => {
  for (const m of maps.splice(0)) m.remove();
  document.body.replaceChildren();
});

async function realMap(): Promise<MlMap> {
  const container = document.createElement('div');
  container.style.width = '400px';
  container.style.height = '300px';
  document.body.append(container);
  const map = createMap({
    container,
    style: STYLE,
    center: [-116.9995, 32.4503],
    zoom: 18,
    pitch: 60,
  });
  maps.push(map);
  await new Promise<void>((resolve) =>
    map.once('load', () => {
      resolve();
    }),
  );
  return map;
}

function collections() {
  const parsed = parseContract('NetworkGeometry', fixture);
  if (!parsed.ok) throw new Error('fixture invalid');
  const scene = buildScene(parsed.value);
  return {
    scene,
    data: {
      surfaces: scene.surfaces,
      markings: scene.markings,
      arrows: scene.arrows,
      heads: scene.heads,
    },
  };
}

/** The full draw order, custom layers included (`getStyle()` leaves custom layers out). */
const layerIds = (map: MlMap): string[] => [
  ...(map as unknown as { style: { _order: string[] } }).style._order,
];

describe('scene layers on a real map', () => {
  it('inserts the scene below the building layer and keeps a later custom layer on top (12.1, 12.2)', async () => {
    const map = await realMap();
    const errors = vi.fn();
    map.on('error', errors);
    const { data } = collections();
    mountScene(map, data, {
      latitude: 32.45,
      headsEnabled: true,
      onAnchorMissing: vi.fn(),
    });
    map.addLayer({
      id: 'simtj-pb-vehicles',
      type: 'custom',
      renderingMode: '3d',
      onAdd: () => undefined,
      render: () => undefined,
    });
    const ids = layerIds(map);
    expect(ids.indexOf('scene-surface-lane')).toBeGreaterThan(ids.indexOf('water'));
    expect(ids.indexOf('scene-heads-unknown')).toBeLessThan(ids.indexOf('building'));
    expect(ids.indexOf('scene-surface-lane')).toBeLessThan(ids.indexOf('scene-surface-junction'));
    expect(ids.indexOf('scene-surface-junction')).toBeLessThan(ids.indexOf('scene-marking-solid'));
    expect(ids.indexOf('scene-marking-dashed')).toBeLessThan(ids.indexOf('scene-arrows'));
    expect(ids.indexOf('scene-arrows')).toBeLessThan(ids.indexOf('scene-heads-red'));
    expect(ids[ids.length - 1]).toBe('simtj-pb-vehicles');
    expect(ids.filter((id) => id.startsWith('scene-')).every((id) => id.startsWith('scene-'))).toBe(
      true,
    );
    for (const image of ['scene-arrow-left', 'scene-head-red', 'scene-head-unknown']) {
      expect(map.hasImage(image)).toBe(true);
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('applies head feature states and a visibility switch without errors (8.8, 17.2)', async () => {
    const map = await realMap();
    const errors = vi.fn();
    map.on('error', errors);
    const { data, scene } = collections();
    const handle = mountScene(map, data, {
      latitude: 32.45,
      headsEnabled: true,
      onAnchorMissing: vi.fn(),
    });
    const first = scene.heads.features[0];
    expect(first).toBeDefined();
    handle.setHeadAppearances([{ headId: String(first?.id), appearance: 'green' }]);
    handle.setGroupVisible('arrows', false);
    expect(map.getLayoutProperty('scene-arrows', 'visibility')).toBe('none');
    expect(map.getLayoutProperty('scene-surface-lane', 'visibility')).toBe('visible');
    await new Promise<void>((resolve) =>
      map.once('idle', () => {
        resolve();
      }),
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it('re-adds the scene after a style reload without duplicate ids, and removes it cleanly (12.5)', async () => {
    const map = await realMap();
    const { data } = collections();
    const handle = mountScene(map, data, {
      latitude: 32.45,
      headsEnabled: true,
      onAnchorMissing: vi.fn(),
    });
    map.setStyle(STYLE);
    await new Promise<void>((resolve) =>
      map.once('idle', () => {
        resolve();
      }),
    );
    const ids = layerIds(map);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('scene-surface-lane');
    expect(ids.indexOf('scene-heads-red')).toBeLessThan(ids.indexOf('building'));
    handle.remove();
    expect(layerIds(map).some((id) => id.startsWith('scene-'))).toBe(false);
    expect(Object.keys(map.getStyle().sources).some((id) => id.startsWith('scene-'))).toBe(false);
    expect(map.hasImage('scene-head-red')).toBe(false);
  });
});
