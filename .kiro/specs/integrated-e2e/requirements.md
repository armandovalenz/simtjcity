# Requirements Document

## Introduction

`integrated-e2e` proves that the specs built in Waves 0 to 5 work together as one product. It scripts the MVP exit test from `docs/DELIVERY_ROADMAP.md` as a single Playwright vertical slice, adds the negative paths that the truthfulness rules in `product.md` depend on, and produces a traceability matrix and a per-run evidence report. It does not test any unit in isolation; it checks the seams between units and records what actually ran.

- **Owner:** `integration-owner`.
- **Owned paths (per `structure.md`):** `tests/e2e/**`, including Playwright tests, page helpers, the supporting scripts under `tests/e2e/scripts/` and the configuration under `tests/e2e/config/`.
- **Consumes read-only:** `packages/contracts` (`ResultManifest`, `RunMetrics`, `ComparisonResult`, `EvaluationReport`, `ErrorEnvelope`, `RunEvent`, Key_Builder, Contract_Constants, D-02 metric unit map); the seeded Zona Río fixture under `fixtures/zona-rio/` (`geospatial-persistence`); the Sumo_Runner image and its Local_Runner_Mode (`simulation-lifecycle`); the Topic_Builder and Iot_Authorizer (`realtime-mqtt`); the Label_Bar, Runtime_Config and Fallback_Flag surface (`web-shell-auth`); the Banned_Wording_List (`scenario-comparison`); the Prediction_Wording_List, Winner_Wording_List and Recorded_Model (`ai-evaluation-agent`); the Fallback_Seeder, Environment names and `dev` stack outputs (`infrastructure-security`); every `.kiro/specs/*/requirements.md` file as input to the Trace_Matrix.
- **Depends on:** every other spec. Each must pass its own exit gate (G0 to G5) before the slice step that exercises it is expected to pass.
- **AI-DLC wave:** Wave 6 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G6:** the MVP exit test in `docs/DELIVERY_ROADMAP.md` passes end to end.
- **Merge rule:** `tests/e2e/**` is not a shared path. Changes this spec needs outside it (CI workflow under `.github/`, `pnpm-workspace.yaml` entry, test hooks in feature code) are requested from the path owner and merge before the dependent `tests/e2e` PR (Assumptions A-02, A-03, A-05).

**Out of scope:**

- Unit, property and contract tests inside other specs' paths. Each owning spec writes and maintains its own; this spec only reads their `@req` tags.
- Deploying, updating or tearing down AWS stacks and environments. These belong to `infrastructure-security`.
- The Playwright harness placeholder and the `test:e2e` root script. These belong to `repo-scaffold` (REQ-REPO-SCAFFOLD-09).
- Seeding the precomputed demo run. This belongs to `infrastructure-security` (Fallback_Seeder).
- Load, soak and multi-user concurrency testing. These are post-MVP.

## Glossary

- **E2E_Suite**: All Playwright tests and supporting scripts under `tests/e2e/`, run by `pnpm test:e2e`.
- **Vertical_Slice**: The single ordered Playwright test file `tests/e2e/slice/mvp-exit.spec.ts` that scripts the MVP exit test.
- **Slice_Config**: The committed file `tests/e2e/config/slice.json` holding the fixed inputs of the Vertical_Slice: study area sub-portion, `edgeId` to reverse, `junctionId` and phase to retime, `seed`, `durationSeconds`, and the alternate `seed` used for the incomparable run.
- **Execution_Mode**: The value of the environment variable `SIMTJ_E2E_MODE`: `local` (default) or `cloud`.
- **Local_Fixture_Mode**: The Execution_Mode `local`. Real SUMO runs in the Sumo_Runner container in Local_Runner_Mode against `fixtures/zona-rio/`; AWS services are replaced by Local_Substitutes; no AWS credentials are present.
- **Cloud_Mode**: The Execution_Mode `cloud`. The E2E_Suite drives the deployed `dev` Environment through its public endpoints.
- **Local_Substitute**: A local emulator or a Contract_Fake that stands in for one AWS service in Local_Fixture_Mode. Each has a name, the service it replaces and a version, listed in `tests/e2e/config/substitutes.json`.
- **Contract_Fake**: A Local_Substitute written in `tests/e2e/` that accepts and returns only payloads that pass the `packages/contracts` schemas for the service it replaces.
- **Cloud_Approval**: The pair of a non-empty `SIMTJ_E2E_APPROVED_BY` environment variable naming the approving human and a CI job running under the protected CI environment `e2e-cloud` that requires reviewer approval.
- **E2E_Run**: One execution of the E2E_Suite, identified by `e2eRunId` = `e2e-` followed by a UUID v4 in lowercase.
- **E2E_Test_User**: One of two dedicated test identities, `User_A` and `User_B`, each with its own projects. In Cloud_Mode these are Cognito users in the `dev` user pool (D-03); in Local_Fixture_Mode they are tokens signed by the local identity Contract_Fake.
- **Owned_Test_Resource**: A project, study area, scenario, scenario version, run, comparison or evaluation report created by an E2E_Run, owned by an E2E_Test_User and belonging to a project whose name starts with `{e2eRunId}-`.
- **Cleanup_Script**: `tests/e2e/scripts/cleanup.ts`, which removes Owned_Test_Resources after a Cloud_Mode E2E_Run.
- **Verified_Run**: As defined in `ai-evaluation-agent`: a run with `status` `SUCCEEDED` whose result manifest passes the `ResultManifest` contract and whose artifact checksums match the manifest.
- **Manifest_Verifier**: The E2E_Suite helper that downloads a result manifest and its artifacts through the API, validates the manifest against the `ResultManifest` contract and recomputes each artifact SHA-256.
- **Delta_Oracle**: The E2E_Suite helper that recomputes each D-02 metric delta as `candidateValue - baselineValue` from the two runs' `metrics.json` files, independently of `services/comparison`.
- **Comparability_Fields**: As defined in `scenario-comparison`: `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds` and the pinned SUMO version.
- **E2E_Harness**: As defined in `repo-scaffold`: the Playwright configuration at `tests/e2e/playwright.config.ts`.
- **Error_Envelope**: As defined in `data-contracts`: `code`, `message`, `correlationId`, `retryable` and optional `fieldErrors`.
- **Validation_Result**: As defined in `2d-editor`: the Patch_Set_Validator output with `valid` and a list of `ERROR` and `WARNING` issues.
- **Correlation_Id**: As defined in `web-shell-auth`: the UUID v4 sent in `X-Correlation-Id`.
- **Label_Bar**, **Runtime_Config**, **Fallback_Flag**: As defined in `web-shell-auth`. `fallbackMode` in Runtime_Config is `off` or `precomputed`.
- **Banned_Wording_List**: As defined in `scenario-comparison`.
- **Prediction_Wording_List**, **Winner_Wording_List**, **Recorded_Model**: As defined in `ai-evaluation-agent`.
- **Events_Topic**, **Iot_Authorizer**: As defined in `realtime-mqtt`.
- **Local_Runner_Mode**, **Runner_Exit_Code**: As defined in `simulation-lifecycle`.
- **Trace_Matrix**: The generated files `tests/e2e/traceability/matrix.json` and `tests/e2e/traceability/matrix.md` mapping each requirement ID to the tests that cite it.
- **Trace_Generator**: `tests/e2e/scripts/trace-matrix.ts`, which builds and checks the Trace_Matrix.
- **Req_Tag**: A test annotation of the form `@req REQ-<SPEC>-NN`, written in a TypeScript or Python comment or as a Playwright annotation, that cites one requirement ID.
- **P0_Requirement**: A requirement whose heading in any `.kiro/specs/*/requirements.md` ends with `, P0)`.
- **Evidence_Report**: The files `evidence.json` and `evidence.md` written for each E2E_Run under `tests/e2e/.output/{e2eRunId}/` and uploaded as a CI artifact.
- **Quarantine_List**: The committed file `tests/e2e/quarantine.json`, each entry holding `testId`, `owner`, `reason`, `issueUrl` and `addedOn` (ISO date).
- **Gate_Verdict**: The field `g6` in the Evidence_Report, with value `MET` or `NOT_MET` and a list of reasons.
- **Injected_Clock**: The Playwright `page.clock` installed at the fixed instant `2026-01-05T15:00:00Z` before each test.
- **study area**, **network revision**, **demand revision**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`.
- **product agent**: One of the runtime Strands agents on AgentCore; this spec exercises the **evaluation agent** only.

## Requirements

### Requirement 1: Execution modes and cloud gating (REQ-INTEGRATED-E2E-01, P0)

**User Story:** As the integration owner, I want the slice to run in CI without AWS credentials and against the real dev environment only with human approval, so that every PR gets integration feedback and cloud spend stays deliberate.

#### Acceptance Criteria

1. WHEN `pnpm test:e2e` is run with `SIMTJ_E2E_MODE` unset, THE E2E_Suite SHALL run in Local_Fixture_Mode.
2. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL run the Sumo_Runner image in Local_Runner_Mode against `fixtures/zona-rio/` so that every run executes real SUMO with the Pinned_Sumo_Version.
3. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL replace S3, DynamoDB, Step Functions, IoT Core, Cognito and Bedrock AgentCore with the Local_Substitutes listed in `tests/e2e/config/substitutes.json`, using the Recorded_Model for the evaluation agent.
4. IF any AWS credential variable (`AWS_ACCESS_KEY_ID`, `AWS_SESSION_TOKEN`, `AWS_PROFILE`) is set while in Local_Fixture_Mode, THEN THE E2E_Suite SHALL exit non-zero before the first test with the message `E2E_LOCAL_CREDENTIALS_PRESENT`.
5. IF a request to a host ending in `.amazonaws.com` or `.amazoncognito.com` is attempted while in Local_Fixture_Mode, THEN THE E2E_Suite SHALL fail the current test with reason `E2E_LOCAL_CLOUD_EGRESS` naming the host.
6. THE Evidence_Report of a Local_Fixture_Mode E2E_Run SHALL record `mode: "local-fixture"` and the name, replaced service and version of every Local_Substitute used, and SHALL record no field that names a cloud resource ARN, account ID or Step Functions execution.
7. WHEN `SIMTJ_E2E_MODE` is `cloud` and Cloud_Approval is present and `SIMTJ_E2E_ENV` is `dev`, THE E2E_Suite SHALL run the Vertical_Slice against the `dev` Environment endpoints read from the `dev` stack outputs.
8. IF `SIMTJ_E2E_MODE` is `cloud` and Cloud_Approval is absent, THEN THE E2E_Suite SHALL mark every Cloud_Mode test as skipped with reason `CLOUD_MODE_NOT_APPROVED` and SHALL report zero Cloud_Mode tests as passed.
9. IF `SIMTJ_E2E_MODE` is `cloud` and `SIMTJ_E2E_ENV` is any value other than `dev`, THEN THE E2E_Suite SHALL exit non-zero before the first test with the message `E2E_ENV_NOT_ALLOWED`.
10. THE E2E_Suite SHALL set the Gate_Verdict to `MET` only when the Vertical_Slice passed in Cloud_Mode in the same E2E_Run, and SHALL set `NOT_MET` with reason `CLOUD_SLICE_NOT_RUN` when the Vertical_Slice ran only in Local_Fixture_Mode.
11. WHEN a Cloud_Mode E2E_Run ends with any outcome, THE Cleanup_Script SHALL delete through the public API only Owned_Test_Resources of that `e2eRunId` and SHALL list in the Evidence_Report field `cleanup.stranded` every Owned_Test_Resource it could not delete, with the API error code.
12. IF a project whose name starts with `e2e-` is older than 24 hours and owned by an E2E_Test_User, THEN THE Cleanup_Script SHALL delete the project's Owned_Test_Resources on its next run and record each as `cleanup.swept`.

### Requirement 2: Slice authoring path (REQ-INTEGRATED-E2E-02, P0)

**User Story:** As the integration owner, I want the slice to sign in, open Zona Río and save a baseline and a candidate scenario version through the UI, so that the editing half of the MVP exit test is proven against the real web app.

#### Acceptance Criteria

1. WHEN the Vertical_Slice starts, THE Vertical_Slice SHALL sign in as User_A through the web app sign-in flow and assert that the project list shows only User_A projects.
2. WHEN User_A creates a project named `{e2eRunId}-slice` and selects the Slice_Config sub-portion of the Zona Río study area (D-01), THE Vertical_Slice SHALL assert that the study area reaches `READY` and displays the `networkRevisionId` recorded in `fixtures/zona-rio/`.
3. WHEN User_A saves the unedited scenario, THE Vertical_Slice SHALL assert that scenario version `v000001` (D-05) exists with a patch set of zero operations.
4. WHEN User_A applies the Slice_Config operation (direction reversal of the Slice_Config `edgeId`, or phase retiming of the Slice_Config `junctionId`) and requests validation, THE Vertical_Slice SHALL assert that the Validation_Result has `valid: true` and no `ERROR` issue.
5. WHEN User_A saves the validated edit, THE Vertical_Slice SHALL assert that scenario version `v000002` exists with exactly one operation whose `type` and target ID equal the Slice_Config values.
6. WHEN the page is reloaded after criterion 5, THE Vertical_Slice SHALL assert that `v000001` still has zero operations and that both versions reference the same `networkRevisionId`.
7. THE Vertical_Slice SHALL locate UI elements by ARIA role and accessible name, and SHALL use a `data-testid` selector only where Assumptions A-05 lists it.

### Requirement 3: Slice run path and verified results (REQ-INTEGRATED-E2E-03, P0)

**User Story:** As the integration owner, I want the slice to run the baseline and candidate, watch authenticated progress and independently verify the stored results, so that no run is counted as successful on an exit code alone.

#### Acceptance Criteria

1. WHEN User_A launches runs for `v000001` and `v000002`, THE Vertical_Slice SHALL launch both with the Slice_Config `seed` and `durationSeconds` and the fixture's `demandRevisionId`.
2. WHEN both runs are created, THE Vertical_Slice SHALL assert that the two run items have equal values for every Comparability_Fields member.
3. WHILE a run is not terminal, THE Vertical_Slice SHALL assert that the progress shown in the web app comes from `RunEvent` messages received on that run's Events_Topic over an authenticated connection, with strictly increasing `sequence` values.
4. THE Vertical_Slice SHALL assert that each run's observed status sequence is an ordered subsequence of `CREATED → VALIDATING → QUEUED → PREPARING → RUNNING → FINALIZING → SUCCEEDED`.
5. WHEN a run shows `SUCCEEDED`, THE Manifest_Verifier SHALL validate the result manifest against the `ResultManifest` contract, recompute the SHA-256 of every listed artifact, and assert that each equals the manifest checksum.
6. WHEN a run shows `SUCCEEDED`, THE Manifest_Verifier SHALL assert that `metrics.json` and at least one trajectory chunk are listed in the result manifest and present in storage.
7. IF a manifest checksum differs from the recomputed SHA-256 or a required artifact is missing, THEN THE Vertical_Slice SHALL fail with reason `E2E_MANIFEST_UNVERIFIED` naming the `runId` and the artifact key.
8. IF a run is not terminal within 900 seconds of harness time in Local_Fixture_Mode or 2,700 seconds in Cloud_Mode, THEN THE Vertical_Slice SHALL fail with reason `E2E_RUN_TIMEOUT`, the `runId` and the last observed status.
9. THE Vertical_Slice SHALL send an `X-Correlation-Id` on each run launch request and SHALL assert that the same Correlation_Id appears in the run item and its result manifest.

### Requirement 4: Slice replay, comparison and evaluation (REQ-INTEGRATED-E2E-04, P0)

**User Story:** As the integration owner, I want the slice to replay the candidate in 3D, compare it with the baseline and request an evaluation, so that the result half of the MVP exit test is proven and every displayed number is checked against an independent oracle.

#### Acceptance Criteria

1. WHEN User_A opens the candidate run in 3D, THE Vertical_Slice SHALL assert that the mode label reads `REPLAY` and that the label `LIVE` is absent.
2. WHEN replay advances the simulation clock to the Slice_Config `checkSimTimeSeconds`, THE Vertical_Slice SHALL assert that the scene reports at least one rendered vehicle, reading simulation time from the playback clock rather than wall-clock time.
3. WHEN User_A compares the candidate with the baseline, THE Vertical_Slice SHALL assert that the `ComparisonResult` has `comparable: true` and one Delta_Entry for each D-02 metric.
4. FOR ALL Delta_Entry values in the slice `ComparisonResult`, THE Vertical_Slice SHALL assert that `delta` equals the Delta_Oracle value within an absolute tolerance of 1e-9 and that the comparison table shows the same value at the precision of the D-02 unit map.
5. WHEN User_A requests an evaluation for the comparison, THE Vertical_Slice SHALL assert that the `EvaluationReport` reaches `SUCCEEDED` and that every numeric `baseline`, `candidate` and `delta` value in `findings` equals a Delta_Entry value of the same `metric` and `candidateRunId`.
6. THE Vertical_Slice SHALL assert that every `evidenceRunIds` entry in the report is the baseline or candidate `runId`.
7. THE Vertical_Slice SHALL assert that the report panel's visible text contains no Prediction_Wording_List phrase, matched case-insensitively.

### Requirement 5: Failed run path (REQ-INTEGRATED-E2E-05, P0)

**User Story:** As a planner, I want a run built from a bad patch set to end as an explicit failure, so that I never mistake a broken scenario for a result.

#### Acceptance Criteria

1. WHEN User_A submits through the API a schema-valid patch set containing a transit route whose consecutive stops have no connected path, and launches a run on the resulting scenario version, THE E2E_Suite SHALL assert that the run reaches `FAILED` with failure category `VALIDATION_FAILED` naming the `routeId` and `opId`.
2. WHEN the failed run is displayed, THE E2E_Suite SHALL assert that the web app shows the status "Failed" and the failure category, and shows no metric value, no `SUCCEEDED` text and no replay or compare control for that run.
3. WHEN the failed run's `runId` is submitted in a comparison request, THE E2E_Suite SHALL assert that the response is an Error_Envelope with a stable `code`, `message`, `correlationId` and `retryable`, and that no comparison is created.
4. IF a patch set that fails the `packages/contracts` schema (unknown operation `type`) is submitted, THEN THE E2E_Suite SHALL assert that the response has code `VALIDATION_ERROR` with a `fieldErrors` path and that no new scenario version exists afterwards.

### Requirement 6: Incomparable runs path (REQ-INTEGRATED-E2E-06, P0)

**User Story:** As a planner, I want runs that differ in setup to be disclosed as not comparable, so that I am not shown a delta that mixes two causes.

#### Acceptance Criteria

1. WHEN User_A launches a run of `v000002` with the Slice_Config alternate `seed` and compares the run with the baseline, THE E2E_Suite SHALL assert that the `ComparisonResult` has `comparable: false`, an empty `deltas` array and one `mismatches` entry with `field: "seed"`.
2. WHEN the incomparable comparison is displayed, THE E2E_Suite SHALL assert that the comparison view shows a "Not comparable" disclosure naming the differing field and shows no delta value.
3. WHEN an evaluation is requested for the incomparable comparison, THE E2E_Suite SHALL assert that the report has empty `findings`, contains the sentence "These runs are not comparable, so no candidate is ranked against the baseline." and contains no Winner_Wording_List phrase.

### Requirement 7: Cross-user isolation (REQ-INTEGRATED-E2E-07, P0)

**User Story:** As a planner, I want my projects, run progress and result files to be invisible to other users, so that my work stays private.

#### Acceptance Criteria

1. WHEN User_B signs in after User_A has created the slice project, THE E2E_Suite SHALL assert that User_B's project list does not contain any User_A project.
2. WHEN User_B requests User_A's project, scenario version, run or comparison by ID through the API, THE E2E_Suite SHALL assert that each response has HTTP status 403 or 404 with an Error_Envelope and contains no User_A field value other than the requested ID.
3. WHEN User_B requests an artifact download URL for a User_A run, THE E2E_Suite SHALL assert that no presigned URL is returned.
4. WHILE in Cloud_Mode, WHEN User_B attempts to subscribe to a User_A run's Events_Topic, THE E2E_Suite SHALL assert that the subscription is refused or receives zero messages while User_A's run publishes at least one event.
5. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL invoke the Iot_Authorizer handler with User_B's token and User_A's Events_Topic and assert a deny decision, and SHALL record the check as `handler-level` in the Evidence_Report.

### Requirement 8: Truthfulness assertions and fallback rehearsal (REQ-INTEGRATED-E2E-08, P0)

**User Story:** As a planner, I want the labels that tell me what kind of data I am seeing to be checked on every screen of the slice, so that a regression in any one spec cannot silently remove them.

#### Acceptance Criteria

1. WHEN the Vertical_Slice visits any authenticated route, THE Vertical_Slice SHALL assert that the Label_Bar shows `SYNTHETIC DEMAND`.
2. WHEN the Vertical_Slice displays run results, 3D replay, a comparison or an evaluation report, THE Vertical_Slice SHALL assert that the Label_Bar shows `SIMULATED`.
3. WHILE the 3D view is open, THE Vertical_Slice SHALL assert that exactly one of `LIVE` and `REPLAY` is shown, with `LIVE` only while the run is non-terminal and subscribed.
4. WHEN the comparison view or report panel is displayed, THE Vertical_Slice SHALL assert that its visible text contains no Banned_Wording_List phrase, matched case-insensitively.
5. WHILE `fallbackMode` in Runtime_Config is `off`, THE Vertical_Slice SHALL assert that `PRECOMPUTED` is absent from every route.
6. WHERE `fallbackMode` is `precomputed`, THE E2E_Suite SHALL run the test `tests/e2e/fallback/precomputed-replay.spec.ts`, which opens the seeded precomputed run in 3D and asserts that replay advances, that `REPLAY` and `PRECOMPUTED` are both shown on every visited route, and that `LIVE` is absent.
7. WHERE `fallbackMode` is `precomputed`, THE fallback test SHALL assert that a run launch attempt starts no new run and shows the response Error_Envelope message.
8. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL run the fallback test once per E2E_Run by serving a Runtime_Config with `fallbackMode: "precomputed"` and a precomputed run copied from a Verified_Run of the same E2E_Run.

### Requirement 9: Keyboard and automated accessibility checks (REQ-INTEGRATED-E2E-09, P0)

**User Story:** As a planner who uses a keyboard or screen reader, I want the essential select, edit and save path tested without a mouse, so that accessibility is held to P0 across all specs.

#### Acceptance Criteria

1. THE E2E_Suite SHALL include the test `tests/e2e/a11y/keyboard-path.spec.ts` that signs in, selects the study area, applies the Slice_Config operation, validates and saves a scenario version using only `page.keyboard` input, with no `click`, `hover` or pointer call.
2. WHEN the keyboard test saves the scenario version, THE keyboard test SHALL assert the same version and operation as Requirement 2 criterion 5.
3. WHEN each of the sign-in, project list, editor, run status, 3D replay, comparison and report views is rendered, THE E2E_Suite SHALL run `@axe-core/playwright` with the WCAG 2.1 A and AA rule tags.
4. IF axe reports a violation of impact `serious` or `critical`, THEN THE E2E_Suite SHALL fail the test and list each rule ID and target selector in the Evidence_Report.
5. THE E2E_Suite SHALL record axe violations of impact `minor` or `moderate` in the Evidence_Report without failing the test.

### Requirement 10: Requirement-to-test traceability matrix (REQ-INTEGRATED-E2E-10, P0)

**User Story:** As the integration owner, I want every P0 requirement across all specs mapped to at least one automated test, so that G6 cannot pass with an untested promise.

#### Acceptance Criteria

1. WHEN the Trace_Generator runs, THE Trace_Generator SHALL extract every requirement ID and its priority from the headings of every `.kiro/specs/*/requirements.md` file.
2. WHEN the Trace_Generator runs, THE Trace_Generator SHALL collect every Req_Tag from `*.test.ts`, `*.spec.ts` and `test_*.py` files in the repository, excluding `node_modules/` and `.venv/`.
3. THE Trace_Generator SHALL write the Trace_Matrix with, per requirement ID, the spec, priority, and the list of test file paths and test names that cite it, sorted by requirement ID.
4. IF any P0_Requirement has no citing test, THEN THE Trace_Generator SHALL exit non-zero and print each unmapped ID with the message `TRACE_P0_UNMAPPED`.
5. IF a Req_Tag cites an ID that no requirements file defines, THEN THE Trace_Generator SHALL exit non-zero with the message `TRACE_UNKNOWN_REQ` and the file path.
6. IF the committed Trace_Matrix differs from the regenerated Trace_Matrix, THEN THE Trace_Generator `--check` mode SHALL exit non-zero with the message `TRACE_MATRIX_STALE`.
7. THE Trace_Generator SHALL produce byte-identical output when run twice on the same commit.
8. THE E2E_Suite SHALL cite each REQ-INTEGRATED-E2E P0 requirement with at least one Req_Tag in `tests/e2e/`.

### Requirement 11: Evidence report (REQ-INTEGRATED-E2E-11, P0)

**User Story:** As the integration owner, I want each E2E run to record what ran, where, with which versions and with what measured numbers, so that the MVP exit claim rests on recorded evidence rather than promises.

#### Acceptance Criteria

1. WHEN an E2E_Run ends with any outcome, THE E2E_Suite SHALL write the Evidence_Report with `e2eRunId`, `mode`, git commit SHA, Environment name, start and end timestamps, and the Gate_Verdict.
2. THE Evidence_Report SHALL record the versions of Node, Python, Playwright, the browser, the Pinned_Sumo_Version, the Sumo_Runner image digest, the `packages/contracts` schema version and the evaluation `promptVersion`.
3. THE Evidence_Report SHALL record the `projectId`, `scenarioVersionId`, `runId`, `networkRevisionId`, `demandRevisionId`, `seed`, `comparisonId` and `reportId` produced by the Vertical_Slice.
4. THE Evidence_Report SHALL record, per test, the status `passed`, `failed`, `skipped`, `flaky` or `quarantined` and, for every status other than `passed`, a reason string.
5. THE Evidence_Report SHALL record measured values for p50 and p95 API latency per route, run launch-to-terminal duration, launch-to-first-`RunEvent` latency, median and 5th-percentile replay fps, and evaluation request-to-`SUCCEEDED` duration.
6. WHILE in Cloud_Mode, THE Evidence_Report SHALL record the run's Fargate vCPU-seconds and GB-seconds, the evaluation's Bedrock input and output tokens, and a computed cost in USD with the pricing source URL and date.
7. IF a measurement is unavailable, THEN THE Evidence_Report SHALL record that measurement as `null` with a `reason`, and SHALL record no estimated or default value in its place.
8. THE Evidence_Report SHALL list screenshots, videos and traces under `attachments` only, and THE Gate_Verdict SHALL be computed from test statuses and assertions without reference to attachments.
9. THE Evidence_Report SHALL contain no access token, ID token, presigned URL query string, password or full evaluation prompt text.

### Requirement 12: Determinism and flake policy (REQ-INTEGRATED-E2E-12, P0)

**User Story:** As a development agent, I want E2E results to depend only on code and fixtures, and flaky tests to be visible with an owner, so that a red or green CI run means something.

#### Acceptance Criteria

1. THE E2E_Suite SHALL read every seed and run input from the Slice_Config and SHALL generate no random seed at run time.
2. WHEN each test starts, THE E2E_Suite SHALL install the Injected_Clock before the first navigation.
3. THE E2E_Suite SHALL contain no assertion that compares a wall-clock duration to a threshold, except the run timeouts in Requirement 3 criterion 8.
4. IF a file under `tests/e2e/` calls `waitForTimeout` or `setTimeout` for waiting, THEN THE E2E lint check SHALL fail with the file path and line.
5. THE E2E_Harness configuration SHALL set Playwright `retries` to 1, so that each failing test is retried at most once.
6. WHEN a test fails and then passes on retry, THE E2E_Suite SHALL record the test as `flaky` with both attempt outcomes in the Evidence_Report.
7. WHILE a test's `testId` is in the Quarantine_List, THE E2E_Suite SHALL still run the test and record its status as `quarantined` with the entry's `owner` and `reason`, without failing the E2E_Run.
8. IF a Quarantine_List entry lacks `owner` or `issueUrl`, or its `addedOn` is more than 14 days before the commit date, THEN THE E2E lint check SHALL fail with the `testId`.
9. IF a Vertical_Slice test is in the Quarantine_List, THEN THE E2E_Suite SHALL set the Gate_Verdict to `NOT_MET` with reason `SLICE_QUARANTINED`.
10. IF a test under `tests/e2e/` is skipped with `test.skip` or `test.fixme` without a reason string, THEN THE E2E lint check SHALL fail with the file path.

## Assumptions and open decisions

- **A-01:** Local_Substitutes default to DynamoDB Local, MinIO for S3, Eclipse Mosquitto for MQTT, and Contract_Fakes for Step Functions, Cognito and AgentCore (with the Recorded_Model). These are test-only tools inside `tests/e2e/`, not product services, so no ADR is assumed. Confirm, or require an ADR row.
- **A-02:** The CI workflow that runs Local_Fixture_Mode on every PR, the protected `e2e-cloud` CI environment with required reviewers, and the Trace_Generator `--check` job live under `.github/` and are requested from `infra-agent`.
- **A-03:** `tests/e2e/` becomes a pnpm workspace package `@simtj/e2e`, which needs an entry in `pnpm-workspace.yaml` owned by `repo-scaffold`.
- **A-04:** The Sumo_Runner image is Linux ARM64. CI runs Local_Fixture_Mode on an ARM64 runner; emulating ARM64 on x86 would make the run timeouts in Requirement 3 criterion 8 unrealistic. Confirm runner availability.
- **A-05:** The slice needs the following from feature specs, requested from each owner: a playback-clock and rendered-vehicle-count readout plus the fps measurement from `3d-playback`; accessible names for the mode label, run status and Label_Bar entries; any `data-testid` the owner judges unavoidable, listed in `tests/e2e/config/selectors.md`.
- **A-06:** The API offers delete operations for projects and their children so the Cleanup_Script can remove Owned_Test_Resources. Immutable S3 objects under a deleted project may only be removable by lifecycle rules; if no delete API exists, cleanup records everything under `cleanup.stranded`. Confirm with `geospatial-persistence` and `infrastructure-security`.
- **A-07:** Other specs adopt the Req_Tag convention in their tests. Requirement 10 criterion 4 will fail for every spec that has not tagged its tests yet; the integration owner raises one request per spec rather than editing their files.
- **A-08:** The fixed inputs in Slice_Config (sub-portion, `edgeId`, `junctionId`, `seed`, `durationSeconds`, alternate seed, `checkSimTimeSeconds`) are chosen with `geo-agent` from the committed Zona Río fixture so that the baseline is routable and runs within the timeouts.
- **A-09:** The failure category for an unroutable transit route is `VALIDATION_FAILED` per `simulation-lifecycle`. The Error_Envelope code for comparing a non-Verified_Run is whatever `scenario-comparison` defines; Requirement 5 criterion 3 asserts only the envelope shape.
- **A-10:** Cloud_Mode targets only `dev`. A fallback rehearsal against the `demo` Environment is a manual step outside this spec.
- **A-11:** Run timeouts of 900 seconds (local) and 2,700 seconds (cloud) are starting bounds. They change once the Evidence_Report records measured run durations.

## Risks

- **R-01:** The slice depends on all 13 other specs, so one late spec blocks G6. Mitigation: each slice step is a separate `test.step`, so the Evidence_Report shows which spec boundary failed.
- **R-02:** Local_Substitutes can drift from AWS behaviour, for example IoT authorizer semantics or Step Functions retries. Mitigation: Contract_Fakes accept only contract-valid payloads, and G6 requires a Cloud_Mode pass.
- **R-03:** Real SUMO runs make CI slow. If Local_Fixture_Mode takes more than 20 minutes per PR, the suite may need to split into a per-PR subset and a nightly full slice.
- **R-04:** The Trace_Matrix gate can fail for reasons outside this spec (untagged tests elsewhere). If it blocks unrelated PRs, it could be run as advisory until Wave 6 starts; that would weaken the gate and needs human sign-off.
- **R-05:** Cloud_Mode cost and stranded test data, since immutable artifacts may outlive cleanup. Mitigation: ownership-prefixed projects, the 24-hour sweep, and recorded stranded resources.
- **R-06:** The Recorded_Model makes the local evaluation step pass only for recorded inputs. A change to the slice inputs requires re-recording through `evaluation-agent`.
