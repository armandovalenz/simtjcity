// Pedestrian_Layer projection on a REAL MapLibre map with a real WebGL2 context (software rendering).
// maplibre-gl v6: `modelViewProjectionMatrix` takes world pixels, `defaultProjectionData.mainMatrix`
// takes Mercator units. The layer places meshes in Mercator units, so it must use `mainMatrix`; with the
// wrong one every figure collapses to a point with no console error. This projects a known lngLat
// through the camera the layer gives three.js and compares it with `map.project()` (same method as
// `vehicle-layer.projection.browser.test.ts`).
import { planPedestrians } from '@simtj/playback';
import type { StyleSpecification } from 'maplibre-gl';
import { Vector3, type Camera } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { createMap, type MlMap } from '../../../shared/map/maplibre';
import { createPedestrianLayer, type PedestrianLayer } from './pedestrian-layer';
import { LAYER_IDS } from './layer-ids';
import { createPlacement, lngLatToLocal, type LngLat } from './placement';

const ORIGIN: LngLat = [-117.0175, 32.525];
const WIDTH = 400;
const HEIGHT = 300;
const NDC_TOLERANCE = 1e-3;
const STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dddddd' } }],
};
const maps: MlMap[] = [];
afterEach(() => {
  for (const m of maps.splice(0)) m.remove();
  document.body.replaceChildren();
});

async function realMap(pitch: number, bearing: number): Promise<MlMap> {
  const container = document.createElement('div');
  container.style.width = `${String(WIDTH)}px`;
  container.style.height = `${String(HEIGHT)}px`;
  document.body.append(container);
  const map = createMap({
    container,
    style: STYLE,
    center: [ORIGIN[0] + 0.0001, ORIGIN[1] + 0.0001],
    zoom: 17,
    pitch,
    bearing,
  });
  maps.push(map);
  await new Promise<void>((resolve) => {
    map.once('load', () => {
      resolve();
    });
  });
  return map;
}

function mountLayer(map: MlMap): PedestrianLayer {
  const layer = createPedestrianLayer({
    id: LAYER_IDS.pedestrians,
    origin: ORIGIN,
    clock: { snapshot: () => ({ timeSeconds: 0, speed: 1 }) },
    elevation: () => null,
    reducedMotion: () => false,
    onError: (e) => {
      throw e instanceof Error ? e : new Error(String(e));
    },
    // The projection fix is the same for both paths; the plain figures keep this test model-free.
    useModels: false,
  });
  map.addLayer(layer);
  return layer;
}

describe('Pedestrian_Layer projection on a real map', () => {
  it.each([
    { pitch: 0, bearing: 0 },
    { pitch: 60, bearing: 30 },
  ])(
    'places a lngLat where map.project() puts it (pitch $pitch, bearing $bearing)',
    async ({ pitch, bearing }) => {
      const map = await realMap(pitch, bearing);
      const layer = mountLayer(map);
      // Figures only draw once a plan exists, so give the layer one edge's worth of walkers.
      layer.setPlan(
        planPedestrians({
          runId: 'run-local-42-d6864ce0',
          edges: [
            {
              id: 'e0',
              coords: [
                [ORIGIN[0], ORIGIN[1]],
                [ORIGIN[0], ORIGIN[1] + 0.001],
              ],
            },
          ],
          maxCount: 6,
          perKilometer: 60,
        }),
      );
      const renderer = layer.renderer();
      if (renderer === null) throw new Error('layer was not added to the map');
      const original = renderer.render.bind(renderer);
      const seen: Camera[] = [];
      renderer.render = (scene, camera) => {
        const copy = camera.clone();
        copy.projectionMatrix.copy(camera.projectionMatrix);
        seen.push(copy);
        original(scene, camera);
      };
      for (let n = 0; n < 5 && seen.length === 0; n += 1) {
        map.triggerRepaint();
        await new Promise<void>((resolve) => {
          map.once('render', () => {
            resolve();
          });
        });
      }
      renderer.render = original;
      const camera = seen.at(-1);
      if (camera === undefined) throw new Error('the layer did not render a frame');
      const lngLat: LngLat = [ORIGIN[0] + 0.0002, ORIGIN[1] + 0.00015];
      const local = new Float64Array(3);
      lngLatToLocal(createPlacement(ORIGIN), lngLat, 0, local);
      const ndc = new Vector3(local[0], local[1], local[2]).applyMatrix4(camera.projectionMatrix);
      const px = map.project([lngLat[0], lngLat[1]]);
      expect(Math.abs(ndc.x - ((2 * px.x) / WIDTH - 1))).toBeLessThan(NDC_TOLERANCE);
      expect(Math.abs(ndc.y - (1 - (2 * px.y) / HEIGHT))).toBeLessThan(NDC_TOLERANCE);
    },
  );
});
