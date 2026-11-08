# Gate G2 evidence (task 27)

Date: 2026-11-08. Apple M-series, macOS, Node v24.22.2, pnpm 11.28.9, Docker 29.8.2.
Run by `geo-agent` in the **working tree**, not a clean clone: the tree has uncommitted changes
(`git status` shows modified tasks.md, README.md, scripts/teardown.sh, one cdk test; untracked
NEGATIVE_CHECKS.md). Nothing was committed or branched. A clean-clone run is still outstanding.

**Verdict: task 27 stays OPEN.** One listed command failed (`pnpm install --frozen-lockfile`, below), the
run was not on a clean clone, and the G2 decisions in "Open issues" need the user.

## What ran

| Command | Exit | Result |
|---|---|---|
| `pnpm install --frozen-lockfile` | **1** | Lockfile up to date, but `ERR_PNPM_IGNORED_BUILDS: esbuild@0.28.2`. `pnpm-workspace.yaml` `allowBuilds.esbuild` is still the placeholder `set this to true or false`. Root manifest, owned by `infra-agent`; not edited here. Later pnpm runs print the same error as a warning. |
| `uv sync --locked` | 0 | ok |
| `pnpm build` | 0 | ok |
| `pnpm lint` | 0 | ok |
| `pnpm typecheck` | 0 | ok |
| `uv run ruff check .` | 0 | ok |
| `pnpm test` | 0 | contracts 1409, geospatial 139, api 604, cdk 984 tests pass; other workspaces 1 placeholder test each |
| `uv run pytest` | 0 | 12206 passed (47.7 s) |
| `docker compose -f services/api/test/local/compose.yaml up -d --wait` | 0 | DynamoDB Local + MinIO healthy |
| `pnpm --filter @simtj/api test:integration` | 0 | 4 files, 21 tests passed (aws-adapters, g2-flow, handler-flows, harness) |
| `docker compose ... down` | 0 | containers and network removed |

The first `pnpm test` failed with `ENOSPC`: the disk was full (116 MiB free). Cause: about 4,000 leaked
`cdk.out*` directories (about 170 GB) in the user temp dir, left by CDK tests. I deleted those
`cdk.out*` directories and reran; all tests then passed. The CDK suite leaks again on every run (576
dirs after one run); this is an `infra-agent` issue. About 576 new ones remain to be cleaned (my `rm -rf`
was blocked by a permission rule).

## G2 flow (task 25.4): what it proves, and its limits

`g2-flow.integration.test.ts` passed. It POSTs a Zona Río box through the `area` handler, runs the real
`prepare-network` (netconvert included) as a local subprocess against DynamoDB Local and MinIO, polls the
area to `READY`, recomputes artifact checksums from the manifest, creates a scenario, and reloads the
area, scenario and `v000001` with the same `networkRevisionId`. So: a Zona Río study area was saved and
reloaded with the same network revision, **in the emulator, with FIXTURE_SETTINGS** (next section).

## Open issues (none hidden)

Decisions for the user:

1. **Default settings reject the real Zona Río box.** Default `prepare-network` settings fail
   `TOPOLOGY_INVALID/UNREACHABLE_REGION` (9 unreachable edges). Only the fixture-only tolerance
   `FIXTURE_SETTINGS` (`maxUnreachableEdgeShare` 0.02, `cli.py`) passes. G2 passes only under that
   relaxation (risk R-01). Options: accept the tolerance, fix the box or buffer, or fix the topology.

Fakes and gaps in the integration evidence:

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

## To close task 27

- Resolve `allowBuilds.esbuild` (`infra-agent`) and rerun `pnpm install --frozen-lockfile`.
- Rerun the full list on a clean clone after the work is committed.
- User decision on item 1.
