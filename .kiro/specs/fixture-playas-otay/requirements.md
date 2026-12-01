# Requirements: fixture-playas-otay

## Introduction

Today the selectable area is the fixed Zona Río rectangle (about 1.56 km²), and its OSM source is baked into the SUMO image. This feature widens the rectangle to run from Playas de Tijuana in the west to Otay in the east, passing Zona Río and Agua Caliente, and moves the large OSM source to S3. The 4 km² cap per study area does not change. The box a user draws is still an axis-aligned rectangle inside the fixture rectangle.

Out of scope: arbitrary polygons, clipping to the border line, any claim of covering all of Tijuana (`product.md`), and observed demand data.

## Requirements

### R1. Remote fixture source

1. WHEN `SIMTJ_FIXTURE_S3_PREFIX` and `SIMTJ_FIXTURE_SUMS_SHA256` are both set, network prep SHALL download the fixture from that prefix of the artifact bucket into its work directory and use it instead of `SIMTJ_FIXTURE_DIR`.
2. WHEN exactly one of the two variables is set, the task SHALL exit 2 before claiming the study area. It SHALL NOT fall back to the baked fixture.
3. The `SHA256SUMS` object SHALL hash to `SIMTJ_FIXTURE_SUMS_SHA256`. Otherwise the run fails with `SOURCE_CHECKSUM_MISMATCH`.
4. Every file listed in `SHA256SUMS` SHALL match its checksum (existing `verify_fixture` rule). A swapped object fails with `SOURCE_CHECKSUM_MISMATCH`.
5. A missing object or a malformed prefix SHALL fail with `SOURCE_UNAVAILABLE`.
6. A listed file name that is absolute or leaves the work directory SHALL fail with `SOURCE_UNAVAILABLE`, and nothing SHALL be written.
7. WHEN neither variable is set, behavior SHALL be unchanged.

### R2. Fixture boundary

1. `fixtures/zona-rio/boundary.geojson` and `FIXTURE_BOUNDARY` SHALL be the Playas to Otay rectangle and SHALL stay equal (existing test).
2. The north edge SHALL be at or south of lat 32.53 so the rectangle contains no US territory. This is to be checked against a border source.
3. `maxStudyAreaKm2` SHALL stay at its current default of 4.

### R3. Infrastructure

1. The `network-prep-task` role SHALL get `s3:GetObject` on the fixture prefix only. No role SHALL be able to write or delete there.
2. CDK context SHALL carry the prefix and the pin. Synth SHALL fail when exactly one is set.

### R4. User-facing copy

1. The study area copy that names "Zona Río" SHALL describe the new area, in `en-US` and `es-MX`.
2. The "Use the whole Zona Río area" shortcut SHALL be replaced by named shortcuts for sub-areas of at most 4 km².

### R5. Evidence

1. The extract size, edge, lane and junction counts, and the topology-gate result for one dense 4 km² box in each of Zona Río, Agua Caliente and Otay SHALL be recorded in `fixtures/zona-rio/` evidence before the boundary is switched.
