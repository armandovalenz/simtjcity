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
   ARNs: `inference-profile/us.anthropic.claude-haiku-5-5` in account `925307898120` (us-west-2),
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
