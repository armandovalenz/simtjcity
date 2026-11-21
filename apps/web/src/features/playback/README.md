# apps/web/src/features/playback

Placeholder created by `repo-scaffold`.

- **Owner:** `3d-agent` (development agent), spec `3d-playback`.
- **Holds:** the 3D scene and replay.

Do not import from sibling feature directories.

## SUMO scene (`scene/`, spec `3d-sumo-scene`)

The 3D replay draws the network the way SUMO has it: lane, junction and connection surfaces, lane
markings and direction arrows from `NetworkGeometry`, signal heads colored from the real SUMO signal
chunks, a vehicle class legend and a transit note. The pure builders are in `@simtj/playback`
(`scene/`); this directory holds the geometry loader and worker, the `scene-*` MapLibre layers, the
signals controller, the switches, notes and legend, and `SceneModule`, which `PlaybackView3D` mounts
inside the map for a replayable run only.

- Layers: `scene-surface-*`, `scene-marking-*`, `scene-arrows`, `scene-heads-<appearance>`, inserted
  below the lowest playback layer already mounted (else below the first building or label layer); the
  Vehicle_Layer stays on top. Signal heads are one symbol layer per appearance, because MapLibre
  feature state cannot drive a layout property.
- Signals: the only source of a head color is the Signal_Timeline at the Simulation_Clock time. A run
  without `signalStateKeys` (or a chunk that fails its checksum or contract) is Poles_Only_Mode with
  the unavailable note; nothing is ever derived from vehicles or a fixed cycle.
- Strings: `scene-catalog.ts` holds the `playback.scene.*` strings until the shell catalog has them
  (request X-01); the shell value wins once it exists.
- The areaId for the artifact endpoint comes from the run's scenario (`scenariosGet`), as in `use-roads`.
