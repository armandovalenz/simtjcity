---
name: maplibre-threejs-overlay
description: Drawing SimTJ City vehicles with Three.js inside a MapLibre GL JS v6 map through a custom layer — sharing the map's WebGL2 context, Mercator placement from WGS84, one InstancedMesh per vehicle type, driving it from the Simulation_Clock instead of frame time, disposal on onRemove, context loss, and measuring fps. Use when building or debugging the 3d-playback Vehicle_Layer, or when vehicles are missing, misplaced, flickering, or slow.
---

# MapLibre + Three.js vehicle overlay

Project skill for `3d-playback` (`apps/web/src/features/playback/`). It encodes
the rules that keep the Vehicle_Layer correct. Requirements in
`.kiro/specs/3d-playback/requirements.md` win over this file.

Upstream references: MapLibre
[`CustomLayerInterface`](https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface),
the Three.js guide for AI tools at `https://threejs.org/docs/llms.txt`, and the
`maplibre-v6-migration` and `maplibre-source-wiring` skills in this repo.

## When to use

- Creating or changing the Vehicle_Layer or anything that draws into the map
  with Three.js.
- Vehicles appear at the wrong place, at the wrong scale, upside down, or
  flicker against buildings.
- Frame rate drops, memory grows across replays, or the map goes blank after a
  GPU reset.

Not for: building extrusions (a plain MapLibre `fill-extrusion` layer, see
`maplibre-cartography` for layer order), the per-edge congestion layer (a
MapLibre `line` layer), or anything in the 2D editor.

## Architecture rules

1. **One WebGL context.** The Vehicle_Layer is a MapLibre custom layer
   (`type: 'custom'`, `renderingMode: '3d'`). It creates its
   `THREE.WebGLRenderer` in `onAdd` from the map's canvas and the `gl` argument.
   Never create a second canvas or a second context.
2. **Use the WebGL renderer.** MapLibre owns a WebGL2 context. `WebGPURenderer`
   cannot share it.
3. **Keep the map in charge of GL state.** Set `renderer.autoClear = false`.
   Call `renderer.resetState()` before `renderer.render(...)` on every frame.
   MapLibre's `render` contract only guarantees blending and depth state, and
   assumes premultiplied alpha.
4. **Keep Three.js out of the pure core.** `packages/playback` (Chunk_Decoder,
   Simulation_Clock, Interpolator) imports neither Three.js nor MapLibre. The
   layer only reads `Interpolator` output and writes instance matrices.
5. **Render from the clock, not from the frame.** On each frame the layer asks
   the Simulation_Clock for `t`, asks the Interpolator for positions at `t`,
   updates instances, then calls `map.triggerRepaint()` only while playing.
   Never derive simulation time from `performance.now()` deltas inside the layer;
   the playback feature advances the clock and the layer just reads it.

## Placement: WGS84 to the map camera

Trajectories arrive in WGS84 `[longitude, latitude]` (SUMO x/y never reaches the
browser). For a city-sized area on the flat Mercator map:

```ts
import maplibregl from 'maplibre-gl'; // v6 is ESM-only: use named or namespace imports per the v6 skill
import * as THREE from 'three';

// One origin per study area, e.g. the Zona Río fixture centre.
const origin = maplibregl.MercatorCoordinate.fromLngLat(originLngLat, 0);
const metersToMercator = origin.meterInMercatorCoordinateUnits();

// Scene units are metres, east = +x, north = +y, up = +z, relative to origin.
function lngLatToLocal([lng, lat]: [number, number], out: THREE.Vector3): THREE.Vector3 {
  const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
  return out.set(
    (m.x - origin.x) / metersToMercator,
    -(m.y - origin.y) / metersToMercator, // Mercator y grows south
    0,
  );
}

// Applied once per frame to the camera, not per vehicle.
const originMatrix = new THREE.Matrix4()
  .makeTranslation(origin.x, origin.y, origin.z)
  .scale(new THREE.Vector3(metersToMercator, -metersToMercator, metersToMercator));
```

- Positions are stored relative to one origin in metres. That keeps float32
  precision; absolute Mercator values (≈0.27, 0.42) lose centimetres.
- Precompute `lngLatToLocal` for each decoded frame once, in a worker or at
  decode time, not on every frame.
- Heading: SUMO and the contract use degrees clockwise from north. In this frame
  that is `rotation.z = -headingDeg * Math.PI / 180` for a model whose nose
  points +y.
- **Terrain (D-13, visual only).** Trajectories have no `z`. When the terrain is
  on, each vehicle's base height comes from the pure `Height_Placement` function
  in `packages/playback`: sampled elevation × `TERRAIN_EXAGGERATION`, or 0 when
  off. Set `z = height` in `lngLatToLocal`, in metres like x and y. Sample
  through `map.queryTerrainElevation`, and check against the pinned v6 version
  whether it already applies exaggeration, so it is applied exactly once
  (3d-playback A-14). Sample on frame updates, not per vehicle per render, and
  reuse the last height when a tile is not loaded yet.
- Globe projection is out of scope for MVP. If it is ever enabled, this
  placement is wrong and needs a projection-aware path.

## Render method

```ts
render({ modelViewProjectionMatrix }) {
  const mvp = new THREE.Matrix4().fromArray(modelViewProjectionMatrix);
  this.camera.projectionMatrix = mvp.multiply(originMatrix);
  this.renderer.resetState();
  this.renderer.render(this.scene, this.camera);
}
```

- Check the exact `render` argument shape against the pinned MapLibre version
  before relying on it. v6 passes an options object; older code passed
  `(gl, matrix)`.
- The camera is a plain `THREE.Camera` with `matrixAutoUpdate = false`. Do not
  use `PerspectiveCamera` math; the map supplies the projection.
- Disable frustum culling on InstancedMesh (`frustumCulled = false`) or keep its
  bounding sphere current. A stale bounding sphere makes the whole fleet vanish.

## Instancing

- One `THREE.InstancedMesh` per `vehicleType`, created with capacity
  `MAX_TELEMETRY_VEHICLES` or the run's maximum concurrent vehicles. Draw calls
  scale with vehicle types, not vehicles (3d-playback requirement).
- Each frame: `mesh.count = visibleCount`, write matrices with `setMatrixAt`,
  then `mesh.instanceMatrix.needsUpdate = true`. Reuse one scratch `Matrix4`,
  `Vector3` and `Quaternion`; allocate nothing per vehicle per frame.
- Set `instanceMatrix.setUsage(THREE.DynamicDrawUsage)`.
- glTF/GLB models are allowed (ADR-014 in `docs/ARCHITECTURE_V2.md`). Use only
  CC0 or per-asset approved licences, record each file in the feature's
  `assets/LICENSES.md`, load models when 3D playback opens (not at app start),
  and keep them instanced: take the mesh geometry and material from the loaded
  model and draw it with one `InstancedMesh` per model variant. Scale each
  vehicle model to its SUMO vType length. Buildings still come from the tile
  style. Box geometry remains the fallback when a model fails to load.
- Colour per instance with `setColorAt` only where a non-colour cue also exists
  (accessibility rule in the spec).

## Lifecycle and failure

- `onRemove(map, gl)`: dispose every geometry, material and texture, call
  `renderer.dispose()`, and drop references. Replaying a second run must not grow
  GPU memory; check `renderer.info.memory` before and after in a test.
- Listen for `webglcontextlost` and `webglcontextrestored` on the map. On loss,
  stop repainting and show the spec's error text. On restore, rebuild renderer,
  geometries and materials from retained decoded data.
- Never swallow a render exception. Report it through the Client_Logger with
  `runId` and keep the LIVE/REPLAY label visible.

## Testing

- Property tests (fast-check) belong to `packages/playback`: clock equivalence,
  interpolation bounds, heading shortest-arc. The layer itself is not a PBT
  target (`testing.md`).
- Unit-test `lngLatToLocal` and heading conversion as pure functions, including a
  round-trip property back to WGS84 within a stated tolerance.
- Layer tests run against a fake map with a stubbed `gl` and assert instance
  counts and matrices, not pixels.
- Performance is measured, not asserted: record fps, frame time, vehicle count,
  browser, GPU and machine in the G4 evidence. Targets stay hypotheses until a
  number is recorded.

## Common failures

| Symptom | Likely cause |
|---|---|
| Nothing draws, no error | Missing `resetState()`, `frustumCulled` with a stale bounding sphere, or `mesh.count` left at 0 |
| Map tiles disappear when vehicles draw | `autoClear` left `true`, or a second renderer clearing the canvas |
| Vehicles mirrored north/south | The y flip is applied in only one of `lngLatToLocal` and `originMatrix`, or in neither. Both flips are required, and together they cancel |
| Vehicles jitter at high zoom | Absolute Mercator coordinates in float32 instead of origin-relative metres |
| Vehicles float or sink with terrain on | Height not sampled, exaggeration applied twice or not at all, or a stale height kept after the toggle |
| Vehicles drawn over buildings that should hide them | `renderingMode` not `'3d'`, so the depth buffer is not shared |
| Memory grows per replay | `onRemove` not disposing, or layers added without removing the previous one |
| Playback speed depends on monitor refresh rate | Time derived from frame deltas instead of the Simulation_Clock |
