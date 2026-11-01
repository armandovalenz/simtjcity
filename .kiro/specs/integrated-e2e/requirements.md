# Requirements Document

## Introduction

`integrated-e2e` proves that the specs built in Waves 0 to 5 work together as one product. It scripts the MVP exit test in `docs/AIDLC_SPEC_MAP.md` as a single Playwright vertical slice, adds the negative paths that the truthfulness rules in `product.md` depend on, and produces a traceability matrix and a per-run evidence report. It does not test any unit in isolation; it checks the seams between units and records what actually ran.

- **Owner:** `integration-owner`.
- **Owned paths (per `structure.md`):** `tests/e2e/**`, including Playwright tests, page helpers, the supporting scripts under `tests/e2e/scripts/` and the configuration under `tests/e2e/config/`.
- **Consumes read-only:** `docs/ACCESS_CONTROL.md` (D-06); `packages/contracts` (`ResultManifest`, `RunMetrics`, `ComparisonResult`, `EvaluationReport`, `ErrorEnvelope`, `RunEvent`, `ProjectMembership`, Role, Permission, Permission_Matrix, Authorize_Function, Key_Builder, Contract_Constants, D-02 metric unit map); the seeded Zona Río fixture under `fixtures/zona-rio/`, including the Zona_Rio_Zone_Fixture under `fixtures/zona-rio/zones/`, the Zone_Set API, the demand build API and the Project_Deletion API (`geospatial-persistence`); the Sumo_Runner image and its Local_Runner_Mode (`simulation-lifecycle`); the Topic_Builder and Iot_Authorizer (`realtime-mqtt`); the Label_Bar, Runtime_Config and Fallback_Flag surface (`web-shell-auth`); the Banned_Wording_List (`scenario-comparison`); the Prediction_Wording_List, Winner_Wording_List and Recorded_Model (`ai-evaluation-agent`); the Fallback_Seeder, Environment names and `dev` stack outputs (`infrastructure-security`); every `.kiro/specs/*/requirements.md` file as input to the Trace_Matrix.
- **Depends on:** every other spec. Each must pass its own exit gate (G0 to G5) before the slice step that exercises it is expected to pass.
- **AI-DLC wave:** Wave 6 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G6:** the MVP exit test in `docs/AIDLC_SPEC_MAP.md` passes end to end.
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
- **Slice_Config**: The committed file `tests/e2e/config/slice.json` holding the fixed inputs of the Vertical_Slice: study area sub-portion, `edgeId` to reverse, `junctionId` and phase to retime, `seed`, `durationSeconds`, the alternate `seed` used for the incomparable run, and the Demand_Inputs.
- **Demand_Inputs**: The `trafficInputs`, `odMatrix`, optional `timeProfile` and `seed` held in the Slice_Config and sent in every demand build request of the E2E_Suite, written against the zones of the Zona_Rio_Zone_Fixture.
- **Zona_Rio_Zone_Fixture**: As defined in `geospatial-persistence` Requirement 28: the committed zone set under `fixtures/zona-rio/zones/`.
- **Zone_Set_Pointer**, **Demand_Build**: As defined in `geospatial-persistence`. A Zone_Set_Pointer is created by `POST /projects/{projectId}/areas/{areaId}/zone-sets` (`zones.manage`); a Demand_Build is created by `POST /projects/{projectId}/demand-builds` (`demand.edit`) and carries `demandRevisionId` once `READY`.
- **Project_Demand_Revision**: The demand revision built inside one project of an E2E_Run from the Zona_Rio_Zone_Fixture and the Demand_Inputs under Requirement 14. Every run of an E2E_Run uses the Project_Demand_Revision of its own project.
- **Project_Deletion**: As defined in `geospatial-persistence` Requirement 29: the Admin-only (`project.delete`), idempotent, asynchronous cascade started by `DELETE /projects/{projectId}` that removes every S3 object under `projects/{projectId}/` and every DynamoDB item of the project, with its status read through `GET /projects/{projectId}/deletion`.
- **Execution_Mode**: The value of the environment variable `SIMTJ_E2E_MODE`: `local` (default) or `cloud`.
- **Local_Fixture_Mode**: The Execution_Mode `local`. Real SUMO runs in the Sumo_Runner container in Local_Runner_Mode against `fixtures/zona-rio/`; AWS services are replaced by Local_Substitutes; no AWS credentials are present.
- **Cloud_Mode**: The Execution_Mode `cloud`. The E2E_Suite drives the deployed `dev` Environment through its public endpoints.
- **Local_Substitute**: A local emulator or a Contract_Fake that stands in for one AWS service in Local_Fixture_Mode. Each has a name, the service it replaces and a version, listed in `tests/e2e/config/substitutes.json`.
- **Contract_Fake**: A Local_Substitute written in `tests/e2e/` that accepts and returns only payloads that pass the `packages/contracts` schemas for the service it replaces.
- **Cloud_Approval**: The pair of a non-empty `SIMTJ_E2E_APPROVED_BY` environment variable naming the approving human and a CI job running under the protected CI environment `e2e-cloud` that requires reviewer approval.
- **E2E_Run**: One execution of the E2E_Suite, identified by `e2eRunId` = `e2e-` followed by a UUID v4 in lowercase.
- **E2E_Test_User**: One of five dedicated test identities, each holding exactly one Role: `User_A` Scenario Admin (`simtj-scenario-admin`), `User_B` Scenario Runner (`simtj-scenario-runner`), `User_C` 3D Player (`simtj-player`), `User_D` Admin (`simtj-admin`) and `User_E` Scenario Runner (`simtj-scenario-runner`) that is never added as a member of any project. In Cloud_Mode these are native dev-only Cognito users that exist only in the `dev` user pool and do not use Email_Code_Sign_In, created by the E2E_Users_Script, placed in the native Cognito group named after their Role and able to sign in only through the E2E_Client (`infrastructure-security` Requirement 14); their credentials are read from E2E_Users_Secret at test time. In Local_Fixture_Mode they are tokens signed by the local identity Contract_Fake whose `cognito:groups` claim holds the same single Role value.
- **Role**, **Permission**, **Permission_Matrix**: As defined in `data-contracts` (D-06). The Permission_Matrix in `packages/contracts` is the authority; `docs/ACCESS_CONTROL.md` records the decision.
- **Authorize_Function**: The pure function `authorize({ role, permission, isProjectMember, isRunCreator })` exported by `packages/contracts`, returning `{ allowed, reason }`.
- **Caller_Role**: The single Role in the `cognito:groups` claim of the validated token, set by the Pre_Token_Trigger. No request header, body, query or path value supplies or overrides it.
- **Pre_Token_Trigger**: As defined in `infrastructure-security` and `geospatial-persistence`: the Cognito pre token generation trigger that sets `cognito:groups` to one resolved Role.
- **Project_Membership**: As defined in `geospatial-persistence`: the item `PROJECT#<projectId>` / `MEMBER#<userSub>` with `addedBy` and `addedAt` that makes a user a member of a project.
- **Visible_Project**: For a Caller_Role of `simtj-admin`, any existing project. For every other Caller_Role, an existing project that has a Project_Membership item for the caller's `sub`.
- **Slice_Project**: The project `{e2eRunId}-slice` created by User_D, whose members are exactly User_A, User_B and User_C.
- **Rbac_Project**: The project `{e2eRunId}-rbac` created by User_D, whose initial members are exactly User_A, User_B and User_C, used for the run cancellation and membership removal checks of Requirement 7 so that the Vertical_Slice resources are not altered.
- **Matrix_Member_Project**: The project `{e2eRunId}-matrix-member` created by User_D, whose members are exactly User_A, User_B and User_C, holding one study area, scenario, scenario version, run, comparison and evaluation report used as targets by the Matrix_Test.
- **Matrix_Other_Project**: The project `{e2eRunId}-matrix-other` created by User_D with no members, holding the same set of child resources as the Matrix_Member_Project, so that every non-Admin E2E_Test_User is a non-member of it.
- **Route_Catalog**: The committed file `tests/e2e/config/routes.json` listing every API Gateway route of the Api_Service, the Run_Api, the comparison API, the `/admin/users` API and the agent endpoints, each entry holding `method`, `pathTemplate`, `permission` (a Permission value), `projectScoped` (boolean), `usesRunCreator` (boolean) and `destructive` (boolean).
- **Matrix_Test**: The test file `tests/e2e/rbac/permission-matrix.spec.ts` that calls every Route_Catalog route once per Role and membership combination and compares each response with the Expected_Outcome.
- **Expected_Outcome**: For one route, Caller_Role and membership combination: `404` when the target project is not a Visible_Project for the caller; otherwise `403` when the Authorize_Function returns `allowed: false`; otherwise `allowed`.
- **Role_Gated_Control**: A web app control whose action requires a Permission: edit, validate, save scenario version, request proposal, approve proposal, launch run, cancel run, create comparison and request evaluation.
- **Message_Catalog**: As defined in `web-shell-auth`: the `es-MX` and `en-US` UI string catalog.
- **E2E_Client**, **E2E_Users_Secret**, **E2E_Users_Script**: As defined in `infrastructure-security`. The E2E_Client is the dev-only Cognito app client `simtj-dev-e2e`.
- **Email_Code_Sign_In**: The web app sign-in flow under decision D-03: Cognito managed login with passwordless email one-time codes delivered through Amazon SES, open only to addresses on the Allowlist, presented as one button labeled "Sign in with email" (`en-US`) / "Iniciar sesión con correo electrónico" (`es-MX`), with no password input. The E2E_Suite does not automate the receipt of code emails.
- **Allowlist**: The Admin-managed list of user email addresses allowed to sign in, each entry holding one Role and an enabled or disabled state, managed through the `/admin/users` page of the web app and the `/admin/users` API routes.
- **Managed_User**: The user with email address `{e2eRunId}-managed@` followed by the dev test mail domain, added to the Allowlist by User_D during an E2E_Run (Assumption A-20).
- **Access_Token_Lifetime**: The access token validity configured on the E2E_Client by `infrastructure-security`.
- **Session_Hook**: As defined in `web-shell-auth` Requirement 16: a test-only entry point in the web app that accepts Cognito tokens obtained outside the browser and establishes the signed-in session. It is compiled out of production builds.
- **Owned_Test_Resource**: A project, Project_Membership, study area, scenario, scenario version, run, comparison or evaluation report created by an E2E_Run, whose `createdBy` is an E2E_Test_User `sub` and which belongs to a project whose name starts with `{e2eRunId}-`. `createdBy` is an audit field and grants no access by itself.
- **Cleanup_Script**: `tests/e2e/scripts/cleanup.ts`, which removes Owned_Test_Resources at the end of an E2E_Run by requesting a Project_Deletion for each project of that E2E_Run (Requirement 15).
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
3. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL replace S3, DynamoDB, Step Functions with its ECS task launches, IoT Core with its custom authorizer, Cognito, Lambda, API Gateway with its JWT authorizer, SSM Parameter Store and Bedrock AgentCore with the Local_Substitutes listed in `tests/e2e/config/substitutes.json`: MinIO, DynamoDB Local, `sfn-fake`, `runner-bridge`, `iot-fake` (an `aedes` broker over WSS that runs the real Iot_Authorizer handler on connect), `identity-fake`, `lambda-host`, `apigw-fake`, `ssm-fake`, and `agentcore-fake` using the Recorded_Model for the evaluation agent.
4. IF any AWS credential variable (`AWS_ACCESS_KEY_ID`, `AWS_SESSION_TOKEN`, `AWS_PROFILE`) is set while in Local_Fixture_Mode, THEN THE E2E_Suite SHALL exit non-zero before the first test with the message `E2E_LOCAL_CREDENTIALS_PRESENT`.
5. IF a request to a host ending in `.amazonaws.com` or `.amazoncognito.com` is attempted while in Local_Fixture_Mode, THEN THE E2E_Suite SHALL fail the current test with reason `E2E_LOCAL_CLOUD_EGRESS` naming the host.
6. THE Evidence_Report of a Local_Fixture_Mode E2E_Run SHALL record `mode: "local-fixture"` and the name, replaced service and version of every Local_Substitute used, and SHALL record no field that names a cloud resource ARN, account ID or Step Functions execution.
7. WHEN `SIMTJ_E2E_MODE` is `cloud` and Cloud_Approval is present and `SIMTJ_E2E_ENV` is `dev`, THE E2E_Suite SHALL run the Vertical_Slice against the `dev` Environment endpoints read from the `dev` stack outputs.
8. IF `SIMTJ_E2E_MODE` is `cloud` and Cloud_Approval is absent, THEN THE E2E_Suite SHALL mark every Cloud_Mode test as skipped with reason `CLOUD_MODE_NOT_APPROVED` and SHALL report zero Cloud_Mode tests as passed.
9. IF `SIMTJ_E2E_MODE` is `cloud` and `SIMTJ_E2E_ENV` is any value other than `dev`, THEN THE E2E_Suite SHALL exit non-zero before the first test with the message `E2E_ENV_NOT_ALLOWED`.
10. THE E2E_Suite SHALL set the Gate_Verdict to `MET` only when the Vertical_Slice passed in Cloud_Mode in the same E2E_Run, and SHALL set `NOT_MET` with reason `CLOUD_SLICE_NOT_RUN` when the Vertical_Slice ran only in Local_Fixture_Mode.
11. WHEN a Cloud_Mode E2E_Run ends with any outcome, THE Cleanup_Script SHALL, signed in as User_D, request a Project_Deletion through `DELETE /projects/{projectId}` for each project of that `e2eRunId` under Requirement 15, and SHALL list in the Evidence_Report field `cleanup.stranded` every project whose Project_Deletion did not complete, with the API error code or the failed deletion status.
12. IF a project whose name starts with `e2e-` is older than 24 hours and its `createdBy` is an E2E_Test_User `sub`, THEN THE Cleanup_Script SHALL, on its next run and signed in as User_D, request a Project_Deletion for that project under Requirement 15 and record the project as `cleanup.swept`.

### Requirement 2: Slice authoring path (REQ-INTEGRATED-E2E-02, P0)

**User Story:** As the integration owner, I want the slice to sign in each role, have the Admin create and staff the project, and have the Scenario Admin prepare the study area and save a baseline and a candidate scenario version through the UI, so that the editing half of the MVP exit test is proven against the real web app under D-06 roles.

#### Acceptance Criteria

1. WHEN the Vertical_Slice starts, THE Vertical_Slice SHALL obtain tokens for User_A, User_B, User_C, User_D and User_E (in Cloud_Mode through the E2E_Client with credentials read from E2E_Users_Secret; in Local_Fixture_Mode from the identity Contract_Fake), assert that each token's `cognito:groups` claim holds exactly the one Role listed for that identity in the E2E_Test_User definition, and inject each session into its own browser context through the Session_Hook instead of the "Sign in with email" button.
2. WHEN User_D has created the Slice_Project and, after criterion 11, User_A selects the Slice_Config sub-portion of the Zona Río study area (D-01), THE Vertical_Slice SHALL assert that the study area reaches `READY` and that the displayed `networkRevisionId` has the prefix `net-` and equals the `networkRevisionId` of the `StudyArea` returned by the API, without comparing it with the reference build ID recorded in `fixtures/zona-rio/`.
3. WHEN User_A saves the unedited scenario, THE Vertical_Slice SHALL assert that scenario version `v000001` (D-05) exists with a patch set of zero operations.
4. WHEN User_A applies the Slice_Config operation (direction reversal of the Slice_Config `edgeId`, or phase retiming of the Slice_Config `junctionId`) and requests validation, THE Vertical_Slice SHALL assert that the Validation_Result has `valid: true` and no `ERROR` issue.
5. WHEN User_A saves the validated edit, THE Vertical_Slice SHALL assert that scenario version `v000002` exists with exactly one operation whose `type` and target ID equal the Slice_Config values.
6. WHEN User_A's page is reloaded after criterion 5, THE Vertical_Slice SHALL assert that `v000001` still has zero operations and that both versions reference the same `networkRevisionId`.
7. THE Vertical_Slice SHALL locate UI elements by ARIA role and accessible name, and SHALL use a `data-testid` selector only where Assumptions A-05 lists it.
8. WHEN the `/sign-in` page is rendered without a session in each of the `en-US` and `es-MX` locales, THE E2E_Suite SHALL assert that the page shows exactly one sign-in button, labeled "Sign in with email" in `en-US` and "Iniciar sesión con correo electrónico" in `es-MX`, and contains no password input.
9. WHEN the E2E_Suite inspects the production build output of `apps/web`, THE E2E_Suite SHALL assert that the Session_Hook is absent from every emitted bundle, and SHALL fail naming the bundle file in which the Session_Hook is found.
10. IF `SIMTJ_E2E_MODE` is `cloud` and `SIMTJ_E2E_ENV` is any value other than `dev`, where no E2E_Client exists, THEN THE E2E_Suite SHALL exit with `E2E_ENV_NOT_ALLOWED` as defined in Requirement 1 criterion 9, before reading E2E_Users_Secret or requesting tokens from any Cognito app client.
11. WHEN User_D has created the Slice_Project and before User_A selects the study area or saves any scenario version, THE Vertical_Slice SHALL have User_D add User_A, User_B and User_C as members and SHALL assert that the project's Project_Membership list holds exactly those three `sub` values, each with `addedBy` equal to User_D's `sub`.
12. WHEN User_A, User_B and User_C each load the project list after criterion 11, THE Vertical_Slice SHALL assert that each list contains the Slice_Project.
13. THE Vertical_Slice SHALL perform each step as the E2E_Test_User named in that step's criterion, so that no step of the slice is performed by an identity whose Role holds more Permissions than the step requires.

### Requirement 3: Slice run path and verified results (REQ-INTEGRATED-E2E-03, P0)

**User Story:** As the integration owner, I want the slice to run the baseline and candidate, watch authenticated progress and independently verify the stored results, so that no run is counted as successful on an exit code alone.

#### Acceptance Criteria

1. WHEN User_B launches runs for `v000001` and `v000002`, THE Vertical_Slice SHALL launch both with the Slice_Config `seed` and `durationSeconds`, and SHALL assert that each created run item carries the `demandRevisionId` of the Slice_Project's Project_Demand_Revision built under Requirement 14, copied from the scenario version because `CreateRunRequest` has no demand field.
2. WHEN both runs are created, THE Vertical_Slice SHALL assert that the two run items have equal values for every Comparability_Fields member and a `createdBy` equal to User_B's `sub`.
3. WHILE a run is not terminal, THE Vertical_Slice SHALL assert that the progress shown in User_B's web app session comes from `RunEvent` messages received on that run's Events_Topic over an authenticated connection, with strictly increasing `sequence` values.
4. THE Vertical_Slice SHALL assert that each run's observed status sequence is an ordered subsequence of `CREATED → VALIDATING → QUEUED → PREPARING → RUNNING → FINALIZING → SUCCEEDED`.
5. WHEN a run shows `SUCCEEDED`, THE Manifest_Verifier SHALL validate the result manifest against the `ResultManifest` contract, recompute the SHA-256 of every listed artifact, and assert that each equals the manifest checksum.
6. WHEN a run shows `SUCCEEDED`, THE Manifest_Verifier SHALL assert that `metrics.json` and at least one trajectory chunk are listed in the result manifest and present in storage.
7. IF a manifest checksum differs from the recomputed SHA-256 or a required artifact is missing, THEN THE Vertical_Slice SHALL fail with reason `E2E_MANIFEST_UNVERIFIED` naming the `runId` and the artifact key.
8. IF a run is not terminal within 900 seconds of harness time in Local_Fixture_Mode or 2,700 seconds in Cloud_Mode, THEN THE Vertical_Slice SHALL fail with reason `E2E_RUN_TIMEOUT`, the `runId` and the last observed status.
9. THE Vertical_Slice SHALL send an `X-Correlation-Id` on each run launch request and SHALL assert that the same Correlation_Id appears in the run item and its result manifest.

### Requirement 4: Slice replay, comparison and evaluation (REQ-INTEGRATED-E2E-04, P0)

**User Story:** As the integration owner, I want the 3D Player to replay the candidate, the Scenario Runner to compare it with the baseline and the Scenario Admin to request an evaluation, so that the result half of the MVP exit test is proven under D-06 roles and every displayed number is checked against an independent oracle.

#### Acceptance Criteria

1. WHEN User_C opens the candidate run in 3D, THE Vertical_Slice SHALL assert that the mode label reads `REPLAY` and that the label `LIVE` is absent.
2. WHEN replay advances the simulation clock to the Slice_Config `checkSimTimeSeconds`, THE Vertical_Slice SHALL assert that the scene reports at least one rendered vehicle, reading simulation time from the playback clock rather than wall-clock time.
3. WHEN User_B creates a comparison of the candidate with the baseline, THE Vertical_Slice SHALL assert that the `ComparisonResult` has `comparable: true` and one Delta_Entry for each D-02 metric.
4. FOR ALL Delta_Entry values in the slice `ComparisonResult`, THE Vertical_Slice SHALL assert that `delta` equals the Delta_Oracle value within an absolute tolerance of 1e-9 and that the comparison table shown to User_C shows the same value at the precision of the D-02 unit map.
5. WHEN User_A requests an evaluation for the comparison, THE Vertical_Slice SHALL assert that the `EvaluationReport` reaches `SUCCEEDED` and that every numeric `baseline`, `candidate` and `delta` value in `findings` equals a Delta_Entry value of the same `metric` and `candidateRunId`.
6. THE Vertical_Slice SHALL assert that every `evidenceRunIds` entry in the report is the baseline or candidate `runId`.
7. THE Vertical_Slice SHALL assert that the report panel's visible text contains no Prediction_Wording_List phrase, matched case-insensitively.
8. WHEN User_C opens the evaluation report of criterion 5, THE Vertical_Slice SHALL assert that the report panel shows the same `reportId` and the same `findings` values that User_A's session shows.

### Requirement 5: Failed run path (REQ-INTEGRATED-E2E-05, P0)

**User Story:** As a planner, I want a run built from a bad patch set to end as an explicit failure, so that I never mistake a broken scenario for a result.

#### Acceptance Criteria

1. WHEN User_A submits through the API a schema-valid patch set containing a transit route whose consecutive stops have no connected path, and User_B launches a run on the resulting scenario version, THE E2E_Suite SHALL assert that the run reaches `FAILED` with failure category `VALIDATION_FAILED` naming the `routeId` and `opId`.
2. WHEN the failed run is displayed to User_B, THE E2E_Suite SHALL assert that the web app shows the status "Failed" and the failure category, and shows no metric value, no `SUCCEEDED` text and no replay or compare control for that run.
3. WHEN User_B submits the failed run's `runId` in a comparison request, THE E2E_Suite SHALL assert that the response is an Error_Envelope with a stable `code`, `message`, `correlationId` and `retryable`, and that no comparison is created.
4. IF User_A submits a patch set that fails the `packages/contracts` schema (unknown operation `type`), THEN THE E2E_Suite SHALL assert that the response has code `VALIDATION_ERROR` with a `fieldErrors` path and that no new scenario version exists afterwards.

### Requirement 6: Incomparable runs path (REQ-INTEGRATED-E2E-06, P0)

**User Story:** As a planner, I want runs that differ in setup to be disclosed as not comparable, so that I am not shown a delta that mixes two causes.

#### Acceptance Criteria

1. WHEN User_B launches a run of `v000002` with the Slice_Config alternate `seed` and creates a comparison of that run with the baseline, THE E2E_Suite SHALL assert that the `ComparisonResult` has `comparable: false`, an empty `deltas` array and one `mismatches` entry with `field: "seed"`.
2. WHEN the incomparable comparison is displayed, THE E2E_Suite SHALL assert that the comparison view shows a "Not comparable" disclosure naming the differing field and shows no delta value.
3. WHEN User_A requests an evaluation for the incomparable comparison, THE E2E_Suite SHALL assert that the report has empty `findings`, contains the sentence "These runs are not comparable, so no candidate is ranked against the baseline." and contains no Winner_Wording_List phrase.

### Requirement 7: Role and membership isolation (REQ-INTEGRATED-E2E-07, P0)

**User Story:** As a planner, I want project data, run progress and result files to be reachable only by members whose role allows each action, so that project work stays private and each role can do only what D-06 grants.

#### Acceptance Criteria

1. WHEN User_E loads the project list after the Slice_Project is created, THE E2E_Suite SHALL assert that the list contains no project whose name starts with `{e2eRunId}-`.
2. WHEN User_E calls every `projectScoped` Route_Catalog route with the Slice_Project IDs, THE E2E_Suite SHALL assert that each response has HTTP status 404 with an Error_Envelope whose `code` is `NOT_FOUND`, whose `message` equals the message returned for a request with a never-created `projectId`, and that contains no Slice_Project field value other than the requested IDs.
3. WHEN User_E requests an artifact download URL for a Slice_Project run, THE E2E_Suite SHALL assert that the response has HTTP status 404 with code `NOT_FOUND` and contains no presigned URL.
4. WHILE in Cloud_Mode, WHEN each of User_E and User_C attempts to subscribe to the Events_Topic of a non-terminal Slice_Project run, THE E2E_Suite SHALL assert that the subscription is refused or receives zero messages while User_B's session receives at least one `RunEvent` for that run.
5. WHILE in Local_Fixture_Mode, THE E2E_Suite SHALL invoke the Iot_Authorizer handler with the token of each of User_E and User_C and the Events_Topic of a Slice_Project run, assert a deny decision for each, and record each check as `handler-level` in the Evidence_Report.
6. WHEN User_C requests run creation, scenario version save, comparison creation and evaluation request in the Slice_Project through the API, THE E2E_Suite SHALL assert that each response has HTTP status 403 with an Error_Envelope whose `code` is `FORBIDDEN`.
7. WHEN each 403 response of criterion 6 or criterion 9 is returned, THE E2E_Suite SHALL assert, reading as User_D, that the Slice_Project's lists of runs, scenario versions, comparisons, evaluation reports and planning proposals are unchanged from before the request.
8. WHEN User_C opens the editor, run status, 3D, comparison and report views of the Slice_Project in each of the `en-US` and `es-MX` locales, THE E2E_Suite SHALL assert that every Role_Gated_Control is either absent or disabled, and that each disabled Role_Gated_Control has an accessible description equal to the Message_Catalog explanation for the active locale (for example "Your role can't run simulations.").
9. WHEN User_B requests scenario version save and proposal request in the Slice_Project through the API, THE E2E_Suite SHALL assert that each response has HTTP status 403 with an Error_Envelope whose `code` is `FORBIDDEN`.
10. WHEN User_A launches a run in the Rbac_Project and User_B requests cancellation of that run, THE E2E_Suite SHALL assert that the response has HTTP status 403 with code `FORBIDDEN` and that the run's status is not `CANCELLED` afterwards.
11. WHEN User_B launches a run in the Rbac_Project and then requests cancellation of that run, THE E2E_Suite SHALL assert that the run reaches `CANCELLED`.
12. WHEN User_D removes User_B's Project_Membership from the Rbac_Project, THE E2E_Suite SHALL assert, polling with User_B's unchanged token, that every `projectScoped` Route_Catalog route for the Rbac_Project returns HTTP status 404 with code `NOT_FOUND` within 60 seconds of harness time after the removal response.
13. IF any request of criterion 12 returns a status other than 404 after the 60-second bound, THEN THE E2E_Suite SHALL fail with reason `E2E_MEMBERSHIP_REVOCATION_LATE` naming the route and the observed status.
14. WHEN User_C repeats each request of criterion 6 with an added header `X-Simtj-Role: simtj-admin` and an added query parameter `role=simtj-admin`, THE E2E_Suite SHALL assert that each response has HTTP status 403 with code `FORBIDDEN` and that no resource is created.
15. WHEN User_D adds the Managed_User to the Allowlist with Role `simtj-player` through the `/admin/users` page, THE E2E_Suite SHALL assert that the `/admin/users` API lists the Managed_User as enabled with Role `simtj-player` and that a token obtained for the Managed_User has a `cognito:groups` claim holding exactly `simtj-player`.
16. WHEN User_D changes the Managed_User's Role to `simtj-scenario-runner` through the `/admin/users` API, THE E2E_Suite SHALL assert that the `/admin/users` API lists the Managed_User with Role `simtj-scenario-runner` and that the next token obtained for the Managed_User has a `cognito:groups` claim holding exactly `simtj-scenario-runner`.
17. WHEN User_D disables the Managed_User through the `/admin/users` API, THE E2E_Suite SHALL assert, polling with a Managed_User access token issued before the disable request, that an authenticated API request returns HTTP status 401 or 403 within one Access_Token_Lifetime of harness time after the disable response, and that a refresh token request for the Managed_User through the E2E_Client is rejected and returns no token.
18. IF any request of criterion 17 still succeeds after one Access_Token_Lifetime, THEN THE E2E_Suite SHALL fail with reason `E2E_USER_DISABLE_LATE` naming the observed status.
19. WHEN each of User_A, User_B, User_C and User_E calls every Route_Catalog route under `/admin/users`, THE E2E_Suite SHALL assert that each response has the HTTP status 404 or 403 equal to the route's Expected_Outcome and that the Allowlist read by User_D is unchanged from before the call.
20. IF User_D requests a Role change to a Role other than `simtj-admin` for the only enabled Allowlist entry holding `simtj-admin`, THEN THE E2E_Suite SHALL assert that the response has HTTP status 409 with an Error_Envelope whose `code` is `LAST_ADMIN` and that the entry still holds `simtj-admin`.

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

1. THE E2E_Suite SHALL include the test `tests/e2e/a11y/keyboard-path.spec.ts` that signs in as User_A, selects the study area, applies the Slice_Config operation, validates and saves a scenario version using only `page.keyboard` input, with no `click`, `hover` or pointer call.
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
3. THE E2E_Suite SHALL contain no assertion that compares a wall-clock duration to a threshold, except the run timeouts in Requirement 3 criterion 8, the membership revocation bound in Requirement 7 criterion 12, the user disable bound in Requirement 7 criterion 17, the demand build timeouts in Requirement 14 criterion 5 and the Project_Deletion timeout in Requirement 15 criterion 3.
4. IF a file under `tests/e2e/` calls `waitForTimeout` or `setTimeout` for waiting, THEN THE E2E lint check SHALL fail with the file path and line.
5. THE E2E_Harness configuration SHALL set Playwright `retries` to 1, so that each failing test is retried at most once.
6. WHEN a test fails and then passes on retry, THE E2E_Suite SHALL record the test as `flaky` with both attempt outcomes in the Evidence_Report.
7. WHILE a test's `testId` is in the Quarantine_List, THE E2E_Suite SHALL still run the test and record its status as `quarantined` with the entry's `owner` and `reason`, without failing the E2E_Run.
8. IF a Quarantine_List entry lacks `owner` or `issueUrl`, or its `addedOn` is more than 14 days before the commit date, THEN THE E2E lint check SHALL fail with the `testId`.
9. IF a Vertical_Slice test is in the Quarantine_List, THEN THE E2E_Suite SHALL set the Gate_Verdict to `NOT_MET` with reason `SLICE_QUARANTINED`.
10. IF a test under `tests/e2e/` is skipped with `test.skip` or `test.fixme` without a reason string, THEN THE E2E lint check SHALL fail with the file path.

### Requirement 13: Route permission matrix test (REQ-INTEGRATED-E2E-13, P0)

**User Story:** As the integration owner, I want every API route called once for every role and membership combination and checked against the contracts Permission_Matrix, so that no handler grants or withholds an action differently from D-06.

#### Acceptance Criteria

1. THE Route_Catalog SHALL hold one entry for every route of the Api_Service, the Run_Api, the comparison API, the `/admin/users` API and the agent endpoints, with `method`, `pathTemplate`, `permission`, `projectScoped`, `usesRunCreator` and `destructive`.
2. IF a route exposed by the API under test is absent from the Route_Catalog, or a Route_Catalog entry matches no exposed route, THEN THE Matrix_Test SHALL fail with reason `RBAC_ROUTE_CATALOG_DRIFT` naming the `method` and `pathTemplate`.
3. IF a Route_Catalog `permission` value is not a member of the `packages/contracts` Permission enum, THEN THE Matrix_Test SHALL fail with reason `RBAC_UNKNOWN_PERMISSION` naming the route.
4. FOR ALL Route_Catalog routes, all four Roles and both membership states, THE Matrix_Test SHALL call the route exactly once, using User_D, User_A, User_B and User_C as the callers for each Role and targeting the Matrix_Member_Project for the member state and the Matrix_Other_Project for the non-member state.
5. WHERE a route has `usesRunCreator: true`, THE Matrix_Test SHALL call the route in the Matrix_Member_Project once with a target run created by the caller and once with a target run created by another E2E_Test_User, for each Role.
6. THE Matrix_Test SHALL compute each Expected_Outcome by calling the Authorize_Function from `packages/contracts` with the caller's Role, the route's `permission`, `isProjectMember` and `isRunCreator`, and by treating every project as visible for `simtj-admin`.
7. WHEN the Expected_Outcome is `404`, THE Matrix_Test SHALL assert that the response has HTTP status 404 with an Error_Envelope whose `code` is `NOT_FOUND`.
8. WHEN the Expected_Outcome is `403`, THE Matrix_Test SHALL assert that the response has HTTP status 403 with an Error_Envelope whose `code` is `FORBIDDEN`.
9. WHEN the Expected_Outcome is `allowed`, THE Matrix_Test SHALL assert that the response HTTP status is neither 403 nor 404.
10. WHEN the Expected_Outcome of a call to a non-GET route is `404` or `403`, THE Matrix_Test SHALL assert, reading as User_D, that the target project's child resource lists and Project_Membership list are unchanged from before the call.
11. WHERE a route has `destructive: true`, THE Matrix_Test SHALL target a resource created for that single call, so that an allowed call removes no resource used by another call.
12. WHEN any call's response differs from its Expected_Outcome, THE Matrix_Test SHALL complete every remaining call and then fail with reason `RBAC_MATRIX_MISMATCH`, listing for each mismatch the `method`, `pathTemplate`, Role, membership state, `isRunCreator`, expected outcome and actual HTTP status.
13. FOR ALL four Roles and both membership states, THE Matrix_Test SHALL invoke the Iot_Authorizer handler once with the caller's token and the Events_Topic of a run in the target project, and SHALL assert an allow decision exactly when the Authorize_Function grants `run.viewLive` for that combination.
14. THE Matrix_Test SHALL run in both Local_Fixture_Mode, against the local API handlers with Contract_Fake tokens, and Cloud_Mode, against the `dev` Environment.
15. WHEN the Matrix_Test ends with any outcome, THE E2E_Suite SHALL record in the Evidence_Report field `rbacMatrix` the number of routes, the number of calls, the number of mismatches and the `packages/contracts` schema version used.

### Requirement 14: Per-project demand revision (REQ-INTEGRATED-E2E-14, P0)

**User Story:** As the integration owner, I want each test project to build its own synthetic demand revision from the committed Zona Río zone set, so that the slice exercises the demand path of D-14 instead of borrowing a demand revision that no project owns.

#### Acceptance Criteria

1. WHEN the Slice_Project study area reaches `READY` under Requirement 2 criterion 2 and before User_A saves `v000001`, THE Vertical_Slice SHALL have User_D send `POST /projects/{projectId}/areas/{areaId}/zone-sets` with the `zones.geojson` of the Zona_Rio_Zone_Fixture and `parentZoneSetRevisionId` `null`, and SHALL assert HTTP status 201 and a Zone_Set_Pointer with `status` `READY` and a `networkRevisionId` equal to the study area `networkRevisionId`.
2. WHEN the Zone_Set_Pointer of criterion 1 is `READY`, THE Vertical_Slice SHALL have User_A send `POST /projects/{projectId}/demand-builds` with that `zoneSetRevisionId` and the Demand_Inputs, and SHALL assert that the Demand_Build reaches `READY` with a `demandRevisionId` that has the prefix `demand-`.
3. WHEN the Demand_Build of criterion 2 is `READY`, THE Vertical_Slice SHALL assert that the Demand_Build `networkRevisionId` equals the study area `networkRevisionId` and that its `zoneSetRevisionId` equals the Zone_Set_Pointer `zoneSetRevisionId` of criterion 1.
4. WHEN the E2E_Suite prepares the Rbac_Project, the Matrix_Member_Project or the Matrix_Other_Project for a run, THE E2E_Suite SHALL build that project's Project_Demand_Revision with the steps of criteria 1 and 2, signed in as User_D for both steps in the Matrix_Other_Project, and SHALL send every scenario creation and scenario version save request of that project with that project's `demandRevisionId`.
5. IF a Demand_Build reaches `FAILED`, or is not `READY` within 900 seconds of harness time in Local_Fixture_Mode or 1,800 seconds in Cloud_Mode, THEN THE E2E_Suite SHALL fail the current test with reason `E2E_DEMAND_BUILD_FAILED`, the `demandBuildId`, and the failure code or the last observed status.
6. IF a scenario creation request or scenario version save request of the E2E_Suite, or a run item created by the E2E_Suite, carries a `demandRevisionId` other than the Project_Demand_Revision of its project, THEN THE E2E_Suite SHALL fail the current test with reason `E2E_FOREIGN_DEMAND_REVISION` naming the `projectId`, the `demandRevisionId` and the request or `runId` that carried it.
7. THE Evidence_Report SHALL record, per project of the E2E_Run, the `zoneSetRevisionId`, the `demandBuildId`, the `demandRevisionId` and the measured duration from the demand build request to `READY`.

### Requirement 15: Cleanup through project deletion (REQ-INTEGRATED-E2E-15, P0)

**User Story:** As the integration owner, I want each E2E run to remove its projects through the Admin project deletion API and to prove the deletion, so that test data and immutable artifacts do not pile up in the dev environment (G6).

#### Acceptance Criteria

1. THE Cleanup_Script SHALL request a Project_Deletion only for a project whose name starts with `{e2eRunId}-` of the current E2E_Run, or for a project selected by Requirement 1 criterion 12 or by criterion 11, and whose `createdBy` is an E2E_Test_User `sub`.
2. WHEN the Cleanup_Script requests a Project_Deletion, THE Cleanup_Script SHALL send `DELETE /projects/{projectId}` signed in as User_D with an `Idempotency-Key`, and SHALL read `GET /projects/{projectId}/deletion` every 5 seconds until the deletion status reports completed or failed.
3. IF a Project_Deletion has not reported completed or failed within 1,200 seconds of harness time per project (the 900-second `maxProjectDeletionSeconds` worker limit plus margin) after the `DELETE /projects/{projectId}` response, THEN THE Cleanup_Script SHALL record the project under `cleanup.stranded` with reason `E2E_CLEANUP_TIMEOUT` and the last observed deletion status.
4. IF the `DELETE /projects/{projectId}` request returns an Error_Envelope with `retryable: true` or the deletion status reports failed, THEN THE Cleanup_Script SHALL resend the request once with the same `Idempotency-Key`, and IF the retry also fails, THEN THE Cleanup_Script SHALL record the project under `cleanup.stranded` with the Error_Envelope `code` or the failed deletion status.
5. WHEN a Project_Deletion reports completed, THE Cleanup_Script SHALL assert, signed in as User_D, that `GET /projects/{projectId}` returns HTTP status 404 with code `NOT_FOUND` and that the project list contains no item with that `projectId`, and SHALL record the project under `cleanup.deleted`.
6. WHEN the Cleanup_Script sends `DELETE /projects/{projectId}` a second time for a project whose Project_Deletion reported completed, THE E2E_Suite SHALL assert that the response has an HTTP status below 500 and that the project remains absent from User_D's project list.
7. WHILE in Local_Fixture_Mode, WHEN an E2E_Run ends with any outcome, THE Cleanup_Script SHALL request a Project_Deletion for each project of that E2E_Run and SHALL assert that MinIO holds no object under `projects/{projectId}/` and that DynamoDB Local holds no item of the project after the deletion reports completed.
8. WHEN User_D opens the Rbac_Project after Requirement 7 criteria 10 to 12 and selects "Delete project" in the web app, THE E2E_Suite SHALL assert that the confirm action stays disabled while the typed text differs from the project name by exact, case-sensitive match, and that after the exact name is typed and confirmed the web app announces "Project deleted." and the project list contains no Rbac_Project item.
9. WHEN each of User_A, User_B and User_C sends `DELETE /projects/{projectId}` for the Slice_Project, THE E2E_Suite SHALL assert that each response has HTTP status 403 with code `FORBIDDEN` and that the Slice_Project and its child resource lists, read as User_D, are unchanged.
10. WHEN an E2E_Run ends with any outcome, THE E2E_Suite SHALL record in the Evidence_Report the `projectId` of every project the E2E_Run created with its final cleanup state, and SHALL list under `cleanup.stranded` every such project whose deletion status is not `DELETED`.
11. WHEN the 24-hour sweep of Requirement 1 criterion 12 runs, THE Cleanup_Script SHALL read the `cleanup.stranded` lists of the Evidence_Reports written in the 7 days before the sweep and, signed in as User_D, SHALL send `DELETE /projects/{projectId}` for each listed project not yet `DELETED`, which restarts a `FAILED` or stale `DELETING` Project_Deletion under `geospatial-persistence` Requirement 29 criteria 7 and 23.
12. WHEN the Cleanup_Script sends a sweep request under criterion 11, THE Cleanup_Script SHALL read `GET /projects/{projectId}/deletion` every 5 seconds until the status is `DELETED` or the bound of criterion 3 elapses.
13. IF a project selected under criterion 11 is not `DELETED` when the sweep ends, THEN THE Cleanup_Script SHALL list the project under `cleanup.stranded` in the sweep's own Evidence_Report with the last observed deletion status.

## Assumptions and open decisions

- **A-01:** Local_Substitutes are DynamoDB Local, MinIO for S3, and the Contract_Fakes `sfn-fake` (Step Functions, interpreting the synthesized ASL), `runner-bridge` (ECS task host), `iot-fake` (an `aedes` broker that runs the real Iot_Authorizer handler), `identity-fake` (Cognito), `lambda-host` (Lambda), `apigw-fake` (API Gateway HTTP API and JWT authorizer), `ssm-fake` (SSM Parameter Store) and `agentcore-fake` (AgentCore with the Recorded_Model). Eclipse Mosquitto is dropped because it cannot run the real authorizer. These are test-only tools inside `tests/e2e/`, not product services, so no ADR is assumed. Confirm, or require an ADR row.
- **A-02:** The CI workflow that runs Local_Fixture_Mode on every PR, the protected `e2e-cloud` CI environment with required reviewers, and the Trace_Generator `--check` job live under `.github/` and are requested from `infra-agent`.
- **A-03:** `tests/e2e/` becomes a pnpm workspace package `@simtj/e2e`, which needs an entry in `pnpm-workspace.yaml` owned by `repo-scaffold`.
- **A-04:** The Sumo_Runner image is Linux ARM64. CI runs Local_Fixture_Mode on an ARM64 runner; emulating ARM64 on x86 would make the run timeouts in Requirement 3 criterion 8 unrealistic. Confirm runner availability.
- **A-05:** The slice needs the following from feature specs, requested from each owner: a playback-clock and rendered-vehicle-count readout plus the fps measurement from `3d-playback`; accessible names for the mode label, run status and Label_Bar entries; any `data-testid` the owner judges unavoidable, listed in `tests/e2e/config/selectors.md`.
- **A-06:** Superseded by the G6 amendment. Cleanup uses the Admin-only Project_Deletion (`DELETE /projects/{projectId}`, `project.delete`), which cascades over every S3 object under `projects/{projectId}/` and every DynamoDB item of the project, is idempotent and reports status through `GET /projects/{projectId}/deletion` (`geospatial-persistence` Requirement 29, `infrastructure-security` delete route and cascade IAM). The exact deletion status values come from the `geospatial-persistence` contract; Requirement 15 asserts only completed or failed.
- **A-07:** Other specs adopt the Req_Tag convention in their tests. Requirement 10 criterion 4 will fail for every spec that has not tagged its tests yet; the integration owner raises one request per spec rather than editing their files.
- **A-08:** The fixed inputs in Slice_Config (sub-portion, `edgeId`, `junctionId`, `seed`, `durationSeconds`, alternate seed, `checkSimTimeSeconds`, Demand_Inputs) are chosen with `geo-agent` from the committed Zona Río fixture so that the baseline is routable and runs within the timeouts. The Slice_Config sub-portion must contain the gateway edges of the Zona_Rio_Zone_Fixture so that the fixture `zones.geojson` validates against the newly prepared network revision.
- **A-09:** The failure category for an unroutable transit route is `VALIDATION_FAILED` per `simulation-lifecycle`. The Error_Envelope code for comparing a non-Verified_Run is whatever `scenario-comparison` defines; Requirement 5 criterion 3 asserts only the envelope shape.
- **A-10:** Cloud_Mode targets only `dev`. A fallback rehearsal against the `demo` Environment is a manual step outside this spec.
- **A-11:** Run timeouts of 900 seconds (local) and 2,700 seconds (cloud) are starting bounds. They change once the Evidence_Report records measured run durations.
- **A-12:** Email_Code_Sign_In itself is not automated, because code emails are not automated. Before each release a human performs two manual checks: a real email-code sign-in by an address on the Allowlist, which must succeed, and a sign-in attempt by an address not on the Allowlist, which must receive no code. Each result is recorded in the Evidence_Report under `manualChecks` with status `manual`, the verifier and the date. Neither check counts as an automated `passed` test and does not contribute to the Gate_Verdict. The Session_Hook and its production-build exclusion are provided by `web-shell-auth` Requirement 16.
- **A-13:** The E2E_Users_Script in `infrastructure-security` currently creates User_A to User_D. User_E (Scenario Runner, never a project member) must be added to E2E_Users_Secret and to the `simtj-scenario-runner` native Cognito group. Requested from `infra-agent`.
- **A-14:** In `dev`, the Pre_Token_Trigger keeps the native Cognito group of an E2E_Client user as the single `cognito:groups` value instead of resolving it from the Allowlist, because E2E_Test_Users are native dev-only users outside Email_Code_Sign_In. Confirm with `infrastructure-security` and `geospatial-persistence`, which owns the trigger handler.
- **A-15:** `studyArea.prepare` is granted to Admin and Scenario Admin in the Permission_Matrix (user decision, 2026-10-31, D-14 follow-up; it was Admin only). Under Requirement 2 criterion 13, User_A (Scenario Admin) therefore selects the study area sub-portion in Requirement 2 criterion 2, after User_D adds the members in criterion 11. The Matrix_Test now expects `allowed` for User_A on the study area creation route in the Matrix_Member_Project, because it derives each Expected_Outcome from the Authorize_Function.
- **A-16:** The Route_Catalog lives in `tests/e2e/config/` because `packages/contracts` exports Permissions but no route-to-permission map. If `data-contracts` or `geospatial-persistence` publishes such a map, the Matrix_Test reads it and the local catalog is deleted. The list of exposed routes for the drift check comes from the API Gateway export in Cloud_Mode and from the local API route table in Local_Fixture_Mode; both mechanisms are requested from their owners.
- **A-17:** Project_Membership is read on every request with no cache longer than 60 seconds, so a removed member gets 404 within 60 seconds while the Role in the token stays valid for up to 1 hour. Confirm with `geospatial-persistence`, `simulation-lifecycle` and `realtime-mqtt`.
- **A-18:** `evaluation.request` stays withheld from Scenario Runner (open point in `docs/ACCESS_CONTROL.md`). Requirement 13 follows any change automatically through the Authorize_Function; the slice already assigns evaluation requests to User_A.
- **A-19:** The UI explanation strings for disabled Role_Gated_Controls are Message_Catalog keys owned by `web-shell-auth` and the feature specs. Requirement 7 criterion 8 compares against the catalog value, not a hardcoded string.
- **A-20:** Because code emails are not automated, tokens for the Managed_User in Requirement 7 criteria 15 to 17 come in Cloud_Mode from a dev-only E2E_Client path that issues tokens for an Allowlist entry without email delivery, and in Local_Fixture_Mode from the identity Contract_Fake. Requested from `infra-agent`. Requirement 7 criterion 20 assumes User_D is the only enabled `simtj-admin` entry in the target Environment; if another exists, the test records `skipped` with reason `LAST_ADMIN_PRECONDITION_UNMET`.
- **A-21:** Amended after design (2026-10-31): Requirement 1 criterion 3 and A-01 now list the substitutes the design uses (X-10): the `aedes` broker `iot-fake` running the real Iot_Authorizer, `sfn-fake`, `runner-bridge`, `lambda-host`, `apigw-fake`, `ssm-fake` and `agentcore-fake`, replacing Mosquitto and the six-service list.
- **A-22:** Amended after design (2026-10-31): Requirement 2 criterion 2 now asserts `READY` and a `net-` prefixed `networkRevisionId` equal to the API `StudyArea` value, instead of the fixture's reference build ID, because a new sub-portion preparation produces a new network revision (X-06).
- **A-23:** Amended after design (2026-10-31): Requirement 3 criterion 1 now uses the Slice_Project's Project_Demand_Revision, and new Requirement 14 builds a demand revision per project from the Zona_Rio_Zone_Fixture (User_D uploads the zone set under `zones.manage`, User_A builds demand under `demand.edit`), because the fixture holds a zone set and demand is built per project under D-14 (X-05, D-08). The demand build timeouts of 900 and 1,800 seconds are starting bounds, like A-11. Slice_Config gains the Demand_Inputs.
- **A-24:** Amended after design (2026-10-31): Requirement 1 criteria 11 and 12 and new Requirement 15 make the Cleanup_Script delete whole projects through the Admin Project_Deletion (G6), poll its status, retry once with the same `Idempotency-Key`, and verify the cascade in Local_Fixture_Mode against MinIO and DynamoDB Local. Requirement 15 criterion 8 checks the typed-name confirmation of `web-shell-auth` Requirement 21 on the Rbac_Project. The Route_Catalog gains `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion` with `permission` `project.delete`, the delete route marked `destructive: true`, so the Matrix_Test covers them through Requirement 13 criterion 11. Gap X-01 (memberships as the only deletable resource) is closed. Cleanup in Cloud_Mode verifies deletion through the public API only, as in Requirement 1 criterion 11.
- **A-25:** Amended after design (2026-10-31): Requirement 15 criterion 3 raises the cleanup timeout from 600 to 1,200 seconds per project, above the 900-second `maxProjectDeletionSeconds` worker limit (X-13); Requirement 12 criterion 3 already names that bound by reference. Requirement 3 criterion 1 and Requirement 14 criteria 4 and 6 check the Project_Demand_Revision on scenario creation and version save requests and on the created run item, because `CreateRunRequest` has no demand field and the run copies the scenario version's `demandRevisionId` (X-14). Because `GET /projects` hides projects being deleted, new Requirement 15 criteria 10 to 13 record each E2E_Run's projects and their final cleanup state, and the 24-hour sweep re-deletes the `cleanup.stranded` projects of the previous 7 days of Evidence_Reports by `projectId`, relying on `geospatial-persistence` Requirement 29 criteria 7 and 23 to restart a `FAILED` or stale `DELETING` deletion (X-12). Requirement 15 criterion 1 admits the projects selected by criterion 11.

## Risks

- **R-01:** The slice depends on all 13 other specs, so one late spec blocks G6. Mitigation: each slice step is a separate `test.step`, so the Evidence_Report shows which spec boundary failed.
- **R-02:** Local_Substitutes can drift from AWS behaviour, for example IoT authorizer semantics or Step Functions retries. Mitigation: Contract_Fakes accept only contract-valid payloads, and G6 requires a Cloud_Mode pass.
- **R-03:** Real SUMO runs make CI slow. If Local_Fixture_Mode takes more than 20 minutes per PR, the suite may need to split into a per-PR subset and a nightly full slice.
- **R-04:** The Trace_Matrix gate can fail for reasons outside this spec (untagged tests elsewhere). If it blocks unrelated PRs, it could be run as advisory until Wave 6 starts; that would weaken the gate and needs human sign-off.
- **R-05:** Cloud_Mode cost and stranded test data. Mitigation: ownership-prefixed projects, cascade cleanup through the Project_Deletion, the 24-hour sweep, and recorded stranded projects.
- **R-06:** The Recorded_Model makes the local evaluation step pass only for recorded inputs. A change to the slice inputs requires re-recording through `evaluation-agent`.
- **R-07:** The Matrix_Test makes several hundred calls and, for allowed destructive and write routes, creates resources. In Cloud_Mode this adds run cost if `run.create` calls start real SUMO tasks. Mitigation: allowed `run.create` calls are cancelled immediately and counted under `cleanup`; if cost is still too high, the Cloud_Mode matrix runs nightly and the per-PR matrix runs local only.
- **R-08:** A Route_Catalog maintained by hand drifts as routes are added. Mitigation: the `RBAC_ROUTE_CATALOG_DRIFT` check in Requirement 13 criterion 2.
