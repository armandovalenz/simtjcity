---
inclusion: fileMatch
fileMatchPattern: ["packages/geospatial/**", "containers/sumo-runner/**", "fixtures/**", "**/*.geojson", "**/*.net.xml", "**/*.sumocfg"]
---

# Geospatial and SUMO rules

Depth behind the one-line geospatial rules in `tech.md`. Sources:
`docs/DATA_MODEL.md` (spatial considerations) and `docs/ARCHITECTURE_V2.md`
(data boundaries).

## Coordinates

- GeoJSON is **WGS84, `[longitude, latitude]`**. This is the single most common
  source of silently wrong maps — latitude first produces plausible-looking
  garbage, not an error.
- Validate coordinates as finite and within the study-area bounding box. Reject
  `NaN`, `Infinity` and nulls at the boundary.
- Polygon rings must be closed (first position repeated as last).
- **SUMO uses local projected x/y, not lon/lat.** Every crossing between SUMO
  space and GeoJSON space goes through an explicit, recorded projection. Never
  pass SUMO x/y across an API boundary, and never assume a default projection.
- Record the projection parameters in the network manifest. A trajectory is
  unreplayable without the exact projection that produced it.
- Normalize vehicle heading explicitly when exporting trajectories; do not infer
  it from consecutive positions alone.

## A polygon is not a network

Importing a study area is a pipeline with validation gates, not a download:

1. **Buffer the selected polygon** before extracting OSM. Cutting exactly on the
   boundary severs approach roads and produces a graph with artificial dead ends
   and distorted routing.
2. Keep the margin network for topology correctness even where it is outside the
   user's displayed area.
3. **Validate topology** before use: connectivity, lane continuity across
   junctions, no orphan edges, no unreachable regions, signal definitions
   resolvable.
4. Mark the study area `READY` **only after** the checks pass. A failed import is
   a failed import, not a degraded success.
5. Enforce size caps — polygon area, node/edge count, extraction time. Reject
   oversized requests with a clear error rather than attempting them.

## Immutability and provenance

- Store the source OSM extract, the conversion settings, the derived network and
  the transformed display geometry as **separate immutable artifacts**. Never
  overwrite one with a later build.
- Upstream OSM is read-only forever. All changes live in patch sets.
- Stable feature IDs are **scoped to a network revision**. An `edgeId` is
  meaningless without its `networkRevisionId`.
- Preserve the OSM → SUMO edge/lane/junction ID mapping, including provenance for
  IDs that SUMO generates rather than inherits. Without it, a saved operation
  cannot be reapplied to a rebuilt network.
- The manifest records source, extraction date, extraction options, licensing and
  attribution, plus a checksum per artifact.

## Applying patch sets

- A topology change can require **regenerating SUMO routes**, not just restyling
  GeoJSON. Reversing an edge invalidates every route that traversed it.
- Validate operations against the live graph: referenced edges and junctions must
  resolve, signal phase ranges and total cycle time must be consistent, transit
  stop order must be routable in the permitted direction.
- Never apply a patch set blindly to raw OSM or to base map tiles.
- An operation that cannot be mechanically validated is rejected, with the
  affected feature IDs named in the error.

## Licensing

- OSM data is ODbL. Carry attribution through to the UI and record sourcing in
  every manifest.
- Base map tiles come from the licensed provider at runtime. Never copy, cache or
  commit tiles, `.mbtiles` or `.pmtiles` — `.gitignore` blocks them.
- Committed fixtures must be small, sanitized and license-cleared. No private or
  personal location traces, ever.

## Tooling

- TypeScript: Turf.js for geometry predicates and measurement.
- Python: `shapely`, `pyproj`, and SUMO's own `sumolib` / `netconvert` for network
  work. Prefer SUMO's tools over hand-rolled graph code for anything SUMO reads.
- Precompute bounded feature indexes (bounding boxes, edge and junction lists)
  into S3 so reload does not re-derive them. There is no PostGIS to fall back on.
