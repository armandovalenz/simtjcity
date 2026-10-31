# Spec map — lite AI-DLC for SimTJ City

How the Kiro specs map onto a lite version of the AWS AI-Driven Development Life
Cycle (AI-DLC): Inception (what and why), Construction (how), Operations (deploy
and run). "Lite" means each AI-DLC artifact is carried by a file Kiro already
uses, rather than a separate `aidlc-docs/` tree.

Path ownership is in `.kiro/steering/structure.md`. This file sets order, gates
and phase status.

## Artifact mapping

| AI-DLC artifact | Lite equivalent in this repo |
|---|---|
| Intent | `.kiro/steering/product.md` |
| Requirements analysis + user stories | `.kiro/specs/<spec>/requirements.md` (user story per requirement, EARS criteria) |
| Application design | `docs/ARCHITECTURE_V2.md` + per-spec `design.md` |
| Units of work | One Kiro spec = one unit, one owner, one set of paths |
| Risk / complexity assessment | ADR register risk column + "Risks" in each `requirements.md` |
| Execution plan | Waves and gates below |
| Construction plan | Per-spec `tasks.md` |
| Human approval at each stage | Phase checkpoint per document; PR review per task |
| Operations | `infrastructure-security` + `docs/DELIVERY_ROADMAP.md` Week 5 |

## Phase status

| Phase | Stage | Status |
|---|---|---|
| Inception | Intent | Done (`product.md`) |
| Inception | Requirements | **Drafted, awaiting approval**: all 14 specs in EARS format, format-validated. Open items below |
| Inception | Units of work + order | Done (this file) |
| Construction | Design | Not started. Existing `design.md` files predate the requirements rewrite and must be regenerated |
| Construction | Tasks | Not started. Existing `tasks.md` files are stale for the same reason |
| Operations | Deploy / monitor | Not started |

## Units of work and waves

Units in the same wave can run in parallel. A unit starts only after its
dependencies pass their gate.

| Wave | Spec | Owner | Depends on | Exit gate |
|---|---|---|---|---|
| 0 | `repo-scaffold` | infra-agent | — | G0: `pnpm install/build/test/lint/typecheck` and `uv sync`, `uv run pytest`, `uv run ruff check .` all pass on an empty workspace |
| 1 | `data-contracts` | contracts-agent | repo-scaffold | G1: fixtures parse identically in TS and Python; open contract ambiguities resolved |
| 1 | `infrastructure-security` | infra-agent | repo-scaffold, data-contracts | G1: `pnpm --filter infrastructure synth` passes without credentials |
| 2 | `geospatial-persistence` | geo-agent | data-contracts, infrastructure-security | G2: Zona Río study area saved and reloaded with the same network revision |
| 2 | `synthetic-demand` | geo-agent | geospatial-persistence (network revision) | G2: seeded demand revision rebuilt with the identical checksum |
| 2 | `web-shell-auth` | web-shell-agent | data-contracts, infrastructure-security | G2: signed-in user sees only their own projects |
| 3 | `2d-editor` | map-editor-agent | geospatial-persistence, web-shell-auth | G3: direction, signal and transit edits saved as an immutable scenario version |
| 3 | `simulation-lifecycle` | simulation-agent | geospatial-persistence, synthetic-demand | G3: real SUMO run SUCCEEDED with validated manifest; bad patch set FAILED explicitly |
| 4 | `realtime-mqtt` | realtime-agent | simulation-lifecycle | G4: authorized progress events displayed; stale sequences ignored |
| 4 | `3d-playback` | 3d-agent | simulation-lifecycle, web-shell-auth | G4: real trajectories replayed with LIVE/REPLAY label and measured fps |
| 4 | `scenario-comparison` | comparison-agent | simulation-lifecycle | G4: two comparable runs show deltas; incomparable runs disclosed, not compared |
| 5 | `ai-planning-agent` | planning-agent | 2d-editor (validation), data-contracts | G5: proposal approved and mechanically validated into a scenario version |
| 5 | `ai-evaluation-agent` | evaluation-agent | scenario-comparison | G5: report cites only computed deltas with evidence run IDs |
| 6 | `integrated-e2e` | integration-owner | all | G6: MVP exit test in `docs/DELIVERY_ROADMAP.md` passes end to end |

Kill criteria from `docs/DELIVERY_ROADMAP.md` apply at the end of waves 2, 3, 4 and 5.

## Decisions taken as flagged defaults

Recorded so requirements can be written. Each one needs human confirmation and,
where it touches a locked decision, an ADR row in `docs/ARCHITECTURE_V2.md`.

| ID | Decision | Default used | Affects |
|---|---|---|---|
| D-01 | Study-area selection model | Curated Zona Río fixture; the user selects bounded sub-portions inside it. Arbitrary polygons are post-MVP | geospatial-persistence, 2d-editor |
| D-02 | Comparison metric set | `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`, `throughputVehicles`, `meanStopCount` | scenario-comparison, ai-evaluation-agent, simulation-lifecycle |
| D-03 | Identity provider | Amazon Cognito user pools | web-shell-auth, infrastructure-security, realtime-mqtt |
| D-04 | Version field on runs/manifests | `scenarioVersionId`; `versionId` only as the key inside `ScenarioVersion` | data-contracts |
| D-05 | Scenario version ID format | `v` + 6-digit zero-padded, e.g. `v000001` | data-contracts |

## Open items from the requirements pass

Resolve these before Construction starts. Each one is listed with the spec
assumption ID that raised it.

### Priority conflicts (user decision)

| Item | Conflict | Raised in |
|---|---|---|
| Transit editing priority | `data-contracts` marks transit operations P1. `2d-editor` keeps transit editing P0 because `product.md` puts it in MVP scope and G3 includes it | data-contracts A-02, 2d-editor A-02 |
| Planning agent priority | `ai-planning-agent` marks every requirement P1 because the MVP exit test only uses AgentCore for evaluation, but G5 and roadmap Week 4 require a proposal to become a scenario version | ai-planning-agent A-01 |
| Per-edge congestion layer | P1 and blocked: no `EdgeMetrics` contract or SUMO edgeData output exists | 3d-playback A-01 |

### Ownership gaps (need an owner)

| Gap | Proposed owner | Raised in |
|---|---|---|
| Proposal review UI | `map-editor-agent`, in `apps/web/src/features/editor/` | ai-planning-agent A-05 |
| Proposal approval endpoint and the `AI_APPROVED` version write | `geo-agent`, in `services/api` (TypeScript, reuses `validatePatchSet`) | ai-planning-agent A-03, A-04 |
| Evaluation report UI | `comparison-agent`, in `apps/web/src/features/comparison/` | ai-evaluation-agent A-01 |
| Network preparation and demand build compute | Fargate task on the SUMO image, provisioned by `infra-agent` | geospatial-persistence A-02, synthetic-demand A-01 |
| Read APIs for the planning tools (network summary, signal programs, transit routes) | `geo-agent` | ai-planning-agent A-08 |

### Contract additions backlog (`contracts-agent`, one serialized PR)

Requested by dependent specs and not yet in `data-contracts`:

- Study area status values and failure object (geospatial-persistence A-01).
- `DemandRevisionManifest` fields `assumptions`, `routability`, `dataLabel`, `provenance`; the `SYNTHETIC_DEMAND` constant; a demand request contract (synthetic-demand A-02).
- Signal cycle bounds and new editor validation issue codes (2d-editor A-05).
- `CreateRunRequest`, defaults `DEFAULT_RUN_SEED` and `DEFAULT_RUN_DURATION_SECONDS`, and result manifest `routability` (simulation-lifecycle A-03, A-04).
- `buildRunTopics` in TS and Python; realtime error codes `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE`, `TOPIC_ID_INVALID` (realtime-mqtt A-01, A-03).
- `ComparisonResult` delta entry shape, `disclosures`, `limitations`, `provenance`, `CreateComparisonRequest`, `MAX_COMPARISON_RUNS`, `MAX_LINEAGE_DEPTH`, better-direction map, `COMPARISON_ALGORITHM_VERSION`, the `cmp-` ID prefix (scenario-comparison A-01, A-04).
- `PlanningProposal` `risks` and `expectedDirection`, the planning request contract, `MAX_PLANNING_NOTE_LENGTH` (ai-planning-agent A-06).
- `EvaluationReport` additions (`numericDeltasRef`, `comparabilityNotes`, `scenarioVersionIds`, finding `outcome`), the evaluation request contract, `checkReportAgainstComparison` (ai-evaluation-agent A-02).
- `PRECOMPUTED` label (infrastructure-security A-09). `envName` in Runtime_Config (realtime-mqtt A-02, handled by `web-shell-agent`).

### Cross-spec consistency to check in design

- The IoT authorizer checks run ownership through the project's `ownerId`, but the `Run` contract carries `projectId`, not an owner. Design must define the lookup (realtime-mqtt Requirement 1).
- New `Limits_Parameters` were requested by several specs: `maxUnroutableFraction`, `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxNetworkEdges`, `maxPreparationSeconds`. Each needs a `infra-agent` Request_Register row.
- Stale artifacts: every pre-existing `design.md` and `tasks.md` predates this requirements pass and must be regenerated, not edited.

## Rules

- Requirements are the Inception output. Do not start design for a spec until its
  requirements are approved.
- A change to a unit's dependencies or owner updates this file and
  `structure.md` in the same PR.
