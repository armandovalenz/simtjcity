# SimTJ City — spec task execution progress

_Last updated 2026-11-09 — `simulation-lifecycle` complete locally (98/98 leaf
tasks, gate G3 passed LOCALLY only, PR #9 merged at `b13a44b`); `2d-editor`
scenario-engine part merged (PR #8); `web-shell-auth` in draft PR #6, gate G2 NOT
passed. Earlier: `infrastructure-security` (G1), `geospatial-persistence` and
`synthetic-demand` (G2) complete. Source of truth:
the checkbox markers in `.kiro/specs/<spec>/tasks.md` and the DAG task tool. Leaf
counts for completed specs come from the task tool (authoritative); other specs are
counted from their `tasks.md` sub-task checkboxes._

## Summary

- **Specs:** 14 total — 6 complete, 2 in progress (`2d-editor` partial,
  `web-shell-auth` draft PR), 6 not started
- **Leaf tasks:** 763 of 1466 complete (52%); includes 113 `web-shell-auth` leaves
  ticked only on the unmerged draft PR #6 branch
- **Overall:** `██████████░░░░░░░░░░` 52%
- **PRs #1–#9:** #1–#5, #7, #8, #9 merged; #6 (`web-shell-auth`) draft.
- **Wave 0:** `repo-scaffold` complete, gate G0 passed.
- **Wave 1:** `data-contracts` **complete (139/139), gate G1 passed, merged to
  `main`.** `infrastructure-security` **complete (136/136), gate G1 passed** —
  ready to merge. `geospatial-persistence` **complete (138/138), gate G2
  passed**. `synthetic-demand` **complete (82/82), gate G2 passed** on a clean clone (HEAD `7b0825e` +
  uncommitted overlay); open follow-ups X-01..X-06 below.
- **Wave 2:** `simulation-lifecycle` **complete locally (98/98), gate G3 passed
  LOCALLY only** (real SUMO 1.28.0, real `@simtj/scenario-engine` validator, no
  cloud), merged in PR #9. `2d-editor`: `packages/scenario-engine` done (sections
  1–7, PR #8 merged); `apps/web` editor UI (sections 8+) not started.
  `web-shell-auth`: draft PR #6, **gate G2 NOT passed**.

## Progress by spec

Ordered most to least complete. "Tasks" counts leaf (sub) tasks; section headers excluded.

| Spec | Status | Done | Remaining | Total | % | |
|---|---|--:|--:|--:|--:|---|
| `repo-scaffold` | Complete | 21 | 0 | 21 | 100% | `████████████` |
| `data-contracts` | Complete | 139 | 0 | 139 | 100% | `████████████` |
| `infrastructure-security` | Complete | 136 | 0 | 136 | 100% | `████████████` |
| `geospatial-persistence` | Complete | 138 | 0 | 138 | 100% | `████████████` |
| `synthetic-demand` | Complete | 82 | 0 | 82 | 100% | `████████████` |
| `simulation-lifecycle` | Complete locally (G3 local only) | 98 | 0 | 98 | 100% | `████████████` |
| `web-shell-auth` | Draft PR #6, G2 not passed | 113 | 0 | 113 | 100% | `████████████` |
| `2d-editor` | Partial (scenario-engine only) | 36 | 109 | 145 | 25% | `███░░░░░░░░░` |
| `integrated-e2e` | Not started | 0 | 127 | 127 | 0% | `░░░░░░░░░░░░` |
| `scenario-comparison` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `ai-evaluation-agent` | Not started | 0 | 105 | 105 | 0% | `░░░░░░░░░░░░` |
| `ai-planning-agent` | Not started | 0 | 90 | 90 | 0% | `░░░░░░░░░░░░` |
| `3d-playback` | Not started | 0 | 88 | 88 | 0% | `░░░░░░░░░░░░` |
| `realtime-mqtt` | Not started | 0 | 73 | 73 | 0% | `░░░░░░░░░░░░` |
| **Total** | | **763** | **703** | **1466** | **52%** | `██████░░░░░░` |

## Detail — specs with activity

### `repo-scaffold` — 100% (21/21 leaf tasks)

All 10 sections complete; gate G0 passed (clean-clone run, breakage checks, evidence).

### `data-contracts` — 100% (139/139 leaf tasks) — merged to `main` (PR #1)

All 19 sections complete; gate G1 passed on a clean clone under the pinned
toolchain (Node 24). Final contracts suite: **1243 TS + 8911 Python tests
passing**; `build` (idempotent, no drift), `check:generated`, `typecheck`,
`lint`, `ruff check` and `ruff format` all clean repo-wide. Build is
deterministic across two passes (empty `git status`).

| # | Section | Status |
|---|---|---|
| 1 | Shared root manifests and package skeleton | ✅ done |
| 2 | Constants and primitives | ✅ done |
| 3 | Validation adapter, error envelope and fixture runners | ✅ done |
| 4 | Generation pipeline | ✅ done |
| 4.6–4.12 | String_Length (code points), Well_Formed_String, DC-22 tuple tests, recipe fixtures | ✅ done |
| 5 | Checkpoint: pipeline end to end | ✅ done |
| 6 | Access control (Requirement 23) | ✅ done |
| 7 | Project, study area and network manifests | ✅ done |
| 8 | Zones and demand (Requirement 24) | ✅ done |
| 9 | Scenario, patch set, version and reference checker | ✅ done |
| 10 | Run, results, events and trajectories (Req 10, 11, 12) | ✅ done |
| 11 | Comparison and AI (Req 5, 13, 14, 15) | ✅ done |
| 12 | Project deletion record and evaluation report list (Req 26, 27) | ✅ done |
| 13 | Key builders and run fingerprint (Req 21, 22, 24.42–24.44, 26.14–26.17) | ✅ done |
| 14 | Cross-contract checks | ✅ done |
| 15 | Checkpoint: every contract family in place | ✅ done |
| 16 | Parity artifacts and drift check | ✅ done |
| 17 | Documentation and decision records | ✅ done |
| 18 | Gate G1 evidence | ✅ done |
| 19 | Gate G1 checkpoint | ✅ done |

**Entities delivered (50+ contracts):** Project, StudyArea, NetworkRevisionManifest,
NetworkIdIndex, ArtifactEntry; ProjectMembership, AllowlistUser and the member/role
request+view contracts; Zone, ZoneSet, ZoneSetManifest, TrafficInput, OdCell, OdMatrix,
TimeProfile, DemandRequest, DemandSwitch, DemandBuild, DemandRevisionManifest and the
demand-build request; Operation (5 types), PatchSet, Scenario, ScenarioVersion and its
create request; Run, ResultManifest, RunMetrics, RunEvent (5 members), TelemetrySample,
TrajectoryChunk; ComparisonResult and its embedded delta/disclosure/limitation/provenance/
demand-totals shapes; PlanningProposal, PlanningCandidate, EvaluationReport,
EvaluationFinding, EvaluationReportSummary, EvaluationReportList; ProjectDeletionRecord;
ErrorEnvelope.

### `infrastructure-security` — 100% (136/136 leaf tasks) — gate G1 passed

All twelve stacks, the cross-stack test suite, cfn-guard rules, the CI/deploy
workflows, operator scripts (deploy, teardown, admin bootstrap, E2E users,
fallback seeder), the Request_Register, README and runbooks are all complete.

**Current test suite: 67 files / 972 tests passing** (Vitest, Node 24).
Both `dev` and `demo` synths succeed credential-free with zero unsuppressed
cdk-nag findings. Typecheck, lint, and `bash -n` / shellcheck on all scripts
are clean.

**Gate G1 passed on a clean clone.** Checks that need a human-approved deploy
environment and a real AWS account (IS-3, IS-5, IS-6, Pre_Token p95) remain
unmeasured.

| # | Section | Status |
|---|---|---|
| 1 | Decision records (ADR-009/010/011) and change-request PRs | ✅ done |
| 2 | Package skeleton and committed `cdk.json` context | ✅ done |
| 3 | Naming, limits and configuration (pure) | ✅ done |
| 4 | IAM core: matching, S3 patterns, permission table + linter | ✅ done |
| 5 | Pure planners (auth URLs, CSP, SPA rewrite, DNS, ASL check, Runtime_Config, register) | ✅ done |
| 6 | Checkpoint: pure core complete | ✅ done |
| 7 | Base constructs and aspects (`SimtjStack`, `ComponentFunction`, `FargateJob`, `JobStateMachine`, custom resources, tags, log groups, cdk-nag) | ✅ done |
| 8 | Network_Stack and `bin/app.ts` entry | ✅ done |
| 9 | Storage_Stack | ✅ done |
| 10 | Metadata_Stack with `ProjectItemsIndex` | ✅ done |
| 11 | Cost_Stack with Limits_Parameters and the Fallback_Flag | ✅ done |
| 12 | Auth_Stack (ADR-009 merged) | ✅ done |
| 13 | Agents_Stack | ✅ done |
| 14 | Simulation_Stack | ✅ done |
| 15 | Realtime_Stack | ✅ done |
| 16 | Checkpoint: data/auth/agents/simulation/realtime stacks | ✅ done |
| 17 | Api_Stack (project deletion + AI workers + P1 custom domain) | ✅ done |
| 18 | Web_Cert_Stack and Web_Stack (ADR-010/011 merged) | ✅ done |
| 19 | Observability_Stack | ✅ done |
| 20 | CI_Access_Stack (GitHub OIDC) | ✅ done |
| 21 | Cross-stack tests (role-policies, synth-scan, source scans) | ✅ done |
| 22 | Checkpoint: all stacks and cross-stack tests | ✅ done |
| 23 | cfn-guard rules + cdk-nag finalize + gitleaks config | ✅ done |
| 24 | CI workflow (`ci.yml`) and deploy workflow (`deploy.yml`) | ✅ done |
| 25 | Operator scripts (`deploy.sh`, `teardown.sh`, admin/E2E/seeder scripts) | ✅ done |
| 26 | Request_Register (`REQUESTS.md`, IR-001–IR-020) wired into synth | ✅ done |
| 27 | README and SES runbook | ✅ done (27.3 runbook/readme tests) |
| 28 | Gate G1 evidence | ✅ done |
| 29 | Gate G1 checkpoint | ✅ done |

**What was built (summary):**

- **13 stacks** (Network, Storage, Metadata, Cost, WebCert, Auth, Agents, Simulation,
  Realtime, Api, Web, Observability + account-scoped CiAccess) synthesize credential-free.
- **67 Vitest test files / 972 tests** — per-stack colocated tests, 19 fast-check
  property tests (Properties 1–19), whole-app synth-scan, per-role IAM snapshots,
  source-code literal scans, workflow YAML audit, script-behaviour harness with
  fake-aws, register link-coverage, runbook/readme doc assertions.
- **GitHub Actions:** `ci.yml` (PR + push gate: build → lint → typecheck → test →
  contracts drift → synth dev+demo → cfn-guard → gitleaks) and `deploy.yml`
  (workflow_dispatch, human-gated OIDC, plan+deploy jobs, `SimTJ-Shared-Diff` /
  `SimTJ-Shared-Deploy-<env>` roles).
- **Operator scripts:** `scripts/deploy.sh`, `teardown.sh`, `create-first-admin.sh`,
  `set-auth-secrets.sh`, `create-e2e-users.sh`, `revoke-user-sessions.sh`,
  `seed-demo-fallback.sh`/`.mjs` (P1, A-09 gated), with `scripts/lib/guard.sh`,
  `stack-order.mjs`, and `seed-check.mjs`.
- **Install scripts:** `scripts/ci/install-cfn-guard.sh` (cfn-guard 3.2.1, real
  SHA-256 verified) and `install-gitleaks.sh` (gitleaks 8.30.1, real SHA-256).
- **Docs:** `infrastructure/cdk/README.md` (deploy prerequisites, first-deploy
  sequence, Measured table), `docs/runbooks/ses-email.md` (8-section SES runbook,
  IS-3 DKIM gate, first-admin bootstrap), `infrastructure/cdk/REQUESTS.md`
  (Request_Register IR-001–IR-020, wired into `loadConfig` so an unknown
  `requestId` fails synth).

**Bugs caught by tests (real issues fixed):**

- `lib/permissions.ts` doubled wildcard for `name/suffix` S3 refs and failed to
  substitute `<env>` in `iotClient` ARNs — both caught by fast-check Properties
  12 and 13, fixed in place, properties not weakened.
- `lib/aspects/log-groups.ts` skipped CDK `CustomResourceProvider` handler Lambdas
  (emitted as raw `CfnResource`, not `CfnFunction`) — caught by the whole-app
  synth-scan (task 21.2 requirement R-10), fixed with a raw-CfnResource branch and
  a per-stack late-sweep validation hook.
- `lib/aspects/tags.ts` Tag-aspect stabilization loop (`PossibleInfiniteLoopDetected`)
  — fixed by moving from `Tags.of().add()` to `TagManager.of(node).setTag(key,value,100)`.
- `lib/constructs/component-function.ts` `require('node:fs')` failed in the compiled
  ESM synth bundle (no `require` shim) — fixed to a top-level `import * as fs`.

**Cross-spec gaps recorded and open** (each needs its own PR in the owning spec):
- G-01 (IR-020): `@simtj/contracts` does not export the flat Key_Builder template
  table; `lib/s3-prefixes.ts` hand-maintains `EVALUATION_REPORT_TEMPLATE`.
- G-02/G-03: job entrypoints and failure handlers (simulation-lifecycle).
- G-11: User_E token path (integrated-e2e).
- G-16: IoT authorizer naming (realtime-mqtt).
- G-17: project-delete-worker safety margin (geospatial-persistence).
- A-09: `PRECOMPUTED` data label not yet in `@simtj/contracts`; the
  `seed-demo-fallback` seeder is gated behind a clear error naming A-09.

### `geospatial-persistence` — 100% (138/138 leaf tasks) — gate G2 passed

All sections complete (1–27). Gate G2 passed on a clean clone of HEAD `7b0825e`
plus an uncommitted overlay of infra fixes (`allowBuilds.esbuild`, cdk test
tmpdir cleanup); without the overlay, install fails at HEAD. Evidence:
`packages/geospatial/G2_EVIDENCE.md`. Note: section headers 11, 14 and 15 show
unchecked at the top-level despite all their leaves being `[x]` — a minor
bookkeeping gap, all substantive work is done. Uncommitted on the working branch.

| # | Section | Status |
|---|---|---|
| 1 | Shared root manifests, package skeletons and prerequisites | ✅ done |
| 2 | `@simtj/geospatial` projection, area and box | ✅ done |
| 3 | `@simtj/geospatial` spatial lookup and `roads.geojson` schema | ✅ done |
| 4 | `@simtj/geospatial` zones and TAZ | ✅ done |
| 5 | Checkpoint: `@simtj/geospatial` pure modules | ✅ done |
| 6 | `simtj_geoprep` pure modules | ✅ done |
| 7 | `simtj_geoprep` Network_Preparer with the real netconvert | ✅ done |
| 8 | Checkpoint: `simtj_geoprep` | ✅ done |
| 9 | Zona Río fixture | ✅ done |
| 10 | Checkpoint: fixture | ✅ done |
| 11 | `services/api` core: adapters, store and pipeline | ✅ done (all leaves `[x]`, header not ticked) |
| 12 | Checkpoint: `services/api` core | ✅ done |
| 13 | Projects and membership | ✅ done |
| 14 | Study areas | ✅ done (all leaves `[x]`, header not ticked) |
| 15 | Scenarios and versions | ✅ done (all leaves `[x]`, header not ticked) |
| 16 | Zone sets | ✅ done |
| 17 | Demand inputs and demand switch | ✅ done |
| 18 | Approval merge | ✅ done |
| 19 | Artifact access | ✅ done |
| 20 | Allowlist and Pre_Token_Trigger | ✅ done |
| 21 | Project deletion | ✅ done |
| 22 | Orphan_Sweeper and job failure handlers | ✅ done |
| 23 | Cross-route properties, static checks and bundles | ✅ done |
| 24 | Checkpoint: route handlers | ✅ done |
| 25 | Integration tests with DynamoDB Local and MinIO | ✅ done |
| 26 | Evidence and documentation | ✅ done |
| 27 | Gate G2 checkpoint | ✅ done |

### `simulation-lifecycle` — 100% (98/98 leaf tasks) — gate G3 passed LOCALLY only — merged (PR #9, `b13a44b`)

All leaf tasks ticked (tasks 1–23; the section 1 header box is unticked, a
bookkeeping gap only). Evidence: `docs/evidence/simulation-lifecycle-G3.md`. Ran
locally with real `netconvert`/`duarouter`/`sumo` 1.28.0 (arm64), the real
`@simtj/scenario-engine` validator, DynamoDB Local, filesystem blob store and
JSONL event sink. **No** Step Functions, ECS, Fargate, S3, IoT Core or API Gateway
execution; nothing deployed. Observed: baseline SUCCEEDED (5.6 s, 1 trajectory
chunk, 939,392 B); bad patch set ended `FAILED/VALIDATION_FAILED`; one
`correlationId` carried through input, events and manifest (local path); suite
counts 389 TS, 380 + 30 (`-m sumo`) container tests, image built for linux/arm64.
Measured numbers: `services/simulation/MEASUREMENTS.md`.

### `web-shell-auth` — draft PR #6 (`feat/web-shell-auth-1.3`) — gate G2 NOT passed

On that branch 113 of 113 leaf tasks (and 18 of 19 section headers) are ticked;
section 19 (gate) stays `[-]`. Not on `main`. Evidence:
`apps/web/G2_EVIDENCE.md` on that branch: 2 of 7 gate commands exit 0. Failing:
missing feature entries `editor`, `playback`, `comparison`, `realtime` (build,
typecheck, lint, `build:test`), X-13 run-state snapshot (one by-design failing
prerequisite test), and the CI browser job (G-9) is absent.

### `2d-editor` — 25% (36/145 leaf tasks)

`packages/scenario-engine` (sections 1–7) done and merged (PR #8). `apps/web`
editor UI (sections 8+) not started.

## Open follow-ups

From `packages/geospatial/G2_EVIDENCE.md`:

- **Uncommitted overlay:** `allowBuilds.esbuild` and the cdk test tmpdir cleanup
  (`vitest.config.ts`, `test/global-tmpdir.ts`) still need committing by `infra-agent`.
- **Fakes in integration:** Cognito, Step Functions, Lambda and SSM are fakes; the
  job is a local subprocess. No cloud execution happened.
- ~~`scenario-engine` `validatePatchSet` missing~~ **Closed:** it exists and is
  wired in the simulation validator (real engine in G3).
- **`services/api`: swap fails-closed validator for `@simtj/scenario-engine`**
  (still open; `geo-agent`).
- **CDK env gaps:** `NETWORK_PREP_STATE_MACHINE_ARN`, `DEMAND_BUILD_STATE_MACHINE_ARN`
  and `MAX_PROJECT_DELETION_SECONDS` unset for the API; sweeper and failure
  handlers not wired (`infra-agent` requests).
- **Accepted fixture-only tolerance (R-01):** `maxUnreachableEdgeShare` 0.02 in
  `FIXTURE_SETTINGS` only. Default settings still reject the real Zona Río box with
  `TOPOLOGY_INVALID/UNREACHABLE_REGION`.
- **Contract gap:** `CreateScenarioVersionRequest` with a nested unsupported
  `schemaVersion` returns a different code than specified (`contracts-agent`).
- **Unmeasured hypotheses 21.1 and 24.9:** human-run in dev, see `PERFORMANCE.md`;
  no number is claimed.
- **Leaked `cdk.out*` dirs:** 576 old directories in the temp dir; delete manually.

### `synthetic-demand` — 100% (82/82 leaf tasks) — gate G2 passed

All sections complete including gate G2, which passed on a clean clone of HEAD
`7b0825e` plus an uncommitted overlay (64 changed tracked files, 161 untracked).
Evidence: `packages/demand/G2_EVIDENCE.md`. Built as planned in Python 3.12 with
`uv` under `packages/demand`. Sections 1–4 headers are checked; sections 5–15
(with gaps 7, 9, 11) have all leaves `[x]` but headers not ticked — all
substantive work is done.

| # | Section | Status |
|---|---|---|
| 1 | Shared root manifests, package skeleton and prerequisites | ✅ done |
| 2 | Errors and the schema layer | ✅ done |
| 3 | Zones and the semantic layer | ✅ done |
| 4 | Allocation, O-format and vTypes | ✅ done |
| 5 | Canonical XML, routability accounting and the outcome gate | ✅ done (all leaves `[x]`) |
| 6 | Fingerprint and manifest | ✅ done (all leaves `[x]`) |
| 8 | SUMO tools and the pipeline with real tools | ✅ done (all leaves `[x]`) |
| 10 | Orchestrator and persistence with fakes | ✅ done (all leaves `[x]`) |
| 12 | AWS adapters, limits, task entrypoint and CLI | ✅ done (all leaves `[x]`) |
| 13 | Read function and the public Routability_Checker | ✅ done (all leaves `[x]`) |
| 14 | Zona Río demand fixture | ✅ done (all leaves `[x]`) |
| 15 | Cross-cutting checks and documentation | ✅ done (all leaves `[x]`) |
| 16 | Gate G2 checkpoint | ✅ done |

**Gate G2 evidence (clean clone, observed):** `uv sync --locked`, `uv run pytest`
(13393 passed), `pytest packages/demand -m sumo` (15 passed), `ruff check`,
`ruff format --check` and `simtj-demand rebuild-fixture --check` (all 5 checksums
match) all exit 0; `CI=1` profile run 504 passed. arm64 + `eclipse-sumo` 1.28.0
wheel only. The clean clone caught real defects (git-ignored lane-permission net,
Property 2 `filter_too_much`, Property 3 builder bug), all fixed without weakening
tests.

**Open follow-ups** (from `packages/demand/G2_EVIDENCE.md`):

- **X-01 (contracts-agent):** `DemandPointer`, `DemandOdInputs`, `PerClassCounts`
  and draft cases (incl. DC-28 fixture fix) are uncommitted; contracts PR not
  merged. `pnpm lint` fails on `demand-pointer.test.ts` (`numRuns` override, Req
  7.10) and must be fixed first. Property 16 refinement-skip question still to be
  raised.
- **X-02 (infra-agent, IR-010):** `demand-build-task` lacks `s3:DeleteObject` on
  `projects/*/demand/*`; `LIMITS_PARAMETER_PREFIX` not set; no Choice on
  `$.Containers[0].ExitCode`.
- **X-03 (infra-agent, IR-011):** `orphan-sweeper` does not delete on `demand`.
- **X-04 (simulation-agent):** no SUMO image, no `build-demand` entrypoint, no
  run-time `vtypes.add.xml` load order; image SUMO version unknown.
- **X-06 (docs gap):** `DEMANDFP#` claim item and the "no GSI1 on FAILED pointers"
  rule are missing from `docs/DATA_MODEL.md` and the geospatial-persistence item
  table.
- **R-C:** x86_64 unverified; committed `CHECKSUMS` hold for arm64 + SUMO 1.28.0.
- **Not run:** cloud integration tests (need deployed infra and credentials),
  fixture rebuild in the ARM64 image (blocked by X-04), GitHub Actions CI.
- **Root `pnpm format:check` script missing** although `tech.md` lists it
  (`pnpm exec prettier --check .` fails on 124 files). `infra-agent` item: add the
  script or amend `tech.md`.
- **Optional:** X-05 (`assumptions.toolOptions`); X-07 has no separate `-m sumo` CI job.

From `docs/evidence/simulation-lifecycle-G3.md` and the PR #9 review:

- **realtime Run_Event_Publisher missing** (`realtime-agent`): `services/simulation`
  runs a labelled stand-in, `UnavailableEventSink` in `task.py`.
- **IR-012 (infra-agent, ACCEPTED):** rows SR-01..SR-14 are wiring for a deployed
  environment and are unverified. Includes new Lambda env vars (`ECS_CLUSTER`,
  `ENVIRONMENT`), `ecs:StopTask` and `states:StopExecution` for run-cancel, an
  EventBridge rule for run-reconciler, the Choice reading `$.validation.status`,
  and the task `ResultSelector` keys. SR-09 (CI arm64 image build, DynamoDB Local
  service container, `sumo` marker job) not verified in CI.
- **CI `contracts-lint` out-of-memory:** CI is red on all PRs; ignored for now.
- **Design deviations accepted:** D-1 departure re-basing and the HTTP 409
  override.
- **Cloud G3 and measurements** (15.3 across API Gateway/Step Functions/ECS, 17.5
  `wallClockSeconds`, `estimatedCostUsd`, task size) need a human-approved deploy.
- **`ResultManifest` breaking change:** six new required fields; consumers must
  update.
- **x86_64 unverified** for the SUMO runner image (arm64 only).
- **X-01** contract additions: PR status unconfirmed. **X-08/X-14** runner-side
  test of `CONFLICTING_OPERATIONS`/`INVALID_OPERATION_TARGET` not added.
- **Not measured:** compressed image size, in-container memory, S3 upload time.

## Not started

- `3d-playback` — 0 of 88 tasks
- `ai-evaluation-agent` — 0 of 105 tasks
- `ai-planning-agent` — 0 of 90 tasks
- `integrated-e2e` — 0 of 127 tasks
- `realtime-mqtt` — 0 of 73 tasks
- `scenario-comparison` — 0 of 111 tasks

## Method and caveats

- `data-contracts` leaf counts come from the DAG task tool (authoritative, 139
  leaf tasks). `infrastructure-security` is counted from the task tool (136 total,
  136 complete). `geospatial-persistence` is counted from the task tool (138 total,
  138 complete). `synthetic-demand` is counted from the task tool (82 total, 82
  complete). Other not-started specs are counted from
  `tasks.md` sub-task checkboxes (structural, not status).
- Leaf totals use sub-task checkboxes for `simulation-lifecycle` (98/98),
  `2d-editor` (36/145, counted on `main`) and `web-shell-auth` (113/113, counted on
  `origin/feat/web-shell-auth-1.3`, not merged). The grand total is 1466 (763 done +
  703 remaining), the sum of the per-spec rows.
- All completed infra-security tasks were verified with `pnpm --filter
  infrastructure test`, `typecheck`, `lint`, and credential-free `synth` for both
  dev and demo after each wave. No work is fabricated; the Measured rows in the
  README remain empty until a human-approved deploy fills them.
- `infrastructure-security` work is uncommitted on a working branch.
- Point-in-time snapshot; update after the next gate.
