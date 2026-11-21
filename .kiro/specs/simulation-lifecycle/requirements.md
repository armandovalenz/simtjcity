# Requirements Document

## Introduction

`simulation-lifecycle` turns one saved scenario version into one verified SUMO run. It admits run requests, drives each run through the fixed lifecycle in DynamoDB, launches the SUMO runner on ECS Fargate through Step Functions, applies the patch set to produce a candidate network, simulates the unchanged synthetic demand revision, and accepts the outputs only after the result manifest, checksums and required files are verified. A failed, cancelled or timed-out run is recorded as such and is never shown as a success.

- **Owner:** `simulation-agent` (development agent).
- **Owned paths (per `structure.md`):** `containers/sumo-runner/**`, `services/simulation/**`.
- **Not owned:** `infrastructure/cdk/**` belongs to `infra-agent` (`structure.md` conflict 2). Every resource, permission, route, state machine definition change or Limits_Parameters value this spec needs is requested as a Request_Register row (Requirement 2, criterion 9).
- **Consumes read-only:** `packages/contracts` (`Run`, `ResultManifest`, `RunMetrics`, `RunEvent`, `TrajectoryChunk`, `ErrorEnvelope`, run transition table, failure category enum, `computeRunFingerprint`, `checkVersionMatchesPatchSet`, Key_Builder, Contract_Constants, Permission_Matrix, Authorize_Function); `packages/scenario-engine` (`validatePatchSet`); `packages/demand` (Routability_Checker, demand revision read function); the `VehicleClass` enum, `VTYPE_DEFAULTS` and `DemandRevisionManifest` from `packages/contracts` (D-14); `packages/geospatial` (projection helpers); `services/realtime` (Run_Event_Publisher interface); `fixtures/zona-rio/`; `.kiro/steering/*.md`; `docs/DATA_MODEL.md`; `docs/AIDLC_SPEC_MAP.md` (decision D-02); `docs/ACCESS_CONTROL.md` (decision D-06).
- **Depends on:** `geospatial-persistence` (network revisions, scenario versions, Project_Membership items), `synthetic-demand` (demand revisions, Routability_Checker). Both build on `data-contracts` and `infrastructure-security`.
- **AI-DLC wave:** Wave 3 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G3:** a real SUMO run on the Zona Río fixture reaches `SUCCEEDED` with a validated result manifest, and a run over a bad patch set reaches `FAILED` with an explicit failure category.
- **Merge rule:** this spec edits no shared files. Infrastructure requests merge through `infra-agent` PRs before the dependent `services/simulation` PR; contract additions (Assumptions A-03) merge through `contracts-agent` first.

**Out of scope:**

- Comparability decisions and metric deltas between runs. These belong to `scenario-comparison` (`services/comparison`), the single producer of deltas.
- IoT topic naming, topic authorization and browser subscription. These belong to `realtime-mqtt`; this spec publishes only through its publisher interface.
- 3D replay, trajectory decoding and the LIVE/REPLAY label. These belong to `3d-playback`.
- CDK stacks, IAM roles, the Step Functions resource, ECS cluster and task definition, alarms and AWS Budgets. These belong to `infrastructure-security`.
- Network preparation, scenario version creation and the patch set editor. These belong to `geospatial-persistence` and `2d-editor`.
- Building demand revisions. This belongs to `synthetic-demand`.
- AI proposal and evaluation. These belong to `ai-planning-agent` and `ai-evaluation-agent`.
- The Pre_Token_Trigger, the Cognito pre token generation trigger that reads the user's Cognito role group and writes one role into `cognito:groups`. Its handler code is owned by `geospatial-persistence` (`services/api`) and its wiring by `infrastructure-security`. Membership management belongs to `geospatial-persistence`.
- Hiding or disabling run, cancel and results controls by role in the web UI. These belong to the feature specs under `apps/web` (`realtime-mqtt`, `3d-playback`, `web-shell-auth`); the Run_Api is the enforcement point.

## Glossary

- **Simulation_Service**: The Lambda handler code in `services/simulation` (TypeScript, `nodejs24.x`, `arm64`).
- **Run_Api**: The Simulation_Service handlers behind `POST /runs`, `GET /runs/{runId}`, `GET /runs/{runId}/results`, `POST /runs/{runId}/cancel` and `GET /scenarios/{scenarioId}/runs`.
- **Admission_Checker**: The Run_Api function that decides whether a run request may create a run.
- **Lifecycle_Handlers**: The Simulation_Service Lambda functions invoked by the Simulation_State_Machine: Run_Validator, Run_Finalizer and Failure_Handler.
- **Run_Validator**: The Lifecycle_Handler for the `VALIDATING` stage.
- **Run_Finalizer**: The Lifecycle_Handler that runs after the SUMO task stops and decides `SUCCEEDED` or `FAILED`.
- **Failure_Handler**: The Lifecycle_Handler invoked from the Simulation_State_Machine catch path.
- **Run_Reconciler**: The Simulation_Service function that receives Step Functions execution status-change events and repairs runs left in a non-terminal status.
- **Transition_Function**: The function, in TypeScript in `services/simulation` and in Python in `containers/sumo-runner`, that changes a run `status` with a DynamoDB conditional write using the `packages/contracts` run transition table.
- **Sumo_Runner**: The Python 3.12 entrypoint and Linux ARM64 image in `containers/sumo-runner` that prepares inputs, applies the patch set, runs SUMO and writes outputs.
- **Patch_Applier**: The Sumo_Runner component that applies a patch set to a network revision and produces the Candidate_Network.
- **Candidate_Network**: The SUMO network produced by applying a scenario version's patch set to its network revision. For an empty patch set it is byte-identical to the network revision network.
- **Run_Input_Manifest**: The immutable JSON object at `projects/{projectId}/runs/{runId}/inputs/run-input.json` listing the S3 key and SHA-256 checksum of every input artifact, plus `seed`, `durationSeconds`, `maxRuntimeSeconds`, `outputPrefix`, `runId` and `correlationId`.
- **Output_Prefix**: `projects/{projectId}/runs/{runId}/outputs/`, built by the Key_Builder.
- **Runner_Exit_Code**: The documented Sumo_Runner process exit codes: `0` outputs written, `2` input missing or checksum mismatch, `3` patch set or candidate validation failed, `4` SUMO or netconvert error, `5` wall-clock limit reached, `6` output upload failed.
- **Pinned_Sumo_Version**: The exact SUMO release installed in the Sumo_Runner image, set once as a build argument.
- **Local_Runner_Mode**: A Sumo_Runner mode that runs real SUMO against local files under `fixtures/zona-rio/` with a filesystem storage adapter instead of S3, DynamoDB and IoT.
- **Fake_Engine**: A test double that writes outputs without running SUMO. Used only in unit tests.
- **Run_Event_Publisher**: The publisher interface exported by `services/realtime` that sends one `RunEvent` to the run's IoT topic.
- **Idempotency_Record**: A Simulations_Table item keyed by Caller_Subject and `Idempotency-Key` header value, storing a SHA-256 hash of the request body, the created `runId` and an `expiresAt` 24 hours after creation.
- **Caller_Subject**: The `sub` claim of the Cognito JWT validated by the API Gateway authorizer (D-03).
- **Caller_Role**: The single role value in the validated token `cognito:groups` claim, set by the Pre_Token_Trigger: `simtj-admin` (Admin), `simtj-scenario-admin` (Scenario Admin), `simtj-scenario-runner` (Scenario Runner) or `simtj-player` (3D Player) (D-06, `docs/ACCESS_CONTROL.md`).
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda trigger that reads the user's Cognito role group and writes one role into `cognito:groups`. Its handler code is owned by `geospatial-persistence` (`services/api`) and its wiring by `infrastructure-security`.
- **Project_Membership**: The DynamoDB item `PROJECT#<projectId>` / `MEMBER#<userSub>` with `addedBy` and `addedAt` that makes a user a member of a project.
- **Visible_Project**: For an Admin caller, every project; for a caller with any other role, a project that has a Project_Membership item for the Caller_Subject.
- **Permission_Matrix**: The D-06 role-to-permission table in `packages/contracts`, the authority over `docs/ACCESS_CONTROL.md`.
- **Authorize_Function**: `authorize({ role, permission, isProjectMember, isRunCreator })` exported by `packages/contracts`, which evaluates the Permission_Matrix.
- **Run_Creator_Flag**: The `isRunCreator` input to the Authorize_Function, true only when the run `createdBy` equals the Caller_Subject.
- **Owned_Run**: A run whose `projectId` is a Visible_Project for the caller. Ownership of the run by its creator grants nothing by itself.
- **Non_Terminal_Status**: Any run status other than `SUCCEEDED`, `FAILED` and `CANCELLED`.
- **Simulation_State_Machine**, **Sumo_Task_Definition**, **Limits_Parameters**, **Fallback_Flag**, **Request_Register**, **Simulations_Table**, **Projects_Table**, **Artifact_Bucket**: As defined in `infrastructure-security`.
- **Routability_Checker**: As defined in `synthetic-demand`: it counts routed trips in total and per Vehicle_Class.
- **Vehicle_Class**, **VType_Defaults_Table**, **Demand_Manifest**: As defined in `synthetic-demand` (D-14). `bus` is not a Vehicle_Class; buses come only from the flows of the Effective_Transit_Route_Set.
- **Base_Transit_Route**: One entry `{routeId, name?, stopIds, headwayMinutes}` of the `transitRoutes` foreign member of the network revision `roads.geojson`, derived from OSM and written by `geospatial-persistence`.
- **Effective_Transit_Route_Set**: The transit routes a run simulates: the Base_Transit_Routes, then each `UPSERT_TRANSIT_ROUTE` operation of the patch set adding its route or replacing the route with the same `routeId`, then each `REMOVE_TRANSIT_ROUTE` operation removing the route with its `routeId`.
- **Demand_Vtypes_Artifact**: The demand revision artifact `vtypes.add.xml`, listed in the Demand_Manifest `artifacts` with role `vtypes`.
- **Demand_Routes_Artifact**: The demand revision artifact `routes.rou.xml`, listed in the Demand_Manifest `artifacts` with role `routes`.
- **Transit_Bus_VType**: The SUMO vType with vClass `bus` that the Patch_Applier writes for transit flows, with `length` from the contract transit bus length constant (Assumptions A-13).
- **Patch_Set_Validator**: `validatePatchSet(patchSet, networkContext)` exported by `packages/scenario-engine` (`2d-editor`).
- **Fingerprint_Function**, **Key_Builder**, **Error_Envelope**, **D-02 metric**: As defined in `data-contracts`.
- **Network_Manifest**: As defined in `geospatial-persistence`: the checksummed manifest of a network revision's artifacts.
- **correlationId**: The request-scoped ID that links the API request, Step Functions execution, ECS task, MQTT events, logs and result manifest.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. The patch set file keeps the wire name `interventions.json`.

## Requirements

### Requirement 1: Submit run (REQ-SIMULATION-LIFECYCLE-01, P0)

**User Story:** As a planner, I want to start a run for a saved scenario version exactly once, so that a retried click or network retry never launches duplicate simulations.

#### Acceptance Criteria

1. WHEN `POST /runs` receives a body that passes the `CreateRunRequest` contract (`projectId`, `scenarioId`, `scenarioVersionId`, optional `seed`, optional `durationSeconds`) and admission passes, THE Run_Api SHALL respond HTTP 202 with the created `Run` in `status` `CREATED`.
2. IF `POST /runs` has no `Idempotency-Key` header, or the header is not 16 to 128 characters of `[A-Za-z0-9_-]`, THEN THE Run_Api SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR` and create no run.
3. IF the request body fails the `CreateRunRequest` contract, including any `status`, `ownerId`, `createdBy`, `runId` or other undeclared field, THEN THE Run_Api SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and `fieldErrors` paths, and create no run.
4. WHEN admission passes, THE Run_Api SHALL write the Run_Input_Manifest to S3 before writing the `Run` item.
5. WHEN the Run_Input_Manifest write succeeds, THE Run_Api SHALL write the `Run` item and the Idempotency_Record in one DynamoDB transaction whose conditions require that neither item exists.
6. WHEN a second `POST /runs` arrives from the same Caller_Subject with the same `Idempotency-Key` and a body with the same SHA-256 hash within 24 hours, THE Run_Api SHALL return the original `runId` with the run's current `status` and create no new run, S3 object or Step Functions execution.
7. IF a `POST /runs` arrives with an `Idempotency-Key` already recorded for the Caller_Subject and a body with a different SHA-256 hash, THEN THE Run_Api SHALL reject the request with HTTP 409 and code `IDEMPOTENCY_CONFLICT` and create no run.
8. FOR ALL sequences of 1 to 20 concurrent `POST /runs` requests that share one Caller_Subject, `Idempotency-Key` and body, THE Run_Api SHALL create exactly one `Run` item and start exactly one Step Functions execution (property test against DynamoDB Local and a Step Functions stub).
9. WHEN the `Run` item is written, THE Run_Api SHALL start the Simulation_State_Machine execution with the execution name equal to `runId` and the input `{ runId, projectId, correlationId, runInputManifestKey }`.
10. IF starting the execution fails after the `Run` item is written, THEN THE Run_Api SHALL set the run to `FAILED` with failure category `INFRASTRUCTURE_ERROR` and return HTTP 503 with code `SERVICE_UNAVAILABLE`.
11. IF the `Run` item transaction fails after the Run_Input_Manifest was written, THEN THE Run_Api SHALL delete the Run_Input_Manifest object it wrote, so that no unreferenced run input remains.
12. WHERE `seed` is omitted, THE Run_Api SHALL set `seed` to the contract constant `DEFAULT_RUN_SEED`, and WHERE `durationSeconds` is omitted, THE Run_Api SHALL set `durationSeconds` to `DEFAULT_RUN_DURATION_SECONDS` (Assumptions A-04).
13. WHEN the Run_Api writes the `Run` item, THE Run_Api SHALL set `createdBy` to the Caller_Subject, taken only from the validated token.

### Requirement 2: RunTask sync on Fargate ARM64 (REQ-SIMULATION-LIFECYCLE-02, P0)

**User Story:** As an operator, I want each run executed as one isolated ARM64 Fargate task driven by a Standard Step Functions workflow, so that runs are auditable, bounded and use only immutable inputs.

#### Acceptance Criteria

1. THE Simulation_Service SHALL specify, in a Request_Register row, a Simulation_State_Machine of type `STANDARD` whose states run in the order Run_Validator, SUMO task through `arn:aws:states:::ecs:runTask.sync`, Run_Finalizer, with a catch on every state routing to the Failure_Handler.
2. THE Simulation_Service SHALL specify that the SUMO task step launches the Sumo_Task_Definition on Fargate with `runtimePlatform` `LINUX`/`ARM64` and passes only the environment overrides `RUN_ID`, `CORRELATION_ID`, `RUN_INPUT_MANIFEST_KEY`, `OUTPUT_PREFIX` and `MAX_RUNTIME_SECONDS`.
3. WHEN the Sumo_Runner starts, THE Sumo_Runner SHALL download every artifact listed in the Run_Input_Manifest and compare each SHA-256 checksum with the listed value before any processing.
4. IF any Run_Input_Manifest artifact is missing or its checksum differs, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `2`, and THE Run_Finalizer SHALL set the run to `FAILED` with failure category `INPUT_MISSING`.
5. THE Sumo_Runner SHALL write objects only under the Output_Prefix it received and SHALL overwrite no object that already exists there.
6. THE Run_Api SHALL set `MAX_RUNTIME_SECONDS` in the Run_Input_Manifest to the Limits_Parameters value `runTaskTimeoutSeconds` minus 120 seconds.
7. THE Sumo_Runner image SHALL build for `linux/arm64` and install SUMO at the Pinned_Sumo_Version, verified by a container test that runs `sumo --version` inside the built image.
8. IF the SUMO version reported by `sumo --version` at runtime differs from the Pinned_Sumo_Version, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `4` before running any simulation.
9. THE Simulation_Service SHALL record in the Request_Register every resource and permission it needs, including: the run routes on API Gateway, `ssm:GetParameter` on the Limits_Parameters and Fallback_Flag, `dynamodb:UpdateItem` on Simulations_Table for the SUMO task role (status transitions `PREPARING` and `RUNNING`), IoT publish for the Lifecycle_Handlers and SUMO task role, `ecs:StopTask` and `states:StopExecution` for the cancel handler, and the Step Functions status-change event rule for the Run_Reconciler.

### Requirement 3: SUMO correctness on the candidate network (REQ-SIMULATION-LIFECYCLE-03, P0)

**User Story:** As a planner, I want my direction, signal and transit edits to actually change the simulated network, so that the run reflects the scenario version I saved.

#### Acceptance Criteria

1. WHEN the patch set contains a `REVERSE_DIRECTION` or `SET_EDGE_DIRECTION` operation, THE Patch_Applier SHALL rebuild the network revision network with netconvert so that the Candidate_Network edge with that `edgeId` has the direction the operation specifies.
2. WHEN the patch set contains a `SET_SIGNAL_PHASE` operation, THE Patch_Applier SHALL write a SUMO traffic-light program for that `junctionId` in which phase `phaseId` has the operation's `durationSeconds` and every other phase keeps its network revision duration and state string.
3. WHEN the patch set contains an `UPSERT_TRANSIT_ROUTE` operation, THE Patch_Applier SHALL write a SUMO route over the operation's stops in `stopIds` order and a bus `flow` with `period` equal to `headwayMinutes` × 60 seconds, starting at simulation time 0 and ending at `durationSeconds`.
4. WHEN the patch set contains a `REMOVE_TRANSIT_ROUTE` operation, THE Patch_Applier SHALL leave no SUMO vehicle, flow or route with that `routeId` in the simulation inputs.
5. THE Patch_Applier SHALL keep the network revision's recorded projection and `netOffset` unchanged in the Candidate_Network.
6. THE Patch_Applier SHALL keep the `edgeId` and `junctionId` of every edge and junction not targeted by an operation, and SHALL write `candidate-id-map.json` under the Output_Prefix listing each changed or generated ID with the `opId` that produced it.
7. WHEN the patch set has zero operations, THE Patch_Applier SHALL produce a Candidate_Network whose SHA-256 checksum equals the network revision network checksum.
8. FOR ALL valid patch sets over the Zona Río fixture, applying the patch set twice with the same Pinned_Sumo_Version SHALL produce Candidate_Network and additional files with identical SHA-256 checksums (property test in Local_Runner_Mode, minimum 20 generated patch sets).
9. IF a transit route's consecutive stops have no connected path on the Candidate_Network, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `3`, and THE Run_Finalizer SHALL set the run to `FAILED` with failure category `VALIDATION_FAILED` naming the `routeId` and, for a route set by an operation, the `opId`.
10. WHEN the Candidate_Network is built, THE Sumo_Runner SHALL route the demand revision's trips on the Candidate_Network with `duarouter` using the run `seed`, and SHALL read the demand revision without modifying its S3 objects, manifest or pointer.
11. WHEN rerouting finishes, THE Sumo_Runner SHALL call the Routability_Checker and record `requestedTrips`, `routedTrips` and `unroutableTrips` in the result manifest `routability` object, with `requestedTrips` equal to `routedTrips` plus `unroutableTrips`.
12. WHILE `unroutableTrips` is greater than 0 and the unroutable fraction is at most the Limits_Parameters value `maxUnroutableFraction`, THE Sumo_Runner SHALL simulate only the routed trips, write the Unroutable_Trip ID list to `unroutable-trips.json` under the Output_Prefix, and publish one `run.warning` event with code `UNROUTABLE_TRIPS` and the count.
13. IF the unroutable fraction exceeds `maxUnroutableFraction`, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `3`, and THE Run_Finalizer SHALL set the run to `FAILED` with failure category `VALIDATION_FAILED` and the three counts in the failure message.
14. THE Sumo_Runner SHALL run baseline and candidate scenario versions through the same rerouting path, so that a baseline run and a candidate run over one demand revision differ only by the patch set.
15. WHEN the Run_Api writes the Run_Input_Manifest, THE Run_Api SHALL list the Demand_Vtypes_Artifact and the Demand_Routes_Artifact with the S3 keys and SHA-256 checksums read from the Demand_Manifest, so that the Sumo_Runner verifies both checksums under Requirement 2 criteria 3 and 4 before any processing.
16. WHEN the Sumo_Runner reroutes demand trips with `duarouter` and generates the `.sumocfg`, THE Sumo_Runner SHALL load the Demand_Vtypes_Artifact as an additional file listed before the Demand_Routes_Artifact, so that every demand vehicle uses the vType of its Vehicle_Class from the VType_Defaults_Table.
17. THE Sumo_Runner SHALL create vehicles with SUMO vClass `bus` only from the flows of the Effective_Transit_Route_Set, each using the Transit_Bus_VType.
18. IF the Demand_Vtypes_Artifact or the Demand_Routes_Artifact contains a vType with vClass `bus` or a vehicle whose type is not a Vehicle_Class, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `3`, and THE Run_Finalizer SHALL set the run to `FAILED` with failure category `VALIDATION_FAILED` naming the vType or vehicle ID.
19. WHEN rerouting finishes, THE Sumo_Runner SHALL record in the result manifest `routability.byVehicleClass` the `requestedTrips`, `routedTrips` and `unroutableTrips` reported by the Routability_Checker for each Vehicle_Class present in the demand revision, with transit buses excluded.
20. FOR ALL generated route files and Candidate_Networks, the per-Vehicle_Class counts in `routability.byVehicleClass` SHALL each satisfy `requestedTrips` equal to `routedTrips` plus `unroutableTrips`, and SHALL sum per field to the top-level `routability` counts (property test).
21. WHEN the Run_Api writes the Run_Input_Manifest, THE Run_Api SHALL list the network revision `roads.geojson` with its S3 key and the SHA-256 checksum from the Network_Manifest, so that the Sumo_Runner verifies it under Requirement 2 criteria 3 and 4 before reading the Base_Transit_Routes.
22. WHEN the Patch_Applier prepares transit inputs, THE Patch_Applier SHALL compute the Effective_Transit_Route_Set from the Base_Transit_Routes and the patch set `UPSERT_TRANSIT_ROUTE` and `REMOVE_TRANSIT_ROUTE` operations, and SHALL write, for each route in the set, a SUMO route over its `stopIds` in order and a bus `flow` with `period` equal to `headwayMinutes` × 60 seconds, starting at simulation time 0 and ending at `durationSeconds`.
23. IF the `roads.geojson` `transitRoutes` member is absent, THEN THE Patch_Applier SHALL treat the Base_Transit_Routes as an empty list.
24. IF a Base_Transit_Route lacks `routeId`, `stopIds` or `headwayMinutes`, or two Base_Transit_Routes share one `routeId`, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `3`, and THE Run_Finalizer SHALL set the run to `FAILED` with failure category `VALIDATION_FAILED` naming the `routeId` or the entry index.
25. FOR ALL generated lists of Base_Transit_Routes and generated sequences of `UPSERT_TRANSIT_ROUTE` and `REMOVE_TRANSIT_ROUTE` operations, the Effective_Transit_Route_Set SHALL equal the result of a reference model that applies the same replace-by-`routeId` and remove-by-`routeId` rules, SHALL hold at most one route per `routeId`, and SHALL hold no route whose `routeId` a `REMOVE_TRANSIT_ROUTE` operation names (property test, pure function, minimum 100 generated cases).

### Requirement 4: Progress updates (REQ-SIMULATION-LIFECYCLE-04, P0)

**User Story:** As a planner watching a run, I want small, ordered progress messages, so that I see what stage the run is in without MQTT carrying bulk data.

#### Acceptance Criteria

1. WHEN the Transition_Function changes a run `status`, THE Simulation_Service or Sumo_Runner SHALL publish one `run.stage` event with `fromStatus`, `toStatus`, `runId`, `sequence`, `occurredAt` and `correlationId` through the Run_Event_Publisher.
2. WHILE a run is `RUNNING`, THE Sumo_Runner SHALL publish `run.progress` events with `progressPercent` equal to the floor of simulated seconds divided by `durationSeconds` × 100, at most one event per 5 seconds of wall time, plus one event at 100.
3. WHEN a run reaches `SUCCEEDED`, `FAILED` or `CANCELLED`, THE Simulation_Service SHALL publish one `run.completed` event, with `resultManifestS3Key` only for `SUCCEEDED` and `failureCategory` only for `FAILED`.
4. THE Simulation_Service and THE Sumo_Runner SHALL assign `sequence` values that strictly increase per `runId` across both publishers and across stages, and a republished event after a retry SHALL reuse its original `sequence` (Assumptions A-06).
5. THE Simulation_Service and THE Sumo_Runner SHALL validate every event against the `RunEvent` contract before publishing and SHALL publish no event larger than `MAX_MQTT_PAYLOAD_BYTES`.
6. THE Simulation_Service and THE Sumo_Runner SHALL publish no trajectory frames, presigned URLs, credentials, tokens or S3 bucket names in any event.
7. IF publishing an event fails, THEN THE publisher caller SHALL log the failure with `runId` and `correlationId` and continue the run without changing its `status`, because DynamoDB is the authoritative run state.
8. WHERE the run request enables telemetry, THE Sumo_Runner SHALL publish `run.telemetry` events of at most `MAX_TELEMETRY_VEHICLES` vehicles at most once per 2 seconds of wall time (P1 criterion).

### Requirement 5: Completion verification (REQ-SIMULATION-LIFECYCLE-05, P0)

**User Story:** As a planner, I want a run marked successful only when its outputs are complete and intact, so that I never analyze a run that silently broke.

#### Acceptance Criteria

1. WHEN the SUMO task reaches ECS `STOPPED`, THE Run_Finalizer SHALL transition the run from `RUNNING` to `FINALIZING` before checking outputs.
2. IF the container exit code is not `0`, THEN THE Run_Finalizer SHALL set the run to `FAILED` with the failure category mapped from the Runner_Exit_Code (`2` `INPUT_MISSING`, `3` `VALIDATION_FAILED`, `4` `SUMO_ERROR`, `5` `TIMEOUT`, `6` `INFRASTRUCTURE_ERROR`, any other value `SUMO_ERROR`).
3. WHEN the container exit code is `0`, THE Run_Finalizer SHALL read `manifest.json` from the Output_Prefix and validate it against the `ResultManifest` contract.
4. WHEN the manifest passes the contract, THE Run_Finalizer SHALL recompute the SHA-256 checksum of `metrics.json` and every key in `trajectoryKeys` and compare each with `artifactChecksums`.
5. WHEN the checksums match, THE Run_Finalizer SHALL validate `metrics.json` against the `RunMetrics` contract and every trajectory chunk against the `TrajectoryChunk` contract.
6. WHEN the manifest passes, THE Run_Finalizer SHALL recompute `runFingerprint` with the Fingerprint_Function from the Run_Input_Manifest values and the manifest `sumoVersion`, and compare it with the manifest `runFingerprint`.
7. THE Run_Finalizer SHALL require the manifest `runId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds` and `correlationId` to equal the `Run` item values.
8. IF any check in criteria 3 to 7 fails, or the manifest is missing, THEN THE Run_Finalizer SHALL set the run to `FAILED` with failure category `MANIFEST_INVALID` and a message naming the first failed check, and SHALL leave `resultManifestS3Key` unset.
9. WHEN every check in criteria 3 to 7 passes, THE Run_Finalizer SHALL set the run to `SUCCEEDED` with `resultManifestS3Key` and `runFingerprint` in one conditional write that requires `status` `FINALIZING`.
10. FOR ALL single-byte corruptions, deletions or renames applied to one output object of a valid run output set, THE Run_Finalizer SHALL set `FAILED` with category `MANIFEST_INVALID` and never `SUCCEEDED` (property test over generated corruptions).
11. THE Sumo_Runner SHALL upload `metrics.json`, every trajectory chunk and every other output before uploading `manifest.json`, so that a manifest never references an object that has not been written.

### Requirement 6: Retries, cancellation and timeouts (REQ-SIMULATION-LIFECYCLE-06, P0)

**User Story:** As a planner, I want transient faults retried safely and my cancel request honored, so that runs neither duplicate work nor hang.

#### Acceptance Criteria

1. THE Simulation_Service SHALL specify Step Functions retries only on the Lifecycle_Handlers, for `Lambda.ServiceException`, `Lambda.TooManyRequestsException` and `Lambda.SdkClientException`, with at most 3 attempts and backoff rate 2.
2. THE Simulation_Service SHALL specify no automatic retry of a SUMO task that started, and at most 2 retries of the SUMO task step for ECS launch failures that occur before the task reaches `RUNNING`.
3. WHEN a Lifecycle_Handler is invoked twice with the same input, THE Lifecycle_Handler SHALL produce the same run `status`, the same DynamoDB item and no additional S3 object on the second invocation.
4. WHEN `POST /runs/{runId}/cancel` is called for an Owned_Run in a Non_Terminal_Status and the Authorize_Function grants `run.cancel` (Requirement 18), THE Run_Api SHALL stop the Step Functions execution, stop the ECS task when `ecsTaskArn` is set, set `status` `CANCELLED` with a conditional write that requires a Non_Terminal_Status, and respond HTTP 202 with the run.
5. WHEN `POST /runs/{runId}/cancel` is called for an Owned_Run already in `SUCCEEDED`, `FAILED` or `CANCELLED` and the Authorize_Function grants `run.cancel`, THE Run_Api SHALL respond HTTP 200 with the run unchanged.
6. THE Transition_Function SHALL make every write to `SUCCEEDED`, `FAILED` or `CANCELLED` conditional on a Non_Terminal_Status, so that each run records exactly one terminal status.
7. FOR ALL interleavings of a cancel request, a Run_Finalizer success write and a Failure_Handler write for one run, THE Transition_Function SHALL leave exactly one terminal status, and the first conditional write to succeed SHALL win (property test against DynamoDB Local).
8. WHEN the Sumo_Runner receives `SIGTERM`, THE Sumo_Runner SHALL stop SUMO and exit within 30 seconds without uploading `manifest.json`.
9. IF the SUMO task step exceeds its `TimeoutSeconds`, THEN THE Failure_Handler SHALL stop the ECS task and set the run to `FAILED` with failure category `TIMEOUT`.
10. WHEN the Sumo_Runner wall time reaches `MAX_RUNTIME_SECONDS`, THE Sumo_Runner SHALL stop SUMO and exit with Runner_Exit_Code `5`.
11. WHEN the Run_Reconciler receives an execution status of `TIMED_OUT`, `FAILED` or `ABORTED` for a run in a Non_Terminal_Status, THE Run_Reconciler SHALL set the run to `FAILED` with category `TIMEOUT` for `TIMED_OUT` and `INFRASTRUCTURE_ERROR` otherwise, or to `CANCELLED` when the run has a recorded cancel request.
12. WHEN a run reaches `FAILED` or `CANCELLED`, THE Simulation_Service SHALL leave any objects under its Output_Prefix unreferenced by the `Run` item and SHALL set no `resultManifestS3Key`.

### Requirement 7: Resource budgets and admission (REQ-SIMULATION-LIFECYCLE-07, P0)

**User Story:** As an operator, I want every run request checked against role, project membership, readiness and limits before it is created, so that cost and capacity stay bounded.

#### Acceptance Criteria

1. IF the requested project is not a Visible_Project for the caller, or the project, scenario or scenario version does not exist, THEN THE Admission_Checker SHALL reject the request with HTTP 404 and code `NOT_FOUND`, with identical status, code and message for both cases.
2. IF the scenario version `status` is not `READY` (Assumptions A-02), THEN THE Admission_Checker SHALL reject the request with HTTP 409 and code `VALIDATION_ERROR` naming the current status.
3. IF the scenario version's demand revision is not `READY`, or its `networkRevisionId` differs from the scenario version's `networkRevisionId`, THEN THE Admission_Checker SHALL reject the request with HTTP 409 and code `NETWORK_REVISION_MISMATCH`.
4. IF `durationSeconds` is below `MIN_RUN_DURATION_SECONDS` or above the lower of `MAX_RUN_DURATION_SECONDS` and the Limits_Parameters value `maxRunDurationSeconds`, THEN THE Admission_Checker SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR` naming `/durationSeconds`.
5. IF the number of runs in a Non_Terminal_Status in the environment is equal to or greater than the Limits_Parameters value `maxConcurrentRuns`, THEN THE Admission_Checker SHALL reject the request with HTTP 429 and code `RATE_LIMITED`.
6. IF the Caller_Subject has created a number of runs since 00:00 UTC, counted across all projects and for every Caller_Role, equal to or greater than the Limits_Parameters value `maxRunsPerUserPerDay`, THEN THE Admission_Checker SHALL reject the request with HTTP 429 and code `RATE_LIMITED`.
7. IF the study area of the scenario has an area greater than the Limits_Parameters value `maxStudyAreaKm2`, THEN THE Admission_Checker SHALL reject the request with HTTP 409 and code `VALIDATION_ERROR`.
8. THE Admission_Checker SHALL count active runs so that, FOR ALL sets of concurrent admissions, the number of runs in a Non_Terminal_Status never exceeds `maxConcurrentRuns` (property test against DynamoDB Local).
9. WHILE the Fallback_Flag is `precomputed`, THE Admission_Checker SHALL reject every `POST /runs` with HTTP 503 and code `SERVICE_UNAVAILABLE` and a message stating that the demo shows precomputed replay data (P1 criterion).
10. THE Admission_Checker SHALL read Limits_Parameters and the Fallback_Flag from SSM at most 60 seconds stale, and IF a parameter cannot be read, THEN THE Admission_Checker SHALL reject the request with HTTP 503 and code `SERVICE_UNAVAILABLE` instead of using an unbounded default.

### Requirement 8: Run lifecycle state (REQ-SIMULATION-LIFECYCLE-08, P0)

**User Story:** As a developer of any consumer, I want one authoritative, monotonic run status, so that UI, comparison and evaluation never disagree about a run.

#### Acceptance Criteria

1. THE Transition_Function SHALL allow only the transitions in the `packages/contracts` run transition table over `CREATED`, `VALIDATING`, `QUEUED`, `PREPARING`, `RUNNING`, `FINALIZING`, `SUCCEEDED`, `FAILED` and `CANCELLED`.
2. THE Transition_Function SHALL perform each transition as a DynamoDB conditional write that requires the stored `status` to equal the expected `fromStatus`, and SHALL set `updatedAt` in the same write.
3. WHEN a conditional write fails because the stored `status` already equals the requested `toStatus`, THE Transition_Function SHALL return success without a second write or a second event.
4. IF a conditional write fails because the stored `status` is neither `fromStatus` nor `toStatus`, THEN THE Transition_Function SHALL return a rejection, leave the item unchanged and log `runId`, both statuses and `correlationId`.
5. FOR ALL generated sequences of transition requests, THE Transition_Function SHALL leave a status history that is a path in the contract transition table, ending in at most one terminal status (property test).
6. THE Simulation_Service SHALL treat the Simulations_Table `Run` item as the only source of run status, and the Run_Api SHALL read status from it and not from Step Functions, ECS or MQTT.
7. WHEN a run reaches `FAILED`, THE Transition_Function SHALL store a `failure` object with `category`, an Error_Envelope-compatible `code` and a `message` of at most `MAX_MESSAGE_LENGTH` characters with no stack trace, file path or raw tool output.
8. THE Simulation_Service SHALL keep each `Run` item under 400KB by storing input, output and unroutable-trip data only in S3.

### Requirement 9: Pre-run validation (REQ-SIMULATION-LIFECYCLE-09, P0)

**User Story:** As a planner, I want a bad patch set rejected before compute is spent, so that I get a clear reason instead of a broken simulation.

#### Acceptance Criteria

1. WHEN the Simulation_State_Machine starts, THE Run_Validator SHALL transition the run from `CREATED` to `VALIDATING`.
2. WHEN the run is `VALIDATING`, THE Run_Validator SHALL read `interventions.json`, verify its SHA-256 equals the scenario version `interventionsChecksum`, and validate it against the `PatchSet` contract.
3. WHEN the patch set passes the contract, THE Run_Validator SHALL call `checkVersionMatchesPatchSet` and the Patch_Set_Validator against the network revision's Network_Id_Index and network context.
4. IF any check in criteria 2 or 3 fails, THEN THE Run_Validator SHALL set the run to `FAILED` with failure category `VALIDATION_FAILED`, the issue code returned by the failed check (for example `UNKNOWN_REFERENCE`, `CONFLICTING_OPERATIONS`, `PATCH_SET_MISMATCH`), and no ECS task SHALL start.
5. WHEN every check passes, THE Run_Validator SHALL transition the run from `VALIDATING` to `QUEUED`.
6. WHEN the Sumo_Runner starts, THE Sumo_Runner SHALL transition the run from `QUEUED` to `PREPARING`, and WHEN SUMO starts simulating, THE Sumo_Runner SHALL transition the run from `PREPARING` to `RUNNING`.
7. WHEN the Zona Río bad-patch-set fixture (an operation that references an `edgeId` absent from the network revision) is submitted, THE Simulation_Service SHALL end the run in `FAILED` with category `VALIDATION_FAILED` and code `UNKNOWN_REFERENCE` (gate G3 integration test).

### Requirement 10: Deterministic SUMO execution (REQ-SIMULATION-LIFECYCLE-10, P0)

**User Story:** As an analyst comparing runs, I want every run fully determined by its recorded inputs, so that a baseline and a candidate differ only by the patch set.

#### Acceptance Criteria

1. THE Sumo_Runner SHALL generate one `.sumocfg` per run with `--seed` equal to the run `seed`, `--begin` 0, `--end` equal to `durationSeconds`, `--threads` 1 and no `--random` option.
2. THE Sumo_Runner SHALL record the SUMO version string reported by `sumo --version` as `sumoVersion` in the result manifest.
3. THE Sumo_Runner SHALL record the SHA-256 of the generated `.sumocfg` as `sumoConfigChecksum` and use it as a Fingerprint_Function input.
4. THE Sumo_Runner SHALL compute `runFingerprint` with the Python Fingerprint_Function from `networkRevisionId`, `scenarioVersionId`, `interventionsChecksum`, `demandRevisionId`, `sumoVersion`, `seed`, `durationSeconds` and `sumoConfigChecksum`.
5. WHEN SUMO reports teleports, THE Sumo_Runner SHALL record the teleport count in the result manifest instead of omitting it.
6. WHEN the same Run_Input_Manifest is run twice in Local_Runner_Mode with the same image, THE Sumo_Runner SHALL produce `metrics.json` files with identical SHA-256 checksums and identical `runFingerprint` values (P1 criterion).

### Requirement 11: Run metrics (REQ-SIMULATION-LIFECYCLE-11, P0)

**User Story:** As an analyst, I want the D-02 metrics computed from SUMO's own outputs, so that every number shown later can be traced to the simulation.

#### Acceptance Criteria

1. THE Sumo_Runner SHALL configure SUMO to write `tripinfo` and `summary` outputs for every run.
2. THE Sumo_Runner SHALL compute `meanTravelTimeSeconds` as the mean `tripinfo` `duration` over vehicles that arrived before `durationSeconds` (D-02).
3. THE Sumo_Runner SHALL compute `meanWaitingTimeSeconds` as the mean `tripinfo` `waitingTime` over vehicles that arrived (D-02).
4. THE Sumo_Runner SHALL compute `totalDelaySeconds` as the sum of `tripinfo` `timeLoss` over vehicles that arrived (D-02).
5. THE Sumo_Runner SHALL compute `throughputVehicles` as the `summary` `arrived` count at the last step (D-02).
6. THE Sumo_Runner SHALL compute `meanStopCount` as the mean `tripinfo` `waitingCount` over vehicles that arrived (D-02).
7. THE Sumo_Runner SHALL write `metrics.json` under the Output_Prefix that passes the `RunMetrics` contract and SHALL record in the result manifest the counts of inserted, arrived and still-running vehicles at `durationSeconds`.
8. IF no vehicle arrived before `durationSeconds`, THEN THE Sumo_Runner SHALL exit with Runner_Exit_Code `4`, so that a run with undefined mean metrics is not reported as `SUCCEEDED`.
9. FOR ALL generated `tripinfo` and `summary` documents, THE metrics function SHALL return values equal to a reference computation in the test, with every value finite and non-negative (property test).

### Requirement 12: Trajectory output (REQ-SIMULATION-LIFECYCLE-12, P0)

**User Story:** As a 3D playback developer, I want trajectories in WGS84 chunks matching the shared contract, so that replay needs no SUMO coordinates.

#### Acceptance Criteria

1. THE Sumo_Runner SHALL configure SUMO floating car data output with a sample interval equal to the contract constant `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` (Assumptions A-04).
2. THE Sumo_Runner SHALL convert each SUMO x/y position to `[longitude, latitude]` in WGS84 using the projection and `netOffset` recorded in the network revision manifest.
3. THE Sumo_Runner SHALL write trajectory chunks as gzip JSON objects named `trajectories-NNNN.json.gz` under the Output_Prefix, with `chunkIndex` starting at 1 and contiguous.
4. THE Sumo_Runner SHALL split chunks so that no chunk exceeds `MAX_FRAMES_PER_TRAJECTORY_CHUNK` frames and every chunk passes the `TrajectoryChunk` contract.
5. FOR ALL points on the Candidate_Network, converting SUMO x/y to WGS84 and back with the recorded projection SHALL return a point within 0.05 m of the original (property test).
6. WHEN the Zona Río fixture run completes, every trajectory frame position SHALL fall inside the network revision `bboxWgs84` (integration test).
7. THE Sumo_Runner SHALL set each trajectory vehicle `vehicleType` to the Vehicle_Class of the vehicle's vType, or to `bus` for a vehicle using the Transit_Bus_VType.
8. FOR ALL generated sets of demand vehicles and transit vehicles, the `vehicleType` values written to trajectory chunks SHALL be members of the Vehicle_Class values plus `bus`, and each vehicle's `vehicleType` SHALL equal its source Vehicle_Class or `bus` (property test).
9. FOR ALL generated FCD streams within Contract_Constants bounds, FOR ALL splits of the stream into the pieces SUMO exposes while it writes `fcd.xml`, and FOR ALL frame and vehicle chunk caps, the overlapped trajectory upload SHALL produce the same trajectory chunk keys, gzip bytes, `chunkIndex` values and manifest windows as the sequential path over the finished file (property test).

### Requirement 13: Result manifest and truthfulness labels (REQ-SIMULATION-LIFECYCLE-13, P0)

**User Story:** As a planner, I want every result to state that it is simulated over synthetic demand and to carry its full provenance, so that I never mistake it for observed traffic.

#### Acceptance Criteria

1. WHEN outputs are written, THE Sumo_Runner SHALL write `manifest.json` under the Output_Prefix that passes the `ResultManifest` contract with `status` `SUCCEEDED`.
2. THE Sumo_Runner SHALL set `labels` in every result manifest to contain `SIMULATED` and `SYNTHETIC_DEMAND`.
3. THE Sumo_Runner SHALL set `artifactChecksums` to the SHA-256 of every object listed in `metricsKey` and `trajectoryKeys`, plus `candidate-id-map.json` and `unroutable-trips.json` when present.
4. THE Sumo_Runner SHALL include in the result manifest `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`, `runFingerprint`, `correlationId`, the `routability` counts including `routability.byVehicleClass`, and the teleport count.
5. THE Sumo_Runner SHALL set S3 object metadata `correlation-id` on every object it writes.
6. FOR ALL result manifests the Sumo_Runner writes, serializing then parsing with the Pydantic `ResultManifest` model SHALL produce an equal value (round-trip property).

### Requirement 14: Run status and result access (REQ-SIMULATION-LIFECYCLE-14, P0)

**User Story:** As a project member, I want to read a run's status and download its results, so that playback and comparison can use them, and people outside the project cannot.

#### Acceptance Criteria

1. WHEN `GET /runs/{runId}` is called for an Owned_Run and the Authorize_Function grants `run.viewLive` or `run.replay`, THE Run_Api SHALL respond HTTP 200 with the `Run` validated against the `Run` contract, so that every role, including 3D Player, can see whether the run is `SUCCEEDED` or `FAILED`.
2. IF `GET /runs/{runId}`, `GET /runs/{runId}/results` or `POST /runs/{runId}/cancel` targets a run that is not an Owned_Run or does not exist, THEN THE Run_Api SHALL respond HTTP 404 with code `NOT_FOUND`, with identical status, code and message for both cases.
3. WHEN `GET /runs/{runId}/results` is called for an Owned_Run in `SUCCEEDED` and the Authorize_Function grants `run.replay`, THE Run_Api SHALL respond with the result manifest and presigned S3 `GET` URLs for `metricsKey` and every `trajectoryKeys` entry, each expiring after 900 seconds.
4. IF `GET /runs/{runId}/results` is called for an Owned_Run not in `SUCCEEDED`, THEN THE Run_Api SHALL respond HTTP 409 with code `VALIDATION_ERROR` naming the run status, and SHALL return no presigned URL.
5. THE Run_Api SHALL presign only keys listed in the verified result manifest and under the run's Output_Prefix.
6. WHEN `GET /scenarios/{scenarioId}/runs` is called for a scenario in a Visible_Project and the Authorize_Function grants `project.view`, THE Run_Api SHALL return that scenario's runs from every creator, newest first, at most 50 per page with a continuation token (P1 criterion).

### Requirement 15: Correlation, errors and sanitized logging (REQ-SIMULATION-LIFECYCLE-15, P0)

**User Story:** As a developer debugging a run, I want one ID through every hop and safe, machine-readable errors, so that failures are traceable without leaking data.

#### Acceptance Criteria

1. WHEN `POST /runs` carries an `X-Correlation-Id` header matching the contract correlationId format, THE Run_Api SHALL use that value as the run `correlationId`, and otherwise SHALL generate a new one.
2. THE Simulation_Service SHALL carry the run `correlationId` into the Step Functions input, the ECS `CORRELATION_ID` override, every Lifecycle_Handler log line, every `RunEvent`, the result manifest and the S3 object metadata.
3. WHEN the Zona Río fixture run completes, one `correlationId` SHALL be found in the API log, the Step Functions input, the ECS task environment, the result manifest and every `RunEvent` of the run (integration test).
4. THE Run_Api SHALL return every error as an Error_Envelope with `code`, `message`, `correlationId` and the `retryable` value from the `packages/contracts` error table.
5. THE Simulation_Service and THE Sumo_Runner SHALL log only `requestId`, `projectId`, `scenarioVersionId`, `runId`, `correlationId`, status, durations, counts and failure category, and SHALL log no JWT, presigned URL, credential or full request body.
6. FOR ALL generated errors raised inside the Simulation_Service, the returned Error_Envelope SHALL contain no stack trace, file path, AWS account ID or bucket name (property test).

### Requirement 16: Local runner mode with real SUMO (REQ-SIMULATION-LIFECYCLE-16, P0)

**User Story:** As a development agent, I want to run the real SUMO pipeline locally against the Zona Río fixture, so that tests prove real behavior without AWS and without faked results.

#### Acceptance Criteria

1. WHERE Local_Runner_Mode is selected, THE Sumo_Runner SHALL run the same patch application, rerouting, SUMO execution and output writing code as in ECS, reading inputs from and writing outputs to a local directory.
2. WHEN Local_Runner_Mode runs the Zona Río fixture baseline with an empty patch set, THE Sumo_Runner SHALL produce outputs that pass every Run_Finalizer check in Requirement 5 (gate G3 integration test).
3. WHEN Local_Runner_Mode runs one Zona Río direction operation, one signal operation and one transit operation, THE Sumo_Runner SHALL produce a result manifest whose `runFingerprint` differs from the baseline's and whose `networkRevisionId` and `demandRevisionId` equal the baseline's.
4. THE Fake_Engine SHALL write `sumoVersion` with the suffix `-fake`, and IF the Run_Finalizer reads a manifest whose `sumoVersion` ends in `-fake` outside a unit test environment, THEN THE Run_Finalizer SHALL set the run to `FAILED` with category `MANIFEST_INVALID`.
5. THE Sumo_Runner SHALL mark tests that need a SUMO binary with the pytest marker `sumo`, and IF the SUMO binary is absent, THEN the marked tests SHALL fail with a message naming the missing binary instead of passing or skipping silently.

### Requirement 17: Measured run duration and cost (REQ-SIMULATION-LIFECYCLE-17, P1)

**User Story:** As an operator, I want each run's measured duration and estimated cost recorded, so that budgets are based on numbers, not guesses.

#### Acceptance Criteria

1. WHEN a run reaches a terminal status, THE Run_Finalizer or Failure_Handler SHALL record `measurements.wallClockSeconds` from the ECS task `startedAt` and `stoppedAt` times and `measurements.queueSeconds` from run creation to task start.
2. WHEN a run reaches a terminal status, THE Run_Finalizer or Failure_Handler SHALL record `measurements.estimatedCostUsd` as task vCPU × hours × Fargate ARM64 vCPU price plus task GB × hours × Fargate ARM64 GB price, using prices read from the Limits_Parameters and labeled as an estimate.
3. THE Sumo_Runner SHALL record in the result manifest the wall-clock seconds spent in patch application, rerouting, SUMO execution and output upload.
4. THE Simulation_Service SHALL emit `wallClockSeconds` and `estimatedCostUsd` as CloudWatch embedded metric format values with dimension `environment` and no user identifier.
5. WHEN the Zona Río fixture run completes in the dev environment, THE measured `wallClockSeconds` and `estimatedCostUsd` SHALL be recorded in `services/simulation/MEASUREMENTS.md` with the date, Pinned_Sumo_Version and task size.

### Requirement 18: Role-based run authorization (REQ-SIMULATION-LIFECYCLE-18, P0)

**User Story:** As an Admin, I want every run endpoint to enforce the D-06 role and project membership rules on the server, so that each role can do exactly what the Permission_Matrix allows and nothing more.

#### Acceptance Criteria

1. THE Run_Api SHALL read Caller_Role only from the `cognito:groups` claim of the validated token and SHALL ignore any role, group, permission or `createdBy` value in request headers, path, query or body.
2. IF the validated token carries no `cognito:groups` value, more than one value, or a value outside the four D-06 role values, THEN THE Run_Api SHALL respond HTTP 403 with code `FORBIDDEN` and write nothing.
3. THE Run_Api SHALL decide every run endpoint access by calling the Authorize_Function with the Caller_Role, the required permission, `isProjectMember` from the Project_Membership item read at request time, and the Run_Creator_Flag.
4. THE Run_Api SHALL check that the project is a Visible_Project before evaluating the permission, so that a caller outside the project receives the HTTP 404 `NOT_FOUND` of Requirement 7 criterion 1 or Requirement 14 criterion 2 and never HTTP 403.
5. IF the project is a Visible_Project and the Authorize_Function denies the required permission, THEN THE Run_Api SHALL respond HTTP 403 with code `FORBIDDEN` and write no `Run` item, Idempotency_Record, S3 object, Step Functions execution, ECS stop request or status change.
6. WHEN `POST /runs` is received, THE Run_Api SHALL require `run.create`, which the Permission_Matrix grants to Admin, Scenario Admin and Scenario Runner.
7. THE Run_Api SHALL evaluate the authorization checks of criteria 1 to 6 before the Idempotency_Record lookup and before the admission limits of Requirement 7, so that an idempotent retry from a caller who lost `run.create` or project membership is rejected.
8. WHEN `POST /runs/{runId}/cancel` is received, THE Run_Api SHALL require `run.cancel`, which the Permission_Matrix grants to Admin for every run and to Scenario Admin for every run in a Visible_Project.
9. IF Caller_Role is Scenario Runner and the run `createdBy` differs from the Caller_Subject, THEN THE Run_Api SHALL respond to `POST /runs/{runId}/cancel` with HTTP 403 and code `FORBIDDEN` and leave the run, its Step Functions execution and its ECS task unchanged.
10. WHEN `GET /runs/{runId}` is received, THE Run_Api SHALL grant access when the Authorize_Function grants either `run.viewLive` or `run.replay`.
11. WHEN `GET /runs/{runId}/results` is received, THE Run_Api SHALL require `run.replay`, which the Permission_Matrix grants to all four roles.
12. WHEN `GET /scenarios/{scenarioId}/runs` is received, THE Run_Api SHALL require `project.view`.
13. THE Run_Api SHALL treat `createdBy` as an audit field only, so that a run creator whose Project_Membership was removed receives HTTP 404 `NOT_FOUND` on every endpoint of that run.
14. WHEN the Run_Api denies a request with HTTP 403 or HTTP 404, THE Run_Api SHALL log `requestId`, `correlationId`, Caller_Role, the required permission, the endpoint and the HTTP status, and SHALL log no token or Caller_Subject.
15. FOR ALL combinations of Caller_Role (four roles plus missing or invalid), Project_Membership (member or non-member), Run_Creator_Flag (true or false), endpoint (the five Run_Api endpoints) and run status, THE Run_Api SHALL respond HTTP 404, HTTP 403 or the allowed response exactly as a reference model built from the Permission_Matrix predicts (model-based property test against DynamoDB Local and a Step Functions stub, minimum 100 generated cases).
16. THE Simulation_Service SHALL record in the Request_Register the Run_Api permission `dynamodb:GetItem` on the Project_Membership items and the API Gateway authorizer configuration that passes `cognito:groups` and `sub` to the Run_Api.

## Assumptions and open decisions

- **A-01 Infrastructure through requests only.** This spec writes no file under `infrastructure/cdk/**`. The state machine definition, routes, roles and event rules listed in Requirement 2 criteria 1, 2 and 9 are implemented by `infra-agent` from Request_Register rows. Until they merge, Lifecycle_Handlers are tested with Step Functions Local or stubs.
- **A-02 Scenario version ready status.** The task brief names the admissible status as `VALIDATED` or `READY`; the `ScenarioVersion` contract field list includes `status` but this spec did not find its enum values. This spec uses `READY`. If `data-contracts` names it `VALIDATED`, the Admission_Checker uses that value. Confirm with `contracts-agent`.
- **A-03 Contract additions needed.** The `Run` and `ResultManifest` Contracts are Strict_Objects and do not yet contain `routability`, teleport count, vehicle counts, stage timings, `measurements`, or a `CreateRunRequest` with optional `seed`, `durationSeconds` and `telemetry`. `contracts-agent` must add them, plus the constants `DEFAULT_RUN_SEED`, `DEFAULT_RUN_DURATION_SECONDS` and `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, before implementation.
- **A-04 Proposed defaults.** `DEFAULT_RUN_SEED` 42, `DEFAULT_RUN_DURATION_SECONDS` 3,600, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` 1. These are hypotheses until the Zona Río run is measured; trajectory volume at 1 second may force a larger interval.
- **A-05 Python publisher.** `services/realtime` is TypeScript. The Sumo_Runner needs a Python Run_Event_Publisher with the same topic and envelope. This spec assumes `realtime-mqtt` provides the topic-name function and a Python adapter contract; otherwise the Sumo_Runner publishes through a thin Lambda, which adds latency.
- **A-06 Sequence scheme.** Proposed: `sequence` = stage ordinal (`CREATED` 0 to `FINALIZING` 5, terminal 6) × 1,000,000 + a per-stage counter. This needs no shared counter between Lambda and container. Record the final scheme in the design.
- **A-07 Metric definitions.** The formulas in Requirement 11 are this spec's reading of D-02 over SUMO `tripinfo`/`summary`. `scenario-comparison` and `ai-evaluation-agent` consume them unchanged; confirm before Wave 4.
- **A-08 Two patch set implementations.** `packages/scenario-engine` validates the patch set in TypeScript and the Patch_Applier applies it in Python on SUMO files. A shared fixture set from `packages/contracts` must cover both.
- **A-09 Concurrency limit is environment-wide.** `maxConcurrentRuns` counts runs across all users in the environment, matching the run-start Lambda reserved concurrency in `infrastructure-security`.
- **A-10 Membership item location.** This spec assumes Project_Membership items live in the Projects_Table as written by `geospatial-persistence`. Confirm the table and key names before implementation.
- **A-11 Contract support for D-06.** This spec assumes `packages/contracts` provides the Permission_Matrix, the Authorize_Function, a `FORBIDDEN` entry in the error table (HTTP 403, not retryable), and a `createdBy` field on the `Run` contract. `contracts-agent` must add any that are missing.
- **A-12 Daily limit applies to every role.** `maxRunsPerUserPerDay` counts runs per Caller_Subject across all projects, including Admin runs. Confirm whether Admin is exempt.
- **A-13 Contract fields for D-14 requested from `data-contracts`.** Requirement 3 criteria 15 to 20 and Requirement 12 criteria 7 and 8 need: `routability.byVehicleClass` on the `ResultManifest` (a map from Vehicle_Class to `requestedTrips`, `routedTrips` and `unroutableTrips`); `vehicleType` on `TrajectoryChunk` vehicles as an open bounded string (`^[a-z][a-z0-9_]{0,31}$`), with the known values in `RENDERED_VEHICLE_TYPES` (data-contracts Requirement 12 criteria 7 to 9, A-24); the Sumo_Runner still emits only known values; the `vtypes` and `routes` artifact roles on the `DemandRevisionManifest`; and a transit bus vType length constant (proposed `TRANSIT_BUS_LENGTH_METERS` 12.0) shared with `3d-playback`. If any is missing, `contracts-agent` adds it before the dependent `containers/sumo-runner` and `services/simulation` code merges.
- **A-14 Amended after design (2026-10-31): Idempotency-Key length (SL-3).** Requirement 1 criterion 2 now requires an `Idempotency-Key` of 16 to 128 characters of `[A-Za-z0-9_-]`, replacing the earlier 8 to 128.
- **A-15 Amended after design (2026-10-31): buses from base and scenario transit routes (SL-5, G8).** Buses come only from the flows of the Effective_Transit_Route_Set: the Base_Transit_Routes in the network revision `roads.geojson` `transitRoutes` foreign member (written by `geospatial-persistence`), after the patch set's `UPSERT_TRANSIT_ROUTE` replacements and additions and `REMOVE_TRANSIT_ROUTE` removals. Changed: Glossary (Vehicle_Class note, new Base_Transit_Route, Effective_Transit_Route_Set and Network_Manifest entries), Requirement 3 criteria 9 and 17; added Requirement 3 criteria 21 to 25. Criterion 21 adds `roads.geojson` to the Run_Input_Manifest so its checksum is verified like every other input. Criterion 23 treats an absent `transitRoutes` member as zero base routes; confirm with `geo-agent` that every network revision writes the member, and the absent case then never occurs in practice.

## Risks

- **R-01 Patch application drift.** The editor preview (`applyPatchSet` in TypeScript) and the Patch_Applier (netconvert in Python) can disagree on edge direction or IDs. Mitigation: shared fixtures and `candidate-id-map.json` checked in tests.
- **R-02 netconvert renames IDs.** Rebuilding a network can rename or split edges and junctions, breaking stable IDs and trajectory joins. Mitigation: Requirement 3 criterion 6 and a test that compares ID sets before and after.
- **R-03 Unroutable trips bias candidates.** A direction change can disconnect trips, making a candidate look faster because fewer vehicles run. Mitigation: routability counts in every manifest and the `maxUnroutableFraction` failure; `scenario-comparison` must disclose differing counts.
- **R-04 SUMO nondeterminism across builds.** A different SUMO build or thread count changes results. Mitigation: Pinned_Sumo_Version, `--threads 1`, version check at start and the repeat-run checksum test.
- **R-05 Trajectory volume.** Zona Río at 1-second sampling may produce large chunk sets and slow finalization when every chunk is validated. Mitigation: measure on the fixture and adjust A-04 before Wave 4.
- **R-06 Infrastructure queue.** Every permission waits for an `infra-agent` PR on the serialized `infrastructure/cdk/**` path. Mitigation: file all Request_Register rows in the first PR of this spec.
- **R-07 Fargate ARM64 SUMO image.** Official SUMO packages for ARM64 may lag releases, forcing a source build and long image builds. Mitigation: pin a version available for ARM64 and cache the base image.
- **R-08 Stale role in tokens.** A role change takes effect only at the next token refresh, up to 1 hour. Mitigation: membership is read per request (Requirement 18 criterion 3), so removal from a project takes effect at once; role downgrades wait for the token lifetime.
