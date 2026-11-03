# SimTJ City — spec task execution progress

_Last updated 2026-11-02 while `infrastructure-security` is in progress on branch
(all stacks landed; sections 1–16, 18, 19 done, section 17 all-but-17.5, remaining
work is cross-stack tests, CI, scripts, docs and gate G1). Source of truth: the
checkbox markers in `.kiro/specs/<spec>/tasks.md` and the DAG task tool. Leaf counts
for `data-contracts` come from the task tool (authoritative); other specs are
counted from their `tasks.md` sub-task checkboxes._

## Summary

- **Specs:** 14 total — 2 complete, 1 in progress, 11 not started
- **Leaf tasks:** 238 of 1392 complete (17%), rest in progress or not started
- **Overall:** `███░░░░░░░░░░░░░░░░░` 17%
- **Wave 0:** `repo-scaffold` complete, gate G0 passed.
- **Wave 1:** `data-contracts` **complete (139/139), gate G1 passed, merged to
  `main`.** `infrastructure-security` is now **in progress (78/105)** — unblocked
  once contracts merged.

## Progress by spec

Ordered most to least complete. "Tasks" counts leaf (sub) tasks; section headers excluded.

| Spec | Status | Done | Remaining | Total | % | |
|---|---|--:|--:|--:|--:|---|
| `repo-scaffold` | Complete | 21 | 0 | 21 | 100% | `████████████` |
| `data-contracts` | Complete | 139 | 0 | 139 | 100% | `████████████` |
| `infrastructure-security` | In progress | 78 | 24 | 105 | 74% | `█████████░░░` |
| `2d-editor` | Not started | 0 | 145 | 145 | 0% | `░░░░░░░░░░░░` |
| `integrated-e2e` | Not started | 0 | 127 | 127 | 0% | `░░░░░░░░░░░░` |
| `web-shell-auth` | Not started | 0 | 113 | 113 | 0% | `░░░░░░░░░░░░` |
| `geospatial-persistence` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `scenario-comparison` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `ai-evaluation-agent` | Not started | 0 | 105 | 105 | 0% | `░░░░░░░░░░░░` |
| `simulation-lifecycle` | Not started | 0 | 98 | 98 | 0% | `░░░░░░░░░░░░` |
| `ai-planning-agent` | Not started | 0 | 90 | 90 | 0% | `░░░░░░░░░░░░` |
| `3d-playback` | Not started | 0 | 88 | 88 | 0% | `░░░░░░░░░░░░` |
| `realtime-mqtt` | Not started | 0 | 73 | 73 | 0% | `░░░░░░░░░░░░` |
| `synthetic-demand` | Not started | 0 | 66 | 66 | 0% | `░░░░░░░░░░░░` |
| **Total** | | **238** | **1154** | **1392** | **17%** | `███░░░░░░░░░` |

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

**Shared pure logic (identical TS + Python):** `authorize`/`resolveRole`, the
Key_Builder (S3 + DynamoDB keys) with `parseKey`, `computeRunFingerprint`, the
Reference_Checker, `operationTargetKey`/`mergeCandidateOperations`, comparison delta
arithmetic + `checkReportAgainstComparison`, and the deletion TTL/time helpers. Plus
the generation pipeline (Zod → JSON Schema → Pydantic + constants + bound fixtures) and
the cross-language parity artifacts and drift check.

**Correctness Properties proven:** all `FOR ALL` criteria have a property test
(TS and/or Python per the design's language list), including the 15 cross-language
parity properties (TS-reads-Python, Python-reads-TS, invalid-fixture parity,
fingerprint, Key_Builder, authorization, reference-checker, merge, deletion decisions,
etc.). 100-run budget, deterministic CI seed.

**Decisions recorded:** DC-1 through DC-24 plus the resolved cross-document
ambiguities (D-04 `scenarioVersionId`, D-05 version-id format, `baseNetworkRevisionId`,
`VERSION#v000001`, the `run.stage` status pair). Documented in
`packages/contracts/DECISIONS.md`; compatibility policy + per-contract 1.0.0 entries in
`CHANGELOG.md`.

**Bugs found and fixed during the run:**
- Nondeterministic property tests (Properties 57/58, string-length) that failed only
  on certain test-file orders — fixed with content-refinement-aware seed selection;
  verified across 8 clean full-suite runs.
- A regression in the Python string-length property surfaced mid-run and fixed.
- A false positive in the workspace WS-PBT linter (`scripts/check-workspace.mjs`) that
  flagged the legitimate domain `seed` field (Req 21.1) and the word `@settings` in
  docstrings — narrowed so it still catches real fast-check/Hypothesis overrides.
  (Infra-owned; folded into the contracts branch per the fast-path decision since the
  product is not yet in production.)

**DC-3 MQTT payload evidence (section 10.4):** measured bytes for max-size
`RunEvent` members against the 65,536-byte limit — `run.progress` 268,
`run.stage` 248, `run.warning` 790, `run.completed` 1275, `run.telemetry` 45,257.
The 200-vehicle telemetry cap keeps the largest member near 45 KB, under the limit.

**Known follow-up / documented debt (owned by sibling families, tracked in
`DECISIONS.md` and enforced by `fixtures-coverage.test.ts`):** invalid-fixture tags for
rejection criteria 2.2/2.3/2.4/2.6/7.5 and refinements RF-11/RF-11b/RF-11c/RF-27
(geo-primitive & scenario-version families), and a standalone valid fixture for
`EvaluationFinding` (AI evaluation family). Each needs its own contract-change PR.

**G1 evidence note:** the gate evidence (exit codes, counts, negative checks, pinned
versions) is recorded in `.kiro/specs/data-contracts/ORCHESTRATION_NOTES.md`. Two
line items (DC-3 byte counts and R-12 trajectory parse times) are referenced rather
than freshly captured; transcribe into the PR record if literal evidence is needed.

### `infrastructure-security` — 74% (78/105 leaf tasks) — in progress

All twelve stacks landed. Sections 1–16, 18 and 19 complete; section 17 (Api_Stack)
is done except 17.5 (the P1 `apiDomainName` custom domain); section 20 has 20.1
(CI_Access_Stack) done. Remaining: finish 17.5/20, cross-stack tests (21–22),
cfn-guard/cdk-nag/gitleaks (23), CI and deploy workflows (24), operator scripts (25),
the Request_Register (26), README and runbooks (27) and gate G1 (28–29). Uncommitted
on the working branch (not yet in a PR / not merged to `main`). Built as planned in
TypeScript (AWS CDK v2, Node 24 ESM, Vitest, fast-check) under `infrastructure/cdk`.

| # | Section | Status |
|---|---|---|
| 1 | Decision records (ADR-009/010/011) and change-request PRs | ✅ done |
| 2 | Package skeleton and committed `cdk.json` context | ✅ done |
| 3 | Naming, limits and configuration (pure) | ✅ done |
| 4 | IAM core: matching, S3 patterns, permission table + linter | ✅ done |
| 5 | Pure planners (auth URLs, CSP, SPA rewrite, DNS, ASL check, Runtime_Config, register) | ✅ done |
| 6 | Checkpoint: pure core complete | ✅ done |
| 7 | Base constructs and aspects (`SimtjStack`, `ComponentFunction`, `FargateJob`, `JobStateMachine`, custom resources, tags, log groups, cdk-nag) | ✅ done |
| 8 | Network_Stack and the `bin/app.ts` entry | ✅ done |
| 9 | Storage_Stack | ✅ done |
| 10 | Metadata_Stack with `ProjectItemsIndex` | ✅ done |
| 11 | Cost_Stack with Limits_Parameters and the Fallback_Flag | ✅ done |
| 12 | Auth_Stack (ADR-009 merged) | ✅ done |
| 13 | Agents_Stack | ✅ done |
| 14 | Simulation_Stack | ✅ done |
| 15 | Realtime_Stack | ✅ done |
| 16 | Checkpoint: data/auth/agents/simulation/realtime stacks | ✅ done |
| 17 | Api_Stack (project deletion + AI workers) | ◐ 17.1–17.4, 17.6 done; 17.5 (custom domain) remaining |
| 18 | Web_Cert_Stack and Web_Stack (ADR-010/011 merged) | ✅ done |
| 19 | Observability_Stack | ✅ done |
| 20 | CI_Access_Stack | ◐ 20.1 done |
| 21 | Cross-stack tests | ☐ not started |
| 22 | Checkpoint: all stacks and cross-stack tests | ☐ not started |
| 23 | cfn-guard, cdk-nag and secrets scanning | ☐ not started |
| 24 | CI and deploy workflows (`.github/`) | ☐ not started |
| 25 | Operator scripts (`scripts/`) | ☐ not started |
| 26 | Request_Register | ☐ not started |
| 27 | README and runbooks | ☐ not started |
| 28 | Gate G1 evidence | ☐ not started |
| 29 | Gate G1 checkpoint | ☐ not started |

**All twelve stacks and the pure core are landed** with colocated tests, and
Correctness Properties 1–16 and 19–22 have fast-check tests. Gate G1 (sections 28–29)
is **not** reached: the cross-stack scans, cfn-guard/cdk-nag/gitleaks pass, CI
workflow, operator scripts, Request_Register and runbooks do not exist yet.

**Open PBT counterexamples — real bugs in `lib/permissions.ts`, still recorded as
failing** in `.kiro/specs/infrastructure-security/tasks.meta.json`. Note the tasks
that own them (4.6, 4.7) are checked `[x]` and the dependent stacks (14, 17) have
since been completed, so these counterexamples are an unresolved inconsistency to
reconcile before gate G1, not a closed item:
- **Property 13 (Environment isolation of ARNs, Req 8.6):** the `iotClient` case of
  `renderResource()` does not substitute the `<env>` placeholder, so the `sumo-task`
  client ARN `arn:aws:iot:…:client/simtj-<env>-runner-*` is identical for `dev` and
  `demo` — a cross-Environment leak. Fix: run the `iotClient` prefix through the same
  `<env>` → `ctx.env` substitution as `iotTopic`.
- **Property 12 (Key_Builder coverage, Req 2.11/3.4/3.14/3.16):** `name/suffix`
  sub-path S3 refs render a doubled wildcard (`projects/*/demand/*/*/od-inputs.json`)
  because the base `S3_PATTERNS` value already ends in `*`, so every sub-path GetObject
  grant (networkBoundary, networkIdIndex, networkManifest, demandManifest,
  demandOdInputs, zoneSetManifest, runResultManifest, runMetrics) fails to match its
  real key. Fix in task 4.3 (`lib/permissions.ts`): drop the extra `*/` when appending
  a sub-path suffix to the area pattern.

## Not started

- `2d-editor` — 0 of 145 tasks
- `3d-playback` — 0 of 88 tasks
- `ai-evaluation-agent` — 0 of 105 tasks
- `ai-planning-agent` — 0 of 90 tasks
- `geospatial-persistence` — 0 of 111 tasks
- `integrated-e2e` — 0 of 127 tasks
- `realtime-mqtt` — 0 of 73 tasks
- `scenario-comparison` — 0 of 111 tasks
- `simulation-lifecycle` — 0 of 98 tasks
- `synthetic-demand` — 0 of 66 tasks
- `web-shell-auth` — 0 of 113 tasks

## Method and caveats

- `data-contracts` leaf counts come from the DAG task tool (the orchestrator's
  authoritative state, 139 leaf tasks). Other specs are counted from `tasks.md`
  sub-task checkboxes; their tasks.md still use `[~]` staging markers, so their
  leaf totals are structural, not status.
- `infrastructure-security` is counted from its `tasks.md` `[x]` markers: 78 of
  105 numbered leaf sub-tasks. The earlier snapshot listed its total as 107 (a
  structural estimate while it was not started); the authoritative checkbox count
  is 105, so the grand total is 1392. Its per-task PBT status is in
  `tasks.meta.json`, which still records Properties 12 and 13 as failing even
  though their owning tasks (4.6, 4.7) and dependent stacks are checked complete.
- Counts reflect what the orchestrator marked complete after verified
  `build`/`test`/`typecheck`/`lint` runs per task, plus the G1 clean-clone gate
  for `data-contracts`, not an independent third-party re-run.
  `infrastructure-security` work is uncommitted on a working branch; its gate G1
  (sections 28–29) has not run and two property counterexamples in
  `lib/permissions.ts` are open.
- Point-in-time snapshot; update after each group or checkpoint.
