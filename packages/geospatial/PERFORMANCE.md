# Performance — @simtj/geospatial

Every target below is a **hypothesis** until a measured number with date, environment and commit
is recorded next to it. Nothing here is a claim about the deployed system.

## Spatial_Lookup (Requirement 21.2) — measured locally

Benchmark: `packages/geospatial/src/tools/lookup-benchmark.ts`

```bash
pnpm --filter @simtj/geospatial build
node packages/geospatial/dist/tools/lookup-benchmark.js
```

10,000 uniformly random points (mulberry32, seed 20261031) inside the Feature_Index bbox, default
tolerance 15 m, 500 warm-up lookups discarded, per-call time from `performance.now()`.
One run; the figures vary between runs.

| Quantity | Measured |
|---|---|
| p50 per lookup | 0.0014 ms |
| p95 per lookup | 0.0076 ms |
| max per lookup | 0.2032 ms |
| Feature_Index size | 829,605 bytes (3,027 edges, 1,439 junctions, 41 x 35 cells of 50 m) |
| Feature_Index JSON parse | 3 ms |
| Points with a match | 6,435 of 10,000 |

- Date: 2026-11-08
- Environment: Apple M5, 10 logical cores, 16 GiB, darwin 25.6.0 arm64, Node v24.22.2 (local
  laptop, not Lambda or Fargate)
- Commit: base `204a206`; the benchmark file and this document were uncommitted when measured
  (working tree on top of that SHA). Replace with the merge commit SHA when the PR lands.
- Fixture: `fixtures/zona-rio/reference/feature-index.json`, `net-fixture-zona-rio-v1`.

Scope of this number: the in-process `lookupFeature` call on an already parsed index. It excludes
S3 fetch, Lambda cold start, JSON transfer and network latency.

## Property 10 netconvert example time — measured locally

Property 10 (Sub_Portion boxes inside the Fixture_Boundary, real `netconvert`) in
`packages/geospatial/prep`, run via `uv run pytest packages/geospatial/prep`.

| Quantity | Measured |
|---|---|
| Per example (real netconvert) | ~190 ms |
| Examples in the run | 15 |

- Date: 2026-11-08
- Environment: Apple M5, darwin arm64, local laptop (not Fargate or CI); Python 3.12 via `uv`.
- Commit: uncommitted working tree; one run, figures vary between runs.
- Supersedes the earlier "1 to 3 s" hypothesis, which is not what was observed.

## Fixture size and counts — measured (file sizes via `ls -l`, counts from `roads.geojson`)

`fixtures/zona-rio/` is 3,736 KiB on disk (`du -sk`, 2026-11-08, commit base `204a206`).

| File | Bytes |
|---|---|
| `source.osm.xml.gz` | 95,263 |
| `reference/network.net.xml.gz` | 994,850 |
| `reference/roads.geojson` | 1,329,845 |
| `reference/feature-index.json` | 829,605 |
| `reference/id-mapping.json` | 391,354 |
| `reference/network-id-index.json` | 71,225 |
| `zones/zones.taz.xml` | 47,858 |

Counts in `roads.geojson`: 3,027 edges, 1,439 junctions.

## Targets still unmeasured

| Target | Status |
|---|---|
| Spatial_Lookup on the dev Fargate/Lambda environment (21.1) | hypothesis — human-run, not measured |
| Pre_Token_Trigger p95 < 100 ms over at least 100 sign-in and refresh invocations (24.9) | hypothesis — human-run, not measured |
