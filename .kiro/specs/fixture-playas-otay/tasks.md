# Implementation Plan: fixture-playas-otay

> Branch: `feat/fixture-s3-playas-otay`. Verify commands are single-shot.
> Python: `uv run --frozen --no-sync pytest packages/geospatial/prep -q`
> TypeScript: `pnpm --filter @simtj/cdk test`, `pnpm --filter @simtj/web test`

- [x] 1. Remote fixture loader
  - [x] 1.1 `fetch_fixture` and the two environment variables in `task.py`
    - _Requirements: R1.1, R1.2, R1.7_
  - [x] 1.2 Tests: happy path without the baked copy, wrong pin, swapped source, missing object, missing sums, escaping names, bad prefix, `main` with both and with half the variables
    - _Requirements: R1.2 to R1.6_
  - [ ] 1.3 Property tests for Properties 1 and 2 (`hypothesis`)
- [ ] 2. Infrastructure
  - [ ] 2.1 S3 pattern `networkFixture: 'fixtures/*'` narrowed to `fixtures/tijuana-playas-otay/*`, with its Key_Builder in `packages/contracts` and the p12 coverage entry (reader `network-prep-task`, no writer)
  - [ ] 2.2 Permission row for `network-prep-task` (`s3:GetObject`), `IAM_AUDIT.md`, `REQUESTS.md` row
  - [ ] 2.3 CDK context `fixtureS3Prefix` and `fixtureSumsSha256`, both or neither, passed to the `network-prep` job environment
    - _Requirements: R3_
- [ ] 3. Data
  - [ ] 3.1 Fix the rectangle against OSM or INEGI data and confirm it has no US territory
  - [ ] 3.2 Extract the source (Overpass was unreachable from the sandbox on 2026-12-01), measure size
  - [ ] 3.3 Publish the four files to S3, record the pin
  - [ ] 3.4 Dense 4 km² trial in Zona Río, Agua Caliente and Otay: edges, lanes, junctions, gates, one SUMO run
    - _Requirements: R5_
- [ ] 4. Switch the boundary
  - [ ] 4.1 `boundary.geojson`, `fixture-boundary.ts`, `area.test.ts` (outside and too-large boxes), `a11y.test.tsx`
  - [ ] 4.2 Copy in `en-US.json` and `es-MX.json`, shortcut buttons
  - [ ] 4.3 `product.md` and `scenario-setup-ux` wording
    - _Requirements: R2, R4_
