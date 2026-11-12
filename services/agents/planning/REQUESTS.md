# Requests from `planning-agent` to other owners (ai-planning-agent, tasks 7 to 13)

`planning-agent` edits only `services/agents/planning/**`. These are the needs this branch
found in other owners' paths. None of them is edited here.

## infra-agent: IR-015 amendment rows (`infrastructure/cdk/REQUESTS.md`)

IR-015 is ACCEPTED, and A-48 covers `ConditionCheckItem` and the worker's `DeleteObject`. The
code now fixes these remaining names and settings:

| Row | Need |
|---|---|
| IR-015a | `planning-api` environment: `PROJECTS_TABLE`, `ARTIFACT_BUCKET`, `LIMITS_PARAMETER_PREFIX` (the parameter read is `<prefix>/maxAiRequestsPerUserPerDay`), `PLANNING_WORKER_FUNCTION`. Handler `simtj_planning_agent.api.handler.lambda_handler`, artifact `planning-api.zip` from `build.py`. |
| IR-015b | `planning-worker` environment: `PROJECTS_TABLE`, `ARTIFACT_BUCKET`, `PLANNING_RUNTIME_ARN`. Handler `simtj_planning_agent.worker.handler.lambda_handler`, artifact `planning-worker.zip`. Timeout 290 s, async `MaximumRetryAttempts: 0`, DLQ kept (PA-15). |
| IR-015c | Planning runtime environment: `BEDROCK_MODEL_ID` (inference profile from `bedrockModelArns`), `AWS_REGION`, and a new `SIMTJ_ENV_NAME`, used to read `/simtj/<env>/planning/apiBaseUrl`. The container exits at start without `BEDROCK_MODEL_ID` (8.4). Image from `services/agents/planning/Dockerfile` (linux/arm64, user `planning` uid 10001, port 8080). |
| IR-015d | Grants as in design "IAM and infrastructure requests": the `planning-api` `GetItem` set, `PutItem`/`UpdateItem` with `LeadingKeys`, `GetObject` on `projects/*/ai/*/result.json`, `ssm:GetParameter` on the one limit, `lambda:InvokeFunction` on the worker; the worker grants including `GetObject` on `.../network-id-index.json` and `bedrock-agentcore:InvokeAgentRuntime`; the runtime role with no S3 and no DynamoDB permission. |
| IR-015e | Runtime `RequestHeaderConfiguration` allowlist: `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`. |
| IR-015f | CDK assertion test: the runtime role has no `s3:*` or `dynamodb:*`; the worker `PutObject` resource is exactly `.../projects/*/ai/*/result.json`. |

## contracts-agent

| Item | Need |
|---|---|
| Public exports | `contract_refs.py` still imports `ID_PATTERNS`, `PERMISSION_MATRIX`, `MAX_*`, `PLANNING_*` and `CURRENT_SCHEMA_VERSION` from `simtj_contracts._generated.constants`. Please re-export them from `simtj_contracts`. |
| A-09 | `AI_OUTPUT_INVALID` is still absent, so rejected output and tool/token limits end as `INTERNAL_ERROR` (PA-12). |
| Worker invoke failure | `PLANNING_FAILURE_CATEGORIES` has no category for "the API could not invoke the worker". Admission records `REQUEST_TIMEOUT` (code `SERVICE_UNAVAILABLE`). An `INVOKE_FAILED` category would be more precise. |

## geo-agent

| Item | Need |
|---|---|
| G5 approval test | Not landed. A handler test in `services/api` that seeds its stores from the Zona Río fixture and `services/agents/planning/evals/g5/` (read-only), approves `cand-a`, and asserts `validatePatchSet` `valid: true`, `parentVersionId` `v000001` and `createdBy.kind` `AI_APPROVED`. Gate G5 stays open until it does. |
| `ai/` orphan sweep | The orphan sweeper does not cover `projects/*/ai/*/result.json` stranded by a lost `RUNNING -> SUCCEEDED` race (10.3). |
| Idempotency parity fixtures | `api/idempotency.py` reimplements the gate's `requestHash`. A shared fixture in `packages/contracts` (route key, params, body, expected hash) would prove byte parity. |
| Version list route | `evals/test_live_eval.py` assumes `GET /projects/{p}/scenarios/{s}/versions` returns `{ items }`. Not verified; it is only used by the never-run live test. |

## map-editor-agent

| Item | Status |
|---|---|
| `validatePatchSet` over `approvable-candidates.json` | Run in this branch through `testing/engine_bridge.mjs` against the built `packages/scenario-engine/dist`. All 15 kept candidates of the 14 recorded cases are `valid: true` on the Zona Río fixture. An independent run on your side is still welcome. |
| ED-1 twin rule | `tools/shaping.pair_twins` matches `buildNetworkContext` on `packages/contracts/fixtures/network/ed1-twin-pairs.json` (through the real engine) and on the 984 Zona Río pairs. |

## simulation-agent (FYI, not caused by this branch)

The repo-wide `uv run pytest` fails in `containers/sumo-runner`: 9 errors in `test_transition.py`
and `test_engine_adapters.py` (DynamoDB Local not running) and
`patch/test_applier.py::test_property_2_applying_a_patch_set_twice_gives_identical_files`.
