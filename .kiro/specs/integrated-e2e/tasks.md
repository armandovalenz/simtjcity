# Implementation Plan: integrated-e2e

> **Owner:** `integration-owner` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `integration-owner` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`integrated-e2e` is built as one private workspace package, `@simtj/e2e`, under `tests/e2e/`, with the layout of design "Package layout". It holds the E2E_Harness (Playwright), the pure helpers that decide pass or fail (Vitest and fast-check), the Local_Substitutes, the Cleanup_Script and the Trace_Generator. Tasks run in dependency order, and each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the `tests/e2e` package skeleton with the contract prerequisite test, the local and cloud configuration models, the Mode_Resolver with its cloud gating, the egress guards and the child-process credential environment.
2. Build the pure helpers with their properties: Expected_Outcome over `authorize` and the Matrix_Test core, the Manifest_Verifier, Delta_Oracle, Display_Check, findings and wording checks, the Trace_Generator, the Gate_Verdict with test statuses and measurements, the cleanup core (`findProjectResidue`, `stepDeletion`, selection, summary), the Route_Catalog and route drift normalizer, the sequence, snapshot, bundle-scan, axe and demand-guard checks, the source and quarantine lints, and the Evidence_Report builder with sanitizer and reporter. Close with the pure helper checkpoint.
3. Build the Local_Substitutes (MinIO and DynamoDB Local with their self-test from the synthesized template including `ProjectItemsIndex`, `identity-fake`, `lambda-host`, `apigw-fake`, `sfn-fake` reading the real ASL, `iot-fake` with `aedes` and the real Iot_Authorizer, `agentcore-fake` with the Recorded_Model, `ssm-fake`, the `web-server` for `dist-test/`), then the Runner_Bridge and the Local_Stack wiring.
4. Build the Session_Manager, Api_Client, per-project demand helper, polling helpers, page helpers with catalog-resolved names in both Supported_Locales, and the shared fixtures. Close with the local stack checkpoint.
5. Write the Playwright specs: the `checks` project and the Vertical_Slice, then the negative, truthfulness, RBAC (Matrix_Test and isolation), accessibility, editor keyboard (E2E-18) and fallback specs. Close with the local specs checkpoint.
6. Build the Cleanup_Script (drain, `DELETE`, poll `/deletion`, 1,200 s bound, local cascade scan oracle), the 24-hour sweep and the 7-day stranded re-sweep, then the Cloud_Mode wiring, the measured numbers in the Evidence_Report, the traceability self-check, and close with the gate G6 checkpoint.

**Helper checklist.** Every task that writes a module under `tests/e2e/src/` applies these steps, and the task text does not repeat them:

- Keep decision functions pure: no `node:fs`, no network, no `Date`, no `Math.random`, no `process.env` read. Clocks (`HarnessClock`), ID sources, clients and file readers are injected. Only `global-setup.ts`, `global-teardown.ts`, `scripts/*.ts`, the fixtures and the substitutes touch the environment.
- Import every shared shape and constant from `@simtj/contracts` (and the realtime exports from `@simtj/realtime`); never redeclare one. Suite-local shapes (Slice_Config, Route_Catalog, Local_Substitute manifest, Evidence_Report, Trace_Matrix, Quarantine_List) each have one Zod schema and are parsed at load.
- Raise suite failures only with the codes of design "Error Handling", as strings in the failure message and the Evidence `reason`. Log `code`, `correlationId` and `retryable` of an error response; never a token, password, presigned URL, success body or full prompt.
- Write example tests per helper (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code, and a boundary test where design "Example and edge-case tests" names one.
- Verify: `pnpm --filter @simtj/e2e test:unit`, `pnpm --filter @simtj/e2e typecheck` and `pnpm --filter @simtj/e2e lint` exit 0.

**Spec checklist.** Every task that writes a Playwright file (`*.spec.ts`) applies these steps, and the task text does not repeat them:

- Import `test` and `expect` only from `src/fixtures.ts`, so the Injected_Clock, Egress_Guard, Session_Manager, Api_Client, evidence and demand fixtures apply to every test.
- Locate elements by `getByRole` with accessible names resolved from the Message_Catalog of the context's locale (E2E-19); use a `data-testid` only if `config/selectors.md` lists it. No hardcoded UI string.
- Name each `test.step` `'<REQ id>.<criterion> <title>'` and tag each test with the Req_Tag of every criterion it checks. Sign in each step as the E2E_Test_User its criterion names (2.13).
- Wait only with `expect.poll` with an explicit interval, and compare a harness duration to a bound only through the five allowed bound helpers (12.3). Skip only with `test.skip(cond, '<REASON>')`.
- Create every project with the `{e2eRunId}-` prefix through the Api_Client, so the run ledger records it for the Cleanup_Script.
- Verify: `pnpm --filter @simtj/e2e lint` and `pnpm test:e2e` exit 0 in Local_Fixture_Mode (`SIMTJ_E2E_MODE` unset, no AWS credential variables), after the credential-free prerequisites `pnpm build`, `pnpm --filter infrastructure synth`, `pnpm --filter @simtj/web build` and `pnpm --filter @simtj/web build:test` (with `SIMTJ_TEST_BUILD=1` and the local E2E_Client ID) and with Docker able to run the `linux/arm64` Sumo_Runner image. A single project runs with `pnpm --filter @simtj/e2e test -- --project <name>`.

**Property tests.** All 35 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test, in TypeScript with fast-check under Vitest, in its own file named `<module>.property-<N>.test.ts` beside the unit under test in `tests/e2e/src/`, and all run in `pnpm --filter @simtj/e2e test:unit`. Tests sit in `describe('Feature: integrated-e2e')` with the title `Property N: <title> (Validates: Requirements X.Y)`, the tag comment `// Feature: integrated-e2e, Property N: <property text>`, and a Req_Tag `// @req REQ-INTEGRATED-E2E-NN` for the same criteria. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's root `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`, `fc.configureGlobal`), which `tests/e2e/vitest.config.ts` lists in `setupFiles`. No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Property 30 enumerates its 8 Role × membership points exhaustively in one loop inside the same test and adds the generated cases, so it needs no budget override. Generators for shared shapes come from `@simtj/contracts/testing`; suite shapes (project listings, deletion observations, prior Evidence_Reports, route catalogs, test sources, storage states) come from `tests/e2e/src/testing/arbitraries.ts`, bounded by the Contract_Constants. Properties 5, 29 and 34 drive their flow against an in-memory fake client, never the network. A shrunk counterexample becomes a committed example test once fixed. The Playwright specs are integration tests with the fixed Slice_Config, not property tests.

**Path ownership.** `integration-owner` edits only `tests/e2e/**`. It edits nothing under `packages/**`, `services/**`, `apps/**`, `containers/**`, `infrastructure/**`, `.github/**`, `scripts/**`, `fixtures/**`, `.kiro/steering/**`, root workspace manifests (`package.json`, `pnpm-workspace.yaml`, `.gitignore`, `tsconfig.base.json`, `eslint.config.js`) or this spec's `requirements.md` and `design.md`. CI jobs, the routes export, CDK roles and outputs, the Slice_Config values and zone fixture, the evaluation recordings, other specs' test hooks and readouts, and Req_Tags in other specs' tests are requests below. Other packages' code, fixtures, catalog JSON and build outputs are read-only inputs. Follow the `agent-coordination` steering for branch naming (`feat/integrated-e2e-<task>`).

**Requests to other owners.** These are consumed only after they merge; the contract prerequisite test (task 1.1) and the substitute self-tests (task 11.11) fail naming each missing item with its request ID.

- `infra-agent` (repo-scaffold and infrastructure-security, serialized): R-RS-1 (`tests/e2e` as `@simtj/e2e` in `pnpm-workspace.yaml`, `test:e2e` pointing at `tests/e2e/playwright.config.ts`, `tests/e2e/.output/` in the root `.gitignore`, `@simtj/e2e` `test:unit` in `pnpm test` and `lint:e2e` in `pnpm lint`); `@playwright/test`, `@axe-core/playwright`, `fast-check`, `zod`, `aedes`, `mqtt-packet`, `aws-jwt-verify` and the `@aws-sdk/*` clients the suite uses in the pnpm `catalog`; R-INF-1 (`e2e-local`, `e2e-trace` and the protected `e2e-cloud` workflow with `approvedBy`, `SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud`, OIDC trust only for `environment:e2e-cloud`, prior-evidence download with 7-day retention); R-INF-2 (`key` field in E2E_Users_Secret); R-INF-3 (`routes.generated.json` through `pnpm --filter infrastructure routes:export`); R-INF-4 (read-only `e2e-cloud` role grants and the `simtj_dev_evaluation` output); R-INF-5 (E2E_Client ID output, dev CORS for `https://127.0.0.1:4173`); R-INF-6 (importable Fallback_Seeder check and prefix rule).
- `geo-agent`: R-GEO-1 (Slice_Config box, `edgeId` or `junctionId` and phase, disconnected stops, Demand_Inputs against the Zona_Rio_Zone_Fixture, A-08); R-GEO-3 with `simulation-agent` (`prepare-network` and `build-demand` honour `AWS_ENDPOINT_URL_S3` and `AWS_ENDPOINT_URL_DYNAMODB`).
- `simulation-agent`: R-SIM-1 (FsBlobStore key-to-path rule and `run-input.json` as a stable interface, `cli local` for any project and run ID); R-SIM-2 (`GET /runs/{runId}/results` presigns every manifest-listed key).
- `realtime-agent`: R-RT-1 (test-usable exports of `createAuthorizerHandler`, `decideConnection`, `buildRunTopics`, `authorizerNameFor`, with an injected `TokenVerifier`).
- `web-shell-agent` and feature owners: R-WS-1 (loopback `apiBaseUrl` and `iotEndpoint` in the test build, repeatable `establish`, stable Message_Catalog JSON path); R-WS-2 (accessible names for Label_Bar entries, mode label and run status); the `data-testid` allowances `map-canvas` (`map-editor-agent`) and `playback-canvas` (`3d-agent`) listed in `config/selectors.md`.
- `3d-agent`: R-3D-1 (test-build-only playback clock seconds, rendered vehicle count and frame timestamp sampler). `map-editor-agent`: R-ED-1 (keyboard box drawing; agreement that the five `2d-editor` keyboard-only criteria live under `tests/e2e/editor/`). `comparison-agent`: R-SC-1 (row and column headers, accessible "Not comparable" disclosure).
- `evaluation-agent`: R-EV-1 (recordings `e2e-slice` and `e2e-incomparable`, Recorded_Model selected only by a non-deployed configuration); R-EV-2 with `contracts-agent` (Winner_Wording_List under `packages/contracts/fixtures/wording/`); R-EV-3 (`promptVersion` and `usage` on `EvaluationRequestView`).
- Every spec owner (R-04): Req_Tags on the tests that cover their P0 requirements, so `trace:check` can pass without advisory mode.
- Open decisions D-03, D-06, D-07, D-09 and D-10 and the requirements amendment for D-03 (X-02) are for the spec owner; this plan implements the stated defaults and does not edit `requirements.md` or `design.md`.

No task deploys anything, starts a watch process or a dev server, or runs Cloud_Mode. Every command is single-shot, as listed in `.kiro/steering/tech.md`; the Local_Stack containers started by `pnpm test:e2e` are stopped by its global teardown.

## Tasks

- [ ] 1. `tests/e2e` skeleton, configuration, mode resolution, guards and credentials
  - [x] 1.1 Configure `@simtj/e2e` and the contract prerequisite test
    - `tests/e2e/package.json` (private, `@simtj/e2e`): dependencies `@simtj/contracts` and `@simtj/realtime` (`workspace:*`); dev dependencies `@playwright/test`, `@axe-core/playwright`, `vitest`, `fast-check`, `zod` (`catalog:`); scripts `test: playwright test --pass-with-no-tests`, `test:unit: vitest run`, `typecheck`, `lint`. `tsconfig.json` extends `../../tsconfig.base.json` (strict). `vitest.config.ts` with `../../vitest.setup.ts` in `setupFiles`, `environment: node`, `watch: false`, `include: ['src/**/*.test.ts']`. `playwright.config.ts` with the design "Playwright configuration" settings (`retries: 1`, `workers: 1`, `fullyParallel: false`, `forbidOnly: true`, `testIgnore`, `outputDir: '.output/playwright'`, retain-on-failure artifacts, `locale: 'en-US'`) and the eight projects of design "Playwright projects" with their dependencies and the `cleanup` teardown of `checks`. `tests/e2e/.gitignore` with `.output/`.
    - Create the directories of design "Package layout" with a `README.md` naming `integration-owner`.
    - `src/contract-prerequisites.test.ts` imports every name of design "Data Models" from `@simtj/contracts` and `buildRunTopics`, `authorizerNameFor`, `createAuthorizerHandler` and `decideConnection` from `@simtj/realtime`, and fails naming each missing one with its request ID (R-RT-1, R-EV-2). It must pass before task 2 starts.
    - Verify: `pnpm install --frozen-lockfile`, `pnpm --filter @simtj/e2e test:unit` and `pnpm --filter @simtj/e2e test` exit 0.
    - _Requirements: 1.1, 12.5; design E2E-14, R-RS-1_

  - [x] 1.2 Write the local configuration models and files
    - `src/local/model.ts`: Zod schemas for Slice_Config (reusing `AxisAlignedBoxSchema`, `[longitude, latitude]`, inside the Fixture_Boundary, under 4 km²; `operation` as `REVERSE_DIRECTION` or `SET_SIGNAL_PHASE`; `seed`, `alternateSeed`, `durationSeconds`, `checkSimTimeSeconds`, `demand`, `failedRun`), the Local_Substitute manifest (exactly the ten names and the ten replaced services of 1.3) and `config/local.json` (ports, region, image digests, project timeouts, `demandBuildBoundSeconds` 900/1,800, `runBoundSeconds` 900/2,700, `cleanupDeletionBoundSeconds` 1,200, bucket names, no secrets).
    - Commit `config/slice.json` with the R-GEO-1 values, `config/substitutes.json` and `config/local.json`; `config/selectors.md` with the two proposed allowances and their owners.
    - Example tests: the committed files parse; a manifest naming Mosquitto or omitting any of the ten names fails; a Slice_Config with a generated seed field or a box over 4 km² fails.
    - _Requirements: 1.3, 1.6, 2.7, 12.1; design A-05, A-08, A-21_

  - [x] 1.3 Write the cloud configuration models
    - `src/cloud/cloud-endpoints.ts` `parseDevOutputs` (pure, `E2E_CLOUD_OUTPUTS_INVALID` naming the missing output) and `src/cloud/secret.ts` `parseE2eUsersSecret` (`{ users: [{ key, username, password, group }] }`, `key` in `User_A`..`User_E`, `group` equal to `E2E_USER_ROLES[key]`). `src/identity/e2e-users.ts` with `E2eUserKey` and `E2E_USER_ROLES`. No AWS client in this task.
    - Example tests: a complete output set parses; a missing E2E_Client ID fails; a secret where User_B and User_E share a group but lack `key` fails (R-INF-2).
    - _Requirements: 1.7, 2.1_

  - [ ] 1.4 Implement `resolveMode`, the global setup abort path and the cloud skip
    - `src/mode/resolve-mode.ts` `resolveMode(env)` with the evaluation order of design "Mode_Resolver and guards"; `AWS_CREDENTIAL_VARS`; Cloud_Approval as non-blank `SIMTJ_E2E_APPROVED_BY` and `SIMTJ_E2E_CI_ENVIRONMENT === 'e2e-cloud'`.
    - `global-setup.ts` calls `resolveMode(process.env)` first, generates `e2eRunId` (`e2e-<uuid v4>`), and on `abort` writes the code to stderr and throws before any secret read, token request or substitute start. `src/fixtures.ts` starts with an auto `mode` fixture that calls `test.skip(true, 'CLOUD_MODE_NOT_APPROVED')` on `skip-cloud`.
    - Example tests: `AWS_PROFILE=dev` in local aborts; `SIMTJ_E2E_ENV=demo` in cloud aborts; a whitespace-only approver skips; spies prove the secret reader and token source are not called on the `E2E_ENV_NOT_ALLOWED` path.
    - _Requirements: 1.1, 1.4, 1.7, 1.8, 1.9, 2.10_

  - [x] 1.5 Write property test for mode resolution
    - **Property 1: Mode resolution and cloud gating**
    - **Validates: Requirements 1.1, 1.4, 1.7, 1.8, 1.9, 2.10**

  - [x] 1.6 Implement the Egress_Guard
    - `src/mode/egress-guard.ts`: `CLOUD_HOST_SUFFIXES`, `isCloudHost` (lowercase, strip trailing dot and port, suffix match), the `EgressLog` served on a per-run Unix socket, and `installBrowserEgressGuard(ctx, log)` routing `**/*` and aborting cloud hosts. `src/mode/egress-preload.mjs` (`--import` preload wrapping `dns.lookup` and `net.connect`) and `src/mode/egress_guard.py` (`socket.getaddrinfo` patch), both reporting to the log.
    - Example tests: a preload child process that resolves `sts.us-west-2.amazonaws.com` records one entry and fails the lookup; a loopback connect records nothing.
    - _Requirements: 1.5; design E2E-7_

  - [x] 1.7 Write property test for cloud host classification
    - **Property 2: Cloud host classification**
    - **Validates: Requirements 1.5**

  - [ ] 1.8 Implement the child-process credential environment
    - `src/mode/credential-guard.ts` `buildChildEnv(parentEnv, localConfig, endpoints)` (E2E-8): drops every `AWS_*` variable of the parent, sets `AWS_ACCESS_KEY_ID=e2e-local-fake`, `AWS_SECRET_ACCESS_KEY=e2e-local-fake`, `AWS_REGION` from `config/local.json`, `AWS_SHARED_CREDENTIALS_FILE=/dev/null`, `AWS_CONFIG_FILE=/dev/null`, `AWS_EC2_METADATA_DISABLED=true`, one `AWS_ENDPOINT_URL_<SERVICE>` per substitute and `NODE_OPTIONS=--import <egress-preload.mjs>`; it throws if asked to pass `SIMTJ_ALLOW_FAKE_ENGINE`.
    - Example tests: a parent with `AWS_PROFILE` yields a child without it; the region equals the config value and appears in no source literal.
    - _Requirements: 1.3, 1.4, 1.5; design E2E-8_

- [x] 2. Expected_Outcome and the Matrix_Test core
  - [x] 2.1 Implement `src/rbac/expected-outcome.ts`
    - `expectedOutcome` (404 when `projectScoped`, not `simtj-admin` and not a member; else `authorize` with `isProjectMember: projectScoped ? isProjectMember : true`, 403 when not allowed), `matchesOutcome` (404 with `NOT_FOUND`, 403 with `FORBIDDEN`, `allowed` for any other status) and `expectedIotAllow` (`authorize('run.viewLive').allowed`).
    - Example tests: `studyArea.prepare` for Scenario Admin member is allowed; Player member on `run.cancel` is 403; Scenario Runner non-member is 404; Admin non-member is allowed.
    - _Requirements: 7.19, 13.6, 13.7, 13.8, 13.9, 13.13; design E2E-10_

  - [x] 2.2 Write property test for Expected_Outcome
    - **Property 28: Expected_Outcome follows authorize**
    - **Validates: Requirements 13.6, 13.7, 13.8, 13.9, 7.19**

  - [x] 2.3 Write property test for IoT authorization
    - **Property 30: IoT authorization matches run.viewLive**
    - Enumerate the 8 Role × membership points in one loop against `expectedIotAllow` and the imported `decideConnection`, then the generated run lookup and token outcomes.
    - **Validates: Requirements 13.13**

  - [x] 2.4 Implement `src/rbac/call-plan.ts`
    - `planMatrixCalls(routes)` with the Role → caller map (User_D, User_A, User_B, User_C), one call per membership state, the run-creator split for `usesRunCreator`, the Player substitution (`isRunCreator: false` for both member calls, recorded in the plan output, D-07), both membership states for `projectScoped: false` (E2E-10), and a distinct `targetKey` per destructive call for the TargetFactory.
    - _Requirements: 13.4, 13.5, 13.11_

  - [x] 2.5 Write property test for the call plan
    - **Property 27: Matrix call plan completeness**
    - **Validates: Requirements 13.4, 13.5, 13.11**

  - [x] 2.6 Implement `src/rbac/mismatch.ts` and `src/rbac/matrix-runner.ts`
    - `collectMismatches(results)` in plan order. `runMatrix(plan, client, snapshots)` awaits every planned call through an injected client (no early exit), takes `diffSnapshots` before and after each non-GET call whose Expected_Outcome is 404 or 403, then fails once with `RBAC_MATRIX_MISMATCH` and the mismatch table, and returns the `rbacMatrix` numbers (routes, calls, mismatches, `CURRENT_SCHEMA_VERSION`).
    - _Requirements: 13.10, 13.12, 13.15_

  - [x] 2.7 Write property test for mismatch collection
    - **Property 29: Mismatch collection is complete**
    - **Validates: Requirements 13.12**

- [x] 3. Result verifiers
  - [x] 3.1 Implement `src/verify/manifest-verifier.ts`
    - `verifyManifest(manifestJson, artifacts)`: `parseContract('ResultManifest')`, SHA-256 per `artifactChecksums` entry, `metrics.json` and at least one `trajectories/` key listed and present, every problem reported with kind `CONTRACT`, `CHECKSUM`, `MISSING` or `NOT_LISTED`, code `E2E_MANIFEST_UNVERIFIED` with the `runId`.
    - Example tests against the committed `packages/contracts/fixtures` result manifest and a `simulation-lifecycle` Zona Río Verified_Run fixture (read-only).
    - _Requirements: 3.5, 3.6, 3.7_

  - [x] 3.2 Write property test for manifest verification
    - **Property 9: Manifest verification**
    - **Validates: Requirements 3.5, 3.6, 3.7**

  - [x] 3.3 Implement `src/verify/delta-oracle.ts`
    - `oracleDeltas` (`candidate[m] - baseline[m]` per D-02 metric over parsed `RunMetrics`, importing nothing from `services/comparison`) and `checkDeltas` (`comparable: true`, one entry per candidate and metric, absolute tolerance 1e-9, `E2E_DELTA_MISMATCH` table).
    - _Requirements: 4.3, 4.4_

  - [x] 3.4 Write property test for the Delta_Oracle
    - **Property 10: Delta oracle agreement**
    - **Validates: Requirements 4.3, 4.4**

  - [x] 3.5 Implement `src/verify/display-check.ts`
    - `formatAtUnitPrecision(value, unit, locale)` with `Intl.NumberFormat` (p = 1 seconds, 0 vehicles, 2 stops, `signDisplay: 'exceptZero'`).
    - Example tests: `-0.04` seconds has no sign; `0.5` vehicles rounds as `Intl` does in the pinned Node; `es-MX` decimal separator.
    - _Requirements: 4.4_

  - [x] 3.6 Write property test for display precision
    - **Property 11: Display at unit precision**
    - **Validates: Requirements 4.4**

  - [x] 3.7 Implement `src/verify/findings-check.ts`
    - `checkFindings(report, comparison)`: each finding's `baseline`, `candidate` and `delta` equal a delta entry of the same `metric` and `candidateRunId`; every `evidenceRunIds` entry is the baseline or a candidate `runId`; one problem per path, `E2E_FINDINGS_MISMATCH`.
    - _Requirements: 4.5, 4.6_

  - [x] 3.8 Write property test for findings
    - **Property 12: Findings cite delta entries**
    - **Validates: Requirements 4.5, 4.6**

  - [x] 3.9 Implement `src/verify/wording.ts`
    - `normalizeForMatch` (NFD, strip Mn, NFC, casefold, collapse whitespace, matching `wording.py` `normalize`) and `findPhrases`; loaders for the Banned_Wording_List and Prediction_Wording_List from `packages/contracts/fixtures/wording/banned-wording.json` and the Winner_Wording_List file (R-EV-2); `E2E_WORDING_FOUND: <phrase>`.
    - _Requirements: 4.7, 6.3, 8.4_

  - [x] 3.10 Write property test for phrase detection
    - **Property 13: Phrase detection**
    - **Validates: Requirements 4.7, 6.3, 8.4**

- [x] 4. Trace_Generator
  - [x] 4.1 Implement `src/trace/requirements.ts` and `src/trace/tags.ts`
    - `parseRequirementHeadings(spec, file, text)` with the heading pattern of design "Trace_Generator"; `extractReqTags(file, text)` for the comment, title and annotation forms with the following `test(`/`it(`/`def test_` name; `isTestFile(path)` for `*.test.ts`, `*.spec.ts`, `test_*.py` outside `node_modules`, `.venv`, `.git` and `tests/e2e/.output`.
    - _Requirements: 10.1, 10.2_

  - [x] 4.2 Write property test for requirement headings
    - **Property 16: Requirement heading round trip**
    - **Validates: Requirements 10.1**

  - [x] 4.3 Write property test for Req_Tag extraction
    - **Property 17: Req_Tag extraction round trip**
    - **Validates: Requirements 10.2**

  - [x] 4.4 Implement `src/trace/matrix.ts` and `src/trace/render.ts`
    - `buildTraceMatrix` (sorted by ID, tests by file then name with null last, each tag once, `unmappedP0`, `unknownTags`), `renderMatrixJson` (sorted keys, 2-space, LF, trailing newline), `renderMatrixMd` (no timestamp, SHA or absolute path) and `checkStale(committed, rendered)`.
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x] 4.5 Write property test for Trace_Matrix determinism
    - **Property 18: Trace_Matrix determinism and order**
    - **Validates: Requirements 10.3, 10.7**

  - [x] 4.6 Write property test for trace gating
    - **Property 19: Trace gating**
    - **Validates: Requirements 10.4, 10.5**

  - [x] 4.7 Write `scripts/trace-matrix.ts` and the trace scripts
    - The CLI walks the repository root in sorted order, reads every `.kiro/specs/*/requirements.md` and test file, writes `traceability/matrix.json` and `matrix.md`, and exits 1 with `TRACE_P0_UNMAPPED` (one line per ID), `TRACE_UNKNOWN_REQ <file>` or, with `--check`, `TRACE_MATRIX_STALE`. Package scripts `trace` and `trace:check`.
    - Example test: two runs over a temporary fixture tree produce byte-identical output.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x] 4.8 Write property test for the stale check
    - **Property 20: Stale check**
    - **Validates: Requirements 10.6**

- [x] 5. Gate_Verdict, test statuses and measurements
  - [x] 5.1 Implement `src/evidence/gate.ts`
    - `computeGateVerdict` returning `MET` only for cloud, no abort code, a non-empty slice set all `passed` and none quarantined; otherwise `NOT_MET` with every applicable reason (`CLOUD_SLICE_NOT_RUN`, `SLICE_FAILED:<id>`, `SLICE_QUARANTINED:<id>`, `SLICE_FLAKY:<id>` per D-06, the abort code). Attachments are not an input.
    - _Requirements: 1.10, 11.8, 12.9_

  - [x] 5.2 Write property test for the Gate_Verdict
    - **Property 4: Gate verdict**
    - **Validates: Requirements 1.10, 11.8, 12.9**

  - [x] 5.3 Implement `src/evidence/statuses.ts`
    - `classifyTestStatus` (quarantined, skipped with reason, flaky, passed, failed; a non-empty reason for every status other than `passed`) and `overallResult(records)` (failure exactly when a non-quarantined test failed).
    - _Requirements: 11.4, 12.6, 12.7_

  - [x] 5.4 Write property test for test status classification
    - **Property 22: Test status classification**
    - **Validates: Requirements 11.4, 12.6, 12.7**

  - [x] 5.5 Implement `src/evidence/measurements.ts`
    - Nearest-rank `percentile` and `measured(value, reason)` (finite number with unit, or `null` with a non-empty reason; undefined, null, NaN and infinities give `null`). `LatencyRecorder` collecting samples per Route_Catalog template.
    - _Requirements: 11.5, 11.7_

  - [x] 5.6 Write property test for measurements
    - **Property 23: Measurements are measured or null**
    - **Validates: Requirements 11.5, 11.7**

- [ ] 6. Cleanup pure core
  - [x] 6.1 Implement `src/cleanup/residue.ts`
    - `findProjectResidue(projectId, items, objectKeys)`: an item is the project's when a string attribute equals the `projectId` or `PROJECTITEMS#<projectId>` or holds it as a whole `#`- or `/`-delimited segment; the `PROJECTDELETION#<projectId>` / `META` record is excluded; an object is the project's when its key starts with `projects/{projectId}/`.
    - Example test against a DynamoDB Local scan fixture with an untagged membership item (found) and the Project_Deletion_Record (ignored); `prj-ab` never matches `prj-abc`.
    - _Requirements: 15.7; design E2E-16_

  - [x] 6.2 Write property test for the cascade residue oracle
    - **Property 32: Cascade residue oracle**
    - **Validates: Requirements 15.7**

  - [x] 6.3 Implement `src/cleanup/deletion.ts`
    - `stepDeletion(state, observation)` with the actions `poll` (5 s), one `resend` with the first `Idempotency-Key` after a `FAILED` record or a `retryable: true` envelope, `verify` after `DELETED`, `stranded` with the envelope `code`, `FAILED:<failure.code>` or `E2E_CLEANUP_TIMEOUT` and the last status once a tick passes `CLEANUP_DELETION_BOUND_SECONDS` (1,200, read from `cleanupDeletionBoundSeconds`).
    - Example tests: `DELETED` on the poll before 1,200 s; timeout one tick after; 409 `PROJECT_HAS_ACTIVE_RUNS` stranded without resend; 503 then 202 resent once with the same key.
    - _Requirements: 1.11, 15.2, 15.3, 15.4, 15.12_

  - [x] 6.4 Write property test for the deletion state machine
    - **Property 31: Deletion polling state machine**
    - **Validates: Requirements 1.11, 15.2, 15.3, 15.4, 15.12**

  - [x] 6.5 Implement `src/cleanup/select.ts`
    - `isOwnedProject` (name starts with `{e2eRunId}-`, `createdBy` an E2E sub), `selectSweep` (`e2e-` prefix, older than 24 h at the injected time, `createdBy` an E2E sub), `selectStrandedForSweep` (reports with `endedAt` in the closed window `[now − 604,800,000 ms, now]`, union of stranded IDs, deduplicated, sorted, with source run IDs, excluding the current ledger) and `isResweepOwned` (record `requestedBy` an E2E sub, or no record and listing `createdBy` an E2E sub, else `E2E_SWEEP_NOT_OWNED`).
    - Example test: two prior reports ending 7 days minus and plus one second before the sweep.
    - _Requirements: 1.12, 15.1, 15.11_

  - [x] 6.6 Implement `src/cleanup/summary.ts`
    - `summarizeCleanup(ledger, resweep, outcomes)`: `cleanup.projects` with each ledger and candidate `projectId` once and its last outcome; `cleanup.deleted`, `cleanup.swept`; `cleanup.stranded` for every project whose last status is not `DELETED`, with `E2E_SWEEP_NOT_OWNED` for `not-owned` and `E2E_CLEANUP_NOT_ATTEMPTED` with `lastStatus: null` for a project with no outcome.
    - _Requirements: 1.11, 15.10, 15.13_

  - [ ] 6.7 Write property test for the cleanup summary
    - **Property 35: Cleanup summary covers every project**
    - **Validates: Requirements 1.11, 15.10, 15.13**

- [ ] 7. Route_Catalog and route drift
  - [x] 7.1 Implement `src/rbac/route-catalog.ts` and `src/rbac/route-drift.ts`
    - `loadRouteCatalog(json)` (Zod `RouteEntry`, `unknownPermissions` for values outside `PERMISSIONS`, `RBAC_UNKNOWN_PERMISSION`), `normalizeRouteKey(method, path)` (path parameter names to `{}`) and `diffRoutes(catalog, exposed)` (symmetric difference, `RBAC_ROUTE_CATALOG_DRIFT` with `method` and `pathTemplate`).
    - _Requirements: 13.2, 13.3; design E2E-11_

  - [x] 7.2 Write property test for catalog validation and drift
    - **Property 26: Route catalog validation and drift**
    - **Validates: Requirements 13.2, 13.3**

  - [ ] 7.3 Write `config/routes.json` and `src/rbac/bodies.ts`
    - One entry per route of the `infrastructure-security` route table and the `geospatial-persistence` routes (Api_Service, Run_Api, comparison API, `/admin/users`, agent endpoints, `DELETE /projects/{projectId}`, `GET /projects/{projectId}/deletion`, members, zone sets, demand builds) with `method`, `pathTemplate`, `permission`, `projectScoped`, `usesRunCreator`, `destructive`, `body`, `target`; `project.view` for `GET /fixture-boundary` and `GET /projects` (E2E-10). `bodies.ts` builds a contract-valid body per name for a target project, reading its demand entry for scenario and version bodies.
    - Example tests: the committed catalog loads with no unknown permission; every `body` name has a builder whose output passes its contract; the catalog matches `routes.generated.json` when that file exists (R-INF-3).
    - _Requirements: 13.1, 13.3, 14.4_

- [x] 8. Sequence, snapshot, bundle, axe and demand checks, and the lints
  - [x] 8.1 Implement `src/verify/sequences.ts` and `src/verify/lifecycle.ts`
    - `checkStrictlyIncreasing(seqs)` returning the first offending index; `LIFECYCLE` and `isOrderedSubsequence(observed, LIFECYCLE)`.
    - _Requirements: 3.3, 3.4_

  - [x] 8.2 Write property test for the event sequence check
    - **Property 7: Event sequence check**
    - **Validates: Requirements 3.3**

  - [x] 8.3 Write property test for the lifecycle subsequence check
    - **Property 8: Lifecycle subsequence check**
    - **Validates: Requirements 3.4**

  - [x] 8.4 Implement `src/verify/snapshot.ts`
    - `diffSnapshots(before, after)` over the six Resource_Snapshot lists, order-independent; `containsAnyValue(body, values)` for the 7.2 leak check.
    - _Requirements: 7.2, 7.7, 13.10_

  - [x] 8.5 Write property test for snapshot difference
    - **Property 14: Snapshot difference**
    - **Validates: Requirements 7.7, 13.10**

  - [x] 8.6 Implement `src/verify/session-hook-scan.ts`
    - `findSessionHookMarkers(files, markers)` with the five `web-shell-auth` sentinels (`__simtjSessionHook`, `installSessionHook`, `SIMTJ_TEST_BUILD`, `__SIMTJ_TEST_BUILD__`, `SIMTJ_E2E_CLIENT_ID`).
    - _Requirements: 2.9_

  - [x] 8.7 Write property test for Session_Hook marker detection
    - **Property 6: Session_Hook markers are found in the right file**
    - **Validates: Requirements 2.9**

  - [x] 8.8 Implement `src/verify/axe.ts`
    - `classifyAxe(results, view)`: fails exactly on `serious` or `critical`; returns every violation (view, rule ID, impact, target selectors) for `a11y.violations`.
    - _Requirements: 9.4, 9.5_

  - [x] 8.9 Write property test for axe classification
    - **Property 15: Axe classification**
    - **Validates: Requirements 9.4, 9.5**

  - [x] 8.10 Implement `src/demand/demand-guard.ts`
    - `ProjectDemand`, the in-memory `ProjectDemandRegistry` (`set` once per project, `get`, `all`), `DemandCarrier` and `checkDemandBinding(projectId, demandRevisionId, carrier, registry)` returning `E2E_FOREIGN_DEMAND_REVISION` with the `projectId`, `demandRevisionId` and request path or `runId`.
    - _Requirements: 3.1, 14.4, 14.6; design E2E-17_

  - [x] 8.11 Write property test for the demand binding guard
    - **Property 33: Demand binding guard**
    - **Validates: Requirements 3.1, 14.4, 14.6**

  - [x] 8.12 Implement `src/lint/source-lint.ts`, `src/lint/quarantine-lint.ts` and `scripts/lint-e2e.ts`
    - `lintE2eSource(file, text, allowances)` with rule IDs `E2E_LINT_<RULE>` and `file:line` for `waitForTimeout(` and waiting `setTimeout(` (12.4), `test.skip(`/`test.fixme(` without a string reason (12.10), `Math.random`, `crypto.randomInt` or `Date.now()` in a seed expression (12.1), duration-threshold assertions outside the five bound helpers (12.3), `getByTestId` IDs not in `config/selectors.md` (2.7), `sessions.context('User_D')` in `mvp-exit.spec.ts` outside the `project` and `demand` steps (2.13), and `.click(`, `.hover(`, `.dblclick(`, `.tap(`, `mouse.` or `dragTo(` in `a11y/keyboard-path.spec.ts` and `editor/*.spec.ts` (9.1). `lintQuarantine(list, commitDate)` (missing `owner` or `issueUrl`, `addedOn` older than 14 days before `git show -s --format=%cI HEAD`). Empty `quarantine.json`.
    - `scripts/lint-e2e.ts` runs both over `tests/e2e`; package scripts `lint:e2e` and `lint` (ESLint, then `lint:e2e`). One passing and one failing fixture file per rule under `src/lint/fixtures/`, excluded from the lint run.
    - _Requirements: 2.7, 2.13, 9.1, 12.1, 12.3, 12.4, 12.8, 12.10_

  - [x] 8.13 Write property test for the source lint
    - **Property 24: Source lint locates forbidden waits and bare skips**
    - **Validates: Requirements 12.4, 12.10**

  - [x] 8.14 Write property test for the quarantine lint
    - **Property 25: Quarantine lint**
    - **Validates: Requirements 12.8**

- [ ] 9. Evidence_Report builder, sanitizer and reporter
  - [x] 9.1 Implement `src/evidence/model.ts` and `src/evidence/builder.ts`
    - The Evidence Zod schema of design "Evidence_Report" (`evidenceVersion: 1`, the `e2eRunId` pattern, `versions`, `substitutes`, `slice`, `tests`, `measurements`, `demand`, `cost`, `rbacMatrix`, `isolationChecks`, `a11y`, `cleanup` as `EvidenceCleanup`, `manualChecks`, `attachments`, `redactions`) and `buildEvidence(inputs)`, which also builds the minimal report of an aborted run with no tests and no slice state.
    - _Requirements: 1.6, 11.1, 11.2, 11.3, 14.7, 15.10_

  - [x] 9.2 Write property test for Evidence completeness
    - **Property 21: Evidence is always complete**
    - **Validates: Requirements 11.1**

  - [x] 9.3 Implement `src/evidence/sanitize.ts`
    - `sanitizeEvidence(e, mode, knownSecrets)` removing JWT-shaped values, presigned query strings (`X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token` and the rest of the query), known secret values, and in local mode ARNs, 12-digit account IDs in ARN or URL position and `executionArn` fields, counting each in `redactions`.
    - _Requirements: 1.6, 11.9_

  - [x] 9.4 Write property test for Evidence sanitization
    - **Property 3: Evidence sanitization**
    - **Validates: Requirements 1.6, 11.9**

  - [ ] 9.5 Implement the reporter, the Markdown render and the evidence write path
    - `src/evidence/reporter.ts` (Playwright Reporter): `TestRecord` per `onTestEnd` with `testId` `<file>::<title path>`, attempts, Req_Tags, quarantine mapping with `owner` and `reason`, `DEPENDENCY_FAILED:<project>` for dependents Playwright skipped; `onEnd` returns `overallResult` over non-quarantined tests. `src/evidence/render-md.ts`. Register the reporter in `playwright.config.ts`.
    - `global-teardown.ts`: in `try/finally`, merge records, slice state, substitute call counts, measurements and cleanup output, then `buildEvidence`, `computeGateVerdict`, `sanitizeEvidence`, and write `.output/{e2eRunId}/evidence.json` (canonical JSON) and `evidence.md`; copy `manual-checks.json` entries as `manual`. `global-setup.ts` writes the minimal `NOT_MET` report with the abort code before throwing.
    - Example tests with synthetic `TestCase`/`TestResult` objects; record in the PR whether the pinned Playwright honours the `onEnd` status override and runs the `cleanup` teardown after transitive dependents (R-10, R-11).
    - _Requirements: 1.4, 1.9, 11.1, 11.4, 11.8, 12.6, 12.7, 12.9_

- [ ] 10. Checkpoint: pure helpers
  - Run `pnpm --filter @simtj/e2e test:unit`, `pnpm --filter @simtj/e2e typecheck`, `pnpm --filter @simtj/e2e lint` and `pnpm --filter @simtj/e2e trace`. Confirm that 33 property tests ran (all but Properties 5 and 34, which need the cleanup flow of task 21) with the global budget and no `numRuns` or `seed`. Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Local_Substitutes
  - [ ] 11.1 Implement the Local_Stack and the storage self-test
    - _Partial (not ticked): `compose.yaml`, `local-stack.ts`, `self-test.ts` and `s3-lite.ts` pass `pnpm --filter @simtj/e2e test:substitutes` (MinIO 412 on second conditional put, `ProjectItemsIndex` on both tables from `cdk synth -c env=dev`). Missing: `tls.ts` (per-run CA), table names are `simtj-e2e-<logical>` not read from the template._
    - `src/local/compose.yaml` (MinIO and DynamoDB Local by digest from `config/local.json`), `src/local/tls.ts` (per-run CA, loopback certificates), `src/local/local-stack.ts` `startLocalStack(cfg, e2eRunId)`: `docker compose up -d --wait`, tables with every GSI from the synthesized template's `AWS::DynamoDB::Table` resources (credential-free `cdk synth` output), buckets from config with Artifact_Bucket versioning, and `stop()`. `src/local/self-test.ts`: a second `If-None-Match: *` put returns 412; `ProjectItemsIndex` exists on the Projects_Table and the Simulations_Table; failure aborts with `E2E_LOCAL_STACK_UNHEALTHY: <substitute>`.
    - _Requirements: 1.3; design E2E-1, E2E-16_

  - [ ] 11.2 Implement the Contract_Fake base
    - `src/substitutes/shared/`: a loopback HTTPS server on the per-run CA, `parseContract` validation of each request and response that has a contract (`CONTRACT_FAKE_REJECTED:<substitute>:<contract>` fails the active test), per-action call counts for the Evidence_Report, and fail-closed dispatch over the actions each fake lists.
    - _Requirements: 1.3, 1.6; design R-07_

  - [ ] 11.3 Implement `identity-fake`
    - Per-run RSA key and JWKS; `InitiateAuth` (`USER_PASSWORD_AUTH`, `REFRESH_TOKEN_AUTH`), `GetUser`, the admin actions `allowlist-admin` calls including `ListUsers`, `AdminGetUser`, `AdminListGroupsForUser` and `AdminUserGlobalSignOut`; dev-pool claim shape (issuer, `client_id`, `token_use`, one-Role `cognito:groups`); disabled users rejected; refresh tokens revoked on global sign-out; the Managed_User tokens run the Pre_Token_Trigger handler; `COGNITO_FAKE_UNSUPPORTED_ACTION` otherwise.
    - _Requirements: 1.3, 2.1, 7.15, 7.16, 7.17; design E2E-4_

  - [ ] 11.4 Implement `lambda-host`
    - One Node 24 process per `dist/<componentId>/index.mjs` bundle and one Python 3.12 shim per Python handler, each with its function's `Environment.Variables` from the synthesized template with tokens resolved to local names (`PROJECT_ITEMS_INDEX_NAME=ProjectItemsIndex`), started with `buildChildEnv` and the egress preload or `egress_guard.py`; API event invoke and async `Invoke` with `InvocationType=Event`.
    - _Requirements: 1.3, 1.5; design E2E-6, E2E-8_

  - [ ] 11.5 Implement `apigw-fake`
    - Routes from `infrastructure/cdk/routes.generated.json` (R-INF-3); JWT verification with `CognitoJwtVerifier` and `cacheJwks` from `identity-fake`; HTTP API v2.0 events with claims in `requestContext.authorizer.jwt.claims`; unknown routes return 404 `{"message":"Not Found"}`; exposes its route list for the local drift check.
    - _Requirements: 1.3, 13.2; design E2E-6, E2E-11_

  - [ ] 11.6 Implement `sfn-fake`
    - Reads the state machine ASL from the synthesized template; serves `StartExecution`, `DescribeExecution`, `StopExecution` (JSON 1.0); interprets `Task` (`lambda:invoke` to `lambda-host`, `ecs:runTask.sync` to the Runner_Bridge interface), `Choice`, `Pass`, `Succeed`, `Fail`, `Retry`, `Catch`; any other state fails with `SFN_FAKE_UNSUPPORTED`; inputs and outputs validated against contracts where one exists.
    - _Requirements: 1.3; design E2E-2_

  - [ ] 11.7 Implement `iot-fake`
    - An `aedes` broker over WSS whose connect hook calls the imported `createAuthorizerHandler` (DynamoDB Local lookups, `CognitoJwtVerifier` preloaded with `cacheJwks`), accepts only the authorizer name `authorizerNameFor(envName)` and topics under `simtj/<env>/`, and enforces the returned policy for subscribe and receive; `POST /topics/{topic}` accepts IoT Data `Publish` from Lambda hosts and the Runner_Bridge, each payload through `parseContract('RunEvent')`. Exposes a direct handler call for the 7.5 and 13.13 local checks.
    - _Requirements: 1.3, 3.3, 7.5, 13.13; design E2E-3_

  - [ ] 11.8 Implement `agentcore-fake`
    - `InvokeAgentRuntime` only for `simtj_<env>_evaluation` (`AGENTCORE_FAKE_UNKNOWN_RUNTIME` otherwise); runs the evaluation runtime app with `uv run` and the Recorded_Model (Volatile_Id normalization, recordings `e2e-slice` and `e2e-incomparable`, R-EV-1), reading its API base URL from `ssm-fake` at `/simtj/<env>/evaluation/apiBaseUrl`; output marked `MODEL MODE: RECORDED`.
    - _Requirements: 1.3, 4.5; design E2E-5_

  - [ ] 11.9 Implement `ssm-fake`
    - `GetParameter` and `GetParameters` over values from `config/local.json` (Limits_Parameters, Fallback_Flag, `maxProjectDeletionSeconds`, the evaluation API base URL); unknown names return `ParameterNotFound`.
    - _Requirements: 1.3_

  - [ ] 11.10 Implement `web-server`
    - Serves `apps/web/dist-test/` (read-only) and `/config.json` with a Runtime_Config that passes the shell's config check (loopback `apiBaseUrl` and `iotEndpoint`, `envName`, `fallbackMode`), with a restart option that switches `fallbackMode` to `precomputed` for 8.8; origin `https://127.0.0.1:4173`.
    - _Requirements: 1.3, 2.1, 8.8_

  - [ ] 11.11 Write the substitute self-tests
    - `vitest.substitutes.config.ts` and package script `test:substitutes` (single run, Local_Stack started): each Contract_Fake accepts every valid fixture in `packages/contracts/fixtures/` for its contracts and rejects every invalid one with `CONTRACT_FAKE_REJECTED`; MinIO's second conditional put returns 412; `ProjectItemsIndex` exists on both tables; `sfn-fake` runs the synthesized run state machine with stub Lambdas through the success, failure and catch paths; `iot-fake` refuses a wrong authorizer name.
    - Verify: `pnpm --filter @simtj/e2e test:substitutes` exits 0.
    - _Requirements: 1.3; design R-02, R-07_

- [ ] 12. Runner_Bridge and Local_Stack wiring
  - [ ] 12.1 Implement `runner-bridge`
    - For `run`: read the run item and input keys from DynamoDB Local and MinIO into `<work>/inputs/<key>` (FsBlobStore rule, R-SIM-1); `docker run --rm --network none --platform linux/arm64 -v <work>:/work <image@digest> python -m simtj_runner.cli local --inputs /work/inputs --out /work/outputs`; tail `events.jsonl` and publish each `RunEvent` to the Events_Topic from `buildRunTopics`; after exit apply status updates with the conditional `status = :from` update, upload outputs put-if-absent and return the Runner_Exit_Code to `sfn-fake`. For `prepare-network` and `build-demand`: run the image entrypoints on an internal Docker network that reaches only MinIO and DynamoDB Local (R-GEO-3). Never sets `SIMTJ_ALLOW_FAKE_ENGINE`; never decides success.
    - _Requirements: 1.2, 1.3, 3.3, 3.4; design E2E-12_

  - [ ] 12.2 Wire the Local_Stack into the global setup and teardown
    - `global-setup.ts` on local `run`: `startLocalStack`, start the substitutes of `config/substitutes.json` on their ports, record the started substitutes for `substitutes` in the Evidence_Report, and write the endpoints for the fixtures. `global-teardown.ts` stops the stack after the cleanup has recorded its outcome.
    - _Requirements: 1.2, 1.3, 1.6_

  - [ ] 12.3 Write the Runner_Bridge integration test
    - A Vitest integration test in `vitest.substitutes.config.ts`: one fixture run of `fixtures/zona-rio/` through `sfn-fake` and the bridge reaches `SUCCEEDED` through the real Run_Finalizer, and its outputs pass `verifyManifest`; a request to pass `SIMTJ_ALLOW_FAKE_ENGINE` is refused.
    - _Requirements: 1.2, 3.5, 3.6_

- [ ] 13. Session_Manager, Api_Client, demand, polling, page helpers and fixtures
  - [ ] 13.1 Implement the token sources and the Session_Manager
    - `src/mode/harness-clock.ts` (`performance.now()` in the worker, untouched by the page clock). `src/identity/e2e-users.ts`: the local `TokenSource` over `identity-fake` and `checkSingleRoleClaim` (`E2E_ROLE_CLAIM_MISMATCH: <user>`). `src/identity/session-manager.ts`: `context(user)` creates a context per user and locale, installs the Injected_Clock and the egress guard, loads `/sign-in`, calls `window.__simtjSessionHook.establish(tokens)` and requires `{ ok: true }` (`E2E_SESSION_HOOK_FAILED: <reason>`); `apiToken(user)` refreshes Node-side with `REFRESH_TOKEN_AUTH` and re-establishes the browser session when the access token is older than 45 minutes of harness time. Tokens stay in memory.
    - _Requirements: 2.1, 12.2; design E2E-13_

  - [ ] 13.2 Implement the Api_Client and the run ledger
    - `src/api/correlation.ts` and `src/api/api-client.ts`: a new UUID v4 `X-Correlation-Id` per call; an `Idempotency-Key` for `POST` and `DELETE` with caller override; `latencyMs` into the `LatencyRecorder` under the matched Route_Catalog template; `envelope()` through `parseContract('ErrorEnvelope')` or `E2E_NOT_AN_ENVELOPE`; `checkDemandBinding` on every scenario creation and version save request and on the `Run` item returned by every `POST /runs`. `src/cleanup/ledger.ts` records every `projectId` returned by `POST /projects` into `.output/{e2eRunId}/ledger.json`.
    - _Requirements: 3.9, 11.5, 14.6, 15.2, 15.4, 15.10_

  - [ ] 13.3 Implement `buildProjectDemand`
    - `src/demand/project-demand.ts`: zone set `POST …/zone-sets` as `zoneSetAs` with `zones.geojson` and `parentZoneSetRevisionId: null` (201, `READY`, matching `networkRevisionId`); demand build as `demandAs` with the Demand_Inputs; poll every 10 s with `expect.poll` on harness time until `READY` (`demand-` prefix, matching `networkRevisionId` and `zoneSetRevisionId`) or `E2E_DEMAND_BUILD_FAILED` on `FAILED` or the 900/1,800 s bound; `buildSeconds` from the `POST` response to `READY`; registers the result.
    - Example tests with a fake client and HarnessClock: `READY` one tick before 900 s; failure one tick after.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.7_

  - [ ] 13.4 Implement the bound helpers
    - `waitForTerminal(runId, boundSeconds)` (`GET /runs/{runId}` every 10 s, `E2E_RUN_TIMEOUT: <runId> last=<status>`, observed status list for 3.4), the revocation poll (every 5 s, 60 s, `E2E_MEMBERSHIP_REVOCATION_LATE: <route> <status>`) and the disable poll (one Access_Token_Lifetime, `E2E_USER_DISABLE_LATE`) in `src/rbac/polling.ts`, all on HarnessClock.
    - Example tests: success one tick before each bound, failure one tick after with the last observed status.
    - _Requirements: 3.4, 3.8, 7.12, 7.13, 7.17, 7.18, 12.3_

  - [ ] 13.5 Implement the page helpers
    - `src/pages/catalog.ts` reads the `en-US` and `es-MX` Message_Catalog JSON of `apps/web` (R-WS-1) and resolves keys; helpers `sign-in`, `project-list`, `editor`, `run-status`, `playback` (R-3D-1 readouts), `comparison` (cell text by metric row and candidate column), `report-panel`, `admin-users`, and `label-bar.ts` `checkLabels(page, expectations)` (`SYNTHETIC DEMAND`, `SIMULATED`, exactly one of `LIVE`/`REPLAY`, no `PRECOMPUTED` while `fallbackMode` is `off`).
    - _Requirements: 2.7, 8.1, 8.2, 8.3, 8.5; design E2E-19_

  - [ ] 13.6 Complete `src/fixtures.ts`
    - `test = base.extend({ clock, egress, sessions, api, evidence, quarantine, demand })`: `clock` auto runs `page.clock.install({ time: new Date('2026-01-05T15:00:00Z') })` on every page before the first `goto`; `egress` drains the Egress_Log after each test and fails with `E2E_LOCAL_CLOUD_EGRESS: <host>`; `sessions`, `api` and `demand` share one registry per worker; `evidence` collects slice state and isolation levels.
    - _Requirements: 1.5, 1.8, 12.2_

- [ ] 14. Checkpoint: local stack and sessions
  - Run `pnpm --filter @simtj/e2e test:unit`, `pnpm --filter @simtj/e2e test:substitutes`, `pnpm --filter @simtj/e2e lint` and `pnpm --filter @simtj/e2e typecheck`. Confirm the substitute self-tests and the Runner_Bridge test passed against real SUMO in the ARM64 image, and list each request (R-INF-3, R-RT-1, R-SIM-1, R-GEO-3, R-EV-1, R-WS-1) still open. Ensure all tests pass, ask the user if questions arise.

- [ ] 15. `checks` project and Vertical_Slice
  - [ ] 15.1 Write `auth/sign-in-page.spec.ts` and `auth/session-hook-absent.spec.ts`
    - Sign-in page without a session in `en-US` and `es-MX`: exactly one button with the catalog label of each locale, no password input. Bundle scan over `apps/web/dist/` with `findSessionHookMarkers`, failing with the bundle file name.
    - _Requirements: 2.8, 2.9_

  - [ ] 15.2 Write `slice/mvp-exit.spec.ts` authoring steps
    - `test.describe.serial` with the `SliceActor` rule; steps `sign-in` (2.1), `project` (2.11 over every page of `ProjectMemberView`, 2.12, 7.1), `area` (2.2 `READY`, displayed `net-` ID equals the API `StudyArea` value), `demand` (`buildProjectDemand`, User_D zone set, User_A build; 14.1 to 14.3, 14.5), `baseline` (2.3, 14.6), `edit` (2.4, 2.5), `reload` (2.6); `slice-state.json` written after each step.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.11, 2.12, 2.13, 7.1, 14.1, 14.2, 14.3, 14.5, 14.6_

  - [ ] 15.3 Write the run steps of the Vertical_Slice
    - `runs` (User_B, Slice_Config `seed` and `durationSeconds`, `X-Correlation-Id`; 3.1 run items carry the Project_Demand_Revision, 3.2 equal Comparability_Fields and `createdBy`); `progress` (open `/projects/:projectId/runs/:runId/live`, decode MQTT PUBLISH frames of the Realtime_Host's WSS connection with `mqtt-packet`, CONNACK 0 with the token parameter and `simtj-<env>-authorizer`, each shown progress equals a received `progressPercent`, `checkStrictlyIncreasing`); `waitForTerminal` with `isOrderedSubsequence`; `verify` (`verifyManifest` on both runs through the presigned results); 3.9 Correlation_Id in run item and manifest.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [ ] 15.4 Write the result steps of the Vertical_Slice
    - `replay` (User_C, `REPLAY` without `LIVE`, at least one rendered vehicle at `checkSimTimeSeconds` read from the playback clock); `compare` (User_B creates, `checkDeltas`, User_C's table cells equal `formatAtUnitPrecision` of the oracle); `evaluate` (User_A from the Report_Panel, `SUCCEEDED`, `checkFindings`, no Prediction_Wording_List or Banned_Wording_List phrase; User_C finds the report through the report list route and sees the same `reportId` and findings); `checkLabels` after every navigation; the `slice` block of the Evidence_Report.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 8.1, 8.2, 8.3, 8.4, 8.5, 11.3_

- [ ] 16. Negative and truthfulness specs
  - [ ] 16.1 Write `negative/failed-run.spec.ts`
    - A schema-valid `UPSERT_TRANSIT_ROUTE` on the Slice_Config `disconnectedStopIds`; B's run reaches `FAILED` with `VALIDATION_FAILED` naming `routeId` and `opId`; the UI shows "Failed" and the category with no metric, `SUCCEEDED`, replay or compare control; a comparison request returns a full Error_Envelope (code recorded as evidence, A-09) and the comparison list is unchanged.
    - _Requirements: 5.1, 5.2, 5.3_

  - [ ] 16.2 Write `negative/schema-reject.spec.ts`
    - `type: "TELEPORT_EDGE"` returns `VALIDATION_ERROR` with a `fieldErrors` path under `/operations/`; the version list is unchanged.
    - _Requirements: 5.4_

  - [ ] 16.3 Write `negative/incomparable.spec.ts`
    - A `v000002` run with `alternateSeed`: `comparable: false`, `deltas: []`, one `seed` mismatch; the "Not comparable" disclosure names the field with no delta value; the evaluation has empty `findings`, the catalog Not_Comparable_Sentence and no Winner_Wording_List phrase.
    - _Requirements: 6.1, 6.2, 6.3_

  - [ ] 16.4 Write `truthfulness/labels.spec.ts`
    - Every authenticated route of the slice in both locales through `checkLabels`, including `PRECOMPUTED` absent while `fallbackMode` is `off`.
    - _Requirements: 8.1, 8.2, 8.3, 8.5_

- [ ] 17. RBAC specs and the Matrix_Test
  - [ ] 17.1 Implement the paths project helpers
    - `src/rbac/projects.ts`: Rbac_Project, Matrix_Member_Project and Matrix_Other_Project setup (study area from the Slice_Config box, `buildProjectDemand` with the 14.4 actors, scenario, two versions, a run per runner-capable role, a comparison, an evaluation report) and the TargetFactory for Throwaway_Member, Throwaway_Project and deleting-project targets, each project recorded in the run ledger.
    - _Requirements: 13.11, 14.4_

  - [ ] 17.2 Write `rbac/permission-matrix.spec.ts`
    - Drift check of `config/routes.json` against the exposed routes (local: `apigw-fake` list), unknown permissions, `planMatrixCalls`, `runMatrix` with snapshots as User_D, allowed `POST /runs` cancelled at once, the IoT matrix through the `iot-fake` handler call compared with `expectedIotAllow`, and the `rbacMatrix` evidence. The exposed-route and IoT sources are injected interfaces so task 22.2 adds the cloud sources.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.12, 13.13, 13.14, 13.15_

  - [ ] 17.3 Write `rbac/isolation.spec.ts`
    - User_E on every `projectScoped` route with Slice_Project IDs: 404 `NOT_FOUND`, `message` equal to the never-created `prj-` message, `containsAnyValue` false; artifact URL 404 with no presigned URL; 7.4 in Cloud_Mode through the injected MQTT source, 7.5 locally through the authorizer handler recorded as `handler-level`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

  - [ ] 17.4 Write `rbac/ui-gating.spec.ts` and `rbac/role-override.spec.ts`
    - User_C run creation, version save, comparison and evaluation requests return 403 with lists unchanged as User_D; every Role_Gated_Control of the five views in both locales is absent or disabled with the catalog `aria-describedby` text. `role-override.spec.ts` repeats the 7.6 requests with `X-Simtj-Role: simtj-admin` and `role=simtj-admin`: 403 and nothing created.
    - _Requirements: 7.6, 7.7, 7.8, 7.14_

  - [ ] 17.5 Write `rbac/run-cancel.spec.ts`
    - User_B version save and proposal attempts return 403 with lists unchanged; B cancelling User_A's Rbac_Project run returns 403 and the run is not `CANCELLED`; B cancelling B's own run reaches `CANCELLED`.
    - _Requirements: 7.7, 7.9, 7.10, 7.11_

  - [ ] 17.6 Write `rbac/revocation.spec.ts`
    - User_D removes B's Rbac_Project membership; the revocation poll calls every `projectScoped` route as B with the unchanged token until all return 404 `NOT_FOUND` within 60 s.
    - _Requirements: 7.12, 7.13_

  - [ ] 17.7 Write `rbac/allowlist.spec.ts`
    - Managed_User added through `/admin/users` as `simtj-player`, Role changed and disabled through the API, with the disable poll and refresh rejection; token-claim checks only in Local_Fixture_Mode, a separate test skipped in Cloud_Mode with `MANAGED_USER_TOKEN_PATH_REJECTED` (E2E-9); 7.19 non-Admin calls to `/admin/users` routes with the Allowlist unchanged; 7.20 `LAST_ADMIN` or skip with `LAST_ADMIN_PRECONDITION_UNMET`.
    - _Requirements: 7.15, 7.16, 7.17, 7.18, 7.19, 7.20_

  - [ ] 17.8 Write `rbac/project-delete-forbidden.spec.ts`
    - `DELETE /projects/{projectId}` for the Slice_Project as User_A, User_B and User_C returns 403 `FORBIDDEN`; project item, members and child lists read as User_D are unchanged.
    - _Requirements: 15.9_

- [ ] 18. Accessibility and editor keyboard flows
  - [ ] 18.1 Write `a11y/keyboard-path.spec.ts`
    - Only `page.keyboard` after the Session_Hook in project `{e2eRunId}-a11y`: keyboard box drawing (R-ED-1), the Slice_Config operation, validation and save; the version and operation equal the 2.5 outcome.
    - _Requirements: 9.1, 9.2_

  - [ ] 18.2 Write `a11y/axe-views.spec.ts`
    - `AxeBuilder` with `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` on the sign-in, project list, editor, run status, 3D replay, comparison and report views; `classifyAxe` fails on `serious` or `critical` and records every violation.
    - _Requirements: 9.3, 9.4, 9.5_

  - [ ] 18.3 Write `editor/keyboard-study-area.spec.ts`
    - User_A in project `{e2eRunId}-editor`: four corners, arrow nudge and Shift+arrow resize, "Prepare network" disabled with the `editor.studyArea.invalid.tooLarge` text then enabled, box submitted, focus announcement equal to `editor.studyArea.keyboardHelp`. Req_Tag `REQ-2D-EDITOR-18`.
    - _Requirements: 9.1; `2d-editor` 18.28; design E2E-18_

  - [ ] 18.4 Write `editor/keyboard-zone.spec.ts`
    - User_D: a 4-vertex Surrounding_Zone through the Vertex_List_Editor, named, one Gateway_Edge linked from the list; a new zone set revision exists through the API. Req_Tag `REQ-2D-EDITOR-20`.
    - _Requirements: 9.1; `2d-editor` 20.20_

  - [ ] 18.5 Write `editor/keyboard-od-demand.spec.ts`
    - User_A: OD_Cell added, volume entered, one validation issue fixed, demand build started with the Synthetic_Demand_Banner visible at every step; the build awaited under the 14.5 bound and registered as the project's Project_Demand_Revision. Req_Tag `REQ-2D-EDITOR-22`.
    - _Requirements: 9.1, 14.4, 14.5; `2d-editor` 22.36_

  - [ ] 18.6 Write `editor/keyboard-scenario.spec.ts`
    - Prerequisites through the API (`POST …/areas`, `buildProjectDemand`); User_A: `READY` area in Area_Mode, Create_Scenario_Dialog, name, the registered demand revision, scenario created, `v000001` opens with focus inside the Editor_Module. Req_Tag `REQ-2D-EDITOR-25`.
    - _Requirements: 9.1, 14.6; `2d-editor` 25.21_

  - [ ] 18.7 Write `editor/keyboard-edit.spec.ts`
    - User_A: edge selected, direction changed, a validation issue fixed, new scenario version saved. Req_Tag `REQ-2D-EDITOR-07`.
    - _Requirements: 9.1; `2d-editor` 7.7_

- [ ] 19. Fallback rehearsal
  - [ ] 19.1 Write `fallback/precomputed-replay.spec.ts`
    - Locally once per E2E_Run: restart `web-server` with `fallbackMode: "precomputed"`, `seedPrecomputedLocal(verifiedRunId)` copies the slice candidate's verified objects in MinIO to the precomputed prefix using the imported seeder check (R-INF-6); replay advances, `REPLAY` and `PRECOMPUTED` on every route, no `LIVE`; a run launch attempt creates no run and shows the Error_Envelope message. In Cloud_Mode only `WHERE fallbackMode` is `precomputed`, else skipped with that reason.
    - _Requirements: 8.6, 8.7, 8.8_

- [ ] 20. Checkpoint: local specs
  - Run `pnpm --filter @simtj/e2e lint` and `pnpm test:e2e` in Local_Fixture_Mode. Confirm every project ran, the Vertical_Slice passed, the Evidence_Report holds `g6: NOT_MET` with `CLOUD_SLICE_NOT_RUN`, and record the measured local duration for the D-09 split. Ensure all tests pass, ask the user if questions arise.

- [ ] 21. Cleanup_Script and sweeps
  - [ ] 21.1 Implement `src/cleanup/drain.ts`
    - As User_D, list `GET /scenarios/{scenarioId}/runs` for each scenario of the project, `POST /runs/{runId}/cancel` every run not `SUCCEEDED`, `FAILED` or `CANCELLED`, and `waitForTerminal` under the 3.8 bound.
    - _Requirements: 15.2; design E2E-15_

  - [ ] 21.2 Implement the per-project flow in `src/cleanup/run.ts`
    - Select (`isOwnedProject` over every `GET /projects` page plus the ledger), drain, `DELETE /projects/{projectId}` with a per-project key, the `stepDeletion` loop polling `GET …/deletion` every 5 s, verify (404 `NOT_FOUND`, absent from every list page, second `DELETE` below 500 and still absent), the local cascade (`ListObjectsV2` current versions under `projects/{projectId}/`, noncurrent count into `cleanup.noncurrentVersions`, `Scan` of every DynamoDB Local table, `findProjectResidue`, `E2E_CASCADE_RESIDUE`), `projectDeletionSeconds`, and `summarizeCleanup`. No `DELETE` to any other project.
    - _Requirements: 1.11, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.10_

  - [ ] 21.3 Implement the 24-hour sweep and the stranded re-sweep
    - `selectSweep` over `GET /projects` for 1.12 (`cleanup.swept`). In Cloud_Mode, read `SIMTJ_E2E_PRIOR_EVIDENCE_DIR`, parse each `evidence.json` with the Evidence schema (`cleanup.resweepSource.invalid`, or `PRIOR_EVIDENCE_UNAVAILABLE`), `selectStrandedForSweep`, check ownership through `GET …/deletion` and `GET /projects/{projectId}` with `isResweepOwned`, then drain, `DELETE` with a new key and the same loop; `already-deleted`, `not-owned` and `resweep-deleted` states. The re-sweep does not run in Local_Fixture_Mode.
    - _Requirements: 1.12, 15.1, 15.11, 15.12, 15.13_

  - [ ] 21.4 Write property test for cleanup selection
    - **Property 5: Cleanup selects only owned projects**
    - Drive `src/cleanup/run.ts` against an in-memory fake client and assert the `DELETE` set.
    - **Validates: Requirements 1.11, 1.12, 15.1**

  - [ ] 21.5 Write property test for the re-sweep
    - **Property 34: Stranded re-sweep selection and ownership**
    - **Validates: Requirements 15.1, 15.11**

  - [ ] 21.6 Write the cleanup flow example tests
    - With a fake client and HarnessClock: a drain cancels two non-terminal runs before the first `DELETE`; 409 after the drain is stranded without resend; 503 then 202 is resent once with the same key; a re-sweep over two prior reports gives one `DELETE` to a `FAILED` candidate, none to a `DELETED` one and `not-owned` to a foreign `requestedBy`; a ledger project with no outcome is `E2E_CLEANUP_NOT_ATTEMPTED`.
    - _Requirements: 15.2, 15.3, 15.4, 15.10, 15.11, 15.12, 15.13; design E2E-15_

  - [ ] 21.7 Write `cleanup/cleanup.spec.ts`, `scripts/cleanup.ts` and the teardown fallback
    - The `cleanup` teardown project runs the flow for the ledger, the sweep and the re-sweep, with the 1,200 s bound per project in its timeout; `scripts/cleanup.ts` and package script `cleanup` run the same flow single-shot; `global-teardown.ts` runs it only for ledger projects the `cleanup` project did not record (R-11). Cleanup outcomes never change other tests' statuses.
    - _Requirements: 1.11, 1.12, 15.1, 15.5, 15.6, 15.7, 15.10_

  - [ ] 21.8 Write `cleanup/ui-delete.spec.ts`
    - In the `admin-delete` project after 7.10 to 7.12: drain the Rbac_Project, then as User_D open the Overview, "Delete project", require the confirm action disabled for prefixes, a different case and a trailing space, type the exact name, confirm, wait for the Live_Region text equal to the catalog value "Project deleted." and require no Rbac_Project item in the list.
    - _Requirements: 15.8_

- [ ] 22. Cloud_Mode wiring
  - [ ] 22.1 Implement the Cloud_Mode setup
    - `global-setup.ts` on cloud `run`, only after `resolveMode`: read the dev stack outputs with `DescribeStacks` and E2E_Users_Secret with `GetSecretValue` through the read-only `e2e-cloud` role of the CI job (R-INF-4), `parseDevOutputs` and `parseE2eUsersSecret`; record `approvedBy`; the cloud `TokenSource` uses `InitiateAuth` `USER_PASSWORD_AUTH` on the E2E_Client; `web-server` serves `dist-test/` built with the dev E2E_Client ID; secret passwords go to `sanitizeEvidence` as known secrets. No substitute starts and no Local_Stack check runs.
    - _Requirements: 1.7, 1.8, 2.1, 2.10, 11.9_

  - [ ] 22.2 Implement the cloud sources
    - `src/cloud/adapters.ts`: exposed routes through `apigatewayv2:GetRoutes`, the IoT matrix through `iot:TestInvokeAuthorizer` on `simtj-dev-authorizer`, MQTT subscriptions for 7.4, `maxProjectDeletionSeconds` through `ssm:GetParameter` into `cleanup.deletionBound` (bound stays 1,200 s), and the task size through `ecs:DescribeTaskDefinition`. Plug them into the interfaces of tasks 17.2, 17.3 and 21.2.
    - _Requirements: 7.4, 13.2, 13.13, 13.14, 15.3_

  - [ ] 22.3 Write the Cloud_Mode wiring example tests
    - With injected fake AWS clients and no network: `skip-cloud` starts no client and every test skips with `CLOUD_MODE_NOT_APPROVED`; `E2E_ENV_NOT_ALLOWED` reads no secret; malformed outputs abort with `E2E_CLOUD_OUTPUTS_INVALID`; the cloud sources map to the matrix and cleanup interfaces.
    - _Requirements: 1.7, 1.8, 1.9, 2.10_

- [ ] 23. Measured numbers in the Evidence_Report
  - [ ] 23.1 Record versions, latency and durations
    - `versions` (Node, Python, Playwright, browser, Pinned_Sumo_Version, Sumo_Runner image digest, `contractsSchemaVersion`, evaluation `promptVersion` from `EvaluationRequestView`, R-EV-3); `apiLatencyMs` p50 and p95 per route; `runLaunchToTerminalSeconds`; `launchToFirstRunEventMs`; `evaluationRequestToSucceededSeconds`; demand `buildSeconds` and `projectDeletionSeconds`; each through `measured`, `null` with a reason when unavailable.
    - _Requirements: 11.2, 11.5, 11.7, 14.7_

  - [ ] 23.2 Record replay fps
    - Read the R-3D-1 frame timestamp sampler during the `replay` step; median and p5 through `percentile`, `environment` stating "measured under Playwright clock install" (R-08); `null` with a reason when the sampler is absent.
    - _Requirements: 11.5, 11.7_

  - [ ] 23.3 Record cost in Cloud_Mode
    - `src/evidence/cost.ts`: Fargate vCPU-seconds and GB-seconds from `wallClockSeconds` and the task size, Bedrock input and output tokens from `usage` or `null` with `USAGE_NOT_EXPOSED`, computed USD from the Limits_Parameters list prices with `pricingSource` URL and date; `cost: null` in Local_Fixture_Mode.
    - Example tests: a run with known seconds and task size gives the expected vCPU- and GB-seconds; missing usage gives `null` with its reason and no USD estimate.
    - _Requirements: 11.6, 11.7_

- [ ] 24. Traceability self-check
  - [ ] 24.1 Write `src/trace/trace-matrix.test.ts` and commit the Trace_Matrix
    - Assert that `tests/e2e` cites every REQ-INTEGRATED-E2E P0 requirement with at least one Req_Tag; run `pnpm --filter @simtj/e2e trace` and commit `traceability/matrix.json` and `matrix.md`. Report every `TRACE_P0_UNMAPPED` ID of other specs as an R-04 request, not as a local edit.
    - Verify: `pnpm --filter @simtj/e2e trace:check` exits 0, or exits with only R-04 IDs listed in the PR.
    - _Requirements: 10.3, 10.6, 10.8_

- [ ] 25. Gate G6 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/e2e test:unit`, `pnpm --filter @simtj/e2e test:substitutes`, `pnpm --filter @simtj/e2e trace:check` and `pnpm test:e2e` in Local_Fixture_Mode. Confirm that the MVP exit test passes end to end in Local_Fixture_Mode: the Vertical_Slice, negative, truthfulness, RBAC, accessibility, editor keyboard, fallback and cleanup projects pass, the cascade oracle finds no residue, and the Evidence_Report holds `g6: NOT_MET` with `CLOUD_SLICE_NOT_RUN`. Record the property count that ran (35), the substitutes that were fakes, the axe violation counts and every measured number as recorded, with each `null` and its reason. The Cloud_Mode pass that sets `g6: MET` is dispatched by a human reviewer through the protected `e2e-cloud` job with `approvedBy`; no agent runs Cloud_Mode, deploys or approves it, and the G6 PR quotes that job's URL and `evidence.json` once a human has run it. List every open request and report only what actually ran. Ensure all tests pass, ask the user if questions arise.

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional; example tests are part of the implementation tasks under the helper checklist, and the Playwright specs are the integration tests.
- Each task references specific criteria for traceability. The `2d-editor` criteria in task 18 are cited by that spec's Req_Tags (E2E-18).
- `src/fixtures.ts` is edited by tasks 1.4 and 13.6; `global-setup.ts` by 1.4, 9.5, 12.2 and 22.1; `global-teardown.ts` by 9.5, 12.2, 21.7 and 23.1; `package.json` by 1.1, 4.7, 8.12, 11.11 and 21.7; `playwright.config.ts` by 1.1 and 9.5; `slice/mvp-exit.spec.ts` by 15.2, 15.3, 15.4 and 23.2; `src/cleanup/run.ts` by 21.2, 21.3 and 22.2. The dependency graph puts each group's tasks in separate waves.
- Code that imports pending exports (R-RT-1, R-INF-3, R-INF-6, R-EV-2, R-3D-1) merges only after the owning PR merges and this branch rebases. Pure helpers may be written against the contracts already merged.
- Requirement 7 criteria 15 to 17 token checks run only in Local_Fixture_Mode by decision E2E-9 until the D-03 amendment lands.

## Default-demand path (added 2026-11-19, `test/e2e-default-demand-path`)
- [x] 26. Local_Stack for the default-demand path and its spec (`tests/e2e/default-demand/default-demand.spec.ts`, command `pnpm --filter @simtj/e2e test:default-demand`). Covers REQ-GEOSPATIAL-PERSISTENCE-30, REQ-SYNTHETIC-DEMAND-16, REQ-2D-EDITOR-27 and REQ-2D-EDITOR-29.
  - [x] 26.1 Fakes and hosts under `tests/e2e/src/local/`: `synth.ts` (Lambda env, routes, SSM, ASL and task definitions from `cdk synth`), `asl.ts` (+ `asl.test.ts`), `fakes.ts` (SSM, Step Functions), `lambda-host.ts` (real esbuild bundles), `http-hosts.ts` (API Gateway substitute, web server with the production CSP), `default-demand-stack.ts`.
  - [x] 26.2 Backend chain with the real area handler, Network_Preparer, `default-demand-trigger` and Demand_Builder; manifests, checksums, `network-geometry.json`, correlationId, idempotent restart, artifact download.
  - [x] 26.3 Editor panel "Preparación del área" (axe, no CSP or request failure) and "Crear escenario base" to `versionId=v000001`; failure paths (box without roads, fault-injected NO_GATEWAYS, task crash with `demand-build-failure`, denied `StartExecution` with UI retry, prep failure with `network-prep-failure`).
  - [ ] 26.4 Add the step to `.github/workflows/e2e-local.yml` (infra-agent; snippet in `tests/e2e/FINDINGS.md`).
  - Findings F-6 to F-9 in `tests/e2e/FINDINGS.md`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.6", "1.8", "2.1", "3.1", "3.3", "3.5", "3.7", "3.9", "4.1", "5.1", "5.3", "5.5", "6.1", "6.3", "6.5", "7.1", "8.1", "8.4", "8.6", "8.8", "8.10", "9.1"] },
    { "id": 2, "tasks": ["1.5", "1.7", "2.2", "2.3", "2.4", "3.2", "3.4", "3.6", "3.8", "3.10", "4.2", "4.3", "4.4", "5.2", "5.4", "5.6", "6.2", "6.4", "6.6", "7.2", "7.3", "8.2", "8.3", "8.5", "8.7", "8.9", "8.11", "8.12", "9.2", "9.3"] },
    { "id": 3, "tasks": ["2.5", "2.6", "4.5", "4.6", "4.7", "6.7", "8.13", "8.14", "9.4", "9.5"] },
    { "id": 4, "tasks": ["2.7", "4.8"] },
    { "id": 5, "tasks": ["11.1", "11.2"] },
    { "id": 6, "tasks": ["11.3", "11.4", "11.6", "11.7", "11.8", "11.9", "11.10"] },
    { "id": 7, "tasks": ["11.5", "12.1", "13.1", "13.2", "13.5"] },
    { "id": 8, "tasks": ["11.11", "12.2", "13.3", "13.4"] },
    { "id": 9, "tasks": ["12.3", "13.6"] },
    { "id": 10, "tasks": ["15.1", "15.2", "16.1", "16.2", "16.3", "16.4", "17.1", "18.1", "18.2", "18.3", "18.4", "18.5", "18.6", "18.7", "19.1", "21.1"] },
    { "id": 11, "tasks": ["15.3", "17.2", "17.3", "17.4", "17.5", "17.6", "17.7", "17.8", "21.2"] },
    { "id": 12, "tasks": ["15.4", "21.3"] },
    { "id": 13, "tasks": ["21.4", "21.5", "21.6", "21.7", "21.8"] },
    { "id": 14, "tasks": ["22.1", "23.1", "23.2"] },
    { "id": 15, "tasks": ["22.2", "23.3"] },
    { "id": 16, "tasks": ["22.3", "24.1"] }
  ]
}
```
