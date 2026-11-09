# Gate G2 evidence (task 27)

Date: 2026-11-08. Apple M-series, macOS, Node v24.22.2, pnpm 11.28.9, Docker 29.8.2.
Run by `geo-agent` on a **clean clone** of the user's repo at commit
`7b0825eb9dcdb22383e8d0f58da7825b9ddbedae` ("CDK Aspect development"), in a temp dir. Nothing was
committed or branched in the user's repo.

**Verdict: task 27 CLOSED.** Every listed command exited 0 in the clean clone, with the overlay below.

## Overlay on the clean clone (stated explicitly)

HEAD does not contain these uncommitted `infra-agent` fixes, which exist only in the user's working
tree. They were applied to the clone with `git diff HEAD -- pnpm-workspace.yaml infrastructure/cdk`
plus the untracked file copied over:

- `pnpm-workspace.yaml`: `allowBuilds.esbuild: true` (previously the placeholder, which made
  `pnpm install --frozen-lockfile` exit 1 with `ERR_PNPM_IGNORED_BUILDS`).
- `infrastructure/cdk/vitest.config.ts`: modified to use a global tmpdir setup.
- `infrastructure/cdk/test/global-tmpdir.ts`: new, untracked.

The result is therefore valid for HEAD **plus this overlay**. Without it, install fails at HEAD. These
changes must be committed by their owner (`infra-agent`) for HEAD alone to pass.

## What ran (clean clone, with overlay)

| Command | Exit | Result |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0 | ok |
| `uv sync --locked` | 0 | ok |
| `pnpm build` | 0 | ok |
| `pnpm lint` | 0 | ok |
| `pnpm typecheck` | 0 | ok |
| `uv run ruff check .` | 0 | ok |
| `pnpm test` | 0 | contracts 1409, geospatial 139, api 604, cdk 984 pass; other workspaces 1 placeholder test each |
| `uv run pytest` | 0 | 12206 passed (98.6 s) |
| `docker compose -f services/api/test/local/compose.yaml up -d --wait` | 0 | DynamoDB Local + MinIO healthy |
| `pnpm --filter @simtj/api test:integration` | 0 | 4 files, 21 tests passed (aws-adapters, g2-flow, handler-flows, harness) |
| `docker compose ... down` | 0 | containers and network removed |

Disk was fine (142 GiB free). The count of leaked `cdk.out*` dirs in the temp dir was 576 before and 576
after the full `pnpm test`, so the overlay's tmpdir fix stops new leaks. The 576 old ones are left over
from earlier runs and are not cleaned up here.

## G2 flow (task 25.4): what it proves, and its limits

`g2-flow.integration.test.ts` passed. It POSTs a Zona Río box through the `area` handler, runs the real
`prepare-network` (netconvert included) as a local subprocess against DynamoDB Local and MinIO, polls the
area to `READY`, recomputes artifact checksums from the manifest, creates a scenario, and reloads the
area, scenario and `v000001` with the same `networkRevisionId`. So: a Zona Río study area was saved and
reloaded with the same network revision, **in the emulator, with FIXTURE_SETTINGS**.

## Decision resolved by the user

1. **Fixture-only unreachable-edge tolerance 0.02 (risk R-01): ACCEPTED by the user as the G2 decision.**
   Evidence: the Zona Río reference fixture has 9 of 665 in-area vehicle-permitted edges (share 0.01353)
   outside the largest strongly connected component. All 9 are one-way carriageway pieces (Vía Rápida
   MEX 2/1D and Av. Independencia) cut by the extract clip, which leaves dead-end one-way stubs. Edges:
   `157317899#1`, `54144551#5`, `54144574`, `758441589#5`, `758441589#6`, `758441590#1`,
   `758441590#1-AddedOnRampEdge`, `787263819`, `790032450` (see `fixtures/zona-rio/reference/README.md`).
   **Documented limitation that remains:** the production-box default `prepare-network` settings still
   reject the real Zona Río box with `TOPOLOGY_INVALID/UNREACHABLE_REGION`. Only `FIXTURE_SETTINGS`
   (`maxUnreachableEdgeShare` 0.02, `cli.py`) passes. The relaxation is not applied to production defaults.

## Open issues (unchanged, none hidden)

2. Cognito, Step Functions, Lambda and SSM are fakes. The job is a local subprocess, the Limits_Parameter
   reads are a stand-in, the demand revision is a seeded pointer item. No cloud execution happened.
3. `scenario-engine` `validatePatchSet` is unavailable. The validator fails closed, so patch-set
   validation is **not exercised** end to end.
4. CDK environment gaps: `NETWORK_PREP_STATE_MACHINE_ARN`, `DEMAND_BUILD_STATE_MACHINE_ARN` and
   `MAX_PROJECT_DELETION_SECONDS` are not set for the API; the sweeper and failure handlers are not wired.
   These are `infra-agent` requests.
5. MinIO `If-Match` on an absent key diverges from S3. Emulator-only behaviour, noted for adapter tests.
6. `CreateScenarioVersionRequest` with a nested unsupported `schemaVersion` returns a different code than
   specified. This is a contract gap for `contracts-agent`.
7. Property 6 uses partial seeding (not every resource kind is seeded).
8. `NEGATIVE_CHECKS.md` gaps: mutation 3 (head condition; only a race test would catch it), mutation 11
   (Property 35 does not fail; only the SDK-shape test does), mutation 1 (caught by an id-set test, not a
   region test). Tests were not weakened.
9. Unmeasured hypotheses: 21.1 and 24.9 are human-run in dev; see `PERFORMANCE.md`. No number is claimed.
10. The CI job for the emulator suite is an `infra-agent` request.
11. The overlay above (esbuild `allowBuilds`, cdk tmpdir) is uncommitted in the user's tree; `infra-agent`
    must land it.
