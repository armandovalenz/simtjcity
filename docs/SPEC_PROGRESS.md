# SimTJ City — spec task execution progress

_Last updated 2026-11-03 — `infrastructure-security` complete (136/136, gate G1
passed); `geospatial-persistence` at 110/111 (99%) — one leaf remaining before
gate G2. Source of truth: the checkbox markers in `.kiro/specs/<spec>/tasks.md`
and the DAG task tool. Leaf counts for `data-contracts` and
`infrastructure-security` come from the task tool (authoritative); other specs are
counted from their `tasks.md` sub-task checkboxes._

## Summary

- **Specs:** 14 total — 3 complete, 1 at gate G2, 10 not started
- **Leaf tasks:** 406 of 1530 complete (27%), 1 pending before gate G2
- **Overall:** `██████░░░░░░░░░░░░░░` 27%
- **Wave 0:** `repo-scaffold` complete, gate G0 passed.
- **Wave 1:** `data-contracts` **complete (139/139), gate G1 passed, merged to
  `main`.** `infrastructure-security` **complete (136/136), gate G1 passed** —
  ready to merge. `geospatial-persistence` **110/111 (99%)** — one leaf (26.1
  negative checks) before gate G2.

## Progress by spec

Ordered most to least complete. "Tasks" counts leaf (sub) tasks; section headers excluded.

| Spec | Status | Done | Remaining | Total | % | |
|---|---|--:|--:|--:|--:|---|
| `repo-scaffold` | Complete | 21 | 0 | 21 | 100% | `████████████` |
| `data-contracts` | Complete | 139 | 0 | 139 | 100% | `████████████` |
| `infrastructure-security` | Complete | 136 | 0 | 136 | 100% | `████████████` |
| `geospatial-persistence` | At gate G2 | 110 | 1 | 111 | 99% | `████████████` |
| `2d-editor` | Not started | 0 | 145 | 145 | 0% | `░░░░░░░░░░░░` |
| `integrated-e2e` | Not started | 0 | 127 | 127 | 0% | `░░░░░░░░░░░░` |
| `web-shell-auth` | Not started | 0 | 113 | 113 | 0% | `░░░░░░░░░░░░` |
| `scenario-comparison` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `ai-evaluation-agent` | Not started | 0 | 105 | 105 | 0% | `░░░░░░░░░░░░` |
| `simulation-lifecycle` | Not started | 0 | 98 | 98 | 0% | `░░░░░░░░░░░░` |
| `ai-planning-agent` | Not started | 0 | 90 | 90 | 0% | `░░░░░░░░░░░░` |
| `3d-playback` | Not started | 0 | 88 | 88 | 0% | `░░░░░░░░░░░░` |
| `realtime-mqtt` | Not started | 0 | 73 | 73 | 0% | `░░░░░░░░░░░░` |
| `synthetic-demand` | Not started | 0 | 66 | 66 | 0% | `░░░░░░░░░░░░` |
| **Total** | | **406** | **1124** | **1530** | **27%** | `██████░░░░░░` |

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

### `infrastructure-security` — 93% (127/136 leaf tasks) — in progress

All twelve stacks, the cross-stack test suite, cfn-guard rules, the CI/deploy
workflows, operator scripts (deploy, teardown, admin bootstrap, E2E users,
fallback seeder), the Request_Register, README and runbooks are all complete.

**Current test suite: 67 files / 972 tests passing** (Vitest, Node 24).
Both `dev` and `demo` synths succeed credential-free with zero unsuppressed
cdk-nag findings. Typecheck, lint, and `bash -n` / shellcheck on all scripts
are clean.

**Remaining: gate G1 only.** The G1 evidence tasks (28.1 clean-clone run,
28.2 negative-check worktree, 28.3 PR evidence record) and the 29 checkpoint
have not run yet. These require a human-approved deploy environment and a real
AWS account for some checks (IS-3, IS-5, IS-6, Pre_Token p95).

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
| 28 | Gate G1 evidence | ☐ not started |
| 29 | Gate G1 checkpoint | ☐ not started |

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

### `geospatial-persistence` — 99% (110/111 leaf tasks) — at gate G2

All route-handler sections complete (1–25); one leaf remaining: **26.1 run the
negative checks and record them**. Sections 26 (evidence/docs) and 27 (gate G2
checkpoint) headers not yet ticked. Note: section headers 11, 14 and 15 show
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
| 26 | Evidence and documentation | ◐ 26.1 (negative checks) remaining |
| 27 | Gate G2 checkpoint | ☐ not run |

## Not started

- `2d-editor` — 0 of 145 tasks
- `3d-playback` — 0 of 88 tasks
- `ai-evaluation-agent` — 0 of 105 tasks
- `ai-planning-agent` — 0 of 90 tasks
- `integrated-e2e` — 0 of 127 tasks
- `realtime-mqtt` — 0 of 73 tasks
- `scenario-comparison` — 0 of 111 tasks
- `simulation-lifecycle` — 0 of 98 tasks
- `synthetic-demand` — 0 of 66 tasks
- `web-shell-auth` — 0 of 113 tasks

## Method and caveats

- `data-contracts` leaf counts come from the DAG task tool (authoritative, 139
  leaf tasks). `infrastructure-security` is counted from the task tool (136 total,
  136 complete). `geospatial-persistence` is counted from `tasks.md` sub-task
  checkboxes (43 done / 111 total). Other not-started specs are counted from
  `tasks.md` sub-task checkboxes (structural, not status).
- Leaf totals for the not-started specs use the same structural counts as before;
  the grand total is 1530 (infra-security confirmed at 136 from the task tool).
- All completed infra-security tasks were verified with `pnpm --filter
  infrastructure test`, `typecheck`, `lint`, and credential-free `synth` for both
  dev and demo after each wave. No work is fabricated; the Measured rows in the
  README remain empty until a human-approved deploy fills them.
- `infrastructure-security` work is uncommitted on a working branch; sections 28–29
  (G1 evidence and checkpoint) have not run.
- Point-in-time snapshot; update after gate G1 completes.
