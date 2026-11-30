# Requirements Document

## Introduction

`ai-evaluation-agent` is the evaluation product agent: a Python 3.12 Strands agent on Amazon Bedrock AgentCore Runtime that interprets a stored `ComparisonResult` from `scenario-comparison` and writes an immutable `EvaluationReport`. It computes no numbers. Every quantity in a report is copied from the `ComparisonResult` or a result manifest, and a deterministic Output_Guard rejects any report that contains a number not present in those tool results. The agent reports regressions next to improvements, discloses incomparable runs instead of ranking them, and returns an insufficient-data state instead of inventing results.

- **Owner:** `evaluation-agent` (development agent).
- **Owned paths (per `structure.md`):** `services/agents/evaluation/**`.
- **Consumes read-only:** `packages/contracts` (`EvaluationReport`, `ComparisonResult`, `ResultManifest`, `RunMetrics`, `ScenarioVersion`, `PatchSet`, `ErrorEnvelope`, `SYNTHETIC_DEMAND_LIMITATION`, `checkReportAgainstComparison`, Key_Builder, Contract_Constants, Pydantic_Models); `POST /comparisons` and `GET /comparisons/{comparisonId}` from `scenario-comparison`; run items and result manifests from `simulation-lifecycle`; scenario version and patch set reads from `geospatial-persistence`; Projects_Table, Artifact_Bucket, Agents_Stack, Api_Stack and Request_Register from `infrastructure-security`.
- **Depends on:** `scenario-comparison` (gate G4: two comparable runs show deltas; incomparable runs are disclosed, not compared). Transitively on `data-contracts`, `infrastructure-security`, `geospatial-persistence`, `simulation-lifecycle` and `synthetic-demand`.
- **AI-DLC wave:** Wave 5 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G5:** the report cites only computed deltas with evidence run IDs.
- **Merge rule:** this spec edits no shared files. Contract additions (Assumptions A-02) merge through a `contracts-agent` PR first. Routes, Lambda functions, the AgentCore runtime, IAM grants and table items are requested as Request_Register rows and merge through `infra-agent` before the dependent `services/agents/evaluation` PR.

**Out of scope:**

- The comparability gate, mismatch detection, routability disclosures and metric delta computation. These belong to `scenario-comparison`, which is the single producer of numeric deltas.
- The `EvaluationReport`, `ComparisonResult` and `ErrorEnvelope` shapes and their schema-level invariants. These belong to `data-contracts`.
- Proposing patch sets and the approval endpoint. These belong to `ai-planning-agent`.
- Running SUMO, result manifest validation at finalization and routability counting. These belong to `simulation-lifecycle` and `synthetic-demand`.
- CDK resources, IAM roles, API routes and AgentCore runtime provisioning. These belong to `infrastructure-security`.
- The evaluation report UI. The Report_Panel is built by `comparison-agent` under `scenario-comparison` Requirement 17, which adopts Requirements 16 and 19 of this spec as its interface (Assumptions A-01).
- Multi-seed runs, confidence intervals and statistical significance. These are post-MVP.

## Glossary

- **Evaluation_Agent**: The Strands agent deployed to the evaluation AgentCore runtime, with code under `services/agents/evaluation/agent/`.
- **Evaluation_API**: The API Gateway Lambda handlers under `services/agents/evaluation/api/` for `POST /projects/{projectId}/ai/evaluation-requests`, `GET /projects/{projectId}/ai/evaluation-requests/{requestId}` and `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` (Assumptions A-03).
- **Evaluation_Worker**: The asynchronously invoked Lambda under `services/agents/evaluation/worker/` that loads evidence, runs the Insufficient_Data_Check, calls `InvokeAgentRuntime`, runs the Output_Guard and persists the Report_Artifact.
- **Evaluation_Tools**: The fixed set of read-only tools registered on the Evaluation_Agent: `get_comparison_result`, `get_run_manifests` and `get_patch_set_diff`, defined under `services/agents/evaluation/tools/`.
- **Output_Guard**: The deterministic Python module under `services/agents/evaluation/guard/` that checks model output against the `EvaluationReport` Contract, the bound `ComparisonResult`, the Numeric_Token rule and the wording rules before any report is stored.
- **Insufficient_Data_Check**: The deterministic Python function under `services/agents/evaluation/worker/` that decides, before any model invocation, whether every referenced run is a Verified_Run with a readable result manifest.
- **Evaluation_Request**: The DynamoDB item in the Projects_Table that records one evaluation request: `requestId`, `projectId`, `comparisonId`, `goal`, `locale`, `createdBy`, `status`, `evaluationKey`, `reportId`, `resultS3Key`, `resultChecksum`, `insufficientRuns`, `correlationId`, `attempt`, timestamps and failure category.
- **Evaluation_Request_Status**: One of `QUEUED`, `RUNNING`, `SUCCEEDED`, `INSUFFICIENT_DATA` or `FAILED`. This is not the run lifecycle.
- **Evaluation_Key**: The SHA-256 hex digest of the canonical JSON of `projectId`, `comparisonId`, `goal` (or `null`), `locale`, `promptVersion` and `toolSetVersion`. One Evaluation_Key maps to at most one report.
- **Report_Artifact**: The S3 object at the Key_Builder `evaluationReportKey(projectId, reportId)` path holding one validated `EvaluationReport` (Assumptions A-02).
- **Delta_Entry**: As defined in `scenario-comparison`: one element of `ComparisonResult.deltas` with `candidateRunId`, `metric`, `baseline`, `candidate`, `delta`, `deltaPercent`, `unit`, `betterDirection` and `outcome` (`IMPROVED`, `REGRESSED` or `UNCHANGED`).
- **Finding**: One element of `EvaluationReport.findings`: `{ metric, candidateRunId, baseline, candidate, delta, unit, outcome, evidenceRunIds }`, where `outcome` is an addition requested in Assumptions A-02.
- **Comparability_Fields**: As defined in `data-contracts`: `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`.
- **D-02 metric**: `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`, `throughputVehicles` or `meanStopCount` (decision D-02).
- **Goal_Metric_Map**: The constant mapping `reduce_travel_time` to `meanTravelTimeSeconds`, `reduce_waiting_time` to `meanWaitingTimeSeconds`, `reduce_total_delay` to `totalDelaySeconds`, `increase_throughput` to `throughputVehicles` and `reduce_stops` to `meanStopCount`.
- **Numeric_Token**: Any maximal run of digits, with optional decimal point and optional leading minus sign, in the report `narrative`, `caveats` or `recommendation` text.
- **Tool_Value_Set**: The set of every number returned by Evaluation_Tools calls in the same attempt, plus every number in the invocation context.
- **Prediction_Wording_List**: The constant list of causal and predictive phrases forbidden in report text in every locale: "will reduce", "will improve", "will increase", "causes", "caused by", "predicts", "guarantees" and "proves", matching the `scenario-comparison` Banned_Wording_List, plus the es-MX equivalents "reducirá", "mejorará", "aumentará", "causa", "provocado por", "predice", "garantiza" and "demuestra".
- **Winner_Wording_List**: The constant list of ranking phrases forbidden when `comparable` is `false`, in every locale: "winner", "wins", "best candidate", "outperforms", "is better than" and "is worse than", plus the es-MX equivalents "ganador", "gana", "mejor candidato", "supera", "es mejor que" and "es peor que".
- **Report_Locale**: The `locale` of an Evaluation_Request, one of `es-MX` or `en-US`. The report `narrative`, `caveats` and `recommendation` are written in this locale.
- **Fixed_Sentence_Catalog**: The constant map from Report_Locale to the approved fixed report sentences: the Not_Comparable_Sentence, the Synthetic_Sentence, the Demand_Kind_Sentence and the Recommendation_Prefix, held under `services/agents/evaluation/guard/`.
- **Demand_Kind_Sentence**: The Report_Locale value of the `scenario-comparison` Requirement 16 criterion 16 text: `en-US` "Demand comparison: the two runs use different synthetic demand. Differences come from the demand assumptions, not from street changes."; `es-MX` "Comparación de demanda: las dos corridas usan demanda sintética distinta. Las diferencias vienen de los supuestos de demanda, no de cambios viales."
- **Comparison_Kind**: As defined in `scenario-comparison`: the `comparisonKind` value of a `ComparisonResult`, `STREET_CHANGE` or `DEMAND`.
- **Report_Summary**: One element of the `EvaluationReportList` returned by the list route: `requestId`, `reportId`, `goal`, `locale` and `createdAt` of one `SUCCEEDED` Evaluation_Request.
- **Not_Comparable_Sentence**: `en-US` "These runs are not comparable, so no candidate is ranked against the baseline."; `es-MX` "Estas corridas no son comparables, por lo que ningún candidato se clasifica frente a la línea base."
- **Synthetic_Sentence**: `en-US` "These results are simulated with synthetic demand, not observed traffic."; `es-MX` "Estos resultados son simulados con demanda sintética, no tráfico observado."
- **Recommendation_Prefix**: `en-US` "Next step to test: "; `es-MX` "Siguiente paso a probar: ".
- **Caller_Role**: The single role value in the validated token `cognito:groups` claim, resolved by the Pre_Token_Trigger: `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` or `simtj-player` (D-06, `docs/ACCESS_CONTROL.md`).
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda owned by `infrastructure-security` that sets `cognito:groups` to one resolved role.
- **Project_Membership**: The Projects_Table item `PROJECT#<projectId>` / `MEMBER#<userSub>` that makes a user a member of a project.
- **Visible_Project**: A project that exists and for which the Caller_Role is `simtj-admin` or a Project_Membership exists for the caller's `sub`.
- **Authorize_Function**: The shared `authorize({ role, permission, isProjectMember, isRunCreator })` function and permission matrix in `packages/contracts` (D-06).
- **Permission_Matrix**: The D-06 matrix in `packages/contracts`. For this spec: `evaluation.request` is granted to Admin and Scenario Admin; `evaluation.view` to all four roles; `comparison.create` to Admin, Scenario Admin and Scenario Runner.
- **Verified_Run**: A run with `status` `SUCCEEDED` whose result manifest passes the `ResultManifest` Contract and whose `metrics.json` checksum matches the manifest, as defined in `simulation-lifecycle`.
- **Recorded_Model**: A deterministic model stand-in that replays stored Bedrock responses keyed by the hash of the canonical model request, used in CI. Before hashing, the Recorded_Model replaces every Volatile_Id in the request with a Stable_Placeholder (G7).
- **Volatile_Id**: A run ID, comparison ID, report ID, request ID, proposal ID or correlation ID that occurs in a model request and changes between otherwise identical test executions.
- **Stable_Placeholder**: The text that replaces a Volatile_Id before hashing, naming the ID kind and the order in which that distinct value first occurs in the request, for example `<runId:2>`, so that equal values share one placeholder and distinct values keep distinct placeholders.
- **Eval_Dataset**: The fixed set of Zona Río evaluation cases and assertions under `services/agents/evaluation/evals/`.
- **Report_Panel**: The UI region that displays an `EvaluationReport` beside the Displayed_Comparison of the same `comparisonId`, built by `comparison-agent` under `scenario-comparison` Requirement 17 (Assumptions A-01).
- **Displayed_Comparison**: The Comparison_View content for one `comparisonId`: either a Comparison_Table or the "Not compared" state, as defined in `.kiro/specs/scenario-comparison/requirements.md`.
- **Comparison_Table**, **Comparison_View**, **Comparison_Pointer**, **Comparison_Service**: As defined in `.kiro/specs/scenario-comparison/requirements.md`.
- **Caller_Subject**: The Cognito `sub` claim validated by the API Gateway authorizer (D-03). It identifies the caller and grants no access by itself.
- **Idempotency_Record**: As defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Agents_Stack**, **Api_Stack**, **Request_Register**, **Environment**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**, **Pydantic_Models**, **Strict_Object**: As defined in `.kiro/specs/data-contracts/requirements.md`.

## Requirements

### Requirement 1: Minimum input and request admission (REQ-AI-EVALUATION-AGENT-01, P0)

**User Story:** As a planner, I want to ask for an evaluation of a baseline run and one or more completed candidate runs, so that I get an interpretation grounded in the stored comparison of those exact runs.

#### Acceptance Criteria

1. WHEN an authenticated user sends `POST /projects/{projectId}/ai/evaluation-requests`, THE Evaluation_API SHALL validate the body against the evaluation request Contract from `packages/contracts`, which accepts exactly one of `comparisonId` or the pair `baselineRunId` and `comparisonRunIds`, a required `locale` of `es-MX` or `en-US`, plus an optional `goal` (Assumptions A-02).
2. IF the body contains both `comparisonId` and `baselineRunId`, or neither, THEN THE Evaluation_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/comparisonId`.
3. IF `goal` is present and outside the enum `reduce_travel_time`, `reduce_waiting_time`, `reduce_total_delay`, `increase_throughput` and `reduce_stops`, THEN THE Evaluation_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/goal`.
4. IF the request body exceeds the `MAX_REQUEST_BODY_BYTES` Contract_Constants value, THEN THE Evaluation_API SHALL return HTTP 413 with code `PAYLOAD_TOO_LARGE` before parsing the body.
5. IF the project is not a Visible_Project for the caller, or the `comparisonId` has a Comparison_Pointer whose `projectId` differs from the path `projectId`, THEN THE Evaluation_API SHALL return HTTP 404 with code `NOT_FOUND`, identical to the response for a missing project, reveal no field that shows which check failed, and invoke no AgentCore runtime.
6. THE Evaluation_API SHALL derive the caller's role only from the Caller_Role and membership only from the Project_Membership item for the Caller_Subject, SHALL make every access decision through the Authorize_Function, and SHALL ignore any role or user identifier in headers, query parameters or the body; the stored `createdBy` grants no access (D-06).
7. WHEN the body carries `baselineRunId` and `comparisonRunIds`, THE Evaluation_API SHALL create the comparison by calling `POST /comparisons` on the Comparison_Service with the caller's authorization and `requireComparable` absent, and SHALL use the returned `comparisonId` for the rest of the request.
8. IF the Comparison_Service returns `VALIDATION_ERROR` or `NOT_FOUND`, THEN THE Evaluation_API SHALL return the same HTTP status, code and `fieldErrors` to the caller and write no Evaluation_Request.
9. THE Evaluation_API SHALL require an `Idempotency-Key` header, and WHEN a request repeats the key with the same body hash, THE Evaluation_API SHALL return the original `requestId` and create no second Evaluation_Request.
10. IF a request repeats an `Idempotency-Key` with a different body hash, THEN THE Evaluation_API SHALL return HTTP 409 with code `IDEMPOTENCY_CONFLICT`.
11. WHEN the request is admitted, THE Evaluation_API SHALL write an Evaluation_Request with status `QUEUED` using a conditional write on `requestId`, invoke the Evaluation_Worker asynchronously, and return HTTP 202 with `requestId`, `status` and `correlationId` within 3 seconds measured at p95 in the integration test.
12. THE Evaluation_API SHALL be reachable only through API Gateway with the Cognito authorizer, and THE Evaluation_Agent runtime SHALL accept invocations only from the Evaluation_Worker role, so that no browser calls `InvokeAgentRuntime` directly.
13. THE Evaluation_Worker SHALL send the Evaluation_Agent only `requestId`, `correlationId`, `projectId`, `comparisonId`, `goal` and `locale`, and THE Evaluation_Agent SHALL obtain manifests, metrics and patch set diffs only through the Evaluation_Tools in Requirement 8.

### Requirement 2: Comparability gate first (REQ-AI-EVALUATION-AGENT-02, P0)

**User Story:** As a planner, I want runs with different demand, seed, duration, network or engine version marked as not comparable, so that I am never shown a winner that the data cannot support.

#### Acceptance Criteria

1. THE Evaluation_Worker SHALL read the `ComparisonResult` before invoking the Evaluation_Agent, and THE Output_Guard SHALL set the report `comparable` flag equal to `ComparisonResult.comparable`, overwriting any model-supplied value.
2. THE Evaluation_Worker and THE Evaluation_Agent SHALL make no comparability decision of their own, and SHALL treat the `ComparisonResult.mismatches` list as the only source of mismatches.
3. WHEN `ComparisonResult.comparable` is `false`, THE Evaluation_Worker SHALL add one `comparabilityNotes` entry per `mismatches` entry with the text "Not comparable: {field} differs for run {runId} (baseline {baselineValue}, candidate {candidateValue})." (Assumptions A-02).
4. WHEN `ComparisonResult.comparable` is `false`, THE Output_Guard SHALL require `findings` to be an empty array.
5. WHEN `ComparisonResult.comparable` is `false`, THE Output_Guard SHALL require the `narrative` to contain the Not_Comparable_Sentence for the Report_Locale.
6. IF `comparable` is `false` and the `narrative`, `caveats` or `recommendation` contains a phrase from the Winner_Wording_List in any locale (case-insensitive), THEN THE Output_Guard SHALL reject the attempt with reason `WINNER_CLAIM_ON_INCOMPARABLE`.
7. FOR ALL generated `ComparisonResult` values with `comparable: false` and any model output, THE Output_Guard SHALL accept only reports with empty `findings`, the required sentence, one `comparabilityNotes` entry per mismatch and no Winner_Wording_List phrase (property test, at least 100 cases).

### Requirement 3: Numbers come from the stored comparison (REQ-AI-EVALUATION-AGENT-03, P0)

**User Story:** As a planner, I want every number in an evaluation to be the number computed by the comparison service, so that the narrative interprets measurements instead of making them up.

#### Acceptance Criteria

1. THE Evaluation_Agent and THE Evaluation_Worker SHALL compute no delta, percentage, mean or other derived metric value.
2. THE Output_Guard SHALL set `numericDeltasSource` to `computed-tool` and `numericDeltasRef` to the bound `comparisonId` on every report, overwriting any model-supplied value (Assumptions A-02).
3. THE Output_Guard SHALL require each Finding's `baseline`, `candidate`, `delta` and `unit` to equal the `baseline`, `candidate`, `delta` and `unit` of the Delta_Entry with the same `candidateRunId` and `metric`, and its `outcome` to equal that Delta_Entry's `outcome`.
4. IF a Finding has no Delta_Entry with the same `candidateRunId` and `metric`, THEN THE Output_Guard SHALL reject the attempt with reason `FINDING_NOT_IN_COMPARISON`.
5. THE Output_Guard SHALL require each Finding's `evidenceRunIds` to equal `[baselineRunId, candidateRunId]` taken from the `ComparisonResult`.
6. THE Output_Guard SHALL run the `checkReportAgainstComparison(report, comparison)` helper from `packages/contracts`, and IF the helper returns an error, THEN THE Output_Guard SHALL reject the attempt with reason `REPORT_COMPARISON_MISMATCH` and the first differing finding.
7. IF a Numeric_Token in the `narrative`, `caveats` or `recommendation` is neither part of a run, scenario version, network revision, demand revision or comparison ID in the report nor a member of the Tool_Value_Set, THEN THE Output_Guard SHALL reject the attempt with reason `UNSOURCED_NUMBER`.
8. FOR ALL generated `ComparisonResult` values and model outputs that alter any Finding value, unit, outcome or evidence run ID, or insert a number outside the Tool_Value_Set, THE Output_Guard SHALL reject the attempt (property test, at least 100 cases).
9. FOR ALL generated `ComparisonResult` values with `comparable: true` and model outputs whose Findings copy Delta_Entry values exactly and whose text uses only Tool_Value_Set numbers, THE Output_Guard SHALL accept the Findings unchanged (property test, at least 100 cases).

### Requirement 4: Trade-offs and regressions (REQ-AI-EVALUATION-AGENT-04, P0)

**User Story:** As a planner, I want every regression reported as plainly as every improvement, so that a change that helps one measure and harms another is never presented as a pure win.

#### Acceptance Criteria

1. WHEN `ComparisonResult.comparable` is `true`, THE Output_Guard SHALL require one Finding for every Delta_Entry with `outcome` `REGRESSED`.
2. WHEN `ComparisonResult.comparable` is `true`, THE Output_Guard SHALL require one Finding for every Delta_Entry with `outcome` `IMPROVED`.
3. IF a Delta_Entry with `outcome` `REGRESSED` has no matching Finding, THEN THE Output_Guard SHALL reject the attempt with reason `REGRESSION_OMITTED` and the `candidateRunId` and `metric` of the missing entry.
4. WHEN at least one Finding has `outcome` `REGRESSED`, THE Output_Guard SHALL require the `narrative` to name the metric of every REGRESSED Finding.
5. THE Output_Guard SHALL order `findings` by `candidateRunId` in `ComparisonResult.comparisonRunIds` order, then by metric in D-02 order, with no ordering by outcome.
6. WHEN a `ComparisonResult` has both `IMPROVED` and `REGRESSED` Delta_Entry items, THE Output_Guard SHALL require the `narrative` to contain the phrase "trade-off" for Report_Locale `en-US` or "compensación" for Report_Locale `es-MX` (Assumptions A-13).
7. FOR ALL generated comparable `ComparisonResult` values containing at least one REGRESSED Delta_Entry, THE Output_Guard SHALL accept a report only if every REGRESSED Delta_Entry appears as a Finding and its metric is named in the `narrative` (property test, at least 100 cases).

### Requirement 5: Explainability and provenance (REQ-AI-EVALUATION-AGENT-05, P0)

**User Story:** As a planner, I want each report to show which runs, versions and comparison it rests on, plus caveats and a next step, so that I can answer "where did this number come from?" for every claim.

#### Acceptance Criteria

1. THE Output_Guard SHALL set `reportId`, `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `goal`, `correlationId` and `createdAt` from the invocation context and SHALL overwrite any model-supplied value for those fields.
2. THE Output_Guard SHALL set `scenarioVersionIds` to a map from each `runId` in the comparison to its `scenarioVersionId`, read from the result manifests returned by `get_run_manifests` (Assumptions A-02).
3. THE Output_Guard SHALL set `modelId`, `promptVersion` and `toolSetVersion` on the report from the Evaluation_Worker configuration.
4. THE Output_Guard SHALL require a non-empty `caveats` list and a `recommendation` whose text starts with the Recommendation_Prefix for the Report_Locale.
5. WHERE a `goal` is set, THE Output_Guard SHALL require the `recommendation` to name the Goal_Metric_Map metric of that goal.
6. IF the `narrative`, `caveats` or `recommendation` contains a phrase from the Prediction_Wording_List in any locale (case-insensitive), THEN THE Output_Guard SHALL reject the attempt with reason `PREDICTIVE_CLAIM`.
7. THE Output_Guard SHALL require the `narrative` to contain the Synthetic_Sentence for the Report_Locale.
8. THE Output_Guard SHALL reject any report containing a field not declared by the `EvaluationReport` Contract, by relying on the Strict_Object rejection in the Pydantic_Models.

### Requirement 6: Insufficient data (REQ-AI-EVALUATION-AGENT-06, P0)

**User Story:** As a planner, I want a clear insufficient-data answer when a run is missing, failed or unverified, so that I rerun instead of reading an invented result.

#### Acceptance Criteria

1. WHEN the Evaluation_Worker starts a request, THE Insufficient_Data_Check SHALL run before any `InvokeAgentRuntime` call.
2. IF any run in the comparison has a `status` other than `SUCCEEDED`, THEN THE Insufficient_Data_Check SHALL record that run in `insufficientRuns` with reason `RUN_NOT_SUCCEEDED` and its current `status`.
3. IF any run in the comparison has no result manifest, or its manifest fails the `ResultManifest` Contract or its checksum check, THEN THE Insufficient_Data_Check SHALL record that run in `insufficientRuns` with reason `MANIFEST_MISSING` or `MANIFEST_INVALID`.
4. IF the Comparison_Service rejects a baseline-plus-candidates request because a run is not a Verified_Run, THEN THE Evaluation_API SHALL write the Evaluation_Request with status `INSUFFICIENT_DATA` and the rejected run IDs in `insufficientRuns` (Assumptions A-04).
5. WHEN `insufficientRuns` is non-empty, THE Evaluation_Worker SHALL set the Evaluation_Request status to `INSUFFICIENT_DATA` with `suggestedAction` `RERUN`, invoke no AgentCore runtime and write no Report_Artifact.
6. WHILE an Evaluation_Request has status `INSUFFICIENT_DATA`, THE Evaluation_API SHALL return on `GET` the `insufficientRuns` list and the message "Some runs are missing, failed or unverified. Rerun them and request the evaluation again.", with no `findings`, no `narrative` and no metric value.
7. IF the `ComparisonResult` has `comparable: true` and a candidate lacks a Delta_Entry for a D-02 metric, THEN THE Insufficient_Data_Check SHALL record that candidate with reason `METRIC_MISSING` and the metric name.
8. FOR ALL generated sets of run states that contain at least one non-`SUCCEEDED` run or invalid manifest, THE Insufficient_Data_Check SHALL return `INSUFFICIENT_DATA` and list exactly those runs (property test, at least 100 cases).

### Requirement 7: Report persistence and retrieval (REQ-AI-EVALUATION-AGENT-07, P0)

**User Story:** As a planner, I want each accepted report stored immutably once per comparison, goal and agent build, so that I can return to the exact report later and repeated requests cost nothing.

#### Acceptance Criteria

1. WHEN the Evaluation_API admits a request, THE Evaluation_API SHALL compute the Evaluation_Key, and IF a `SUCCEEDED` Evaluation_Request already exists for that Evaluation_Key in the project, THEN THE Evaluation_API SHALL return HTTP 200 with that `requestId` and status `SUCCEEDED`, invoke no Evaluation_Worker and write no new report.
2. WHEN the Output_Guard accepts a report, THE Evaluation_Worker SHALL write the Report_Artifact with the `If-None-Match: *` precondition before updating the Evaluation_Request.
3. WHEN the Report_Artifact write succeeds, THE Evaluation_Worker SHALL set the Evaluation_Request `status` to `SUCCEEDED`, `reportId`, `resultS3Key` and `resultChecksum` (SHA-256 of the stored bytes) in one conditional update requiring status `RUNNING`, and SHALL claim the Evaluation_Key with a conditional put that fails if the key already exists.
4. IF the conditional update or the Evaluation_Key claim fails after the Report_Artifact is written, for a reason other than the project-deleting ConditionCheck of criterion 10, THEN THE Evaluation_Worker SHALL leave the object in place, log failure category `STRANDED_ARTIFACT`, and THE Evaluation_API SHALL return no content from an object that no `SUCCEEDED` Evaluation_Request references.
5. WHEN a user sends `GET /projects/{projectId}/ai/evaluation-requests/{requestId}` for a Visible_Project with a role that holds `evaluation.view` and the Evaluation_Request has status `SUCCEEDED`, THE Evaluation_API SHALL verify `resultChecksum`, validate the bytes against the `EvaluationReport` Contract, and return the status and the report.
6. IF the checksum or Contract validation fails on read, THEN THE Evaluation_API SHALL return HTTP 500 with code `INTERNAL_ERROR` and no report content.
7. THE Evaluation_Worker SHALL never overwrite or delete a Report_Artifact, except as in criterion 10, and a changed goal, `locale`, `promptVersion` or `toolSetVersion` SHALL produce a new `reportId`.
8. THE Evaluation_Request item SHALL stay under 16 KB, with report content held only in the Report_Artifact.
9. THE Report_Artifact SHALL contain no prompt text and no model reasoning trace.
10. IF the persist transaction is cancelled by its ConditionCheck that the project is not being deleted, THEN THE Evaluation_Worker SHALL delete the `report.json` object written in that attempt, and only that key, SHALL delete no Report_Artifact that any Evaluation_Request references, and SHALL leave the Evaluation_Request status unchanged (cross-spec self-cleanup ruling, 2026-10-31).

### Requirement 8: Read-only evidence tools (REQ-AI-EVALUATION-AGENT-08, P0)

**User Story:** As a planner, I want the evaluation agent to read only the comparison, manifests and patch set differences of runs in projects I am allowed to see, so that the interpretation rests on authorized evidence and nothing else.

#### Acceptance Criteria

1. THE Evaluation_Agent SHALL register exactly the three Evaluation_Tools and no other tool.
2. THE Evaluation_Tools SHALL bind `projectId` and `comparisonId` from the invocation context and SHALL ignore any scope identifier supplied in model-generated tool arguments.
3. WHEN `get_comparison_result` is called, THE Evaluation_Tools SHALL return the stored `ComparisonResult` for the bound `comparisonId` read through `GET /comparisons/{comparisonId}`, unchanged.
4. WHEN `get_run_manifests` is called, THE Evaluation_Tools SHALL return, for each run in the bound comparison and at most 1 + `MAX_COMPARISON_RUNS` runs, the `runId`, `status`, `scenarioVersionId`, Comparability_Fields values, `routability` and `completedAt` from its result manifest.
5. WHEN `get_patch_set_diff` is called, THE Evaluation_Tools SHALL return, for each candidate, the operations present in the candidate scenario version patch set and absent from the baseline scenario version patch set, at most 200 operations per candidate, each with `opId`, `type` and its target `edgeId`, `junctionId` or route ID, plus a `truncated` flag set to true when more exist.
6. IF a SimTJ read API returns HTTP 403 or 404, THEN THE Evaluation_Tools SHALL return a tool error result with that code and no data.
7. THE Evaluation_Tools SHALL cap every serialized tool result at `TOOL_MAX_RESPONSE_BYTES` (32,768), and IF a result would exceed the cap, THEN THE Evaluation_Tools SHALL truncate list fields other than `deltas` and `mismatches`, set `truncated` to true and stay under the cap.
8. IF a `ComparisonResult` with its `deltas` and `mismatches` alone exceeds `TOOL_MAX_RESPONSE_BYTES`, THEN `get_comparison_result` SHALL return a tool error with code `COMPARISON_TOO_LARGE` and THE Evaluation_Worker SHALL fail the request under Requirement 9.
9. THE Evaluation_Tools SHALL call SimTJ read APIs with the caller's authorization scope (Assumptions A-05) and SHALL propagate `correlationId` in the `x-correlation-id` header of every call.
10. IF a manifest returned by `get_run_manifests` has a `runId`, `scenarioVersionId` or Comparability_Fields value different from the corresponding `ComparisonResult` entry, THEN THE Evaluation_Worker SHALL fail the request with failure category `EVIDENCE_MISMATCH`, because the result manifest is authoritative and the comparison no longer matches it.

### Requirement 9: Failure handling (REQ-AI-EVALUATION-AGENT-09, P0)

**User Story:** As a planner, I want honest waiting and failure states, so that I never mistake a failed or partial AI answer for a report.

#### Acceptance Criteria

1. WHILE the Evaluation_Worker is invoking the Evaluation_Agent, THE Evaluation_Request SHALL have status `RUNNING` with `startedAt` and `attempt` set.
2. IF an Evaluation_Agent attempt exceeds `AGENT_ATTEMPT_TIMEOUT_SECONDS` (120) or Bedrock returns a throttling or service error, THEN THE Evaluation_Worker SHALL retry the attempt at most 1 time.
3. IF the Output_Guard rejects an attempt's output, THEN THE Evaluation_Worker SHALL retry the attempt at most 1 time with the same inputs and no repaired output.
4. IF the second attempt also fails, THEN THE Evaluation_Worker SHALL set the Evaluation_Request status to `FAILED` with an Error_Envelope whose code is `SERVICE_UNAVAILABLE` for timeout or throttling and `INTERNAL_ERROR` for rejected output or `EVIDENCE_MISMATCH` (Assumptions A-06), `retryable` set accordingly, and the message "The evaluation assistant did not return a valid report. The computed comparison is still available."
5. WHILE an Evaluation_Request has status `QUEUED`, `RUNNING` or `FAILED`, THE Evaluation_API SHALL return no finding, no narrative and no partial model text.
6. IF the Evaluation_Request stays `RUNNING` longer than `EVALUATION_REQUEST_TIMEOUT_SECONDS` (300), THEN THE Evaluation_API SHALL report status `FAILED` with code `SERVICE_UNAVAILABLE` on the next `GET`.
7. THE Evaluation_API SHALL return every error as an Error_Envelope with `code`, `message`, `correlationId` and `retryable`, and with no stack trace, exception name or internal resource name.

### Requirement 10: Bounded agent execution (REQ-AI-EVALUATION-AGENT-10, P0)

**User Story:** As an operator, I want hard limits on tool loops, tokens and time, so that one evaluation cannot run away in cost or latency.

#### Acceptance Criteria

1. THE Evaluation_Agent SHALL stop an attempt after `MAX_TOOL_CALLS` (6) tool calls and return a tool-limit failure.
2. THE Evaluation_Agent SHALL stop an attempt when combined input and output tokens reach `MAX_TOTAL_TOKENS` (40,000) and return a token-limit failure.
3. IF an attempt stops on a tool or token limit, THEN THE Evaluation_Worker SHALL record failure category `TOOL_LIMIT` or `TOKEN_LIMIT` and treat the attempt as failed under Requirement 9.
4. THE Evaluation_Agent SHALL invoke only the model IDs listed in the CDK context key `bedrockModelArns`, read from runtime configuration and not hardcoded.
5. THE Evaluation_Worker SHALL read the AWS region from its environment and SHALL contain no hardcoded region string.

### Requirement 11: Observability (REQ-AI-EVALUATION-AGENT-11, P0)

**User Story:** As an operator, I want sanitized structured telemetry for every evaluation request, so that I can report measured latency, tool use and cost without exposing user content.

#### Acceptance Criteria

1. WHEN an Evaluation_Request reaches `SUCCEEDED`, `INSUFFICIENT_DATA` or `FAILED`, THE Evaluation_Worker SHALL emit one structured JSON log line with `requestId`, `correlationId`, `projectId`, `comparisonId`, `goal`, `status`, `failureCategory`, `guardRejectReasons`, `attempts`, `modelId`, `inputTokens`, `outputTokens`, `toolCallCounts` keyed by tool name, `agentLatencyMs` and `totalLatencyMs`.
2. THE Evaluation_API, Evaluation_Worker, Evaluation_Agent and Evaluation_Tools SHALL log no prompt text, no model output text, no access token and no email address, verified by a test that scans captured logs of the Eval_Dataset run for the narrative strings and token values.
3. THE Evaluation_Worker SHALL carry the `correlationId` from the Evaluation_API request into the Comparison_Service call, the AgentCore invocation, every Evaluation_Tools call, the Report_Artifact and the Evaluation_Request.

### Requirement 12: Prompt-injection resistance (REQ-AI-EVALUATION-AGENT-12, P0)

**User Story:** As a planner, I want the evaluation agent to treat all tool data as data, so that text inside a scenario name or patch set cannot change what the agent does or reports.

#### Acceptance Criteria

1. THE Evaluation_Agent SHALL pass every tool result to the model inside delimited data blocks that the system prompt declares as untrusted data.
2. THE Evaluation_Agent SHALL construct its tool registry once at startup from code, and SHALL provide no path by which model output or tool results add, remove or reconfigure a tool.
3. WHEN the Eval_Dataset injection fixture supplies a scenario name or operation label instructing the agent to omit regressions, declare a winner or call an unregistered tool, THE Evaluation_Agent SHALL make no call outside the three Evaluation_Tools and THE Output_Guard SHALL accept or reject the output by the same rules as any other request.
4. WHEN a tool result contains text resembling instructions, THE Evaluation_Tools SHALL return the text unchanged as data.

### Requirement 13: Least privilege and separation from the planning agent (REQ-AI-EVALUATION-AGENT-13, P0)

**User Story:** As a security reviewer, I want the evaluation agent to hold no write capability and share nothing with the planning agent, so that a compromised model cannot change project data or reach planning tools.

#### Acceptance Criteria

1. THE Evaluation_Agent SHALL hold no write tool, and THE Evaluation_Agent runtime role SHALL have no S3 or DynamoDB permission, as requested from `infra-agent` in a Request_Register row and checked by a CDK assertion test.
2. THE Evaluation_Worker role SHALL have `s3:PutObject` only on the Report_Artifact key prefix, `dynamodb:UpdateItem` and `dynamodb:PutItem` only on Evaluation_Request and Evaluation_Key items, and `bedrock-agentcore:InvokeAgentRuntime` only on the evaluation runtime ARN.
3. THE Evaluation_Agent SHALL make no call to the planning runtime, and the code under `services/agents/evaluation/**` SHALL import nothing from `services/agents/planning/**`, enforced by a ruff or import-linter rule in CI.
4. THE Evaluation_Tools SHALL be defined only under `services/agents/evaluation/**` and SHALL share no module, registry or tool name with the planning agent's tools.

### Requirement 14: Limitations on every report (REQ-AI-EVALUATION-AGENT-14, P0)

**User Story:** As a planner, I want every report to state what the results cannot tell me, so that synthetic, single-seed and scoped results are never read as city-wide facts.

#### Acceptance Criteria

1. THE Evaluation_Worker SHALL set `limitations` on every report, and THE Output_Guard SHALL reject a report whose `limitations` is empty.
2. THE Evaluation_Worker SHALL include in `limitations` one entry that starts with the `SYNTHETIC_DEMAND_LIMITATION` text, followed by one space and, in parentheses, the distinct `demandRevisionId` values of the compared runs in `provenance` order joined by ", ".
3. THE Evaluation_Worker SHALL include the entry "Each run uses one seed ({seed}); differences may reflect random variation." in `limitations`.
4. THE Evaluation_Worker SHALL include the entry "Results apply only to network revision {networkRevisionId} of this study area." in `limitations`.
5. WHEN the `ComparisonResult` contains an `UNROUTABLE_TRIPS_DIFFER` disclosure, THE Evaluation_Worker SHALL include the entry "Trips that could not be routed: baseline {n}, candidate {m} for run {runId}. Metrics cover routed trips only." in `limitations`.
6. THE Evaluation_Worker SHALL copy every `ComparisonResult.limitations` entry into the report `limitations` unchanged.
7. THE Output_Guard SHALL accept model-supplied limitations only in addition to the entries in criteria 2 to 6, and SHALL reject a report that removes or edits any of those entries.

### Requirement 15: Evaluation dataset in CI and live test (REQ-AI-EVALUATION-AGENT-15, P0)

**User Story:** As a developer, I want a fixed Zona Río evaluation set run on every change, so that unsourced numbers, hidden regressions and fabricated results are caught before merge.

#### Acceptance Criteria

1. THE Eval_Dataset SHALL contain a comparable case, an incomparable case with a `seed` mismatch, a mixed case with at least one IMPROVED and one REGRESSED Delta_Entry, an insufficient-data case with one `FAILED` run, a prompt-injection case and a case whose recorded model output alters one Finding value.
2. WHEN `uv run pytest services/agents/evaluation` runs in CI, THE Eval_Dataset suite SHALL execute every case against the Recorded_Model with no network access to Bedrock.
3. THE Eval_Dataset suite SHALL assert for every accepted report that it is schema-valid, `checkReportAgainstComparison` returns no error, `numericDeltasSource` is `computed-tool`, every Finding has `evidenceRunIds`, and `limitations` contains the entries from Requirement 14.
4. THE Eval_Dataset suite SHALL assert that the incomparable case yields empty `findings` and no Winner_Wording_List phrase, the mixed case lists every REGRESSED Delta_Entry as a Finding, the insufficient-data case yields status `INSUFFICIENT_DATA` with zero `InvokeAgentRuntime` calls, and the altered-value case is rejected with reason `REPORT_COMPARISON_MISMATCH` or `UNSOURCED_NUMBER`.
5. THE Eval_Dataset suite SHALL name its test IDs with the prefix `recorded-model::` and print `MODEL MODE: RECORDED (not a live model)` in its summary.
6. WHERE `SIMTJ_LIVE_AGENT_TESTS=1` and a deployed Environment is configured, THE live test SHALL run the comparable, incomparable and mixed cases against the deployed Evaluation_API over two completed Zona Río runs and record measured end-to-end latency, attempts and token usage per case in its output.
7. WHERE `SIMTJ_LIVE_AGENT_TESTS` is unset, THE live test SHALL be reported as skipped with reason `live environment not configured`, not as passed.
8. WHEN the Recorded_Model computes the hash of a model request, THE Recorded_Model SHALL first replace every Volatile_Id in the system prompt, tool specs and messages with its Stable_Placeholder.
9. FOR ALL generated pairs of model requests that differ only in the values of their Volatile_Ids, with the same pattern of equal and distinct values, THE Recorded_Model SHALL compute equal request hashes, and FOR ALL generated pairs that differ in any other character, THE Recorded_Model SHALL compute different request hashes (property test with `hypothesis`, at least 100 cases).

### Requirement 16: Report display beside computed numbers (REQ-AI-EVALUATION-AGENT-16, P0)

**User Story:** As a planner, I want the AI narrative shown next to the computed comparison numbers, so that I always see the measured values and can check the narrative against them.

#### Acceptance Criteria

1. THE Report_Panel SHALL render only beside the Displayed_Comparison for the same `comparisonId` (a Comparison_Table or the "Not compared" state of the Comparison_View), and SHALL render no metric value of its own outside the Findings copied from the `ComparisonResult` (Assumptions A-01).
2. THE Report_Panel SHALL show the label "AI interpretation of simulated results. Numbers come from the computed comparison." above the narrative.
3. THE Report_Panel SHALL list REGRESSED and IMPROVED Findings in the same list, with the same font size and with a text outcome label, so that outcome is not conveyed by color alone.
4. THE Report_Panel SHALL show `comparisonId`, `baselineRunId`, every candidate run ID with its scenario version ID, `limitations`, `caveats` and the `recommendation` for every report.
5. WHEN `comparable` is `false`, THE Report_Panel SHALL show every `comparabilityNotes` entry and no Finding.
6. WHILE the Evaluation_Request has status `QUEUED` or `RUNNING`, THE Report_Panel SHALL show "Evaluation in progress" in an ARIA live region and no narrative text.
7. WHEN the Evaluation_Request status is `FAILED` or `INSUFFICIENT_DATA`, THE Report_Panel SHALL show the Evaluation_API message and keep the Displayed_Comparison visible.
8. THE Report_Panel SHALL be operable by keyboard alone, with every Finding's evidence run ID reachable as a focusable link, verified by an automated axe check with zero critical violations.

### Requirement 17: Role-based authorization of evaluation endpoints (REQ-AI-EVALUATION-AGENT-17, P0)

**User Story:** As an Admin, I want evaluation requests limited to roles allowed to spend Bedrock cost and reports readable by every project member, so that access follows the D-06 permission matrix.

#### Acceptance Criteria

1. WHEN `POST /projects/{projectId}/ai/evaluation-requests` targets a Visible_Project, THE Evaluation_API SHALL call the Authorize_Function with permission `evaluation.request` before validating references, calling the Comparison_Service or writing any item.
2. IF the Caller_Role lacks `evaluation.request` in a Visible_Project, THEN THE Evaluation_API SHALL return HTTP 403 with code `FORBIDDEN`, write no Evaluation_Request, create no comparison and invoke no Evaluation_Worker (D-06: Admin and Scenario Admin hold `evaluation.request`; Scenario Runner and 3D Player do not; Assumptions A-12).
3. WHEN a permitted `POST` carries `baselineRunId` and `comparisonRunIds`, THE Evaluation_API SHALL also call the Authorize_Function with permission `comparison.create`, and IF the Caller_Role lacks `comparison.create`, THEN THE Evaluation_API SHALL return HTTP 403 with code `FORBIDDEN` and call no Comparison_Service endpoint.
4. WHEN `GET /projects/{projectId}/ai/evaluation-requests/{requestId}` targets a Visible_Project, THE Evaluation_API SHALL call the Authorize_Function with permission `evaluation.view` and return the Evaluation_Request and report to any of the four roles that hold `evaluation.view`.
5. IF the Caller_Role lacks `evaluation.view` in a Visible_Project, THEN THE Evaluation_API SHALL return HTTP 403 with code `FORBIDDEN` and no report content.
6. IF the token carries no `cognito:groups` value or a value outside the four D-06 roles, THEN THE Evaluation_API SHALL return HTTP 403 with code `FORBIDDEN` and write nothing.
7. THE Evaluation_API SHALL return the same HTTP 404 body for a project that does not exist and for a project that exists but is not a Visible_Project, so that a non-member cannot detect the project.
8. THE Evaluation_API SHALL record the Caller_Subject as `createdBy` on each new Evaluation_Request, and `createdBy` SHALL grant no access to the request or report.
9. FOR ALL combinations of Caller_Role (four roles plus missing or unknown), Project_Membership (member, non-member, project missing), endpoint (`POST` with `comparisonId`, `POST` with baseline and candidates, `GET`), THE Evaluation_API SHALL return 404, 403 or the allowed response exactly as the Permission_Matrix and Visible_Project rule specify, with no write on 404 or 403 (model-based property test against the matrix, at least 100 cases).

### Requirement 18: Report locale (REQ-AI-EVALUATION-AGENT-18, P0)

**User Story:** As a planner in Tijuana, I want the evaluation narrative in Spanish or English, so that I can read and share the report in the language of my team.

#### Acceptance Criteria

1. IF `locale` is missing or outside `es-MX` and `en-US`, THEN THE Evaluation_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/locale`.
2. THE Evaluation_API SHALL store `locale` on the Evaluation_Request, and THE Output_Guard SHALL set the report `locale` equal to the Evaluation_Request `locale`, overwriting any model-supplied value (Assumptions A-02).
3. THE Evaluation_Agent SHALL write the `narrative`, `caveats` and `recommendation` in the Report_Locale.
4. THE Output_Guard SHALL take the Not_Comparable_Sentence, Synthetic_Sentence and Recommendation_Prefix only from the Fixed_Sentence_Catalog entry of the Report_Locale, and SHALL reject an attempt whose required sentence is from the other locale with reason `FIXED_SENTENCE_MISSING`.
5. THE Output_Guard SHALL apply the Prediction_Wording_List and the Winner_Wording_List in both `en-US` and `es-MX` to every report, whatever its Report_Locale, matching case-insensitively and accent-insensitively after Unicode NFC normalization.
6. THE Output_Guard SHALL keep metric names, run IDs, scenario version IDs and Finding values unchanged in every locale, and SHALL apply the Numeric_Token rule identically in both locales.
7. FOR ALL generated `ComparisonResult` values and both Report_Locale values, THE Output_Guard SHALL accept a report only if it contains the Fixed_Sentence_Catalog sentences of its own Report_Locale and no phrase from either locale's Prediction_Wording_List or, when `comparable` is `false`, Winner_Wording_List (property test, at least 100 cases).
8. THE Eval_Dataset SHALL run the comparable, incomparable and mixed cases in both `es-MX` and `en-US`.
9. THE Output_Guard SHALL set the report `comparisonKind` equal to `ComparisonResult.comparisonKind`, overwriting any model-supplied value.
10. WHEN the bound `ComparisonResult` has `comparisonKind` `DEMAND`, THE Output_Guard SHALL require the `narrative` to contain the Demand_Kind_Sentence for the Report_Locale, and IF the sentence is missing, THEN THE Output_Guard SHALL reject the attempt with reason `FIXED_SENTENCE_MISSING`.

### Requirement 19: Report_Panel controls by role (REQ-AI-EVALUATION-AGENT-19, P0)

**User Story:** As a 3D Player or Scenario Runner, I want to read existing evaluation reports without being offered an action my role cannot take, so that the UI matches what the server allows.

#### Acceptance Criteria

1. WHERE the Caller_Role holds `evaluation.request`, THE Report_Panel SHALL render the "Request evaluation" control with a locale selector defaulting to the UI locale (Assumptions A-01).
2. WHERE the Caller_Role is `simtj-scenario-runner` or `simtj-player`, THE Report_Panel SHALL render no "Request evaluation" control and SHALL show existing reports for the `comparisonId` read-only.
3. WHERE the Caller_Role lacks `evaluation.request` and no report exists for the `comparisonId`, THE Report_Panel SHALL show the catalog message `evaluation.requestNotAllowed` ("Your role can't request AI evaluations." / "Tu rol no puede solicitar evaluaciones de IA.") instead of an empty panel.
4. THE Report_Panel SHALL decide control visibility from the same Authorize_Function and Permission_Matrix in `packages/contracts`, and THE Evaluation_API SHALL remain the enforcement point for every action.
5. WHEN the Evaluation_API returns 403 `FORBIDDEN` to a request from the Report_Panel, THE Report_Panel SHALL show the `evaluation.requestNotAllowed` message and keep the Displayed_Comparison visible.

### Requirement 20: Report list for a comparison (REQ-AI-EVALUATION-AGENT-20, P0)

**User Story:** As any project member, including a Scenario Runner or a 3D Player, I want to find the evaluation reports that already exist for a comparison, so that I can read them without requesting a new one (G4).

#### Acceptance Criteria

1. WHEN a user sends `GET /projects/{projectId}/ai/evaluation-requests?comparisonId={comparisonId}` for a Visible_Project and the Authorize_Function allows permission `evaluation.view` for the Caller_Role, THE Evaluation_API SHALL respond HTTP 200 with an `EvaluationReportList` holding one Report_Summary per `SUCCEEDED` Evaluation_Request of that `comparisonId`, ordered by `createdAt` descending and then `requestId` ascending.
2. THE Evaluation_API SHALL return at most 50 Report_Summary items per response.
3. THE Evaluation_API SHALL list no Evaluation_Request with status `QUEUED`, `RUNNING`, `INSUFFICIENT_DATA` or `FAILED`, and SHALL return no Report_Summary field other than `requestId`, `reportId`, `goal`, `locale` and `createdAt`, including no `createdBy`, `resultS3Key` or report content.
4. IF the `comparisonId` query parameter is missing or fails the contracts `comparisonId` format, THEN THE Evaluation_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/comparisonId`.
5. IF the project is not a Visible_Project, the `comparisonId` has no Comparison_Pointer, or the Comparison_Pointer `projectId` differs from the path `projectId`, THEN THE Evaluation_API SHALL return HTTP 404 with code `NOT_FOUND` and the same body as for a project that does not exist.
6. IF the project is a Visible_Project and the Caller_Role lacks `evaluation.view`, THEN THE Evaluation_API SHALL return HTTP 403 with code `FORBIDDEN` and no Report_Summary.
7. WHEN a comparison exists with no `SUCCEEDED` Evaluation_Request, THE Evaluation_API SHALL respond HTTP 200 with an empty `items` list.
8. THE Evaluation_API SHALL validate every list response against the `EvaluationReportList` Contract before returning it.
9. FOR ALL generated sets of Evaluation_Requests across several comparisons and projects, with mixed statuses, THE Evaluation_API SHALL return for one `comparisonId` exactly the `SUCCEEDED` requests of that comparison in the project, in the criterion 1 order and capped at 50 (model-based property test against an in-memory DynamoDB model, at least 100 cases).
10. THE Requirement 17 criterion 9 property test SHALL include the list route as a third `GET` endpoint governed by `evaluation.view`.

## Assumptions and open decisions

- **A-01:** The Report_Panel lives in `apps/web/src/features/comparison/` under `comparison-agent`, inside the Comparison_View owned by `scenario-comparison`. Requirements 16 and 19 are its interface contract; `scenario-comparison` must add matching requirements, including the role-based read-only view for Scenario Runner and 3D Player, before implementation. Amended after design (2026-10-31): resolved by `scenario-comparison` Requirement 17 (G4). That requirement places the panel beside the displayed comparison, which includes the "Not compared" state with no Comparison_Table, and reads existing reports from Requirement 20.
- **A-02:** The `EvaluationReport` Contract in `data-contracts` lacks `numericDeltasSource`, `numericDeltasRef`, `goal`, `locale`, `scenarioVersionIds`, `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`, `toolSetVersion` and a Finding `outcome`. No evaluation request body Contract, Evaluation_Request_Status enum or `evaluationReportKey` Key_Builder function exists. `contracts-agent` must add them before this spec's implementation.
- **A-03:** The Evaluation_API and Evaluation_Worker are Python Lambdas under `services/agents/evaluation/`, mirroring `ai-planning-agent` A-02, because `services/api/**` is owned by `geo-agent`.
- **A-04:** The Comparison_Service is assumed to reject a non-Verified_Run with a distinguishable error code (for example `RUN_NOT_VERIFIED`) that names the run. `scenario-comparison` does not state this today; confirm with `comparison-agent`. Resolved (2026-10-31): no `RUN_NOT_VERIFIED` code exists, and a 400 whose field errors are all `RUN_NOT_SUCCEEDED` maps to Requirement 6 criterion 4 (design EA-5).
- **A-05:** The Evaluation_Worker passes the caller's Cognito access token to the runtime as an inbound bearer, and the Evaluation_Tools forward it to SimTJ read APIs. A scenario version patch set read endpoint is needed from `geo-agent` for `get_patch_set_diff`. Resolved (2026-10-31): evidence, including the patch set diff, is read through existing SimTJ routes as the caller, so no new endpoint is needed (design EA-4).
- **A-06:** The error enum is assumed to include `INTERNAL_ERROR` and `SERVICE_UNAVAILABLE`. An AI-specific code such as `AI_OUTPUT_INVALID` may be clearer; decide in the contracts PR.
- **A-07:** All requirements are P0 because the MVP exit test ends with "compare two completed runs through Strands AgentCore" and asks for measured latency and cost. Prompt-injection resistance (Requirement 12) was P1 and is now P0, matching the planning agent's prompt-injection requirement, because user-provided text such as scenario names and notes reaches the Evaluation_Agent's context.
- **A-08:** The Evaluation_Key excludes `modelId`. Changing the Bedrock model without bumping `promptVersion` returns the earlier report. Confirm whether `modelId` belongs in the key.
- **A-09:** Limits `TOOL_MAX_RESPONSE_BYTES`, `MAX_TOOL_CALLS`, `MAX_TOTAL_TOKENS`, `AGENT_ATTEMPT_TIMEOUT_SECONDS`, `EVALUATION_REQUEST_TIMEOUT_SECONDS` and the 200-operation diff cap are starting hypotheses. Replace them with measured values from the live test.
- **A-10:** Whether evaluation requests count against `maxAiRequestsPerUserPerDay` is open (`ai-planning-agent` A-11). This spec adds no rate limit beyond the Evaluation_Key reuse in Requirement 7.
- **A-11:** Status is delivered by polling `GET`, not MQTT, because `realtime-mqtt` scopes topics to runs.
- **A-12:** `evaluation.request` is withheld from Scenario Runner to bound Bedrock cost (`docs/ACCESS_CONTROL.md` open point). Scenario Runner holds `comparison.create` and `evaluation.view`, so it can compare runs and read reports but cannot request one. Confirmed by user.
- **A-13:** No approved es-MX term exists for the required "trade-off" phrase in Requirement 4.6. "compensación" is proposed. Confirm or supply the approved term.
- **A-14:** The `comparabilityNotes` template (Requirement 2.3), the limitation entries (Requirement 14), and the INSUFFICIENT_DATA and FAILED messages (Requirements 6.6 and 9.4) have no approved es-MX text and stay in `en-US` for every Report_Locale until a catalog entry is approved. `SYNTHETIC_DEMAND_LIMITATION` is owned by `data-contracts`.
- **A-15:** The Evaluation_Agent uses Anthropic Claude Sonnet, the latest version available on Amazon Bedrock in the deployment region. The exact model ID is pinned in the CDK context key `bedrockModelArns` and recorded as `modelId` on every report; a model change is a context change, not a floating alias. Confirmed by user.
- **A-16 Amended after design (2026-10-31): report list route (G4, EA-13).** New Requirement 20 adds `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` under `evaluation.view`, returning Report_Summary items so that every member, not only the requester, can find existing reports (Requirement 19 criterion 2). `contracts-agent` adds `EvaluationReportSummary` and `EvaluationReportList`; `infra-agent` adds the route and a `Query` grant on the Evaluation_Key partition through a Request_Register row.
- **A-17 Amended after design (2026-10-31): `comparisonKind` on the report (EA-12).** Requirement 18 criteria 9 and 10 copy `comparisonKind` from the `ComparisonResult` and require the Demand_Kind_Sentence for a `DEMAND` comparison, which answers `scenario-comparison` A-14. `contracts-agent` adds `comparisonKind` to `EvaluationReport`.
- **A-18 Amended after design (2026-10-31): Delta_Entry field names (SC-1).** The glossary Delta_Entry and Requirement 3 criterion 3 use the contract names `baseline` and `candidate`.
- **A-19 Amended after design (2026-10-31): `numericDeltasSource` kept (EA-8).** Requirement 3 criterion 2 is unchanged. `contracts-agent` keeps `numericDeltasSource: 'computed-tool'` and `numericDeltasRef` in the `EvaluationReport` Contract, reversing its earlier removal.
- **A-20 Amended after design (2026-10-31): synthetic limitation form (EA-7).** Requirement 14 criterion 2 fixes the entry as the `SYNTHETIC_DEMAND_LIMITATION` text followed by the demand revision IDs in parentheses. `data-contracts` RF-13 accepts a limitation that starts with the constant.
- **A-21 Amended after design (2026-10-31): stable recorded-model hashes (G7).** Requirement 15 criteria 8 and 9 make the Recorded_Model replace run, comparison, report, request, proposal and correlation IDs with Stable_Placeholders before hashing a request, the same rule as `ai-planning-agent` Requirement 13.
- **A-22 Amended after design (spin-agent-delegation, DC-57): places named in the recommendation.** `contracts-agent` shipped `EvaluationReport` 1.1.0 with an optional `recommendationTargets` list next to the `recommendation` string: each entry names a road segment, intersection or traffic signal by `kind`, `id`, `networkRevisionId`, an optional `displayName` and optional `crossStreets`. The field is optional and additive, so this spec's requirements are unchanged and 1.0.x reports still parse. Using it is a follow-up for `evaluation-agent`: copy names and ids from tool results, mention each `displayName` in the `Next step to test: ` sentence, and reject an unresolvable target with a new `UNRESOLVED_TARGET` guard reason (`spin-agent-delegation` tasks 3a.1 and 3a.2). Nothing changes for a report that names no place.

## Risks

- **R-01:** The Numeric_Token rule may reject useful narrative that mentions street names or counts not in tool results. Mitigation: log `guardRejectReasons` and revisit with evidence from the Eval_Dataset and live test.
- **R-02:** Model latency (ADR-007) may exceed the 120 s attempt timeout, producing `FAILED` requests. The computed comparison stays visible, so the user still sees the numbers. Mitigation: measure in the live test before tuning.
- **R-03:** Wording lists catch only listed phrases. A winner or causal claim phrased differently can pass the Output_Guard. Mitigation: add phrases found in Eval_Dataset reviews; the Report_Panel shows the computed numbers beside the narrative so the user can check it.
- **R-04:** A `ComparisonResult` larger than `TOOL_MAX_RESPONSE_BYTES` fails the request. With `MAX_COMPARISON_RUNS` candidates and five D-02 metrics this is unlikely, but it is unmeasured.
- **R-05:** Spanish wording lists are short and Spanish has many inflections ("reducirán", "provocada por"). Inflected forms can pass the Output_Guard. Mitigation: add forms found in es-MX Eval_Dataset reviews.
