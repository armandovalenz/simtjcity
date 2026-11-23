# Transit catalog

A citywide, reusable catalog of transit routes keyed by **OSM way-id sequences** (not SUMO IDs,
which are scoped to one network revision), plus a function that applies the catalog to one network
revision and emits SUMO transit lines.

**Keep every artifact out of git.** The drawn routes come from Ruta 664's Google My Maps (no license
stated, possibly outdated, last updated ~2021). The matched geometry is also an ODbL derived
database. `packages/geospatial/.local/` is gitignored; nothing here is cleared for redistribution.

## Regenerate

Offline, no network access. Input is the output of `transit-import` and `transit_match`:

```bash
# 1. catalog (immutable, content addressed: transit-catalog-<12 hex>)
uv run python -m simtj_geoprep.transit_catalog.run build \
  --input-dir packages/geospatial/.local/transit-import \
  --out-root  packages/geospatial/.local/transit-catalog

# 2. apply it to a network revision (Zona Río reference shown)
uv run python -m simtj_geoprep.transit_catalog.run apply \
  --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  --network-dir fixtures/zona-rio/reference \
  --out-root packages/geospatial/.local/transit-catalog/applied \
  [--min-piece-m 300] [--max-bridge-m 150] \
  [--bus-headway-min 15] [--share-taxi-headway-min 10] [--end-seconds 3600]
```

Inputs read from `--input-dir`: `routes.matched.geojson`, `routes.geojson` (fare, schedule text),
`osm-roads.meta.json` (OSM retrievedAt and checksums), `match-report.json` (matcher parameters).

Existing versions are never overwritten. Writing identical content is a no-op; a mismatch fails
with `CATALOG_VERSION_CONFLICT` / `TRANSIT_APPLICATION_CONFLICT`.

## Catalog layout

```
transit-catalog-<12 hex>/
  routes.json     routes sorted by catalogRouteId: operator, mode, name, fareText, scheduleText,
                  tier, metrics, gaps, chains[].ways[] = {wayId, direction, lengthM}
  sources.json    provenance: Ruta 664 map (id, retrievedAt, license note), OSM roads
                  (retrievedAt, sha256, bbox, ODbL), matcher parameters, input file checksums
  manifest.json   schemaVersion, catalogVersion, checksum per file, counts, license status
```

All tiers (`good`, `review`) are kept as-is; the tier is recorded per route.

## Applying a catalog to a network revision

For each route: way -> SUMO edges through `id-mapping.json` (travel direction respected; a split way
yields its edges in travel order), clip to the network, then keep contiguous pieces.
Consecutive edges must be connected for the vehicle class (sumolib connections; `bus` for buses,
`taxi` for share taxis). A short break is bridged with a shortest path up to `--max-bridge-m`, and
every bridge is reported. Pieces whose own length is under `--min-piece-m` are dropped and reported.

Output `<networkRevisionId>__<catalogVersion>__<hash>/`: `transit.add.xml`, `transit.rou.xml`
(the runner's file names), `transit-manifest.json` (per route: edges, kept/dropped pieces with
reasons, bridges, assumptions, checksums).

**Synthetic assumptions.** The source has no headway, stops or vehicle counts. Headway per mode is a
configurable default labeled `SYNTHETIC`; departure offsets are `sha256(flowId) mod period`, also
synthetic. No stops are emitted, so vehicles do not dwell. The runner's own transit path requires
stops, so these files are a separate, labeled mode. Buses use the runner's `simtj_bus` vType;
share taxis use `simtj_share_taxi` (vClass `taxi`, the contract's `taxi` vType numbers), so
`simtj_bus` stays the only vClass `bus` vType.

## Demand integration

`simtj_demand.transit_overlay` verifies an applied directory (checksums, SYNTHETIC label, vType and
ID rules) and `build-local --transit-dir <dir>` copies it beside the demand files. Transit never goes
into `vtypes.add.xml` or `routes.rou.xml`: the runner rejects buses in demand (`DEMAND_BUS_VTYPE`).
Without `--transit-dir` nothing changes.

## Later in S3 (proposal only, not implemented)

Following `docs/DATA_MODEL.md` key style, a catalog is citywide and not project data:
`transit/catalogs/{catalogVersion}/{routes.json,sources.json,manifest.json}` and an application is
project data: `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/transit/{catalogVersion}/{transit.add.xml,transit.rou.xml,transit-manifest.json}`.
Both need a contracts change and a license decision before they leave a local machine.
