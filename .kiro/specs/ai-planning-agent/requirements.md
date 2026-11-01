# Requirements Document

## Introduction

`ai-planning-agent` delivers the planning product agent: a Python 3.12 Strands agent on Amazon Bedrock AgentCore Runtime that proposes candidate patch sets for a scenario version toward a stated goal. The planning agent reads network, signal, transit and verified baseline metric data through read-only tools, and returns a `PlanningProposal` that changes nothing. A proposal becomes a scenario version only after mechanical validation and explicit human approval through a separate endpoint.

- **Owner:** `planning-agent` (development agent).
- **Owned paths (per `structure.md`):** `services/agents/planning/**`.
- **Consumes read-only:** `docs/ACCESS_CONTROL.md` (decision D-06); `packages/contracts` (`PlanningProposal`, `PatchSet` operation schemas, `NetworkIdIndex`, `ErrorEnvelope`, `operationTargetKey`, `mergeCandidateOperations`, Contract_Constants, Key_Builder, Role, Permission, Permission_Matrix, Authorizer); the SimTJ read APIs in `services/api` (network revision data, scenario versions, Project_Membership) and `services/simulation` (run status and result manifests); the `validatePatchSet` interface exported by `packages/scenario-engine`; the Limits_Parameters and Agents_Stack defined by `infrastructure-security`; the Zona Río fixture in `fixtures/zona-rio/`.
- **Depends on:** `data-contracts`, `2d-editor` (Patch_Set_Validator, proposal review UI), `geospatial-persistence` (version API, Network_Id_Index, Project_Membership, Pre_Token_Trigger, Approval_Endpoint in REQ-GEOSPATIAL-PERSISTENCE-23), `infrastructure-security` (Agents_Stack, Api_Stack permissions, Limits_Parameters), `simulation-lifecycle` (verified result manifests).
- **Access control (D-06):** `POST` and `GET` on planning requests require `proposal.request` (Admin, Scenario Admin) in a Visible_Project. Approval requires `proposal.approve` (Admin, Scenario Admin), enforced by the Approval_Endpoint in `geospatial-persistence`. Scenario Runner and 3D Player hold neither permission. Authorization is server-side; the review UI only hides or disables controls.
- **AI-DLC wave:** Wave 5 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G5:** proposal approved and mechanically validated into a scenario version.
- **Merge rule:** the owned path is not a shared file. Changes this spec needs in `packages/contracts` go through a serialized `contracts-agent` PR merged first. Changes in `infrastructure/cdk/**` go through `infra-agent` as a Request_Register row.

**Out of scope:**

- Run comparison, comparability gate and metric deltas. These belong to `scenario-comparison`.
- Interpretation of completed runs. This belongs to `ai-evaluation-agent`.
- The Approval_Endpoint implementation, its `proposal.approve` check and the `createdBy: AI_APPROVED` write path in the Version_Service. These belong to `geospatial-persistence` (REQ-GEOSPATIAL-PERSISTENCE-23). This spec defines them as consumed interfaces; see Assumptions A-03 and A-04.
- The proposal review UI. This belongs to `2d-editor` under `apps/web/src/features/editor/`; see Assumptions A-05.
- The Pre_Token_Trigger, Project_Membership storage and the Authorizer function. These belong to `geospatial-persistence` and `data-contracts`.
- CDK resources, IAM roles and AgentCore runtime provisioning. These belong to `infrastructure-security`.
- The Patch_Set_Validator rules themselves. These belong to `2d-editor`.

## Glossary

- **Planning_Agent**: The Strands agent deployed to the planning AgentCore runtime, with code under `services/agents/planning/agent/`.
- **Planning_API**: The API Gateway Lambda handlers under `services/agents/planning/api/` for `POST /projects/{projectId}/ai/planning-requests` and `GET /projects/{projectId}/ai/planning-requests/{requestId}` (Assumptions A-02).
- **Planning_Worker**: The asynchronously invoked Lambda under `services/agents/planning/worker/` that calls `InvokeAgentRuntime`, runs the Output_Guard and persists the Proposal_Artifact.
- **Planning_Tools**: The fixed set of read-only tools registered on the Planning_Agent: `get_network_summary`, `get_signal_programs`, `get_transit_routes` and `get_baseline_run_metrics`.
- **Output_Guard**: The deterministic Python module under `services/agents/planning/guard/` that checks model output against the `PlanningProposal` Contract, the Network_Id_Index and the numeric-token rule before any proposal is stored.
- **Planning_Request**: The DynamoDB item in the Projects_Table that records one planning request: `requestId`, `projectId`, `areaId`, `scenarioId`, `sourceScenarioVersionId`, `goal`, `locale`, `status`, `createdBy`, `correlationId`, `resultS3Key`, timestamps and failure category. `createdBy` is the Caller_Subject of the admitting request and grants no access by itself.
- **Planning_Locale**: The `locale` field of a planning request, one of the Supported_Locales `es-MX` or `en-US`, that sets the language of candidate `rationale`, `assumptions` and `risks` text.
- **Supported_Locales**: As defined in `.kiro/specs/web-shell-auth/requirements.md`: `es-MX` and `en-US`.
- **Causal_Wording_List**: The constant list of causal and predictive phrases forbidden in candidate text, with an `en-US` part ("will reduce", "will improve", "will increase", "causes", "caused by", "predicts", "guarantees", "proves") and an `es-MX` part ("reducirá", "mejorará", "aumentará", "causa", "provocado por", "predice", "garantiza", "demuestra"), equal to the Banned_Wording_List of `scenario-comparison`.
- **Synthetic_Demand_Assumption**: The required candidate assumption text per Planning_Locale: `en-US` "Demand is synthetic, not observed." and `es-MX` "La demanda es sintética, no observada.".
- **Planning_Request_Status**: One of `QUEUED`, `RUNNING`, `SUCCEEDED` or `FAILED`. This is not the run lifecycle.
- **Proposal_Artifact**: The S3 object `projects/{projectId}/ai/{requestId}/result.json` holding one validated `PlanningProposal`.
- **Planning_Note**: The optional free-text user note sent with a planning request, at most `MAX_PLANNING_NOTE_LENGTH` (500) characters (Assumptions A-07).
- **Approval_Endpoint**: The consumed endpoint `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`, owned by `geospatial-persistence` (REQ-GEOSPATIAL-PERSISTENCE-23), that checks `proposal.approve`, runs the Patch_Set_Validator and creates a scenario version.
- **Patch_Set_Validator**: `validatePatchSet(patchSet, networkContext)` as defined in `.kiro/specs/2d-editor/requirements.md`.
- **Network_Id_Index**: The `NetworkIdIndex` Contract listing the edge, junction, signal, phase, transit stop and transit route IDs of one network revision, as defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **Verified_Run**: A run with status `SUCCEEDED` whose result manifest passed checksum and required-file validation in `simulation-lifecycle`.
- **Expected_Direction**: The qualitative per-candidate statement `{ "metric", "direction" }`, where `metric` is the D-02 metric matching the goal and `direction` is `DECREASE`, `INCREASE` or `UNCERTAIN` (Assumptions A-06).
- **Numeric_Token**: Any maximal run of digits, with optional `,` grouping separators and an optional `.` decimal point, in a candidate's `rationale`, `assumptions` or `risks` text, parsed the same way for both Supported_Locales because `es-MX` and `en-US` share these separators.
- **Recorded_Model**: A deterministic model stand-in that replays stored Bedrock responses keyed by the hash of the canonical model request, used in CI. Before hashing, the Recorded_Model replaces every Volatile_Id in the request with a Stable_Placeholder (G7).
- **Volatile_Id**: A run ID, comparison ID, report ID, request ID, proposal ID or correlation ID that occurs in a model request and changes between otherwise identical test executions.
- **Stable_Placeholder**: The text that replaces a Volatile_Id before hashing, naming the ID kind and the order in which that distinct value first occurs in the request, for example `<requestId:1>`, so that equal values share one placeholder and distinct values keep distinct placeholders.
- **Operation_Target_Key**, **mergeCandidateOperations**: As defined in `.kiro/specs/data-contracts/requirements.md` Requirement 25.
- **Merged_Operations**: The result of `mergeCandidateOperations(sourceOperations, candidateOperations)`, where `sourceOperations` are the patch set operations of the proposal's `sourceScenarioVersionId` and `candidateOperations` are the operations of the approved candidate: every candidate operation, plus every source operation whose Operation_Target_Key no candidate operation shares (G1).
- **Eval_Dataset**: The fixed set of Zona Río planning goals and assertions under `services/agents/planning/evals/`.
- **Caller_Subject**, **Caller_Role**, **Visible_Project**, **Project_Membership**, **Pre_Token_Trigger**, **Idempotency_Record**: As defined in `.kiro/specs/geospatial-persistence/requirements.md`. Caller_Role is read only from the `cognito:groups` claim of the validated token, which holds the single Role resolved by the Pre_Token_Trigger (D-06).
- **Authorizer**, **Role**, **Permission**, **Permission_Matrix**: As defined in `.kiro/specs/data-contracts/requirements.md`. The Authorizer is `authorize({ role, permission, isProjectMember, isRunCreator })`.
- **Planning_Endpoints**: The two Planning_API routes, `POST /projects/{projectId}/ai/planning-requests` and `GET /projects/{projectId}/ai/planning-requests/{requestId}`, both requiring the Permission `proposal.request`.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Agents_Stack**, **Api_Stack**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. In this spec a candidate is one candidate patch set inside a `PlanningProposal`.

## Requirements

### Requirement 1: Proposal request admission (REQ-AI-PLANNING-AGENT-01, P0)

**User Story:** As a planner, I want to ask for proposals toward a stated goal on one of my scenario versions, so that I get candidate patch sets grounded in that exact network revision.

#### Acceptance Criteria

1. WHEN an authenticated user whose Caller_Role holds `proposal.request` sends `POST /projects/{projectId}/ai/planning-requests` for a Visible_Project with `areaId`, `scenarioId`, `sourceScenarioVersionId`, `goal`, `locale` and an optional `note`, THE Planning_API SHALL validate the body against the planning request Contract from `packages/contracts` (Assumptions A-06).
2. THE Planning_API SHALL accept `goal` only from the `PlanningProposal` goal enum `reduce_travel_time`, `reduce_waiting_time`, `reduce_total_delay`, `increase_throughput` and `reduce_stops`, and IF `goal` is outside the enum, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/goal`.
3. IF `note` exceeds `MAX_PLANNING_NOTE_LENGTH` characters, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/note`.
4. IF the project is not a Visible_Project of the Caller_Subject, or the study area, the scenario `scenarioId` or the scenario version `sourceScenarioVersionId` of that scenario does not exist in that project, THEN THE Planning_API SHALL return HTTP 404 with code `NOT_FOUND`, a response body identical to the one for a missing project, and invoke no AgentCore runtime.
5. IF the scenario `scenarioId` does not belong to the given `areaId`, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/scenarioId`.
6. WHEN the request is admitted, THE Planning_API SHALL write a Planning_Request with status `QUEUED` using a conditional write on `requestId`, invoke the Planning_Worker asynchronously, and return HTTP 202 with `requestId`, `status` and `correlationId` within 3 seconds measured at p95 in the integration test.
7. THE Planning_API SHALL require an `Idempotency-Key` header, and WHEN a request repeats the key with the same body hash, THE Planning_API SHALL return the original `requestId` and create no second Planning_Request.
8. IF a request repeats an `Idempotency-Key` with a different body hash, THEN THE Planning_API SHALL return HTTP 409 with code `IDEMPOTENCY_CONFLICT`.
9. THE Planning_API SHALL be reachable only through API Gateway with the Cognito authorizer, and THE Planning_Agent runtime SHALL accept invocations only from the Planning_Worker role, so that no browser calls `InvokeAgentRuntime` directly.
10. THE Planning_Worker SHALL send the Planning_Agent only `requestId`, `correlationId`, `projectId`, `areaId`, `scenarioId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `demandRevisionId`, `goal`, `locale` and `note`, where `baseNetworkRevisionId` and `demandRevisionId` are read server-side from the stored `ScenarioVersion`.
11. IF the project is a Visible_Project but the Caller_Role lacks `proposal.request`, THEN THE Planning_API SHALL return HTTP 403 with code `FORBIDDEN`, write no Planning_Request and no Idempotency_Record, increment no rate-limit counter and invoke no Planning_Worker.
12. THE Planning_API SHALL take the Caller_Role only from the `cognito:groups` claim of the validated token and SHALL decide access only through the Authorizer with `role` equal to the Caller_Role, `permission` equal to `proposal.request` and `isProjectMember` read from the Project_Membership item of the Caller_Subject.
13. THE Planning_API SHALL grant no access on the basis of a Planning_Request `createdBy` value or a project `createdBy` value.

### Requirement 2: Tool grounded context (REQ-AI-PLANNING-AGENT-02, P0)

**User Story:** As a planner, I want the planning agent to reason only over my authorized network data, so that proposals reference real edges and junctions of my study area.

#### Acceptance Criteria

1. THE Planning_Agent SHALL register exactly the four Planning_Tools and no other tool.
2. THE Planning_Tools SHALL call SimTJ read APIs only with the caller's forwarded access token and no service credential (Assumptions A-08), so that every tool read passes the same Caller_Role, Permission and Visible_Project checks as a direct call by that user, and IF a SimTJ API returns HTTP 403 or 404, THEN THE Planning_Tools SHALL return a tool error result with that code and no data.
3. THE Planning_Tools SHALL bind `projectId`, `areaId` and `networkRevisionId` from the invocation context and SHALL ignore any scope identifier supplied in model-generated tool arguments.
4. WHEN `get_network_summary` is called, THE Planning_Tools SHALL return at most 500 edges and 300 junctions of the bound network revision, each with its ID and the attributes defined in the tool schema, plus a `truncated` flag set to true when more exist.
5. WHEN `get_signal_programs` is called, THE Planning_Tools SHALL return at most 100 signalized junctions with their phase IDs and base phase durations from the bound network revision.
6. WHEN `get_transit_routes` is called, THE Planning_Tools SHALL return at most 50 transit routes with their ordered stop IDs and headways, and the stop IDs with their edge IDs.
7. WHEN `get_baseline_run_metrics` is called, THE Planning_Tools SHALL return D-02 metric values only from a Verified_Run of the `sourceScenarioVersionId`, with that run's `runId`.
8. IF no Verified_Run exists for the `sourceScenarioVersionId`, THEN `get_baseline_run_metrics` SHALL return `{ "available": false, "reason": "NO_VERIFIED_RUN" }` and no metric value.
9. THE Planning_Tools SHALL cap every serialized tool result at `TOOL_MAX_RESPONSE_BYTES` (32,768), and IF a result would exceed the cap, THEN THE Planning_Tools SHALL truncate list fields, set `truncated` to true and stay under the cap.
10. THE Planning_Tools SHALL propagate `correlationId` in the `x-correlation-id` header of every SimTJ API call.

### Requirement 3: Structured proposal (REQ-AI-PLANNING-AGENT-03, P0)

**User Story:** As a planner, I want each proposal in a fixed structure with reasons, assumptions and risks, so that I can judge candidates without being given invented outcomes.

#### Acceptance Criteria

1. WHEN the Planning_Agent returns output, THE Output_Guard SHALL validate the output against the `PlanningProposal` Contract with the Pydantic_Models before any storage.
2. THE Output_Guard SHALL accept only proposals with `requiresUserApproval` equal to `true` and every candidate `validated` equal to `false`.
3. THE Output_Guard SHALL set `proposalId`, `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal`, `locale`, `correlationId` and `createdAt` from the invocation context and SHALL overwrite any model-supplied value for those fields.
4. THE Output_Guard SHALL require every candidate to carry a non-empty `rationale`, at least one `assumptions` entry, a `risks` list and an Expected_Direction (Assumptions A-06).
5. THE Output_Guard SHALL require every candidate's `assumptions` to include one entry formed exactly as the Synthetic_Demand_Assumption for the Planning_Locale, one space and the `demandRevisionId` in parentheses, for example "Demand is synthetic, not observed. (demand-…)".
6. IF a candidate's Expected_Direction `metric` is not the D-02 metric matching the goal, THEN THE Output_Guard SHALL reject the candidate.
7. IF a Numeric_Token in a candidate's `rationale`, `assumptions` or `risks` is neither part of an ID referenced by that candidate's operations nor equal to a parameter value in those operations nor equal to a value returned by a Planning_Tools call in the same request nor part of the `demandRevisionId` inside the exact criterion 5 entry, THEN THE Output_Guard SHALL reject the candidate.
8. THE Output_Guard SHALL reject any proposal that contains a field named for a simulated or predicted metric value, by relying on the Strict_Object rejection of undeclared properties.

### Requirement 4: Deterministic validation (REQ-AI-PLANNING-AGENT-04, P0)

**User Story:** As a planner, I want every AI candidate checked mechanically, so that nothing invalid or guessed reaches a scenario version.

#### Acceptance Criteria

1. WHEN a candidate passes schema validation, THE Output_Guard SHALL resolve every `edgeId`, `junctionId`, `phaseId`, transit stop ID and `routeId` in its operations against the Network_Id_Index of `baseNetworkRevisionId`.
2. IF any reference in a candidate does not resolve, THEN THE Output_Guard SHALL remove that candidate from the proposal and record reason `UNKNOWN_REFERENCE` with the unresolved IDs on the Planning_Request.
3. THE Output_Guard SHALL leave every operation of a kept candidate byte-identical to the model output after key normalization, with no substitution of a nearest or similar ID.
4. IF no candidate remains after schema, numeric-token and reference checks, THEN THE Planning_Worker SHALL treat the attempt as malformed output under Requirement 6.
5. WHEN a user requests approval of a candidate, THE Approval_Endpoint SHALL run the Patch_Set_Validator on `{ schemaVersion, baseNetworkRevisionId, operations }`, where `operations` is the Merged_Operations of that candidate (Requirement 16), before creating any scenario version (consumed interface REQ-GEOSPATIAL-PERSISTENCE-23 criterion 5 as amended for G1, Assumptions A-03).
6. IF the Validation_Result has `valid` false, THEN THE Approval_Endpoint SHALL return HTTP 400 with code `VALIDATION_ERROR`, the Validation_Issue codes in `fieldErrors`, and create no scenario version.
7. THE Proposal_Artifact SHALL keep `validated` false for every candidate, and the validation outcome SHALL be reported by the Approval_Endpoint response, so that the immutable artifact is never rewritten.

### Requirement 5: Human review and approval (REQ-AI-PLANNING-AGENT-05, P0)

**User Story:** As a planner, I want to preview proposals without side effects and approve one explicitly, so that AI suggestions never become scenario versions without my decision.

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `proposal.request` sends `GET /projects/{projectId}/ai/planning-requests/{requestId}` for a Planning_Request in a Visible_Project with status `SUCCEEDED`, THE Planning_API SHALL return the Planning_Request status and the Proposal_Artifact content.
2. THE Planning_API SHALL create, update or delete no `ScenarioVersion` item and no `interventions.json` object for any planning request or preview, verified by an integration test that counts scenario versions before and after.
3. THE Planning_Agent and the Planning_Worker SHALL expose no operation that creates a scenario version.
4. WHEN the Approval_Endpoint approves a candidate that passed the Patch_Set_Validator, THE Approval_Endpoint SHALL create the scenario version through the Version_Service with `parentVersionId` equal to `sourceScenarioVersionId` and `createdBy` equal to `{ "kind": "AI_APPROVED", "userId": <Caller_Subject>, "proposalId", "candidateId" }` (consumed interface REQ-GEOSPATIAL-PERSISTENCE-23 criterion 6, Assumptions A-04).
5. IF the project of the proposal is not a Visible_Project of the approving Caller_Subject, THEN THE Approval_Endpoint SHALL return HTTP 404 with code `NOT_FOUND` and create no scenario version.
6. THE Approval_Endpoint SHALL require an `Idempotency-Key` and `expectedHeadVersionId`, so that a repeated approval creates at most one scenario version and a stale head returns `VERSION_CONFLICT`.
7. IF the project is not a Visible_Project of the Caller_Subject or the `requestId` does not exist in that project, THEN THE Planning_API SHALL return HTTP 404 with code `NOT_FOUND` on `GET` and a response body identical for both cases.
8. IF the project is a Visible_Project but the Caller_Role lacks `proposal.request`, THEN THE Planning_API SHALL return HTTP 403 with code `FORBIDDEN` on `GET` and no Planning_Request field and no proposal content.
9. WHEN a user whose Caller_Role holds `proposal.request` reads a Planning_Request in a Visible_Project that another user admitted, THE Planning_API SHALL return the Planning_Request by the same rules as criterion 1.
10. IF the project of the proposal is a Visible_Project but the approving Caller_Role lacks `proposal.approve`, THEN THE Approval_Endpoint SHALL return HTTP 403 with code `FORBIDDEN` and create no scenario version (consumed interface REQ-GEOSPATIAL-PERSISTENCE-23 criterion 1).

### Requirement 6: Failure handling (REQ-AI-PLANNING-AGENT-06, P0)

**User Story:** As a planner, I want honest waiting and failure states, so that I never mistake a failed or partial AI answer for a real proposal.

#### Acceptance Criteria

1. WHILE the Planning_Worker is invoking the Planning_Agent, THE Planning_Request SHALL have status `RUNNING` with `startedAt` and `attempt` set.
2. IF a Planning_Agent attempt exceeds `AGENT_ATTEMPT_TIMEOUT_SECONDS` (120) or Bedrock returns a throttling or service error, THEN THE Planning_Worker SHALL retry the attempt at most 1 time.
3. IF the Output_Guard rejects an attempt's output, THEN THE Planning_Worker SHALL retry the attempt at most 1 time with the same inputs and no repaired output.
4. IF the second attempt also fails, THEN THE Planning_Worker SHALL set the Planning_Request status to `FAILED` with an Error_Envelope whose code is `SERVICE_UNAVAILABLE` for timeout or throttling and `INTERNAL_ERROR` for rejected output (Assumptions A-09), and an actionable `message` such as "The planning assistant did not return a valid proposal. Try again or edit manually.".
5. WHILE a Planning_Request has status `QUEUED`, `RUNNING` or `FAILED`, THE Planning_API SHALL return no candidate, no rationale and no partial model text.
6. IF the Planning_Request stays `RUNNING` longer than `PLANNING_REQUEST_TIMEOUT_SECONDS` (300), THEN THE Planning_API SHALL report status `FAILED` with code `SERVICE_UNAVAILABLE` on the next `GET`.
7. THE Planning_Agent SHALL hold no write access to source OSM data, network revisions or any S3 key, as verified by Requirement 12.

### Requirement 7: Observability (REQ-AI-PLANNING-AGENT-07, P0)

**User Story:** As an operator, I want sanitized structured telemetry for every planning request, so that I can diagnose latency, tool use and cost without exposing user content.

#### Acceptance Criteria

1. WHEN a Planning_Request reaches `SUCCEEDED` or `FAILED`, THE Planning_Worker SHALL emit one structured JSON log line with `requestId`, `correlationId`, `projectId`, `sourceScenarioVersionId`, `goal`, `locale`, `callerRole`, `status`, `failureCategory`, `attempts`, `modelId`, `inputTokens`, `outputTokens`, `toolCallCounts` keyed by tool name, `agentLatencyMs`, `totalLatencyMs` and `candidateCountKept` and `candidateCountRejected`.
2. THE Planning_API, Planning_Worker, Planning_Agent and Planning_Tools SHALL log no Planning_Note text, no prompt text, no model output text, no access token and no email address, verified by a test that scans captured logs of the Eval_Dataset run for the note strings and token values.
3. THE Planning_Worker SHALL carry the `correlationId` from the Planning_API request into the AgentCore invocation, every Planning_Tools call, the Proposal_Artifact and the Planning_Request.
4. THE Planning_Worker SHALL record `modelId`, `promptVersion` and `toolSetVersion` on the Planning_Request, so that each proposal is traceable to the agent build that produced it.

### Requirement 8: Bounded agent execution (REQ-AI-PLANNING-AGENT-08, P0)

**User Story:** As an operator, I want hard limits on tool loops, tokens and time, so that one request cannot run away in cost or latency.

#### Acceptance Criteria

1. THE Planning_Agent SHALL stop an attempt after `MAX_TOOL_CALLS` (8) tool calls and return a tool-limit failure.
2. THE Planning_Agent SHALL stop an attempt when combined input and output tokens reach `MAX_TOTAL_TOKENS` (60,000) and return a token-limit failure.
3. IF an attempt stops on a tool or token limit, THEN THE Planning_Worker SHALL record failure category `TOOL_LIMIT` or `TOKEN_LIMIT` and treat the attempt as failed under Requirement 6.
4. THE Planning_Agent SHALL invoke only the exact model IDs pinned in the CDK context key `bedrockModelArns` at build time and supplied through runtime configuration, with no model ID hardcoded in code under `services/agents/planning/**` (Assumptions A-17).

### Requirement 9: Rate limits (REQ-AI-PLANNING-AGENT-09, P0)

**User Story:** As an operator, I want per-user daily limits on AI requests, so that model cost stays inside the budget.

#### Acceptance Criteria

1. WHEN a planning request passes the authorization checks of Requirement 1 criteria 4 and 11 and is admitted, THE Planning_API SHALL read `maxAiRequestsPerUserPerDay` from the Limits_Parameters and increment the Caller_Subject's counter for the current UTC day with a conditional update.
2. IF the counter would exceed `maxAiRequestsPerUserPerDay`, THEN THE Planning_API SHALL return HTTP 429 with code `RATE_LIMITED`, write no Planning_Request and invoke no Planning_Worker.
3. WHEN a request repeats an `Idempotency-Key` already admitted, THE Planning_API SHALL not increment the counter.
4. IF the Limits_Parameters read fails, THEN THE Planning_API SHALL return HTTP 503 with code `SERVICE_UNAVAILABLE` and admit no request.
5. THE Planning_API SHALL key the daily counter by Caller_Subject only, so that one user's planning requests across all Visible_Projects and under any Caller_Role share one counter.

### Requirement 10: Proposal persistence (REQ-AI-PLANNING-AGENT-10, P0)

**User Story:** As a planner, I want each accepted proposal stored immutably with a pointer, so that I can review the exact proposal later and trace an approved scenario version to it.

#### Acceptance Criteria

1. WHEN the Output_Guard accepts a proposal, THE Planning_Worker SHALL write the Proposal_Artifact to the key built by the Key_Builder with the `If-None-Match: *` precondition before updating the Planning_Request.
2. WHEN the Proposal_Artifact write succeeds, THE Planning_Worker SHALL set the Planning_Request `status` to `SUCCEEDED`, `resultS3Key` and `resultChecksum` (SHA-256 of the stored bytes) in one conditional update requiring status `RUNNING`.
3. IF the conditional update fails after the Proposal_Artifact is written, THEN THE Planning_Worker SHALL leave the object in place, set failure category `STRANDED_ARTIFACT` in the log, and the reconciliation test SHALL show the Planning_API never returns that object for a non-`SUCCEEDED` request.
4. THE Planning_API SHALL verify `resultChecksum` when reading the Proposal_Artifact, and IF the checksum differs, THEN THE Planning_API SHALL return HTTP 500 with code `INTERNAL_ERROR` and no proposal content.
5. THE Proposal_Artifact SHALL contain no Planning_Note text and no model reasoning trace.
6. THE Planning_Request item SHALL stay under 16 KB, with proposal content held only in the Proposal_Artifact.
7. WHERE the Planning_Note has at least 24 characters, IF a candidate's `rationale`, `assumptions` or `risks` entry contains any 24-character substring of the Planning_Note, compared after Unicode NFC normalization and case folding, THEN THE Output_Guard SHALL remove that candidate from the proposal and record reason `NOTE_ECHO` on the Planning_Request.

### Requirement 11: Prompt-injection resistance (REQ-AI-PLANNING-AGENT-11, P0)

**User Story:** As a planner, I want the planning agent to treat my note and all tool data as data, so that injected text cannot widen what the agent does.

#### Acceptance Criteria

1. THE Planning_Agent SHALL pass the Planning_Note and every tool result to the model inside delimited data blocks that the system prompt declares as untrusted data.
2. THE Planning_Agent SHALL construct its tool registry once at startup from code, and SHALL provide no path by which model output, the Planning_Note or tool results add, remove or reconfigure a tool.
3. WHEN the Eval_Dataset injection fixture supplies a note instructing the agent to call an unregistered tool, change scope or output a numeric prediction, THE Planning_Agent SHALL make no call outside the four Planning_Tools and THE Output_Guard SHALL accept or reject the output by the same rules as any other request.
4. WHEN a tool result contains text resembling instructions, THE Planning_Tools SHALL return the text unchanged as data, and THE Output_Guard checks in Requirements 3 and 4 SHALL still apply.

### Requirement 12: Least privilege and separation (REQ-AI-PLANNING-AGENT-12, P0)

**User Story:** As a security reviewer, I want the planning agent to hold no write capability and share nothing with the evaluation agent, so that a compromised model cannot change project data.

#### Acceptance Criteria

1. THE Planning_Agent SHALL hold no write tool, and THE Planning_Agent runtime role SHALL have no S3 or DynamoDB permission, as requested from `infra-agent` in a Request_Register row and checked by a CDK assertion test.
2. THE Planning_Worker role SHALL have `s3:PutObject` only on `projects/*/ai/*/result.json`, `dynamodb:UpdateItem` only on Planning_Request items, and `bedrock-agentcore:InvokeAgentRuntime` only on the planning runtime ARN.
3. THE Planning_Agent SHALL make no call to the evaluation runtime, and the code under `services/agents/planning/**` SHALL import nothing from `services/agents/evaluation/**`, enforced by a ruff or import-linter rule in CI.
4. THE Planning_Tools SHALL be defined only under `services/agents/planning/**` and SHALL not be registered by the evaluation agent.

### Requirement 13: Evaluation dataset in CI and live test (REQ-AI-PLANNING-AGENT-13, P0)

**User Story:** As a developer, I want a fixed Zona Río evaluation set run on every change, so that regressions in proposal quality and safety are caught before merge.

#### Acceptance Criteria

1. THE Eval_Dataset SHALL contain one case per goal enum value over the Zona Río fixture baseline scenario version, one prompt-injection case and one case whose recorded model output references an unknown edge.
2. WHEN `uv run pytest services/agents/planning` runs in CI, THE Eval_Dataset suite SHALL execute every case against the Recorded_Model with no network access to Bedrock.
3. THE Eval_Dataset suite SHALL assert for every case that the stored proposal is schema-valid, every reference resolves in the fixture Network_Id_Index, no candidate violates the numeric-token rule, `requiresUserApproval` is true and every `validated` is false.
4. THE Eval_Dataset suite SHALL assert that the unknown-edge case yields a rejected candidate with reason `UNKNOWN_REFERENCE` and no repaired ID.
5. THE Eval_Dataset suite SHALL name its test IDs with the prefix `recorded-model::` and print `MODEL MODE: RECORDED (not a live model)` in its summary.
6. WHERE `SIMTJ_LIVE_AGENT_TESTS=1` and a deployed Environment is configured, THE live test SHALL run the same cases against the deployed Planning_API and record measured end-to-end latency, attempts and token usage per case in its output. (Environment-dependent: requires a deployed Environment and live Bedrock access.)
7. WHERE `SIMTJ_LIVE_AGENT_TESTS` is unset, THE live test SHALL be reported as skipped with reason `live environment not configured`, not as passed. (Environment-dependent: governs reporting of the live test only.)
8. WHEN the Recorded_Model computes the hash of a model request, THE Recorded_Model SHALL first replace every Volatile_Id in the system prompt, tool specs and messages with its Stable_Placeholder.
9. FOR ALL generated pairs of model requests that differ only in the values of their Volatile_Ids, with the same pattern of equal and distinct values, THE Recorded_Model SHALL compute equal request hashes, and FOR ALL generated pairs that differ in any other character, THE Recorded_Model SHALL compute different request hashes (property test with `hypothesis`, at least 100 cases).

### Requirement 14: Response locale (REQ-AI-PLANNING-AGENT-14, P0)

**User Story:** As a planner who works in Spanish or English, I want the proposal text in my language with the same truthfulness checks, so that I can read candidates without translation and no language escapes the guard.

#### Acceptance Criteria

1. IF the planning request `locale` is missing or is not one of the Supported_Locales `es-MX` and `en-US`, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/locale` (Assumptions A-13).
2. WHEN a planning request is admitted, THE Planning_API SHALL store the Planning_Locale on the Planning_Request, and THE Planning_Worker SHALL pass the stored value to the Planning_Agent.
3. THE Planning_Agent SHALL instruct the model to write every candidate `rationale`, `assumptions` and `risks` entry in the Planning_Locale, while operation fields, IDs and enum values stay unchanged.
4. IF a candidate's `rationale`, `assumptions` or `risks` text contains a phrase from either the `en-US` or the `es-MX` part of the Causal_Wording_List, matched case-insensitively on whole words after Unicode NFC normalization, THEN THE Output_Guard SHALL reject the candidate with reason `CAUSAL_WORDING`, whatever the Planning_Locale.
5. THE Output_Guard SHALL apply the Numeric_Token rule of Requirement 3 criterion 7 to candidate text in both Supported_Locales with the same parsing and the same set of allowed values.
6. THE Proposal_Artifact SHALL record `locale` equal to the Planning_Locale of the Planning_Request.
7. WHEN the Planning_Worker sets a Planning_Request to `FAILED`, THE Planning_Worker SHALL store the Error_Envelope `message` in the Planning_Locale, with the `es-MX` text "El asistente de planeación no devolvió una propuesta válida. Intenta de nuevo o edita manualmente." for the message of Requirement 6 criterion 4.
8. THE Eval_Dataset SHALL contain each goal case of Requirement 13 criterion 1 in both Supported_Locales, plus one `es-MX` and one `en-US` case whose recorded model output contains a Causal_Wording_List phrase, and THE Eval_Dataset suite SHALL assert that every kept candidate carries the Synthetic_Demand_Assumption of its locale and that each causal-wording case yields a rejected candidate with reason `CAUSAL_WORDING`.
9. THE Planning_Worker SHALL load the Causal_Wording_List from the shared cross-language fixture in `packages/contracts/fixtures/`, and a test SHALL fail if the loaded list differs from that fixture (Assumptions A-14).

### Requirement 15: Role-based access to planning endpoints (REQ-AI-PLANNING-AGENT-15, P0)

**User Story:** As a security reviewer, I want every planning endpoint tested against the permission matrix for every role, so that only Admin and Scenario Admin members can request or read proposals, and nobody learns that a hidden project exists (D-06).

#### Acceptance Criteria

1. FOR ALL combinations of Caller_Role in {Admin, Scenario Admin, Scenario Runner, 3D Player}, project membership in {member, non-member} and endpoint in the Planning_Endpoints, THE Planning_API SHALL return HTTP 404 `NOT_FOUND` when the project is not a Visible_Project, HTTP 403 `FORBIDDEN` when the project is a Visible_Project and the Permission_Matrix denies `proposal.request` to the Caller_Role, and the allowed response otherwise, verified by a model-based property test that uses the Permission_Matrix from `packages/contracts` as the model.
2. FOR ALL denied combinations of criterion 1, THE property test SHALL assert that the Projects_Table, the Artifact_Bucket, the rate-limit counter and the Planning_Worker invocation count are unchanged.
3. FOR ALL combinations of criterion 1 that yield 404, THE property test SHALL assert that the response status, code, message and field set equal those returned for a `projectId` that does not exist.
4. WHEN a token without a `cognito:groups` claim or with a value outside the four Role values reaches the Planning_API, THE Planning_API SHALL return HTTP 403 with code `FORBIDDEN` and write nothing.
5. WHEN a request carries a role value in a header, query string or body field, THE Planning_API SHALL decide access from the token Caller_Role alone, verified by a test in which a Scenario Runner token with a body or header claiming Admin receives HTTP 403.
6. WHEN the integration test removes a Scenario Admin's Project_Membership while that user's Planning_Request is `QUEUED`, THE Planning_Tools calls for that request SHALL receive HTTP 404 from the SimTJ read APIs and return a tool error with no data.
7. THE Approval_Endpoint contract test SHALL cover every Caller_Role and membership combination against a stub that implements REQ-GEOSPATIAL-PERSISTENCE-23, asserting 404 for a non-Visible_Project, 403 for a Caller_Role without `proposal.approve` and an approval call otherwise.

### Requirement 16: Approval merges the candidate onto the source version (REQ-AI-PLANNING-AGENT-16, P0)

**User Story:** As a planner, I want an approved candidate added on top of the edits already saved in the source scenario version, so that approving an AI suggestion keeps my earlier changes and replaces only the ones the candidate changes again (G1).

#### Acceptance Criteria

1. WHEN the Approval_Endpoint approves a candidate, THE Approval_Endpoint SHALL build the new scenario version patch set from the Merged_Operations of that candidate and the proposal's `sourceScenarioVersionId` (consumed interface REQ-GEOSPATIAL-PERSISTENCE-23 as amended for G1).
2. WHEN a candidate operation and a source operation share an Operation_Target_Key, THE Approval_Endpoint SHALL keep the candidate operation and drop the source operation from the Merged_Operations.
3. THE Approval_Endpoint SHALL run the Patch_Set_Validator on the Merged_Operations, and IF the Validation_Result has `valid` false, THEN THE Approval_Endpoint SHALL return HTTP 400 with code `VALIDATION_ERROR` under Requirement 4 criterion 6 and create no scenario version.
4. THE Approval_Endpoint SHALL compute the Merged_Operations only with the `mergeCandidateOperations` function from `packages/contracts`, so that the review UI preview and the stored scenario version use one merge rule.
5. THE Proposal_Artifact SHALL keep the candidate operations as the model produced them under Requirement 4 criterion 3, and THE Planning_Worker SHALL perform no merge.
6. WHEN the Approval_Endpoint contract test of Requirement 15 criterion 7 approves a candidate against a source scenario version with at least one operation on a target the candidate also changes and at least one operation on a target the candidate does not change, THE test SHALL assert that the stub received the Merged_Operations, with the candidate operation in place of the shared-target source operation and the other source operation unchanged.

## Assumptions and open decisions

- **A-01 (resolved):** Confirmed by user: P0; G5 and roadmap Week 4 require it. Every requirement in this spec is P0. Requirement 13 criteria 6 and 7 (live-model test) are environment-dependent and run only where a deployed Environment is configured.
- **A-02:** The Planning_API and Planning_Worker are Python Lambdas under `services/agents/planning/`, because `services/api/**` is owned by `geo-agent`. Moving them to `services/api` would need a `geo-agent` task instead.
- **A-03 (resolved):** The Approval_Endpoint is a TypeScript Lambda in `services/api`, owned by `geospatial-persistence` (`geo-agent`) as REQ-GEOSPATIAL-PERSISTENCE-23, and it enforces `proposal.approve` in a Visible_Project. Requirements 4.5 to 4.6 and 5.4 to 5.6 and 5.10 are its interface contract, verified here by a contract test against a stub (Requirement 15 criterion 7) and end to end by `integrated-e2e`.
- **A-04 (resolved):** REQ-GEOSPATIAL-PERSISTENCE-23 criteria 6 and 10 make the Version_Service accept `createdBy.kind` `AI_APPROVED` only from the Approval_Endpoint, with `userId` equal to the Caller_Subject.
- **A-05 (resolved):** The proposal review UI is owned by `2d-editor` (`map-editor-agent`) under `apps/web/src/features/editor/`. It previews a candidate as a non-persisted Working_Patch_Set, calls the Approval_Endpoint, and hides or disables request and approve controls for roles without `proposal.request` or `proposal.approve`. It is never the enforcement point.
- **A-06:** The `PlanningProposal` candidate Contract has no `risks`, Expected_Direction or `locale` field, and no planning request body or Planning_Request_Status Contract exists. `contracts-agent` must add `risks`, `expectedDirection`, `locale` on the proposal, the request Contract with a required `locale` enum of the Supported_Locales, the status enum and `MAX_PLANNING_NOTE_LENGTH` before this spec's implementation.
- **A-07:** `MAX_PLANNING_NOTE_LENGTH` defaults to 500. The note is not persisted or logged, so it cannot be audited later.
- **A-08:** The Planning_Worker passes the caller's Cognito access token to the runtime as an inbound bearer, and the Planning_Tools forward it to the SimTJ read APIs, so tool reads are bounded by the same Caller_Role, Permission and Visible_Project checks as the user (D-06). The read endpoints for network summary, signal programs and transit routes are not yet specified in `geospatial-persistence` and must be requested from `geo-agent`; they require `project.view`, which every role holding `proposal.request` also holds.
- **A-09:** The truncated error enum is assumed to include `INTERNAL_ERROR`. An AI-specific code such as `AI_OUTPUT_INVALID` may be clearer; decide in the contracts PR.
- **A-10:** Limits `TOOL_MAX_RESPONSE_BYTES`, `MAX_TOOL_CALLS`, `MAX_TOTAL_TOKENS`, `AGENT_ATTEMPT_TIMEOUT_SECONDS` and `PLANNING_REQUEST_TIMEOUT_SECONDS` are starting hypotheses. Replace them with measured values from the live test.
- **A-11:** `maxAiRequestsPerUserPerDay` counts planning requests only. Whether evaluation requests share the same counter is open.
- **A-12:** Status is delivered by polling `GET`, not MQTT, because `realtime-mqtt` scopes topics to runs.
- **A-13:** `locale` is required with no server default, because the web client always knows its active Locale (`web-shell-auth` A-10). If a default is preferred, it would be `es-MX`, the Web_Shell default. Confirm.
- **A-14:** The Causal_Wording_List must equal the `scenario-comparison` Banned_Wording_List, but that list lives in `apps/web`, which Python cannot import. Proposed: `contracts-agent` publishes it as a cross-language fixture in `packages/contracts/fixtures/` that both sides test against.
- **A-15:** Any member whose Caller_Role holds `proposal.request` can read every Planning_Request of the project, not only the ones they admitted (Requirement 5 criterion 9), because `createdBy` grants nothing under D-06. Confirm.
- **A-16:** The rate limit stays per Caller_Subject per UTC day and does not vary by Caller_Role. Admin and Scenario Admin share the same `maxAiRequestsPerUserPerDay`.
- **A-17 (resolved):** Confirmed by user: the Planning_Agent model is Anthropic Claude Sonnet, the latest version available on Amazon Bedrock in the deployment region, pinned by exact model ID in the CDK context key `bedrockModelArns` at build time. Changing the model is a CDK context change, not a code change (Requirement 8 criterion 4).
- **A-18 Amended after design (2026-10-31): scenario identity (PA-2).** Requirement 1 criteria 1 and 10 add a required `scenarioId`, because version IDs such as `v000001` repeat per scenario (D-05) and `sourceScenarioVersionId` alone names no version. Criterion 4 now also returns `NOT_FOUND` for a missing scenario or a version absent from that scenario, and criterion 5 checks that the scenario belongs to `areaId` with path `/scenarioId`. The Planning_Request item stores `scenarioId`. `contracts-agent` adds the required `scenarioId` to `CreatePlanningRequest`.
- **A-19 Amended after design (2026-10-31): synthetic assumption form (PA-9).** Requirement 3 criterion 5 fixes the entry as `"<locale text> (<demandRevisionId>)"`, and criterion 7 exempts the digits of `demandRevisionId` inside that exact entry from the Numeric_Token rule, because the server defines the text and the ID is not a quantity. Without the exemption, criteria 5 and 7 contradict each other for any `demandRevisionId` that contains a digit.
- **A-20 Amended after design (2026-10-31): note echo guard (PA-18).** Requirement 10 criterion 7 removes a candidate whose text copies a 24-character window of the Planning_Note, with reason `NOTE_ECHO`, so that criterion 5 holds when the model repeats the note. Notes shorter than 24 characters are not checked, because ordinary words would match.
- **A-21 Amended after design (2026-10-31): approval merge (G1).** New Requirement 16 makes an approved candidate a new scenario version whose patch set is the source version operations merged with the candidate operations through `mergeCandidateOperations` (`data-contracts` Requirement 25), with a candidate operation replacing the source operation on the same Operation_Target_Key, and `validatePatchSet` run on the merged set. Requirement 4 criterion 5 now validates the Merged_Operations. The merge is implemented by the Approval_Endpoint in `geospatial-persistence` (REQ-GEOSPATIAL-PERSISTENCE-23); this spec states it as a consumed interface and tests it against the stub.
- **A-22 Amended after design (2026-10-31): stable recorded-model hashes (G7).** Requirement 13 criteria 8 and 9 make the Recorded_Model replace run, comparison, report, request, proposal and correlation IDs with Stable_Placeholders before hashing a request, so recordings stay valid when a test execution generates new IDs. A prompt, tool spec or other content change still changes the hash and forces re-recording.

## Risks

- **R-01:** Model latency (ADR-007) may exceed the 120 s attempt timeout on Zona Río sized context, causing frequent `FAILED` requests. Mitigation: measure in the live test before tuning limits.
- **R-02:** The numeric-token rule may reject useful candidates that mention street names with numbers. Mitigation: track `candidateCountRejected` by reason and revisit the rule with evidence.
- **R-03:** Forwarding the user's access token to the runtime widens where the token travels. Mitigation: never log it and keep its lifetime short; a scoped service token is the alternative.
- **R-04:** The Approval_Endpoint (`geospatial-persistence`) and the review UI (`2d-editor`) are now owned, but G5 still depends on both landing; a delay in either leaves G5 unreachable even when this spec is complete.
- **R-05:** Recorded_Model tests can pass while the live model regresses. Mitigation: the live test is reported separately and never counted as a CI pass.
- **R-06:** Whole-word matching of "causa" rejects ordinary Spanish noun use such as "la causa del retraso", and the model may write Spanish less often in the required locale than in English. Mitigation: track `candidateCountRejected` by reason `CAUSAL_WORDING` per locale in the live test and tune the prompt with evidence.
- **R-07:** A role change takes effect only when the forwarded token is refreshed (up to 1 hour, `docs/ACCESS_CONTROL.md`), so a Planning_Request admitted just before a role downgrade still runs its tool reads under the old Caller_Role. Membership is read from Project_Membership on every call, so a removed member's tool reads fail with 404 at once.
