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
- **Helper_Chat**: The AI Helper chat ("Spín", DC-49), served by `POST /projects/{projectId}/ai/helper/chat` and the helper flow under `services/agents/planning/src/simtj_planning_agent/helper/`. It is the same product agent runtime as the Planning_Agent, not a third agent. Requirement 17 is the first Helper slice that can propose an edit.
- **Proposal_Draft**: The internal `proposeScenarioEdit` UI action the Planning_Agent returns to the Helper_API in a Helper_Chat reply: one candidate's operations, `rationale`, `assumptions` and `risks`, with no IDs the server assigns. Never sent to a browser.
- **Helper_Proposal**: A `PlanningProposal` with `origin` `HELPER_CHAT` and exactly one candidate, persisted by the Helper_Proposal_Persister behind the Proposal_Pointer `PROPOSAL#<proposalId>`. It is a proposal, not a scenario version.
- **Helper_Proposal_Persister**: The `services/api` domain code (owner `geo-agent`) that turns a Proposal_Draft into a Helper_Proposal: reference check, Patch_Set_Validator run on the Merged_Operations, artifact write, pointer write. It runs in the Helper_API Lambda, never in the product agent.
- **Review_Action**: The public `reviewScenarioProposal` UI action of `HelperChatResponse`: the persisted `proposalId` and `candidateId`, the candidate content and the fixed truthfulness flags.
- **Proposal_Card**: The Spín chat component (`apps/web/src/shared/helper/`) that renders one Review_Action with Accept, Reject and Show on map controls.
- **Helper_Proposal_Port**: The interface a Feature_Module registers on the HelperBridge so the shell can preview, accept and reject a Helper_Proposal without importing the feature. Registered by the editor.
- **Decision_Record**: The DynamoDB item `PROPOSAL#<proposalId>` / `DECISION#<candidateId>` holding `REJECTED` or `ACCEPTED`, the deciding `userSub` and `decidedAt`. Metadata only.
- **Computed_Change**: The per-operation `{ opId, field, before, after, delta }` list and any cycle total that the `propose_scenario_edit` tool computes from network data and the operation, and returns to the model as a tool result. These numbers describe the configuration change, never a metric.

- **Helper_Section**: The closed `section` value of `HelperChatContext` (`HELPER_SECTIONS`) that names the page the user is on: `OVERVIEW`, `EDITOR_2D`, `SIMULATE_REPLAY`, `SIMULATE_LIVE`, `COMPARE`, `RUNS`, `MEMBERS`, `OTHER`. Derived by the Web_Shell from the route.
- **Helper_Session**: One chat of one user in one project, identified by the client `sessionId`. UI copy says "chat". Not an authentication session.
- **Session_Record**: The Projects_Table item `HELPERSESSION#<ownerKey>` / `SESSION#<sessionId>` that holds a Helper_Session's metadata only (context IDs, counts, timestamps, `expiresAt`). No message text.
- **Turn_Record**: The Projects_Table item `HELPERSESSION#<ownerKey>` / `TURN#<sessionId>#<turnNumber>` that holds one turn's references: `turnKey`, `memoryEventId`, citations, proposal pointer or failure key. No message text.
- **Turn_Event**: The AgentCore Memory event, written by the Planning_Agent, that holds the sanitized user text and final reply text of one turn, in a sibling Memory session of the Helper_Session.
- **Owner_Key**: `<projectId>#<32 hex of sha256("helper-session\n" + projectId + "\n" + sub)>`, derived server-side from the verified token.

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

### Requirement 17: AI Helper proposes scenario edits that the user accepts or rejects in chat (REQ-AI-PLANNING-AGENT-17, P0)

**User Story:** As a Scenario Admin, I want to ask Spín in plain language to change a street direction, a signal timing or a transit route, stop or headway, and accept or reject the concrete proposal inside the chat, so that I get a new scenario version through the same human approval and mechanical validation as any other AI suggestion, without Spín ever writing it.

#### Acceptance Criteria

**A. Proposing from a conversation**

1. WHEN a Helper_Chat request carries `scenarioId`, `scenarioVersionId`, `networkRevisionId` and `areaId` and the caller's Caller_Role holds `proposal.request`, THE Planning_Agent SHALL expose the tool `propose_scenario_edit` in addition to the Helper tools of DC-49 and DC-53.
2. IF the caller's Caller_Role does not hold `proposal.request`, THEN THE Planning_Agent SHALL NOT expose `propose_scenario_edit`, and THE Planning_Agent SHALL answer an edit request with a reply that names the missing permission and offers no card.
3. IF the request lacks any of the four scope fields of criterion 1, THEN THE Planning_Agent SHALL answer an edit request with a reply that asks the user to open a scenario in the editor, and SHALL return no Proposal_Draft.
4. THE `propose_scenario_edit` tool SHALL accept only operations of the existing `OperationSchema` union (`SET_EDGE_DIRECTION`, `REVERSE_DIRECTION`, `SET_SIGNAL_PHASE`, `UPSERT_TRANSIT_ROUTE`, `REMOVE_TRANSIT_ROUTE`), between 1 and `MAX_HELPER_PROPOSAL_OPERATIONS` (20) of them, and SHALL return a stable rejection code with the offending `opId` and feature IDs for any other input, without repairing it.
5. THE Planning_Agent SHALL return at most one Proposal_Draft per Helper_Chat turn, as a `proposeScenarioEdit` entry in `uiActions`, and SHALL never write to DynamoDB, S3 or any SimTJ write endpoint (Requirement 12 applies unchanged).
6. WHEN the tool call succeeds, THE Planning_Agent SHALL run the Output_Guard checks of Requirements 3, 4 and 14 on the draft: schema, references against the Network_Id_Index of `networkRevisionId`, the numeric rule of Requirement 3 as extended by criteria 20 to 23, Causal_Wording_List, the Synthetic_Demand_Assumption and the NOTE_ECHO check against the user message.
7. IF any reference does not resolve in `networkRevisionId`, THEN THE Planning_Agent SHALL return no draft and the reply SHALL name the unresolved edge, junction, signal or route IDs (Requirement 4 criterion 3 applies).
8. THE Planning_Agent SHALL set no expected numeric improvement, and a Proposal_Draft MAY carry `expectedDirection` only as a direction (DC-33).

**B. Persistence and separation (Helper_API, `geo-agent`)**

9. WHEN the Helper_API receives a reply with a `proposeScenarioEdit` entry, THE Helper_Proposal_Persister SHALL check the caller's `proposal.approve` permission, that the request's `scenarioVersionId` is the scenario's current head, and that the draft's operations pass `checkPatchSetReferences` and the Patch_Set_Validator on the Merged_Operations of the draft and the source version.
10. IF every check of criterion 9 passes, THEN THE Helper_Proposal_Persister SHALL write the Proposal_Artifact first (`aiResultKey`, never overwriting), then the Proposal_Pointer by conditional write, with `validated: true`, `requiresUserApproval: true`, `origin: "HELPER_CHAT"` and server-set `proposalId`, `candidateId`, `correlationId` and `createdAt`.
11. THE Helper_API SHALL replace the `proposeScenarioEdit` entry with exactly one `reviewScenarioProposal` entry built from the stored artifact, and SHALL reject a reply from the product agent that already contains `reviewScenarioProposal` (`INVALID_RESPONSE`).
12. THE Helper_Proposal_Persister SHALL derive `proposalId` and `candidateId` from `projectId`, the caller's sub, `sessionId` and the request `idempotencyKey`, so that a retried turn returns the stored Helper_Proposal and never writes a second one.
13. IF a check of criterion 9 fails, THEN THE Helper_API SHALL persist nothing, SHALL drop the entry, and SHALL replace the reply with a fixed localized message for `PROPOSAL_NOT_ALLOWED`, `PROPOSAL_STALE` or `PROPOSAL_INVALID`, naming the affected feature IDs for `PROPOSAL_INVALID`. The message SHALL NOT claim that a proposal exists.
14. THE Helper_Proposal artifact and pointer SHALL hold no user message text, no prompt and no model reasoning (Requirement 10 criterion 7 applies).

**C. The proposal card in the chat**

15. WHEN a reply carries a Review_Action, THE Proposal_Card SHALL show, in this order: what changes in plain terms per operation (for example "Reverse direction of road segment <id>", "Set green phase of the signal at intersection <id> from 35 s to 100 s", "Set headway of route <id> to 10 min"), the rationale, the assumptions including the Synthetic_Demand_Assumption, the risks if any, and the fixed notice "Not simulated. No predicted results." in the active locale.
16. THE Proposal_Card SHALL show "before" values only when they come from a Computed_Change, and SHALL show no travel time, delay, throughput, stop count, percentage or other metric for the candidate.
17. THE Proposal_Card SHALL label the content "AI-suggested" and SHALL offer the controls Show on map, Accept and Reject, each reachable by keyboard in that order.
18. THE Review_Action SHALL carry the literal flags `requiresUserApproval: true`, `validated: true` and `simulated: false`, and the Proposal_Card SHALL read them from the response, not infer them.
19. THE Proposal_Card state SHALL be one of `PROPOSED`, `STALE`, `NOT_ALLOWED`, `NO_EDITOR`, `ACCEPTING`, `ACCEPTED`, `REJECTING`, `REJECTED` or `FAILED`, and a terminal state SHALL replace the Accept and Reject controls with the outcome text.

**D. Numeric grounding in a proposal turn**

20. THE numeric guard of the Helper_Chat SHALL treat a Numeric_Token in the reply or in Proposal_Draft text as grounded only when it equals (a) a number in the user message or map context, (b) a number in a tool result of the turn, (c) a numeric parameter or an ID digit run of an operation of the draft, or (d) a `before`, `after`, `delta` or total of the draft's Computed_Change.
21. THE `propose_scenario_edit` tool SHALL compute every Computed_Change number itself from the network data it read and the operations it received, and SHALL return them as a tool result, so that the model quotes them and does not calculate them.
22. THE numeric guard SHALL keep rejecting any other Numeric_Token, including a number placed next to a D-02 metric name, any percentage and any predicted change.
23. IF numbers remain ungrounded after the existing single repair turn, THEN THE Planning_Agent SHALL return no draft and the existing `UNGROUNDED_NUMBER` safe reply with `uiActions` empty (Requirement 12 and DC-49 apply), and SHALL log `failureCategory` `UNGROUNDED_NUMBER` with the number of offending tokens and no token text.
24. WHEN a user states a quantity in other units ("2 minutes", "1 min 40"), THE Planning_Agent SHALL accept the converted operation parameter as grounded under criterion 20(c) and SHALL state the converted value in the card.

**E. Preview on the map**

25. WHEN the user activates Show on map, or a Review_Action arrives while the editor is mounted, THE editor SHALL preview the candidate operations through the same preview function as the Proposal_Review_Panel (Requirement 5 criterion 2), as a layer separate from the saved network, without changing the editor session's saved or unsaved state.
26. WHEN the Proposal_Card reaches a terminal state or is closed, THE editor SHALL remove the preview.
27. IF no Helper_Proposal_Port is registered (the user is not on the editor page), THEN THE Proposal_Card SHALL enter `NO_EDITOR`, SHALL disable Accept and Reject, and SHALL name the editor as the place to continue.

**F. Accept**

28. WHEN the user activates Accept and the Proposal_Card state is `PROPOSED`, THE Proposal_Card SHALL call `port.accept(card)` and SHALL NOT call any API itself.
29. WHEN the editor session holds unsaved local changes, THE editor SHALL ask for confirmation before accepting, as the Proposal_Review_Panel does (Requirement 5 criterion 6), and SHALL return `CANCELLED` without any request if the user declines.
30. THE editor SHALL accept by calling the existing Approval_Endpoint with `{ expectedHeadVersionId }` equal to the head version it displays, and an `Idempotency-Key` derived from `proposalId`, `candidateId` and `expectedHeadVersionId`. It SHALL send no operations.
31. THE Approval_Endpoint SHALL, for a Helper_Proposal only, return `VERSION_CONFLICT` when `expectedHeadVersionId` differs from the proposal's `sourceScenarioVersionId`, so that a Helper_Proposal is accepted only on the version it was made for.
32. WHEN the Approval_Endpoint returns 201, THE new `ScenarioVersion` SHALL have `createdBy.kind` `AI_APPROVED` with the caller's `userId`, `proposalId` and `candidateId`, and its patch set SHALL be the Merged_Operations of Requirement 16.
33. THE Proposal_Card SHALL then show `ACCEPTED`, the new `versionId` and a link that opens that version in the editor, and SHALL repeat "Not simulated. Run the simulation to see results.". THE editor SHALL load the new version as the displayed head.
34. THE Approval_Endpoint SHALL, after a successful write, record `ACCEPTED` in the Decision_Record of a Helper_Proposal, and SHALL return `PROPOSAL_DECIDED` (409) for a Helper_Proposal candidate whose Decision_Record is `REJECTED`.

**G. Reject**

35. WHEN the user activates Reject and the state is `PROPOSED` or `STALE`, THE Proposal_Card SHALL call `port.reject(card)`, and THE editor SHALL call the new reject endpoint `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject` with an `Idempotency-Key` derived from `proposalId` and `candidateId`.
36. THE reject endpoint SHALL require `proposal.approve`, SHALL write the Decision_Record `REJECTED` by conditional write, SHALL create no scenario version and SHALL change no scenario, version, run or proposal artifact.
37. WHEN the Decision_Record already holds `REJECTED` for the same caller, THE reject endpoint SHALL return the same 200 body. WHEN it holds `ACCEPTED`, THE reject endpoint SHALL return `PROPOSAL_DECIDED`.
38. WHEN the reject response is 200, THE editor SHALL remove the preview and THE Proposal_Card SHALL show `REJECTED` and offer no further action.

**H. Stale base and conflicts**

39. WHEN the editor's displayed head version differs from the card's `sourceScenarioVersionId`, THE Proposal_Card SHALL show `STALE`, SHALL disable Accept, and SHALL say that the scenario changed since the proposal. Reject SHALL stay available.
40. IF the Approval_Endpoint returns `VERSION_CONFLICT`, THEN THE Proposal_Card SHALL show `STALE` and THE editor SHALL reload the head version without applying the candidate.
41. IF the Approval_Endpoint returns `NETWORK_REVISION_MISMATCH`, THEN THE Proposal_Card SHALL show a terminal `FAILED` state that says the network was rebuilt and that the proposal cannot be used.
42. IF the Approval_Endpoint returns `VALIDATION_ERROR` or `UNKNOWN_REFERENCE`, THEN THE Proposal_Card SHALL show the plain-language field errors, SHALL create no version and SHALL offer no retry of the same request.
43. IF the Approval_Endpoint returns `RATE_LIMITED`, `SERVICE_UNAVAILABLE` or a network error, THEN THE Proposal_Card SHALL show `FAILED` with a retry that reuses the same `Idempotency-Key`. A retry after a lost 201 SHALL return the same version.

**I. Permissions**

44. THE Proposal_Card SHALL enable Accept and Reject only when the editor's availability for `proposal.approve` is true, that is for Admin and Scenario Admin (`docs/ACCESS_CONTROL.md`).
45. WHEN a Scenario Runner or 3D Player chats with Spín, THE Helper_Chat SHALL answer edit requests without a card (criterion 2), and any Review_Action that reaches such a caller SHALL render as `NOT_ALLOWED` with no controls.
46. THE Approval_Endpoint and the reject endpoint SHALL re-check `proposal.approve` and project membership on every call, whatever the card showed.

**J. Accessibility and i18n**

47. THE Proposal_Card SHALL be a labeled region (`role="group"` with an accessible name) whose state changes are announced in a polite live region, with visible focus on every control, no information carried by color alone, and focus moved to the outcome text after Accept or Reject.
48. THE Proposal_Card SHALL be operable by keyboard alone for Show on map, Accept (including the unsaved-changes confirmation dialog, which traps and returns focus) and Reject, and SHALL pass the automated accessibility check used for the Spín dock.
49. EVERY string the Proposal_Card, the editor adapter and the Helper_API fixed messages show SHALL exist in the `en-US` and `es-MX` catalogs with identical key sets, and the card SHALL use "road segment" and "intersection" in place of edge and junction (`glossary.md`).
50. THE `rationale`, `assumptions` and `risks` of a Helper_Proposal SHALL be written in the request `locale`.

**K. Failure states and observability**

51. IF the Planning_Agent runtime, a tool or the model fails, THEN THE Helper_Chat SHALL return the existing coded error and THE Proposal_Card SHALL NOT appear. No partial proposal SHALL be shown (Requirement 6 applies).
52. IF the Helper_API cannot write the artifact or the pointer, THEN THE Helper_API SHALL return the reply without a card, replaced by the `PROPOSAL_UNAVAILABLE` message, and SHALL clean up a stranded artifact it wrote (Requirement 10 criterion 3 applies).
53. THE Helper_API, the editor adapter and the Planning_Agent SHALL log only `requestId`, `correlationId`, `projectId`, `proposalId`, `candidateId`, `scenarioVersionId`, durations and a failure category (Requirement 7), and the correlation ID SHALL be the same across the chat, the persistence and the later approval.
54. THE accepted-proposal count and the rejected-proposal count SHALL be countable from the Decision_Records without reading any prompt.

**L. Compatibility and scope**

55. THE Helper_Chat behavior of DC-49 and DC-53 (read-only answers, `highlightTransitRoutes`, memory) SHALL be unchanged for a request that makes no edit request, and a client that predates `reviewScenarioProposal` SHALL still parse every other reply field. An older client SHALL reject an unknown action `type` as DC-49 specifies, so the release SHALL ship the schema change before the agent change.
56. THE feature SHALL NOT change the Planning_API, Planning_Worker or Proposal_Review_Panel flows of Requirements 1 to 16, and SHALL NOT create a scenario version by any route other than the Approval_Endpoint (Requirement 5 criterion 5, REQ-GEOSPATIAL-PERSISTENCE-23 criterion 10).
57. Out of scope: running a simulation from chat, predicting or estimating the effect of a proposal, demand and zone edits, proposing more than one candidate per turn, editing a proposal in chat, accepting from the playback page, persisting chat history, and a cross-session list of Helper_Proposals.
**M. Daily AI limit and known limitations (decided 2026-11-28)**
58. THE Helper_API SHALL count exactly one unit against `maxAiRequestsPerUserPerDay` for each Helper_Chat turn that results in a newly persisted Helper_Proposal, and for no other turn. A turn that returns text only, is refused (`PROPOSAL_NOT_ALLOWED`, `PROPOSAL_STALE`, `PROPOSAL_INVALID`), fails, or is a replay of an already persisted `idempotencyKey` SHALL count nothing, and so SHALL every Approval_Endpoint and reject call.
59. THE Helper_Proposal_Persister SHALL use the same counter item as Requirement 9 (`AIRATE#<sub>` / `DAY#<yyyy-mm-dd>` in UTC, keyed by Caller_Subject only), SHALL read the limit from the Limits_Parameters, and SHALL write the Proposal_Pointer and increment the counter in one DynamoDB transaction after the Proposal_Artifact is written, so that the pointer exists exactly when the unit was counted.
60. IF the transaction of criterion 59 is cancelled because the counter would exceed `maxAiRequestsPerUserPerDay`, THEN THE Helper_API SHALL persist no pointer, SHALL delete the artifact it wrote, SHALL drop the `proposeScenarioEdit` entry, and SHALL replace the reply with the fixed localized message for the new failure code `PROPOSAL_RATE_LIMITED` (HTTP 200, no card), which says the daily AI limit is reached and that Spín still answers questions. It SHALL log `failureCategory` `RATE_LIMITED`.
61. IF the Limits_Parameters read fails, THEN THE Helper_API SHALL persist nothing and SHALL replace the reply with the `PROPOSAL_UNAVAILABLE` message (fail closed, as Requirement 9 criterion 4).
62. THE planning requests of Requirement 9 and the Helper proposals of criterion 58 SHALL share one daily counter, so that an exhausted counter blocks both. Evaluation requests stay outside it (A-11).
63. KNOWN LIMITATION (accepted 2026-11-28): the Helper chat history is not stored, so a Proposal_Card is lost when the page reloads or the dock closes. The stored Helper_Proposal stays, unreferenced and harmless, because it cannot become a scenario version without the Approval_Endpoint. The unit counted by criterion 58 is not refunded.
64. THE Proposal_Card SHALL show a fixed notice in the active locale that the card is not saved and that reloading the page removes it, and THE Helper_Chat limitations SHALL include the same fact.
65. THE `MAX_HELPER_TOOL_CALLS` constant of the Helper_Chat SHALL be 8 (decided 2026-11-28, from 6), and the measured turn latency with a proposal SHALL be recorded in task 16.6 before the number is treated as settled.

### Requirement 18: Spín knows where the user is, and chats are kept per user, project and context for 30 days (REQ-AI-PLANNING-AGENT-18, P0)
**User Story:** As a project member, I want Spín to know which page, scenario, version and run I am looking at, and to keep my past chats so I can find them again by scenario and page and continue them, so that "what's happening?" on a running simulation gets a real answer, and a page reload does not erase the conversation, while nobody else (an Admin included) can read what I asked.

Evidence for this requirement (2026-11-30): on the live run page (run `RUNNING`, 54 % on screen) the user asked "what's happening?" and Spín answered "No scenario is currently open in the editor…". The reply came from a prompt that infers the page from IDs. History is lost on reload because `sessionId` is a random value created per page load (Requirement 17 criterion 63).

Decided by the product owner on 2026-11-30:
- Spín always knows where the user is: the section, and the scenario, version and run in view.
- Chats are retrievable per project, scenario and context, and the user moves between them inside that context.
- A chat is private to the user who wrote it. No other member, an Admin included, can see its content.
- A chat is kept 30 days, equal to the AgentCore event expiry.
- Opening Spín in a context ALWAYS starts a new chat. An earlier chat is opened from a list. An earlier chat can be continued.

#### Acceptance Criteria

**A. Location context (`section`)**
1. THE `HelperChatContext` SHALL carry an optional `section` of the closed set `HELPER_SECTIONS` = `OVERVIEW`, `EDITOR_2D`, `SIMULATE_REPLAY`, `SIMULATE_LIVE`, `COMPARE`, `RUNS`, `MEMBERS`, `OTHER`. THE field is optional only so that a client that predates it still parses; every request from the Web_Shell SHALL carry it.
2. THE Web_Shell SHALL derive `section` from the matched route with one pure function (`helperSectionForRoute`), not from each feature page, using the table in `design.md`. A project route that is not in the table SHALL map to `OTHER`. A page outside a project does not mount Spín.
3. THE `HelperChatRequest` SHALL be rejected with `VALIDATION_ERROR` and `INVARIANT_VIOLATED` when `section` is `SIMULATE_REPLAY` or `SIMULATE_LIVE` and `runId` is absent (path `/runId`), or when `context.playback.mode` disagrees with the section (`LIVE` only with `SIMULATE_LIVE`, `REPLAY` only with `SIMULATE_REPLAY`; path `/context/playback/mode`).
4. EACH page SHALL register the IDs listed for its section in `design.md` and no others: `EDITOR_2D` the area, scenario, version, network revision, selection, tool and focus; `SIMULATE_REPLAY` the same plus the run and the REPLAY playback state; `SIMULATE_LIVE` the area, network revision, scenario, version and run plus the LIVE playback state once a sample has arrived; `RUNS` and `COMPARE` the scenario when the page is scoped to one; `OVERVIEW` and `MEMBERS` none.
5. THE Planning_Agent SHALL build one `LOCATION` block per Helper_Chat turn from the validated `section` and IDs only, never from message text, and SHALL localize the section name in the request `locale`.
6. WHEN `scenarioId` is present in the request, THE Helper_Chat reply SHALL NOT say that no scenario is open. WHEN the section has no scenario by design (`OVERVIEW`, `RUNS` unscoped, `MEMBERS`, `OTHER`), THE reply SHALL name the section the user is in and MAY say that no scenario is selected on that page. WHEN `section` is absent, THE Planning_Agent SHALL fall back to the page inference of DC-52 and SHALL say that it cannot tell which page the user is on when that inference has no signal.
7. WHEN `section` is `SIMULATE_LIVE`, THE Planning_Agent SHALL take the run status from the `list_runs` tool result for `runId` and never from the context. IF the tool result and the context disagree (the tool says `SUCCEEDED`, `FAILED` or `CANCELLED`, the context says `LIVE`), THE reply SHALL report the tool result.
8. WHEN the run status is `RUNNING` or earlier in the run lifecycle, THE reply SHALL state progress as simulated time, "simulated time X of Y seconds", from `context.playback.simTimeSeconds` and `durationSeconds`, attributed to what the user's screen shows. THE reply SHALL NOT state a percentage that it computed, and SHALL NOT repeat a percentage that no tool result or user message contains.
9. WHEN the run status is not `SUCCEEDED`, THE reply SHALL give no metric value and SHALL say that results exist only after the run succeeds. WHEN it is `FAILED`, THE reply SHALL give the `failureCategory` of `list_runs` and no cause that no tool returned.
10. THE reply about a run SHALL say "simulated" and, where it mentions demand or traffic volume, "synthetic demand" (`product.md` truthfulness rules 1, 2 and 7). Playback `LIVE` SHALL NOT be described as observed traffic.
11. THE answers of `OVERVIEW`, `RUNS`, `COMPARE`, `MEMBERS` and `OTHER` SHALL stay within the existing read-only tools. Spín SHALL NOT read the member list, roles or any other user's data (`docs/ACCESS_CONTROL.md`), and SHALL NOT compare runs or compute deltas (the refusals of DC-49 and DC-52 apply unchanged).

**B. Session record (metadata only)**
12. THE client SHALL create a new random `sessionId` every time the Spín panel opens, and SHALL NOT reuse the `sessionId` of an earlier opening or of a page load. Opening Spín and closing it without sending a message SHALL create no record anywhere.
13. THE Helper_API SHALL store one Session_Record per chat in the Projects_Table, and one Turn_Record per completed turn, with the keys and attributes in `design.md`. THE records SHALL hold no message text, no reply text, no title and no preview: only IDs, enumerations, counts, locale and timestamps, plus the compact citation references of criterion 29.
14. THE owner key of a record SHALL be derived by the Helper_API from the verified caller `sub` and the path `projectId`. THE client SHALL NOT supply it, and no request field SHALL select another owner.
15. NO route SHALL return, list, delete or count another user's Session_Record or Turn_Record, and no Admin route or permission SHALL exist for them. A `sessionId` that is unknown, expired, deleted or another user's SHALL give the same `NOT_FOUND` on history and `deleted: false` on delete, so that existence is not disclosed.
16. THE Helper_API SHALL write the records only after the agent turn succeeded, in one `TransactWriteItems` that updates the Session_Record and puts the Turn_Record. A failed turn SHALL write nothing. IF the write fails after a successful turn, THEN THE Helper_API SHALL still return the reply, SHALL log `helper_session.write_failed` with a failure category, and SHALL NOT retry in the request path more than once.
17. THE write SHALL be idempotent per `(sessionId, idempotencyKey)`: replaying the same key SHALL leave `turnCount` and the Turn_Record unchanged.
18. THE Session_Record `expiresAt` SHALL be `lastActivityAt` plus `HELPER_SESSION_RETENTION_DAYS` (30) days, each Turn_Record `expiresAt` SHALL be its `createdAt` plus the same days, and the constant SHALL equal `HELPER_MEMORY_EVENT_EXPIRY_DAYS` of the Agents_Stack (a test fails if they differ). Reads SHALL treat an item whose `expiresAt` is in the past as absent, because DynamoDB TTL deletion can lag.
19. A chat SHALL hold at most `MAX_HELPER_SESSION_TURNS` (100) turns. A turn that would exceed it SHALL be rejected with `VALIDATION_ERROR` and `INVARIANT_VIOLATED` at `/sessionId`, and the client SHALL disable the composer for that chat and offer a new chat.
20. A user SHALL have at most `MAX_HELPER_SESSIONS_PER_USER_PROJECT` (100) live Session_Records per project. WHEN a new chat would exceed the limit, THE Helper_API SHALL delete the chat with the oldest `lastActivityAt` by the procedure of criterion 40, and the sessions view SHALL state the limit in plain words.
21. THE `HelperChatRequest` SHALL accept an optional `resume: true`. WHEN `resume` is `true` and no live Session_Record exists for the caller, THE Helper_API SHALL return `NOT_FOUND` and SHALL NOT create a record. WHEN `resume` is absent and a record exists for the `sessionId`, THE turn SHALL continue that chat. A new chat is a request without `resume` and with a fresh `sessionId`.
22. A chat MAY be continued from any section and scenario of the same project (context drift). THE `startedContext` of the Session_Record SHALL never change, and THE `lastContext` SHALL be replaced by the context of each turn. THE agent SHALL be told the current location on every turn (criterion 5), and THE system prompt SHALL say that earlier messages of the chat may have been written elsewhere.
23. WHEN a project is deleted, THE project deletion cascade SHALL remove its Session_Records and Turn_Records, and a test SHALL fail if a project-wide listing of the Projects_Table (the `ProjectItemsPK` index) returns one of them to a reader that is not the Helper_API.

**C. History retrieval**
24. THE Helper_API SHALL read message text only through new planning-runtime operations `helper.session.history` and `helper.session.delete`. THE Helper_API Lambda role SHALL hold no `bedrock-agentcore` Memory action (IR-045 stays: only the planning runtime role uses the Memory), and the Agents_Stack SHALL add no Memory grant.
25. AFTER each successful Helper_Chat turn, THE Planning_Agent SHALL write one Turn_Event to the Memory: a conversational event with the sanitized user text and the sanitized final reply text, in a sibling AgentCore session derived from the `sessionId` by hash, with `extractionMode` `SKIP`, a deterministic `clientToken` and the metadata key `turnKey`. THE sanitizer of the conversation events SHALL apply unchanged, so no email, token, secret or recalled-memory block is stored.
26. THE Planning_Agent SHALL return the `eventId` of the Turn_Event as the optional internal field `turnEventId` of `HelperAgentChatResponse`, and THE Helper_API SHALL store it in the Turn_Record and SHALL strip it from the public reply. IF the Turn_Event write fails, THEN THE turn SHALL still succeed, `turnEventId` SHALL be absent, and the history SHALL show that turn as `TEXT_UNAVAILABLE`.
27. THE AgentCore session ids of a chat (the conversation session and the sibling turn session) SHALL be fixed-length hashes of `(sessionId)`, so a `sessionId` of up to 128 characters never exceeds the AgentCore limit of 100 and a user-chosen id never collides with a sibling session.
28. `GET …/ai/helper/sessions/{sessionId}/history` SHALL return a page of turns, newest page first, each turn in chronological order inside the page, with at most `MAX_HELPER_HISTORY_PAGE` (20) turns, an opaque `nextCursor` to older turns, and `olderMessagesExpired` that is `true` exactly when the Session_Record `createdAt` is older than the retention days.
29. EACH turn SHALL carry `turnNumber`, `askedAt`, `locale`, the user `text`, the assistant `text`, the stored `citations` (the compact references of the original reply, at most `MAX_HELPER_CITATIONS`) and `disclosure` `AI`. Citations come from the Turn_Record, never from model output at read time.
30. IF the runtime cannot read one event (missing, expired or error), THEN THE turn SHALL be returned with `status` `TEXT_UNAVAILABLE` and no text. IF the runtime operation fails as a whole, THEN THE route SHALL return a coded error and no partial history.
31. A turn whose reply was replaced by a fixed `PROPOSAL_*` message at the time (Requirement 17 criteria 52, 60, 61) SHALL show that fixed message in the turn's locale, rebuilt from the stored failure key and feature IDs, and SHALL NOT show the agent's original text.
32. A turn that produced a Helper_Proposal SHALL carry `proposal` with `state` one of `OPEN`, `ACCEPTED`, `REJECTED`, `STALE`, `UNAVAILABLE`, computed on read from the Proposal_Pointer, the checksum-verified Proposal_Artifact, the Decision_Record and the scenario head version (Property 46). `card` SHALL be present for the first four states and absent for `UNAVAILABLE`. THE card SHALL be the same `reviewScenarioProposal` shape as in a live reply.
33. A re-hydrated card in the state `ACCEPTED`, `REJECTED` or `STALE` SHALL be read-only: no Accept, Reject or preview control. A card in the state `OPEN` SHALL behave exactly as Requirement 17 criteria 25 to 49 define (accept only through the editor Helper_Proposal_Port, `NO_EDITOR` elsewhere), and the server-side checks of Requirement 17 criteria 34 to 38 remain the gate.
34. THE history route SHALL read at most `MAX_HELPER_HISTORY_PAGE` events per call and SHALL not scan a session.

**D. Endpoints and contracts**
35. THE API SHALL add three routes under `helper.use`, project scoped, validated in both directions against the new Contracts: `GET /projects/{projectId}/ai/helper/sessions`, `GET /projects/{projectId}/ai/helper/sessions/{sessionId}/history` and `DELETE /projects/{projectId}/ai/helper/sessions/{sessionId}`. `POST …/ai/helper/chat` changes only as in criteria 1, 21 and 22.
36. THE list route SHALL accept `scenarioId`, `section`, `limit` (1 to `MAX_HELPER_SESSION_PAGE`, default 20) and `cursor`; SHALL filter on the `lastContext`; SHALL order by `lastActivityAt` descending with `sessionId` as tie-break; and SHALL return every live session exactly once across pages.
37. THE list route SHALL read only DynamoDB and SHALL NOT invoke the runtime.
38. A malformed or foreign `cursor`, an unknown query key and an out-of-range `limit` SHALL return `VALIDATION_ERROR` with the offending path.
39. THE contract delta SHALL be a MINOR change: old clients parse every reply, a request without `section` and without `resume` behaves as before (Requirement 17 criterion 55), and the added schemas are strict.
40. `DELETE …/sessions/{sessionId}` SHALL, in this order: mark the Session_Record `deleting` (the chat disappears from list and history at once), invoke `helper.session.delete` to delete the conversation events, the Turn_Events and the `summaries/{sessionId}` long-term records of that chat, then delete the Turn_Records and the Session_Record. It SHALL return `deleted: true`; a repeated call SHALL return `deleted: false`. IF the runtime step fails, THEN THE route SHALL return a coded error, the chat SHALL stay hidden, and a retry SHALL finish the deletion.
41. DELETING a chat SHALL NOT delete the `semantic` and `preference` long-term records, which belong to the user's Helper memory across chats and are managed by the memory routes of DC-49. THE confirmation text SHALL say so.
42. THE history and delete routes SHALL carry the agent-route throttle (1 rps, burst 3, per route); THE list route SHALL carry the default throttle.

**E. Web (Spín panel)**
43. THE Spín panel SHALL offer a "Chats" view reachable from the panel toolbar, with a "New chat" action, a list of the caller's chats of this project grouped by scenario, a filter by section, the chats of the current context first, and an open action for each chat. The list label of a chat SHALL be built in the browser from the section name, the scenario name (the scenario ID when the name is not loaded), `lastActivityAt` and `turnCount`; there SHALL be no title or preview from the server.
44. WHEN the user opens a chat, THE panel SHALL load the newest history page, render the turns (with citations, the `AI` disclosure and re-hydrated proposal cards per criteria 32 and 33), offer "Show earlier messages" while `nextCursor` exists, and send the next message with the opened `sessionId` and `resume: true`.
45. WHEN the user chooses "New chat", or opens the panel, THE panel SHALL start an empty chat with a new `sessionId` (criterion 12).
46. WHEN the opened chat started elsewhere than the current context, THE panel SHALL show a notice naming where the chat started and that Spín now sees the current page (criterion 22).
47. WHEN the user deletes a chat, THE panel SHALL ask for confirmation with the scope of criterion 41, and on success SHALL remove the chat from the list and, when it is the open chat, start a new empty chat.
48. THE Chats view and the history SHALL be fully usable with the keyboard and a screen reader: a list of buttons, a visible focus order, focus moved to the heading of the opened view and back to the toolbar button on close, polite live-region announcements for loading, loaded, empty and failed states, and no pointer-only control.
49. EVERY new string SHALL exist in `en-US` and `es-MX` with key parity, and SHALL not use "intervention", "job" or "variant" (`glossary.md`).
50. THE panel SHALL show truthful states: loading, empty ("No chats in this project yet"), failed with a retry that reuses no stale data, `TEXT_UNAVAILABLE` turns, `UNAVAILABLE` proposals, the retention notice "Messages are kept for 30 days from when they were sent", and the chat-count limit. The notice of Requirement 17 criterion 64 ("the card is not saved") SHALL be removed.
51. WHEN a turn is pending, THE panel SHALL not switch the open chat, and a late reply SHALL never be appended to a different chat than the one that sent it.

**F. Infrastructure**
52. THE Request_Register SHALL carry rows IR-H3 (Helper Lambda DynamoDB access to the session partitions, no Memory), IR-H4 (the three routes) and IR-H5 (the planning runtime role: no new action, since `CreateEvent`, `ListEvents`, `GetEvent`, `DeleteEvent`, `ListSessions`, `ListMemoryRecords` and `DeleteMemoryRecord` are granted by IR-045), and a CDK assertion test SHALL fail if the Helper Lambda role gains any `bedrock-agentcore` action or any DynamoDB action outside the session partitions and the existing helper entries.
53. THE Projects_Table TTL attribute `expiresAt` SHALL be used unchanged (`table-schema.ts`).
54. THE deploy order SHALL be: contracts, then infrastructure routes and IAM, then planning runtime and API together, then web, and an older web SHALL keep working against the new API (criterion 39).

**G. Observability, scope and compatibility**
55. THE Helper_API, the runtime and the web SHALL log only `requestId`, `correlationId`, `projectId`, a hash of `sessionId`, `section`, `turnCount`, durations and a failure category. They SHALL NOT log the caller `sub`, any message or reply text, the opaque cursor or any citation text.
56. THE measured latency of a history call, a delete call and the extra Turn_Event write on a chat turn SHALL be recorded before the numbers are treated as settled (task 23.9); targets are hypotheses until measured.
57. THIS requirement supersedes Requirement 17 criterion 57 (item "persisting chat history"), criteria 63 and 64 and the second sentence of A-27 for chat text and cards. Everything else in Requirement 17 stands, including that accepting a proposal needs the editor.
58. Out of scope: a title, rename or preview of a chat; full-text search across chats; sharing a chat; export; chats across projects; Admin read of any chat; keeping a chat longer than 30 days; a model-written summary of past chats beyond the existing long-term memory; live updates of the list from another browser tab; recovering a deleted chat.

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
- **A-11:** `maxAiRequestsPerUserPerDay` counts planning requests only. Whether evaluation requests share the same counter is open. Helper proposals also use this counter since 2026-11-28 (A-28, Requirement 17 criteria 58 to 62).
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
- **A-23 (Requirement 17, new):** Helper proposals are produced synchronously inside one Helper_Chat turn (API Gateway limit 29 s, `HELPER_AGENT_TIMEOUT_MS` ≤ 28 s) and are persisted by the Helper_API, not by the Planning_Worker. The async Planning_API flow is kept for the "goal" form in the editor. Alternative rejected: starting a planning request from chat and polling, which adds a second round trip, requires a `PlanningGoal` the user never stated, and puts a card in the chat that arrives minutes later.
- **A-24 (Requirement 17, resolved 2026-11-28):** `PlanningProposal` gains optional `origin` (`PLANNING_REQUEST`, default when absent, or `HELPER_CHAT`), and `goal` becomes optional exactly when `origin` is `HELPER_CHAT`. This is a MINOR change, but the TypeScript and Python types of `goal` widen to optional, so every consumer of `proposal.goal` must be audited (editor panel, `PlanningRequestView`). Alternative rejected: filling `goal` with the nearest of the five goals, which would present a guess as the user's stated goal.
- **A-25 (Requirement 17):** The Helper failures with `failureCategory` `UNGROUNDED_NUMBER` seen in production (the user gets the safe reply) for requests such as "increase green time to 100 s" are not yet explained by a measured cause. Working hypothesis: the reply quotes a derived number (a unit conversion, a cycle total, a difference) that is in neither the message nor a tool result. Task 16.1 first reproduces the logged cases with the Recorded_Model and records the offending token classes, and only then is the grounding rule of criteria 20 to 22 considered sufficient.
- **A-26 (Requirement 17, resolved 2026-11-28):** Reject IS recorded server-side. The reject endpoint and the Decision_Record are new API surface owned by `geo-agent`, and criteria 35 to 37 and 54 stand. The UI-only reject fallback is rejected: it would leave no countable decision and no `PROPOSAL_DECIDED` protection against accepting after a reject.
- **A-27 (Requirement 17, resolved 2026-11-28):** Accepting requires the editor page and stays so (`NO_EDITOR`, criterion 27); accepting from the playback page is out of scope. The chat history is not stored, so a card disappears on reload; this is an accepted limitation of this release (criteria 63 and 64). The proposal stays stored and unreferenced.
- **A-28 (Requirement 17, resolved 2026-11-28):** Helper proposals count against `maxAiRequestsPerUserPerDay`. Rule: one unit per chat turn that persists a new Helper_Proposal (criterion 58). Alternative rejected: counting every proposal-tool call, because it charges the user for turns that produce no card, for model retries inside a turn and for refused drafts, and it cannot be tested without model behavior. Enforcement is in `services/api` with the Requirement 9 counter (criteria 59 to 62), in one transaction with the pointer so a failed write is never charged.
- **A-29 (Requirement 17, resolved 2026-11-28):** `MAX_HELPER_TOOL_CALLS` rises from 6 to 8 (criterion 65). The latency effect is measured in task 16.6.
- **Requirement 17 open questions:** none remain after 2026-11-28 (A-24, A-26 to A-29).
- **A-30 (Requirement 18, decided 2026-11-30):** Sessions are private to the user, kept 30 days, always new on open, continuable, listed per project, scenario and section. History text stays in AgentCore Memory, read through the planning runtime (design: "History retrieval", option (a)). Reason: IR-045 keeps the Memory with the planning runtime role only.
- **A-31 (Requirement 18):** No title, rename or preview of a chat in this release. A title from the first message would copy user text into DynamoDB (a second store, outside the sanitizer path) for no stated need; the list label is built in the browser from section, scenario name, time and turn count. A server preview can be added later without changing keys.
- **A-32 (Requirement 18):** "Kept 30 days" is per message. AgentCore expires each event 30 days after it is written, so a chat continued on day 20 loses its first messages on day 30 while its newer ones stay. The Session_Record lives 30 days from the last activity; Turn_Records expire with their events. The UI says "kept 30 days from when they were sent" and the history flags `olderMessagesExpired`.
- **A-33 (Requirement 18):** Run progress has no server-side percentage today: the `Run` record has status, `durationSeconds` and `updatedAt`, and `run.progress` (with `progressPercent`) exists only as an MQTT event. Spín therefore reports simulated time from the playback context, attributed to the user's screen, and never a computed percentage. No new run-read endpoint or `get_run_status` tool is added; `list_runs` already gives the authoritative status. If a server-side percentage is wanted, it is a change to `simulation-lifecycle` and `data-contracts`, not to this spec.
- **A-34 (Requirement 18):** At 100 chats per user and project, creating the next chat deletes the oldest (criterion 20) and the sessions view says so. Alternative rejected: refusing new chats, which would block the main flow. The cap is a Contract_Constant and can change in a MINOR bump.
- **A-35 (Requirement 18):** Operators with direct DynamoDB or AgentCore access can technically read stored chats. "Private" means no product route, role or Admin screen returns them. Access to the Memory and the table is limited by IAM (criterion 52) and is a risk, not a feature (R-08).
- **Requirement 18 open questions:** none block the work. Two defaults to confirm: A-31 (no title or preview) and A-34 (oldest chat evicted at 100).

## Risks

- **R-01:** Model latency (ADR-007) may exceed the 120 s attempt timeout on Zona Río sized context, causing frequent `FAILED` requests. Mitigation: measure in the live test before tuning limits.
- **R-02:** The numeric-token rule may reject useful candidates that mention street names with numbers. Mitigation: track `candidateCountRejected` by reason and revisit the rule with evidence.
- **R-03:** Forwarding the user's access token to the runtime widens where the token travels. Mitigation: never log it and keep its lifetime short; a scoped service token is the alternative.
- **R-04:** The Approval_Endpoint (`geospatial-persistence`) and the review UI (`2d-editor`) are now owned, but G5 still depends on both landing; a delay in either leaves G5 unreachable even when this spec is complete.
- **R-05:** Recorded_Model tests can pass while the live model regresses. Mitigation: the live test is reported separately and never counted as a CI pass.
- **R-06:** Whole-word matching of "causa" rejects ordinary Spanish noun use such as "la causa del retraso", and the model may write Spanish less often in the required locale than in English. Mitigation: track `candidateCountRejected` by reason `CAUSAL_WORDING` per locale in the live test and tune the prompt with evidence.
- **R-07:** A role change takes effect only when the forwarded token is refreshed (up to 1 hour, `docs/ACCESS_CONTROL.md`), so a Planning_Request admitted just before a role downgrade still runs its tool reads under the old Caller_Role. Membership is read from Project_Membership on every call, so a removed member's tool reads fail with 404 at once.
- **R-08:** Stored chats are readable by anyone with IAM access to the Memory or the table. Mitigation: only the planning runtime role has Memory actions (IR-045), the Helper Lambda has no Memory action, the table grant is limited to the `HELPERSESSION#` partitions, and a CDK assertion test enforces both (criterion 52).
- **R-09:** The extra Turn_Event write and the history and delete invocations add runtime calls and AgentCore cost. Mitigation: one event per turn, `extractionMode` `SKIP`, history reads at most 20 events, and the latency and call counts are measured in task 23.9 before the design is treated as settled.
- **R-10:** The existing `MAX_HELPER_SESSION_ID_LENGTH` is 128 but AgentCore allows 100 characters for a session id. Mitigation: criterion 27 hashes every AgentCore session id; no existing chat is read again, because chats were never retrievable.
- **R-11:** A Turn_Record can outlive its Turn_Event (event write failed, or expired first). Mitigation: `TEXT_UNAVAILABLE` per turn (criterion 30), never a dropped turn or invented text.
- **R-12:** The Session_Records carry `ProjectItemsPK`, so a project-wide listing could return them. Mitigation: criterion 23 audit and test; the alternative is to leave `ProjectItemsPK` off and delete chats by TTL only, which loses the cascade.
