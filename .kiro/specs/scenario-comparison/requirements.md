# Requirements Document

## Introduction

`scenario-comparison` decides whether a baseline run and up to `MAX_COMPARISON_RUNS` candidate runs are comparable, and computes deterministic metric deltas only when they are. It is the single producer of comparability decisions and numeric deltas in SimTJ City. The comparison UI and the evaluation product agent read its stored `ComparisonResult` and never recompute numbers. Every displayed number links back to the runs, scenario versions and result manifests it came from.

- **Owner:** `comparison-agent` (development agent).
- **Owned paths (per `structure.md`):** `services/comparison/**`, `apps/web/src/features/comparison/**`.
- **Consumes read-only:** `packages/contracts` (`ComparisonResult`, `Run`, `ResultManifest`, `RunMetrics`, `ScenarioVersion`, `DemandRevisionManifest`, `VehicleClass`, `ErrorEnvelope`, Authorizer, Permission_Matrix, Comparability_Fields, D-02 metric unit map, Key_Builder, Contract_Constants, error code table); run items and run outputs produced by `simulation-lifecycle`; scenario version and Project_Membership items produced by `geospatial-persistence`; Api_Client, Label_Bar, Live_Region, `announce(message)`, Error_Presenter and Feature_Boundary from `web-shell-auth`; tables, bucket, roles and Limits_Parameters from `infrastructure-security`; the Evaluation_API routes and the `EvaluationReport`, `EvaluationRequestView` and `EvaluationReportList` Contracts from `ai-evaluation-agent` and `data-contracts` (Requirement 17).
- **Depends on:** `simulation-lifecycle` (gate G3: verified `SUCCEEDED` runs with result manifests). Transitively on `data-contracts`, `infrastructure-security`, `geospatial-persistence`, `synthetic-demand` and `web-shell-auth`.
- **AI-DLC wave:** Wave 4 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G4:** two comparable runs show deltas; incomparable runs are disclosed, not compared.
- **Merge rule:** this spec edits no shared files. Contract additions (Assumptions A-01) merge through a `contracts-agent` PR first. Routes, Lambda functions, IAM grants and table items (Assumptions A-03) are requested as Request_Register rows and merge through `infra-agent` before the dependent `services/comparison` PR.

**Out of scope:**

- AI narrative interpretation of comparison results, the Evaluation_API and the `EvaluationReport` content rules. These belong to `ai-evaluation-agent`, which consumes `ComparisonResult` read-only. The Report_Panel that displays an `EvaluationReport` inside the Comparison_View is in scope (Requirement 17).
- Multi-seed runs, confidence intervals and statistical significance. These are post-MVP (P1 note in Assumptions A-06).
- Running SUMO, producing `metrics.json`, result manifest validation at finalization and routability counting. These belong to `simulation-lifecycle` and `synthetic-demand`.
- The `ComparisonResult`, `RunMetrics` and `ErrorEnvelope` shapes and their schema-level invariants. These belong to `data-contracts`.
- API Gateway, Lambda, IAM, S3 and DynamoDB resources. These belong to `infrastructure-security`.
- The Label_Bar, Api_Client, Live_Region and the authentication flow. These belong to `web-shell-auth`.
- Creating scenario versions and the scenario version read API. These belong to `geospatial-persistence`.
- 3D replay and the LIVE/REPLAY label. These belong to `3d-playback`.

## Glossary

- **Comparison_Service**: The Lambda handler code in `services/comparison` (TypeScript, `nodejs24.x`, `arm64`) behind `POST /comparisons`, `GET /comparisons/{comparisonId}` and `GET /projects/{projectId}/comparisons`.
- **Comparison_Engine**: The pure function `compareRuns(baseline, candidates)` in `services/comparison` that takes Run_Snapshots and returns the comparability decision, mismatches, disclosures, limitations and deltas, with no I/O and no clock reads.
- **Run_Snapshot**: The in-memory record the Comparison_Service builds for one run: the `Run` item, its verified `ResultManifest`, its verified `RunMetrics` and its `ScenarioVersion`.
- **Comparison_View**: The React Feature_Module in `apps/web/src/features/comparison/` that lists existing comparisons, selects runs, requests a comparison and displays the stored `ComparisonResult`.
- **Comparison_Table**: The Comparison_View table that lists D-02 metrics for the baseline and each candidate side by side.
- **Lineage_Panel**: The Comparison_View region that shows the parent chain of each compared scenario version.
- **Report_Panel**: The Comparison_View region in `apps/web/src/features/comparison/`, in the bottom-right area of the displayed comparison, that lists the evaluation reports of the displayed `comparisonId`, shows the request controls and the request status, and opens the selected `EvaluationReport` in the Report_Viewer (Requirement 17, adopting `ai-evaluation-agent` Requirements 16 and 19; amended by A-21).
- **Report_Viewer**: The modal native `<dialog>` opened from the Report_Panel's "Open report" control. It holds the displayed `EvaluationReport` and is the only place its narrative and Findings are shown (Requirement 17 criterion 1, A-21).
- **Run_Label**: The human-readable name of one run, "{scenarioName} · v{n}", from the `name` of the run's `Scenario` and the number `n` of its `v000001`-form `scenarioVersionId`. While the name is not known, or when a read failed, the Run_Label is the `runId` (Requirement 18).
- **Glance_Card**: One compact "At a glance" card for one D-02 metric of one candidate, showing the stored percent, the outcome text and the baseline and candidate values (Requirement 18).
- **Evaluation_API**, **Evaluation_Request**, **Evaluation_Request_Status**, **Finding**: As defined in `.kiro/specs/ai-evaluation-agent/requirements.md`. The Evaluation_API routes used here are `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=`, `POST /projects/{projectId}/ai/evaluation-requests` and `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`.
- **Comparability_Fields**: As defined in `data-contracts`: `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`.
- **D-02 metric**: As defined in `data-contracts`: `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`, `throughputVehicles`, `meanStopCount` (decision D-02).
- **Better_Direction_Map**: The exported constant mapping each D-02 metric to `LOWER` or `HIGHER`, meaning which direction of change is better (Assumptions A-01).
- **Delta_Entry**: One element of `ComparisonResult.deltas`: `candidateRunId`, `metric`, `baseline`, `candidate`, `delta`, `deltaPercent`, `unit`, `betterDirection` and `outcome` (`IMPROVED`, `REGRESSED` or `UNCHANGED`).
- **Verified_Run**: A run with `status` `SUCCEEDED`, a `resultManifestS3Key` whose manifest passes the `ResultManifest` Contract, and a `metrics.json` whose recomputed SHA-256 equals the manifest `artifactChecksums` entry for `metricsKey`.
- **Caller_Subject**: The `sub` claim of the Cognito JWT validated by the API Gateway authorizer (D-03).
- **Caller_Role**: The Role read from the `cognito:groups` claim of the same validated JWT, holding the single value set by the Pre_Token_Trigger (D-06). No request header, body, query or path value supplies or overrides it.
- **Project_Membership**: As defined in `geospatial-persistence`: a Projects_Table item with `PK` `PROJECT#<projectId>` and `SK` `MEMBER#<userSub>`.
- **Visible_Project**: For a Caller_Role of Admin, any existing project. For every other Caller_Role, an existing project that has a Project_Membership item for the Caller_Subject.
- **Visible_Run**: A run whose `projectId` is a Visible_Project for the requesting Caller_Subject and Caller_Role.
- **Authorizer**, **Role**, **Permission**, **Permission_Matrix**: As defined in `data-contracts`. The Authorizer is `authorize({ role, permission, isProjectMember, isRunCreator })`.
- **Pre_Token_Trigger**: As defined in `infrastructure-security`: the Cognito pre token generation trigger that sets `cognito:groups` to one resolved Role.
- **Session_Role**: The Role value of the `cognito:groups` claim in the current web session ID token, read through `web-shell-auth` (Assumptions A-10). The Comparison_View uses it only to show or hide controls.
- **Input_Set**: The tuple of `projectId`, `baselineRunId`, the ascending-sorted `comparisonRunIds`, the Requested_Kind and the constant `COMPARISON_ALGORITHM_VERSION`.
- **Comparison_Kind**: The `comparisonKind` value of a `ComparisonResult`: `STREET_CHANGE` for a comparison whose dimension under test is the patch set, or `DEMAND` for a comparison whose dimension under test is the demand revision (D-14).
- **Requested_Kind**: The optional `comparisonKind` field of a `CreateComparisonRequest`, `STREET_CHANGE` or `DEMAND`, treated as `STREET_CHANGE` when absent.
- **Patch_Set_Checksum**: The `interventionsChecksum` of the `ScenarioVersion` in a Run_Snapshot. Two runs of the same scenario version, or of scenario versions with identical `interventionsChecksum`, have equal Patch_Set_Checksums.
- **Demand_Comparability_Fields**: The Comparability_Fields members plus Patch_Set_Checksum, in the order `networkRevisionId`, `interventionsChecksum`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`.
- **Kind_Classifier**: The pure function `classifyComparisonKind(baseline, candidate)` in `services/comparison` that takes two Run_Snapshots and returns `STREET_CHANGE`, `DEMAND` or `INCOMPARABLE`, with no I/O and no clock reads.
- **Demand_Totals_Table**: The Comparison_View table that lists, for a `DEMAND` comparison, the OD total per Vehicle_Class of each compared demand revision side by side.
- **Vehicle_Class**, **DemandRevisionManifest**: As defined in `data-contracts` (D-14).
- **Comparison_Pointer**: The DynamoDB item for one comparison holding `comparisonId`, `projectId`, `createdBy`, `baselineRunId`, `comparisonRunIds`, `comparisonKind`, `resultS3Key`, `resultChecksum`, `comparable` and `createdAt`. `createdBy` is the Caller_Subject of the creating request and grants no access by itself.
- **Comparison_List**: The Comparison_View region that lists the existing comparisons of one Visible_Project, read from `GET /projects/{projectId}/comparisons`.
- **Banned_Wording_List**: The constant list in `apps/web/src/features/comparison/` of causal and predictive phrases forbidden in user-visible copy, with an `en-US` part ("will reduce", "will improve", "will increase", "causes", "caused by", "predicts", "guarantees", "proves") and an `es-MX` part ("reducirá", "mejorará", "aumentará", "causa", "provocado por", "predice", "garantiza", "demuestra"), the same Spanish set as `web-shell-auth` Requirement 15, criterion 18.
- **Message_Catalog**: As defined in `web-shell-auth`; Comparison_View strings live in its `comparison` namespace with `es-MX` and `en-US` values.
- **Error_Envelope**, **Key_Builder**, **Contract_Constants**: As defined in `data-contracts`.
- **Api_Client**, **Label_Bar**, **Live_Region**, **Error_Presenter**, **Feature_Boundary**: As defined in `web-shell-auth`.
- **Request_Register**, **Limits_Parameters**, **Artifact_Bucket**, **Simulations_Table**, **Projects_Table**, **Api_Stack**: As defined in `infrastructure-security`.
- **run**, **baseline**, **candidate**, **scenario version**, **patch set**, **network revision**, **demand revision**, **result manifest**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Comparison request and authorization (REQ-SCENARIO-COMPARISON-01, P0)

**User Story:** As an Admin, Scenario Admin or Scenario Runner, I want to request a comparison of one baseline run against candidate runs in a project I can see, so that I can see how scenario versions differ in simulation.

#### Acceptance Criteria

1. WHEN `POST /comparisons` receives a body that passes the `CreateComparisonRequest` Contract (`projectId`, `baselineRunId`, `comparisonRunIds`, optional `requireComparable`), THE Comparison_Service SHALL evaluate the request against criteria 2 to 8 and 11 before reading any run output.
2. IF the request body fails the `CreateComparisonRequest` Contract, including any undeclared field such as `deltas`, `comparable`, `ownerId`, `createdBy` or `role`, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and `fieldErrors` paths, and write nothing.
3. IF `comparisonRunIds` has fewer than 1 or more than `MAX_COMPARISON_RUNS` entries, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/comparisonRunIds`.
4. IF `comparisonRunIds` contains a duplicate runId or contains the `baselineRunId`, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry naming the index of the repeated runId.
5. IF the request body exceeds the `MAX_REQUEST_BODY_BYTES` Contract_Constants value, THEN THE Comparison_Service SHALL respond with code `PAYLOAD_TOO_LARGE` before parsing the body.
6. IF the `projectId` is not a Visible_Project for the Caller_Subject and Caller_Role, THEN THE Comparison_Service SHALL respond HTTP 404 with code `NOT_FOUND`, with the same status, code and message as for a project that does not exist.
7. IF any requested run does not exist or is not a Visible_Run, THEN THE Comparison_Service SHALL respond with code `NOT_FOUND` for the whole request and SHALL return no field that reveals which run failed the check.
8. IF any requested run has a `projectId` different from the request `projectId`, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry with code `RUN_PROJECT_MISMATCH` and the path of that runId.
9. THE Comparison_Service SHALL derive the Caller_Role only from the validated token `cognito:groups` claim and project visibility only from the Caller_Role and the stored Project_Membership items, and SHALL ignore any user identifier or role value in headers, query parameters or the body.
10. THE Comparison_Service SHALL set every HTTP status and `retryable` value from the contracts error code table.
11. IF the `projectId` is a Visible_Project and the Authorizer, called with the Caller_Role, permission `comparison.create` and `isProjectMember` set from Project_Membership, returns `allowed: false`, THEN THE Comparison_Service SHALL respond HTTP 403 with code `FORBIDDEN`, read no run output and write nothing (D-06: Admin, Scenario Admin and Scenario Runner are allowed; 3D Player is denied).
12. THE Comparison_Service SHALL evaluate criterion 6 before criterion 11, so that a caller without a Project_Membership item receives `NOT_FOUND` and never `FORBIDDEN`.

### Requirement 2: Run eligibility (REQ-SCENARIO-COMPARISON-02, P0)

**User Story:** As a planner, I want only finished, verified runs to be compared, so that a failed or incomplete run never appears as a result.

#### Acceptance Criteria

1. IF any requested run has a `status` other than `SUCCEEDED`, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry with code `RUN_NOT_SUCCEEDED`, the path of that runId and the current `status`, and write nothing.
2. WHEN every requested run is `SUCCEEDED`, THE Comparison_Service SHALL read each run's result manifest from its `resultManifestS3Key` and validate the manifest against the `ResultManifest` Contract.
3. WHEN a result manifest passes the Contract, THE Comparison_Service SHALL require the manifest `runId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed` and `durationSeconds` to equal the `Run` item values.
4. WHEN the manifest checks pass, THE Comparison_Service SHALL read `metrics.json` from the manifest `metricsKey`, recompute its SHA-256 checksum and compare the checksum with the manifest `artifactChecksums` entry for `metricsKey`.
5. WHEN the checksum matches, THE Comparison_Service SHALL validate `metrics.json` against the `RunMetrics` Contract and require its `runId` to equal the run's `runId`.
6. IF any check in criteria 2 to 5 fails for any run, THEN THE Comparison_Service SHALL respond with code `INTERNAL_ERROR`, log failure category `RUN_ARTIFACT_INVALID` with the runId and the name of the first failed check, and write no `ComparisonResult`.
7. THE Comparison_Service SHALL read metric values only from Verified_Run `metrics.json` objects, and SHALL read no metric value from the request body, the `Run` item or any MQTT telemetry sample.

### Requirement 3: Comparability gate (REQ-SCENARIO-COMPARISON-03, P0)

**User Story:** As a planner, I want runs with different inputs to be flagged as not compared, so that I never read a difference that comes from mismatched inputs instead of my scenario version.

#### Acceptance Criteria

1. THE Comparison_Engine SHALL compare the baseline and each candidate on every member of Comparability_Fields, reading `sumoVersion` from the result manifest and the other fields from the `Run` item.
2. THE Comparison_Engine SHALL treat `scenarioId`, `scenarioVersionId` and the patch set as the dimension under test, and SHALL record no mismatch for a difference in any of them.
3. THE Comparison_Engine SHALL compare `networkRevisionId` and SHALL record no mismatch for differences between candidate networks produced by applying different patch sets to that same network revision.
4. WHEN a candidate differs from the baseline on a Comparability_Fields member, THE Comparison_Engine SHALL add one `mismatches` entry `{ runId, field, baselineValue, candidateValue }` for that candidate and field.
5. WHEN at least one `mismatches` entry exists, THE Comparison_Engine SHALL set `comparable` to `false` and `deltas` to an empty array for the whole comparison.
6. WHEN no `mismatches` entry exists, THE Comparison_Engine SHALL set `comparable` to `true`.
7. FOR ALL generated baseline and candidate Run_Snapshots, THE Comparison_Engine SHALL return `comparable: true` exactly when every Comparability_Fields member is equal for every candidate, and the `mismatches` list SHALL contain exactly the differing `(runId, field)` pairs in Comparability_Fields order (property test, at least 100 cases).
8. FOR ALL generated inputs with at least one differing Comparability_Fields member, THE Comparison_Engine SHALL return an empty `deltas` array (property test, at least 100 cases).
9. WHERE `requireComparable` is `true` in the request, IF the Comparison_Engine returns `comparable: false`, THEN THE Comparison_Service SHALL respond with code `INCOMPARABLE_RUNS`, one `fieldErrors` entry per mismatch naming the candidate path and the field, and write no `ComparisonResult`.
10. WHERE `requireComparable` is absent or `false`, WHEN the Comparison_Engine returns `comparable: false`, THE Comparison_Service SHALL store and return the `ComparisonResult` with its `mismatches` and no deltas.

### Requirement 4: Routability and same-version disclosures (REQ-SCENARIO-COMPARISON-04, P0)

**User Story:** As a planner, I want to know when runs simulated different numbers of trips, so that I can judge deltas that may partly reflect dropped trips.

#### Acceptance Criteria

1. WHEN a candidate's result manifest `routability.unroutableTrips` differs from the baseline's, THE Comparison_Engine SHALL add one `disclosures` entry with code `UNROUTABLE_TRIPS_DIFFER`, the candidate `runId`, and the baseline and candidate `requestedTrips`, `routedTrips` and `unroutableTrips`.
2. THE Comparison_Engine SHALL leave `comparable` and `deltas` unchanged by an `UNROUTABLE_TRIPS_DIFFER` disclosure.
3. WHEN a candidate has the same `scenarioVersionId` as the baseline, THE Comparison_Engine SHALL add one `disclosures` entry with code `SAME_SCENARIO_VERSION` and the candidate `runId`.
4. WHEN a `ComparisonResult` contains an `UNROUTABLE_TRIPS_DIFFER` disclosure, THE Comparison_View SHALL display, next to that candidate's column, the text "Trips that could not be routed: baseline {n}, candidate {m}. Metrics cover routed trips and transit buses only."

### Requirement 5: Deterministic delta computation (REQ-SCENARIO-COMPARISON-05, P0)

**User Story:** As a planner and as the evaluation product agent, I want each metric difference computed one way, with units and a stated better direction, so that every consumer reads the same numbers.

#### Acceptance Criteria

1. WHEN `comparable` is `true`, THE Comparison_Engine SHALL produce exactly one Delta_Entry for each pair of candidate and D-02 metric, ordered by `comparisonRunIds` order and then D-02 metric order.
2. THE Comparison_Engine SHALL compute `delta` as the candidate value minus the baseline value.
3. WHEN the baseline value is not 0, THE Comparison_Engine SHALL compute `deltaPercent` as `delta` divided by the baseline value, multiplied by 100.
4. WHEN the baseline value is 0, THE Comparison_Engine SHALL set `deltaPercent` to `null`.
5. THE Comparison_Engine SHALL set each Delta_Entry `unit` from the contracts D-02 metric unit map and `betterDirection` from the Better_Direction_Map: `meanTravelTimeSeconds` `LOWER`, `meanWaitingTimeSeconds` `LOWER`, `totalDelaySeconds` `LOWER`, `throughputVehicles` `HIGHER`, `meanStopCount` `LOWER`.
6. THE Comparison_Engine SHALL set `outcome` to `UNCHANGED` when `delta` equals 0, to `IMPROVED` when the sign of `delta` matches `betterDirection`, and to `REGRESSED` otherwise.
7. THE Comparison_Engine SHALL store the Delta_Entry `baseline`, `candidate`, `delta` and `deltaPercent` values unrounded, and SHALL leave rounding to display code.
8. FOR ALL generated comparable pairs of one baseline and one candidate, swapping baseline and candidate SHALL produce `delta` values that are the exact negation of the original, `outcome` `IMPROVED` and `REGRESSED` exchanged, `UNCHANGED` preserved, and `deltaPercent` `null` exactly when the new baseline value is 0 (antisymmetry property test, at least 100 cases).
9. FOR ALL generated inputs, calling the Comparison_Engine twice, or with `comparisonRunIds` in any permutation, SHALL return byte-identical serialized `comparable`, `mismatches`, `disclosures`, `limitations` and `deltas` (determinism property test, at least 100 cases).

### Requirement 6: Immutable persistence, idempotency and retrieval (REQ-SCENARIO-COMPARISON-06, P0)

**User Story:** As a planner, I want a comparison saved once and returned the same way every time, so that the numbers I cite later are the numbers I saw.

#### Acceptance Criteria

1. THE Comparison_Service SHALL derive `comparisonId` as `cmp-` followed by the first 26 lowercase hex characters of the SHA-256 of the canonical JSON of the Input_Set.
2. WHEN the Comparison_Engine returns a result, THE Comparison_Service SHALL validate the full `ComparisonResult` against its Contract before writing, and IF validation fails, THEN THE Comparison_Service SHALL respond with code `INTERNAL_ERROR` and write nothing.
3. WHEN the `ComparisonResult` passes validation, THE Comparison_Service SHALL write it to the Key_Builder key `projects/{projectId}/comparisons/{comparisonId}/result.json` with an S3 conditional write that succeeds only if the key does not exist.
4. WHEN the S3 write succeeds, THE Comparison_Service SHALL write the Comparison_Pointer with a DynamoDB condition that the item does not exist, and respond HTTP 201 with the `ComparisonResult`.
5. WHEN a request arrives whose Input_Set matches an existing Comparison_Pointer, THE Comparison_Service SHALL return the stored `ComparisonResult` with HTTP 200 and the same `comparisonId`, and write nothing.
6. IF the S3 conditional write fails because the key exists and no Comparison_Pointer exists, THEN THE Comparison_Service SHALL read the existing object, validate it, and write the Comparison_Pointer from that object's checksum.
7. IF the Comparison_Pointer write fails for a reason other than its condition, THEN THE Comparison_Service SHALL respond with code `SERVICE_UNAVAILABLE`, and a retry with the same Input_Set SHALL complete the pointer without writing a second S3 object.
8. THE Comparison_Service SHALL expose no route that updates or deletes a `ComparisonResult` or a Comparison_Pointer.
9. WHEN `GET /comparisons/{comparisonId}` is called for a Comparison_Pointer whose `projectId` is a Visible_Project and the Authorizer allows permission `comparison.view` for the Caller_Role, THE Comparison_Service SHALL read the S3 object, verify its SHA-256 against `resultChecksum`, validate it against the Contract and respond HTTP 200 with the `ComparisonResult`.
10. IF the `comparisonId` does not exist or its Comparison_Pointer `projectId` is not a Visible_Project, THEN THE Comparison_Service SHALL respond HTTP 404 with code `NOT_FOUND`, with the same status, code and message for both cases.
11. IF the stored object checksum or Contract validation fails on read, THEN THE Comparison_Service SHALL respond with code `INTERNAL_ERROR`, return no partial result, and log failure category `COMPARISON_ARTIFACT_INVALID`.
12. FOR ALL sequences of create requests over generated Input_Sets, including concurrent duplicates, run against in-memory S3 and DynamoDB models, THE Comparison_Service SHALL store at most one S3 object and one Comparison_Pointer per `comparisonId` (property test, at least 100 cases).
13. IF the Comparison_Pointer `projectId` is a Visible_Project and the Authorizer returns `allowed: false` for permission `comparison.view` and the Caller_Role, THEN THE Comparison_Service SHALL respond HTTP 403 with code `FORBIDDEN` and read no S3 object (D-06 grants `comparison.view` to all four roles, so this path is reached only if the Permission_Matrix changes).
14. WHEN the Comparison_Service writes a Comparison_Pointer, THE Comparison_Service SHALL set `projectId` from the request and `createdBy` to the Caller_Subject, and SHALL make no access decision from `createdBy`.
15. WHEN a request whose Input_Set matches an existing Comparison_Pointer comes from a Caller_Subject other than the pointer `createdBy`, THE Comparison_Service SHALL return the stored `ComparisonResult` under criterion 5 and leave `createdBy` unchanged.

### Requirement 7: Provenance of every number (REQ-SCENARIO-COMPARISON-07, P0)

**User Story:** As a planner, I want every number in a comparison to name its source, so that I can always answer "where did this number come from?".

#### Acceptance Criteria

1. THE Comparison_Service SHALL include in each `ComparisonResult` one `provenance` entry per compared run with `runId`, `role` (`BASELINE` or `CANDIDATE`), `scenarioId`, `scenarioVersionId`, `resultManifestS3Key`, `metricsKey`, `metricsChecksum`, `runFingerprint`, and the run's Comparability_Fields values.
2. THE Comparison_Service SHALL include a `provenance` entry for every runId in `baselineRunId` and `comparisonRunIds`, including when `comparable` is `false`.
3. WHEN the Comparison_Table shows a number, THE Comparison_View SHALL provide a keyboard-reachable "Source" control on that cell that displays the `runId`, `scenarioVersionId`, `resultManifestS3Key` and `metricsChecksum` of every run the number was computed from.
4. THE Comparison_View SHALL show the `comparisonId` and `createdAt` of the displayed `ComparisonResult`.

### Requirement 8: Truthfulness labels and limitations (REQ-SCENARIO-COMPARISON-08, P0)

**User Story:** As a planner, I want comparisons labeled as simulated, synthetic-demand and single-seed, so that I do not mistake them for observed or statistically tested results.

#### Acceptance Criteria

1. THE Comparison_Service SHALL set `labels` in every `ComparisonResult` to contain `SIMULATED` and `SYNTHETIC_DEMAND`.
2. WHEN every compared run has the same `seed`, THE Comparison_Engine SHALL add one `limitations` entry with code `SINGLE_SEED` and the `seed` value.
3. WHILE the Comparison_View is mounted, THE Comparison_View SHALL show "Simulated" and "Synthetic demand" in the Label_Bar.
4. WHEN a `ComparisonResult` contains a `SINGLE_SEED` limitation, THE Comparison_View SHALL display above the Comparison_Table the text "Each run used one random seed ({seed}). Differences may include random variation and are not statistically tested."
5. WHEN a `ComparisonResult` has `comparable: false`, THE Comparison_View SHALL display the heading "Not compared" and one line per mismatch in the form "{field label} differs: baseline {baselineValue}, candidate {candidateValue}", using "road network revision", "demand revision", "random seed", "simulated duration" and "SUMO version" as field labels.
6. WHEN a `ComparisonResult` has `comparable: false`, THE Comparison_View SHALL render no Comparison_Table, no delta and no per-run metric value.

### Requirement 9: Run selection and side-by-side comparison table (REQ-SCENARIO-COMPARISON-09, P0)

**User Story:** As a planner, I want to pick a baseline and candidates and see them side by side, with regressions as visible as improvements, so that I get an honest picture of each scenario version.

#### Acceptance Criteria

1. WHERE the Session_Role holds `comparison.create` in the Permission_Matrix, WHEN the user opens the Comparison_View for a scenario, THE Comparison_View SHALL list that scenario's runs through the Api_Client from `GET /scenarios/{scenarioId}/runs` and SHALL enable selection only for runs with `status` `SUCCEEDED`.
2. WHERE the Session_Role holds `comparison.create` in the Permission_Matrix, WHEN the user selects one baseline and 1 to `MAX_COMPARISON_RUNS` candidates and activates "Compare", THE Comparison_View SHALL call `POST /comparisons` through the Api_Client and navigate to `/projects/{projectId}/comparisons/{comparisonId}`.
3. WHEN a comparable `ComparisonResult` is displayed, THE Comparison_Table SHALL show one row per D-02 metric in D-02 order, one baseline value column, and for each candidate in `comparisonRunIds` order the candidate value, `delta`, `deltaPercent` and `outcome`.
4. THE Comparison_View SHALL read every displayed value from the `ComparisonResult` and SHALL perform no arithmetic on metric values other than display rounding.
5. THE Comparison_View SHALL display seconds to 1 decimal place, vehicles as integers, stops to 2 decimal places and `deltaPercent` to 1 decimal place followed by "%", and SHALL display "n/a (baseline is 0)" when `deltaPercent` is `null`.
6. THE Comparison_View SHALL display `outcome` as the text "Better", "Worse" or "No change", with the same font size and weight for "Better" and "Worse".
7. THE Comparison_View SHALL provide no control that filters, hides, collapses or reorders rows or cells by `outcome`.
8. IF the Api_Client returns an `ErrorEnvelope`, THEN THE Comparison_View SHALL display the Error_Presenter copy and the `correlationId`, and SHALL display no metric values.

### Requirement 10: Scenario version lineage (REQ-SCENARIO-COMPARISON-10, P1)

**User Story:** As a planner, I want to see which scenario versions each compared version descends from, so that I understand how the candidates relate to the baseline.

#### Acceptance Criteria

1. WHEN a `ComparisonResult` is displayed, THE Lineage_Panel SHALL show, for each `provenance` entry, the chain of `scenarioVersionId` values from that version through each `parentVersionId` to `v000001`, read through the Api_Client.
2. WHEN a version in the chain has `createdBy.kind` `AI_APPROVED`, THE Lineage_Panel SHALL mark that version with the text "AI-suggested, approved by user".
3. WHEN two compared versions share an ancestor, THE Lineage_Panel SHALL name the nearest shared `scenarioVersionId`.
4. IF a chain exceeds `MAX_LINEAGE_DEPTH` versions or a version read fails, THEN THE Lineage_Panel SHALL show the versions read so far and the text "Lineage incomplete", and THE Comparison_Table SHALL remain displayed.

### Requirement 11: Accessibility and non-causal wording (REQ-SCENARIO-COMPARISON-11, P0)

**User Story:** As a planner using a keyboard or a screen reader, I want the comparison to be fully readable without color or pointer, and worded without causal claims, so that every user gets the same accurate information.

#### Acceptance Criteria

1. THE Comparison_Table SHALL be an HTML `table` with a `caption` naming the baseline runId, `th` elements with `scope="col"` for column headers and `scope="row"` for metric names.
2. THE Comparison_Table SHALL render every number as text that includes its unit, such as "312.4 seconds" or "1,204 vehicles".
3. THE Comparison_View SHALL convey `outcome`, mismatches and disclosures through text, with any color or icon as an addition to that text.
4. THE Comparison_View SHALL make run selection, "Compare", every "Source" control and the Lineage_Panel operable by keyboard alone, with a visible focus indicator.
5. WHEN a `ComparisonResult` finishes loading, THE Comparison_View SHALL call `announce(message)` with "Comparison loaded: {n} candidates compared" when `comparable` is `true`, or "Runs not compared: {k} input differences" when `comparable` is `false`.
6. WHEN the automated accessibility check (axe-core) runs on the Comparison_View in its run selection, comparable, not-compared and error states, THE Comparison_View SHALL report zero WCAG 2.2 AA violations.
7. THE Comparison_View SHALL describe differences in the form "In this simulation, {metric} was {value} {higher|lower} than the baseline".
8. WHEN the copy check test scans every user-visible string in `apps/web/src/features/comparison/` and every value in the Message_Catalog `comparison` namespace, THE Comparison_View SHALL fail the test run if any `en-US` value contains a phrase from the `en-US` part of the Banned_Wording_List or any `es-MX` value contains a phrase from the `es-MX` part, matched case-insensitively.
9. THE Comparison_View SHALL render every quoted string in this spec from the Message_Catalog `comparison` namespace, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key, and SHALL use the `es-MX` form "En esta simulación, {metric} fue {value} {mayor|menor} que la línea base" for criterion 7.

### Requirement 12: Errors, logging, correlation and measured latency (REQ-SCENARIO-COMPARISON-12, P0)

**User Story:** As an operator, I want comparison failures to be machine-readable and traceable without leaking data, so that I can diagnose issues across the request chain.

#### Acceptance Criteria

1. THE Comparison_Service SHALL return every error as an `ErrorEnvelope` with `code`, `message`, `correlationId` and `retryable`, and SHALL include no stack trace, S3 key of another project, table name or AWS request ID in it.
2. WHEN a request carries an `X-Correlation-Id` header that passes the contracts `correlationId` format, THE Comparison_Service SHALL use that value; otherwise THE Comparison_Service SHALL generate a new `correlationId`.
3. THE Comparison_Service SHALL write the request `correlationId` into the `ComparisonResult`, every log line and every `ErrorEnvelope` for that request.
4. THE Comparison_Service SHALL log one structured line per request with `requestId`, `correlationId`, `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `comparable`, `durationMs`, HTTP status and failure category when present.
5. THE Comparison_Service SHALL log no access token, no JWT claim other than a hashed Caller_Subject and the Caller_Role, no request body and no metric value.
6. THE Comparison_Service SHALL read the Simulations_Table, the Projects_Table and the Artifact_Bucket only through the IAM grants listed in its Request_Register rows (Assumptions A-03).
7. WHEN the integration test creates a comparison of 1 baseline and `MAX_COMPARISON_RUNS` candidates on the Zona Río fixture runs, THE test SHALL record the measured p95 latency of `POST /comparisons` over at least 20 requests in the spec evidence, against the hypothesis target of 2,000 ms.

### Requirement 13: Comparison list for a project (REQ-SCENARIO-COMPARISON-13, P0)

**User Story:** As any project member, including a 3D Player, I want to see the comparisons that already exist in my project, so that I can open and read them without creating new ones.

#### Acceptance Criteria

1. WHEN `GET /projects/{projectId}/comparisons` is called for a Visible_Project and the Authorizer allows permission `comparison.view` for the Caller_Role, THE Comparison_Service SHALL respond HTTP 200 with the Comparison_Pointer summaries of that project (`comparisonId`, `baselineRunId`, `comparisonRunIds`, `comparisonKind`, `comparable`, `createdAt`), ordered by `createdAt` descending and then `comparisonId` ascending.
2. THE Comparison_Service SHALL return at most `MAX_COMPARISON_LIST_PAGE` summaries per response and a `nextToken` when more summaries exist (Assumptions A-09).
3. IF the `projectId` is not a Visible_Project, THEN THE Comparison_Service SHALL respond HTTP 404 with code `NOT_FOUND`, with the same status, code and message as for a project that does not exist.
4. IF the `projectId` is a Visible_Project and the Authorizer returns `allowed: false` for permission `comparison.view`, THEN THE Comparison_Service SHALL respond HTTP 403 with code `FORBIDDEN` and return no summary.
5. IF `nextToken` fails decoding or was issued for a different `projectId`, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/nextToken`.
6. THE Comparison_Service SHALL validate every response against the `ComparisonListResponse` Contract and return no field of a Comparison_Pointer outside criterion 1, including `createdBy` and `resultS3Key`.
7. WHEN the user opens `/projects/{projectId}/comparisons`, THE Comparison_List SHALL show each summary with its `comparisonId`, `createdAt`, baseline runId, candidate count and the text "Compared" or "Not compared" from `comparable`, each linking to `/projects/{projectId}/comparisons/{comparisonId}`.
8. WHEN the project has no comparison, THE Comparison_List SHALL show "No comparisons yet in this project."

### Requirement 14: Role-aware comparison UI (REQ-SCENARIO-COMPARISON-14, P0)

**User Story:** As a 3D Player, I want to read existing comparisons with every source and lineage detail, and to be told why I cannot start a comparison, so that I am not shown controls that would fail.

#### Acceptance Criteria

1. WHILE the Session_Role lacks `comparison.create` in the Permission_Matrix, THE Comparison_View SHALL render no run selection control and no "Compare" control.
2. WHILE the Session_Role lacks `comparison.create` in the Permission_Matrix, THE Comparison_View SHALL show, in place of run selection, the text "Your role can't create comparisons. You can open existing comparisons below." from the Message_Catalog, with the `es-MX` value "Tu rol no puede crear comparaciones. Puedes abrir las comparaciones existentes abajo."
3. WHILE the Session_Role holds `comparison.view` in the Permission_Matrix, THE Comparison_View SHALL render the Comparison_List, the Comparison_Table, every "Source" control, the Lineage_Panel and every Requirement 4 and Requirement 8 disclosure for a 3D Player the same as for a Scenario Runner.
4. THE Comparison_View SHALL offer no control that edits, deletes or re-runs a displayed comparison for any Session_Role.
5. IF `POST /comparisons` returns code `FORBIDDEN`, THEN THE Comparison_View SHALL show the Error_Presenter copy and the `correlationId`, and SHALL show no comparison result.
6. THE Comparison_View SHALL use the Session_Role only to show or hide controls, and every access decision SHALL be made by the Comparison_Service under Requirements 1, 6 and 13.
7. WHEN the automated accessibility check (axe-core) runs on the Comparison_View read-only state for a 3D Player and on the Comparison_List, in each Supported_Locale of `web-shell-auth`, THE Comparison_View SHALL report zero WCAG 2.2 AA violations.
8. WHEN `pnpm test` renders the Comparison_View once per Role, THE test SHALL fail if run selection or "Compare" is present for a Role without `comparison.create` or absent for a Role with it.

### Requirement 15: Server-side permission matrix conformance (REQ-SCENARIO-COMPARISON-15, P0)

**User Story:** As an operator, I want every comparison endpoint tested against the permission matrix for every role, so that a UI bug can never grant access the matrix withholds.

#### Acceptance Criteria

1. FOR ALL generated combinations of Role (the four D-06 roles), Project_Membership present or absent, project existing or missing, and endpoint in `POST /comparisons`, `GET /comparisons/{comparisonId}` and `GET /projects/{projectId}/comparisons`, THE Comparison_Service SHALL respond `NOT_FOUND` when the project is not a Visible_Project, `FORBIDDEN` when the project is a Visible_Project and the Permission_Matrix denies the endpoint permission, and a success status otherwise (model-based property test against in-memory DynamoDB and S3 models, at least 100 cases).
2. FOR ALL generated cases of criterion 1 that respond `NOT_FOUND` or `FORBIDDEN`, THE Comparison_Service SHALL leave the S3 and DynamoDB models unchanged.
3. IF the validated token carries no `cognito:groups` value that the contracts Role enum recognizes, THEN THE Comparison_Service SHALL respond HTTP 403 with code `FORBIDDEN` for every endpoint before any project lookup, and write nothing.
4. THE Comparison_Service SHALL take the endpoint-to-permission map (`POST /comparisons` → `comparison.create`, both `GET` routes → `comparison.view`) from one exported constant that the criterion 1 test reads.

### Requirement 16: Demand comparison (REQ-SCENARIO-COMPARISON-16, P1)

**User Story:** As a planner, I want to compare two runs of the same street plan that use different synthetic demand revisions, clearly labeled as a demand comparison, so that I can see how sensitive the simulated results are to the demand assumptions without mistaking the difference for the effect of street changes.

#### Acceptance Criteria

Gate and classification

1. THE Kind_Classifier SHALL return `STREET_CHANGE` when the baseline and the candidate are equal on every Comparability_Fields member, regardless of Patch_Set_Checksum.
2. THE Kind_Classifier SHALL return `DEMAND` when `demandRevisionId` is the only Demand_Comparability_Fields member on which the baseline and the candidate differ.
3. THE Kind_Classifier SHALL return `INCOMPARABLE` for every baseline and candidate pair not covered by criteria 1 and 2.
4. FOR ALL generated pairs of baseline and candidate Run_Snapshots, with each Demand_Comparability_Fields member independently equal or different, THE Kind_Classifier SHALL return `DEMAND` exactly when `demandRevisionId` is the only differing Demand_Comparability_Fields member, `STREET_CHANGE` exactly when no Comparability_Fields member differs, and `INCOMPARABLE` otherwise (property test with `fast-check`, at least 100 cases).
5. WHERE the Requested_Kind is `STREET_CHANGE`, THE Comparison_Engine SHALL apply Requirement 3 unchanged, so that a candidate whose `demandRevisionId` differs from the baseline produces a `mismatches` entry for `demandRevisionId`, `comparable: false` and no deltas.
6. WHERE the Requested_Kind is `DEMAND`, WHEN the Kind_Classifier returns `DEMAND` for every candidate, THE Comparison_Engine SHALL set `comparable` to `true`, record no `mismatches` entry for `demandRevisionId`, and compute deltas under Requirement 5.
7. WHERE the Requested_Kind is `DEMAND`, IF the Kind_Classifier returns `INCOMPARABLE` for any candidate, THEN THE Comparison_Service SHALL respond with code `INCOMPARABLE_RUNS` and one `fieldErrors` entry per differing Demand_Comparability_Fields member other than `demandRevisionId`, naming the candidate path and the field, and write no `ComparisonResult`, whatever the value of `requireComparable`.
8. WHERE the Requested_Kind is `DEMAND`, IF the Kind_Classifier returns `STREET_CHANGE` for any candidate, THEN THE Comparison_Service SHALL respond with code `VALIDATION_ERROR` and a `fieldErrors` entry with code `DEMAND_REVISION_NOT_DIFFERENT` and the path of that candidate runId, and write no `ComparisonResult`.
9. THE Comparison_Service SHALL apply Requirements 1 and 2 to a `DEMAND` request before the Kind_Classifier runs, so that authorization, visibility and run eligibility checks are identical for both Comparison_Kinds.

Result content

10. THE Comparison_Service SHALL set `comparisonKind` in every `ComparisonResult` and Comparison_Pointer to the Requested_Kind, so that a street-change comparison carries `STREET_CHANGE` and a demand comparison carries `DEMAND`.
11. WHEN the Comparison_Service builds a `DEMAND` comparison, THE Comparison_Service SHALL read the `DemandRevisionManifest` of each distinct compared `demandRevisionId` from the Key_Builder key `projects/{projectId}/demand/{demandRevisionId}/manifest.json`, validate the manifest against its Contract, and require its `demandRevisionId` and `networkRevisionId` to equal the corresponding `Run` item values.
12. IF a `DemandRevisionManifest` read or check in criterion 11 fails, THEN THE Comparison_Service SHALL respond with code `INTERNAL_ERROR`, log failure category `DEMAND_ARTIFACT_INVALID` with the `demandRevisionId` and the name of the first failed check, and write no `ComparisonResult`.
13. WHEN the criterion 11 checks pass, THE Comparison_Service SHALL include in the `DEMAND` `ComparisonResult` one `demandTotals` entry per compared run with `runId`, `demandRevisionId`, `zoneSetRevisionId`, the manifest S3 key, the manifest SHA-256 checksum and the manifest `assumptions.odTotalsByVehicleClass` map copied unchanged.
14. THE Comparison_Service SHALL keep `labels` `SIMULATED` and `SYNTHETIC_DEMAND` and the Requirement 4 and Requirement 8 disclosures and limitations in every `DEMAND` `ComparisonResult`.
15. FOR ALL generated `DEMAND` inputs, calling the Comparison_Engine twice, or with `comparisonRunIds` in any permutation, SHALL return byte-identical serialized `comparisonKind`, `comparable`, `mismatches`, `disclosures`, `limitations`, `deltas` and `demandTotals` (determinism property test with `fast-check`, at least 100 cases).

Display

16. WHILE a `ComparisonResult` with `comparisonKind` `DEMAND` is displayed, THE Comparison_View SHALL show above the Comparison_Table, with no control that dismisses or hides the text, the Message_Catalog text "Demand comparison: the two runs use different synthetic demand. Differences come from the demand assumptions, not from street changes." with the `es-MX` value "Comparación de demanda: las dos corridas usan demanda sintética distinta. Las diferencias vienen de los supuestos de demanda, no de cambios viales."
17. WHEN a `ComparisonResult` with `comparisonKind` `DEMAND` is displayed, THE Comparison_Table SHALL show the D-02 deltas under Requirement 9 criteria 3 to 7 and SHALL include the text "Demand comparison" in its `caption`.
18. WHEN a `ComparisonResult` with `comparisonKind` `DEMAND` is displayed, THE Demand_Totals_Table SHALL show one row per Vehicle_Class whose OD total is non-zero in at least one `demandTotals` entry, in `VehicleClass` enum order, with no row for a Vehicle_Class whose OD total is 0 in every entry, and one column per compared run in baseline-then-`comparisonRunIds` order, headed by the run's `demandRevisionId`, each cell holding the OD total as text with the unit "trips", or "Not in this demand revision" when the class total is 0 in that entry.
19. THE Demand_Totals_Table SHALL be an HTML `table` with a `caption`, `th` elements with `scope="col"` and `scope="row"`, and a keyboard-reachable "Source" control on each column header that displays the `demandRevisionId`, `zoneSetRevisionId`, manifest S3 key and manifest checksum of that column.
20. THE Comparison_View SHALL read every Demand_Totals_Table value from the `ComparisonResult` `demandTotals` entries and SHALL perform no arithmetic on them.
21. WHEN the Comparison_List shows a summary with `comparisonKind` `DEMAND`, THE Comparison_List SHALL show the text "Demand comparison" next to "Compared".
22. WHERE the Session_Role holds `comparison.create`, THE Comparison_View SHALL offer a "Compare demand revisions" control that sends `POST /comparisons` with `comparisonKind` `DEMAND`, and SHALL send `STREET_CHANGE` from the "Compare" control of Requirement 9.
23. WHEN `pnpm test` renders a `DEMAND` `ComparisonResult` in each Supported_Locale of `web-shell-auth`, THE test SHALL fail if the criterion 16 text differs from the approved value for that locale, or if either value contains a phrase from the matching part of the Banned_Wording_List.
24. WHEN the automated accessibility check (axe-core) runs on the Comparison_View showing a `DEMAND` `ComparisonResult`, in each Supported_Locale, THE Comparison_View SHALL report zero WCAG 2.2 AA violations.

### Requirement 17: Report_Panel for AI evaluation reports (REQ-SCENARIO-COMPARISON-17, P0)

**User Story:** As a project member, I want the AI evaluation of a comparison shown next to the computed comparison, with request controls only where my role allows them, so that I can check the narrative against the measured numbers and never see an action that would fail.

#### Acceptance Criteria

Placement and loading

1. WHEN the Comparison_View displays a `ComparisonResult`, THE Report_Panel SHALL render in the bottom-right area of the displayed comparison for the same `comparisonId` (the right column of the bottom row at the `lg` breakpoint and wider, below the other content when narrower), both when `comparable` is `true` and when the "Not compared" state of Requirement 8 criterion 5 is shown; THE Report_Panel SHALL show the summaries, the request controls and the request status there, and WHEN the displayed request has a report, THE Report_Panel SHALL offer an "Open report" control that opens the displayed report in the modal Report_Viewer. The Report_Viewer SHALL move focus inside when it opens, keep Tab and Shift+Tab inside while open, close on its "Close" control and on Escape, and return focus to "Open report" when it closes. Criteria 5 to 9 apply to the report as the Report_Viewer shows it. (Amended by A-21.)
2. WHEN the Report_Panel renders, THE Report_Panel SHALL read the report summaries of the displayed `comparisonId` through the Api_Client from `GET /projects/{projectId}/ai/evaluation-requests?comparisonId={comparisonId}`.
3. WHEN the summary list holds at least one entry, THE Report_Panel SHALL list every summary with its `goal`, `locale` and `createdAt` in the order returned, and SHALL display the report of the first summary read from `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`.
4. WHEN the user selects another summary, THE Report_Panel SHALL display the report of that summary read from `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`.

Report content (adopts `ai-evaluation-agent` Requirement 16)

5. THE Report_Panel SHALL display as metric values only the Finding values of the displayed `EvaluationReport`, SHALL perform no arithmetic on them other than the display rounding of Requirement 9 criterion 5, and SHALL leave every Comparison_Table value as read from the `ComparisonResult`.
6. THE Report_Panel SHALL show the Message_Catalog text "AI interpretation of simulated results. Numbers come from the computed comparison." above the narrative, and SHALL render the narrative as text only, split into paragraphs on blank lines, never as HTML.
7. THE Report_Panel SHALL list REGRESSED and IMPROVED Findings in one table, in D-02 metric order and report order within a metric, with no outcome filtering or reordering, with the same font size and weight, each with the outcome text "Better", "Worse" or "No change" of Requirement 9 criterion 6.
8. THE Report_Panel SHALL show, for every displayed report, the `comparisonId`, the `baselineRunId`, every candidate run ID with its scenario version ID from `scenarioVersionIds`, every `limitations` entry, every `caveats` entry and the `recommendation`.
9. WHEN the displayed report has `comparable` `false`, THE Report_Panel SHALL show every `comparabilityNotes` entry and no Finding.
10. WHILE the displayed Evaluation_Request has status `QUEUED` or `RUNNING`, THE Report_Panel SHALL show the Message_Catalog text "Evaluation in progress" through the Live_Region and no narrative text.
11. WHEN the displayed Evaluation_Request status is `FAILED` or `INSUFFICIENT_DATA`, THE Report_Panel SHALL show the Evaluation_API `message` and the `correlationId`, and THE Comparison_View SHALL keep the displayed comparison visible.

Controls by role (adopts `ai-evaluation-agent` Requirement 19)

12. WHERE the Session_Role holds `evaluation.request` in the Permission_Matrix, THE Report_Panel SHALL render a "Request evaluation" control with a locale selector that defaults to the active UI locale and an optional goal selector.
13. WHERE the Session_Role holds `evaluation.request` in the Permission_Matrix, WHEN the user activates "Request evaluation", THE Report_Panel SHALL send `POST /projects/{projectId}/ai/evaluation-requests` through the Api_Client with the displayed `comparisonId`, the selected `locale`, the selected `goal` when one is chosen, and an `Idempotency-Key` header.
14. WHERE the Session_Role lacks `evaluation.request` in the Permission_Matrix, THE Report_Panel SHALL render no "Request evaluation" control and SHALL show the existing reports of the `comparisonId` read-only.
15. WHERE the Session_Role lacks `evaluation.request` in the Permission_Matrix, WHEN the summary list is empty, THE Report_Panel SHALL show the Message_Catalog text `evaluation.requestNotAllowed`, "Your role can't request AI evaluations." with the `es-MX` value "Tu rol no puede solicitar evaluaciones de IA.", in place of an empty panel.
16. IF the Evaluation_API returns code `FORBIDDEN` to a request from the Report_Panel, THEN THE Report_Panel SHALL show the `evaluation.requestNotAllowed` text, and THE Comparison_View SHALL keep the displayed comparison visible.
17. THE Report_Panel SHALL decide control visibility only from the Session_Role and the Permission_Matrix in `packages/contracts`, and every access decision SHALL be made by the Evaluation_API.

Accessibility and tests

18. THE Report_Panel SHALL make the summary list, the "Request evaluation" control, the locale and goal selectors, the "Open report" control and, inside the Report_Viewer, the "Close" control and every Finding's evidence run ID, rendered as a focusable link, operable by keyboard alone with a visible focus indicator; WHEN an evidence link is activated, THE Report_Viewer SHALL close and focus SHALL move to the Comparison_Table column header with the id `run-{runId}`.
19. WHEN the automated accessibility check (axe-core) runs on the Report_Panel in its report, in-progress, failed, insufficient-data, not-comparable and request-not-allowed states, in each Supported_Locale of `web-shell-auth`, THE Report_Panel SHALL report zero WCAG 2.2 AA violations.
20. WHEN `pnpm test` renders the Report_Panel once per Role, THE test SHALL fail if the "Request evaluation" control is present for a Role without `evaluation.request` or absent for a Role with it.

### Requirement 18: Named runs, glance cards and charts (REQ-SCENARIO-COMPARISON-18, P1)

**User Story:** As a project member, I want the runs of a comparison named by their scenario and version, and the result summarised in cards and charts before the full table, so that I can read the comparison at a glance and still trace every number to its source.

#### Acceptance Criteria

Run labels

1. FOR ALL runs shown by the Comparison_View, THE Comparison_View SHALL show the Run_Label "{scenarioName} · v{n}" when the run's scenario `name` was read and its `scenarioVersionId` has the `v000001` form, and SHALL show the `runId` otherwise, including while the name is loading and after a failed read; a failed read SHALL not fail the view.
2. WHEN the Comparison_View displays a `ComparisonResult`, THE Comparison_View SHALL read each `scenarioId` of `provenance` once through `GET /projects/{projectId}/scenarios/{scenarioId}`, and SHALL use the Run_Labels in the detail title ("{baseline} vs {candidate}", or "{baseline} vs {n} candidates" for more than one candidate), the run cards, the Comparison_Table caption and column headers, the provenance list, the Lineage_Panel, the Demand_Totals_Table, the "Not compared" lines and the Report_Viewer versions and Findings; THE Comparison_View SHALL keep the `runId` visible next to a named run in the run cards, the provenance list, the caption and the Report_Viewer versions. One run card per `provenance` entry, baseline first, SHALL show the role, the scenario name (or the `scenarioId`), the `scenarioVersionId` and the `runId`, in both the comparable and the "Not compared" state.

At a glance

3. WHEN the displayed `ComparisonResult` has `comparable` `true`, THE Comparison_View SHALL show an "At a glance" section with, per candidate in `comparisonRunIds` order, the counts of Better, Worse and No change entries and one Glance_Card per D-02 metric in D-02 order, each with the stored `deltaPercent` text of Requirement 9 criterion 5, the outcome text and "{baseline value} → {candidate value}" with units; it SHALL not filter, hide or re-order cards by outcome.
4. THE Glance_Card outcome text SHALL have one font size and weight for every outcome, and color SHALL only add to that text.

Charts

5. WHEN the displayed `ComparisonResult` has `comparable` `true`, THE Comparison_View SHALL show a horizontal diverging bar chart (Recharts, A-22) of the stored `deltaPercent` values, one row per D-02 metric in D-02 order with the metric name on the Y axis, and one bar per candidate in `comparisonRunIds` order, on a domain symmetric around zero whose half-width is the largest stored magnitude and never less than 1%, with ticks at −max, −max/2, 0, +max/2 and +max and a zero line; each bar SHALL carry a label outside its end with its percent text and outcome text, and, when there is more than one candidate, its candidate number, which a legend line pairs with the Run_Label. The chart SHALL render at real pixel size, with 12px text that does not scale with the container width, about 28px of row height per candidate bar and at most 220px of height for one candidate and five metrics; "Lower is better" or "Higher is better" SHALL show under a metric name that fits on one line and MAY be dropped under a name that wraps to two lines.
6. WHEN the displayed `ComparisonResult` has `comparable` `true`, THE Comparison_View SHALL show a paired-values chart of small multiples in a grid of one, two and five columns at the base, `sm` and `lg` widths, one compact card per D-02 metric with its name, its direction text and an about 120px tall chart on its own domain from 0, with one bar for the baseline and one per candidate, each labeled with its role (or candidate number) and its stored value with unit; a legend line SHALL name each run's role and Run_Label.
7. FOR ALL delta entries, THE charts SHALL draw a bar only from a stored value, with the only arithmetic being the chart domain and the pixel layout (the chart library maps a value to pixels); an entry whose `deltaPercent` is `null` SHALL draw no percent bar and SHALL still show its percent text and outcome text in that bar's label at the zero line.
8. THE charts SHALL each be a `figure` with a `figcaption` holding the heading and a note that the Comparison_Table has the same numbers, with the plot and its legend `aria-hidden` and holding no focusable element (no tooltip and no chart keyboard layer); THE charts SHALL not filter, hide or re-order entries by outcome and SHALL offer no interaction that does; and WHEN the "Not compared" state is shown, THE Comparison_View SHALL show no chart and no Glance_Card.

List and table

9. THE Comparison_List SHALL show the baseline and the first candidate of each row by Run_Label ("{first} and {n} more" for more than one candidate), reading each shown run once through `GET /runs/{runId}` and each scenario once; it SHALL show the `runId` first and replace it as the reads resolve, and a failed read SHALL keep the `runId`.
10. THE Comparison_Table SHALL take the full content width below the charts, and every numeric cell SHALL have a compact icon "Source" button whose accessible name and tooltip are "Source: {metric}, {column}", with the disclosure behavior of Requirement 7 criterion 3; below the table, THE Comparison_View SHALL show a bottom row with the provenance list, the Demand_Totals_Table and the Lineage_Panel on the left and the Report_Panel on the right at the `lg` breakpoint and wider.

Chart palette and motion

11. THE charts SHALL use only design-system color tokens through class names, with no hex color in feature code: Better bars `on-success-container`, Worse bars `danger`, No change bars `muted`, the baseline `muted` and candidates `primary`, with a second, third and fourth candidate in lighter opacity steps of the same token; axes and guides `line` and `line-strong`; text `on-surface` and `muted`. Color SHALL only add to the outcome, role and candidate-number text. THE bars SHALL grow from zero when the chart mounts (about 600ms, ease-out, with a short stagger between series), and WHEN the user's `prefers-reduced-motion` is `reduce`, or it cannot be read, THE charts SHALL render without animation.

## Assumptions and open decisions

- **A-01 Contract additions.** `data-contracts` defines `ComparisonResult` fields but not the Delta_Entry shape, `disclosures`, `limitations`, `provenance`, `CreateComparisonRequest`, `MAX_COMPARISON_RUNS`, `MAX_LINEAGE_DEPTH`, the Better_Direction_Map or `COMPARISON_ALGORITHM_VERSION`. This spec assumes `contracts-agent` adds them in a contracts PR before implementation, with `MAX_COMPARISON_RUNS` = 4 and `MAX_LINEAGE_DEPTH` = 50 as defaults. The Better_Direction_Map lives in `packages/contracts` so the evaluation product agent reads the same constant.
- **A-02 One `comparable` flag per comparison.** The `ComparisonResult` Contract forbids deltas when `comparable` is `false`, so one mismatched candidate blocks deltas for all candidates. The user removes the mismatched candidate and requests again. Per-candidate comparability would need a contract change. **User must confirm.**
- **A-03 Infrastructure requests.** Request_Register rows for: the `POST /comparisons`, `GET /comparisons/{comparisonId}` and `GET /projects/{projectId}/comparisons` routes on the Api_Stack with the Cognito authorizer; read access to run items in the Simulations_Table and project, Project_Membership and scenario version items in the Projects_Table; S3 read on `projects/*/runs/*/outputs/manifest.json` and `metrics.json`; S3 read and write on `projects/*/comparisons/*`; and the Comparison_Pointer item placed in the Simulations_Table under partition `COMPARISON#{comparisonId}`.
- **A-04 Identifier prefix.** `cmp-` is not yet in `docs/DATA_MODEL.md`. `contracts-agent` adds it with the ID regex in the A-01 PR.
- **A-05 Baseline choice.** Any Visible_Run may be the baseline; the service does not require it to have an empty patch set. The UI defaults the baseline selection to the newest `SUCCEEDED` run of `v000001` when one exists.
- **A-06 Multi-seed statistics (P1 note).** Post-MVP. Repeated seeds, confidence intervals and significance would replace the `SINGLE_SEED` limitation and change Comparability_Fields semantics for `seed`; they need a new decision register row.
- **A-07 Lineage source.** The Lineage_Panel assumes the `geospatial-persistence` scenario version read route returns `parentVersionId` and `createdBy` for a version in a Visible_Project to any Role holding `project.view`.
- **A-08 Exact equality.** `UNCHANGED` means `delta` equals 0 exactly. No tolerance band is applied, because a tolerance would imply a statistical judgement the single-seed MVP cannot support.
- **A-09 Comparison list.** `GET /projects/{projectId}/comparisons`, `ComparisonListResponse` and `MAX_COMPARISON_LIST_PAGE` (default 50) are new. The route and a project-keyed index over Comparison_Pointer items (for example a GSI on `projectId` with sort key `createdAt`) are requested through Request_Register rows; the response Contract and constant go to the A-01 contracts PR.
- **A-10 Session_Role in the web app.** `web-shell-auth` currently exposes no role value to Feature_Modules. This spec assumes it adds a read-only accessor for the `cognito:groups` value of the session ID token. **User must confirm** the owner and name.
- **A-11 Comparisons visible to all members.** A comparison created by one member is listed and readable by every member of the project with `comparison.view`, including 3D Players. `createdBy` is recorded for audit only.
- **A-12 Wording list parity.** "will increase" was added to the `en-US` part so each Spanish phrase has an English counterpart. "causa" matched case-insensitively also matches words such as "causas"; this is accepted to stay identical to `web-shell-auth`.
- **A-13 Contract additions for D-14 demand comparison (requested from `data-contracts`).** `contracts-agent` adds to `ComparisonResult` a required `comparisonKind` enum (`STREET_CHANGE`, `DEMAND`) and an optional `demandTotals` array (present only when `comparisonKind` is `DEMAND`); to `CreateComparisonRequest` an optional `comparisonKind` defaulting to `STREET_CHANGE`; to `ComparisonListResponse` summaries the `comparisonKind` field; the `fieldErrors` code `DEMAND_REVISION_NOT_DIFFERENT`; and the Demand_Comparability_Fields constant. The contract records the Requirement 16 rule: `comparisonKind` is `DEMAND` exactly when `demandRevisionId` is the only differing Demand_Comparability_Fields member, `STREET_CHANGE` when no Comparability_Fields member differs, and every other combination is incomparable. Adding `comparisonKind` to the Input_Set changes `comparisonId` derivation; because no comparison exists yet, this spec does not bump `COMPARISON_ALGORITHM_VERSION` for it.
- **A-14 Evaluation agent and `DEMAND` comparisons (for `ai-evaluation-agent`).** The evaluation product agent may read `DEMAND` `ComparisonResult`s read-only. This spec assumes `ai-evaluation-agent` adds a requirement that every report on a `DEMAND` comparison states the Comparison_Kind in its fixed sentences, attributes differences to the demand assumptions, and never presents them as the effect of street changes. **`ai-evaluation-agent` must confirm.**
- **A-15 Demand manifest read access.** The Comparison_Service needs S3 read on `projects/*/demand/*/manifest.json`. This is added to the A-03 Request_Register rows for `infra-agent`. The manifest checksum in `demandTotals` is the SHA-256 the Comparison_Service computes over the bytes it read; if `geospatial-persistence` stores a manifest checksum on the Demand_Pointer, the service should verify against it instead. **Confirm with `geo-agent`.**
- **A-16 Same-street-plan source.** A `DEMAND` comparison usually pairs a scenario version with the version created from it by the `geospatial-persistence` demand switch (its A-27), which keeps the parent's patch set and therefore its `interventionsChecksum`. Runs of one scenario version always share `demandRevisionId`, so a `DEMAND` comparison never compares two runs of the same scenario version.
- **A-17 Amended after design (2026-10-31): Delta_Entry field names (SC-1).** The glossary Delta_Entry and Requirement 5 criterion 7 use the contract field names `baseline` and `candidate` in place of `baselineValue` and `candidateValue`. The `mismatches` entries keep `baselineValue` and `candidateValue`.
- **A-18 Amended after design (2026-10-31): Demand_Totals_Table rows (SC-9).** `PerClassCounts` always carries all eight Vehicle_Class keys, so Requirement 16 criterion 18 now drops a row whose total is 0 in every entry and shows "Not in this demand revision" for a 0 cell when another entry has a non-zero value for that class.
- **A-19 Amended after design (2026-10-31): Routability text (SC-10).** Requirement 4 criterion 4 now ends "Metrics cover routed trips and transit buses only.", because the D-02 metrics include transit buses and routability counts exclude them (`simulation-lifecycle` SL-7).
- **A-20 Amended after design (2026-10-31): Report_Panel (G4).** New Requirement 17 makes `comparison-agent` build the Report_Panel in `apps/web/src/features/comparison/`, adopting `ai-evaluation-agent` Requirements 16 and 19 and answering its A-01. Two adaptations: the panel renders beside the displayed comparison rather than beside a Comparison_Table, because Requirement 8 criterion 6 shows no table when `comparable` is `false`; and the accessibility bar is zero WCAG 2.2 AA violations, the bar of Requirement 11 criterion 6, rather than zero critical violations. Existing reports come from the list route `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` (`evaluation.view`) added to `ai-evaluation-agent`. The `es-MX` values for "AI interpretation of simulated results. Numbers come from the computed comparison." and "Evaluation in progress" are not yet approved; proposed values are "Interpretación de IA de resultados simulados. Los números vienen de la comparación calculada." and "Evaluación en curso". **User must confirm the `es-MX` text.**
- **A-21 Amended after design (2026-12-03): modal Report_Viewer, named runs, glance cards and charts.** Requirement 17 criterion 1 moves the Report_Panel to the bottom-right area of the displayed comparison and shows the selected report in a modal Report_Viewer behind "Open report", so a long narrative no longer pushes the Comparison_Table aside. Criteria 6, 7 and 18 add text-only paragraphs, the Findings table in D-02 order and the keyboard path through the Report_Viewer. New Requirement 18 adds Run_Labels, run cards, Glance_Cards, two charts and the compact Source button. The labels use only the current `scenarios.get` and `runs.get` Contracts (`Scenario`, `Run`); no contract changes. Every string uses catalog keys already in `apps/web/src/shared/i18n/*.json`. The charts are presentation only: their numbers are the stored values, and the Comparison_Table stays the accessible equivalent.
- **A-22 Amended (2026-12-03): Recharts for the comparison charts.** The hand-built SVG charts scaled their `viewBox` with the container, so on a wide page their 12px text rendered at about 20px and each metric row was about 85px tall. They are replaced by Recharts 3.11.3 (MIT, with its `react-is` peer), added to `apps/web` in commit 0405d80 and imported only from `apps/web/src/features/comparison/views/charts/`, so it ships in the lazy comparison chunk and not in the main entry. Reasons: real pixel sizing through `ResponsiveContainer`, built-in bar animation, and an MIT license with no fee. CSP: feature code passes no `style` prop, no inline `<style>` and no hex color; colors are token classes on our own bar shapes, lines and `<text>` elements, which override SVG presentation attributes. Recharts sets React `style` props on its own wrapper elements and injects no `<style>` element at runtime (verified by `infra-agent`), so the style CSP stays free of `'unsafe-inline'`. Every chart sets `accessibilityLayer={false}` and uses no Tooltip, so the `aria-hidden` plot holds no tabbable element; Recharts' layer groups keep `tabindex="-1"`, which is out of the tab order. Motion honors `prefers-reduced-motion` through a feature hook (18.11). `Cell` is deprecated in Recharts 3, so bars are painted by a `shape` renderer instead.

## Risks

- **R-01 Single-seed noise read as effect.** Small deltas may be random variation. Mitigation: the `SINGLE_SEED` limitation text (Requirement 8) and the non-causal wording rule (Requirement 11).
- **R-02 Dropped trips distort deltas.** A candidate that drops more trips can show lower travel time. Mitigation: `UNROUTABLE_TRIPS_DIFFER` disclosure (Requirement 4); a blocking threshold may be needed after measured fixture runs.
- **R-03 Contract lag.** Implementation blocks until the A-01 contract PR merges; the serialized-merge rule on `packages/contracts` can delay Wave 4.
- **R-04 Floating-point display.** Unrounded storage with display rounding can show "0.0%" next to "Worse". Mitigation: the Comparison_View shows the unrounded `delta` in the "Source" control.
- **R-05 Recomputation drift.** A change to the Better_Direction_Map or delta rules without a `COMPARISON_ALGORITHM_VERSION` bump would make stored and new results disagree under one `comparisonId`. Mitigation: the version is part of the Input_Set, and a test fails when the map changes without a version bump.
- **R-06 Demand comparison read as a street-change result.** A `DEMAND` comparison shows the same deltas layout as a street-change comparison. Mitigation: the persistent Requirement 16 label, the `comparisonKind` field on every result and list summary, the table caption, and A-14 for the evaluation product agent.
