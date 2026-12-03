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
| Correctness properties | Every `FOR ALL` criterion becomes a `Property N` in `design.md` with one `fast-check` or `hypothesis` test (`.kiro/steering/testing.md`) |
| Construction plan | Per-spec `tasks.md`; property-test tasks are never optional |
| Human approval at each stage | Phase checkpoint per document; PR review per task |
| Operations | `infrastructure-security` + `docs/BeforeDeployment.md` |

## Phase status

| Phase | Stage | Status |
|---|---|---|
| Inception | Intent | Done (`product.md`) |
| Inception | Requirements | **Approved** by the user on 2026-10-31: all 14 specs, including the D-14 traffic demand re-review of 8 specs. Open items below |
| Inception | Units of work + order | Done (this file) |
| Construction | Design | **Done** for all 14 specs (2026-10-31, commit `041aad4`). The post-design amendment pass (G1–G8 below) changed requirements after the designs, so each `design.md` gets a refresh before its tasks phase |
| Construction | Tasks | **Done** for all 14 specs (2026-10-31). Every design was refreshed against the G1–G8 amendments before its tasks were written. Cross-spec follow-ups below are still to apply |
| Operations | Deploy / monitor | Not started |

## Units of work and waves

Units in the same wave can run in parallel. A unit starts only after its
dependencies pass their gate.

| Wave | Spec | Owner | Depends on | Exit gate |
|---|---|---|---|---|
| 0 | `repo-scaffold` | infra-agent | — | G0: `pnpm install/build/test/lint/typecheck` and `uv sync`, `uv run pytest`, `uv run ruff check .` all pass on an empty workspace, including one fast-check and one Hypothesis property smoke test |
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
| 6 | `integrated-e2e` | integration-owner | all | G6: the MVP exit test below passes end to end |

### MVP exit test

Select a study area, save the baseline, edit a signal or a street direction,
validate, launch Step Functions, run SUMO on ECS, show authenticated MQTT
progress, verify the S3 results, replay the trajectories in 3D, and compare two
completed runs through the evaluation agent on AgentCore. Both runs use the
same seed, demand, window, engine build and network unless the network patch is
the thing being compared; any difference is declared. Record measured latency,
fps and cost.

### Go/no-go checkpoints

| After wave | If this fails | Fall back to |
|---|---|---|
| 2 | A real study area cannot be loaded and saved | The prepared Zona Río fixture only, keeping bounded sub-portions |
| 3 | No real SUMO outcome | Simulation correctness and baseline-versus-candidate over 3D polish |
| 4 | MQTT or 3D is unstable | Authenticated progress plus deterministic S3 replay. Never claim full real-time per-vehicle rendering |
| 5 | AgentCore latency is too high | Keep both product agents; prefetch or stream with an accurate wait UI. No runtime change without an ADR |

## Decisions

All confirmed by the user on 2026-10-31. Where one touches a locked decision, it
needs an ADR row in `docs/ARCHITECTURE_V2.md`.

| ID | Decision | Default used | Affects |
|---|---|---|---|
| D-01 | Study-area selection model | **Confirmed, refined by D-14:** curated Zona Río fixture rectangle; the user drags a box (sub-portion) inside it, capped at `maxStudyAreaKm2` (4 km²). Arbitrary polygons are post-MVP | geospatial-persistence, 2d-editor |
| D-02 | Comparison metric set | **Confirmed:** `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`, `throughputVehicles`, `meanStopCount` | scenario-comparison, ai-evaluation-agent, simulation-lifecycle |
| D-03 | Identity provider | **Confirmed by user (replaces Identity Center):** Amazon Cognito user pool, Essentials plan, passwordless email one-time code (`USER_AUTH` / `EMAIL_OTP`) sent through Amazon SES. Self sign-up disabled: the allowlist is the set of users an Admin creates; each is placed in one role group. No passwords, no Google/Apple/Identity Center. Identity key is the Cognito `sub`. SES is a new service and needs ADR-009 | web-shell-auth, infrastructure-security, geospatial-persistence, realtime-mqtt, integrated-e2e |
| D-04 | Version field on runs/manifests | **Confirmed:** `scenarioVersionId`; `versionId` only as the key inside `ScenarioVersion` | data-contracts |
| D-06 | Roles and project access | **Confirmed by user:** four roles (Admin, Scenario Admin, Scenario Runner, 3D Player) as Cognito groups assigned by an Admin through the allowlist; per-project membership managed by Admin. Matrix in `docs/ACCESS_CONTROL.md` | data-contracts, infrastructure-security, geospatial-persistence, web-shell-auth, 2d-editor, simulation-lifecycle, realtime-mqtt, 3d-playback, scenario-comparison, ai-planning-agent, ai-evaluation-agent, integrated-e2e |
| D-07 | Transit editing | **Confirmed:** P0 for the MVP | data-contracts, 2d-editor, simulation-lifecycle |
| D-08 | Planning agent | **Confirmed:** P0 for the MVP | ai-planning-agent, 2d-editor, geospatial-persistence |
| D-09 | Base map tiles | **Confirmed:** MapTiler (OSM-based, MapLibre), origin-restricted key, attribution "© MapTiler © OpenStreetMap contributors" | web-shell-auth, 3d-playback |
| D-10 | Bedrock model | **Confirmed:** Anthropic Claude Sonnet, latest on Bedrock in the region, pinned in `bedrockModelArns` | ai-planning-agent, ai-evaluation-agent, infrastructure-security |
| D-11 | Sign-in email sender | **Confirmed:** `noreply@forkork.com`; SES domain identity with Easy DKIM in the `forkork.com` Route 53 zone (same account); SES sandbox for early testing. `forkork.com` is the user's company domain (ForKork), shared with Kork by choice | infrastructure-security |
| D-12 | Web app hosting | **Confirmed:** `simtjcity.forkork.com` (demo), `dev.simtjcity.forkork.com` (dev); S3 + CloudFront (OAC) + ACM + Route 53 alias in the `forkork.com` zone. Optional P1: `api.simtjcity.forkork.com`, `auth.simtjcity.forkork.com` | infrastructure-security, web-shell-auth |
| D-13 | Terrain | **Confirmed:** visual terrain in the 3D replay (P1), MapTiler terrain RGB tiles under the same key and no-cache rule, vehicles placed on the terrain surface, disclosure note that slopes are not simulated. Slope-aware simulation is deferred (open item below) | 3d-playback, web-shell-auth |
| D-14 | Traffic demand model | **Confirmed:** SUMO zones (TAZ) + OD matrix per vehicle class and 15-minute time slice, built with `od2trips` + `duarouter` (replaces `randomTrips`). Admin draws internal and surrounding zones (`zones.manage`); surrounding zones (e.g. Zona Centro, Otay, San Ysidro/El Chaparral) are shown read-only and enter through gateway road segments. Admin and Scenario Admin mark traffic inputs and edit OD volumes (`demand.edit`); saving builds a new demand revision, never a patch set change. Vehicle classes: passenger, taxi, motorcycle, delivery, truck, trailer, coach, bicycle (P1); buses only from transit lines. Study area = a box dragged inside the fixed Zona Río rectangle, capped at `maxStudyAreaKm2`. Demand comparison (same streets, different demand) is P1 and labeled. Default time profile 07:00–08:00 in four 15-minute slices with shares 0.20 / 0.30 / 0.30 / 0.20 (confirmed, editable). `studyArea.prepare` granted to Admin and Scenario Admin. Trajectory `vehicleType` is an open bounded string; unknown types draw a generic mesh | synthetic-demand, geospatial-persistence, 2d-editor, data-contracts, scenario-comparison, simulation-lifecycle, 3d-playback |
| D-15 | Default synthetic demand | **Confirmed (2026-11-18), adds a default path to D-14; D-14 stays unchanged.** When a study area's network revision becomes `READY`, the system creates, with no user action, a default zone set (the study area box as one Internal_Zone; one Surrounding_Zone per cluster of Gateway_Edges, clustered per box side) and a default synthetic demand revision built through the same D-14 pipeline (`od2trips` + `duarouter`). The default uses documented, deterministic assumptions recorded under an `assumptionsVersion`: vehicles per hour per Gateway_Edge scaled by lane count and road class, a passenger/truck split, the D-14 default Time_Profile and `seed` 42; buses still come only from transit lines. Same network revision plus same `assumptionsVersion` gives byte-identical zone set and demand artifacts. The default is labeled `origin: DEFAULT` and `SYNTHETIC_DEMAND`, with its assumptions visible next to every volume, so truthfulness rule 1 (synthetic is labeled synthetic) holds: nothing in it is observed traffic. An Admin replaces it by drawing their own zones and demand (`zones.manage`, `demand.edit`); the default is never edited or deleted, and scenario versions keep the demand revision they reference. A failed default build never blocks the study area: it stays `READY` and shows the failure and a retry. **Reason:** a fresh study area has no zones or demand, so the 2D editor could not create its first scenario. **Risk:** an invented default can be read as measured counts (mitigated by label, visible assumptions and `origin`); volumes are hypotheses until the user confirms the table; a default with few gateways yields low or lopsided demand; the `assumptionsVersion` must be bumped on any assumption change, or the same inputs would give different bytes. | synthetic-demand, geospatial-persistence, 2d-editor, data-contracts |
| D-05 | Scenario version ID format | **Confirmed:** `v` + 6-digit zero-padded, e.g. `v000001` | data-contracts |
| D-16 | Dev demo accounts (exception to D-03) | **Confirmed by user (dated exception to D-03, dev only):** two password-capable demo users with non-deliverable placeholder emails (`@demo.simtj.invalid`), one in `simtj-scenario-runner` and one in `simtj-player`, members of the demo project only, no expiry, credentials in Secrets Manager. Everyone else keeps email one-time-code sign-in. See ADR-016 and `docs/runbooks/demo-users.md` | infrastructure-security, web-shell-auth |
| D-17 | Dev Scenario Admin demo account (amends D-16) | **Confirmed by user (dev only, amends D-16; D-16 stays unchanged otherwise):** a third password-capable demo user, `demo@company.invalid` (reserved `.invalid` TLD, cannot receive mail), in `simtj-scenario-admin`, a member of the demo project "Tijuana Happy" (`prj-01m864vk8759tdznerd17vxw9z`) only, credentials in the same Secrets Manager secret and handled by the same operator scripts. Still no Admin demo account. **Reason:** presenters need to create and edit scenarios in the demo project without a mailbox. **Risk:** shared credentials with broader write rights (scenarios, versions, study areas, demand, AI proposals, evaluations with Bedrock cost); mitigated by dev only, one project, no mailbox, rotation, session revocation, CloudTrail and scripted removal. See ADR-018 and `docs/runbooks/demo-users.md` | infrastructure-security, web-shell-auth |

## Post-design gaps (G1–G8)

Found while reviewing the 14 designs; answered by the user on 2026-10-31 and
applied to the requirements in the same pass.

| ID | Gap | Decision | Specs changed |
|---|---|---|---|
| G1 | What an approved AI proposal is saved onto | Merge onto the source version with `mergeCandidateOperations`: a candidate operation replaces the source operation with the same `operationTargetKey` (data-contracts Req 25) | data-contracts, geospatial-persistence, ai-planning-agent, 2d-editor |
| G2 | No owner for "Create scenario" | `2d-editor` owns it, with an area mode | 2d-editor, web-shell-auth |
| G3 | Who keeps the MQTT connection while the user moves between pages | A shell Realtime_Host runs one headless Realtime_Controller; the live route is guarded by `run.replay` | realtime-mqtt, web-shell-auth, 3d-playback |
| G4 | No UI slot or read route for evaluation reports | `scenario-comparison` Req 17 Report_Panel; `ai-evaluation-agent` Req 20 list route `?comparisonId=` | scenario-comparison, ai-evaluation-agent |
| G5 | Member list showed only IDs | Members API returns `email`, `displayName` and `role`, read from Cognito, never stored | geospatial-persistence, web-shell-auth |
| G6 | No way to delete a project | Admin `DELETE /projects/{projectId}` with cascade and a typed-name UI confirm. Refused with 409 `PROJECT_HAS_ACTIVE_RUNS` while a run is active; project-scoped GSI `PROJECTITEMS#<projectId>` (no `Scan`); 30-day deletion record. Current S3 versions are deleted; noncurrent versions expire under the lifecycle rule (30 days dev, 90 days demo), which is the recovery window. No `s3:DeleteObjectVersion` | geospatial-persistence, infrastructure-security, web-shell-auth, integrated-e2e |
| G7 | Recorded-model eval cache missed on volatile IDs | Recorded_Model normalizes volatile IDs to stable placeholders before hashing | ai-planning-agent, ai-evaluation-agent |
| G8 | Base transit routes not in the editor data | `roads.geojson` gets a `transitRoutes` member | geospatial-persistence, 2d-editor |

Amendment-pass rulings, same date:

- AgentCore runtime names are `simtj_<env>_planning` and `simtj_<env>_evaluation`, because the CreateAgentRuntime API forbids hyphens. Every other resource keeps the `simtj-<env>-` prefix.
- The Report_Panel sits beside the Displayed_Comparison, which can be a Comparison_Table or the "Not compared" state.
- New names kept: `REALTIME_HOST_START_FAILED`, `realtime.runState`. Demand error HTTP statuses follow the `data-contracts` `ERROR_CODE_TABLE`. `2d-editor` imports `operationTargetKey` from `packages/contracts` and keeps no local copy.

## Cross-spec follow-ups from the tasks pass (2026-10-31)

Rulings made while refreshing designs and writing tasks. The owning specs'
requirements, designs and tasks already assume them; the specs listed under
"Still to amend" do not yet say them and need one targeted update each.

Rulings (already applied where the spec was refreshed after the ruling):

- **ProjectItemsIndex.** Sparse GSI on both tables, attribute `ProjectItemsPK = PROJECTITEMS#<projectId>`, no sort key. Every project-owned item carries it; the Project_Deletion_Record and Idempotency_Records do not. The Simulations_Table index projects `status` so the active-run check reads it from the index.
- **Deleting projects.** Every access check treats `deleting = true` as not found (404). Every writer that publishes into a project adds a TransactWrite ConditionCheck that the Project item has no `deleting = true`. A writer whose ConditionCheck fails after it wrote an S3 object deletes only that object (self-cleanup).
- **Package direction.** `@simtj/scenario-engine` → `@simtj/geospatial` → `@simtj/contracts`; `@simtj/geospatial` never imports `@simtj/scenario-engine`.
- **Names.** IoT authorizer `simtj-<env>-authorizer`; AgentCore runtimes `simtj_<env>_planning` / `simtj_<env>_evaluation`; request IDs `req-`.
- **Realtime host.** `features/realtime` exports `createRealtimeController` returning `{ start(target?), stop() }` and the `RunStateSnapshot` schema for `realtime.runState`.

Applied on 2026-10-31 to infrastructure-security (A-48), data-contracts, 2d-editor (10.10–10.12) and web-shell-auth (A-27). Kept for reference:

| Spec | Change |
|---|---|
| infrastructure-security | 9.12: Simulations_Table `ProjectItemsIndex` projects `status` (INCLUDE). `approval` role reads Source_Version item, `interventions.json` and `PROPOSAL#*`. `dynamodb:ConditionCheckItem` on Projects_Table for demand-build, comparison, planning-worker and evaluation-worker. `s3:DeleteObject` on each writer's own key pattern only (comparison result, `ai/*/result.json`, `ai/evaluations/*/report.json`). IR-014: `Query` on `projects/index/GSI1` for the comparison list, env `PROJECT_ITEMS_PK_ATTRIBUTE` |
| data-contracts | Demand draft fixture `od-bus` expects top-level `OD_BUS_NOT_ALLOWED` (synthetic-demand 11.15); add `od-bus-mixed` (11.16) |
| 2d-editor | `validatePatchSet`: `INVALID_OPERATION_TARGET` for lone-edge `TWO_WAY` when `-E` exists and is not E's twin; `CONFLICTING_OPERATIONS` for `SET_SIGNAL_PHASE` on a junction at either end of a direction-changed edge |
| web-shell-auth | `start(target?)` handle type; `RunStateSnapshotSchema` as the `realtime.runState` guard; catalog keys `realtime.openReplay`, `realtime.liveNotConnected`; `evaluation` namespace with the Report_Panel keys |

## Open items from the requirements pass

Resolve these before Construction starts. Each one is listed with the spec
assumption ID that raised it.

### Priority conflicts

Resolved: transit P0 (D-07), planning agent P0 (D-08). Still open: the per-edge congestion layer is P1 and blocked because no `EdgeMetrics` contract or SUMO edgeData output exists (3d-playback A-01).

### Ownership gaps

Resolved: proposal review UI → 2d-editor, approval endpoint → geospatial-persistence, evaluation report UI → scenario-comparison. Still open below.

| Gap | Proposed owner | Raised in |
|---|---|---|
| Proposal review UI | `map-editor-agent`, in `apps/web/src/features/editor/` | ai-planning-agent A-05 |
| Proposal approval endpoint and the `AI_APPROVED` version write | `geo-agent`, in `services/api` (TypeScript, reuses `validatePatchSet`) | ai-planning-agent A-03, A-04 |
| Evaluation report UI | `comparison-agent`, in `apps/web/src/features/comparison/` | ai-evaluation-agent A-01 |
| Network preparation and demand build compute | Fargate task on the SUMO image, provisioned by `infra-agent` | geospatial-persistence A-02, synthetic-demand A-01 |
| Read APIs for the planning tools (network summary, signal programs, transit routes) | `geo-agent` | ai-planning-agent A-08 |

### Deferred: slope-aware simulation (D-13)

Not in the MVP. Tijuana is hilly, so it is the next step after visual terrain.
It would need: an openly licensed DEM (for example Copernicus GLO-30) stored in
S3 per network revision; netconvert `--heightmap.geotiff` in network preparation
(`geospatial-persistence`); a slope-aware model such as `carFollowModel="KraussPS"`
(`simulation-lifecycle`); `z` in `TrajectoryChunk` (`data-contracts`); and a
comparability rule that flat and elevation-aware networks are not comparable
(`scenario-comparison`). Raised in 3d-playback A-12.

### Access control open points (D-06)

- **Confirmed:** Scenario Runner has no `evaluation.request` (ai-evaluation-agent A-12).
- **Early testing (confirmed):** SES sends from one verified sender email address (`sesSenderEmail`), no DNS. SES stays in the sandbox, so each tester's address is verified in SES too. Before real users (P1): a domain identity with DKIM and SES production access.
- Email one-time code is the only factor; MFA can't be required with it. Passkeys are a later option (P1).
- `docs/DATA_MODEL.md` still lists `ownerId` and `OWNER#<sub>`. The data-contracts PR must update it to `createdBy`, `PROJECTS` and `MEMBER#<sub>`.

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

### ADRs to write (own PR, before implementing code)

- **ADR-009:** Amazon SES as the Cognito email sender for one-time sign-in codes (new service not in `tech.md`). Early testing uses one verified sender address in the SES sandbox; a domain with DKIM and production access is P1.

### Cross-spec consistency to check in design

- New `Limits_Parameters` were requested by several specs: `maxUnroutableFraction`, `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxNetworkEdges`, `maxPreparationSeconds`. Each needs a `infra-agent` Request_Register row.

The consolidated pre-construction checklist is `docs/BeforeDeployment.md`.

## Rules

- Requirements are the Inception output. Do not start design for a spec until its
  requirements are approved.
- A change to a unit's dependencies or owner updates this file and
  `structure.md` in the same PR.
