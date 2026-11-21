# SimTJ City — spec task execution progress

_Updated against `origin/main` at `21ab3c8` (merge of PR #53). Previous version
was last updated at PR #45. Source of truth: the checkbox markers in
`.kiro/specs/<spec>/tasks.md`, counted with grep on `origin/main`._

## Read this first

- **Nothing has run in AWS.** No stack is deployed. Every "done" below means code
  and tests passed locally, in CI-equivalent runs, or against fakes. Cloud and
  dev gate checks need a human-approved deploy and are unmeasured.
- **No live model has ever run.** The planning and evaluation agents were exercised
  only through the Recorded_Model. Recordings marked `scripted` are authored
  inputs for planted-defect cases, not model output. The live test is skipped
  where no deployed environment is configured.
- **Counting method changed.** Counts below are indented leaf sub-tasks only
  (`  - [x]`), excluding top-level section headers. The old file mixed methods
  (some specs counted headers too), so old and new totals are not comparable.

## Merged PRs

PRs #1–#9 and #11–#53 have merge commits on `origin/main` (52 PRs). No merge
commit for #10 exists on `origin/main`; I did not check why.

| Range | Content (from commit subjects) |
|---|---|
| #1–#9 | Wave 0–2 baseline: scaffold, contracts, infra, geospatial, demand, scenario-engine, simulation-lifecycle (as recorded previously) |
| #11–#22 | web-shell batches, scenario-engine lint fix, simulation batch 2, edge-metrics contracts, realtime publisher wiring |
| #23–#29 | simulation batch 2, comparison snapshot seed fix, infra wave 4 (IR-012/013/014/019/021/022), runner trajectory chunks and edge metrics, realtime G4 harness, comparison web feature, 3D playback axe/benchmark/Congestion_Layer |
| #30–#35 | test timeouts, geoprep limits prefix (IR-009), contracts wave 5, 2d-editor UI 1–2, comparison Report_Panel |
| #36–#42 | ai-planning 1–2, ai-evaluation 1–2, contracts wave 6, infra wave 6, web-shell data router |
| #43–#45 | 2d-editor UI 3 (Area_Mode, zones, demand), geo wave 6 (gatewayCandidateEdges, G5 approval test, AI-artifact sweeper), contracts wave 7 |
| #46 | realtime-mqtt tasks 1–10 verified and ticked |
| #47 | progress doc update |
| #48 | infra e2e prerequisites: `@simtj/e2e` workspace, e2e-local/trace/cloud dispatch-only workflows, `routes:export`, IR-025..027 |
| #49 | sweeper `evaluationReport` kind fix; zona-rio slice config (R-GEO-1; `failedRun` null, fixture has no transit stops) |
| #50 | winner-wording fixture (R-EV-2, DC-40) |
| #51 | evaluation e2e scripted recordings (R-EV-1) |
| #52 | realtime `authorizerNameFor` (R-RT-1) |
| #53 | e2e harness and local stack (MinIO + DynamoDB Local self-test ran for real; no Playwright specs yet) |

## Progress by spec (leaf sub-tasks)

| Spec | Done | Open | Total | Section/gate headers still open |
|---|--:|--:|--:|---|
| `repo-scaffold` | 21 | 0 | 21 | none (G0 passed) |
| `data-contracts` | 120 | 0 | 120 | none (G1 passed) |
| `infrastructure-security` | 107 | 0 | 107 | none (G1 passed, locally) |
| `geospatial-persistence` | 111 | 0 | 111 | none |
| `synthetic-demand` | 66 | 0 | 66 | none |
| `simulation-lifecycle` | 98 | 0 | 98 | header 1 unticked (bookkeeping) |
| `web-shell-auth` | 113 | 0 | 113 | 19 Gate G2 `[-]` in progress |
| `2d-editor` | 145 | 0 | 145 | 21 Gate G3 |
| `3d-playback` | 92 | 0 | 92 | none |
| `scenario-comparison` | 111 | 0 | 111 | 19 Gate G4 `[-]` in progress |
| `ai-planning-agent` | 90 | 0 | 90 | 1 (bookkeeping), 14 Gate G5 |
| `ai-evaluation-agent` | 105 | 0 | 105 | 16 Gate G5 |
| `realtime-mqtt` | 73 | 0 | 73 | 14 Gate G4 |
| `integrated-e2e` | 63 | 64 | 127 | sections 1, 6, 7, 9–25 (25 headers, incl. G6) |
| **Total** | **1315** | **64** | **1379** | 95% of leaf tasks ticked |

Every spec except `integrated-e2e` has all leaf tasks ticked. What remains is
the gate checkpoint of each spec, plus the e2e specs and cloud runs. Reasons are below.

## Why items are still open

All reasons are as recorded in `tasks.md`, `infrastructure/cdk/REQUESTS.md` or the
spec's evidence files.

**Gates that need a human-approved deploy (cloud/dev)**
- `infrastructure-security`: IS-3 (SES DKIM), IS-5, IS-6 and Pre_Token p95 are
  unmeasured; the README Measured table is empty.
- `simulation-lifecycle`: G3 passed locally only (real SUMO 1.28.0, no Step
  Functions, ECS, S3 or IoT). Cloud G3, `wallClockSeconds`, `estimatedCostUsd`
  and task size need a deploy. Evidence: `docs/evidence/simulation-lifecycle-G3.md`.
- `web-shell-auth`: dev-only checks (real Managed_Login sign-in, CSP violation
  count, MapTiler loading, chunk size) are human-run; Gate G2 is still `[-]`.
- `scenario-comparison`: Gate G4 is `[-]`; cloud part of 12.7 and criterion 12.6
  depend on Request_Register rows and a deploy.
- `geospatial-persistence`: hypotheses 21.1 and 24.9 are human-run in dev; no
  number is claimed (`packages/geospatial/PERFORMANCE.md`).

**Gates that need real hardware**
- `3d-playback`: fps and memory numbers come from SwiftShader (software WebGL),
  not a GPU. `apps/web/src/features/playback/PERFORMANCE.md` states nobody has run
  the benchmark on a real GPU, so every performance target is still a hypothesis.

**G5 (AI agents): not reached in cloud**
- `ai-planning-agent` task 14 and `ai-evaluation-agent` task 16 are the Gate G5
  checkpoints. They are defined as a no-deploy check against fakes and the
  Recorded_Model (`MODEL MODE: RECORDED (not a live model)`). The live test is
  never run here. G5 cloud is not done and the live model has never run.
- Open items named in those tasks: IR-015/IR-016 amendments, X-02, X-03, X-07
  (orphan sweep for `ai/evaluations/`), X-08, A-06, A-08, A-09, A-13, A-14, G-12.

**Infrastructure requests still open** (`infrastructure/cdk/REQUESTS.md`)
- **IR-023** (X-03): the sweeper now refuses demand keys and sweeps stranded AI
  artifacts (#44, #49). Infra coverage for it is not deployed.
- **IR-024**: sweeper IAM is still open: delete grants for `ai/*/result.json` and
  `ai/evaluations/*/report.json` plus `Query` on `ProjectItemsIndex`. A-47 pins
  the delete set, so it needs an A-47 amendment.

**Real versus fake data**
- Integration tests use fakes for Cognito, Step Functions, Lambda, SSM and IoT; MSW
  fakes back the editor G3 flow. The comparison Report_Panel tests use a scripted
  fake served from `packages/contracts/fixtures/evaluation/valid`; no real
  evaluation has run.
- The Zona Río fixture box is accepted only under a fixture-only tolerance
  (`maxUnreachableEdgeShare` 0.02); default settings still reject the real box.
- Runner image and SUMO results are arm64 + SUMO 1.28.0 only; x86_64 is unverified.

**CI**
- GitHub Actions workflows (CI, deploy, E2E cloud/local/trace) are **disabled
  manually on GitHub** at the user's request. Re-enable with `gh workflow enable`.
- `contracts-lint` ran out of memory in CI. `ci.yml` sets
  `NODE_OPTIONS=--max-old-space-size=4096` (measured locally as passing at 4096
  and failing at 2048). **The fix is still unproven**: with workflows disabled, no
  CI run has confirmed it.
- Stale CDK temp dirs were cleaned; the disk ENOSPC is resolved (149 GB free).

**`integrated-e2e` (64 open leaves, 63 ticked)**
- Harness and local stack are done (#48, #53). The MinIO + DynamoDB Local
  self-test ran for real. No Playwright specs exist yet. Evaluation e2e
  recordings are scripted (#51), not model output. Cloud mode needs a deployed
  environment and has not run.

## Caveats

- Section headers ticked or unticked are bookkeeping and do not always match leaf
  status (for example `ai-planning-agent` header 1 and `simulation-lifecycle`
  header 1).
- Follow-ups recorded earlier for `data-contracts`, `synthetic-demand`
  (X-01..X-06) and the PR #9 review (IR-012 wiring unverified, `ResultManifest`
  breaking change) were not rechecked in this update. See the per-spec evidence
  files (`packages/demand/G2_EVIDENCE.md`, `packages/geospatial/G2_EVIDENCE.md`,
  `docs/evidence/`) before relying on them.
- Point-in-time snapshot; update after the next gate.
