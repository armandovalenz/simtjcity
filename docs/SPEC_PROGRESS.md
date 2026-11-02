# SimTJ City — spec task execution progress

_Last updated 2026-11-02 after `data-contracts` completed and merged to `main`
(PR #1). Source of truth: the checkbox markers in `.kiro/specs/<spec>/tasks.md`
and the DAG task tool. Leaf counts for `data-contracts` come from the task tool
(authoritative); other specs are counted from their `tasks.md` sub-task
checkboxes._

## Summary

- **Specs:** 14 total — 2 complete, 12 not started
- **Leaf tasks:** 160 of 1394 complete (11%), rest not started
- **Overall:** `██░░░░░░░░░░░░░░░░░░` 11%
- **Wave 0:** `repo-scaffold` complete, gate G0 passed.
- **Wave 1:** `data-contracts` **complete (139/139), gate G1 passed, merged to
  `main`.** `infrastructure-security` is now unblocked (it depended on contracts
  merging first).

## Progress by spec

Ordered most to least complete. "Tasks" counts leaf (sub) tasks; section headers excluded.

| Spec | Status | Done | Remaining | Total | % | |
|---|---|--:|--:|--:|--:|---|
| `repo-scaffold` | Complete | 21 | 0 | 21 | 100% | `████████████` |
| `data-contracts` | Complete | 139 | 0 | 139 | 100% | `████████████` |
| `2d-editor` | Not started | 0 | 145 | 145 | 0% | `░░░░░░░░░░░░` |
| `integrated-e2e` | Not started | 0 | 127 | 127 | 0% | `░░░░░░░░░░░░` |
| `web-shell-auth` | Not started | 0 | 113 | 113 | 0% | `░░░░░░░░░░░░` |
| `geospatial-persistence` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `scenario-comparison` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `infrastructure-security` | Not started | 0 | 107 | 107 | 0% | `░░░░░░░░░░░░` |
| `ai-evaluation-agent` | Not started | 0 | 105 | 105 | 0% | `░░░░░░░░░░░░` |
| `simulation-lifecycle` | Not started | 0 | 98 | 98 | 0% | `░░░░░░░░░░░░` |
| `ai-planning-agent` | Not started | 0 | 90 | 90 | 0% | `░░░░░░░░░░░░` |
| `3d-playback` | Not started | 0 | 88 | 88 | 0% | `░░░░░░░░░░░░` |
| `realtime-mqtt` | Not started | 0 | 73 | 73 | 0% | `░░░░░░░░░░░░` |
| `synthetic-demand` | Not started | 0 | 66 | 66 | 0% | `░░░░░░░░░░░░` |
| **Total** | | **160** | **1234** | **1394** | **11%** | `██░░░░░░░░░░` |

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

## Not started

- `2d-editor` — 0 of 145 tasks
- `3d-playback` — 0 of 88 tasks
- `ai-evaluation-agent` — 0 of 105 tasks
- `ai-planning-agent` — 0 of 90 tasks
- `geospatial-persistence` — 0 of 111 tasks
- `infrastructure-security` — 0 of 107 tasks (now unblocked — contracts merged)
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
- Counts reflect what the orchestrator marked complete after verified
  `build`/`test`/`typecheck`/`lint` runs per task, plus the G1 clean-clone gate
  for `data-contracts`, not an independent third-party re-run.
- Point-in-time snapshot; update after each group or checkpoint.
