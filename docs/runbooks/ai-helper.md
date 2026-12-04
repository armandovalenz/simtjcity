# AI Helper: infrastructure runbook

The AI Helper extends the planning product agent. It adds no agent and no runtime.
Request IR-045, decision ADR-015.

## What deploys

| Stack | Resource | Notes |
|---|---|---|
| Agents | `AWS::BedrockAgentCore::Memory` `simtj_<env>_helper_memory` | Events expire after 30 days. Three built-in long-term strategies with these namespace templates: `/simtj/helper/actors/{actorId}/summaries/{sessionId}/`, `/simtj/helper/actors/{actorId}/semantic/`, `/simtj/helper/actors/{actorId}/preferences/`. They must equal `STRATEGY_NAMESPACE_TEMPLATES` in `services/agents/planning/src/simtj_planning_agent/helper/memory.py`. |
| Agents | Planning runtime environment | `HELPER_MEMORY_ID` (Memory id), `HELPER_MODEL_ID` (profile id from `helperBedrockModelArns`), `AWS_REGION`. The runtime header allowlist is unchanged: only `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`. |
| Agents | Planning runtime environment (guardrail) | `HELPER_GUARDRAIL_ID` and `HELPER_GUARDRAIL_VERSION`, the id and pinned numeric version of the Helper guardrail. The runtime code passes both on every Helper model call. |
| Agents | `AWS::Bedrock::Guardrail` `SimTJ-<Env>-HelperGuardrail` and `AWS::Bedrock::GuardrailVersion` | Policy in `infrastructure/cdk/lib/helper-guardrail.ts`. See "Guardrail". |
| Agents | Planning runtime role | Extra statements: Bedrock invoke on the Helper profile and its three foundation-model ARNs (only with the pinned guardrail version), `bedrock:ApplyGuardrail` on the guardrail ARN, and eight Memory actions on the Memory ARN. |
| Observability | Helper alarms | p95 Duration alarm, a metric filter on `helper_agent.failed` with a count alarm, and the standard Errors and Throttles alarms. See "Alarms". |
| Api | `SimTJ-<Env>-helper` Lambda (Node 24, ARM64, 29 s) | Routes `POST /projects/{projectId}/ai/helper/chat` (agent-route throttle, 1 rps, burst 3), `GET .../ai/helper/memory` and `POST .../ai/helper/memory/clear` (stage default, 20 rps, burst 40), JWT authorizer. Env: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `PLANNING_RUNTIME_ARN`, `HELPER_AGENT_TIMEOUT_MS` (25000). |

## CDK context

`helperBedrockModelArns` is required per environment (Agents_Stack refuses to synth without it).
For the Helper model (see "Temporary Haiku 4.5 fallback (dev)") it lists the inference-profile ARN in the
deployment account and the foundation-model ARNs in `us-east-1`, `us-east-2` and `us-west-2`.
Keep it separate from `bedrockModelArns`, which stays the planner and evaluation grant.

## Temporary Haiku 4.5 fallback (dev)
`dev` `helperBedrockModelArns` currently points at Claude Haiku 4.5, so `HELPER_MODEL_ID` is
`us.anthropic.claude-haiku-4-5-20251001-v1:0`. Why: Claude Haiku 5.5 is account-gated. Invocation
fails with AccessDeniedException "not available for this account", although the Marketplace
agreement shows AVAILABLE. Haiku 4.5 is invocable in this account. `demo` is unchanged.

Switch back to Haiku 5.5 once the account gate is lifted:
1. In `infrastructure/cdk/cdk.json`, restore the `dev` `helperBedrockModelArns` to the `haiku-5-5`
   ARNs: `inference-profile/us.anthropic.claude-haiku-5-5` in account `<AWS_ACCOUNT_ID>` (us-west-2),
   and `foundation-model/anthropic.claude-haiku-5-5` in us-east-1, us-east-2 and us-west-2.
2. Restore the expectation in the dev Helper model test in `lib/stacks/agents-stack.test.ts`.
3. Redeploy `SimTJ-Dev-Agents` only, after human review of the `cdk diff`.

## Before the first deploy

1. Merge the API branch first. The Helper Lambda code (`services/api/dist/helper`) comes from
   `services/api/scripts/function-map.json`; `requireBuiltCode` fails the deploy without it.
2. Build and push a planning image that contains the Helper code, then pass its digest as
   `planningImageDigest`. A `cdk diff` without the digest shows `@UNSET`.
3. Confirm Bedrock model access for the Helper model in the account and the Memory quota in `us-west-2`.
4. Run `cdk synth` and `cdk diff` for `SimTJ-<Env>-Agents` and `SimTJ-<Env>-Api`, and have a human
   review the IAM statements listed in `infrastructure/cdk/IAM_AUDIT.md` (AI Helper).

## Operating notes

- The planning runtime role needs `bedrock-agentcore:DeleteEvent` on the Helper Memory. The Strands
  `AgentCoreMemorySessionManager` updates a message with CreateEvent then DeleteEvent of the old event,
  and deletes the new event on rollback. Without it every chat fails with `AccessDeniedException`
  ("Failed to delete old event").
- Memory holds user chat text. Do not log it. Clear a user's records through
  `POST .../ai/helper/memory/clear`, not by editing the Memory in the console.
- Changing a strategy namespace or name replaces the strategy. Change the Python templates and the
  CDK constants (`HELPER_MEMORY_NAMESPACES`) in the same release.
- Rollback: remove the Helper routes and function, then the runtime env vars and Memory. The Memory
  is not retained on stack deletion; export nothing, since events expire anyway.
- The Helper Lambda timeout is 29 s, the route guard (5.10). `HELPER_AGENT_TIMEOUT_MS` stays below it.

## Guardrail
Policy source: `infrastructure/cdk/lib/helper-guardrail.ts`. Tier is CLASSIC (English and Spanish, no
cross-Region guardrail profile). The blocked messages are neutral, English then Spanish, and name no
rule or model.

| Policy | Setting |
|---|---|
| Prompt attack | Input HIGH. Output NONE (CloudFormation requires NONE for this filter on output). |
| Sexual, violence, hate, misconduct | Input and output HIGH. |
| Insults | Input and output MEDIUM, to limit false blocks on frustrated users. |
| PII | EMAIL and PHONE anonymized. AWS access key, AWS secret key and PASSWORD blocked. |
| Regex | JWT-like token (`eyJ...` with three segments) and `Bearer <token>` blocked. |

How it is pinned. `AWS::Bedrock::GuardrailVersion` is an immutable snapshot. Its construct id carries
a hash of the policy, so editing the policy creates a new version and updates
`HELPER_GUARDRAIL_VERSION` in the same deployment. An unchanged policy keeps its version.

How it is enforced. The planning runtime role may call the Helper model only with
`bedrock:GuardrailIdentifier` equal to `<guardrail ARN>:<pinned version>`, and may call
`bedrock:ApplyGuardrail` on the guardrail ARN. This enforcement holds only while the Helper model ARNs
differ from `bedrockModelArns`. Where they are equal (the demo placeholder), the planner grant allows
the same model without a guardrail. Set a distinct `helperBedrockModelArns` for demo before relying on
IAM enforcement there.

Contract with the planning code (`services/agents/planning`, not owned by this branch). It must read
`HELPER_GUARDRAIL_ID` and `HELPER_GUARDRAIL_VERSION`, pass them as the guardrail configuration of the
Helper model client, and log a blocked turn as `helper_agent.failed` with a failure category and no
message text. Until that code lands, the variables are set and unused.

Tune on dev after deploy. Review `InvocationsIntervened` in the `AWS/Bedrock/Guardrails` namespace
(dimensions `GuardrailArn` and `GuardrailVersion`, then `GuardrailPolicyType`) against real chat. If a
filter blocks ordinary planning questions, change the policy file, which publishes a new version.

## Alarms
All alarms use the existing `SimTJ-<Env>-Alarms` topic, five-minute periods and `notBreaching` for
missing data.

| Alarm | Signal | Threshold |
|---|---|---|
| `Fn-helper-Errors`, `Fn-helper-Throttles` | `helper` Lambda `Errors`, `Throttles` | at least 1 (existing per-function loop) |
| `Helper-DurationP95` | `helper` Lambda p95 `Duration` | above 24,000 ms. The Lambda times out at 29 s and abandons the runtime at 25 s. |
| `Helper-AgentFailed` | metric filter on `{ $.message = "helper_agent.failed" }`, namespace `SimTJ/<env>/Helper`, metric `HelperAgentFailed` | at least 5 per 5 minutes |

The 24,000 ms and 5-per-5-minutes thresholds are hypotheses. Revisit them with the measurements
below. The filter matches the JSON `message` field only and copies no log text into the metric.
`helper_agent.failed` must be added to `LOG_MESSAGES` in `services/api/src/ports/logger.ts` by the
owner of `services/api` (`geo-agent`). Until then the filter counts nothing and the alarm stays OK.

Not alarmed: AgentCore Runtime errors and throttles. The metrics exist (`AWS/Bedrock-AgentCore`,
`SystemErrors`, `UserErrors`, `Throttles`, dimensions `Operation` and `Resource`), but the value of
`Resource` is not documented. After the first dev deploy, run
`aws cloudwatch list-metrics --namespace AWS/Bedrock-AgentCore --metric-name Throttles` to read it, then
add alarms in a follow-up change. Bedrock spend is already covered by the monthly Budget in the
Cost_Stack, which watches the whole Environment, so no Helper budget was added.

## Measure latency and time to first token on dev
Run these after a dev deploy with a real image digest. Record the numbers, the time and the
environment in the PR. Do not report a target as met without them.

1. Generate load: 20 chat turns from one test user in one project, spaced at least 2 seconds apart
   (the route allows 1 request per second). Include 5 turns on a long conversation.
2. End to end, per request: `helper` Lambda `Duration` p50, p95, max. Use CloudWatch metric math or
   `aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Duration
   --dimensions Name=FunctionName,Value=SimTJ-Dev-helper --statistics Average Maximum
   --extended-statistics p50 p95` (separate calls, as the API requires).
3. Runtime share: `AWS/Bedrock-AgentCore` `Latency` and `OverheadLatency` for the planning runtime.
4. Model: `AWS/Bedrock` `InvocationLatency` and `TimeToFirstToken` for the Helper model id. The
   `TimeToFirstToken` metric exists only for `ConverseStream` and `InvokeModelWithResponseStream`. If the
   runtime calls a non-streaming API, there is no time to first token to read.
5. Guardrail cost: `AWS/Bedrock/Guardrails` `InvocationLatency` with `GuardrailContentSource` Input and
   Output. Compare the end-to-end p50 with and without the guardrail by running the same 20 turns after
   removing the two environment variables in a scratch deploy, if the added latency matters.
6. Note that the Lambda is request-response. It returns the whole answer, so the browser sees no first
   token before the Lambda returns. Time to first token is a model-level number here, not a user-visible one.

## Spín delegation (spin-agent-delegation, IR-049)
Spín can ask the Helper API to start a planning request or an evaluation request for the user, show
the result in a Delegation card, and keep the recommendations. Spec:
`.kiro/specs/spin-agent-delegation/`. It adds no agent, no runtime and no table. It is experimental.
**Delegation is ON in `dev` and OFF in `demo`** (committed in `infrastructure/cdk/cdk.json`). The
code default, when the context key is missing, is off.

### The flag
| Where | Name | Value |
|---|---|---|
| CDK context (`infrastructure/cdk/cdk.json`, per environment, read in `infrastructure/cdk/lib/config.ts`) | `spinDelegationEnabled` | `true` in `dev`, `false` in `demo`; `false` when the key is absent |
| `helper` Lambda environment (set by `api-stack.ts`) | `SPIN_DELEGATION_ENABLED` | `"true"` in `dev`, `"false"` in `demo` |
| Planning runtime environment (set by `helperEnvironment` in `agents-stack.ts`, read by `helper/entrypoint.py`) | `SPIN_DELEGATION_ENABLED` | `"true"` in `dev`, `"false"` in `demo` |

The evaluation runtime and every other Lambda get no such variable. Only the exact string `true`
turns it on, on both sides. One context key drives both the `helper` Lambda and the planning
runtime, so they cannot disagree after a deploy of both `Agents` and `Api`. With the flag off the
runtime offers no delegation tool and the prompt has no delegation section (a turn is the same as
before the feature), and the Helper API drops any delegation request and starts nothing. If only
one of the two stacks is deployed after a change, the two sides can disagree until the other
follows: with only the `helper` Lambda on, the agent never emits a delegation; with only the
runtime on, the Helper API drops the delegations the agent emits. Check both with
`aws lambda get-function-configuration --function-name SimTJ-Dev-helper --query Environment` and
`aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id <planning-runtime-id> --query environmentVariables`.
`deploy.yml` does not pass `spinDelegationEnabled` with `-c`; the value comes from `cdk.json`, so
changing it is a reviewed commit to `main`, not a workflow input.

### Delegation flow
1. The user asks for something in the Spín chat (`POST /projects/{projectId}/ai/helper/chat`).
2. Spín reads the scenario stage (`get_scenario_stage`: `NO_RUN`, `RUN_IN_PROGRESS`,
   `ONE_COMPLETED_RUN`, `COMPARABLE_RUNS`, `REPORT_EXISTS`, `UNKNOWN`) and answers directly, or calls
   `delegate_planning` or `delegate_evaluation`. It never starts, cancels or compares runs.
3. The Helper API (`domain/helper-delegation.ts`) re-checks the role (`proposal.request` for planning,
   `evaluation.request` for evaluation), the inputs and the stage, then invokes the existing
   `planning-api` or `evaluation-api` Lambda as the caller (`PLANNING_API_FUNCTION`,
   `EVALUATION_API_FUNCTION`). Those functions keep their own checks and the daily AI counter
   (planning counts, evaluation does not, A-11). At most one delegation per turn.
4. The reply carries a `showDelegation` UI action and a `delegation` object. The Delegation card polls
   the existing `GET .../planning-requests/{id}` or `.../evaluation-requests/{id}` route and can cancel.
5. When the poll shows `SUCCEEDED` and the result has recommendations, the card calls
   `PUT /projects/{projectId}/ai/{planning|evaluation}-requests/{requestId}/recommendation` once
   (idempotent). The Helper API validates the place targets against the network revision, writes the
   durable `Recommendation` record, and asks the agent to write the memory entry.
6. "Create scenario from this" sends a new user message. Spín delegates to planning with the stored
   `recommendationId`. The API re-reads the record and its source, rejects a stale one, and the plan
   reaches the normal approval gate. Nothing edits the version the recommendation came from.

### Recommendation routes and records
All on the `helper` Lambda, JWT authorizer, stage default throttle.

| Route | Purpose | Permission |
|---|---|---|
| `GET /projects/{projectId}/ai/recommendations` | List a project's records (shared page envelope) | `evaluation.view` |
| `GET /projects/{projectId}/ai/recommendations/{recommendationId}` | Open one record | `evaluation.view` |
| `DELETE /projects/{projectId}/ai/recommendations/{recommendationId}` | Delete one record | `evaluation.view`, and only the record's creator or the project owner |
| `PUT /projects/{projectId}/ai/planning-requests/{requestId}/recommendation` | Capture from a completed planning request | `evaluation.view`; the request is read as the caller |
| `PUT /projects/{projectId}/ai/evaluation-requests/{requestId}/recommendation` | Capture from a completed evaluation request | `evaluation.view`; the request is read as the caller |

The `Recommendation` record lives in the Projects_Table under `PROJECT#<projectId>`, sort keys
`RECOMMENDATION#<id>` and `RECSRC#...`, with `ProjectItemsPK`, so project deletion removes it. It is
immutable, has capped text and `targets[]`, and does not expire. Entity and access pattern:
`docs/DATA_MODEL.md` (Recommendation record). IAM: IR-049 in `infrastructure/cdk/REQUESTS.md`.

Memory kind `DELEGATION_RECOMMENDATION` (`packages/contracts/src/ai/helper-chat.ts`) is the short-lived
index Spín reads in chat. It expires with the Helper Memory (30 days) and is cleared by
`POST .../ai/helper/memory/clear`, which does not delete records. Spín treats it as untrusted text
and re-reads the durable record before acting. Losing an entry loses no recommendation.

### Troubleshooting
| Symptom | Likely cause and check |
|---|---|
| Spín never delegates, no error | Flag off on the planning runtime (always the case in `demo`; see "The flag"), or the caller lacks both `proposal.request` and `evaluation.request`. Check the runtime env, then the caller's role. |
| Chat answers "I could not start that request right now" (`DELEGATION_UNAVAILABLE`) | `PLANNING_API_FUNCTION` or `EVALUATION_API_FUNCTION` unset on `helper`, or the invoked Lambda failed. Check the `helper` env and `helper_delegation.failed` logs. |
| `DELEGATION_STAGE_INVALID` | The server stage check refused it: planning needs `NO_RUN`, `ONE_COMPLETED_RUN`, `COMPARABLE_RUNS` or `REPORT_EXISTS`; evaluation needs `COMPARABLE_RUNS`. Check the runs. |
| `DELEGATION_UNRESOLVED_TARGET` or a recommendation rejected on capture | A place id or `displayName` does not match the network revision. Not repaired by design. Look at `recommendation.failed` logs for the category. |
| `DELEGATION_RATE_LIMITED` | Daily AI counter (`maxAiRequestsPerUserPerDay`) reached by planning requests. |
| Recommendation shown as stale | Its source request or scenario version no longer exists. Intended: it is listed but not used to create a scenario. |
| No recommendations section on a card | The result had none. Intended, no placeholder. |

Log lines, all sanitised (ids and short codes, no text): `helper_delegation.requested`,
`helper_delegation.failed`, `recommendation.stored`, `recommendation.failed`,
`recommendation.deleted`, and `helper_agent.failed` for agent failures.

### Rollback
Set `spinDelegationEnabled` back to `false` for the environment in `cdk.json` (in `dev`, the only
environment where it is on), merge, then deploy the `Agents` and `Api` stacks through `deploy.yml`. With the flag off no delegation starts and the
prompt omits the tools. Cards already in the browser stop being created, running requests finish
normally. Stored recommendations stay readable and deletable through the routes, which are not behind
the flag. Nothing needs a data migration. To remove the routes too, revert the IR-049 change and
redeploy `Api`.

### Deploy order
The order matters because an older client rejects an unknown action `type` and a new agent can emit
one.
1. **Contracts and parity.** Merge the `packages/contracts` changes first (additive MINOR). CI
   (`.github/workflows/ci.yml`) runs `pnpm --filter @simtj/contracts check:generated`, and the
   TypeScript and Python parity fixtures in `packages/contracts/fixtures/parity` must match the
   generated code. `deploy.yml` also runs `pnpm build`, so a stale build fails there.
2. **Web.** Deploy the web app (Web stack) with the card and the schema before any flag is on.
3. **Images for the two agent runtimes.** There is no image workflow: the images are built and pushed
   by an operator, as in `docs/runbooks/first-dev-deploy.md`, "Images" step B and C. Build
   `services/agents/planning/Dockerfile` (planning runtime, which serves Spín) and
   `services/agents/evaluation/Dockerfile` (evaluation runtime, which writes `targets[]` and the
   `UNRESOLVED_TARGET` guard) for `linux/arm64` from the repository root, push each with a new
   immutable tag, then set the repository variables `PLANNING_IMAGE_DIGEST` and
   `EVALUATION_IMAGE_DIGEST` to the `sha256:` digests. Without them the plan job shows `UNSET`
   and `scripts/deploy-gates.sh` fails for `Agents`.
4. **CDK stacks.** Actions, `deploy` (`.github/workflows/deploy.yml`, `workflow_dispatch` only, run from
   `main`). Inputs: `environment` (`dev` or `demo`, required), `stacks` (`all` or full stack names,
   for example `SimTJ-Dev-Agents SimTJ-Dev-Api`, validated by `scripts/resolve-stacks.sh`), and
   `sesHostedZoneId` (SES domain path only). Other required inputs are repository variables and
   secrets, not dispatch inputs: variables `AWS_REGION`, `AWS_ACCOUNT_ID`, `PLANNING_IMAGE_DIGEST`,
   `EVALUATION_IMAGE_DIGEST` (and `SUMO_IMAGE_DIGEST`, `WEB_HOSTED_ZONE_ID`, `SES_*` for the stacks that
   need them), secret `TILE_API_KEY`, and the GitHub environments `<env>-plan` and `<env>`. Deploy
   `Agents` before `Api`, so the `helper` Lambda never points at a runtime without the new tools. The
   plan job prints `cdk diff` to the job summary; a human reads the IAM changes against IR-049
   before the `deploy` job runs.
5. **The flag.** `spinDelegationEnabled` is already committed `true` for `dev` and `false` for
   `demo`, and `Agents_Stack` passes `SPIN_DELEGATION_ENABLED` to the planning runtime from the same
   context key as the `helper` Lambda, so one setting turns both sides on. Deploying `Agents` and
   `Api` to `dev` therefore turns delegation on in `dev`: do it only after steps 1 to 3 are done for
   `dev`. Try a planning and an evaluation delegation with a test user, then watch
   `helper_delegation.failed`, `recommendation.failed` and the Helper alarms. `demo` stays off;
   turning it on there is a separate reviewed commit to `cdk.json` after `dev` has been watched.

To build, run and invoke the two agent images on your own machine, and to read the digests, see
`docs/runbooks/local-agents.md`.

Offline checks that back this runbook (no model, no AWS): the Helper eval replay
`uv run pytest services/agents/planning/src/simtj_planning_agent/evals/test_helper_eval.py`, the
evaluation eval replay under `services/agents/evaluation/src`, and the API tests for
`handlers/helper-delegation.test.ts`. Routing accuracy and AI-request cost are reviewed in
`.kiro/specs/spin-agent-delegation/experiment-review.md`.
