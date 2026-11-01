# Skills

Markdown skills that Kiro development agents load on demand. Product agents
never read these.

## Vendored (do not edit in place)

Copied verbatim from [maplibre/maplibre-agent-skills](https://github.com/maplibre/maplibre-agent-skills)
at commit `532edebbdb9857dad38d5f5b41f8160aab1fe9e7` (2026-10-31), MIT license.
License and notice are in `_vendor/maplibre-agent-skills/`. Checksums are in
`skills-lock.json`.

| Skill | Used for |
|---|---|
| `maplibre-source-wiring` | GeoJSON sources, `promoteId`, feature state, layer order (2D editor selection and highlight) |
| `maplibre-tile-sources` | GeoJSON versus tiles for the network overlay; basemap plus own data |
| `maplibre-cartography` | Layer order, label legibility, map accessibility |
| `maplibre-sprites-icons` | Signal and transit stop icons |
| `maplibre-fonts-glyphs` | Label fonts and Spanish diacritics with MapTiler |
| `maplibre-v6-migration` | MapLibre v6 ESM build and worker setup |
| `maplibre-terrain-rendering` | Visual terrain in the 3D replay (D-13): `raster-dem`, `setTerrain`, exaggeration |

Not vendored on purpose: `maplibre-pmtiles-patterns` (self-hosted tiles conflict
with the no-tile-copy rule),
`maplibre-mapbox-migration`, `maplibre-skill-authoring`, `maplibre-running-evals`.

Some vendored skills link to sibling skills that are not vendored. Treat those
links as upstream references.

To update: download the files at a new commit, review the diff, update the
commit and checksums here and in `skills-lock.json`, in one PR. If a skill is
wrong, report it upstream with the link at the end of each `SKILL.md`.

## Project skills

| Skill | Used for |
|---|---|
| `maplibre-threejs-overlay` | Three.js Vehicle_Layer inside the MapLibre map (3d-playback) |
| `drawio-aws-quality-critique` | Pre-flight critique for `.drawio` architecture diagrams that use the AWS `aws4` stencils. Adapted from the [Draw.io Diagram Quality Critique](https://mcpmarket.com/tools/skills/draw-io-diagram-quality-critique) skill; the AWS overrides and the effective-footprint collision model are additions. Its mechanical checker is `docs/diagrams/tools/critique_drawio.py` — kept outside `.kiro/skills/` so the skill directory stays Markdown only. |
| `game-camera-systems` | 3D replay camera: frame-rate-independent follow, deadzone, look-ahead, orbit with pitch clamp, multi-target framing, applied to the MapLibre+Three.js scene (`3d-playback`). |
| `game-vehicle-feel` | Motion "feel" for the vehicle fleet so replay reads as a living city — eased interpolation, subtle settle, visual-only polish that never touches the simulated transform or the clock. |

## Vendored from gamedev-skills (adapted, do not treat as authoritative over the overlay skill)

`game-camera-systems` and `game-vehicle-feel` are adapted from
[gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)
(disciplines `camera-systems` and `game-feel`) at commit
`19d93f97c9c1ea0f8b306e77aa81e0d3e352d3e9`, Apache-2.0. License is in
`_vendor/awesome-gamedev-agent-skills/LICENSE`; provenance and checksums (both the
upstream body and the final adapted file) are in `skills-lock.json`.

These are engine-neutral game principles with Godot/Unity examples. Each active
`SKILL.md` keeps the upstream body **verbatim** under an attribution line, with a
SimTJ City project adapter header prepended that maps the principles onto the
MapLibre+Three.js scene. The upstream `references/*.md` files are **not** vendored.

Precedence is explicit: `maplibre-threejs-overlay`, the `3d-playback` spec, and
`product.md` truthfulness rules win over anything in these two skills. In
particular: one shared WebGL2 context, render from the Simulation_Clock not frame
time, no shake on the simulated transform, and no motion exaggeration that a user
could read as observed behavior.

To update: re-fetch at a new commit, review the diff, re-prepend the adapter
header, and update the commit and both checksums here and in `skills-lock.json`,
in one PR.

## Rules

- Skills are guidance. Specs and steering win when they disagree.
- Add a skill only if it is Markdown only, openly licensed, from a maintained
  source, and fits the locked stack in `tech.md`. No install scripts.
