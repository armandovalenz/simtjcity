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

# 2. (optional, recommended) add the map terminals: a NEW catalog version, schema 1.1.0
uv run python -m simtj_geoprep.transit_catalog.run associate \
  --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  --input-dir packages/geospatial/.local/transit-import \
  [--radius-m 150] [--cross-operator-radius-m 50]

# 3. apply it to a network revision (Zona Río reference shown)
uv run python -m simtj_geoprep.transit_catalog.run apply \
  --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  --network-dir fixtures/zona-rio/reference \
  --out-root packages/geospatial/.local/transit-catalog/applied \
  [--min-piece-m 300] [--max-bridge-m 150] \
  [--bus-headway-min 15] [--share-taxi-headway-min 10] [--end-seconds 3600] \
  [--no-stops] [--run-seed 42] [--base-dwell-s 60 120] [--candidate-dwell-s 10 30] \
  [--bus-mean-spacing-m 350] [--share-taxi-mean-spacing-m 250] \
  [--bus-visit-probability 0.3] [--share-taxi-visit-probability 0.5] \
  [--min-spacing-m 100] [--junction-margin-m 20] [--base-exclusion-m 60] [--max-snap-m 150]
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

## Terminals (catalog schema 1.1.0)

`associate` reads `terminals.geojson` (the "Sitio"/"Base" polygons of the same Ruta 664 map) and
`osm-roads.raw-0.json` (way geometry), and writes a child catalog: `routes.json` byte-identical to
the parent, `sources.json` extended with the terminal inputs, plus `terminals.json`. The parent
directory is never touched. `manifest.json` records `parentCatalogVersion`.

* Office polygons are excluded with `exclusionReason: ADMIN_OFFICE` (names with "Oficina",
  "Dirección", "S.A. de C.V", ...); names not starting with "Sitio"/"Base" get `NOT_A_STOP_NAME`.
* A terminal is associated to a route when its polygon is within `radiusM` (150) of a matched way
  of the route. A terminal of another operator folder needs `crossOperatorRadiusM` (50) and is
  flagged `crossOperator: true`. Downtown has a dozen operators' terminals within 150 m of most
  routes, so the tighter cross-operator radius keeps base stops meaningful.
* Per association: `wayId`, `direction`, `offsetM` along the way in travel direction,
  `alongRouteM`, `distanceM`, plus up to 12 `hits` (other ways within reach, closest first),
  because the closest way may be clipped from a given network revision. Ordered along the route.
* Routes with no terminal have `hasTerminals: false`; unused terminals are listed.

This is not an operator stop list; it is hand-drawn and possibly outdated.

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
synthetic.

**Stops mode (default).** Per kept piece, one `<vehicle>` per headway slot (not a `<flow>`):

* BASE stops (`BASE_TERMINAL`): the route's terminals, snapped onto the lowest-index lane that
  allows the vClass and connects to the next piece edge, on the associated way's edges, else on
  the nearest permitted lane of the piece; capped by `--max-snap-m`. Every vehicle stops at every
  base stop. Dwell drawn from `--base-dwell-s` (SYNTHETIC).
* CANDIDATE stops (`SYNTHETIC_ON_DEMAND`): positions along the piece spaced by
  `min + Exp(mean - min)`; kept at `--junction-margin-m` from both edge ends,
  `--min-spacing-m` from each other and `--base-exclusion-m` from base stops, never on bridge
  edges or repeated edges. Each vehicle stops at each candidate with the mode's visit
  probability, dwell from `--candidate-dwell-s`.
* SUMO `busStop` for both modes (SUMO allows any vClass to stop at a `busStop` whose lane permits
  it; share taxis are vClass `taxi`). Each `busStop` carries `<param key="label">`.
* All draws are `sha256("catalogVersion|networkRevisionId|routeId|purpose|piece|index|key|runSeed")`
  so the same inputs and seed are byte-identical; the seed and every parameter are recorded under
  `stops` in `transit-manifest.json`, with the projection used to snap terminals.
* Every stop sequence is checked against the live network (edge on the piece, lane allows the
  vClass, strictly in route order) before writing.

`--no-stops` gives the earlier stop-less `<flow>` files. Buses use the runner's `simtj_bus` vType;
share taxis use `simtj_share_taxi` (vClass `taxi`, the contract's `taxi` vType numbers), so
`simtj_bus` stays the only vClass `bus` vType.

## Demand integration

`simtj_demand.transit_overlay` verifies an applied directory (checksums, SYNTHETIC label, vType and
ID rules; in stops mode also unique labeled `busStop`s, every `<stop>` referencing a declared
`busStop`, and a SYNTHETIC dwell label) and `build-local --transit-dir <dir>` copies it beside the demand files. Transit never goes
into `vtypes.add.xml` or `routes.rou.xml`: the runner rejects buses in demand (`DEMAND_BUS_VTYPE`).
Without `--transit-dir` nothing changes.

## Later in S3 (proposal only, not implemented)

Following `docs/DATA_MODEL.md` key style, a catalog is citywide and not project data:
`transit/catalogs/{catalogVersion}/{routes.json,sources.json,manifest.json}` and an application is
project data: `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/transit/{catalogVersion}/{transit.add.xml,transit.rou.xml,transit-manifest.json}`.
Both need a contracts change and a license decision before they leave a local machine.

## Base routes from the catalog (DC-48)
Two more offline steps let a network revision carry the catalog's routes as BASE transit routes, so
the editor lists them and the runner simulates them. Both read the drawn lines (the original
hand-drawn coordinates), not the OSM-matched ones. Outputs stay under `.local/` (gitignored); the
license of the drawn map is `NOT_CLEARED`.
```bash
# 1. original/routes.geojson under the EXISTING catalog version (see below), 7-decimal coordinates
uv run python -m simtj_geoprep.transit_catalog.run original \
  --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  --input-dir packages/geospatial/.local/transit-import
# 2. an immutable stop catalog: SYNTHETIC stops every --spacing-meters along each original line
uv run python -m simtj_geoprep.transit_catalog.stop_catalog build \
  --catalog packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  [--spacing-meters 500] [--out-root packages/geospatial/.local/transit-stop-catalogs]
```
`original/` sits beside `display/` and, like it, is not covered by the catalog version hash
(`routes.json`, `sources.json`, `terminals.json`): it is derived from the drawn source the version
was built from, so adding it does not create a new catalog version. Its checksum is in
`original/checksums.json`; existing files are never overwritten. It adds an `orientation` property
(`as_drawn` or `reversed`, from `routes.json`): a `reversed` route is driven from the line end to
the line start.

Stops (EPSG:32611, measured along the line): first at 0 m, then every spacing, last at the line end
(both `terminal`). A last regular stop closer than spacing / 2 to the end is dropped and the end
becomes the last stop. The version is `transit-stops-<12 hex>`, a content hash, so equal input gives
equal bytes. `manifest.json` carries the route catalog version, checksums, the source attribution and
the license status; `createdAt` is the routes file's `retrievedAt` (reproducible), not the run time.

### Injection during network preparation
The Fargate prep task reads two optional variables. Both unset (or blank) leaves every output
byte-identical to a preparation without them; both set injects the routes; one alone fails the task.

| Variable | Value |
|---|---|
| `TRANSIT_CATALOG_VERSION` | `transit-catalog-<12 hex>` |
| `TRANSIT_STOP_CATALOG_VERSION` | `transit-stops-<12 hex>` |

Objects read (citywide, read-only), by the Key_Builder:
`transit/catalogs/<catalogVersion>/original/routes.geojson`,
`transit/stop-catalogs/<stopCatalogVersion>/manifest.json` and `.../stops.geojson`.
A missing or invalid object fails the preparation (`SOURCE_UNAVAILABLE`, `STOP_CATALOG_INVALID`),
never a silent revision without the routes. `roads.geojson`, `id-mapping.json` and
`conversion-settings.json` are then written at schema 1.1.0.

Per route (`catalog_injection.py`): keep the stops inside the buffered study area; snap each to the
nearest bus lane within 40 m, preferring lanes that point where the drawn line points (within 60
degrees); a left-out stop splits the route; stops closer than one stop length on one edge are one
stop; every consecutive pair is checked with the runner's own bus routing (`bus_graph.py`, tested
against `simtj_runner`), and an unroutable pair splits the piece; pieces under 2 stops are dropped.
Pieces are `catalog-route-<catalogRouteId>` (plus `-p<n>` when a route has several), named
`<operator> · <route name>` (plus ` · tramo <n>`), with the default headway (`CATALOG_DEFAULT`).
Routes dropped entirely are listed in `excludedCatalogRoutes` with their reason.

Local run on the Zona Río fixture (real netconvert, output goes to a directory of your choice, never
the committed reference):
```bash
uv run python -m simtj_geoprep.cli build-fixture /tmp/zr-with-catalog --fixture-dir fixtures/zona-rio \
  --transit-catalog-dir packages/geospatial/.local/transit-catalog/transit-catalog-<hex> \
  --transit-stop-catalog-dir packages/geospatial/.local/transit-stop-catalogs/transit-stops-<hex>
```
