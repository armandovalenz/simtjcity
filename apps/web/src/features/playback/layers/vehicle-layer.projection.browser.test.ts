// Vehicle_Layer projection on a REAL MapLibre map with a real WebGL2 context (software rendering).
// maplibre-gl v6 hands a custom layer two matrices: `modelViewProjectionMatrix` takes world pixels
// and `defaultProjectionData.mainMatrix` takes Mercator units. The layer places meshes in Mercator
// units (via `originMatrix`), so it must use `mainMatrix`. With the wrong matrix every vehicle
// collapses to a point and nothing is drawn, with no console error. This test projects a known
// lngLat through the camera matrix the layer actually gives three.js and compares the result with
// `map.project()`, which is MapLibre's own answer.
import type { SimulationClock } from '@simtj/playback';
import type { StyleSpecification } from 'maplibre-gl';
import { Vector3, type Camera } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { createMap, type MlMap } from '../../../shared/map/maplibre';
import { createVehicleLayer, type VehicleLayer } from './vehicle-layer';
import { LAYER_IDS } from './layer-ids';
import { createPlacement, lngLatToLocal, type LngLat } from './placement';

const ORIGIN: LngLat = [-117.0175, 32.525];
const WIDTH = 400;
const HEIGHT = 300;
// float32 uploads plus perspective division: 1e-3 NDC is 0.2 px on a 400 px canvas.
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

function mountLayer(map: MlMap): VehicleLayer {
  const clock = { snapshot: () => ({ timeSeconds: 0 }) } as unknown as Pick<
    SimulationClock,
    'snapshot'
  >;
  const layer = createVehicleLayer({
    id: LAYER_IDS.vehicles,
    origin: ORIGIN,
    clock,
    elevation: () => null,
    onError: (e) => {
      throw e instanceof Error ? e : new Error(String(e));
    },
    onUnknownTypes: () => undefined,
    onFrameStats: () => undefined,
    nowMs: () => 0,
  });
  map.addLayer(layer);
  return layer;
}

/** Renders one frame and returns the camera three.js drew the scene with. */
async function captureCamera(map: MlMap, layer: VehicleLayer): Promise<Camera> {
  const renderer = layer.renderer();
  if (renderer === null) throw new Error('layer was not added to the map');
  const original = renderer.render.bind(renderer);
  const seen: Camera[] = [];
  renderer.render = (scene, camera) => {
    // Copy: the layer reuses its camera matrices on the next frame.
    const copy = camera.clone();
    copy.projectionMatrix.copy(camera.projectionMatrix);
    seen.push(copy);
    original(scene, camera);
  };
  map.triggerRepaint();
  await new Promise<void>((resolve) => {
    map.once('render', () => {
      resolve();
    });
  });
  renderer.render = original;
  const last = seen.at(-1);
  if (last === undefined) throw new Error('the layer did not render a frame');
  return last;
}

describe('Vehicle_Layer projection on a real map', () => {
  it.each([
    { pitch: 0, bearing: 0 },
    { pitch: 60, bearing: 30 },
  ])(
    'places a lngLat where map.project() puts it (pitch $pitch, bearing $bearing)',
    async ({ pitch, bearing }) => {
      const map = await realMap(pitch, bearing);
      const layer = mountLayer(map);
      const camera = await captureCamera(map, layer);

      const lngLat: LngLat = [ORIGIN[0] + 0.0002, ORIGIN[1] + 0.00015];
      const local = new Float64Array(3);
      lngLatToLocal(createPlacement(ORIGIN), lngLat, 0, local);
      const ndc = new Vector3(local[0], local[1], local[2]).applyMatrix4(camera.projectionMatrix);

      const px = map.project([lngLat[0], lngLat[1]]);
      const expectedX = (2 * px.x) / WIDTH - 1;
      const expectedY = 1 - (2 * px.y) / HEIGHT;

      expect(Math.abs(expectedX)).toBeLessThan(1);
      expect(Math.abs(expectedY)).toBeLessThan(1);
      expect(Math.abs(ndc.x - expectedX)).toBeLessThan(NDC_TOLERANCE);
      expect(Math.abs(ndc.y - expectedY)).toBeLessThan(NDC_TOLERANCE);
    },
  );
});
