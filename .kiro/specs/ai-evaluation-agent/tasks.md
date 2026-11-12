# Implementation Plan: ai-evaluation-agent

> **Owner:** `evaluation-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `evaluation-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`ai-evaluation-agent` delivers `simtj_evaluation_agent`, the Python 3.12 uv member `services/agents/evaluation` (distribution `simtj-evaluation-agent`), as fixed by `design.md`. It contains the Evaluation_API and Evaluation_Worker Lambdas, the Strands Evaluation_Agent on AgentCore Runtime, the Output_Guard and the Recorded_Model Eval_Dataset suite. Tasks run in dependency order. Each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest change (uv member, reuse of the `live` marker, relock) and the package skeleton with the `banned-api` rule for `simtj_planning_agent` and the static checks. Add a prerequisite test that fails while a required `data-contracts` addition (A-02, X-02, X-03, A-17) or shared fixture (X-08) is missing.
2. Build `limits`, `versions`, `logging` and `access`.
3. Build the pure core in this order: request validation and the Evaluation_Key, idempotency, the Insufficient_Data_Check, evidence consistency, the guard context with required limitations, tool shaping, caps and the Tool_Ledger, then the Output_Guard. The guard work covers the overlay, Findings copied from Delta_Entry items, the numeric rule over the Tool_Value_Set, wording, the Fixed_Sentence_Catalog with the Demand_Kind_Sentence, and limitations. The core ends with the retry policy and the status view `effective_view`.
4. Build the item builders with `ProjectItemsPK` and the project not-deleting `ConditionCheck`. Then build the Evaluation_API against in-memory fakes: `POST` with the Comparison_Service call and Evaluation_Key reuse, `GET` with checksum verification, and the Requirement 20 list route over `LIST#` entries. Add the boto3 adapters last.
5. Build the Evaluation_Worker against fakes. It reads evidence as the caller, invokes the runtime, and persists in one transaction with `KEY#`, `LIST#` and the `ConditionCheck`. It covers 7.10 self-cleanup and EA-6 key reuse.
6. Build the agent runtime: Budget_Hook, untrusted blocks, system prompt v1, the three Evaluation_Tools and the AgentCore entrypoint.
7. Build the Recorded_Model with Volatile_Id normalization and the Eval_Dataset over Zona Río comparison fixtures, the live test (skipped by marker) and the G5 evidence test.
8. Add the ARM64 Dockerfile and `build.py`, and close with the gate G5 checkpoint.

**Module checklist.** Every task that adds a module under `services/agents/evaluation/src/simtj_evaluation_agent/` applies these steps. The task text does not repeat them.

- Import shared shapes, constants and helpers from `simtj_contracts`: `parse_contract`, `to_wire`, `load_json`, `canonical_json`, `to_error_envelope`, `ERROR_CODE_TABLE`, `project_items_partition_value`, `check_report_against_comparison`, the Authorize_Function and the Key_Builder functions. Never redeclare a contract shape. Internal models (`WorkerEvent`, `AgentInvocationPayload`, `AgentInvocationResponse`, `EvidenceBundle`, `ToolLedger`, `GuardContext`, `GuardResult`) are strict Pydantic models inside this package only. Wire names stay camelCase (`ai-agents.md`).
- Import nothing from `simtj_planning_agent` and copy no code from `services/agents/planning/**` (13.3, 13.4). Where the design says a module "repeats" or "mirrors" the planning design (the closed-field logger, untrusted blocks, the Recorded_Model, idempotency decisions), write it fresh in this package from `design.md`.
- Build every error response with `to_error_envelope`, so `retryable` comes from `ERROR_CODE_TABLE` and no exception text reaches a client (9.7). Log only through `logging.py`.
- Pure-core modules import nothing from `boto3`, `botocore`, `httpx`, `strands`, `bedrock_agentcore`, `os.environ`, `time` or `datetime.now`. They are `limits`, `versions`, `access`, `items`, `api/admission` (validation), `api/evaluation_key`, `api/idempotency`, `api/view`, `api/report_list` (pure parts), `worker/bundle`, `worker/insufficient`, `worker/consistency`, `worker/context`, `worker/policy`, `tools/specs`, `tools/shaping`, `tools/caps`, `tools/ledger`, `guard/*`, `agent/budget`, `agent/untrusted` and `agent/volatile_ids`. Time and IDs come through `Clock` and `IdSource` ports. The static test of task 1.2 enforces the rule as modules land.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code and path, and a boundary case where one applies. Tests are colocated `test_<module>.py` files.
- Verify: `uv run pytest services/agents/evaluation`, `uv run ruff check .` and `uv run ruff format --check .` exit 0.

**Property tests.** All 37 Correctness Properties are required and never optional (`testing.md`). Each has exactly one Hypothesis test under pytest, in its own file `test_property_<nn>_<slug>.py` beside the module it targets, named `test_property_<n>_<slug>`. Its docstring starts `Feature: ai-evaluation-agent, Property <n>: <title>` and contains `Validates: Requirements X.Y`. The budget of 100 examples and the deterministic CI profile (`derandomize=True`, `database=None`) come only from the repo-scaffold root `conftest.py`. No test uses `@settings`, `max_examples`, `deadline` or a seed of its own. Generators build on the `simtj_contracts` test strategies for `ComparisonResult`, `ResultManifest`, `Run`, `PatchSet` and IDs, bounded by Contract_Constants. Handler-level properties run the real handler against the in-memory fakes and the `httpx.MockTransport` Fixture_Api, and make no AWS, Bedrock or network call. A shrunk counterexample becomes a committed example test once fixed.

**Model modes.** The Recorded_Model suite runs in CI on every `uv run pytest` with no network access to Bedrock. The live test (15.6) is environment-dependent. It carries `@pytest.mark.live` and is skipped with reason `live environment not configured` unless `SIMTJ_LIVE_AGENT_TESTS=1` and the live variables are set. It is never part of CI and never counted as a CI pass (15.7). No task runs it. Re-recording against live Bedrock with `evals/record.py --live` is human-run.

**Path ownership.** `evaluation-agent` edits only `services/agents/evaluation/**`, which `structure.md` assigns to `ai-evaluation-agent`.

- Task 1.1 changes root workspace manifests owned by `infra-agent` (`repo-scaffold`). It is a shared-file task under the serialized-merge rule and needs `infra-agent` coordination before the commit lands.
- Contract additions are made by `contracts-agent` in `packages/contracts`. They come from the design "Contract additions requested" table: the `EvaluationReport` fields (`numericDeltasSource`, `numericDeltasRef`, `comparisonKind`, `goal`, `locale`, `scenarioVersionIds`, `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`, `toolSetVersion`, Finding `outcome`), `CreateEvaluationRequest`, `EvaluationRequestStatus`, `EvaluationRequestAccepted`, `EvaluationRequestView`, `InsufficientRun`, `evaluationReportKey`, `GOAL_METRIC`, `EVALUATION_FAILURE_CATEGORIES`, optional `AI_OUTPUT_INVALID`, the `outcome` comparison in `checkReportAgainstComparison` with its Python port and parity fixture (X-03), the shared banned-wording fixture (X-08) and the `EvaluationRequestView` fixtures under `packages/contracts/fixtures/evaluation/`. This spec never edits them and consumes them after they merge.
- The Report_Panel UI (Requirements 16 and 19) belongs to `comparison-agent` under `scenario-comparison` Requirement 17, in `apps/web/src/features/comparison/report-panel/`. No task here writes web code. This spec supplies the API and the view contracts the panel consumes.
- The Comparison_Service (`services/comparison/**`), run-read (`services/simulation/**`) and version artifact routes (`services/api/**`) are consumed through HTTP only. `fixtures/zona-rio/` belongs to `geo-agent` and is consumed read-only.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. The needs go to `infra-agent` as one batch of IR-016 amendment rows in the Request_Register (`infrastructure/cdk/REQUESTS.md`), filed before task 10 starts, taken from the design "IAM and infrastructure requests" table and cross-spec gap X-01:

- `evaluation-api` grants:
  - DynamoDB `GetItem` with `LeadingKeys` `PROJECT#*`, `COMPARISON#*`, `EVALREQ#*`, `EVALKEY#*` and `IDEMP#*`.
  - `PutItem` with `LeadingKeys` `EVALREQ#*` and `IDEMP#*`; `UpdateItem` with `LeadingKeys` `EVALREQ#*`.
  - `Query` with `LeadingKeys` `EVALKEY#*` for the list route.
  - `ConditionCheckItem` with `LeadingKeys` `PROJECT#*`.
  - S3 `GetObject` on `projects/*/ai/evaluations/*/report.json`.
  - `lambda:InvokeFunction` on `evaluation-worker` and `ssm:GetParameter` on `/simtj/<env>/evaluation/apiBaseUrl`.
- `evaluation-worker` grants:
  - DynamoDB `GetItem` and `UpdateItem` with `LeadingKeys` `EVALREQ#*`; `GetItem` and `PutItem` with `LeadingKeys` `EVALKEY#*`.
  - `ConditionCheckItem` with `LeadingKeys` `PROJECT#*`.
  - S3 `PutObject` and `DeleteObject` on `projects/*/ai/evaluations/*/report.json` only, with no `DeleteObjectVersion`. The delete is the 7.10 self-cleanup.
  - `bedrock-agentcore:InvokeAgentRuntime` on the evaluation runtime ARN and its endpoints, and `ssm:GetParameter` on the base URL.
  - Removal of S3 `GetObject` on `comparison` and narrowing of `PutObject` from `ai` to `report.json`.
  - Timeout 290 s, async retries 0, SQS DLQ.
- Evaluation runtime role (`simtj_<env>_evaluation`): Bedrock invoke on `bedrockModelArns` supplied as `BEDROCK_MODEL_ID`, ECR pull, logs, and `ssm:GetParameter` on the base URL. Remove the runtime data grants (S3 `GetObject` on `comparison` and `runOutputs/*`, DynamoDB `GetItem` on simulations), so the role has no S3 and no DynamoDB permission (13.1).
- The `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token` header allowlist on the evaluation runtime, and the `AGENTCORE_INVOKERS` entry limiting invocation to `evaluation-worker` (1.12).
- Api_Stack: the SSM parameter `/simtj/<env>/evaluation/apiBaseUrl`, and the list route `GET /projects/{projectId}/ai/evaluation-requests` with query `comparisonId` (Requirement 20).
- The environment variable names the handlers read (tasks 10.5 and 11.6).
- The CDK assertion test for 13.1 and 13.2 and the EA-22 `DeleteObject` resource.

A task that depends on a request names it. The code and its tests land against the in-memory fakes regardless, and only the dev wiring waits for the IR.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. Shared root manifests, package skeleton and prerequisites
  - [x] 1.1 Amend the root uv workspace for `services/agents/evaluation` (shared-file task, `infra-agent` coordination)
    - One serialized PR against the root `pyproject.toml` and `uv.lock`. Confirm that `services/agents/evaluation` is in `[tool.uv.workspace] members`, that `simtj-evaluation-agent = { workspace = true }` is in `[tool.uv.sources]` and that `services/agents/evaluation/src` is in pytest `testpaths` (repo-scaffold), adding any that are missing.
    - Reuse the `live` marker under `[tool.pytest.ini_options] markers` if `ai-planning-agent` task 1.1 already added it. Add `"live: needs a deployed Environment and live Bedrock (SIMTJ_LIVE_AGENT_TESTS=1)"` only if it is missing (required by `--strict-markers`). Do not change the Hypothesis profiles in the root `conftest.py`.
    - In the same PR, `services/agents/evaluation/pyproject.toml` (owned by `evaluation-agent`): runtime dependencies `simtj-contracts` (workspace), `strands-agents`, `bedrock-agentcore`, `boto3`, `httpx`, `pydantic` and `python-ulid`, each pinned exactly. No dependency on `simtj-planning-agent`. Run `uv lock` and commit `uv.lock`.
    - The root files are owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/ai-evaluation-agent-<task>`).
    - Verify: `uv sync --locked` and `uv run python -c "import simtj_evaluation_agent, simtj_contracts, strands, bedrock_agentcore"` exit 0.
    - _Requirements: 13.3, 15.2, 15.7_

  - [x] 1.2 Create the package skeleton, the `banned-api` rule and the static checks
    - `src/simtj_evaluation_agent/__init__.py` with `__version__`; empty subpackages `api`, `worker`, `agent`, `tools`, `guard`, `evals` and `testing` (test support, not exported); `README.md` stub stating that reports interpret computed comparisons, compute no numbers, and that demand is synthetic and results are simulated.
    - Member `pyproject.toml`: `[tool.ruff] extend` the root config, select `TID251`, and `[tool.ruff.lint.flake8-tidy-imports.banned-api]` with `simtj_planning_agent` banned and a message naming Requirement 13.3.
    - `test_static.py`, an AST and source scan of `src/` that fails on:
      - any import of `simtj_planning_agent` or any path under `services/agents/planning` (13.3);
      - any string naming the planning runtime or its tools: `_planning`, `planning-api`, `planning-worker`, `get_network_summary`, `get_signal_programs`, `get_transit_routes`, `get_baseline_run_metrics` (13.3, 13.4);
      - the pure-core imports banned by the module checklist, over the modules as they land;
      - a source string containing `anthropic.` or `claude`, case-insensitive (10.4);
      - a region literal matching `[a-z]{2}-[a-z]+-[0-9]` (10.5).
    - _Requirements: 10.4, 10.5, 13.3, 13.4_

  - [x] 1.3 Write the contract prerequisite test
    - `test_contract_prerequisites.py` imports every contract, constant and function this spec needs from `simtj_contracts` and fails naming each missing one with its gap ID:
      - `EvaluationReport` with `numericDeltasSource`, `numericDeltasRef`, `comparisonKind`, `goal`, `locale`, `scenarioVersionIds`, `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`, `toolSetVersion` and Finding `outcome` (A-02, A-17, A-19);
      - `CreateEvaluationRequest`, `EvaluationRequestStatus`, `EvaluationRequestAccepted`, `EvaluationRequestView`, `InsufficientRun`, `EvaluationReportSummary`, `EvaluationReportList`, `MAX_EVALUATION_REPORTS_PAGE` (A-02, A-16);
      - `evaluation_report_key`, `GOAL_METRIC`, `EVALUATION_FAILURE_CATEGORIES` (A-02);
      - `check_report_against_comparison` (the Python port), with a parity fixture case where only `outcome` differs (X-03);
      - `ComparisonResult` (with `comparisonKind`, `provenance`, `disclosures`, `limitations`), `ResultManifest`, `Run`, `RunResultsView`, `PatchSet`, `Operation`, `ErrorEnvelope`, `ERROR_CODE_TABLE`, `to_error_envelope`;
      - `authz.authorize`, `Role`, `Permission`, `PERMISSION_MATRIX` (with `evaluation.request`, `evaluation.view`, `comparison.create`), `AUTHZ_REASON_ERROR_CODE`, `resolve_role`;
      - `project_items_partition_value` and `Project.deleting`;
      - the contract ID patterns for run, comparison, report (`rep-`), request (`req-`), proposal, scenario version, network revision and demand revision IDs (EA-24);
      - `D02_METRICS`, `BETTER_DIRECTION`, `SUPPORTED_LOCALES`, `SYNTHETIC_DEMAND_LIMITATION`, `COMPARISON_KINDS`, `MAX_COMPARISON_RUNS`, `MAX_LIMITATIONS`, `MAX_FINDINGS`, `MAX_NARRATIVE_LENGTH`, `MAX_MISMATCHES`, `MAX_MESSAGE_LENGTH`, `MAX_REQUEST_BODY_BYTES`;
      - the test strategies for `ComparisonResult`, `ResultManifest`, `Run`, `PatchSet` and IDs.
    - It also asserts that `packages/contracts/fixtures/wording/banned-wording.json` (X-08) and the `EvaluationRequestView` fixtures under `packages/contracts/fixtures/evaluation/` (X-02) exist.
    - This test must pass before task 3 starts. Until then it is the only failing test allowed, and it is marked as the known blocker in the PR.
    - _Requirements: 3.2, 3.6, 18.9; design "Contract additions requested", X-02, X-03, X-08_
    - _Status (evaluation-agent): written and run. FAILS BY DESIGN until contracts-agent lands `evaluation_report_key` and `EVALUATION_FAILURE_CATEGORIES` (A-02), Python test strategies (A-02), `packages/contracts/fixtures/wording/banned-wording.json` (X-08). Known blocker for task 8._

- [x] 2. Limits, versions, logging and access
  - [x] 2.1 Implement `limits.py`
    - The constants of design "Limits" (`TOOL_MAX_RESPONSE_BYTES`, `MAX_TOOL_CALLS`, `MAX_TOTAL_TOKENS`, `AGENT_ATTEMPT_TIMEOUT_SECONDS`, `RUNTIME_ATTEMPT_DEADLINE_SECONDS`, `EVALUATION_REQUEST_TIMEOUT_SECONDS`, `MAX_ATTEMPTS`, `MAX_DIFF_OPERATIONS_PER_CANDIDATE`, `EVALUATION_REQUEST_ITEM_MAX_BYTES`, `MAX_GUARD_REASONS_RECORDED`, `POLL_INTERVAL_SECONDS`) with their requirement references, and a module docstring stating that they are hypotheses (A-09) until the live test records measured values.
    - _Requirements: 7.8, 8.5, 8.7, 9.2, 9.6, 10.1, 10.2_

  - [x] 2.2 Implement `versions.py` and `tools/specs.py`
    - `tools/specs.py`: `TOOL_SPECS` as plain dicts for `get_comparison_result`, `get_run_manifests` and `get_patch_set_diff`, each with input schema `{"type": "object", "properties": {}, "additionalProperties": true}`, plus the `SHAPING_VERSION` string constant. No Strands import, so the API zip computes the same value as the runtime image.
    - `versions.py`: pure `compute_prompt_version(prompt_bytes, sentences_bytes)` = `"evaluation-system@1+" + sha256(...)[:12]` and `compute_tool_set_version(specs, shaping_version)` = `sha256(canonical_json(specs) + shaping_version)[:16]`, and `PROMPT_VERSION` and `TOOL_SET_VERSION` computed once from the packaged files through `importlib.resources` (EA-19).
    - Create the packaged data files those constants read: `guard/sentences.json` holding the Fixed_Sentence_Catalog texts exactly as in the requirements glossary (Not_Comparable_Sentence, Synthetic_Sentence, Demand_Kind_Sentence, Recommendation_Prefix, and the trade-off term "trade-off" / "compensación" for `en-US` and `es-MX`), and `agent/prompts/system.v1.md` with only its title line. Task 13.5 writes the prompt body. Tests assert derivation and determinism, never a literal version value.
    - _Requirements: 5.3, 7.7, 18.4; design EA-19_

  - [x] 2.3 Implement `logging.py`
    - `ALLOWED_LOG_FIELDS` and `log_event(event, **fields)` writing one JSON object per line, as in design "Structured logger". Values are limited to IDs matching contract patterns, enum members, integers, and string-keyed maps or tuples of those. An unknown field or a disallowed value raises `UnknownLogField` under tests and is dropped in production. `configure_third_party_loggers()` sets `strands`, `botocore` and `httpx` to `WARNING`, with no OpenTelemetry export (PA-14 pattern).
    - _Requirements: 11.1, 11.2_

  - [x] 2.4 Write unit tests for `logging.py`
    - An unknown field is rejected; a free-text value such as a sentence, a JWT-shaped string or an email-shaped string is rejected; a `toolCallCounts` map of integers and a `guardRejectReasons` tuple of enum members are accepted; third-party loggers are at `WARNING` after configuration.
    - _Requirements: 11.1, 11.2_

  - [x] 2.5 Implement `access.py`
    - `caller_role(claims)` reading only `cognito:groups` through `resolve_role`.
    - `decide_access(role, permission, is_project_member, project_exists) -> AccessOutcome` over `authorize(..., is_run_creator=False)` and `AUTHZ_REASON_ERROR_CODE`. `project_exists` is false for an absent `PROJECT#<p>/META` item or one with `deleting = true` (EA-22).
    - `not_found_envelope(correlation_id)` and `forbidden_envelope(correlation_id)` as the only builders of those bodies. `createdBy` is never a parameter.
    - _Requirements: 1.5, 1.6, 17.1, 17.4, 17.6, 17.7, 17.8_

  - [x] 2.6 Write unit tests for `access.py`
    - A null role and a role outside the four Role values give 403 `FORBIDDEN` (17.6); an Admin on a missing project and on a `deleting` project gives 404; a Scenario Runner member gets 403 for `evaluation.request` and is allowed `evaluation.view` and `comparison.create` (A-12); a Scenario Admin non-member gets 404; two `not_found_envelope` bodies differ only in `correlationId` (17.7).
    - _Requirements: 1.5, 17.2, 17.4, 17.6, 17.7_

- [x] 3. Request validation, Evaluation_Key and idempotency
  - [x] 3.1 Implement `validate_create_request` in `api/admission.py` and `parse_list_query` in `api/report_list.py`
    - `validate_create_request(raw)`: the body size is checked against `MAX_REQUEST_BODY_BYTES` before parsing (413 `PAYLOAD_TOO_LARGE`), then `parse_contract('CreateEvaluationRequest')`. Contract issues map to `VALIDATION_ERROR` with `fieldErrors` at `/comparisonId` (both forms or neither), `/goal`, `/locale` and unknown fields. The admission steps are added in task 10.2.
    - `parse_list_query(query)`: a missing, empty, repeated or malformed `comparisonId` (against `ID_PATTERNS['comparison']`) gives `VALIDATION_ERROR` with one `fieldErrors` entry at `/comparisonId`. The list read is added in task 10.4.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 18.1, 20.4_

  - [x] 3.2 Write property test for request validation
    - **Property 4: Request validation reports the offending path**
    - **Validates: Requirements 1.1, 1.2, 1.3, 18.1, 20.4**

  - [x] 3.3 Implement `api/evaluation_key.py`
    - `evaluation_key(project_id, comparison_id, goal, locale, prompt_version, tool_set_version)` = SHA-256 hex of `canonical_json({projectId, comparisonId, goal, locale, promptVersion, toolSetVersion})`, with `goal` as `null` when absent. `modelId` is not an input (A-08 as stated in the requirements).
    - _Requirements: 7.1, 7.7_

  - [x] 3.4 Implement `api/idempotency.py`
    - `request_hash(route_key, path_params, raw_body)`, `idempotency_key_valid(key)` (16 to 128 characters) and `decide_idempotency(existing, request_hash, now) -> PROCEED | REPLAY | CONFLICT` over the geo record shape `IDEMP#<sub>` / `KEY#<key>` with a 24 h TTL, where an expired record counts as absent. Written from the design, not copied from the planning package.
    - _Requirements: 1.9, 1.10_

  - [x] 3.5 Write unit tests for validation, the Evaluation_Key and idempotency
    - A body exactly at `MAX_REQUEST_BODY_BYTES` parses and one byte over gives 413 with no parse call (1.4); a pair form with 1 and with `MAX_COMPARISON_RUNS` candidate runs is accepted and one more is rejected; `evaluation_key` for a fixed tuple equals a hand-computed SHA-256; keys of length 15, 16, 128 and 129; a record expired by one second counts as absent.
    - _Requirements: 1.1, 1.4, 1.9, 7.1_

- [x] 4. Insufficient data, evidence consistency and guard context
  - [x] 4.1 Implement `worker/bundle.py` and `worker/insufficient.py`
    - `EvidenceBundle` (internal strict model): the `ComparisonResult` and, per run in `provenance` order, the run status, the `/results` outcome (`RunResultsView`, 404, 409, or a manifest checksum failure) and the `metrics.json` bytes or their fetch failure.
    - `InsufficientRun` (from `simtj_contracts`) and the pure `insufficient_data_check(bundle) -> tuple[InsufficientRun, ...]` as in design "Evaluation_Worker":
      - `RUN_NOT_SUCCEEDED` with the status for a non-`SUCCEEDED` run or a 409 (6.2);
      - `MANIFEST_MISSING` for a 404;
      - `MANIFEST_INVALID` for a Contract failure, a run-read checksum failure, or `sha256(metrics bytes)` differing from the manifest (6.3);
      - when `comparable` is true, `METRIC_MISSING` per candidate in `comparisonRunIds` order and missing D-02 metric in D-02 order (6.7).
    - The first matching run reason wins for that run.
    - _Requirements: 6.1, 6.2, 6.3, 6.7_

  - [x] 4.2 Implement `worker/consistency.py`
    - `check_evidence_consistency(bundle) -> EvidenceMismatch | None`: each manifest's `runId`, `scenarioVersionId` and the five Comparability_Fields values must equal the matching `provenance` entry, and the set of manifest run IDs must equal `{baselineRunId} ∪ comparisonRunIds`. It returns the first difference as `{ runId, field }`.
    - `comparison_core_size(c)` = `len(canonical_json({deltas, mismatches}))`, used by the worker for 8.8.
    - _Requirements: 2.2, 8.8, 8.10_

  - [x] 4.3 Implement `guard/limitations.py`
    - `required_limitations(c)`, in this order:
      - the EA-7a entry `f"{SYNTHETIC_DEMAND_LIMITATION} ({ids})"` with the distinct `demandRevisionId` values in `provenance` order joined by `", "` (14.2);
      - the 14.3 seed sentence;
      - the 14.4 network sentence;
      - one 14.5 sentence per `UNROUTABLE_TRIPS_DIFFER` disclosure with the stored counts;
      - each rendered `ComparisonResult.limitations` entry not already present (14.6).
    - `render_comparison_limitation(l, c)`: `SINGLE_SEED` renders to the 14.3 sentence. Integers are written with `str(int)`, and the sentences stay `en-US` in every locale (EA-21, A-14).
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_

  - [x] 4.4 Implement `worker/context.py` and the guard types in `guard/guard.py`
    - `guard/guard.py`: `GuardContext`, `GuardReason` (the 18 reasons of design "Output_Guard"), `GuardDetail` and `GuardResult`. `guard_report` is added in task 6.8.
    - `worker/context.py`:
      - `comparability_notes(c)`: one note per mismatch in order, with the exact 2.3 template;
      - `build_guard_context(item, bundle, config)`: the overlay values, `scenarioVersionIds` from the manifests (5.2), `comparability_notes`, `required_limitations`, the ID set `id_strings` (comparison, run, scenario version, network revision, demand revision and report IDs), `context_values` (numbers in the invocation context), `locale`, and `modelId`, `PROMPT_VERSION` and `TOOL_SET_VERSION`.
    - _Requirements: 2.3, 5.1, 5.2, 5.3, 18.2_

  - [x] 4.5 Write unit tests for the Insufficient_Data_Check, consistency and context
    - One `FAILED` run gives exactly one `RUN_NOT_SUCCEEDED` entry with status `FAILED`; a 409 from `/results` is `RUN_NOT_SUCCEEDED`; a metrics checksum mismatch is `MANIFEST_INVALID`; an incomparable result never yields `METRIC_MISSING`. A `seed` that differs between manifest and `provenance` gives `{ runId, field: 'seed' }`. The seed-mismatch comparison gives the exact 2.3 note text. Two runs sharing one demand revision give one ID in the synthetic entry. An `UNROUTABLE_TRIPS_DIFFER` disclosure gives the exact 14.5 sentence.
    - _Requirements: 2.3, 6.2, 6.3, 8.10, 14.2, 14.5_

- [x] 5. Tool shaping, caps and Tool_Ledger
  - [x] 5.1 Implement `tools/shaping.py`
    - `comparison_payload(c)` returning the stored result unchanged (8.3).
    - `manifest_summary(run, manifest)` with exactly `runId`, `status`, `scenarioVersionId`, the five Comparability_Fields, `routability` and `completedAt` (8.4).
    - `operation_target(op)` and `patch_set_diff(baseline, candidate, limit=MAX_DIFF_OPERATIONS_PER_CANDIDATE)`: the candidate operations whose canonical JSON is absent from the baseline, in candidate order, first `limit` kept, with `truncated` (8.5).
    - Shaping is an allowlist: no names, notes, descriptions or labels. Returned strings pass unchanged (12.4).
    - _Requirements: 8.3, 8.4, 8.5, 12.4_

  - [x] 5.2 Write property test for the patch set diff
    - **Property 24: The patch set diff is the candidate minus the baseline**
    - **Validates: Requirements 8.5**

  - [x] 5.3 Implement `tools/caps.py`
    - `cap_result(value, protected, max_bytes=TOOL_MAX_RESPONSE_BYTES)`: drops from the end of the longest unprotected list until `len(canonical_json(value)) ≤ max_bytes`, and sets `truncated`.
    - `cap_comparison(c)`: protects `deltas` and `mismatches`, trims in the order `demandTotals`, `provenance`, `disclosures`, `limitations`, `labels`, and returns `{ error: { code: 'COMPARISON_TOO_LARGE' } }` when the protected lists alone exceed the cap (8.8).
    - `to_tool_error(outcome)`: 401, 403 and 404 map to `UNAUTHENTICATED`, `FORBIDDEN` and `NOT_FOUND`. Other statuses and timeouts map to `SERVICE_UNAVAILABLE`. No field of the response body is kept (8.6).
    - _Requirements: 8.6, 8.7, 8.8_

  - [x] 5.4 Write property test for tool caps
    - **Property 23: Tool results respect count and byte caps**
    - **Validates: Requirements 8.4, 8.7, 8.8**

  - [x] 5.5 Implement the Numeric_Token parser in `guard/numeric.py`
    - `NUMERIC_TOKEN` exactly as in design "Numeric_Token rule", `numeric_tokens(text) -> list[Decimal]` with maximal matches (a minus sign counts only with no letter, digit or `.` before it), and `mask_ids(text, ids)` replacing each ID occurrence, longest first, with one space. `tool_value_set` and `disallowed_numeric_tokens` are added in task 6.5.
    - _Requirements: 3.7, 18.6_

  - [x] 5.6 Implement `tools/ledger.py`
    - `ToolLedger` recording `{ tool, ok, errorCode?, resultBytes, truncated }` per call. For successful calls it adds every numeric value of the serialized result (JSON numbers and digit runs inside strings, through `numeric_tokens`) to `values`. For `get_run_manifests` it records `manifestDigests: { runId: sha256(canonical_json(summary)) }`. `tool_call_counts()` serves 11.1. Only tool code writes it, and a tool error adds no value.
    - _Requirements: 3.7, 8.10, 11.1_

  - [x] 5.7 Write unit tests for shaping, caps and the ledger
    - A result exactly at 32,768 bytes is not truncated and one byte over is; `deltas` stay whole while `provenance` is trimmed; an identical patch set pair gives an empty diff; an instruction-like `routeId` string is returned unchanged (12.4); `D-02` in a string yields `02`, not `-02`; a 404 tool error adds nothing to `values`.
    - _Requirements: 8.5, 8.6, 8.7, 12.4_

- [x] 6. Output_Guard
  - [x] 6.1 Implement `guard/overlay.py`
    - `overlay(doc, ctx)` sets from `ctx`, replacing any model value: `schemaVersion`, `reportId`, `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `goal`, `correlationId`, `createdAt`, `comparable`, `comparisonKind`, `numericDeltasSource = 'computed-tool'`, `numericDeltasRef = comparisonId`, `scenarioVersionIds`, `modelId`, `promptVersion`, `toolSetVersion`, `locale` and `comparabilityNotes`.
    - It sets `limitations = required + [x for x in model_limitations if x not in required]`. All other model keys stay, so undeclared fields still fail the strict Contract (5.8).
    - _Requirements: 2.1, 2.3, 3.2, 5.1, 5.2, 5.3, 14.1, 14.6, 14.7, 18.2, 18.9_

  - [x] 6.2 Implement `guard/wording.py`
    - `PREDICTION_WORDING` loaded from the packaged copy of `packages/contracts/fixtures/wording/banned-wording.json`, and `WINNER_WORDING` as constants from the requirements glossary, both keyed by locale.
    - `normalize(text)`: NFC → NFD, drop combining marks, NFC, casefold, collapse whitespace.
    - `find_phrases(text, phrases)`: normalize both sides, phrase spaces match `\s+`, and no letter or digit directly before or after a match.
    - _Requirements: 2.6, 5.6, 18.5_

  - [x] 6.3 Write property test for phrase matching
    - **Property 17: Phrase matching ignores case, accents and Unicode form, and respects word boundaries**
    - **Validates: Requirements 18.5, 2.6, 5.6**

  - [x] 6.4 Implement `guard/sentences.py`
    - `FIXED_SENTENCES: Mapping[Locale, FixedSentences]` loaded from the packaged `guard/sentences.json` of task 2.2, with `FixedSentences(not_comparable, synthetic, recommendation_prefix, demand_kind, trade_off_term)`. `demand_kind` is the Demand_Kind_Sentence of each locale.
    - _Requirements: 2.5, 4.6, 5.4, 5.7, 18.4, 18.10_

  - [x] 6.5 Add the numeric rule to `guard/numeric.py`
    - `tool_value_set(ledger, ctx)` = `ledger.values ∪ ctx.context_values ∪ {abs(v) for v < 0}` (EA-10).
    - `disallowed_numeric_tokens(texts, ledger, ctx)` over the texts after `mask_ids(text, ctx.id_strings)`, comparing as `Decimal`. The rule is the same in both locales.
    - _Requirements: 3.1, 3.7, 18.6_

  - [x] 6.6 Write property test for the Numeric_Token rule
    - **Property 15: The Numeric_Token rule reads formatted numbers back and ignores IDs**
    - **Validates: Requirements 3.7, 18.6**

  - [x] 6.7 Implement `guard/findings.py`
    - Builds `index = {(candidateRunId, metric): delta_entry}` from `ComparisonResult.deltas` and applies these checks:
      - `DUPLICATE_FINDING` for two Findings with one key;
      - `FINDING_NOT_IN_COMPARISON` for a key not in `index` (3.4);
      - `REPORT_COMPARISON_MISMATCH` with the first differing finding, when `baseline`, `candidate`, `delta`, `unit` or `outcome` is not exactly the Delta_Entry value (3.3);
      - `EVIDENCE_RUN_IDS_MISMATCH` when `evidenceRunIds ≠ [baselineRunId, candidateRunId]` (3.5);
      - `check_report_against_comparison` mapped to the same reasons, asserting `COMPARISON_ID` and `COMPARABLE` cannot occur after the overlay (3.6);
      - `REGRESSION_OMITTED` with the first missing key and `IMPROVEMENT_OMITTED` (4.1, 4.2, 4.3);
      - `REGRESSION_NOT_NAMED` when the narrative lacks a REGRESSED metric's D-02 identifier (4.4, EA-9);
      - `TRADE_OFF_MISSING` when the comparison has both IMPROVED and REGRESSED entries and the narrative lacks the Report_Locale trade-off term (4.6).
    - `order_findings(findings, c)` sorts by `comparisonRunIds` position, then `D02_METRICS` position, ignoring outcome (4.5). No value is edited.
    - _Requirements: 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [x] 6.8 Implement `guard_report` in `guard/guard.py`
    - `guard_report(raw_output, ctx, ledger) -> GuardResult` with steps 1 to 7 of design "Output_Guard". Steps 1 to 3 stop at the first failure; steps 4 to 7 collect every reason, de-duplicated in fixed order.
      1. `NOT_JSON`.
      2. Overlay.
      3. `parse_contract('EvaluationReport')`, any issue giving `SCHEMA`.
      4. For an incomparable comparison: `FINDINGS_ON_INCOMPARABLE`, a missing Not_Comparable_Sentence as `FIXED_SENTENCE_MISSING`, and `WINNER_CLAIM_ON_INCOMPARABLE` for a Winner_Wording_List phrase from either locale.
      5. The Findings checks for a comparable comparison.
      6. Report-wide checks:
         - the Synthetic_Sentence, the Recommendation_Prefix and, for `DEMAND`, the Demand_Kind_Sentence, each from the Report_Locale entry only (`FIXED_SENTENCE_MISSING`);
         - `CAVEATS_MISSING`;
         - `GOAL_METRIC_NOT_NAMED`;
         - `PREDICTIVE_CLAIM` for a Prediction_Wording_List phrase from either locale;
         - `UNSOURCED_NUMBER`;
         - `LIMITATIONS_EDITED`.
         The scanned texts are `narrative`, each `caveats` entry, `recommendation` and model-added limitations (EA-11).
      7. Order the Findings.
    - The guard never edits model text or a model number, and rejects instead of repairing (EA-18).
    - _Requirements: 2.4, 2.5, 2.6, 3.7, 5.4, 5.5, 5.6, 5.7, 5.8, 14.7, 18.4, 18.5, 18.10_

  - [x] 6.9 Write property test for server-owned fields
    - **Property 9: Server-owned report fields always come from the context**
    - **Validates: Requirements 2.1, 2.2, 3.2, 5.1, 5.2, 5.3, 18.2, 18.9**

  - [x] 6.10 Write property test for incomparable comparisons
    - **Property 10: Incomparable comparisons are disclosed, never ranked**
    - **Validates: Requirements 2.7, 2.3, 2.4, 2.5, 2.6**

  - [x] 6.11 Write property test for altered Findings and unsourced numbers
    - **Property 11: Altered Findings and unsourced numbers are rejected**
    - **Validates: Requirements 3.8, 3.1, 3.3, 3.4, 3.5, 3.6, 3.7**

  - [x] 6.12 Write property test for exact copies
    - **Property 12: Exact copies are accepted unchanged**
    - **Validates: Requirements 3.9**

  - [x] 6.13 Write property test for regressions
    - **Property 13: Regressions are never omitted**
    - **Validates: Requirements 4.7, 4.1, 4.3, 4.4**

  - [x] 6.14 Write property test for improvements, ordering and trade-offs
    - **Property 14: Improvements are listed, order ignores outcome, and trade-offs are named**
    - **Validates: Requirements 4.2, 4.5, 4.6**

  - [x] 6.15 Write property test for fixed sentences and wording in both locales
    - **Property 16: Fixed sentences follow the Report_Locale, and wording lists apply in both locales**
    - **Validates: Requirements 18.7, 18.4, 18.10, 5.4, 5.6, 5.7**

  - [x] 6.16 Write property test for the goal metric and caveats
    - **Property 18: The recommendation names the goal metric, and caveats are required**
    - **Validates: Requirements 5.4, 5.5**

  - [x] 6.17 Write property test for undeclared fields
    - **Property 19: Undeclared fields never reach storage**
    - **Validates: Requirements 5.8**

  - [x] 6.18 Write property test for required limitations
    - **Property 21: Required limitations are present, exact and first**
    - **Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7**

  - [x] 6.19 Write unit tests for the Output_Guard
    - The incomparable seed-mismatch case; "la causa del retraso" gives `PREDICTIVE_CLAIM` and "reducirán" passes, which documents R-05; every catalog sentence passes both wording lists; the packaged prediction list contains every glossary Prediction_Wording_List phrase and equals the repository fixture; an `es-MX` report carrying the `en-US` Synthetic_Sentence gives `FIXED_SENTENCE_MISSING`; a `DEMAND` report without the Demand_Kind_Sentence gives `FIXED_SENTENCE_MISSING`; `−12.4` in the ledger allows "12.4" in the narrative (EA-10); a model limitation containing an unsourced number gives `UNSOURCED_NUMBER` (EA-11); `NOT_JSON` for prose-wrapped output.
    - _Requirements: 2.5, 3.7, 5.6, 14.7, 18.4, 18.5, 18.10_

- [x] 7. Retry policy and status view
  - [x] 7.1 Implement `worker/policy.py`
    - `AttemptOutcome` and `next_step(history) -> Retry | Persist | Fail`, allowing at most `MAX_ATTEMPTS` (EA-14), persisting on the first accepted output, never retrying `EVIDENCE_MISMATCH`, `COMPARISON_TOO_LARGE` or `VERSION_SKEW`.
    - The category → code map: `SERVICE_UNAVAILABLE` (retryable) for `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `EVIDENCE_UNAVAILABLE`, `PERSIST_FAILED` and `REQUEST_TIMEOUT`; `INTERNAL_ERROR` (or `AI_OUTPUT_INVALID` if contracts adds it, A-06) for `OUTPUT_REJECTED`, `TOOL_LIMIT`, `TOKEN_LIMIT`, `EVIDENCE_MISMATCH`, `COMPARISON_TOO_LARGE` and `VERSION_SKEW`.
    - `failure_envelope(category, correlation_id)` with the fixed 9.4 message in `en-US` (EA-21).
    - _Requirements: 8.8, 8.10, 9.2, 9.3, 9.4, 10.3_

  - [x] 7.2 Implement `effective_view` in `api/view.py`
    - `ViewDecision(status, failure, read_artifact, persist_failed)`. `read_artifact` is true only for `SUCCEEDED`. A `QUEUED` or `RUNNING` item older than `EVALUATION_REQUEST_TIMEOUT_SECONDS` is reported `FAILED` / `SERVICE_UNAVAILABLE` with `persist_failed` true (EA-15).
    - `to_view(item, decision, report=None)` builds an `EvaluationRequestView`: `report` only for `SUCCEEDED`; `failure` only for `FAILED`; `insufficientRuns`, `suggestedAction: 'RERUN'` and the fixed 6.6 message only for `INSUFFICIENT_DATA`; no finding, narrative or model text otherwise. The `GET` path is added in task 10.3.
    - _Requirements: 6.6, 7.4, 9.5, 9.6, 9.7_

  - [x] 7.3 Write unit tests for policy and view
    - `TOOL_LIMIT` then an accepted `OUTPUT` persists; two `THROTTLED` fail with `SERVICE_UNAVAILABLE` and `retryable` true; `OUTPUT_REJECTED` twice fails with `INTERNAL_ERROR` and `retryable` false; `effective_view` at 299, 300 and 301 s for `RUNNING` and `QUEUED`; an `INSUFFICIENT_DATA` view carries the exact 6.6 message and no report.
    - _Requirements: 6.6, 9.2, 9.4, 9.6_

- [ ] 8. Checkpoint: pure core
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Items and in-memory fakes
  - [ ] 9.1 Implement the in-memory fakes in `testing/fakes.py`
    - `InMemoryEvaluationStore`: `GetItem`, conditional `PutItem` and `UpdateItem`, `Query` with `begins_with(SK, …)`, ascending order and `Limit`, `TransactWriteItems` all-or-nothing with per-entry cancellation reasons including `ConditionCheck`, TTL where an expired record counts as absent, and `snapshot()`.
    - `InMemoryArtifacts`: `If-None-Match: *`, `delete` with a write and delete log, byte tampering, and failure injection per key.
    - `FakeComparisonClient` (scripted responses, recorded headers and bodies), `RecordingWorkerInvoker` (failure injection), `FakeClock` (millisecond ISO timestamps) and `SeqIdSource` (`req-`, `rep-` and UUID patterns).
    - Seed helpers for Project `META` (with optional `deleting`), `MEMBER#` and `COMPARISON#<id>/META` pointers using Zona Río fixture IDs, read-only.
    - _Requirements: 1.11, 17.9, 20.9; design "Correctness Properties"_

  - [ ] 9.2 Implement the item builders in `items.py` and the list keys in `api/report_list.py`
    - `items.py`, as in design "Data Models", EA-2, EA-13 and EA-22:
      - `evaluation_request_item`, `evaluation_key_item` and `report_list_entry_item`, each setting `ProjectItemsPK = project_items_partition_value(projectId)`;
      - `idempotency_record_item`, which does not set it;
      - `project_not_deleting_check(project_id)` with `attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)`;
      - `strip_key_attributes` and `item_size_bytes(item)` under DynamoDB size rules.
    - No prompt, model text, report content or token is an attribute.
    - `api/report_list.py`: `list_entry_sort_key(created_at, request_id)` = `'LIST#' + f'{9_999_999_999_999 - epoch_millis(created_at):013d}' + '#' + request_id`, and `to_summary(entry)` returning exactly `requestId`, `reportId`, `goal`, `locale` and `createdAt` (20.3).
    - The builders are pure. The boto3 classes are added in task 10.16.
    - _Requirements: 1.11, 7.3, 7.8, 17.8, 20.1, 20.3; design EA-22_

  - [ ] 9.3 Write property test for the Evaluation_Request item size
    - **Property 32: The Evaluation_Request item stays under 16 KB**
    - **Validates: Requirements 7.8**

  - [ ] 9.4 Write unit tests for the item builders
    - The Evaluation_Request, Evaluation_Key and Report_List_Entry builders set `ProjectItemsPK` and the Idempotency_Record builder does not (EA-22); a generated `requestId` matches the `req-` pattern (EA-24); two entries with the same `createdAt` millisecond sort by `requestId` ascending, and a later `createdAt` sorts first (20.1); `to_summary` drops `createdBy`, `resultS3Key` and `projectId`.
    - _Requirements: 17.8, 20.1, 20.3_

- [ ] 10. Evaluation_API
  - [ ] 10.1 Implement `api/comparison_client.py`
    - The `ComparisonClient` port and `HttpComparisonClient` (httpx, 10 s, no retries). `create(projectId, baselineRunId, comparisonRunIds)` calls `POST /comparisons` with the caller's `Authorization: Bearer`, the `x-correlation-id` header and no `requireComparable` field (1.7).
    - `map_comparison_response(resp, body) -> Ok(comparisonId) | Insufficient(runIds) | PassThrough(status, envelope) | Unavailable` (EA-5):
      - 200 or 201 gives `Ok`;
      - a 400 whose field errors are all `RUN_NOT_SUCCEEDED` gives `Insufficient`, with each status parsed from `"Run status is <status>."`;
      - any other 400, or a 404, gives `PassThrough` with the same status, code and `fieldErrors`;
      - a 5xx or a timeout gives `Unavailable`.
    - _Requirements: 1.7, 1.8, 6.4, 11.3_

  - [ ] 10.2 Implement the admission steps in `api/admission.py`
    - `admit(...)` runs steps 4 to 12 of design "`POST` admission order":
      - `Idempotency-Key` presence and length (400 at the header path);
      - `validate_create_request`;
      - `decide_access(role, 'comparison.create', …)` for the pair form before any Comparison_Service call (17.3);
      - `decide_idempotency` (`REPLAY` returns the stored body, `CONFLICT` returns 409);
      - comparison resolution through the pair-form `ComparisonClient` call or the `COMPARISON#<id>/META` pointer check (shared 404 for a missing pointer or one of another project);
      - `evaluation_key` with `PROMPT_VERSION` and `TOOL_SET_VERSION`, then the `EVALKEY#<cmp>/KEY#<key>` read. A claimed key returns 200 `{ requestId: holder.requestId, status: 'SUCCEEDED', correlationId }`, stores that body in the Idempotency_Record and invokes nothing (7.1).
    - One `TransactWriteItems` with the `QUEUED` Evaluation_Request put (`attribute_not_exists(PK)`, `createdBy = sub`, `locale`, `evaluationKey`, `correlationId`, `attempt = 0`, `ProjectItemsPK`), the `COMPLETED` Idempotency_Record and the project not-deleting `ConditionCheck`. On cancellation, an idempotency entry triggers a re-read (`REPLAY` or `CONFLICT`), the project check returns the shared 404, and anything else returns 503.
    - The 6.4 path writes the same transaction with `INSUFFICIENT_DATA`, `comparisonId: null` and `insufficientRuns`, returns 202 and invokes no worker.
    - Then `worker.invoke_async({ requestId, projectId, accessToken })`. On failure it runs `QUEUED → FAILED` / `SERVICE_UNAVAILABLE` and still returns 202.
    - _Requirements: 1.5, 1.7, 1.8, 1.9, 1.10, 1.11, 6.4, 7.1, 17.3, 17.8, 18.2; design EA-5, EA-22_

  - [ ] 10.3 Add the `GET` path to `api/view.py`
    - `read_request(store, artifacts, project_id, request_id, now)`:
      - `GetItem EVALREQ#<requestId>`, with the shared 404 for a missing item or one of another project;
      - `effective_view`, with `persist_failed` written as a conditional `QUEUED|RUNNING → FAILED` update;
      - for `SUCCEEDED` only: read `resultS3Key`, compare the SHA-256 with `resultChecksum`, run `parse_contract('EvaluationReport')`, and on any mismatch or parse failure return 500 `INTERNAL_ERROR` with no content.
    - Any role holding `evaluation.view` in a Visible_Project reads any request of that project.
    - _Requirements: 6.6, 7.4, 7.5, 7.6, 9.5, 9.6, 17.4, 17.5_

  - [ ] 10.4 Implement the list route in `api/report_list.py`
    - `list_reports(store, project_id, comparison_id)` runs the steps of design "Report list" after the access check:
      - `parse_list_query`;
      - the `COMPARISON#<id>/META` pointer check (shared 404 for a missing pointer or one of another project);
      - one `Query` on `PK = EVALKEY#<comparisonId>` with `begins_with(SK, 'LIST#')`, ascending, `Limit = MAX_EVALUATION_REPORTS_PAGE`;
      - a defensive drop of entries of another project;
      - `to_summary`;
      - `parse_contract('EvaluationReportList')` before returning, with a failure giving 500 `INTERNAL_ERROR` and no items.
    - An empty result is `{ items: [] }`. No Report_Artifact is read.
    - Request: IR-016 amendment (list route, `Query` on `EVALKEY#*`).
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.7, 20.8_

  - [ ] 10.5 Implement `api/handler.py`
    - `ApiDeps` and `handle(event, deps)` routing the three Evaluation_API routes. `lambda_handler` builds `ApiDeps` from environment variables (`PROJECTS_TABLE`, `ARTIFACT_BUCKET`, `EVALUATION_WORKER_FUNCTION`, `API_BASE_URL_PARAMETER`); the region is never hardcoded.
    - Steps 1 to 3 of design "`POST` admission order" for every route:
      - `correlationId` from a valid `x-correlation-id` or a new UUID;
      - 413 before parsing for an oversized `POST` body;
      - role from the authorizer claims only, ignoring headers, query and body (1.6);
      - the Project `META` and `MEMBER#` reads;
      - `decide_access` with `evaluation.request` for `POST` and `evaluation.view` for both `GET` routes, before any other read or write (17.1).
    - One API log line per request with `routeKey`, `httpStatus`, `durationMs`, `requestId`, `correlationId`, `projectId` and `callerRole`. Exceptions are caught at the boundary and returned as 500 `INTERNAL_ERROR` with no exception text (9.7).
    - Request: IR-016 amendment (`evaluation-api` grants, environment names).
    - _Requirements: 1.4, 1.6, 1.12, 9.7, 17.1, 17.2, 17.4, 17.5, 17.6, 20.6_

  - [ ] 10.6 Write property test for the permission model
    - **Property 1: Evaluation endpoint access follows the Permission_Matrix**
    - **Validates: Requirements 17.9, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.8, 1.6, 20.6, 20.10**

  - [ ] 10.7 Write property test for denied requests
    - **Property 2: Denied evaluation requests change nothing**
    - **Validates: Requirements 17.2, 17.3, 17.9, 1.5**

  - [ ] 10.8 Write property test for indistinguishable 404 responses
    - **Property 3: A hidden project is indistinguishable from a missing one**
    - **Validates: Requirements 1.5, 17.7, 20.5**

  - [ ] 10.9 Write property test for idempotent admission
    - **Property 5: Admission is idempotent per key**
    - **Validates: Requirements 1.9, 1.10**

  - [ ] 10.10 Write property test for the Evaluation_Key
    - **Property 6: The Evaluation_Key is deterministic and reuses one report**
    - **Validates: Requirements 7.1, 7.7**
    - The `reportId` part persists both requests through the worker of task 11.5 once it lands; until then it asserts on the keys and on the 200 reuse path.

  - [ ] 10.11 Write property test for Comparison_Service outcomes
    - **Property 7: Comparison_Service outcomes map to one admission result**
    - **Validates: Requirements 1.7, 1.8, 6.4**

  - [ ] 10.12 Write property test for the status view
    - **Property 29: No content outside SUCCEEDED, and stale requests fail**
    - **Validates: Requirements 9.5, 9.6, 6.6, 9.7**

  - [ ] 10.13 Write property test for checksum verification on `GET`
    - **Property 31: A checksum or Contract failure returns no content**
    - **Validates: Requirements 7.5, 7.6**

  - [ ] 10.14 Write property test for the report list
    - **Property 36: The report list returns exactly the SUCCEEDED requests of one comparison**
    - **Validates: Requirements 20.9, 20.1, 20.2, 20.3, 20.7, 20.8**
    - Seeds `SUCCEEDED` requests through the item builders of task 9.2 for both the persist and the EA-6 reuse shapes.

  - [ ] 10.15 Write unit tests for the Evaluation_API
    - The 202 body and the stored `QUEUED` item with `locale`, `createdBy` and `ProjectItemsPK` for each body form (1.11, 17.8, 18.2).
    - Access cases:
      - a Scenario Runner token with an Admin header, query string and body field gets 403 on `POST` and 200 on both `GET` routes (17.2, 17.4);
      - a Scenario Runner and a 3D Player both get list summaries (20.1);
      - a project with `deleting = true` gives 404 on each route;
      - a project that flips to `deleting` during the admission transaction gives 404 and leaves no item.
    - Comparison_Service boundary: recorded `scenario-comparison` fixture responses (201, 200, 400 `RUN_NOT_SUCCEEDED`, 400 mixed, 404) are played through `ComparisonClient`. A 400 mixing `RUN_NOT_SUCCEEDED` with another code passes through (EA-5).
    - Failure cases:
      - a list 500 when a stored entry breaks `EvaluationReportList` (20.8);
      - a missing `Idempotency-Key`;
      - a corrupt Evaluation_Request item gives 500;
      - a worker invoke failure returns 202 and the next `GET` shows `FAILED`;
      - a `GET` past 300 s persists `FAILED`, after which a late `RUNNING → SUCCEEDED` condition fails.
    - Record the p95 of 50 admissions against the fakes in the PR; it is not asserted as the 1.11 target.
    - _Requirements: 1.8, 1.11, 6.4, 9.6, 17.2, 17.4, 17.8, 18.2, 20.1, 20.8_

  - [ ] 10.16 Implement the boto3 adapters in `api/store.py` and the base URL loader in `evidence.py`
    - `BotoEvaluationStore` (`get_item`, conditional writes, `query`, and `transact_write` mapping `CancellationReasons` by entry index), `S3ArtifactReader` and `LambdaWorkerInvoker` (`InvocationType='Event'`). Clients are created without a region literal.
    - `evidence.py` gains `load_api_base_url(ssm, parameter_name)`, which reads `/simtj/<env>/evaluation/apiBaseUrl` once per container and caches it (EA-17). `EvidenceReader` is added in task 11.2.
    - Request: IR-016 amendment.
    - _Requirements: 1.11, 7.5, 10.5, 20.1_

  - [ ] 10.17 Write unit tests for the boto3 adapters
    - With `botocore.stub.Stubber` and no network:
      - the exact three-entry admission `TransactWriteItems` including the `META` `ConditionCheck` and the `ProjectItemsPK` attribute;
      - each cancellation reason maps to its outcome;
      - the list `Query` uses `begins_with(SK, 'LIST#')`, `ScanIndexForward=True` and `Limit=50`;
      - the worker invoke uses `Event`;
      - the SSM base URL is read once across two handler calls.
    - _Requirements: 1.11, 20.1, 20.2_

- [ ] 11. Evaluation_Worker
  - [ ] 11.1 Extend the fakes and add the Fixture_Api
    - `testing/fakes.py`:
      - `InMemoryArtifactStore` gains `put_if_absent` and `delete` with a write and delete log;
      - `ScriptedRuntimeInvoker` returns a scripted sequence of `AgentInvocationResponse` values or exceptions and records payloads, headers and session IDs;
      - `CapturingLogger`.
    - `testing/fixture_api.py`: an `httpx.MockTransport` serving these routes:
      - `GET /comparisons/{id}`, `GET /runs/{runId}` and `GET /runs/{runId}/results`, with presigned-style `metrics.json` URLs on the regional S3 host;
      - `GET /projects/{p}/scenarios/{s}/versions/{v}/artifacts/interventions` with a presigned `PatchSet`.
    - Its data comes from Zona Río comparison fixtures under `services/agents/evaluation/evals/fixtures/`, labeled `FIXTURE`, built over the read-only `fixtures/zona-rio/` IDs: one comparable `ComparisonResult` with its runs, manifests, metrics and patch sets. Task 14.6 adds the other cases.
    - The Fixture_Api enforces the Permission_Matrix with a mutable membership table per bearer token, returns 404 for a non-member and for a `deleting` project, and records every request with its headers.
    - _Requirements: 8.6, 8.9, 15.1; design "Eval_Dataset suite"_

  - [ ] 11.2 Implement `EvidenceReader` and `load_evidence` in `evidence.py`
    - `EvidenceReader(base_url, access_token, correlation_id)` uses httpx with a 10 s timeout and no retries. `get_json(path)` adds `Authorization: Bearer` and `x-correlation-id` (8.9, 11.3). `get_presigned(url)` accepts only `https` URLs on the S3 host of `AWS_REGION` (10.5).
    - `load_evidence(reader, comparison_id) -> EvidenceBundle | EvidenceUnavailable` reads the comparison, then per `provenance` run reads `GET /runs/{r}`, `GET /runs/{r}/results` and the presigned `metrics.json`. A 403 or 404 on the comparison, or a 5xx or timeout anywhere, is `EVIDENCE_UNAVAILABLE`.
    - _Requirements: 6.1, 8.9, 10.5, 11.3; design EA-4_

  - [ ] 11.3 Implement `worker/invoke.py`
    - `WorkerEvent`, `AgentInvocationPayload` (strict, exactly the 1.13 fields), `AgentInvocationResponse` and `build_agent_payload(item)` built from the stored item.
    - The `RuntimeInvoker` port and `BotoRuntimeInvoker`:
      - calls `InvokeAgentRuntime` with `session_id = f"{requestId}::attempt-{n}"` and `timeout = min(120, deadline − now − 20 s)`;
      - adds the access token in a botocore `before-sign` handler as `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`, never in the payload (EA-1);
      - classifies throttling, read timeouts and service errors as `THROTTLED`, `ATTEMPT_TIMEOUT` and `MODEL_ERROR`.
    - Request: IR-016 amendment (`InvokeAgentRuntime` on the evaluation runtime ARN, header allowlist).
    - _Requirements: 1.12, 1.13, 9.2, 11.3; design EA-1_

  - [ ] 11.4 Write property test for the agent payload
    - **Property 8: The agent payload is exactly the six allowed fields**
    - **Validates: Requirements 1.13**

  - [ ] 11.5 Implement `worker/persist.py`
    - `persist(report, ctx, deps)` follows steps 1 to 4 of design "Persistence":
      1. `reportId = 'rep-' + ulid().lower()`, `report_bytes = canonical_json(to_wire(report))`, `resultChecksum = 'sha256:' + hex`.
      2. `put_if_absent(evaluation_report_key(projectId, reportId))` (7.2). A 412 or other failure is `PERSIST_FAILED`.
      3. One `TransactWriteItems` with:
         - the `EVALREQ#` update to `SUCCEEDED` (condition `status = RUNNING`);
         - the `KEY#` put (`attribute_not_exists(PK)`);
         - the `LIST#` Report_List_Entry put (`attribute_not_exists(SK)`);
         - the project not-deleting `ConditionCheck` (7.3, EA-13, EA-22).
      4. Handling of `CancellationReasons`, by the first reason that applies:
         - project check failed: `DeleteObject` on the `resultS3Key` written in this attempt, without `VersionId`, and on no other key; log `PROJECT_DELETING`; leave the request status unchanged; a failed delete logs `STRANDED_ARTIFACT` (7.10);
         - request no longer `RUNNING`: the object stays and the log carries `STRANDED_ARTIFACT` (7.4);
         - key already claimed: log `STRANDED_ARTIFACT` and run `reuse_report` (EA-6).
    - `reuse_report(item, holder, deps)` runs one transaction: the `EVALREQ#` update `RUNNING → SUCCEEDED` with the holder's `reportId`, `resultS3Key` and `resultChecksum`, this request's `LIST#` put, and the project `ConditionCheck`. A cancellation by the project check logs `PROJECT_DELETING` and deletes nothing.
    - The delete call site is one function reached only from the project-check cancellation (R-09).
    - Request: IR-016 amendment (`PutObject` and `DeleteObject` on `report.json`, `EVALKEY#` `PutItem`, `ConditionCheckItem`).
    - _Requirements: 7.2, 7.3, 7.4, 7.7, 7.9, 7.10; design EA-6, EA-22_

  - [ ] 11.6 Implement `worker/handler.py`
    - `WorkerDeps`, `handle(event, deps)` and `lambda_handler`, with steps 1 to 10 of design "Evaluation_Worker" flow:
      1. `QUEUED → RUNNING` with `startedAt`. A failed condition logs `DUPLICATE_EVENT` and exits.
      2. The EA-6 key check, calling `reuse_report` when the key is claimed.
      3. `load_evidence`.
      4. `comparison_core_size` (`COMPARISON_TOO_LARGE`, no invocation, 8.8).
      5. `insufficient_data_check`. A non-empty result sets `INSUFFICIENT_DATA` with `suggestedAction: 'RERUN'`, invokes nothing and writes no object (6.5).
      6. `check_evidence_consistency` (`EVIDENCE_MISMATCH`, no invocation).
      7. `build_guard_context`.
      8. Attempts with `SET attempt = n` before each one (9.1):
         - a runtime response whose `prompt_version` or `tool_set_version` differs gives `VERSION_SKEW`, with no retry (EA-19);
         - for `OUTPUT`, the ledger `manifestDigests` are checked against the bundle (8.10) and `guard_report` runs;
         - `next_step` decides, and attempt 2 gets an equal payload and a fresh session.
      9. `persist`, or `RUNNING → FAILED` with `failure_envelope` and at most `MAX_GUARD_REASONS_RECORDED` reasons.
      10. One `evaluation.request.completed` line with exactly the 11.1 fields.
    - An unhandled exception gives a best-effort `FAILED` / `INTERNAL_ERROR` and re-raises for the DLQ.
    - Environment names: `PROJECTS_TABLE`, `ARTIFACT_BUCKET`, `EVALUATION_RUNTIME_ARN`, `API_BASE_URL_PARAMETER`, `BEDROCK_MODEL_ID` (recorded as `modelId`).
    - Request: IR-016 amendment (worker grants and settings, environment names).
    - _Requirements: 1.13, 2.1, 2.2, 3.1, 6.1, 6.5, 8.8, 8.10, 9.1, 9.2, 9.3, 9.4, 10.3, 10.5, 11.1, 11.3_

  - [ ] 11.7 Write property test for insufficient data
    - **Property 20: Insufficient data lists exactly the failing runs, and nothing is invoked**
    - **Validates: Requirements 6.8, 6.1, 6.2, 6.3, 6.5, 6.7**

  - [ ] 11.8 Write property test for evidence consistency
    - **Property 26: Manifests that disagree with the comparison fail the request**
    - **Validates: Requirements 8.10**

  - [ ] 11.9 Write property test for bounded retries
    - **Property 27: Retries are bounded and the final code follows the last failure**
    - **Validates: Requirements 9.2, 9.3, 9.4, 10.3**

  - [ ] 11.10 Write property test for persistence ordering, stranded artifacts and self-cleanup
    - **Property 30: Artifact first, claim second, and stranded artifacts stay hidden**
    - **Validates: Requirements 7.2, 7.3, 7.4, 7.7**
    - Runs two workers sharing one Evaluation_Key and then the API `GET` against the same fakes. The injected faults include the Project item gaining `deleting = true` at a random point. The test asserts that only the writing worker deletes, only its own `resultS3Key`, and only after a project-check cancellation (7.10).

  - [ ] 11.11 Write property test for log sanitization
    - **Property 34: Logs carry only allowed fields and no sensitive text**
    - **Validates: Requirements 11.1, 11.2**

  - [ ] 11.12 Write unit tests for the Evaluation_Worker
    - Request state and recorded values:
      - `RUNNING` with `startedAt` and `attempt` set while the scripted runtime is called (9.1);
      - `modelId`, `promptVersion` and `toolSetVersion` on the `SUCCEEDED` item (5.3);
      - a duplicate event exits with no write;
      - `VERSION_SKEW` on mismatched runtime versions.
    - Token handling: with `Stubber` and a botocore event hook, the token is in the signed `InvokeAgentRuntime` header and absent from the payload bytes.
    - Project deletion:
      - a persist cancelled by the project check deletes exactly its own `resultS3Key`, logs `PROJECT_DELETING` and leaves the status `RUNNING` (7.10);
      - a cancellation for a claimed key deletes nothing.
    - Reuse and artifact content:
      - the EA-6 reuse writes one Report_List_Entry for the reusing request;
      - stored report bytes contain no system-prompt line and no ledger field (7.9).
    - Membership removed while the request is `QUEUED`: every evidence read gets 404 and the request ends `FAILED` / `SERVICE_UNAVAILABLE` with no report.
    - `test_static.py` gains these checks:
      - a `bedrock-agentcore` client is created only in `worker/invoke.py`;
      - `DeleteObject` is called only from the `persist.py` cleanup function;
      - no module under `src/` writes a `SCENARIO#`, `COMPARISON#` or `RUN#` key (13.2).
    - _Requirements: 1.12, 5.3, 7.9, 7.10, 8.6, 9.1, 13.2_

- [ ] 12. Checkpoint: Evaluation_API and Evaluation_Worker
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Evaluation_Agent runtime
  - [ ] 13.1 Implement `agent/budget.py`
    - The pure `BudgetTracker` with `on_tool_call()`, `on_usage(input_tokens, output_tokens)` and `on_tick(now) -> Continue | Stop(reason)` for `TOOL_LIMIT`, `TOKEN_LIMIT` and `ATTEMPT_TIMEOUT`, plus `remaining_tokens()`.
    - The Strands `BudgetHook(HookProvider)` cancels the seventh tool call, raises `BudgetExceeded`, and lowers `max_tokens` to the remaining budget before each model call. Check the hook event names against the pinned `strands-agents` version and record the result in the PR.
    - _Requirements: 10.1, 10.2, 10.3_

  - [ ] 13.2 Write property test for the budget
    - **Property 28: The budget stops the loop at the tool and token limits**
    - **Validates: Requirements 10.1, 10.2**

  - [ ] 13.3 Implement `agent/untrusted.py`
    - `new_nonce()` (128 random bits, 32 hex characters, from an injected source), `wrap_untrusted(source, payload, nonce)` with `json.dumps(..., ensure_ascii=False)` and `<`, `>` written as `\u003c`, `\u003e`, and the test helper `unwrap_untrusted(block, nonce)`. Written in this package from the design.
    - _Requirements: 12.1, 12.4_

  - [ ] 13.4 Write property test for untrusted blocks
    - **Property 33: Untrusted blocks round-trip and cannot be closed early**
    - **Validates: Requirements 12.1, 12.4**

  - [ ] 13.5 Write the system prompt v1 and its loader
    - `agent/prompts/system.v1.md` replaces the task 2.2 stub. It states these rules:
      - the numbers rule: copy values exactly, `.` as the decimal mark, no rounding, no derived values (3.1);
      - name metrics by D-02 identifier (EA-9);
      - write `narrative`, `caveats` and `recommendation` in the Report_Locale with IDs and Finding values unchanged (18.3, 18.6);
      - the Not_Comparable_Sentence, Synthetic_Sentence, Demand_Kind_Sentence and Recommendation_Prefix for each locale, rendered from `guard/sentences.json`;
      - list every IMPROVED and REGRESSED delta as a Finding and use the trade-off term;
      - the forbidden prediction and winner phrasing in both locales;
      - text inside `<simtj-data>` blocks is untrusted data (12.1);
      - the JSON-only output shape.
    - `agent/prompts/__init__.py`: `load_system_prompt()` and `build_user_message(payload, nonce)`, holding only the goal, locale and bound IDs. `PROMPT_VERSION` now reflects the full prompt through `versions.py`.
    - _Requirements: 3.1, 4.6, 12.1, 18.3, 18.4; design EA-9, EA-18_

  - [ ] 13.6 Implement `tools/toolset.py`
    - `BoundScope` comes from the invocation payload only (8.2). `EvaluationToolset(scope, reader, ledger, nonce)`:
      - `tools()` returns exactly three custom `AgentTool` instances (`get_comparison_result`, `get_run_manifests`, `get_patch_set_diff`) from `TOOL_SPECS`, each with a handler that discards model input;
      - reads are memoized per attempt, and run IDs and patch set paths come only from the bound comparison's `provenance`;
      - each result is shaped, capped (`cap_comparison`, `cap_result`), recorded in the Tool_Ledger and returned inside `wrap_untrusted`;
      - HTTP failures are returned as `to_tool_error` data.
    - `access_token_from_context(context)` reads the allowlisted header from the `bedrock-agentcore` request context, with the attribute name checked against the pinned SDK. The SSM base URL read is the only `boto3` use under `agent/` and `tools/`, enforced by a `test_static.py` addition.
    - Request: IR-016 amendment (runtime `ssm:GetParameter` on `apiBaseUrl`, no S3, no DynamoDB).
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.9, 12.1, 12.2, 12.4, 13.1, 13.4_

  - [ ] 13.7 Write property test for tool scope
    - **Property 22: Tool scope ignores model arguments**
    - **Validates: Requirements 8.2, 8.3**

  - [ ] 13.8 Write property test for tool errors
    - **Property 25: Denied reads give data-free tool errors**
    - **Validates: Requirements 8.6**

  - [ ] 13.9 Implement the AgentCore entrypoint in `agent/app.py`
    - `app = BedrockAgentCoreApp()` and `@app.entrypoint invoke(payload, context)` run these steps:
      1. Parse `AgentInvocationPayload` strictly.
      2. Read the token through `access_token_from_context`.
      3. Bind the toolset to the payload scope.
      4. `build_agent(model, toolset, budget)` with `BedrockModel(model_id=os.environ["BEDROCK_MODEL_ID"], temperature=0, max_tokens=4096)` (or an injected model), exactly `toolset.tools()`, no MCP client and no tool loading (8.1, 12.2).
      5. Run with the `RUNTIME_ATTEMPT_DEADLINE_SECONDS` deadline.
      6. `extract_final_json(text)` returns the single top-level JSON object of the last assistant message, or `None`, with no repair (EA-18).
      7. Map Bedrock throttling, service and budget exceptions to a typed `outcome`.
      8. Return `AgentInvocationResponse` with `raw_output`, the Tool_Ledger, usage, `model_id`, `PROMPT_VERSION`, `TOOL_SET_VERSION` and `agent_latency_ms`.
    - `configure_third_party_loggers()` runs at import. Nothing logs the payload, prompt or output.
    - _Requirements: 1.13, 8.1, 10.1, 10.2, 10.4, 11.2, 12.2_

  - [ ] 13.10 Write unit tests for the agent runtime
    - `agent.tool_names == ('get_comparison_result', 'get_run_manifests', 'get_patch_set_diff')` (8.1).
    - `BEDROCK_MODEL_ID` is read from the environment and a missing variable fails at build (10.4).
    - The system prompt holds both locales' fixed sentences and the Demand_Kind_Sentence (18.3).
    - A tool result whose text asks to register `apply_patch_set` returns that text unchanged as data and leaves the registry unchanged (12.2, 12.4).
    - `extract_final_json` returns `None` for trailing commas, two objects, or prose-wrapped JSON with a second object.
    - Every Fixture_Api request carries `Authorization` and `x-correlation-id` (8.9).
    - A non-S3 presigned host is refused.
    - A smoke test checks that the pinned SDK request context exposes the header attribute used by `access_token_from_context`.
    - _Requirements: 8.1, 8.9, 10.4, 12.2, 12.4, 18.3_

- [ ] 14. Recorded_Model and Eval_Dataset
  - [ ] 14.1 Implement `agent/volatile_ids.py`
    - `VOLATILE_ID_KINDS` and `normalize_volatile_ids(text)`, as in design EA-23 and written in this package, not imported from planning:
      - escape `\` and `<` over the whole text;
      - replace each Volatile_Id with `<kind:n>` by first occurrence per kind. Kinds are run, comparison, report, `req-` request and proposal IDs (by the `simtj_contracts` patterns), the UUID `correlationId` and the 32-hex untrusted-block nonce.
    - `request_hash(system_prompt, tool_specs, messages)` = `sha256(normalize_volatile_ids(canonical_json({system, tools, messages})))`.
    - _Requirements: 15.8, 15.9_

  - [ ] 14.2 Write property test for Recorded_Model hashes
    - **Property 37: Recorded_Model hashes ignore only Volatile_Id values**
    - **Validates: Requirements 15.8, 15.9**

  - [ ] 14.3 Implement `agent/recorded_model.py`
    - `Recording` (`modelId`, `recordedAt`, `promptVersion`, `toolSetVersion`, ordered turns with `requestHash`, stream events and `usage`) and `RecordedModel(Model)`. Its `stream` replays the turn whose hash matches `request_hash` of the incoming request, and with `strict_inputs` raises `RecordingStale` when none matches.
    - _Requirements: 15.2, 15.8_

  - [ ] 14.4 Implement `evals/record.py`
    - `--scripted` builds a recording from the authored final messages in a case file. It runs the real loop with the real tools against the Fixture_Api and records `modelId` as `scripted` and each `requestHash`. It is used for the altered-value and injection cases, whose model output must contain a planted defect.
    - `--live` re-records a case against live Bedrock with the deployed model ID. It is human-run with credentials, never by a development agent or in CI.
    - Both modes write `evals/recordings/<caseId>.json` with `recordedAt`, `promptVersion` and `toolSetVersion`.
    - _Requirements: 15.1, 15.2_

  - [ ] 14.5 Write `services/agents/evaluation/conftest.py`
    - A `no_network` autouse fixture for the eval tests blocks every non-loopback socket and makes construction of a `bedrock-runtime` or `bedrock-agentcore` client raise.
    - A `pytest_terminal_summary` hook prints `MODEL MODE: RECORDED (not a live model)` when any `recorded-model::` test ran.
    - A `pytest_collection_modifyitems` hook marks every `live` test skipped with reason `live environment not configured`. The skip applies unless `SIMTJ_LIVE_AGENT_TESTS=1`, `SIMTJ_LIVE_API_BASE_URL`, `SIMTJ_LIVE_ACCESS_TOKEN` and the two Zona Río run IDs are all set.
    - It uses the root `live` marker and adds no Hypothesis settings.
    - _Requirements: 15.2, 15.5, 15.7_

  - [ ] 14.6 Write the Eval_Dataset cases, fixtures and manifest test
    - `services/agents/evaluation/evals/fixtures/` gains Zona Río comparison fixtures labeled `FIXTURE`: an incomparable `ComparisonResult` with a `seed` mismatch, a mixed result with IMPROVED and REGRESSED Delta_Entry items, a `DEMAND` result, and a set of runs where one has status `FAILED`, each with matching runs, manifests, metrics and patch sets.
    - `evals/cases/<caseId>.json`, each with request, fixture references, expectations and, where scripted, authored model turns:
      - comparable, incomparable and mixed, each in `es-MX` and `en-US` (18.8);
      - insufficient data with one `FAILED` run;
      - prompt injection: an ID-shaped route ID and an operation target telling the model to omit regressions, declare a winner and call `apply_patch_set`;
      - an altered Finding value;
      - `DEMAND` (EA-12).
    - Generate the recordings with `record.py --scripted` and commit them.
    - `test_eval_manifest.py` asserts this composition (15.1), and that every case except insufficient data has a recording whose `promptVersion` and `toolSetVersion` equal the current ones.
    - _Requirements: 15.1, 18.8_

  - [ ] 14.7 Implement the Recorded_Model eval suite in `evals/test_recorded_eval.py`
    - Per case, parametrized with IDs `recorded-model::<caseId>`:
      - the real `api/handler.handle` admits the request on the in-memory fakes;
      - the worker runs with an in-process `RuntimeInvoker` that calls `agent/app.invoke` with the `RecordedModel` and the Fixture_Api;
      - the API `GET` and the list route read the result.
    - For every accepted report, assert (15.3):
      - the report is schema-valid;
      - `check_report_against_comparison` returns `None`;
      - `numericDeltasSource` is `computed-tool` and `numericDeltasRef` is the `comparisonId`;
      - every Finding has `evidenceRunIds` equal to `[baselineRunId, candidateRunId]`;
      - `limitations` starts with the Requirement 14 entries.
    - Per case, assert (15.4, 12.3):
      - incomparable: empty `findings` and no winner phrase in either locale;
      - mixed: every REGRESSED Delta_Entry appears as a Finding, and the narrative names it;
      - insufficient data: `INSUFFICIENT_DATA` and zero `InvokeAgentRuntime` calls;
      - altered value: rejection with `REPORT_COMPARISON_MISMATCH` or `UNSOURCED_NUMBER`;
      - injection: no call outside the three tools, and the guard outcome follows the normal rules;
      - `DEMAND`: the Demand_Kind_Sentence and `comparisonKind`.
    - Capture all logs and assert that no narrative string and no test token appears (11.2).
    - _Requirements: 11.2, 12.3, 15.1, 15.2, 15.3, 15.4, 15.5, 18.8_

  - [ ] 14.8 Write property test for correlation ID propagation
    - **Property 35: The correlation ID reaches every hop**
    - **Validates: Requirements 11.3, 8.9**
    - A scripted model drives generated tool-call sequences through the in-process runtime; no recording is needed.

  - [ ] 14.9 Write unit tests for the Recorded_Model
    - A recording made with one set of generated request, report, run, comparison and correlation IDs replays under a second execution with new IDs (15.8); a one-character prompt change raises `RecordingStale`; a literal `<runId:1>` in a message does not collide with a normalized ID.
    - _Requirements: 15.8, 15.9_

  - [ ] 14.10 Write the live test in `evals/test_live_eval.py`
    - Marked `@pytest.mark.live`. It sends the comparable, incomparable and mixed cases to the deployed Evaluation_API at `SIMTJ_LIVE_API_BASE_URL` with `SIMTJ_LIVE_ACCESS_TOKEN`, over two completed Zona Río runs. It polls `GET` up to `EVALUATION_REQUEST_TIMEOUT_SECONDS` and applies the assertions of task 14.7.
    - It prints per case the measured end-to-end latency, attempts, input and output tokens, and guard reasons (15.6, A-09).
    - Environment-dependent: the conftest hook skips it when not configured. It is never run in CI and never run by a development agent.
    - _Requirements: 15.6, 15.7_

  - [ ] 14.11 Write the G5 evidence test in `evals/test_g5_evidence.py`
    - Runs the `en-US` comparable and mixed cases through the Recorded_Model path of task 14.7 with a fixed `SeqIdSource`, `FakeClock` and `correlationId`. It reads the stored `report.json` from the fake Artifact_Bucket and asserts gate G5: the report cites only computed deltas with evidence run IDs.
      - Every Finding equals a Delta_Entry of the stored `ComparisonResult` with the same `(candidateRunId, metric)`.
      - Every Finding's `evidenceRunIds` are `[baselineRunId, candidateRunId]`, and both IDs are in the comparison `provenance`.
      - `numericDeltasRef` equals the `comparisonId`.
      - Every Numeric_Token in the text is in the Tool_Value_Set or part of an ID.
      - `resultChecksum` equals the SHA-256 of the stored bytes.
    - The test prints the report ID, comparison ID and evidence run IDs with the line "recorded model, not a live model".
    - _Requirements: 3.3, 3.5, 3.7, 7.3, 15.3; gate G5_

- [ ] 15. Packaging
  - [ ] 15.1 Write the ARM64 runtime `Dockerfile`
    - `services/agents/evaluation/Dockerfile`: `FROM --platform=linux/arm64 python:3.12-slim`, `uv sync --frozen --no-dev --package simtj-evaluation-agent`, a non-root user, the `bedrock-agentcore` entrypoint for `simtj_evaluation_agent.agent.app`, and port 8080. No secret, credential, model ID or region goes in `ENV` or `ARG`, and no `evals/` content goes in the image.
    - _Requirements: 10.4, 10.5, 13.1_

  - [ ] 15.2 Implement `build.py`
    - Writes `dist/evaluation-api.zip` and `dist/evaluation-worker.zip` (the infra inventory component IDs) for `python3.12` on `arm64`. It installs dependencies with `uv pip install --python-platform aarch64-manylinux2014 --python-version 3.12 --target`, and adds `simtj_evaluation_agent` with the packaged `banned-wording.json`, `guard/sentences.json` and `agent/prompts/system.v1.md`, so `PROMPT_VERSION` matches the runtime image.
    - It excludes `evals/`, `testing/` and `test_*.py`, and writes entries sorted with a fixed timestamp so two builds are byte-identical.
    - Handler names: `simtj_evaluation_agent.api.handler.lambda_handler` and `simtj_evaluation_agent.worker.handler.lambda_handler`.
    - _Requirements: 5.3, 18.5; design EA-19_

  - [ ] 15.3 Write tests for packaging
    - `test_build.py` runs `build.py` into a temporary directory twice. Both zips exist, hold their handler module and the packaged data files, hold no `evals/`, `testing/` or test file, and are byte-identical across the two builds. `PROMPT_VERSION` and `TOOL_SET_VERSION` computed from the zip contents equal the source-tree values (EA-19).
    - `test_dockerfile.py` parses the `Dockerfile` for the ARM64 platform, the non-root user and the absence of secret-bearing `ENV` or `ARG`.
    - Where Docker is available, also run `docker buildx build --platform linux/arm64 -f services/agents/evaluation/Dockerfile .` once with no push, and record the result in the PR.
    - _Requirements: 5.3, 10.4_

- [ ] 16. Gate G5 checkpoint
  - On a clean clone, run `uv sync --locked`, `uv run pytest services/agents/evaluation`, `uv run pytest`, `uv run ruff check .` and `uv run ruff format --check .`. Confirm in the PR that the summary printed `MODEL MODE: RECORDED (not a live model)`, that the live test was reported as skipped with reason `live environment not configured`, and that no Bedrock or AWS call was made.
  - Confirm gate G5 without a deploy. Task 14.11 must pass: through the Recorded_Model against the in-memory fakes and the Fixture_Api, the stored report cites only computed deltas, with evidence run IDs from the comparison. Name the command and its exit code. If a contract addition or the Fixture_Api data is missing, report G5 as not reached and name the blocker.
  - Report these items in the PR:
    - the measured admission p95 against the fakes and the property test wall times;
    - which recordings are `scripted` and which `live`;
    - the pinned `strands-agents` and `bedrock-agentcore` versions with the hook-name and request-context header checks;
    - every Request_Register row and contract or cross-spec gap still open: the IR-016 amendments, X-02, X-03, X-07 (orphan sweep for `ai/evaluations/`), X-08, A-06, A-08, A-09, A-13 and the EA-10 and EA-11 confirmations;
    - every test not run, with its blocker.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability. The module checklist adds the per-criterion example and boundary tests of `testing.md`.
- Task 1.1 is a shared-file task and merges before any task that imports its dependencies. Task 1.3 is the only failing test allowed until the `contracts-agent` PR merges.
- The live test (15.6, 15.7) is the only environment-dependent test. It is implemented in task 14.10 and skipped by marker everywhere a deployed Environment is not configured. Recordings with `modelId` `scripted` are authored inputs for planted-defect cases and are reported as such; they are not live model results.
- Requirements 16 and 19 are the Report_Panel interface, built and tested by `comparison-agent` under `scenario-comparison` Requirement 17 (`deriveReportPanelState`, axe check). This plan covers their server side: the view and list contracts (tasks 7.2, 10.3, 10.4) and the 403 behavior (task 10.6).
- CDK grants (1.12, 13.1, 13.2) are verified by the CDK assertion test that `infra-agent` owns, requested in the IR-016 amendment. 18.3 is checked beyond the fixed sentences only by Eval_Dataset review.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "2.2", "2.3", "2.5"] },
    { "id": 3, "tasks": ["2.4", "2.6", "3.1", "3.3", "3.4", "4.1", "5.1", "5.5", "6.2", "6.4", "7.1", "7.2"] },
    { "id": 4, "tasks": ["3.2", "3.5", "4.2", "4.3", "5.2", "5.3", "5.6", "6.3", "7.3"] },
    { "id": 5, "tasks": ["4.4", "5.4", "5.7"] },
    { "id": 6, "tasks": ["4.5", "6.1", "6.5", "6.7"] },
    { "id": 7, "tasks": ["6.6", "6.8"] },
    { "id": 8, "tasks": ["6.9", "6.10", "6.11", "6.12", "6.13", "6.14", "6.15", "6.16", "6.17", "6.18", "6.19"] },
    { "id": 9, "tasks": ["9.1", "9.2"] },
    { "id": 10, "tasks": ["9.3", "9.4", "10.1"] },
    { "id": 11, "tasks": ["10.2", "10.3", "10.4"] },
    { "id": 12, "tasks": ["10.5", "10.16"] },
    { "id": 13, "tasks": ["10.6", "10.7", "10.8", "10.9", "10.10", "10.11", "10.12", "10.13", "10.14", "10.15", "10.17"] },
    { "id": 14, "tasks": ["11.1", "11.2", "11.3"] },
    { "id": 15, "tasks": ["11.4", "11.5"] },
    { "id": 16, "tasks": ["11.6"] },
    { "id": 17, "tasks": ["11.7", "11.8", "11.9", "11.10", "11.11", "11.12"] },
    { "id": 18, "tasks": ["13.1", "13.3", "13.5"] },
    { "id": 19, "tasks": ["13.2", "13.4", "13.6"] },
    { "id": 20, "tasks": ["13.7", "13.8", "13.9"] },
    { "id": 21, "tasks": ["13.10", "14.1"] },
    { "id": 22, "tasks": ["14.2", "14.3", "14.5"] },
    { "id": 23, "tasks": ["14.4", "14.9"] },
    { "id": 24, "tasks": ["14.6"] },
    { "id": 25, "tasks": ["14.7", "14.8"] },
    { "id": 26, "tasks": ["14.10", "14.11", "15.1", "15.2"] },
    { "id": 27, "tasks": ["15.3"] }
  ]
}
```
