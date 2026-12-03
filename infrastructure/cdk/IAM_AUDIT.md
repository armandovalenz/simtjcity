# IAM audit: SDK commands in code vs synthesized grants

Scope: every `ComponentFunction` in `lib/permissions.ts` (`PERMISSIONS`). Source of
the "code" column: the adapters in `services/api/src/adapters/aws`,
`services/simulation/src/adapters/aws`, `services/comparison/src/adapters`,
`services/realtime/src/authorizer`, `services/agents/*/src/**/store.py` and
their callers. The rows are encoded in `lib/iam-required.test.ts`; removing a
grant below fails that test.

## Root cause of the `project` 500

`GET /projects` and `POST /projects` returned 500 `INTERNAL_ERROR` after
`USER_POOL_ID` was added (that only fixed the construction-time `requireEnv`).
The deployed role then failed on the first DynamoDB call, which is denied:

1. The role carried one statement with `dynamodb:LeadingKeys ForAllValues:StringLike ["PROJECT#*"]`
   on the table and both indexes. For a `Query` on a GSI the condition is
   evaluated against the **index partition key value**, so `Query GSI1 PROJECTS`
   (admin list) and `Query MemberIndex MEMBER#<sub>` (member list) never match.
2. `POST /projects` (idempotent) reads/locks/completes `IDEMP#<sub>/KEY#<key>`:
   `GetItem`/`PutItem` on `IDEMP#…` fail the same condition, and `UpdateItem`
   (the completion write) was not granted at all.
3. Every project-scoped route's access check is one `BatchGetItem`
   (`access/project-access.ts`); `dynamodb:BatchGetItem` was not granted.
4. Cognito: the `project` routes never call Cognito (the port is built but
   unused), so no `cognito-idp` action is granted. `USER_POOL_ID` is only needed
   because `createProjectComponentDeps` requires it at construction.

The same pipeline gaps (2 and 3) hit every other `services/api` function.

## Not changed, listed so the decision is explicit

* **Missing object reads as 403, not 404.** S3 returns `NoSuchKey` only when the
  caller holds `s3:ListBucket` on the bucket without a prefix condition (the
  `s3:prefix` key is absent from a `GetObject` request, so a conditioned
  `ListBucket` does not help). Code that treats a missing key as normal
  (`blob.get` returning `null`, `objects.get` returning `undefined`,
  `NoSuchKey` handling in comparison and the agents) therefore sees
  `AccessDenied` in AWS. Granting an unconditioned `ListBucket` would let each
  role list every project's key names. Needs a decision.
  **Exception (IR-038):** `default-demand` and `default-demand-trigger` hold a keyless
  `ListBucket` (`Null s3:prefix = true`) because their zone-set existence check
  depends on a 404. **Exception (IR-041):** `artifact-access` (a `HeadObject` on
  an absent `network-geometry.json` of a pre-DC-41 revision must give 404
  `NOT_FOUND`, not 500 `DEPENDENCY_ACCESS_DENIED`) and `run-finalizer` (the
  optional `runner-failure.json`) hold the same keyless grant. The other roles
  remain as described above: their missing-key paths are reachable only on
  corrupt state, and `zone-set` already tolerates the 403 in code.
* **Excess grants kept** (not used by the code today, harmless, not in the
  required set): `run-read` `ssm:GetParameter` on the fallback flag;
  `run-reconciler` `states:DescribeExecution`; `demand-input` `ssm:GetParameter`
  on demand limits; `membership` `MemberIndex`; `planning-worker` SSM base URL.
* **Fargate task, execution, state-machine and AgentCore runtime roles** are not
  `ComponentFunction`s and were not audited here.

## Per-function table

"Granted?" is the state **before** this change. `no` rows were fixed.

### services/api

| function | command | resource / key used by code | granted? | fix |
|---|---|---|---|---|
| project | GetItem, PutItem | projects `PROJECT#<id>/META` | yes | kept, now exact actions |
| project | BatchGetItem | projects `PROJECT#<id>` (project access, member list) | **no** | added, LeadingKeys `PROJECT#*` |
| project | GetItem, PutItem, UpdateItem | projects `IDEMP#<sub>/KEY#<key>` | **no** (denied by `PROJECT#*`; no UpdateItem) | added, LeadingKeys `IDEMP#*` |
| project | Query | projects GSI1, `GSI1PK = PROJECTS` | **no** (denied by `PROJECT#*`) | LeadingKeys `PROJECTS` |
| project | Query | projects MemberIndex, `MemberPK = MEMBER#<sub>` | **no** (denied by `PROJECT#*`) | LeadingKeys `MEMBER#*` |
| project | Cognito | none sent | n/a | none granted |
| project-delete-api | BatchGetItem | projects `PROJECT#<id>`, `PROJECTDELETION#<id>` | **no** | added |
| project-delete-api | GetItem, PutItem, UpdateItem | projects `PROJECTDELETION#<id>/META` (record, transaction) | **no** (denied by `PROJECT#*`) | LeadingKeys `PROJECT#*`, `PROJECTDELETION#*` |
| project-delete-api | UpdateItem | projects `PROJECT#<id>/META` (`deleting`) | yes | kept |
| project-delete-api | Query | simulations ProjectItemsIndex `PROJECTITEMS#<id>` | yes | kept |
| project-delete-api | Invoke / GetParameter | worker function / `limits/maxProjectDeletionSeconds` | yes | kept |
| project-delete-worker | Query, GetItem, UpdateItem, DeleteItem, BatchWriteItem | both tables, base partition and ProjectItemsIndex | yes | none |
| project-delete-worker | ListBucket, DeleteObject(s) | `projects/<id>/` prefix, `projects/*` | yes | none |
| membership | GetItem, PutItem, DeleteItem, Query | projects `PROJECT#<id>` (`MEMBER#<sub>` items) | yes | none |
| membership | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| membership | GetItem, PutItem, UpdateItem | projects `IDEMP#<sub>` (POST members) | **no** (UpdateItem) | added |
| membership | ListUsers, AdminListGroupsForUser | user pool | yes | none |
| area | GetItem, Query, PutItem, UpdateItem | projects `PROJECT#<id>` areas | yes | none |
| area | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| area | GetObject | `…/revisions/<net>/boundary.geojson` (read-back after a 412) | **no** | added |
| area | PutObject, StartExecution, GetParameter | boundary key, networkPrep machine, `limits/maxStudyAreaKm2` | yes | none |
| version | GetItem, Query, PutItem, UpdateItem | `PROJECT#<id>`, `SCENARIO#<id>` | yes | none |
| version | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| version | GetObject | `…/revisions/<net>/roads.geojson` (`loadRoads`) | **no** | added |
| version | Get/PutObject, GetObject | scenario version, id index, demand manifest | yes | none |
| artifact-access | GetItem | `PROJECT#<id>`, `SCENARIO#<id>` | yes | none |
| artifact-access | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| artifact-access | GetObject (HeadObject, presign) | `…/scenarios/*/versions/*/interventions.json` | **no** | added `scenarioVersion` |
| artifact-access | GetObject (HeadObject, presign) | `projects/*/demand/<id>/manifest.json` (`demandManifestKey`, `GET …/demand-revisions/{id}/artifacts/manifest`) | **no** (presign 403) | added (IR-039) |
| artifact-access | ListBucket | bucket, keyless (`Null s3:prefix = true`): makes `HeadObject` on a missing artifact (for example `network-geometry.json` of an older revision) return 404, not 403 | **no** (root cause of dev 500 `DEPENDENCY_ACCESS_DENIED`) | added (IR-041); lets the role list all key names, no prefixed listing |
| zone-set | GetItem, PutItem, Query | `PROJECT#<id>` | yes | none |
| zone-set | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| zone-set | UpdateItem | projects `IDEMP#<sub>` (idempotency completion) | **no** | added |
| zone-set | Query | projects GSI1 `AREA#<id>#ZONESETS` | **no** | added, LeadingKeys `AREA#*#ZONESETS` |
| demand-input | GetItem, PutItem, UpdateItem | `PROJECT#<id>` | yes | none |
| demand-input | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| demand-input | Query | projects GSI1 `ZONESET#<id>#DEMANDS` | **no** | added, LeadingKeys `ZONESET#*#DEMANDS` |
| demand-input | GetObject | `…/demand-builds/<id>/…` (read-back after a 412) | **no** | added `demandBuild` |
| approval | GetItem, PutItem, UpdateItem | `PROJECT#`, `SCENARIO#`, `PROPOSAL#`, `IDEMP#` | yes | none |
| approval | BatchGetItem | projects `PROJECT#<id>` | **no** | added |
| approval | GetObject | `…/revisions/<net>/roads.geojson` | **no** | added |
| allowlist-admin | GetItem, PutItem, UpdateItem | projects `IDEMP#<sub>` (POST /admin/users, disable, enable) | **no** (no DynamoDB at all) | added, LeadingKeys `IDEMP#*` |
| allowlist-admin | Cognito Admin\* / ListUsers | user pool | yes | none |
| orphan-sweeper | GetItem | `PROJECT#`, `PLANREQ#`, areas, zone sets, `SCENARIO#` | yes | none |
| orphan-sweeper | Query | projects ProjectItemsIndex `PROJECTITEMS#<id>` | **no** (index ARN absent) | added |
| orphan-sweeper | BatchGetItem | projects `EVALREQ#<id>` | **no** | added, LeadingKeys `EVALREQ#*` |
| orphan-sweeper | ListBucket, DeleteObject | prefix `projects/`, network/zone-set/version keys | yes | none |
| network-prep-failure | UpdateItem | `PROJECT#<id>` | yes | none |
| demand-build-failure | UpdateItem | `PROJECT#<id>` (build item, study area `defaultDemand`) | yes | none |
| demand-build-failure | GetItem | `PROJECT#<id>` (build item, zone set pointer, study area; `failDefaultDemandOfBuild`) | **no** | added, LeadingKeys `PROJECT#*` (IR-037) |
| default-demand, default-demand-trigger | GetItem, PutItem, UpdateItem | `PROJECT#<id>` (study area, zone set pointer, demand build); no Query, no ConditionCheckItem | **no** (new) | added, LeadingKeys `PROJECT#*` (IR-037) |
| default-demand | BatchGetItem, GetItem/PutItem/UpdateItem | projects `PROJECT#<id>`, `IDEMP#<sub>` (pipeline access, idempotency gate) | **no** (new) | added (IR-037) |
| default-demand, default-demand-trigger | GetObject | `…/revisions/<net>/network-id-index.json`, `feature-index.json`; `…/zone-sets/<id>/…` (read-back) | **no** (new) | added (IR-037) |
| default-demand, default-demand-trigger | PutObject | `…/zone-sets/<id>/…`, `…/demand-builds/<id>/inputs.json` | **no** (new) | added (IR-037) |
| default-demand, default-demand-trigger | ListBucket | bucket, keyless (`Null s3:prefix = true`): makes a missing `zone-sets/<id>/manifest.json` read return 404, not 403 | **no** (root cause of dev `INTERNAL_ERROR`) | added (IR-038); lets the role list all key names, no prefixed listing |
| default-demand, default-demand-trigger | StartExecution | DemandBuild machine only | **no** (new) | added (IR-037) |
| network-prep-machine | InvokeFunction | `default-demand-trigger` | **no** (new) | added (IR-037) |
| run-machine | TagResource | `task/<sim cluster>/*`, `ecs:CreateAction = RunTask` (`SumoTask` passes `Tags` and `PropagateTags`) | **no** (dev `ECS.AccessDeniedException`) | added (IR-040) |

### services/simulation

| function | command | resource / key used by code | granted? | fix |
|---|---|---|---|---|
| run-create | GetItem | projects `PROJECT#`, `SCENARIO#`; simulations `RUN#`, `IDEMP#` | yes | none |
| run-create | TransactWriteItems (PutItem x2, UpdateItem x2, ConditionCheckItem) | simulations `RUN#`, `IDEMP#`, `LIMITS`, `USER#`; projects `PROJECT#` check | yes | none |
| run-create | GetObject / PutObject / DeleteObject | network + demand manifests, `runs/<id>/inputs/…` | yes | none |
| run-create | StartExecution, GetParameter, Publish | run machine, `limits/*` + fallback flag, run topics | yes | none |
| run-read | GetItem, Query | projects, simulations, `SCENARIO#` on projects, simulations GSI1 | yes | none |
| run-read | GetObject | `runs/<id>/outputs/…` | yes | none |
| run-cancel | GetItem, UpdateItem (transaction), StopExecution, StopTask, Publish | as granted | yes | none |
| run-validator | GetItem, UpdateItem, GetObject, Publish | as granted | yes | none |
| run-finalizer | GetItem, UpdateItem, GetObject, GetParameter (prices), Publish | as granted | yes | none |
| run-finalizer | GetObject | `projects/*/areas/*/revisions/*/network-geometry.json`, read by `readGeometryTlsIds` for the signal tlsId cross-check | **no** | added (IR-042); this single key pattern only, no write |
| run-finalizer | ListBucket | bucket, keyless (`Null s3:prefix = true`): makes a missing `runner-failure.json` read return 404 so the default failure applies | **no** | added (IR-041); lets the role list all key names, no prefixed listing |
| run-failure-handler | GetItem, UpdateItem, StopTask, GetParameter (prices), Publish | as granted | yes | none |
| run-reconciler | GetItem, UpdateItem, Publish | as granted | yes | none |

### services/comparison, services/realtime

| function | command | resource / key used by code | granted? | fix |
|---|---|---|---|---|
| comparison | GetItem | projects `PROJECT#`, `SCENARIO#`, `COMPARISON#`; simulations `RUN#` | yes | none |
| comparison | TransactWriteItems (PutItem `COMPARISON#`, ConditionCheckItem `PROJECT#`) | projects | yes | none |
| comparison | Query | projects GSI1 `PROJECT#<id>#COMPARISONS` | yes | none |
| comparison | GetObject / PutObject / DeleteObject | run manifest, metrics, demand manifest, comparison result | yes | none |
| iot-authorizer | GetItem | simulations `RUN#<id>`, projects `PROJECT#<id>` (`META`, `MEMBER#`) | yes | none |

### services/agents

| function | command | resource / key used by code | granted? | fix |
|---|---|---|---|---|
| planning-api | GetItem, PutItem, Query, ConditionCheckItem | `PROJECT#`, `IDEMP#`, `PLANREQ#` | yes | none |
| planning-api | UpdateItem | rate counter `USER#`, `PLANREQ#` FAILED writes | **no** | added |
| planning-api | GetObject | `…/ai/<req>/result.json` (GET of a SUCCEEDED request) | **no** | added |
| planning-api | GetParameter, Invoke | `limits/maxAiRequestsPerUserPerDay`, planning worker | yes | none |
| planning-worker | GetItem, UpdateItem, ConditionCheckItem | `PLANREQ#`, `PROJECT#` | yes | none |
| planning-worker | PutItem | `PROPOSAL#<id>` (persist transaction) | **no** | added |
| planning-worker | GetObject | `…/revisions/<net>/network-id-index.json` | **no** | added |
| planning-worker | Put/DeleteObject, InvokeAgentRuntime | result key, planning runtime | yes | none |
| evaluation-api | GetItem, PutItem, Query, ConditionCheckItem | `PROJECT#`, `IDEMP#`, `COMPARISON#`, `EVALREQ#` | yes | none |
| evaluation-api | UpdateItem | `EVALREQ#` FAILED writes | **no** | added |
| evaluation-api | GetObject | `…/ai/evaluations/<id>/report.json` | **no** | added |
| evaluation-api | GetParameter, Invoke | limits, evaluation worker | yes | none |
| evaluation-api | GetParameter | `evaluation/apiBaseUrl` (`api/handler.py` `_build_deps`) | **no** | added |
| evaluation-worker | GetItem, UpdateItem, ConditionCheckItem | `EVALREQ#`, `PROJECT#` | yes | none |
| evaluation-worker | PutItem | evaluation key + list entry (persist transaction) | **no** | added |
| evaluation-worker | Put/DeleteObject, InvokeAgentRuntime, GetParameter | report key, evaluation runtime, API base URL | yes | none |

## Findings outside IAM (reported, not changed)

* AI function environments do not match what the Python handlers read.
  Handlers need `PLANNING_WORKER_FUNCTION`, `EVALUATION_WORKER_FUNCTION`,
  `LIMITS_PARAMETER_PREFIX`, `PLANNING_RUNTIME_ARN`, `EVALUATION_RUNTIME_ARN`,
  `BEDROCK_MODEL_ID` and (evaluation API) `API_BASE_URL_PARAMETER`; `api-stack.ts`
  sets `AI_WORKER_FUNCTION`, `AGENT_RUNTIME_ARN`, `AGENT_RUNTIME_ID` and
  `API_BASE_URL_PARAMETER` on the workers only.
* `lib/routes.ts` omits routes the handlers serve (`GET …/areas`, scenario and
  version reads, the four `…/artifacts/{role}` routes) and maps `…/demand-switch`
  to `demand-input`, whose dispatcher does not contain it (`version` serves it).

## AI Helper (IR-045)

| Role | Actions | Resource | Condition | Why |
|---|---|---|---|---|
| helper | BatchGetItem | Projects_Table | `LeadingKeys PROJECT#*` | project and membership access read of a project-scoped route |
| helper | GetItem, PutItem, UpdateItem | Projects_Table | `LeadingKeys IDEMP#*` | idempotency record of chat and memory clear |
| helper | InvokeAgentRuntime | planning runtime and `<arn>/runtime-endpoint/*` | none | forward the call; no other runtime, no model access |
| planning-runtime | InvokeModel, InvokeModelWithResponseStream | Helper inference profile and its three foundation-model ARNs | `StringEquals bedrock:GuardrailIdentifier` = `<Helper guardrail ARN>:<pinned version>` | Helper model, listed apart from the planner model; allowed only when the call names the pinned guardrail version |
| planning-runtime | ApplyGuardrail | Helper guardrail ARN (no version suffix, no wildcard) | none | apply the Helper guardrail to chat input and output |
| planning-runtime | CreateEvent, ListEvents, GetEvent, DeleteEvent, ListSessions, RetrieveMemoryRecords, ListMemoryRecords, GetMemoryRecord, DeleteMemoryRecord | Helper Memory ARN | none | short-term events, long-term records, clear. `DeleteEvent` is called by the Strands `AgentCoreMemorySessionManager` (bedrock-agentcore 1.25.0), which updates a message as CreateEvent then DeleteEvent of the old event, and deletes the new event on rollback; scoped to the one Helper Memory ARN |

`helper` holds no S3, no Bedrock model and no plain `GetItem` on `PROJECT#` items:
`services/api` reads project access with one `BatchGetItem` and nothing else.
The guardrail condition limits the Helper model grant only. If `helperBedrockModelArns` names a model
that `bedrockModelArns` also grants (the demo placeholder does), the planner statement still allows
that model without a guardrail, so the condition enforces nothing there. Give the Helper a model the
planner does not hold, or accept that the guardrail is applied by the runtime code, not by IAM.
