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

## Rules

- Skills are guidance. Specs and steering win when they disagree.
- Add a skill only if it is Markdown only, openly licensed, from a maintained
  source, and fits the locked stack in `tech.md`. No install scripts.
