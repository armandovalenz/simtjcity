# Zona Río demand fixture (Zona_Rio_Demand_Fixture)

**SYNTHETIC_DEMAND: generated, not observed.** Every volume in this directory is an assumption
chosen for testing. None of it is measured or observed Tijuana traffic, and it must never be
presented as observed city conditions.

## Fixed IDs

| Field | Value |
|---|---|
| `projectId` | `prj-fixture-zona-rio` |
| `demandRevisionId` | `demand-fixture-zona-rio-v1` |
| `networkRevisionId` | `net-fixture-zona-rio-v1` (`../reference`, read-only) |
| `zoneSetRevisionId` | `zones-fixture-zona-rio-v1` (`../zones`, read-only) |
| `seed` | `42` |
| Time_Profile | A-07 default: 07:00 to 08:00 (25200 to 28800 s), 900 s slices, shares 0.20 / 0.30 / 0.30 / 0.20 |
| `createdAt` | `2026-11-08T00:00:00.000Z` |
| `provenance.correlationId` | `00000000-0000-4000-8000-000000000042` |
| `synthetic`, `dataLabel` | `true`, `SYNTHETIC_DEMAND` |

## Files

`od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml`, `routes.rou.xml`, `manifest.json`, and
`CHECKSUMS` (`sha256:<hex>  <file>`, all five files, sorted by file name, SD-13). `CHECKSUMS` is
separate from `../SHA256SUMS`, which does not list `demand/` (X-06). A run loads `vtypes.add.xml`
as an additional file before `routes.rou.xml` (SD-12).

## OD content (300 trips, 250 `passenger`, 50 `truck`)

| Origin → destination | Class | veh/h |
|---|---|---|
| Zona Río Poniente → Zona Río Oriente (Internal → Internal) | `passenger` | 90 |
| Zona Río Oriente → Zona Río Poniente (Internal → Internal) | `passenger` | 60 |
| Zona Centro → Zona Río Poniente | `passenger` | 60 |
| Zona Río Poniente → Otay | `truck` | 30 |
| Otay → San Ysidro / El Chaparral (Through_Traffic) | `passenger` | 40 |
| Otay → San Ysidro / El Chaparral (Through_Traffic) | `truck` | 20 |

Traffic_Inputs are Gateway_Edges of the committed zone set. Only gateway edges inside the
strongly connected component of the fixture network for both `passenger` and `truck` were
marked. The first build marked Otay gateway `157317899#1` as a source. That edge cannot reach
the rest of the network, so 16 of 300 trips (5.3 %) were unroutable and the build failed with
`DEMAND_UNROUTABLE_THRESHOLD` (limit 0.02, risk R-G). The limit was kept. That edge was dropped
from the inputs instead, and the committed build routes 300 of 300 trips.

## Rebuild

```bash
uv run simtj-demand rebuild-fixture           # rewrite the five files and CHECKSUMS
uv run simtj-demand rebuild-fixture --check   # compare with CHECKSUMS, write nothing
```

The rebuild reads `manifest.json` and `od-inputs.json` from this directory and reuses the
committed `demandRevisionId`, `createdAt` and `correlationId`. It runs the real `od2trips` and
`duarouter`. Nothing is faked.

## Build environment (R-C)

- SUMO: `eclipse-sumo` 1.28.0 wheel (`od2trips`, `duarouter`), `sumolib` 1.28.0
- Build architecture: **arm64** (Apple Silicon, macOS, darwin)
- Checksums are only guaranteed between builds on the same architecture and SUMO version
  (R-B, R-C). An x86_64 rebuild has not been compared.

## Attribution

Edge IDs come from the reference network, derived from OpenStreetMap data.
© OpenStreetMap contributors, ODbL-1.0. See `ATTRIBUTION.md` and `../ATTRIBUTION.md`.
