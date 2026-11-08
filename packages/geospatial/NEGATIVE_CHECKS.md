# Negative checks (task 26.1)

Each mutation from design "Negative checks" was applied one at a time in a scratch copy of the working
tree (`rsync` to `/tmp/simtj-scratch-26`, not a git worktree; nothing committed, the real tree was not
touched). The named test was run and had to fail. Date: 2026-11-08, Apple M5, Node 24, one run each.
Python runs used `PYTHONPATH` to point at the scratch sources.

| # | Mutation | Command (from repo root) | Result: failing test |
|---|---|---|---|
| 1 | Swap lon/lat in `build_roads` (`_edge_coordinates`) | `uv run --no-sync pytest -x packages/geospatial/prep` | FAILED `test_artifacts.py::test_all_documents_carry_the_same_id_set` |
| 2 | Remove the junctions step in `lookupFeature` | `pnpm --filter @simtj/geospatial exec vitest run src/spatial-lookup.test.ts src/spatial-lookup.fixture.test.ts` | FAIL Property 8 (fixture and synthetic) plus 2 unit tests |
| 3 | Drop the head condition from the `writeVersion` transaction | `pnpm --filter @simtj/api exec vitest run src/handlers/version.property.test.ts` | **PASSED (not caught)**: Property 4 is sequential and the step-1 head check masks it. |
| 3b | Drop the step-1 head check in `writeVersion` | same | FAIL Property 4 |
| 4 | Check permission before `projectExists` in `decideAccess` | `pnpm --filter @simtj/api exec vitest run test/not-found.property.test.ts test/access-decisions.property.test.ts` | FAIL Property 7 (2 tests), Property 6 |
| 5 | No escaping in `writeTaz` | `pnpm --filter @simtj/geospatial exec vitest run src/zones/taz-roundtrip.property22.test.ts` | FAIL Property 22 |
| 6 | Allow `READY → FAILED` in `JOB_STATUS_GUARDS` | `pnpm --filter @simtj/api exec vitest run src/domain/job-failure.property.test.ts` | FAIL Property 27 |
| 7 | Import and use `ScanCommand` in `adapters/aws/db.ts` | `pnpm --filter @simtj/api exec vitest run test/no-scan.test.ts` | FAIL static test 17.2 (a comment-only first attempt passed, correctly: the scan ignores comments) |
| 8 | Store `candidate.operations` instead of the merge | `pnpm --filter @simtj/api exec vitest run src/domain/approval.property.test.ts` | FAIL Properties 28, 30, 5 |
| 9 | Selector prefix without trailing `/` | `pnpm --filter @simtj/api exec vitest run src/domain/deletion-target-selector.property.test.ts` | FAIL Property 33 |
| 10 | Delete the `Project` item first in each pass | `pnpm --filter @simtj/api exec vitest run src/handlers/project-delete.property.test.ts` | FAIL Property 35 |
| 11 | Pass a `VersionId` in `deleteCurrent` | `pnpm --filter @simtj/api exec vitest run src/handlers/project-delete.property.test.ts src/adapters/aws/blob.test.ts` | FAIL SDK shape test `blob.test.ts` "deleteCurrent sends DeleteObjects with keys only"; **Property 35 did not fail** (in-memory blob, no SDK) |
| 12 | Keep repeated stops in `derive_transit_routes` | `uv run --no-sync pytest -x packages/geospatial/prep/src/simtj_geoprep/test_transit.py` | FAILED `test_derives_route_with_repeats_dropped_and_roles` |

Gaps found (tests not weakened, nothing changed):

- Mutation 3: no test fails when only the transactional head condition is removed. Only a concurrent
  (race) test against DynamoDB Local would catch it; the task 25.2 integration suite covers the
  `TransactWriteItems` head-condition cancellation but was not run here (no emulators).
- Mutation 11: the design names Property 35 as a failing test; only the SDK shape test fails.
- Mutation 1 is caught by an id-set test, not by a test that names the service region; the
  Property 9 lookup test reads the committed fixture, not `build_roads` output.
