# Implementation Plan: realtime-mqtt

> **Owner:** `realtime-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `realtime-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`realtime-mqtt` is built in three parts fixed by `design.md`: the TypeScript package `@simtj/realtime` (`services/realtime/`) with the Topic_Builder, the Iot_Authorizer and the Run_Event_Publisher; the Python uv member `simtj-realtime` (`services/realtime/python/`) with the Py_Run_Event_Publisher and the Telemetry_Coalescer; and the `realtime` Feature_Module (`apps/web/src/features/realtime/`) with the headless Realtime_Controller and the Run_Status_Panel. Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest change (the `services/realtime/python` uv member, X-08) and the three skeletons, with prerequisite tests that fail while a required `data-contracts` addition (X-01) or `web-shell-auth` addition (X-04, X-05, X-12, X-13, X-14) is missing.
2. Build the Topic_Builder in TypeScript and Python against the shared `services/realtime/fixtures/topics.json`.
3. Build the Iot_Authorizer: connection parameter parsing, token verification with `aws-jwt-verify`, `decideConnection` including the `deleting` project rule (RT-19), the policy and TTLs, configuration and lookups, the log builders, then the handler.
4. Build the publishers in TypeScript and Python (prepare, retry, transport, stale guard) and the cross-language parity fixture `publish-parity.json`.
5. Build the Telemetry_Coalescer.
6. Build the browser model: gate, Run_Status_Reducer, Reconnect_Policy, liveness, announcement scheduler and the `RunStateSnapshot` projection.
7. Build the controller: connection helpers, the mqtt.js transport, `createControllerCore`, make-before-break refresh, and the `createRealtimeController` factory.
8. Build the Run_Status_Panel and the Stored_Run_View with `en-US` and `es-MX` copy.
9. Build the local G4 harness (an `aedes` broker running the real authorizer decision), write `README.md` and `MEASUREMENTS.md`, and close with the gate G4 checkpoint.

**Property tests.** All 30 Correctness Properties are required, never optional (`testing.md`). Each property has its own sub-task, in the language the design names: Properties 1, 2, 3, 5, 6, 16 and 17 run in TypeScript with fast-check under Vitest in `services/realtime`; Properties 4, 7, 8, 9, 10, 11, 12, 13, 21, 22, 23, 26, 27, 29 and 30 run in TypeScript with fast-check under Vitest in `apps/web/src/features/realtime`; Properties 14, 15, 18, 19 and 25 run in Python with Hypothesis under pytest (`simtj_realtime`). Properties 20 and 24 state one rule over two implementations, so their sub-task holds two tests with the same property tag, one per implementation (Property 20: a TypeScript drift test and a Python parity test; Property 24: one test over the server log builders and one over the browser `toRealtimeLogEntry`). TypeScript tests sit in `describe('Feature: realtime-mqtt')` with the title `Property <n>: <title> (Validates: Requirements X.Y)` in `*.property.test.ts` files beside the unit. Python tests are named `test_property_<n>_<slug>`, and their docstrings start `Feature: realtime-mqtt, Property <n>: <title>` and contain `Validates: Requirements X.Y`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`) and the root `conftest.py` `ci` profile (`derandomize=True`, `database=None`). No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. Property 10 needs 200 generated cases (3.5); its test draws two independent permutation-and-duplication lists per run, so the central budget of 100 runs yields 200 cases without a local override. Generators reuse the `@simtj/contracts/testing` arbitraries and are bounded by `Contract_Constants`. A shrunk counterexample becomes a committed example test once fixed.

**Path ownership.** `realtime-agent` edits only `services/realtime/**` and `apps/web/src/features/realtime/**`. Task 1.1 changes root workspace manifests owned by `infra-agent` (`repo-scaffold`). It is a shared-file task under the serialized-merge rule and needs `infra-agent` coordination before the commit lands. Contract additions (X-01 error codes, X-02 `RUN_STATUS_RANK`) are made by `contracts-agent` in `packages/contracts`; this spec never edits them and only consumes them after they merge. Shell changes are requests to `web-shell-agent`, never edits: the catalog keys of X-04 and X-14 (this plan supplies the key list and both locale values in the request), the `mqtt` and `@simtj/realtime` dependencies in `apps/web/package.json` (X-05), the `start(target?)` handle type (X-12), the `RunStateSnapshotSchema` guard file `apps/web/src/shared/events/run-state-snapshot.ts` (X-13, content drafted from the design's Data Models), and a `features/realtime/**` override in the web ESLint config for the model-purity and storage bans (this plan enforces both with a static-check test until it lands). `geo-agent` confirms the Project META key layout (X-15). `simulation-lifecycle` consumes the Python API named in X-09.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. Request IR-013 (authorizer with signing disabled, `GetItem` on both tables) is already ACCEPTED in the Request_Register (`infrastructure/cdk/REQUESTS.md`). The remaining needs go to `infra-agent` as amendment rows of IR-013, filed as one batch before task 12 starts: X-03 (`IOT_DATA_ENDPOINT` from the `IotEndpoint` custom resource on `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler`, `run-cancel` and the SUMO task definition; the IS-9 `iot:Publish` grant for `run-cancel`; dropping the unused SUMO task `iot:Connect`) and X-08 (the root uv member of task 1.1, recorded for the register). Provisioned concurrency for the authorizer is requested only if a measured p95 exceeds 2,000 ms (R-01). Requirement criteria 1.10, 1.11 and 1.15 need the dev Environment: task 12.3 writes their check script, and running it needs a human-approved deploy, so those criteria stay open after this plan and the G4 checkpoint verifies the local equivalent only.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. Shared root manifests, package skeletons and prerequisites
  - [x] 1.1 Add `services/realtime/python` as a uv workspace member and the missing catalog entries (X-08, shared-file task, `infra-agent` coordination)
    - One commit to the root `pyproject.toml`: the member path in `[tool.uv.workspace] members`, `simtj-realtime = { workspace = true }` in `[tool.uv.sources]`, and `services/realtime/python/tests` in pytest `testpaths`. Run `uv lock` and commit `uv.lock`.
    - `pnpm-workspace.yaml` `catalog` block: add `aws-jwt-verify`, `@aws-sdk/client-dynamodb`, `@aws-sdk/client-iot-data-plane`, `aws-sdk-client-mock`, `mqtt`, `aedes`, `ws` and `@types/ws` where not already present, each one exact version with no range operator.
    - These files are owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/realtime-mqtt-<task>`).
    - Verify: `uv sync --locked` and `pnpm install --frozen-lockfile` exit 0.
    - _Requirements: 8.1; design RT-12, X-08_

  - [x] 1.2 Configure the `@simtj/realtime` skeleton and the TypeScript contract prerequisite test
    - `services/realtime/package.json` (private): exports `"."` (`src/index.ts`), `"./topics"` (`src/topics.ts`, imports only `@simtj/contracts`) and `"./testing"` (`src/testing/index.ts`); dependencies `@simtj/contracts`, `aws-jwt-verify`, `@aws-sdk/client-dynamodb`, `@aws-sdk/client-iot-data-plane`, all `catalog:`; dev dependencies `fast-check`, `aws-sdk-client-mock`, `mqtt`, `aedes`, `ws`, `@types/ws`, `tsx`; scripts `build`, `test: vitest run`, `typecheck`, `lint`, `gen:parity: tsx scripts/gen-publish-parity.ts`, `measure:authorizer: tsx scripts/measure-authorizer.ts`, `check:dev: tsx scripts/dev-authz-check.ts`.
    - `src/index.ts` (empty server barrel), `tsconfig.json` extending `tsconfig.base.json`, `vitest.config.ts` using the root `vitest.setup.ts`.
    - `test/contract-prerequisites.test.ts`: imports every Contract, constant and function this spec needs from `@simtj/contracts` (`RunEvent`, `TelemetrySample`, `Run`, `ErrorEnvelope`, `ERROR_CODE_TABLE` with `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE`, `TOPIC_ID_INVALID`, `PAYLOAD_TOO_LARGE`, `INTERNAL_ERROR`; `toErrorEnvelope`, `parseContract`, `canonicalJson`, `isNewerEvent`, `ROLES`, `PERMISSION_MATRIX`, `authorize`, `ID_PATTERNS`, `MAX_MQTT_PAYLOAD_BYTES`, `MAX_TELEMETRY_VEHICLES`, `MAX_MESSAGE_LENGTH`), the `@simtj/contracts/testing` arbitraries for `RunEvent`, `Run` and `TelemetrySample`, and the `packages/contracts/fixtures/{valid,invalid}/RunEvent/` directories, and fails naming each missing one with its gap ID (X-01). This test must pass before task 2 starts.
    - Verify: `pnpm --filter @simtj/realtime test`, `pnpm --filter @simtj/realtime typecheck` and `pnpm --filter @simtj/realtime lint` exit 0.
    - _Requirements: 8.2, 8.3, 8.4, 8.6, 8.8; design X-01_

  - [x] 1.3 Create the `simtj_realtime` skeleton and the Python prerequisite test
    - `services/realtime/python/pyproject.toml`: distribution `simtj-realtime`, `src/` layout, `uv_build` backend, dependencies `simtj-contracts` (workspace), `boto3` and `botocore`, each pinned exactly.
    - `src/simtj_realtime/__init__.py` (empty re-export list) and `tests/test_contract_prerequisites.py`: imports `parse_contract`, `canonical_json`, `to_wire`, the `RunEvent` Pydantic model, `MAX_MQTT_PAYLOAD_BYTES`, `MAX_TELEMETRY_VEHICLES`, `MAX_SUMO_ID_LENGTH`, `SERVICE_REGION_BBOX_WGS84` and the X-01 error codes from `simtj_contracts`, and fails naming each missing one with its gap ID.
    - Verify: `uv run pytest services/realtime/python`, `uv run ruff check .` and `uv run ruff format --check .` exit 0.
    - _Requirements: 8.1, 8.2; design RT-12, X-09_

  - [x] 1.4 Create the `realtime` Feature_Module skeleton, the shell prerequisite test and the static checks
    - `apps/web/src/features/realtime/index.tsx` keeps its default `RealtimeFeature` placeholder; `endpoints.ts` defines `runs.get = defineEndpoint(GET /runs/{runId} → Run)`.
    - `shell-prerequisites.test.ts`: imports `RealtimeControllerDeps`, `RealtimeControllerFactory`, `AppEventBus`, `setDataModeLabel`, `claimSimulatedLabel`, `announce`, `ErrorMessage`, `useCurrentRole`, `defineEndpoint`, `sanitizeEntry` and `RunStateSnapshotSchema` from `apps/web/src/shared`, resolves `@simtj/realtime/topics` and `mqtt`, and checks that the `realtime.*` catalog keys exist in `en-US` and `es-MX`. It fails naming each missing item with its gap ID (X-04, X-05, X-12, X-13, X-14). This test must pass before task 8 starts.
    - `static-checks.test.ts`: scans `features/realtime/**` source files (not `*.test.ts` or `testing/`) and fails when a file under `model/` imports anything other than `@simtj/contracts`, `@simtj/realtime/topics`, `zod` or a sibling model file (3.7), or when any file references `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie` (11.4).
    - Verify: `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint` exit 0.
    - _Requirements: 3.7, 11.4, 14.1; design X-04, X-05, X-12, X-13, X-14_

- [x] 2. Topic_Builder in TypeScript and Python
  - [x] 2.1 Write the shared topic fixture and implement `src/topics.ts`
    - `services/realtime/fixtures/topics.json` with `valid` triples and expected `{ events, telemetry }` and `invalid` triples with the failing `argument`: `+`, `#`, `/`, uppercase, an empty suffix, 65-character suffixes, an unknown Environment and a trailing newline.
    - `ENV_NAMES`, `TOPIC_PROJECT_ID_PATTERN`, `TOPIC_RUN_ID_PATTERN`, `MAX_TOPIC_BYTES`, `MAX_TOPIC_LEVELS`, `TopicIdError` (`code = 'TOPIC_ID_INVALID'`, `argument`), `buildRunTopics` checking `env`, then `projectId`, then `runId`, and `topicKindFor`.
    - `src/topics.test.ts`: every fixture case; every contract `ID_PATTERNS.prj` / `ID_PATTERNS.run` example passes; the longest topic is 172 bytes and 7 levels.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [x] 2.2 Write property test for topic output and rejection
    - **Property 5: Topic builder output and rejection**
    - **Validates: Requirements 7.1, 7.2, 7.3**
    - File `src/topics-output.property.test.ts`; the reference predicate is written independently in the test.

  - [x] 2.3 Write property test for distinct topics
    - **Property 6: Different runs get different topics**
    - **Validates: Requirements 7.5**
    - File `src/topics-distinct.property.test.ts`.

  - [x] 2.4 Implement `simtj_realtime/topics.py` against the same fixture
    - `ENV_NAMES`, `TopicIdError(ValueError)` with `code` and `argument`, frozen `RunTopics`, `build_run_topics` with `re.fullmatch`, `topic_kind_for`.
    - `tests/test_topics.py` reads `services/realtime/fixtures/topics.json` and asserts every valid and invalid case, including the trailing newline.
    - _Requirements: 7.1, 7.2, 7.4_

- [x] 3. Iot_Authorizer
  - [x] 3.1 Implement `authorizer/parse-event.ts`
    - `parseConnectionParams(event)` reads only `protocolData.http.queryString` with `URLSearchParams`; exactly one `token` and one `runId`; a repeated parameter, a missing query string or a value over 8,192 characters gives `null`. Headers, MQTT username and password and client ID are ignored.
    - Example tests with recorded IoT authorizer event shapes, including spoofed `role`, `projectId` and `groups` parameters.
    - _Requirements: 1.8, 1.2_

  - [x] 3.2 Implement `authorizer/token.ts` with `aws-jwt-verify` and the local JWKS helper
    - `createTokenVerifier({ userPoolId, clientIds })` over `CognitoJwtVerifier` with `tokenUse: 'access'`, `clientId: clientIds`, `hydrate()` at init that does not fail init on a fetch error; a null token is `TOKEN_INVALID` without a verify call; `classifyTokenError` maps `JwtExpiredError` to `TOKEN_EXPIRED` and other verification errors to `TOKEN_INVALID`; a JWKS fetch failure is rethrown as a dependency error for `AUTHORIZER_ERROR`.
    - `src/testing/local-jwks.ts` (exported through `./testing`): generates an RSA key pair, signs access tokens with chosen claims, and preloads the verifier with `cacheJwks`.
    - Example tests: valid token, expired, wrong `client_id`, wrong `token_use`, wrong `iss`, tampered signature, malformed, absent.
    - _Requirements: 1.1, 1.2, 12.10_

  - [x] 3.3 Implement `authorizer/decide.ts`
    - `readRole(groups)`: an array of exactly one string in `ROLES`, else `null` (RT-5). `decideConnection` applies the precedence table (token, role or grant → `ROLE_DENIED`, run not found or project `missing`/`deleting` → `RUN_NOT_FOUND`, non-Admin non-member → `NOT_A_MEMBER`, else `ALLOWED`) and checks `authorize({ role, permission: 'run.viewLive', isProjectMember, isRunCreator: false })` on allow; disagreement gives `AUTHORIZER_ERROR`.
    - Example tests: Player member → `ROLE_DENIED`; Scenario Runner non-member → `NOT_A_MEMBER`; Admin on a `deleting` project → `RUN_NOT_FOUND`; two groups → `ROLE_DENIED`.
    - _Requirements: 1.4, 1.13, 1.14, 12.8, 12.9; design RT-4, RT-19_

  - [x] 3.4 Implement `authorizer/policy.ts`
    - `buildConnectionPolicy` returns the allow document (`iot:Connect` on `client/<sub>-*`, `iot:Subscribe` on the two `topicfilter/` ARNs, `iot:Receive` on the two `topic/` ARNs) and the deny document (`iot:Publish`, `iot:RetainPublish` on `*`). `connectionTtls(exp, now)` returns `min(86400, max(300, exp − now))` and `refreshAfterInSeconds: 300`. `DENY_RESPONSE` is frozen `{ isAuthenticated: false }`.
    - Example tests: one policy at maximum ID length under 2,048 characters per document; `exp − now` of 10, 3,600 and 100,000 seconds.
    - _Requirements: 1.5, 1.6, 1.7_

  - [x] 3.5 Write property test for allowed policies
    - **Property 3: Allowed policies grant one run's two topics and deny every publish**
    - **Validates: Requirements 1.5, 1.6, 1.7**

  - [x] 3.6 Implement `authorizer/config.ts` and `authorizer/ports.ts`
    - `loadAuthorizerConfig(env)` checks `USER_POOL_ID`, `ACCEPTED_CLIENT_IDS` (1 to 5), `SIMULATIONS_TABLE`, `PROJECTS_TABLE`, `TOPIC_PREFIX` (`^simtj/(dev|demo)/$`, captures the Environment, rejects names outside `ENV_NAMES`) and `AWS_REGION`, and throws at init on any failure.
    - `RunLookup`, `MembershipLookup` and `ProjectLookup` with DynamoDB adapters (`GetItem`, `ConsistentRead: true`, `ProjectionExpression` `projectId` / `PK` / `PK, deleting`, 1,000 ms request timeout, one SDK retry) and memory adapters that record every read. A `runId` failing `TOPIC_RUN_ID_PATTERN` and a stored `projectId` failing `TOPIC_PROJECT_ID_PATTERN` are not found without a read.
    - Example tests with `aws-sdk-client-mock`: key layout `RUN#<runId>`/`META`, `PROJECT#<projectId>`/`MEMBER#<sub>` and `PROJECT#<projectId>`/`META`; `deleting = true` → `deleting`; a missing item → `missing`; a bad config value throws.
    - _Requirements: 1.3, 1.12, 12.10; design RT-19, X-15_

  - [x] 3.7 Implement the server log builders `src/log.ts`
    - `AUTHORIZER_LOG_FIELDS`, `PUBLISH_LOG_FIELDS`, `sanitizeLogValue` (JWT shape, email substring, UUID outside `correlationId` and `connectionId` → `[REDACTED]`, strings truncated to 256), `buildAuthorizerLogLine(fields, secrets)` (redacts any value containing a secret, in every field), `buildPublishFailureLogLine`, `userRef` (first 12 hex of SHA-256). Closed field lists, keys in declared order, one JSON line.
    - Example tests: allow line with `ALLOWED` and `userRef`; a token passed as `runId` is redacted; unknown fields are dropped.
    - _Requirements: 12.1, 12.2, 12.3_

  - [x] 3.8 Implement `authorizer/handler.ts`
    - `createAuthorizerHandler(deps)`: parse, verify, run lookup, `readRole`, parallel project META and membership reads (membership only for granted non-Admin roles), `decideConnection`, then the allow response (`principalId` = first 32 hex of SHA-256(`sub`), `buildConnectionPolicy` with the account from `invokedFunctionArn`, `connectionTtls`) or `DENY_RESPONSE`. Every thrown error or timeout is caught as `AUTHORIZER_ERROR`. One `buildAuthorizerLogLine` per invocation with `runId` (or `"invalid"`), `projectId`, `role` when the token is valid, decision, reason, `durationMs`, `userRef`, `connectionId`. The Lambda export reads the config once at init.
    - Boundary test: the handler with a recorded IoT authorizer event, the local JWKS and the memory lookups seeded with the real key layout; happy path (Scenario Runner member) and expired token (`TOKEN_EXPIRED`, `DENY_RESPONSE`).
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.12, 1.13, 12.1, 12.2, 12.7, 12.10_

  - [x] 3.9 Write property test for the authorizer access model
    - **Property 1: The authorizer allows exactly what the access model allows**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.8, 1.9, 1.12, 1.13, 1.14**
    - File `src/authorizer/handler-access.property.test.ts`, with the local JWKS, recording memory lookups and Vitest fake timers.

  - [x] 3.10 Write property test for reason codes
    - **Property 2: Reason codes follow the precedence and never reach the caller**
    - **Validates: Requirements 12.1, 12.7, 12.8, 12.9**
    - File `src/authorizer/reasons.property.test.ts`.

  - [x] 3.11 Write property test for dependency failures and non-visible projects
    - **Property 28: Dependency failures and non-visible projects get the uniform deny with the right reason**
    - **Validates: Requirements 1.4, 12.1, 12.7, 12.10**
    - File `src/authorizer/faults.property.test.ts`, with fault scripts on the memory lookups and the JWKS fetch on a fake clock.

- [x] 4. TypeScript Run_Event_Publisher
  - [x] 4.1 Implement `publisher/prepare.ts`
    - `preparePublish(event, target, newCorrelationId)`: `parseContract('RunEvent')` → `EVENT_INVALID` with `fieldErrors`, `retryable: false` and the event's UUID `correlationId` or a new one; `buildRunTopics` + `topicKindFor` → `TOPIC_ID_INVALID` on `TopicIdError`; `canonicalJson` as UTF-8 → `PAYLOAD_TOO_LARGE` over `MAX_MQTT_PAYLOAD_BYTES`; `sequence` and `correlationId` copied unchanged. A test-only `maxPayloadBytes` parameter defaults to the contract constant.
    - Example tests: valid stage event → Events_Topic; `TrajectoryChunk` fixture → `EVENT_INVALID`; `maxPayloadBytes` 1,024 → `PAYLOAD_TOO_LARGE`; bad `env` → `TOPIC_ID_INVALID`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.10, 12.6_

  - [x] 4.2 Implement `publisher/retry.ts`
    - `classifyTransportError` (`RETRYABLE` for `ThrottlingException`, HTTP 429, 5xx, connection errors and timeouts; `NON_RETRYABLE` otherwise, including non-`Error` values), `publishRetryDelayMs(i, random)` = `random() × 200 × 2^i`, `MAX_PUBLISH_RETRIES = 2`.
    - Example tests per error class.
    - _Requirements: 8.6_

  - [x] 4.3 Implement `publisher/publisher.ts` and the barrel exports
    - `createRunEventPublisher(deps)`: `preparePublish`, the stale guard `lastSent: Map<runId:kind, sequence>` updated only after a successful send with LRU eviction at `maxTrackedRuns` (`EVENT_SEQUENCE_STALE`), `transport.publish({ topic, payload, qos: 1, retain: false })`, retries on `RETRYABLE` only, `PUBLISH_FAILED` (`retryable: true`) after the last retry, `INTERNAL_ERROR` at once for `NON_RETRYABLE` and for any unexpected exception; never throws; one `buildPublishFailureLogLine` per failed publish with `attempts`; every error envelope carries the input's UUID `correlationId`.
    - `createMemoryTransport()` (labelled fake, records calls). `src/index.ts` exports the publisher, the transports, the topics and the handler factory.
    - Example tests, and a static test that `src/publisher/**` imports no `TrajectoryChunk`, `ResultManifest` or `RunMetrics` symbol.
    - _Requirements: 5.4, 8.5, 8.6, 8.7, 8.8, 12.3, 12.6_

  - [x] 4.4 Implement `publisher/iot-data-transport.ts`
    - `createIotDataTransport({ endpoint, requestTimeoutMs = 2000 })` over `IoTDataPlaneClient` + `PublishCommand` with `endpoint: https://<IOT_DATA_ENDPOINT>`, `maxAttempts: 1`, `qos: 1`, `retain: false`; the endpoint comes from the `IOT_DATA_ENDPOINT` environment variable (X-03) and a missing value throws at construction.
    - Example tests with `aws-sdk-client-mock`: command input, a throttling error surfaces to the classifier, a 403 surfaces as non-retryable.
    - _Requirements: 8.5, 8.6; design X-03_

  - [x] 4.5 Write property test for the TypeScript publisher's send rules
    - **Property 16: The TypeScript publisher sends exactly the valid, fresh events to the right topic**
    - **Validates: Requirements 5.4, 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6**
    - File `src/publisher/send.property.test.ts`, with a recording memory transport.

  - [x] 4.6 Write property test for the TypeScript publisher's retry rules
    - **Property 17: The TypeScript publisher retries only transient failures and never throws**
    - **Validates: Requirements 8.6, 8.7**
    - File `src/publisher/retry.property.test.ts`, with a scripted transport and a recording `sleep`.

- [x] 5. Python Py_Run_Event_Publisher and cross-language parity
  - [x] 5.1 Implement `simtj_realtime/log.py` and `simtj_realtime/retry.py`
    - `sanitize_log_value` and `build_publish_failure_log_line` with the same rules and field list as `src/log.ts`; `classify_transport_error` for botocore `ClientError` codes (throttling, 5xx, 4xx), `EndpointConnectionError`, `ConnectTimeoutError`, `ReadTimeoutError` and arbitrary exceptions; `publish_retry_delay_seconds`.
    - `tests/test_log.py`, `tests/test_retry.py` with example cases.
    - _Requirements: 8.6, 12.3_

  - [x] 5.2 Implement `simtj_realtime/publisher.py` and `simtj_realtime/transport.py`
    - `PublishTarget`, `PublishResult`, `prepare_publish` (same order as `preparePublish`, `parse_contract`, `canonical_json(to_wire(model))`), `RunEventPublisher` with the stale guard, retry loop, `INTERNAL_ERROR` for non-retryable and unexpected errors, never raising, and failure logging. `IotDataTransport` over `boto3.client("iot-data", endpoint_url=…, config=Config(retries={"max_attempts": 1}, connect_timeout=2, read_timeout=2))` reading `IOT_DATA_ENDPOINT`; `MemoryTransport` (labelled fake). `__init__.py` re-exports `RunEventPublisher`, `PublishTarget`, `PublishResult` (X-09).
    - `tests/test_publisher.py`: happy path, `EVENT_INVALID`, `PAYLOAD_TOO_LARGE`, `EVENT_SEQUENCE_STALE`, and `IotDataTransport` against a botocore `Stubber`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.10, 12.3, 12.6; design X-09_

  - [x] 5.3 Write property test for the Python publisher's send rules
    - **Property 18: The Python publisher sends exactly the valid, fresh events to the right topic**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6**
    - File `tests/test_property_18_publisher_send.py`.

  - [x] 5.4 Write property test for the Python publisher's retry rules
    - **Property 19: The Python publisher retries only transient failures and never raises**
    - **Validates: Requirements 8.6, 8.7**
    - File `tests/test_property_19_publisher_retry.py`.

  - [x] 5.5 Write property test for Python log sanitizing
    - **Property 25: Python realtime logs never carry tokens, emails or subjects**
    - **Validates: Requirements 12.3, 12.5**
    - File `tests/test_property_25_log_sanitizer.py`.

  - [x] 5.6 Write the publish parity generator and fixture
    - `scripts/gen-publish-parity.ts`: reads every file in `packages/contracts/fixtures/valid/RunEvent/` and `invalid/RunEvent/`, adds 200 documents from a fixed-seed `@simtj/contracts/testing` corpus (the seed is a generator constant, not a property test parameter), runs `preparePublish` for a fixed target, and writes `fixtures/publish-parity.json` with `{ input, ok, code, topic, payloadBase64 }` per case. Commit the generated file.
    - _Requirements: 8.9_

  - [x] 5.7 Write property test for cross-language publish parity
    - **Property 20: TypeScript and Python make the same publish decision with the same bytes**
    - **Validates: Requirements 8.9**
    - One Vitest test `src/publisher/parity.property.test.ts` that regenerates the cases in memory and fails when the committed `publish-parity.json` differs (drift check), and one pytest test `tests/test_property_20_publish_parity.py` that runs `prepare_publish` on every case and compares `ok`, code, topic and payload bytes; same tag.

- [x] 6. Telemetry_Coalescer
  - [x] 6.1 Implement `simtj_realtime/telemetry.py`
    - `RawVehicleState`, `vehicle_rank_key`, `select_vehicles` (last duplicate wins, ascending SHA-256, ties by `vehicle_id`, first `limit`), `build_telemetry_event` (rounding of RT-13, heading 360.0 → 0.0, `parse_contract`, `canonical_json` byte check, trim with `TELEMETRY_TRIMMED`, drop with `TELEMETRY_INVALID`), and `TelemetryCoalescer` with `offer`, `poll` and `close` (latest snapshot replaces pending, at most one emit per `interval_seconds` on the injected monotonic clock, `next_sequence()` only on emit, `None` after `close`). `__init__.py` re-exports `TelemetryCoalescer` (X-09).
    - `tests/test_telemetry.py`: three offers in 1 s → one event; a 600-vehicle snapshot → 200 vehicles; 200 vehicles with 128-character IDs serialize to at most 65,536 bytes, with the measured byte count printed for `MEASUREMENTS.md`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4; design RT-13, X-09_

  - [x] 6.2 Write property test for coalescer cadence and selection
    - **Property 14: The coalescer emits at most once per second with the lowest-hash vehicles of the latest snapshot**
    - **Validates: Requirements 5.1, 5.2**
    - File `tests/test_property_14_coalescer_cadence.py`.

  - [x] 6.3 Write property test for bounded telemetry events
    - **Property 15: Every telemetry event is bounded and valid**
    - **Validates: Requirements 5.3**
    - File `tests/test_property_15_telemetry_bounds.py`.

- [x] 7. Checkpoint: `services/realtime`
  - Run `pnpm --filter @simtj/realtime test`, `pnpm --filter @simtj/realtime typecheck`, `pnpm --filter @simtj/realtime lint`, `uv run pytest services/realtime/python`, `uv run ruff check .` and `uv run ruff format --check .`. Ensure all pass, and ask the user if questions arise.

- [x] 8. Browser model
  - [x] 8.1 Implement `model/displayed-state.ts` and `model/gate.ts`
    - `DisplayedState`, `initialDisplayedState(runId, projectId)`, a local `LIFECYCLE_RANK` with a test comparing it with `RUN_STATUSES` order (deleted when X-02 lands).
    - `gateMessage({ kind, payload, runId })`: size check before decoding (`EVENT_TOO_LARGE`), fatal UTF-8 decode and `JSON.parse` (`EVENT_INVALID`), `parseContract('RunEvent')` (`EVENT_SCHEMA_UNSUPPORTED` for `UNSUPPORTED_SCHEMA_VERSION`, `EVENT_INVALID` otherwise), run and topic kind check (`EVENT_MISROUTED`); `ids` only from values that passed their own schema.
    - Example tests: valid `run.progress`; 65,537-byte payload; every `packages/contracts/fixtures/{valid,invalid}/RunEvent` file.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5; design X-02_

  - [x] 8.2 Write property test for the gate
    - **Property 7: The gate accepts valid events on their own topic and classifies the rest**
    - **Validates: Requirements 2.2, 2.4, 2.5**
    - File `model/gate.property.test.ts`.

  - [x] 8.3 Implement `model/reducer.ts` and the run event test generators
    - `reduceRunStatus`, `processMessage` (gate then reducer, input state returned unchanged on rejection), `percentFor` (RT-7) and the warning rule (no `isNewerEvent` guard, dedupe by `sequence`, sorted ascending, `MAX_DISPLAYED_WARNINGS` 100 with `REALTIME_WARNINGS_TRUNCATED` once, warnings still added while terminal) per the design's rule table, including the `resync` and `afterCompleted` folds and the `conflict`, `telemetry` and `completed` outputs.
    - `model/testing/run-event-arbitraries.ts`: an SL-2 lifecycle generator computing `rank × 1,000,000 + counter` (stage at counter 0, one RUNNING counter shared by progress, warnings and telemetry, `run.completed` at rank 6 counter 1, late progress after `CANCELLED`), built on `@simtj/contracts/testing`.
    - Example tests: in-order lifecycle → `SUCCEEDED`; duplicate `run.stage` → `STALE`; late progress after `CANCELLED` → `TERMINAL_IGNORED`; `afterCompleted` with `FINALIZING` → conflict.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.7, 3.8, 4.4, 4.5, 5.5, 6.6; design RT-6, RT-7, RT-8_

  - [x] 8.4 Write property test for rejected messages
    - **Property 8: Rejected messages never change the displayed state**
    - **Validates: Requirements 2.1, 2.3, 2.6**
    - File `model/process-message.property.test.ts`.

  - [x] 8.5 Write property test for the per-topic sequence guard
    - **Property 9: The reducer follows the per-topic sequence guard**
    - **Validates: Requirements 3.1, 3.2, 5.5, 5.6**
    - File `model/reducer-guard.property.test.ts`, against a reference model written in the test.

  - [x] 8.6 Write property test for order and duplication independence
    - **Property 10: Arrival order and duplication do not change the final status**
    - **Validates: Requirements 3.5**
    - File `model/reducer-order.property.test.ts`. Each run draws two permutation-and-duplication lists, giving 200 cases from the central budget.

  - [x] 8.7 Write property test for rank monotonicity and terminal absorption
    - **Property 11: The displayed status never moves backward, and terminal is absorbing**
    - **Validates: Requirements 3.3, 3.4, 3.6**
    - File `model/reducer-rank.property.test.ts`.

  - [x] 8.8 Write property test for authoritative folds
    - **Property 12: Authoritative reads fold by the documented rules**
    - **Validates: Requirements 4.4, 4.5, 6.6**
    - File `model/reducer-fold.property.test.ts`.

  - [x] 8.9 Write property test for warning deduplication
    - **Property 27: Warnings are kept once per sequence, in any arrival order**
    - **Validates: Requirements 3.8, 3.9**
    - File `model/reducer-warnings.property.test.ts`.

  - [x] 8.10 Implement `model/reconnect-policy.ts`
    - `RECONNECT_POLICY` and `reconnectDelayMs(attempt, random)` = `random() × min(30,000, 1,000 × 2^(n−1))`, `RangeError` outside 1..10.
    - Example tests: attempt 1 with `random = () => 0.999`; attempt 10 capped; attempt 0 and 11 throw.
    - _Requirements: 4.1, 4.2, 4.8_

  - [x] 8.11 Write property test for reconnect delays
    - **Property 13: Reconnect delays stay inside the full-jitter envelope**
    - **Validates: Requirements 4.2**
    - File `model/reconnect-policy.property.test.ts`, with a seeded random source generated by fast-check.

  - [x] 8.12 Implement `model/live.ts`
    - `LIVE_STALE_WINDOW_MS`, `ConnectionState`, `deriveLive` (`live`, `stale`, `nextChangeAtMs`), and `LiveLabelTracker` (`setLabel` only on change, one timer at `nextChangeAtMs`, `dispose` clears label and timer; the label type is `Extract<DataModeValue, 'LIVE'> | null`).
    - Example tests: label set at 29,999 ms after the last event and cleared at 30,000 ms; a terminal event clears the label in the same call.
    - _Requirements: 9.1, 9.2, 9.3, 9.5_

  - [x] 8.13 Write property test for the LIVE label
    - **Property 21: The LIVE label is set only while live, and cleared promptly**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6**
    - File `model/live.property.test.ts`, on a fake clock.

  - [x] 8.14 Implement `model/announcer.ts`
    - `announcerStep(state, input, nowMs)` with `ANNOUNCE_WINDOW_MS` 5,000: status changes, terminal statuses spoken at once and pending dropped, the 25, 50 and 75 milestones once each (highest crossed only on a jump), connection messages for `reconnecting` at attempt 1 and `offline`, and `wakeAtMs` for the window end.
    - Example tests: three changes in 2 s → one immediate and one at 5 s; terminal during an open window.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x] 8.15 Write property test for announcement rate limiting
    - **Property 22: Announcements are rate limited, terminal statuses are immediate**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**
    - File `model/announcer.property.test.ts`, on a fake clock.

  - [x] 8.16 Implement `model/run-state.ts`
    - `toRunStateSnapshot(core, nowMs)`: projects the Displayed_State plus `phase` (`resyncing` → `connecting`), `stale`, `outcome`, `error` and `connection`, omitting `authoritativeRun`, token, URL, client ID and S3 keys; validated against the shell's `RunStateSnapshotSchema` (X-13).
    - Example tests: a snapshot with a 200-vehicle sample and 100 warnings passes the schema; a `Run` with `resultManifestS3Key` does not leak the key.
    - _Requirements: 14.4; design RT-17, X-13_

- [x] 9. Realtime_Controller
  - [x] 9.1 Implement the connection helpers
    - `model/access-claims.ts` (`readAccessClaims`: unverified base64url payload decode, `sub`, `role` by the RT-5 rule, `exp`; `null` when malformed; doc comment says display decisions only), `model/live-access.ts` (`decideLiveAccess`), `model/client-id.ts` (`buildClientId` with 16 lowercase hex characters), `model/ws-url.ts` (`buildWsUrl`, `authorizerNameFor` → `simtj-<env>-authorizer`, every value `encodeURIComponent`).
    - Example tests for each, including a token with two groups → `role: null`.
    - _Requirements: 11.4, 11.5, 13.1, 13.9; design RT-2, RT-16_

  - [x] 9.2 Write property test for client IDs
    - **Property 4: Generated client IDs match the connect grant**
    - **Validates: Requirements 11.5**
    - File `model/client-id.property.test.ts`; the IoT wildcard matcher is written in the test.

  - [x] 9.3 Write property test for the WSS URL
    - **Property 23: The token travels only in its WSS query parameter**
    - **Validates: Requirements 11.4**
    - File `model/ws-url.property.test.ts`.

  - [x] 9.4 Implement `client/transport.ts` and the fake transport
    - `MqttTransport`, `MqttConnection`, `createMqttJsTransport()` (the only `mqtt` import; `protocolVersion: 5`, `clean: true`, `reconnectPeriod: 0`, `keepalive: 120`, `connectTimeout: 10_000`, `resubscribe: false`, QoS 1 subscriptions, `onClose` reasons).
    - `client/testing/fake-transport.ts`: a scripted transport that records connects, subscriptions and `end()` calls and injects messages and drops.
    - Example tests of the adapter options with a mocked `mqtt.connect`.
    - _Requirements: 4.1, 14.6; design RT-7_

  - [x] 9.5 Implement `client/log.ts`
    - `REALTIME_LOG_FIELDS` and `toRealtimeLogEntry(category, fields)`: allowlist, then the shell's `sanitizeEntry`.
    - Example tests: a token or message body passed in is not in the entry.
    - _Requirements: 12.4_

  - [x] 9.6 Write property test for TypeScript log sanitizing
    - **Property 24: TypeScript realtime logs never carry tokens, emails or subjects**
    - **Validates: Requirements 12.2, 12.3, 12.4, 12.5**
    - One fast-check test `services/realtime/src/log.property.test.ts` over `buildAuthorizerLogLine` and `buildPublishFailureLogLine`, and one `apps/web/src/features/realtime/client/log.property.test.ts` over `toRealtimeLogEntry` with `sanitizeEntry`; same tag.

  - [x] 9.7 Implement `client/controller-core.ts`
    - `createControllerCore(deps & platform, publish)` with the design's phases: `getAccessToken()` and `readAccessClaims`, `decideLiveAccess` before any read or connect (denied → no read, no connection, no snapshot); initial `runs.get` folded with `resync` before subscribing; terminal → `final`; connect with `buildClientId` and `buildWsUrl`, subscribe both topics; resync after every connect with a 64-message queue applied after the fold; the Reconnect_Policy cycle to `offline`; `reconnect()` and `retryLoad()`; `NOT_FOUND` or `FORBIDDEN` on resync stops the policy; `run.completed` → `verifying`, `afterCompleted` fold, `realtime.replayReady` plus unsubscribe and `end()` for `SUCCEEDED` with `resultManifestS3Key`, `failed` and `cancelled` outcomes, re-reads at 2, 4 and 8 s when not terminal; `realtime.telemetrySample` on each applied sample; `LiveLabelTracker` for `LIVE`; `bus.set('realtime.runState', …)` after each change, skipped when deep-equal; `UNAUTHENTICATED` from `getAccessToken()` → `shutdown()` and `offline`; a per-start generation number that discards late messages, timers and responses; `shutdown()` clears `LIVE` and every timer and writes `null` once when the slot holds its `runId`. Client log categories through `toRealtimeLogEntry`.
    - Example tests with the fake transport, a stub Api_Client and a fake clock: drop and reconnect at attempt 2 with a `RUNNING` resync; resync `GET` 503 withholds progress; messages before the resync `GET` resolves are applied after the fold; ten failed attempts → `offline`; completed `SUCCEEDED` read → one `realtime.replayReady` and `end()`; `FAILED` and `CANCELLED` emit no `realtime.replayReady`; no token in the logger, the bus, `localStorage` or `sessionStorage`.
    - _Requirements: 4.1, 4.3, 4.6, 4.7, 4.8, 5.6, 6.1, 6.2, 6.4, 6.5, 6.6, 9.1, 9.2, 9.5, 11.1, 11.3, 11.4, 13.2, 13.4, 14.3, 14.4, 14.6, 14.7, 14.9_

  - [x] 9.8 Add make-before-break token refresh to `client/controller-core.ts`
    - Refresh timer at `claims.exp − 240` s: `getAccessToken()`; a later `exp` opens a second connection with a new client ID, subscribes, resyncs through `GET /runs/{runId}`, then ends the old connection, with both feeding the same reducer; the same `exp` re-arms after 30 s until `exp − 30`; a failed new connection leaves the old one to the normal policy. The Connection_Indicator stays `Connected` and `LIVE` does not change during a planned refresh.
    - Example tests: a refreshed token → two connects, one `end()` of the first, no `reconnecting` snapshot, no duplicate applied event; `disconnectAfterInSeconds` drop → reconnect with the current token.
    - _Requirements: 11.1, 11.2, 4.3; design RT-9_

  - [x] 9.9 Implement `client/registry.ts`, `client/controller.ts` and the public export
    - `activeControllers` and `commandsFor(runId)` (module-private); `makeRealtimeControllerFactory(platform)` returning `{ start(target?), stop() }` with the handle semantics table (same `runId` → no effect, another `runId` → stop first, exceptions caught and logged `REALTIME_START_FAILED`, idempotent `stop`); `PRODUCTION_PLATFORM` (`createMqttJsTransport`, `performance.now`, `setTimeout`, `Math.random`, `crypto.getRandomValues`, `setDataModeLabel('realtime', v)`); `createRealtimeController: RealtimeControllerFactory`. `index.tsx` adds the named export.
    - Example tests: host-style `start()` without a target and `start({ projectId, runId })` both start (X-12); the factory output renders no DOM node; `index.tsx` exports `createRealtimeController`; a Player token → no `GET`, no connect; the handle kept across a route change to `/playback?runId=` keeps one connection and delivers `realtime.telemetrySample` on the bus.
    - _Requirements: 14.1, 14.2, 14.6, 14.7, 14.8, 14.9, 13.2; design RT-15, RT-18, X-12_

  - [x] 9.10 Write property test for the Run_State_Channel
    - **Property 29: The Run_State_Channel mirrors the controller state and carries no secret**
    - **Validates: Requirements 14.3, 14.4**
    - File `client/controller-core.property.test.ts`, with the fake transport, a stub Api_Client and a fake clock.

  - [x] 9.11 Write property test for start and stop
    - **Property 30: Start and stop keep exactly one connection for the right run**
    - **Validates: Requirements 13.1, 14.2, 14.6, 14.7, 14.8, 14.11**
    - File `client/controller.property.test.ts`, through `makeRealtimeControllerFactory` with the fake transport.

- [x] 10. Checkpoint: browser model and controller
  - Run `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck`, `pnpm --filter @simtj/web lint` and `pnpm --filter @simtj/realtime test`. Ensure all pass, and ask the user if questions arise.

- [x] 11. Run_Status_Panel and Stored_Run_View
  - [x] 11.1 Write the catalog key list and the bilingual values for the X-04 and X-14 request
    - `ui/catalog-keys.ts` exports `REALTIME_CATALOG_KEYS` (the design's list: `status.*`, `announce.*`, `connection.*`, `reconnect`, `lastKnown`, `stale`, `telemetryNote`, `replayHandoff`, `openReplay`, `liveNotConnected`, `runFailed`, `runCancelled`, `failure.*`, `liveUnavailableForRole`, `storedStatus`, `simulatedNote`, `title`). The `en-US` values are the requirement texts; the `es-MX` values (for example `openReplay` "Abrir repetición", `liveNotConnected` "El progreso en vivo no está conectado.") go into the `web-shell-agent` catalog PR, which this task does not edit.
    - `ui/catalog-keys.test.ts`: every key exists with a non-empty value in both shell catalogs.
    - _Requirements: 13.5; design X-04, X-14_

  - [x] 11.2 Implement `ui/useRunState.ts`, `ui/useStoredRun.ts`, `ui/ConnectionIndicator.tsx` and `ui/ReplayLink.tsx`
    - `useRunState(runId)` returns the `realtime.runState` value only when its `runId` matches; `useStoredRun(runId)` runs `runs.get` once per panel open; the Connection_Indicator shows `Connected`, `Reconnecting (attempt {n} of 10)` or `Offline` as text with an `aria-hidden` icon and the "Reconnect" button calling `commandsFor(runId)?.reconnect()` while offline; `ReplayLink` is a router link to `/projects/{projectId}/playback?runId={runId}` with `realtime.openReplay`.
    - Component tests for each.
    - _Requirements: 4.8, 6.3, 9.4, 13.7_

  - [x] 11.3 Implement `ui/StoredRunView.tsx`
    - Stored status labelled "Stored status", `realtime.liveUnavailableForRole` while not terminal, 6.4 or 6.5 copy for `FAILED` or `CANCELLED`, one `realtime.replayReady { runId, projectId, correlationId }` and the `ReplayLink` for `SUCCEEDED` with `resultManifestS3Key`; no Connection_Indicator, no "Reconnect" button, no telemetry text, never `LIVE`.
    - Component tests: Player with `RUNNING` and with `SUCCEEDED`, in `en-US` and `es-MX`.
    - _Requirements: 13.3, 13.5, 13.6, 13.7, 13.8_

  - [x] 11.4 Implement `ui/RunStatusPanel.tsx` and the default feature entry
    - View choice from `decideLiveAccess(useCurrentRole())` and `useRunState(runId)`: Stored_Run_View when denied; live and final views from the snapshot only; stored status plus `realtime.liveNotConnected` with no connection when allowed and no snapshot. Live view: heading, `<dl>` with status, `<progress>` with `aria-valuetext`, Connection_Indicator, warnings by `sequence`; "Last known status, not live" while reconnecting or offline; "No live updates for 30 seconds" while `stale`; the telemetry note with `formatNumber`; the fixed simulation-output note and `claimSimulatedLabel('realtime')` on mount; final copy for `replayReady` (`realtime.replayHandoff` + `ReplayLink`), `failed` (`realtime.failure.<category>`, `errors.reference`) and `cancelled`; `loadFailed` with `ErrorMessage` and "Try again" calling `commandsFor(runId)?.retryLoad()`; the announcement scheduler over successive snapshots through `announce()` with polite priority. `index.tsx` default `RealtimeFeature` renders the panel.
    - Component tests from injected snapshots: each view, each copy above, the 14.10 view with the transport never called, and announcements on a fake clock.
    - _Requirements: 4.7, 4.9, 5.7, 6.3, 6.4, 6.5, 6.7, 9.3, 9.4, 10.1, 10.2, 10.3, 10.4, 10.5, 14.5, 14.10_

  - [x] 11.5 Write the accessibility test for the panel
    - `ui/RunStatusPanel.browser.test.tsx` under Vitest browser mode (`pnpm --filter @simtj/web test:browser`, WS-8): `axe-core` reports zero `serious` or `critical` violations for the live, final, offline and stored views, and status, progress and connection text are reached in keyboard focus order.
    - _Requirements: 10.6_

  - [x] 11.6 Write property test for role-based live access
    - **Property 26: The browser tries a live connection exactly for roles granted run.viewLive**
    - **Validates: Requirements 13.1, 13.2, 13.4, 13.10**
    - File `ui/live-access.property.test.tsx`: fast-check over `ROLES ∪ { null }` for `decideLiveAccess`, then, per Role, the panel with a controller from `makeRealtimeControllerFactory` started as the Realtime_Host would, with a stubbed Auth_Module, Api_Client and fake transport.

- [x] 12. Local G4 harness and dev check script
  - [x] 12.1 Implement the local broker harness `src/testing/local-broker.ts`
    - Exported through `./testing`: an `aedes` broker on a `ws` server bound to `127.0.0.1` on a random port. The upgrade request's query string is turned into an IoT authorizer event and passed to the real `createAuthorizerHandler` (local JWKS from 3.2, memory lookups seeded per test). The connection is refused on `isAuthenticated: false`; otherwise the returned policy documents are enforced for connect client ID, subscribe and publish, with the explicit Deny winning. `createLocalIotDataPort(broker)` implements `IotDataPort` by injecting into the broker, so the real `createRunEventPublisher` publishes into it.
    - `test/local-broker.test.ts` with an mqtt.js client: a Player member is refused while Scenario Runner, Scenario Admin and Admin members connect; a connected client's publish to its own Events_Topic is rejected; a subscription to another run's topic fails. This is the local analogue of 1.10 and 1.15, not a substitute for them.
    - _Requirements: 1.4, 1.5, 1.6, 1.15; design E2E-3 alignment with `integrated-e2e`_

  - [x] 12.2 Write the local G4 test
    - `apps/web/src/features/realtime/client/g4-local.test.ts` (Node environment): starts the harness, starts a controller from `makeRealtimeControllerFactory` with the real `createMqttJsTransport`, a stub Api_Client backed by an in-memory `Run` and a token from the local JWKS for a member Scenario Runner. The real publisher sends `run.stage` (`RUNNING`), `run.progress` 25 and 60 and a `run.telemetry` sample; the test asserts the `realtime.runState` snapshots show `RUNNING` and 60 and that `LIVE` is set. A second publisher instance then sends an older `run.progress` (lower `sequence`) and a direct broker publish replays the 25 event; the displayed state stays at 60. `run.completed` with `SUCCEEDED` plus a stored `SUCCEEDED` run gives one `realtime.replayReady` and a closed connection. The final snapshot renders in `RunStatusPanel` with the replay copy.
    - _Requirements: 3.1, 3.5, 6.1, 6.2, 9.1, 14.2, 14.4; gate G4 (local)_

  - [x] 12.3 Write the dev check script `scripts/dev-authz-check.ts`
    - Connects with mqtt.js to the dev endpoint with real tokens for four test users with the four Roles, all members of one project, asserts the Player is refused and the other three connect, that a publish to the own Events_Topic is rejected and that a subscription to another run's topic fails, and runs at least 50 cold and warm connects, reading `durationMs` from the authorizer log lines and printing p50, p95 and max. Without credentials it exits with "skipped: needs a human-approved dev deploy" and a non-zero code; it is never run from an agent session. A unit test covers the percentile function and the skip path.
    - _Requirements: 1.10, 1.11, 1.15_

- [x] 13. Documentation and measurements
  - [x] 13.1 Write `services/realtime/README.md`
    - The topic scheme, the ID patterns and `ENV_NAMES` from `topics.ts`, the allowed authorizer policy shape, the publisher ARN pattern `topic/simtj/<env>/projects/*/runs/*`, the authorizer name rule `simtj-<env>-authorizer`, the WSS URL form, the Python API of X-09, and the 300 s revocation lag (R-02). `src/readme.test.ts` fails when the README patterns differ from the `topics.ts` constants.
    - _Requirements: 7.6_

  - [x] 13.2 Write `services/realtime/MEASUREMENTS.md`
    - `scripts/measure-authorizer.ts` runs the handler in-process 50 times (cold container simulated by a new handler per run, plus warm runs) with the local JWKS and memory lookups and prints p50, p95 and max. Record measured numbers only, each with date, Node version, machine and command: that local handler timing (labelled local, not 1.11), the 200-vehicle telemetry payload bytes from 6.1, the realtime chunk gzip size from `pnpm --filter @simtj/web build`, and the Property 10 and local G4 test runtimes. The dev authorizer p95 of 1.11, publish latency and the telemetry message count and cost per run (R-05) stay as rows marked "not run: needs a human-approved dev deploy (IR-013)" and are never filled with an estimate.
    - _Requirements: 1.11; design R-01, R-05, R-07_

- [ ] 14. Gate G4 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv run pytest`, `uv run ruff check .`, `pnpm --filter @simtj/web test:browser` and the local G4 test of 12.2. Confirm in the PR that, against the local `aedes` broker running the real Iot_Authorizer decision, authorized progress events were displayed through `realtime.runState`, a Player was refused, and stale and replayed sequences were ignored. No deploy is made. List every IR-013 amendment row (X-03, X-08), contract gap (X-01, X-02), `web-shell-agent` request (X-04, X-05, X-12, X-13, X-14, the ESLint override) and `geo-agent` confirmation (X-15) still open, state that 1.10, 1.11, 1.15 and the cloud G4 run remain open until a human-approved dev deploy, and report what actually ran. Ensure all pass, and ask the user if questions arise.
  - Status (realtime-agent, 2026-11-11), left unticked on purpose. Passed, exit 0: `@simtj/realtime` test, typecheck, lint, build; `@simtj/web` test, typecheck, lint, build, `test:browser`; `uv run pytest services/realtime/python`; `uv run ruff check .`; `uv run ruff format --check .`; root `pnpm typecheck`, `pnpm lint`, `pnpm build`; the local G4 test. Not satisfied: root `pnpm test` passed in 2 of 7 runs and failed in the others on 5 s test timeouts under full-monorepo parallel load (one was this spec's Property 26 test, now given a 60 s timeout; the rest are in `services/api`, `services/simulation`, `packages/geospatial` and the `apps/web` lint fixtures, owned elsewhere). Not run: `pnpm install --frozen-lockfile` and `uv sync --locked` on a clean clone (ran `pnpm install` and `uv sync --frozen` in the worktree), and the cloud items 1.10, 1.11, 1.15 and the cloud G4 run (need a human-approved dev deploy, IR-013).
## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the example and boundary tests follow the design's per-requirement table.
- Task 1.1 is a shared-file task and merges before any task that imports its dependencies. The prerequisite tests of 1.2 and 1.3 must pass before task 2 starts, and the shell prerequisite test of 1.4 before task 8.
- Criteria 1.10, 1.11 and 1.15 and the cloud G4 run are human-run after a human-approved deploy, with the script of 12.3; the plan verifies their local equivalents only.

- [x] 15. Terminal state without reload (live bug fix, Requirement 21)
  - [x] 15.1 Reducer sets `completed` when any applied event first makes the status terminal; the controller verifies on it (Root cause: the terminal `run.stage` made `run.completed` TERMINAL_IGNORED, so no verification ran)
    - Test: `controller-producer-sequence.test.ts` (real producer sequence)
    - _Requirements: 21.1, 21.6_
  - [x] 15.2 Fallback poll of `GET /runs/{runId}` with 5 s to 30 s backoff on stale, progress 100 %, offline and exhausted re-reads; log dropped events
    - Tests: `controller-producer-sequence.test.ts` (fake clock), `controller-core.test.ts`
    - _Requirements: 21.2, 21.3, 21.4, 21.5_
  - [x] 15.3 Component test: replay link without reload
    - Test: `RunStatusPanel.live-terminal.test.tsx`
    - _Requirements: 21.6_
## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4"] },
    { "id": 2, "tasks": ["2.1", "2.4", "3.1", "3.2", "3.7", "4.2", "5.1", "6.1", "8.10", "8.12", "8.14", "9.4", "9.5", "11.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "3.3", "3.4", "3.6", "4.1", "5.2", "5.5", "6.2", "6.3", "8.1", "8.11", "8.13", "8.15", "9.1", "9.6"] },
    { "id": 4, "tasks": ["3.5", "3.8", "4.3", "5.3", "5.4", "5.6", "8.2", "8.3", "8.16", "9.2", "9.3"] },
    { "id": 5, "tasks": ["3.9", "3.10", "3.11", "4.4", "4.5", "4.6", "5.7", "8.4", "8.5", "8.6", "8.7", "8.8", "8.9"] },
    { "id": 6, "tasks": ["9.7", "12.1", "12.3", "13.1"] },
    { "id": 7, "tasks": ["9.8"] },
    { "id": 8, "tasks": ["9.9", "9.10"] },
    { "id": 9, "tasks": ["9.11", "11.2"] },
    { "id": 10, "tasks": ["11.3"] },
    { "id": 11, "tasks": ["11.4"] },
    { "id": 12, "tasks": ["11.5", "11.6", "12.2"] },
    { "id": 13, "tasks": ["13.2"] }
  ]
}
```
