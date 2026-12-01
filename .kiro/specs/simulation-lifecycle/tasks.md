# Implementation Plan: simulation-lifecycle

> **Owner:** `simulation-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `simulation-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`simulation-lifecycle` is built in two parts fixed by `design.md`: the TypeScript Lambdas of `@simtj/simulation` (`services/simulation/`) and the Python uv member `simtj_runner` (`containers/sumo-runner/`) that runs the real netconvert, duarouter and SUMO from the pinned `eclipse-sumo` wheel. Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest change (the `containers/sumo-runner` uv member, SR-11) and the two package skeletons, with prerequisite tests that fail while a required `data-contracts` addition (X-01, A-03, A-11, A-13) is missing, and the DynamoDB Local harness.
2. Build the shared pure cores in both languages: the Transition_Function with the shared `fixtures/transition-cases.json`, the event sequence, the event builders, the exit-code mapping, safe errors and the closed-field loggers.
3. Build the Run_Api: ports and adapters, item builders that set `ProjectItemsPK`, the request pipeline and `decideAccess`, the Limits cache with the Fallback_Flag, the Admission_Checker, the Run_Input_Manifest builder, idempotency, and the `run-create` transaction (Run, Idempotency_Record, both counters and the project-not-deleting `ConditionCheck`). Then `run-read`.
4. Build the Lifecycle_Handlers: `run-validator` with the SL-4 `Choice` output, the `run-finalizer` with `verifyRunOutputs` and measurements, the `run-failure-handler`, the `run-reconciler` and `run-cancel`, then the cross-handler properties.
5. Build the `simtj_runner` pure modules: plain network, direction operations per the 2d-editor G-11 mapping, signals, base and effective transit routes with stops, the candidate ID map, demand checks and routability, the `.sumocfg` with vTypes before routes, D-02 metrics, projection and trajectories, and the result manifest.
6. Build the Patch_Applier and the pipeline with the real netconvert and SUMO, then the TraCI engine and Fake_Engine, the ordered uploader (manifest last) and Local_Runner_Mode, ending with the cross-language G3 test.
7. Build the ARM64 image with the SUMO pin check and the container test, record `MEASUREMENTS.md`, and close with the gate G3 checkpoint.

**Handler checklist.** Every task that adds a Lambda handler applies these steps, and the task text does not repeat them:

- Export the handler from `src/handlers/<componentId>.ts` (`run-create`, `run-read`, `run-cancel`, `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler`). Domain logic lives in `src/api/`, `src/lifecycle/` or `src/finalize/` and depends only on the interfaces in `src/ports/`.
- Write `Run` and Idempotency_Record items only through the builders in `src/store/items.ts`, and change `status` only through `lifecycle/transition.ts`. Parse every stored item and every S3 document read with `parseContract`.
- Return errors only through `errors/safe-error.ts` (`toSafeEnvelope`, `retryable` from `ERROR_CODE_TABLE`, messages from the fixed `MESSAGES` table). Log only through `log.ts`. Publish only through `lifecycle/events.ts` `publishSafely`.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code, and, where they apply, missing field, wrong network revision, duplicate idempotency key, unauthorized caller, malformed payload and timeout. Write one fixture-based handler test with `APIGatewayProxyEventV2` or state-input fixtures against the in-memory ports.
- Verify: `pnpm --filter @simtj/simulation test`, `pnpm --filter @simtj/simulation typecheck` and `pnpm --filter @simtj/simulation lint` exit 0.

**Property tests.** All 36 Correctness Properties are required, never optional (`testing.md`). Each property has its own sub-task, in the language the design names: Properties 2, 3, 8, 9, 10, 11, 12, 17, 19, 20, 21, 22, 23, 24, 26, 27, 28, 35 and 36 run in Python with Hypothesis under pytest (`simtj_runner`); Properties 1, 4, 5, 6, 7, 13, 14, 18, 25, 29, 30, 31, 32 and 33 run in TypeScript with fast-check under Vitest (`services/simulation`). Properties 15, 16 and 34 state one rule over a TypeScript and a Python implementation, so their sub-task holds one fast-check test and one Hypothesis test with the same property tag, one test per implementation. TypeScript tests sit in `describe('Feature: simulation-lifecycle')` with the title `property <n>: <title> (Validates: Requirements X.Y)`. Python tests are named `test_property_<n>_<slug>`, and their docstrings start `Feature: simulation-lifecycle, Property <n>: <title>` and contain `Validates: Requirements X.Y`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`) and the root `conftest.py` `ci` profile (`derandomize=True`, `database=None`). No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. Properties marked (SUMO) run the real tools from the pinned `eclipse-sumo` wheel under `@pytest.mark.sumo`. When they are slow, their generators narrow (fewer operations per patch set, smaller target pools), never the budget. Properties marked (DDB) run against DynamoDB Local with a Step Functions stub. A shrunk counterexample becomes a committed example test once fixed.

**Path ownership.** `simulation-agent` edits only `services/simulation/**` and `containers/sumo-runner/**`. Task 1.1 changes root workspace manifests owned by `infra-agent` (`repo-scaffold`). It is a shared-file task under the serialized-merge rule and needs `infra-agent` coordination before the commit lands. Contract additions (X-01, SR-12) are made by `contracts-agent` in `packages/contracts`; this spec never edits them and only consumes them after they merge. The `validatePatchSet` rules of X-08 (`SET_SIGNAL_PHASE` on a direction-changed junction) and X-14 (lone `TWO_WAY` whose `-E` ID belongs to a non-twin edge) are accepted in 2d-editor requirements 10.10–10.12 for `packages/scenario-engine`; the runner enforces both defensively with exit `3` regardless. `fixtures/zona-rio/` belongs to `geo-agent` and is read only. Run fixtures this spec needs live under `services/simulation/fixtures/` and `containers/sumo-runner/fixtures/`.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. Infrastructure needs go to `infra-agent` as the rows of request IR-012 in the Request_Register (`infrastructure/cdk/REQUESTS.md`), filed as one batch before task 7 starts (R-06): SR-01 (run state machine amendments: `Choice` after `RunValidator`, task `ResultSelector`, `States.TaskFailed` catch to `RunFinalizer`, the 6.1 and 6.2 retry policy, `Comment` tags), SR-02 (`run-create` `s3:DeleteObject` and `iot:Publish`), SR-03 (`run-failure-handler` `ecs:StopTask`), SR-04 (`run-cancel` `iot:Publish`), SR-05 (Fargate ARM64 price parameters), SR-06 (`runTaskTimeoutSeconds` mirror), SR-07 (task definition `stopTimeout`, environment, commands, ephemeral storage), SR-08 (Lambda environment), SR-09 (CI `linux/arm64` image build with `scripts/test-image.sh`, the `amazon/dynamodb-local` service container, the `sumo` marker job), SR-10 (JWT authorizer claims), SR-11 (root manifests, task 1.1), SR-13 (`dynamodb:ConditionCheckItem` on the Projects_Table) and SR-14 (Simulations_Table `ProjectItemsIndex` projecting `status`). SR-12 goes to `contracts-agent`. Requirement criteria 2.1, 2.2, 2.9, 6.1, 6.2 and 18.16 are satisfied by these rows, not by code in this plan. A task that depends on a row names it; the code and its tests land against in-memory ports, DynamoDB Local and stubs regardless, and only the dev wiring waits for IR-012.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [ ] 1. Shared root manifests, package skeletons and prerequisites
  - [x] 1.1 Add `containers/sumo-runner` as a uv workspace member and the missing catalog entries (SR-11, shared-file task, `infra-agent` coordination)
    - One commit to the root `pyproject.toml`: the member path in `[tool.uv.workspace] members`, `simtj-sumo-runner = { workspace = true }` in `[tool.uv.sources]`, the `containers/sumo-runner/src` entry in pytest `testpaths`, and the `sumo` and `ddb` markers. Root `conftest.py`: `deadline=None` in both Hypothesis profiles (synthetic-demand X-07). Run `uv lock` and commit `uv.lock`.
    - `pnpm-workspace.yaml` `catalog` block: add `@aws-sdk/client-ecs` and any client from the design package layout not already present, each one exact version with no range operator.
    - These files are owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/simulation-lifecycle-<task>`).
    - Verify: `uv sync --locked`, `uv run netconvert --version` and `pnpm install --frozen-lockfile` exit 0.
    - _Requirements: 16.1, 16.5; design SR-11, SL-1_

  - [x] 1.2 Configure the `@simtj/simulation` skeleton and the TypeScript contract prerequisite test
    - `services/simulation/package.json` (private): dependencies `@simtj/contracts`, `@simtj/scenario-engine`, `@simtj/geospatial`, `@simtj/realtime`, `ulid` and the AWS SDK v3 clients (DynamoDB, S3, presigner, SFN, ECS, SSM), all `catalog:`; dev dependencies `fast-check`, `aws-sdk-client-mock`, `esbuild`; scripts `build`, `test: vitest run`, `test:ddb: vitest run --config vitest.ddb.config.ts`, `typecheck`, `lint`.
    - `src/ports/` with the `Db`, `ObjectStore`, `Sfn`, `Ecs`, `Ssm`, `Clock`, `IdSource`, `Logger`, `Metrics` and `EventPublisherPort` interfaces of the design package layout. `Db` has no scan method.
    - `test/contract-prerequisites.test.ts`: imports every Contract, constant, code and function this spec needs from `@simtj/contracts` (`CreateRunRequest` with `telemetry`, `Run` with `createdBy`, `measurements`, `resultManifestChecksum`, `cancelRequestedAt`; `ResultManifest` with `sumoConfigChecksum`, `routability.byVehicleClass`, `teleportCount`, `vehicleCounts`, `stageTimings`, `candidateIdMapKey`; `RunInputManifest`, `CandidateIdMap`, `UnroutableTrips`, `RunnerFailureReport`, `RunResultsView`, `runOutputKey`, `DEFAULT_RUN_SEED`, `DEFAULT_RUN_DURATION_SECONDS`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `TRANSIT_BUS_LENGTH_METERS`, `RUN_STATUS_RANK`, `RUN_TRANSITIONS`, `PERMISSION_MATRIX`, `authorize`, `FORBIDDEN`, `computeRunFingerprint`, `checkVersionMatchesPatchSet`, `projectItemsPartitionValue`, `isProjectDeleting`) and fails naming each missing one with its gap ID (X-01, A-03, A-11, A-13). This test must pass before task 2 starts.
    - _Requirements: 1.1, 8.1, 18.3; design X-01, SR-12_

  - [x] 1.3 Create the `simtj_runner` skeleton, the Python prerequisite test and the `sumo` marker
    - `containers/sumo-runner/pyproject.toml`: distribution `simtj-sumo-runner`, `src/` layout, `uv_build` backend, dependencies `simtj-contracts`, `simtj-geoprep`, `simtj-demand` and the realtime Python publisher distribution (workspace, X-09), `eclipse-sumo`, `sumolib` and `traci` at the SUMO pin, `boto3`, `pyproj`, each pinned exactly.
    - `src/simtj_runner/__init__.py` and `ports.py` with the `BlobStore`, `RunStatusStore`, `EventSink`, `Engine` and `Clock` protocols.
    - `containers/sumo-runner/conftest.py`: a session fixture used by every `@pytest.mark.sumo` test that runs `shutil.which` for `sumo`, `netconvert` and `duarouter` and calls `pytest.fail("SUMO binary missing: <name>")` when one is absent. A unit test runs the fixture with an empty `PATH` and asserts the failure message (16.5).
    - `test_contract_prerequisites.py`: imports the Pydantic mirrors of the 1.2 list from `simtj_contracts`, plus `simtj_geoprep.roads_model.BaseTransitRoute` and `simtj_demand.routability.check_route_file`, and fails naming each missing one with its gap ID.
    - Verify: `uv run pytest containers/sumo-runner` and `uv run ruff check .` exit 0.
    - _Requirements: 13.6, 16.5; design X-01, X-07, X-09_

  - [x] 1.4 Add the DynamoDB Local harness and the `Db` adapters
    - `services/simulation/test/local/compose.yaml` with `amazon/dynamodb-local` pinned by digest, and `tables.ts` creating the Simulations_Table (`PK`/`SK`, `GSI1`, `ProjectItemsIndex` projecting `status`) and the Projects_Table key schema of the design. `vitest.ddb.config.ts` runs only `*.ddb.test.ts`, reads `DYNAMODB_LOCAL_ENDPOINT`, and fails with `"DynamoDB Local endpoint missing"` when it is unset or unreachable, never skips.
    - `src/adapters/memory/db.ts` and `src/adapters/aws/db.ts`: `GetItem`, `UpdateItem`, `TransactWriteItems` with `CancellationReasons`, `Query` and conditional `PutItem`, with `ReturnValuesOnConditionCheckFailure: ALL_OLD`. The memory adapter has the same conditional semantics.
    - Python: a `ddb` pytest fixture in `containers/sumo-runner/conftest.py` that creates the same tables through boto3 at the same endpoint and fails the same way.
    - Run with `docker compose -f services/simulation/test/local/compose.yaml up -d --wait`, `pnpm --filter @simtj/simulation test:ddb`, `uv run pytest containers/sumo-runner -m ddb`, then `docker compose -f services/simulation/test/local/compose.yaml down`. The CI service container is SR-09.
    - _Requirements: 1.8, 6.7, 7.8, 18.15; design "Testing Strategy" layers_

- [x] 2. Transition_Function in TypeScript and Python
  - [x] 2.1 Write the shared transition cases and implement `lifecycle/transition.ts`
    - `services/simulation/fixtures/transition-cases.json`: `{ stored, request, expectedPlanOrReason, expectedClassification }` cases covering every pair in `RUN_TRANSITIONS`, pairs outside it, `set` fields allowed and refused per target status (`resultManifestS3Key` and `runFingerprint` only with `SUCCEEDED`, `failure` only with `FAILED`), and both condition-failure classifications.
    - `planTransition` (pure, sets `updatedAt`, `decrementActive` iff `to` is terminal), `classifyConditionFailure`, and `transition` over the `Db` port: one conditional `UpdateItem` for a non-terminal target, a `TransactWriteItems` with `ADD activeRuns :minusOne` on `LIMITS`/`ACTIVE_RUNS` for a terminal one. Add the `RUN#<runId>`/`META` and `ACTIVE_RUNS` key helpers to `src/store/items.ts`.
    - `APPLIED` publishes one `run.stage` event plus `run.completed` for a terminal target through the 3.1 builders; `ALREADY_APPLIED` publishes nothing; `REJECTED` logs `runId`, both statuses and `correlationId` and leaves the item unchanged. `failure.message` passes `sanitizeFailureMessage` of 4.4. The dependency graph schedules 3.1 and 4.4 first.
    - _Requirements: 4.1, 4.3, 6.6, 8.1, 8.2, 8.3, 8.4, 8.7_

  - [x] 2.2 Write unit tests for the TypeScript Transition_Function
    - Every case of `transition-cases.json` through `planTransition` and `classifyConditionFailure`; a terminal transition decrements `ACTIVE_RUNS` once; a repeat of an applied transition writes nothing and publishes nothing; a rejected transition logs the closed fields only; a failure message with a stack trace and an ARN is stored sanitized.
    - _Requirements: 8.2, 8.3, 8.4, 8.7_

  - [x] 2.3 Write property test for TypeScript transition sequences
    - **Property 7: Transition sequences stay on the contract table (TypeScript, DDB)**
    - **Validates: Requirements 4.1, 4.3, 8.1, 8.2, 8.3, 8.4, 8.5**
    - File `src/lifecycle/transition.ddb.test.ts`, against DynamoDB Local with a recording `EventPublisherPort`.

  - [x] 2.4 Implement the Python Transition_Function `transition.py`
    - `plan_transition`, `classify_condition_failure` and `transition` in snake_case, with the same expressions over boto3 `update_item` and `transact_write_items`. Add the DynamoDB `RunStatusStore` to `adapters/aws.py`. Events go through the 3.2 builders.
    - Example tests read `services/simulation/fixtures/transition-cases.json` and assert the same results as the TypeScript functions (A-08 parity).
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 9.6_

  - [x] 2.5 Write property test for Python transition sequences
    - **Property 8: Transition sequences stay on the contract table (Python, DDB)**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**
    - Marked `ddb`; the fixture-parity half reads `transition-cases.json`.

- [x] 3. Event sequence and event builders
  - [x] 3.1 Implement `lifecycle/sequence.ts` and `lifecycle/events.ts`
    - `SEQUENCE_STAGE_STRIDE`, `LIFECYCLE_RANK` from `RUN_STATUS_RANK`, `eventSequence(stage, counter)`, `STAGE_OWNER`; `eventId` = `ev-` + the first 32 hex characters of SHA-256(`runId:sequence`), fitted to `ID_PATTERNS`.
    - Stage and completed builders taking only typed values, validated with `parseContract('RunEvent')` and measured against `MAX_MQTT_PAYLOAD_BYTES`; `resultManifestS3Key` only for `SUCCEEDED`, `failureCategory` only for `FAILED`. `publishSafely(event)` calls the Run_Event_Publisher with `{ env, projectId }`, logs a `{ ok: false }` result with `runId` and `correlationId`, and never changes status. A retry reuses the event object.
    - _Requirements: 4.1, 4.3, 4.4, 4.5, 4.6, 4.7, 15.2_

  - [x] 3.2 Implement `sequence.py` and `events.py`
    - `event_sequence`, `StageCounter` (stops publishing and logs `SEQUENCE_EXHAUSTED` at the stride), the same builders with `parse_contract("RunEvent")` and the byte bound, `run.warning`, `run.progress` and `run.telemetry` builders, and `publish_safely` over the `EventSink` port.
    - `ProgressThrottle.maybe_emit(sim_time, now)`: `progressPercent` = `floor(simTime / durationSeconds × 100)`, at most one event per 5 wall seconds, exactly one event at 100 at the end. A telemetry throttle: at most one sample per 2 wall seconds and at most `MAX_TELEMETRY_VEHICLES` vehicles.
    - _Requirements: 4.2, 4.4, 4.5, 4.6, 4.7, 4.8_

  - [x] 3.3 Write property test for event sequences
    - **Property 15: Event sequences increase across both publishers**
    - **Validates: Requirements 4.4**
    - One fast-check test over `eventSequence` and one Hypothesis test over `event_sequence`, same tag.

  - [x] 3.4 Write property test for published events
    - **Property 16: Published events are valid, bounded and clean**
    - **Validates: Requirements 4.3, 4.5, 4.6**
    - One fast-check test over the TS builders and one Hypothesis test over the Python builders, same tag.

  - [x] 3.5 Write property test for progress and telemetry throttling
    - **Property 17: Progress and telemetry are throttled**
    - **Validates: Requirements 4.2, 4.8**

- [x] 4. Exit codes, safe errors and logging
  - [x] 4.1 Implement the exit-code mapping in both languages
    - `finalize/exit-codes.ts`: `mapExitCode` (`0` OK, `2` `INPUT_MISSING`, `3` `VALIDATION_FAILED`, `4` `SUMO_ERROR`, `5` `TIMEOUT`, `6` and `null` `INFRASTRUCTURE_ERROR`, any other integer `SUMO_ERROR`) with the default `code` per category from the design table, and `readTaskStop` for `$.task` and `$.taskFailure.Cause` (defensive parse, `null` fields on any parse failure, R-12).
    - `exit_codes.py`: the `RunnerExit` enum and `messages.py` with the runner message templates keyed by `detailCode` (both `TRANSIT_UNROUTABLE` templates, `BASE_ROUTE_INVALID`, `BASE_ROUTE_DUPLICATE`), placeholders accepting only `ID_PATTERNS`/`SumoId` values and integer counts.
    - _Requirements: 2.4, 3.9, 3.24, 5.2, 8.7_

  - [x] 4.2 Write unit tests for `readTaskStop` and the runner templates
    - A `$.task` stop, a `States.TaskFailed` `Cause` with a container exit code, a `Cause` with no container (`CannotPullContainerError`) giving `null`, and a malformed `Cause` giving `null`. Each template renders its documented text; a placeholder value with a path is refused.
    - _Requirements: 3.9, 3.24, 5.2_

  - [x] 4.3 Write property test for the exit-code mapping
    - **Property 18: Exit codes map to exactly one failure category**
    - **Validates: Requirements 5.2, 2.4**

  - [x] 4.4 Implement `errors/safe-error.ts`, `log.ts` and `logging.py`
    - `SimulationError(code, messageKey, fieldErrors?)`, the fixed `MESSAGES` table, `toSafeEnvelope(err, correlationId)` (unknown values → `INTERNAL_ERROR` `"Internal error."`, `retryable` from `ERROR_CODE_TABLE`), and `sanitizeFailureMessage` (truncate to `MAX_MESSAGE_LENGTH`, drop stack frames, file paths, ARNs, 12-digit account IDs and bucket names).
    - TS and Python loggers accepting only `requestId`, `projectId`, `scenarioVersionId`, `runId`, `correlationId`, `status`, `fromStatus`, `toStatus`, `durationMs`, `count`, `failureCategory`, `outcome`, `routeKey`, `role`, `permission`, `httpStatus`, `step`, and rejecting any other key. A helper for tool stderr keeps the last 20 lines with paths reduced to base names, for the task log only.
    - _Requirements: 8.7, 15.4, 15.5, 15.6_

  - [x] 4.5 Write property test for error envelopes
    - **Property 13: Error envelopes never leak internals**
    - **Validates: Requirements 8.7, 15.4, 15.6**

  - [x] 4.6 Write property test for log records
    - **Property 34: Log records hold only allowed fields**
    - **Validates: Requirements 15.5**
    - One fast-check test over `log.ts` and one Hypothesis test over `logging.py`, same tag.

- [x] 5. Checkpoint: shared cores
  - Run `pnpm --filter @simtj/simulation test`, `pnpm --filter @simtj/simulation test:ddb`, `uv run pytest containers/sumo-runner` (with the `ddb` marker against DynamoDB Local), `pnpm lint`, `pnpm typecheck` and `uv run ruff check .`. Ensure all pass, and ask the user if questions arise.

- [x] 6. Run_Api core: adapters, items, pipeline and limits
  - [x] 6.1 Implement the remaining adapters
    - `adapters/aws/` and `adapters/memory/` for `ObjectStore` (conditional PUT with `If-None-Match: *` and `correlation-id` metadata, GET, DELETE, presign GET), `Sfn` (`StartExecution`, `StopExecution`, treating `ExecutionAlreadyExists` as success), `Ecs` (`StopTask`), `Ssm` (`GetParameter`), `Metrics` (EMF line writer), `Clock` and `IdSource` (ULID). The memory adapters record a write log used by Properties 1, 6 and 14.
    - _Requirements: 1.4, 1.9, 6.4, 7.10, 13.5_

  - [x] 6.2 Implement the item builders in `store/items.ts`
    - `buildRunItem` and `buildIdempotencyRecord` set `ProjectItemsPK = projectItemsPartitionValue(projectId)`, `GSI1PK`/`GSI1SK` on the run and the 24-hour `expiresAt` on the record; the `ACTIVE_RUNS` and `USER#<sub>`/`RUNDAY#<date>` counter builders carry no `ProjectItemsPK`. `status` stays a top-level attribute.
    - Unit tests: one per builder for `ProjectItemsPK` presence or absence (geo X-16); a `Run` item at every contract maximum serializes below 400 KB (8.8); a DynamoDB Local test finds a `Run` item through a `ProjectItemsIndex` query with `status` projected (geo X-18).
    - _Requirements: 1.5, 1.13, 8.8; design Data Models_

  - [x] 6.3 Implement `api/http.ts` and `api/authz.ts`
    - Pipeline steps 1 to 6 of the design: `correlationId` from `X-Correlation-Id` or a new UUID v4; Caller from `requestContext.authorizer.jwt.claims` only, exactly one role in `ROLES`, else 403; `Idempotency-Key` of 16 to 128 characters of `[A-Za-z0-9_-]` and `parseContract('CreateRunRequest')` with `fieldErrors`; project resolution with `isProjectDeleting` treated as absent; visibility through the `MEMBER#<sub>` item read at request time; `authorize` with the endpoint's permission.
    - Pure `decideAccess` and `ENDPOINT_PERMISSIONS`; one `"Not found."` message for steps 4 and 5; denial log lines with `requestId`, `correlationId`, role, permission, route key and status, and no token or `sub`.
    - _Requirements: 1.2, 1.3, 15.1, 18.1, 18.2, 18.3, 18.4, 18.5, 18.10, 18.13, 18.14_

  - [x] 6.4 Write unit tests for the pipeline and `decideAccess`
    - 15-, 16-, 128- and 129-character keys; a missing key; a body with `status`, `createdBy` or `runId`; a role in a header ignored; no groups, two groups and an unknown group each 403 with nothing written; a non-member and a deleting project each 404 with the same message; the denial log record holds no token or `sub` (18.14).
    - _Requirements: 1.2, 1.3, 18.1, 18.2, 18.4, 18.14_

  - [x] 6.5 Implement `api/limits.ts`
    - `LimitsCache` over the `Ssm` port and injected clock with a 60-second TTL for Limits_Parameters (`maxConcurrentRuns`, `maxRunsPerUserPerDay`, `maxRunDurationSeconds`, `maxStudyAreaKm2`, `maxUnroutableFraction`, `runTaskTimeoutSeconds`, the two price parameters of SR-05) and the Fallback_Flag. A refresh failure returns an error, never a default. Unit tests: Fallback_Flag `precomputed` gives the 503 message of 7.9; an SSM failure gives 503 `SERVICE_UNAVAILABLE`.
    - _Requirements: 2.6, 7.9, 7.10; design SR-05, SR-06_

  - [x] 6.6 Write property test for limits staleness
    - **Property 33: Limits are never more than 60 seconds stale**
    - **Validates: Requirements 7.10**

- [x] 7. `POST /runs`
  - [x] 7.1 Implement `api/admission.ts`
    - `decideAdmission(facts)` (pure) in the documented order: scenario and version exist in the project and belong together (404), version `READY` (409 `VALIDATION_ERROR` naming the status, A-02), demand `READY` and matching `networkRevisionId` (409 `NETWORK_REVISION_MISMATCH`), duration in [`MIN_RUN_DURATION_SECONDS`, min(`MAX_RUN_DURATION_SECONDS`, `maxRunDurationSeconds`)] (400 at `/durationSeconds`), study area within `maxStudyAreaKm2` (409). `studyAreaKm2` is the `@simtj/geospatial` function the Area_Service uses (X-12).
    - The reads of the design (version, scenario, area, demand pointer, demand and network manifests with their checksums compared to the pointers). One example test per rule with a concrete fixture.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7_

  - [x] 7.2 Write property test for admission rule order
    - **Property 29: Admission decisions follow the rule order**
    - **Validates: Requirements 7.2, 7.3, 7.4, 7.7**

  - [x] 7.3 Implement `api/run-input.ts`
    - `buildRunInputManifest` (pure) with exactly one artifact per role (`network`, `networkManifest`, `roads`, `patchSet`, `demandManifest`, `vtypes`, `routes`), checksums copied from the producers' records, the two manifests listed with the SHA-256 of the bytes read, `maxRuntimeSeconds` = `runTaskTimeoutSeconds` − 120, `maxUnroutableFraction`, `telemetry`, `outputPrefix` from the Key_Builder, `correlationId` and the `DEFAULT_RUN_SEED`/`DEFAULT_RUN_DURATION_SECONDS` defaults.
    - _Requirements: 1.12, 2.6, 3.15, 3.21_

  - [x] 7.4 Write property test for the Run_Input_Manifest
    - **Property 25: The Run_Input_Manifest copies its producers' checksums**
    - **Validates: Requirements 3.15, 3.21**

  - [x] 7.5 Implement `api/idempotency.ts`
    - `bodyHash` = `sha256:` + hex(SHA-256(JCS(parsed body))); the consistent-read lookup of `IDEMP#<sub>`/`RUNKEY#<key>` returning `REPLAY` (live record, equal hash), `CONFLICT` (different hash) or `NONE` (absent or expired). Unit tests: key order and whitespace do not change the hash; an expired record counts as absent.
    - _Requirements: 1.6, 1.7_

  - [x] 7.6 Implement `handlers/run-create.ts`
    - Steps 1 to 11 of the design: pipeline with `run.create` before the idempotency lookup and the limits (18.7); replay → 200 with the current `Run` (SL-10); conflict → 409; limits and Fallback_Flag; admission; `runId`; `run-input.json` PUT with `If-None-Match: *` and `correlation-id`; the five-item `TransactWriteItems` (Run, Idempotency_Record, `ACTIVE_RUNS`, day counter, `ConditionCheck` on `PROJECT#<projectId>`/`META` for exists and not deleting, SR-13); on cancellation delete the input object, then map `CancellationReasons` (index 1 → repeat lookup, 2 or 3 → 429, 4 → 404, else 503); `StartExecution` with name `runId` and the state input; start failure → `CREATED → FAILED` `INFRASTRUCTURE_ERROR` and 503; 202 with the parsed `Run`. `createdBy` comes from the token `sub` only.
    - _Requirements: 1.1, 1.4, 1.5, 1.6, 1.7, 1.9, 1.10, 1.11, 1.12, 1.13, 7.5, 7.6, 7.9, 7.10, 15.1, 15.2, 18.6, 18.7_

  - [x] 7.7 Write example tests for `run-create`
    - The design's `POST /runs` list: defaults applied (1.12); 202 body; execution name and input (1.9); start failure gives `FAILED` and 503 with the counter released (1.10); `createdBy` from the token when the body or a header carries another value (1.13); an idempotent retry from a caller who lost membership gets 404 (18.7); a caller without `run.create` gets 403 with an empty write log (18.5). On DynamoDB Local: `deleting = true` set between the access check and the transaction gives 404, no `Run`, no record, unchanged counters and the input object deleted (geo X-19).
    - _Requirements: 1.9, 1.10, 1.11, 1.12, 1.13, 18.5, 18.7_

  - [x] 7.8 Write property test for concurrent identical requests
    - **Property 1: Concurrent identical run requests create exactly one run (DDB)**
    - **Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11**

  - [x] 7.9 Write property test for concurrent admissions
    - **Property 6: Concurrent admissions never exceed the limits (DDB)**
    - **Validates: Requirements 7.5, 7.6, 7.8**

- [x] 8. `GET` routes
  - [x] 8.1 Implement `handlers/run-read.ts`
    - `GET /runs/{runId}`: `GetItem` then the pipeline with `run.viewLive` or `run.replay`, the item returned through `parseContract('Run')`; status never read from Step Functions, ECS or MQTT.
    - `GET /runs/{runId}/results`: `run.replay`; not `SUCCEEDED` → 409 naming the status and no URL; read `manifest.json`, compare its SHA-256 with `resultManifestChecksum`, parse it; presign `GET` with `expiresIn` 900 for the keys returned by the pure `presignableKeys(manifest, outputPrefix)`; respond `RunResultsView`.
    - `GET /scenarios/{scenarioId}/runs`: `project.view`; `Query GSI1` newest first, `Limit` 50, HMAC-signed base64url continuation token.
    - _Requirements: 8.6, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 18.10, 18.11, 18.12_

  - [x] 8.2 Write property test for presignable keys
    - **Property 30: Only listed keys under the prefix are presigned**
    - **Validates: Requirements 14.5**

  - [x] 8.3 Write example tests for `run-read`
    - A 3D Player reads a `FAILED` run (14.1); results of a `RUNNING` run give 409 and no URL (14.4); a manifest whose bytes do not match `resultManifestChecksum` gives 500 `INTERNAL_ERROR`; each URL expires after 900 s (14.3); the list returns runs from two creators newest first with a working continuation token and rejects a tampered token (14.6); a removed creator gets 404 (18.13).
    - _Requirements: 14.1, 14.3, 14.4, 14.6, 18.13_

- [x] 9. Checkpoint: Run_Api
  - Run `pnpm --filter @simtj/simulation test`, `pnpm --filter @simtj/simulation test:ddb`, `pnpm lint` and `pnpm typecheck`. Ensure all pass, and ask the user if questions arise.

- [x] 10. Run_Validator and Run_Finalizer
  - [x] 10.1 Implement `handlers/run-validator.ts`
    - `CREATED → VALIDATING`; a `REJECTED` outcome with a terminal stored status returns `{ validation: { status: <stored> } }` for the SL-4 `Choice` (SR-01). Read and parse `run-input.json`; read `interventions.json`, compare its SHA-256 with `interventionsChecksum` (`PATCH_SET_MISMATCH`), `parseContract('PatchSet')`; `checkVersionMatchesPatchSet`; `buildNetworkContext` from `network-id-index.json` and `roads.geojson` through `RoadsFeatureCollectionSchema`; `validatePatchSet`.
    - The first error → `VALIDATING → FAILED` with `VALIDATION_FAILED` and the issue code when it is in `ERROR_CODES`, otherwise `VALIDATION_ERROR` with the issue code and `opId` in the message. Otherwise `VALIDATING → QUEUED` and return `{ validation: { status: 'QUEUED' } }`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

  - [x] 10.2 Write example tests for `run-validator`
    - `services/simulation/fixtures/patch-sets/bad-unknown-edge.json` (an operation on an `edgeId` absent from the Zona Río network revision) over the `fixtures/zona-rio/` index gives `FAILED`, `VALIDATION_FAILED`, `UNKNOWN_REFERENCE` and a non-`QUEUED` validation status, so no task starts (9.4, 9.7); a checksum mismatch gives `PATCH_SET_MISMATCH`; an editor-only issue code maps to `VALIDATION_ERROR`; an already `CANCELLED` run returns its status without a write.
    - _Requirements: 9.2, 9.4, 9.7_

  - [x] 10.3 Implement `finalize/verify.ts` and the output-set generator
    - `verifyRunOutputs` with the checks in order, stopping at the first failure: `MANIFEST_MISSING`, `MANIFEST_CHECKSUM` (against `resultManifestChecksum`, SL-9), `MANIFEST_CONTRACT`, `ARTIFACT_MISSING` and `ARTIFACT_CHECKSUM` for every `artifactChecksums` entry, `METRICS_CONTRACT`, `TRAJECTORY_CONTRACT` (gunzip and parse, concurrency 8), `FINGERPRINT` (`computeRunFingerprint` from the Run_Input_Manifest, `sumoVersion` and `sumoConfigChecksum`), `FIELD_MISMATCH` (the seven fields of 5.7) and `FAKE_ENGINE` unless `allowFakeEngine`.
    - `test/support/output-set.ts`: a fast-check arbitrary building valid output sets (manifest, `metrics.json`, gzip chunks, other outputs, matching checksums and fingerprint) with `sumoVersion` ending `-fake`, plus an in-memory `ObjectReader`.
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 16.4_

  - [x] 10.4 Write property test for corrupted output sets
    - **Property 4: A corrupted output set is never accepted**
    - **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.10, 6.12**

  - [x] 10.5 Implement `finalize/measurements.ts` and the EMF line
    - `computeMeasurements(taskStop, createdAt, prices)` (pure): `wallClockSeconds`, `queueSeconds`, `estimatedCostUsd` = vCPU × h × `fargateArm64VcpuHourUsd` + GB × h × `fargateArm64GbHourUsd` rounded to 6 decimals, `costIsEstimate: true`; the cost omitted with `PRICE_UNAVAILABLE` logged when a price is missing. The EMF writer emits namespace `SimTJ/Simulation`, dimension `environment` and the two values with no user identifier; a unit test asserts the line content (17.4).
    - _Requirements: 17.1, 17.2, 17.4; design SR-05_

  - [x] 10.6 Write property test for measurements
    - **Property 32: Measurements follow the formula**
    - **Validates: Requirements 17.1, 17.2**

  - [x] 10.7 Implement `handlers/run-finalizer.ts`
    - `readTaskStop`; `RUNNING → FINALIZING`, `QUEUED`/`PREPARING` → `FAILED`, terminal → return; `mapExitCode`; for non-zero codes read `runner-failure.json` and use its `code` and templated message only when its `exitCode` equals the container's; exit `0` → `verifyRunOutputs`; pass → `FINALIZING → SUCCEEDED` with `resultManifestS3Key`, `runFingerprint` and `measurements` in one conditional write; fail → `FAILED`, `MANIFEST_INVALID`, `"Result check failed: <check>."`, no `resultManifestS3Key`. The production handler passes `allowFakeEngine: false` as a literal.
    - _Requirements: 5.1, 5.2, 5.3, 5.8, 5.9, 6.12, 16.4, 17.1, 17.2, 17.4_

  - [x] 10.8 Write example tests for `run-finalizer`
    - Exit 0 valid gives `SUCCEEDED` with both pointers (5.9); each non-zero exit gives its category; `States.TaskFailed` `Cause` parsing; `null` exit gives `INFRASTRUCTURE_ERROR`; a `-fake` manifest with `allowFakeEngine` false gives `MANIFEST_INVALID` (16.4); the status is `FINALIZING` before any output read (5.1); a `runner-failure.json` with a mismatched `exitCode` is ignored.
    - _Requirements: 5.1, 5.2, 5.9, 16.4_

- [x] 11. Failure handler, reconciler, cancel and cross-handler properties
  - [x] 11.1 Implement `handlers/run-failure-handler.ts` and `handlers/run-reconciler.ts`
    - Failure handler: `States.Timeout` → `StopTask(ecsTaskArn)` when set (SR-03), then `FAILED` `TIMEOUT`; `Lambda.*`, `States.Runtime`, `States.TaskFailed` from a Lambda state and `ECS.*` → `FAILED` `INFRASTRUCTURE_ERROR`; already terminal → log `ALREADY_TERMINAL`; records available measurements; never writes `SUCCEEDED`.
    - Reconciler: EventBridge `FAILED`, `TIMED_OUT` and `ABORTED` events; `runId` from `detail.name` validated with `ID_PATTERNS`; non-terminal run → `CANCELLED` when `cancelRequestedAt` is set, else `FAILED` with `TIMEOUT` or `INFRASTRUCTURE_ERROR`; terminal runs untouched.
    - _Requirements: 6.9, 6.11, 6.12, 17.1_

  - [x] 11.2 Write example tests for the failure handler and reconciler
    - `States.Timeout` stops the task and writes `TIMEOUT` (6.9); the reconciler as an exhaustive table of 3 execution statuses × cancel flag × terminal or not (6.11); a malformed `detail.name` is logged and ignored.
    - _Requirements: 6.9, 6.11_

  - [x] 11.3 Implement `handlers/run-cancel.ts`
    - Pipeline with `run.cancel` (Scenario Runner only for its own runs through the Run_Creator_Flag); terminal → 200 unchanged; `SET cancelRequestedAt` conditional on a Non_Terminal_Status; transition to `CANCELLED` with up to 3 re-reads on `REJECTED`, returning 200 when the run became terminal; then `StopExecution` (ARN built from the state machine ARN and `runId` when absent) and `StopTask` with reason `simtj:cancel` when `ecsTaskArn` is set, each retried 3 times with jitter and never changing the response; 202 with the `CANCELLED` run.
    - _Requirements: 6.4, 6.5, 6.6, 18.8, 18.9_

  - [x] 11.4 Write example tests for `run-cancel`
    - Non-terminal gives 202 with both stop calls made (6.4); terminal gives 200 (6.5); a Scenario Runner on another user's run gets 403 with nothing called (18.9); a stop call failure still gives 202.
    - _Requirements: 6.4, 6.5, 18.9_

  - [x] 11.5 Write property test for concurrent terminal writers
    - **Property 5: Concurrent terminal writers leave exactly one terminal status (DDB)**
    - **Validates: Requirements 6.6, 6.7**

  - [x] 11.6 Write property test for handler idempotency under retry
    - **Property 31: Lifecycle handlers are idempotent under retry**
    - **Validates: Requirements 6.3**

  - [x] 11.7 Write property test for Run_Api access
    - **Property 14: Run_Api access follows the Permission_Matrix model (DDB)**
    - **Validates: Requirements 7.1, 14.1, 14.2, 14.4, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.15**
    - The reference model is built independently from `PERMISSION_MATRIX`. `fixtures/authz-model-cases.json` is regenerated by a script and a drift check fails when the committed file differs.

  - [x] 11.8 Add the static checks and the handler bundles
    - A test that fails when any module other than `run-finalizer` calls `transition` with `to: 'SUCCEEDED'`; a test that fails when a production handler passes anything but the literal `false` for `allowFakeEngine`; an `esbuild` bundle per component ID for `nodejs24.x` `arm64`, built by `pnpm --filter @simtj/simulation build`.
    - `services/simulation/README.md`: handler inventory, the state input shape, and the operator procedure for `ACTIVE_RUNS` counter drift (manual, never automated).
    - _Requirements: 5.9, 8.6, 16.4_

- [x] 12. Checkpoint: `services/simulation`
  - Run `pnpm --filter @simtj/simulation test`, `pnpm --filter @simtj/simulation test:ddb`, `pnpm --filter @simtj/simulation build`, `pnpm lint` and `pnpm typecheck`. Ensure all pass, and ask the user if questions arise.

- [x] 13. `simtj_runner` plain network, direction and signals
  - [x] 13.1 Implement `patch/plain.py`
    - `PlainNetwork` with frozen dataclasses for nodes, edges (lanes, `speed`, `allow`/`disallow`, `width`, `type`, `priority`, `shape`, `spreadType`), connections, crossings, `tlLogic` and types; a parser for netconvert's plain XML and a canonical writer. Unit test: parse then write a small plain set gives identical bytes.
    - _Requirements: 3.1, 3.6_

  - [x] 13.2 Implement `patch/direction.py`
    - `apply_direction_ops(plain, ops, twins) -> (PlainNetwork, list[IdChange])` (pure) following the design table and the answer to 2d-editor G-11: twin `ONE_WAY_FORWARD` deletes `-E`, twin `ONE_WAY_REVERSE` deletes `E`, twin `TWO_WAY` and lone `ONE_WAY_FORWARD` change nothing, lone `ONE_WAY_REVERSE` or `REVERSE_DIRECTION` swaps `from`/`to` and reverses `shape` keeping every other attribute, lone `TWO_WAY` adds `-E` with reversed shape and `spreadType="right"` on both.
    - For each topology change, delete `<connection>` and `<crossing>` at both end junctions and the `<tlLogic>` of a signalized end junction with the `tl`/`linkIndex` attributes there, keeping `type="traffic_light"`; emit `TLS_PROGRAM` `REGENERATED` entries with the causing `opId`s. Reject with `DIRECTION_TARGET_INVALID` (exit `3`): `REVERSE_DIRECTION` on a twin pair, any operation on a non-canonical `-E`, and a lone `TWO_WAY` whose `-E` belongs to a non-twin edge (X-14).
    - _Requirements: 3.1, 3.6_

  - [x] 13.3 Write unit tests for direction operations
    - One example per row of the design table, including the three rejections, each asserting the plain-XML change and the `candidate-id-map` entries.
    - _Requirements: 3.1, 3.6_

  - [x] 13.4 Write property test for direction operations
    - **Property 19: Direction operations change only their targets**
    - **Validates: Requirements 3.1, 3.6**

  - [x] 13.5 Implement `patch/signals.py`
    - `build_tls_program(base_tl, ops) -> TlLogic` (pure): copy of the base program with `id = junctionId`, `programID="simtj"`, `phaseId` as `phase-<i>`, `i` the zero-based index over all phases of the program geoprep reads, lowest `programID` in sorted order (SL-11); the bare decimal is rejected, targeted phases get the operation's `durationSeconds` (and equal `minDur`/`maxDur` when present), every other phase keeps `duration` and `state` byte for byte. A `SET_SIGNAL_PHASE` on a junction regenerated by a direction operation raises `SIGNAL_CONFLICT` (`CONFLICTING_OPERATIONS`, both `opId`s, SL-8). A writer for `tls.add.xml`.
    - _Requirements: 3.2_

  - [x] 13.6 Write property test for signal programs
    - **Property 20: A signal operation changes only its phase**
    - **Validates: Requirements 3.2**

- [x] 14. `simtj_runner` transit and candidate ID map
  - [x] 14.1 Implement `parse_base_routes` in `patch/transit.py`
    - Reads the raw `transitRoutes` member: absent → `[]`; not a list → `BASE_ROUTE_INVALID` with no index; each entry validated alone with `simtj_geoprep.roads_model.BaseTransitRoute.model_validate`, first failure → `BASE_ROUTE_INVALID` with the zero-based index and the `routeId` when it is a valid `SumoId` string; a repeated `routeId` → `BASE_ROUTE_DUPLICATE` with that `routeId` and the second index. No route type is declared locally.
    - _Requirements: 3.23, 3.24_

  - [x] 14.2 Implement `effective_routes` in `patch/transit.py`
    - Base routes, then each `UPSERT_TRANSIT_ROUTE` adds or replaces by `routeId` with `op_id` set, then each `REMOVE_TRANSIT_ROUTE` deletes by `routeId`; sorted by `routeId`; an unchanged base route has `op_id` `None`.
    - _Requirements: 3.22, 3.25_

  - [x] 14.3 Write property test for the Effective_Transit_Route_Set
    - **Property 35: The Effective_Transit_Route_Set matches a reference model**
    - **Validates: Requirements 3.22, 3.25**

  - [x] 14.4 Implement stop placement, bus paths and transit files in `patch/transit.py`
    - `place_stops` (SL-6): each stop projected onto the first bus-permitting lane of its `edgeId` with `sumolib` `getClosestLanePosAndDist`, `TRANSIT_STOP_LENGTH_METERS` (15) centred and clipped; a stop on a removed edge or an edge with no bus lane → `STOP_UNPLACEABLE` (`UNKNOWN_REFERENCE`). `shortest_bus_path`: Dijkstra on edge length over bus-permitting connections, ties broken by edge ID; a consecutive pair with no path → `TRANSIT_UNROUTABLE` naming the `routeId` and, when `op_id` is set, the `opId`.
    - `transit_files`: `transit.add.xml` with the `simtj_bus` vType (`vClass="bus"`, `length` = `TRANSIT_BUS_LENGTH_METERS`) and the `busStop`s; `transit.rou.xml` with one `route` (stops in `stopIds` order, `TRANSIT_DWELL_SECONDS` 20) and one `flow` per effective route (`begin` 0, `end` = `durationSeconds`, `period` = `headwayMinutes` × 60).
    - _Requirements: 3.3, 3.4, 3.9, 3.17, 3.22_

  - [x] 14.5 Write property test for bus paths
    - **Property 22: Bus paths match a reference search**
    - **Validates: Requirements 3.9**

  - [x] 14.6 Write property test for transit files
    - **Property 21: Transit files follow the effective routes**
    - **Validates: Requirements 3.3, 3.4, 3.17, 3.22**

  - [x] 14.7 Implement `patch/id_map.py`
    - `CandidateIdMap` builder (pure) collecting `EDGE`, `JUNCTION`, `TLS_PROGRAM`, `ROUTE` and `STOP` entries with their change kind and `opIds`, sorted by (`kind`, `id`), written for every run including an empty `changes` list, and parsed with `parse_contract("CandidateIdMap")`. Unit tests: an empty patch set gives an empty map; a direction, a signal and a transit operation give the expected entries.
    - _Requirements: 3.6_

- [x] 15. `simtj_runner` demand, SUMO configuration and metrics
  - [x] 15.1 Implement `demand.py`
    - `check_demand_files(vtypes, routes)`: rejects a vType with vClass `bus` (`DEMAND_BUS_VTYPE`), a vType ID outside `VEHICLE_CLASSES` or a vehicle whose `type` is not a Vehicle_Class (`DEMAND_UNKNOWN_VTYPE`), naming the ID. `routes_to_trips` (pure, canonical XML keeping `id`, `type`, `depart`, `departLane`, `departSpeed`, from/to = first/last route edge). `compose_routability` and `unroutable_gate` over `Fraction`, with `UNROUTABLE_OVER_LIMIT` (`DEMAND_UNROUTABLE_THRESHOLD`) carrying the three counts.
    - _Requirements: 3.10, 3.11, 3.12, 3.13, 3.18, 3.19, 3.20_

  - [x] 15.2 Write property test for demand file checks
    - **Property 23: Demand files with a bus vType or unknown type are rejected**
    - **Validates: Requirements 3.18**

  - [x] 15.3 Write property test for routability composition
    - **Property 3: Run routability never loses a trip**
    - **Validates: Requirements 3.11, 3.12, 3.13, 3.19, 3.20**

  - [x] 15.4 Implement `sumocfg.py`
    - `build_sumocfg` (pure, canonical XML): the header `simtj-sumo-runner <runner_version>` plus one `<file> sha256:<hex>` line per input file; `net-file`; `additional-files` with `demand-vtypes.add.xml` first, then `transit.add.xml` and `tls.add.xml` when present; `route-files` `candidate-routes.rou.xml,transit.rou.xml`; `begin` 0, `end` = `durationSeconds`, `step-length` 1, `seed`, `threads` 1, no `random`; `tripinfo`, `summary`, `statistic` and `fcd` outputs with `device.fcd.period` = `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` and `fcd-output.attributes` `x,y,angle,speed,type`; `tripinfo-output.write-unfinished` false; the log options of the design.
    - _Requirements: 3.16, 10.1, 10.3, 11.1, 12.1_

  - [x] 15.5 Write property test for the SUMO configuration
    - **Property 27: The SUMO configuration is fixed by its inputs**
    - **Validates: Requirements 3.16, 10.1, 10.3, 11.1, 12.1**

  - [x] 15.6 Implement `metrics.py`
    - `compute_metrics` over `Fraction` values parsed from the decimal strings, population = every vehicle that arrived at or before `durationSeconds`, buses included (SL-7): mean `duration`, mean `waitingTime`, sum `timeLoss`, last-step `summary` `arrived`, mean `waitingCount`; `NO_ARRIVALS` when n = 0; `OUTPUT_INCONSISTENT` when `arrived` ≠ n; every value finite and in [0, `MAX_METRIC_VALUE`]; `vehicleCounts` and `arrivedTransitBuses`; `teleportCount` from `stats.xml`; `metrics.json` as `canonical_json(RunMetrics) + "\n"`.
    - _Requirements: 10.5, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8_

  - [x] 15.7 Write property test for D-02 metrics
    - **Property 9: D-02 metrics equal the reference computation**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9**

- [x] 16. `simtj_runner` trajectories and result manifest
  - [x] 16.1 Implement `projection.py` and `trajectories.py`
    - `SumoProjection` wrapping `simtj_geoprep.projection.Projection` with the manifest projection and the candidate `<location>` offset; `normalize_heading`; `vehicle_type_for` (Vehicle_Class itself, `simtj_bus` → `bus`, else `ValueError`); `chunk_frames` streaming `fcd.xml` with `iterparse`, closing a chunk before a timestep that would exceed `MAX_FRAMES_PER_TRAJECTORY_CHUNK` frames or `MAX_VEHICLES_PER_TRAJECTORY_CHUNK` vehicles, `chunkIndex` from 1, the start/end window rule of the design, 7-decimal lon/lat and 2-decimal speed; deterministic gzip (`mtime=0`, level 6, no file name) keyed with `runTrajectoryKey`.
    - _Requirements: 12.2, 12.3, 12.4, 12.7_

  - [x] 16.2 Write property test for the projection round trip
    - **Property 10: SUMO x/y → WGS84 → SUMO x/y round trip within 0.05 m**
    - **Validates: Requirements 12.2, 12.5**

  - [x] 16.3 Write property test for trajectory vehicle types
    - **Property 11: Trajectory vehicle types come from the vehicle's source**
    - **Validates: Requirements 3.17, 12.7, 12.8**

  - [x] 16.4 Write property test for trajectory chunks
    - **Property 28: Trajectory chunks are bounded, contiguous and complete**
    - **Validates: Requirements 12.3, 12.4**

  - [x] 16.5 Implement `manifest.py`
    - `build_result_manifest` (pure, `parse_contract`'d): `status` `SUCCEEDED`, `labels` `[SIMULATED, SYNTHETIC_DEMAND]`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`, `sumoConfigChecksum`, `runFingerprint` from the Python Fingerprint_Function, `correlationId`, `routability` with `byVehicleClass`, `teleportCount`, `vehicleCounts`, `stageTimings`, `metricsKey`, `trajectoryKeys`, `candidateIdMapKey`, `unroutableTripsKey` and `artifactChecksums`; written as `canonical_json + "\n"`. A `RunnerFailureReport` builder for exits 2 to 5 using the 4.1 templates.
    - _Requirements: 10.2, 10.4, 13.1, 13.2, 13.3, 13.4, 17.3_

  - [x] 16.6 Write property test for result manifest round trips
    - **Property 12: Result manifests round-trip through Pydantic**
    - **Validates: Requirements 13.1, 13.2, 13.4, 13.6**

- [x] 17. Checkpoint: `simtj_runner` pure modules
  - Run `uv run pytest containers/sumo-runner -m "not sumo and not ddb"` and `uv run ruff check .`. Ensure all pass, and ask the user if questions arise.

- [x] 18. Patch_Applier and pipeline with the real netconvert and SUMO
  - [x] 18.1 Implement `inputs.py`
    - Read `run-input.json`, `parse_contract("RunInputManifest")`, require its `runId` and `outputPrefix` to equal the environment overrides, `GET` every artifact and compare its SHA-256 before anything else; any missing artifact or mismatch raises `INPUT_ARTIFACT_MISSING`, `INPUT_CHECKSUM_MISMATCH` or `RUN_INPUT_INVALID` (exit `2`). Demand objects are only read.
    - _Requirements: 2.3, 2.4, 3.10, 3.15, 3.21_

  - [x] 18.2 Implement `patch/applier.py`
    - `apply_patch_set`: without a topology-changing direction operation, `candidate.net.xml` is a byte copy of the base. Otherwise the plain export (`--plain-output-prefix`, `--plain-output.lanes true`, `--offset.disable-normalization true`), `apply_direction_ops`, and the rebuild with the pinned `REBUILD_OPTIONS` list (heuristics off, `--output.original-names true`), covered by a snapshot test. Post-checks exit `4`: `<location>` `netOffset` and `projParameter` equal the base (`CANDIDATE_LOCATION_CHANGED`), edge ID set = base − `REMOVED` + `ADDED` and junction ID set unchanged (`CANDIDATE_ID_DRIFT`), each `REVERSED` edge runs old `to` → old `from`. netconvert failure → `NETCONVERT_FAILED`. Then signals, transit and the ID map.
    - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6, 3.7_

  - [x] 18.3 Write the SUMO fixture tests for the Patch_Applier
    - Marked `sumo`, over `fixtures/zona-rio/` with patch sets in `containers/sumo-runner/fixtures/patch-sets/`: one twin removal, one lone reversal and one lone `TWO_WAY` addition, each checked by reading `candidate.net.xml` with `sumolib` (3.1, 3.5, 3.6); a signalized junction with one changed phase checked with SUMO's `SaveTLSSwitchTimes` output (3.2); an empty patch set gives the network revision checksum (3.7); the base and candidate ID sets compared (R-02). A session fixture decompresses and parses the base network once.
    - _Requirements: 3.1, 3.2, 3.5, 3.6, 3.7_

  - [x] 18.4 Write property test for patch application determinism
    - **Property 2: Applying a patch set twice gives identical files (SUMO)**
    - **Validates: Requirements 3.7, 3.8**
    - Generators draw from the reference network's canonical edges, signalized junctions and phases, stops and base routes, and skip `REVERSE_DIRECTION` on twin pairs. Record the CI runtime in the PR.

  - [x] 18.5 Implement `pipeline.py`
    - `execute_run(ctx, ports) -> RunnerExit` with steps 0 to 10 of the design: SUMO, netconvert and duarouter versions equal `SIMTJ_PINNED_SUMO_VERSION` (`SUMO_VERSION_MISMATCH`, exit `4`); `inputs.py`; `QUEUED → PREPARING` with `ecsTaskArn` from the ECS task metadata endpoint v4; `check_demand_files`; `parse_base_routes` and the Patch_Applier; `simtj_demand.routability.check_route_file` on the demand file and base network, `duarouter` with the design's options and the run `seed` (vTypes as additional file before routes), `check_route_file` on the candidate file, `compose_routability`, `unroutable_gate`, `unroutable-trips.json` and one `run.warning` `UNROUTABLE_TRIPS`; `build_sumocfg` and the fingerprint; `PREPARING → RUNNING`; the `Engine` port; metrics and chunks; the ordered upload of 19.2 and `SET resultManifestChecksum` conditional on `RUNNING`. Baseline and candidate take the same path.
    - Wall-clock deadline checked at every step boundary (exit `5`); `runner-failure.json` written on failures after step 1 except exit `6`; work files under `SIMTJ_WORK_DIR` removed in a `finally`.
    - _Requirements: 2.3, 2.8, 3.10, 3.11, 3.12, 3.13, 3.14, 3.16, 3.19, 6.10, 9.6, 10.4, 17.3_

  - [x] 18.6 Write property test for input verification
    - **Property 24: Inputs are verified before any processing**
    - **Validates: Requirements 2.3, 2.4, 3.21**

  - [x] 18.7 Write property test for base route parsing
    - **Property 36: Base route parsing accepts valid lists and names the first defect**
    - **Validates: Requirements 3.23, 3.24**

  - [x] 18.8 Write example tests for the pipeline
    - A version mismatch exits `4` before any simulation (2.8); an absent `transitRoutes` member gives transit flows from upserts only (3.23); a base route made unroutable by a direction operation exits `3` naming the `routeId` with no `opId`, and an upserted one names its `opId` (3.9); an unroutable fraction above the limit exits `3` with the three counts (3.13); the demand objects are byte-identical in the blob store after a run (3.10).
    - _Requirements: 2.8, 3.9, 3.10, 3.13, 3.23_

- [x] 19. Engine, ordered upload and Local_Runner_Mode
  - [x] 19.1 Implement `engine.py`
    - `SumoEngine`: `traci.start` with `sumo -c run.sumocfg` on an OS-chosen port, batches of 10 simulated seconds until `end`, `ProgressThrottle` and the telemetry throttle between batches with WGS84 positions, deadline checks (exit `5`), and the `SIGTERM` flag (close TraCI, kill the SUMO process group, exit `143` with no manifest). `FakeEngine`: the same protocol, generated `tripinfo`, `summary`, `stats` and `fcd` files, `sumoVersion` `<pin>-fake`, refused unless `SIMTJ_ALLOW_FAKE_ENGINE=1`.
    - _Requirements: 4.2, 4.8, 6.8, 6.10, 10.1, 16.4_

  - [x] 19.2 Implement `upload.py`
    - `OrderedUploader`: keys from the Key_Builder (`runMetricsKey`, `runTrajectoryKey`, `runResultManifestKey`, `runOutputKey`) checked against the Output_Prefix; every PUT with `If-None-Match: *` and `correlation-id` metadata; a `412` accepted only when the existing object has the same SHA-256, any other failure exit `6`; the documented order with deterministic gzip; `put` refuses `manifest.json`; `put_manifest` runs once, after every `put`, and checks the `SIGTERM` flag first; `artifactChecksums` collected from every uploaded body.
    - _Requirements: 2.5, 5.11, 13.3, 13.5_

  - [x] 19.3 Write property test for the ordered uploader
    - **Property 26: Outputs stay under the prefix, are never overwritten, and the manifest is last**
    - **Validates: Requirements 2.5, 5.11, 13.3, 13.5**

  - [x] 19.4 Implement the adapters, `task.py` and `cli.py`
    - `adapters/aws.py`: S3 `BlobStore`, the DynamoDB store of 2.4, and the realtime Python publisher as `EventSink` (X-09). `adapters/local.py`: `FsBlobStore` (`put_new` fails if the file exists), `FileRunStatusStore` (same conditional semantics) and `JsonlEventSink` (events validated and appended to `events.jsonl`).
    - `task.py`: reads `RUN_ID`, `CORRELATION_ID`, `RUN_INPUT_MANIFEST_KEY`, `OUTPUT_PREFIX`, `MAX_RUNTIME_SECONDS` and the SR-07 environment, installs the `SIGTERM` handler, calls `execute_run`, exits with the Runner_Exit_Code. `cli.py`: `build-inputs` (fixture artifacts with `network.net.xml.gz` decompressed, patch set or `EMPTY`, `run-input.json` under the fixed fixture IDs) and `local` (`--engine sumo|fake`), calling the same `execute_run`.
    - _Requirements: 2.2, 13.5, 15.2, 16.1, 16.4_

  - [x] 19.5 Write the runner SUMO and lifecycle tests
    - Marked `sumo` unless noted: `SIGTERM` with the Fake_Engine (unmarked) and with real SUMO exits within 30 s with no `manifest.json` (6.8); the wall-clock limit with an injected clock exits `5` (6.10); a no-arrival duration exits `4` (11.8); the teleport count is recorded (10.5); the `run.warning` event at a fraction inside the limit (3.12); the Zona Río reference network creates `simtj_bus` vehicles from its base routes with no transit operation, and a `REMOVE_TRANSIT_ROUTE` of a base route leaves no vehicle on it (3.4, 3.17, 3.22); every frame of the baseline run falls inside the network revision `bboxWgs84` (12.6); the same inputs run twice give identical `metrics.json` checksums and `runFingerprint` (10.6).
    - _Requirements: 3.4, 3.12, 3.17, 6.8, 6.10, 10.5, 10.6, 11.8, 12.6_

  - [x] 19.6 Commit Fake_Engine output fixtures for the finalizer
    - Done by the TypeScript track: `services/simulation/fixtures/outputs/baseline-fake/` (one case; a direction-and-signal case was dropped because its `candidate.net.xml.gz` alone is about 1 MB), regenerated by `services/simulation/scripts/generate-output-fixtures.mjs`, tested in `src/finalize/output-fixtures.test.ts`.
    - Generate small valid output sets with `cli.py local --engine fake` into `services/simulation/fixtures/outputs/<case>/` (labelled fake), and a TypeScript example test that runs `verifyRunOutputs` on each with `allowFakeEngine: true` (accepted) and `false` (`FAKE_ENGINE`), proving the Python writer and the TypeScript verifier agree.
    - _Requirements: 5.3, 5.4, 16.4_

  - [x] 19.7 Write the cross-language G3 local test
    - Done by the TypeScript track: `services/simulation/test/g3/g3.local.test.ts`, run with `pnpm --filter @simtj/simulation test:g3` (needs `uv`; the 9.7 check also needs the real `@simtj/scenario-engine`, see the README). The transit operation runs over a copy of the fixture whose roads document has three stops (`make_transit_fixture.py`), because the committed fixture has none. The Python half is covered in `containers/sumo-runner/src/simtj_runner/test_runner_sumo.py` (manifest, checksums, fingerprint 16.3, one `correlationId`), and the measured baseline numbers are in `containers/sumo-runner/PERFORMANCE.md`. Inputs for the TypeScript test: `build-inputs` and `local --engine sumo` as in `containers/sumo-runner/README.md`.
    - `services/simulation/test/g3/g3.local.test.ts`: Vitest runs `uv run python -m simtj_runner.cli build-inputs` and `local --engine sumo` over `fixtures/zona-rio/` with an empty patch set, then runs the `run-finalizer` logic with a filesystem `ObjectReader`, `allowFakeEngine: false`, and asserts `SUCCEEDED` with a validated manifest (16.2). It runs the `run-validator` over the bad-patch-set fixture and asserts `FAILED`, `VALIDATION_FAILED`, `UNKNOWN_REFERENCE` (9.7). A run with one direction, one signal and one transit operation has a different `runFingerprint` and the same `networkRevisionId` and `demandRevisionId` (16.3). One `correlationId` appears in `run-input.json`, every `events.jsonl` record and the manifest (15.3, local path). Record the baseline wall time, chunk count and total bytes.
    - _Requirements: 9.7, 15.3, 16.2, 16.3_

- [x] 20. Checkpoint: `simtj_runner`
  - Run `uv run pytest containers/sumo-runner` (all markers, with DynamoDB Local), `uv run ruff check .`, `pnpm --filter @simtj/simulation test` and the G3 local test. Ensure all pass, and ask the user if questions arise.

- [x] 21. Sumo_Runner image
  - [x] 21.1 Add the Dockerfile, entrypoint and image scripts
    - `containers/sumo-runner/Dockerfile` as in the design: `linux/arm64` `python:3.12-slim-bookworm` pinned by digest, required `ARG SUMO_VERSION`, uv pinned, `check_sumo_pin.py` before `uv sync --frozen --no-dev --no-editable --package simtj-sumo-runner`, `tini`, `SIMTJ_PINNED_SUMO_VERSION`, `/opt/simtj/sumo.env`, non-root user 10001, `fixtures/zona-rio` copied for `prepare-network`.
    - `scripts/check_sumo_pin.py` (fails when `SUMO_VERSION` differs from the `eclipse-sumo` pin in `uv.lock`), `entrypoint.sh` (`run`, `prepare-network`, `build-demand` with `exec`, any other argument exits 64 with a usage line), and `scripts/test-image.sh <image>` (`sumo --version` equals the build argument; `netconvert`, `duarouter`, the three imports and the three dispatch targets with `--help` work; an unknown command exits 64).
    - _Requirements: 2.7, 2.8, 6.8; design SL-1_

  - [x] 21.2 Test the pin check and build the image
    - pytest for `check_sumo_pin.py` with a matching and a mismatching `uv.lock` fragment. Then `docker buildx build --platform linux/arm64 --build-arg SUMO_VERSION=<uv.lock pin> -t simtj-sumo-runner:local -f containers/sumo-runner/Dockerfile --load .` and `containers/sumo-runner/scripts/test-image.sh simtj-sumo-runner:local`, recording the image size and build time in the PR. The CI job is SR-09.
    - _Requirements: 2.7, 2.8_

- [x] 22. Measurements
  - [x] 22.1 Write `services/simulation/MEASUREMENTS.md`
    - Measured numbers only, each with date, Pinned_Sumo_Version, machine or task size and command: the Zona Río local baseline wall time, stage timings, chunk count and bytes from 19.7, the Property 2 and `sumo` job runtimes, and the image size. The dev-environment `wallClockSeconds`, `estimatedCostUsd` and task size of 17.5 stay as a row marked "not run: needs a human-approved dev deploy (IR-012)" until that run happens; it is never filled with an estimate. `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` and `DEFAULT_RUN_DURATION_SECONDS` are listed as hypotheses (A-04).
    - _Requirements: 17.3, 17.5_

- [x] 23. Gate G3 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv run pytest`, `uv run ruff check .`, the DynamoDB Local suites (`pnpm --filter @simtj/simulation test:ddb`, `uv run pytest containers/sumo-runner -m ddb`), the `sumo` suite, the G3 local test of 19.7 and the image test of 21.2. Confirm in the PR that the real SUMO run of the Zona Río baseline reached `SUCCEEDED` with a validated result manifest in Local_Runner_Mode, and that the bad patch set reached `FAILED` with `VALIDATION_FAILED` and `UNKNOWN_REFERENCE`. List every IR-012 row, contract gap (X-01) and `map-editor-agent` request (X-08, X-14) still open, and report what actually ran. Ensure all pass, and ask the user if questions arise.

- [x] 24. Traffic signal operations in the runner (2026-11-29, DC-56, SL-12 to SL-15)
  - [x] 24.1 Fail closed on unimplemented operation types
    - `IMPLEMENTED_OP_TYPES` in `patch/applier.py`; any other type exits 3 `OPERATION_UNSUPPORTED` naming the `opId`, before netconvert. A test iterates all seven contract `OPERATION_TYPES` and checks the transcription against the `PatchSet` union.
    - _Requirements: 3.1, 3.2_
  - [x] 24.2 Implement `patch/traffic_signals.py` and wire it into the applier
    - `ADD_TRAFFIC_SIGNAL` / `REMOVE_TRAFFIC_SIGNAL` on the plain XML, joined-signal removal with regeneration of the remaining members' program (SL-14, changed 2026-12-01), `SET_SIGNAL_PHASE` conflict on a REMOVEd junction and phase resolution on an ADDed junction (SL-15), candidate signal check (exit 4), `TLS_PROGRAM` `ADDED` / `REMOVED` ID-map entries.
    - _Requirements: 3.1, 3.2, 3.6_
  - [x] 24.3 Write unit and property tests
    - `patch/test_traffic_signals.py`: happy path, invalid input with the documented code, conflicts, joined signal (regeneration, phase conflict, property), and the property that ADD and REMOVE flip exactly the named junctions (**Validates: Requirements 3.1, 3.2**).
  - [x] 24.4 Write the real-SUMO integration test
    - `patch/test_traffic_signals_sumo.py` (`sumo` marker) on `fixtures/zona-rio`: add at an unsignalized junction, remove at a signalized one, combined, `SET_SIGNAL_PHASE` on an ADDed junction (byte-identical twice), the exit-3 cases, and a full local run that SUCCEEDS on the edited network.
    - _Requirements: 3.1, 3.2, 16.3_
## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the handler checklist adds the per-criterion example and boundary tests of `testing.md`.
- Task 1.1 is a shared-file task and merges before any task that imports its dependencies. The contract prerequisite tests of 1.2 and 1.3 must pass before task 2 starts.
- Criteria 2.1, 2.2, 2.9, 6.1, 6.2 and 18.16 are met by the IR-012 rows; the dev-only checks (G3 in the cloud, 15.3 across API Gateway, Step Functions and ECS, and 17.5) are human-run after a human-approved deploy and are not tasks here.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["3.1", "3.2", "4.1", "4.4"] },
    { "id": 4, "tasks": ["2.1", "3.3", "3.4", "3.5", "4.2", "4.3", "4.5", "4.6"] },
    { "id": 5, "tasks": ["2.2", "2.3", "2.4", "13.1"] },
    { "id": 6, "tasks": ["2.5", "6.1", "13.2", "14.1", "15.1", "15.4", "15.6", "16.1"] },
    { "id": 7, "tasks": ["6.2", "6.3", "6.5", "13.3", "13.4", "13.5", "14.2", "15.2", "15.3", "15.5", "15.7", "16.2", "16.3", "16.4", "16.5", "18.1"] },
    { "id": 8, "tasks": ["6.4", "6.6", "7.1", "7.3", "7.5", "13.6", "14.3", "14.4", "14.7", "16.6", "19.2"] },
    { "id": 9, "tasks": ["7.2", "7.4", "7.6", "8.1", "14.5", "14.6", "18.2", "19.3"] },
    { "id": 10, "tasks": ["7.7", "8.2", "8.3", "10.1", "10.3", "10.5", "18.3", "18.4", "18.5", "19.1"] },
    { "id": 11, "tasks": ["7.8", "7.9", "10.2", "10.4", "10.6", "10.7", "18.6", "18.7", "18.8", "19.4"] },
    { "id": 12, "tasks": ["10.8", "11.1", "11.3", "19.5", "21.1"] },
    { "id": 13, "tasks": ["11.2", "11.4", "11.5", "11.6", "11.7", "19.6", "21.2"] },
    { "id": 14, "tasks": ["11.8", "19.7"] },
    { "id": 15, "tasks": ["22.1"] },
    { "id": 16, "tasks": ["24.1", "24.2"] },
    { "id": 17, "tasks": ["24.3", "24.4"] }
  ]
}
```
