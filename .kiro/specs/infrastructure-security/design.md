# Design Document: infrastructure-security

## Overview

`infrastructure-security` is the AWS CDK v2 TypeScript app in `infrastructure/cdk` (package `@simtj/infrastructure`, selected with `pnpm --filter infrastructure`), the CI and deploy workflows in `.github/`, and the operator scripts in `scripts/`. It provisions every resource that the runtime code of the other specs runs on, draws the IAM boundary around each component, sets the cost caps, and gates every deploy behind a human. It writes no handler, container or agent code.

Gate G1 for this spec: `pnpm --filter infrastructure synth -c env=dev` and `-c env=demo` exit 0 with no AWS credentials, and `pnpm test` runs one assertion test file per stack.

**Post-design amendment (2026-10-31, requirements A-42 to A-46 and the runtime-name fix).** The requirements now carry the IS-8, IS-9 and IS-11 decisions (21.16, 21.23, 21.26, 12.3, 10.4), the AI worker settings (5.10, 5.15), worker-only `InvokeAgentRuntime` (3.9), product agent runtimes with no data permission and an allowlisted access-token header (13.1, 13.5, 13.10), the AgentCore underscore name exception (8.5, 13.1), and project deletion (Requirement 22). This design covers them in place: IS-8, IS-9 and IS-11 are resolved; decisions IS-12 to IS-16 are new; the project-scoped index `ProjectItemsIndex` is added to both tables; the Limits_Parameter `maxProjectDeletionSeconds` is added; the function inventory, route table, permission table, lint rules and Request_Register gain the deletion and AI rows; Properties 6 and 11 are widened and Properties 20 to 22 are new.

**Post-tasks amendment (2026-10-31, requirements A-48).** The cross-spec follow-ups from the tasks pass are applied in place: the Simulations_Table `ProjectItemsIndex` projects `status` (`INCLUDE`, 9.12); the `approval` role reads the Source_Version item, its `interventions.json` and the proposal item (3.14); seven Project_Writer roles get `dynamodb:ConditionCheckItem` on the Projects_Table limited to `PROJECT#*` leading keys (3.15); `comparison`, `planning-worker` and `evaluation-worker` get Self_Cleanup `s3:DeleteObject` on their own key patterns only, and `PROJECT_DELETE_EXCLUSIVE` admits exactly those (3.16, 22.6); `comparison` gets `Query` on `projects/index/GSI1` and `PROJECT_ITEMS_PK_ATTRIBUTE` (3.17, 3.18), which closes the IR-014 blocked index and Cross-spec gap G-10. Rows IR-005, IR-010, IR-012, IR-014, IR-015 and IR-016 record these as accepted amendments; Properties 11 and 12 cover the new criteria.

The design rests on six mechanisms:

1. **One validated configuration object.** `lib/config.ts` exports the pure function `loadConfig(context, processEnv)`. It reads every CDK context key once, applies defaults, validates every rule from the requirements and throws `ConfigError` with the exact message `SIMTJ_CONFIG_INVALID: <key>` or `SIMTJ_CONFIG_MISSING: <key>`. Stacks receive the frozen `InfraConfig` and never call `tryGetContext` themselves.
2. **One permission table.** `lib/permissions.ts` declares every Component_Role statement as data, with the requesting spec and the Request_Register `requestId`. Stacks turn entries into IAM policies through one helper. A pure linter (`lintPermissions`) enforces the IAM rules of Requirements 3, 5, 9, 14 and 20 on that data, and a per-role snapshot test (3.12) compares the synthesized policy with the table.
3. **S3 prefixes come from the Key_Builder.** IAM resource patterns are derived from the `@simtj/contracts` Key_Builder template table by replacing each `{placeholder}` with `*`. No S3 prefix is typed by hand in this package. This resolves the zone set prefix conflict (see "Zone set key prefix").
4. **Synth never needs credentials.** No `fromLookup`, no `Vpc.fromLookup`, no hosted-zone lookup, no AZ lookup. Hosted zones are referenced with `HostedZone.fromHostedZoneAttributes`, AZs with `Fn::GetAZs`, and every value that only exists at deploy time (hosted zone IDs, image digests, tile key) synthesizes as the placeholder `UNSET`, which the deploy gates reject.
5. **Pure planners behind side-effecting constructs.** The DNS record set, the Content-Security-Policy, the callback URLs, the SPA path rewrite, the teardown order and the fallback seeder check are pure functions. Stacks call them; property tests exercise them directly.
6. **Deploys happen only through a human.** The package has no `deploy` script. `scripts/deploy.sh` needs an interactive terminal and the typed environment name. `.github/workflows/deploy.yml` runs only on `workflow_dispatch`, prints `cdk diff` in a job without write access, and deploys in a second job behind a GitHub environment with required reviewers.

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Versions marked "pinned at implementation" are resolved to one exact version in `pnpm-lock.yaml` and recorded in the PR.

| Finding | Source | Design consequence |
|---|---|---|
| A user created with `AdminCreateUser` and no `TemporaryPassword` in a pool where email OTP is available goes straight to `CONFIRMED`, not `FORCE_CHANGE_PASSWORD`. The request must carry every required attribute. Auto-generated passwords are not allowed when a passwordless factor is available. | [Cognito: creating user accounts as administrator](https://docs.aws.amazon.com/cognito/latest/developerguide/how-to-create-user-accounts.html) | Resolves A-30: the First_Admin_Script and the Allowlist_Admin_Function create users with `email` and `email_verified=true` and no password, and those users sign in with `EMAIL_OTP` with no extra step. The E2E_Users_Script must pass an explicit temporary password and then call `AdminSetUserPassword --permanent`. |
| With `EmailSendingAccount` `DEVELOPER`, Cognito sends through SES on your behalf and creates a service-linked role for it. `SourceArn` must name a verified address or an address in a verified domain, and a domain-based `SourceArn` can only be set through the API. | [Cognito API: EmailConfigurationType](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_EmailConfigurationType.html) | Same-account sending works through the service-linked role, so the identity policy of 14.23 is a narrowing control, not a prerequisite (A-31). The "verified" wording drives R-11 handling (decision IS-3). |
| Cognito and SES do not support cross-account integration. | [AWS re:Post: integrate SES with Cognito](https://repost.aws/knowledge-center/cognito-user-pool-ses-integration) | The Ses_Identity must live in the Environment account. With A-01 (one account) this holds for both Environments. |
| Managed login text cannot be localized through branding. Language is chosen by a `lang` query parameter on the managed login URL. | [Cognito: branding editor](https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-brandingeditor.html), [Cognito: managed login branding](https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-branding.html) | The WHERE condition of 14.6 is false: the Auth_Stack creates one branding resource with Cognito-provided values and no per-language configuration. `web-shell-auth` passes `lang` on the authorization request (A-27). |
| An AgentCore runtime with a custom JWT authorizer rejects SigV4-signed calls, and IAM SigV4 is the alternative inbound mode. Calls carrying the runtime user-ID header also need `bedrock-agentcore:InvokeAgentRuntimeForUser`. | [AgentCore: inbound and outbound auth](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-oauth.html), [aws-samples issue #159](https://github.com/aws-samples/agents4energy/issues/159) | The runtimes use IAM inbound auth only (13.7). The caller's Cognito token reaches the runtime in an allowlisted custom header instead of as an inbound bearer (13.10, G-08 resolved). |
| Custom request headers whose names start with `X-Amzn-Bedrock-AgentCore-Runtime-Custom-` are passed to the runtime only when listed in the runtime's request header allowlist. | [AgentCore: header allowlist](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-header-allowlist.html) | `CfnRuntime` `RequestHeaderConfiguration.RequestHeaderAllowlist` is exactly `[Access_Token_Header]` on both runtimes (13.10). The property name is checked at the first synth against the pinned `aws-cdk-lib` and recorded in the PR. |
| The `CreateAgentRuntime` API restricts runtime names to `[a-zA-Z][a-zA-Z0-9_]{0,47}`. | [AgentCore API: CreateAgentRuntime](https://docs.aws.amazon.com/bedrock-agentcore-control/latest/APIReference/API_CreateAgentRuntime.html) | Runtime names are `simtj_<env>_planning` and `simtj_<env>_evaluation`, the only exception to 8.5; their ECR repositories keep `simtj-<env>-` (13.1). |
| Lambda asynchronous invocation retries an event up to 2 times by default; `MaximumRetryAttempts` can be 0, and an on-failure destination receives the event record after the last attempt. | [Lambda: asynchronous invocation](https://docs.aws.amazon.com/lambda/latest/dg/invocation-async.html) | AI workers and the Project_Delete_Worker use `EventInvokeConfig` with an SQS on-failure destination; AI workers set `MaximumRetryAttempts: 0` (5.15). |
| `AWS::BedrockAgentCore::Runtime` exists in CloudFormation, with an authorizer configuration, container artifact and role. | [CloudFormation: AWS::BedrockAgentCore::Runtime](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrockagentcore-runtime.html) | The Agents_Stack uses the L1 `CfnRuntime` (R-01 in requirements). |

Facts used without a new search, each checked at the first synth or first dev deploy and recorded in the PR: CDK `UserPool` supports `featurePlan`, `signInPolicy.allowedFirstAuthFactors` and `ManagedLoginVersion.NEWER_MANAGED_LOGIN`; `Runtime.NODEJS_24_X` exists in the pinned `aws-cdk-lib` (requirements R-02); Step Functions ECS `.sync` integrations need `events:PutTargets`, `events:PutRule` and `events:DescribeRule` on the managed rule `StepFunctionsGetEventsForECSTaskRule`; Lambda `LoggingConfig` accepts a custom log group; CloudFront Functions run the `cloudfront-js-2.0` runtime at viewer request.

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| IS-1 | Account layout (A-01) | One account, two Environments, isolated by Env_Prefix, tags and env-scoped ARNs. `devAccount`/`demoAccount` support stays in `loadConfig` (8.8). | Two accounts give real blast-radius isolation and remove the shared SES identity and IoT logging singletons (IS-5), at the cost of two bootstraps and two hosted-zone delegations. |
| IS-2 | Fargate networking (A-08) | Public subnets in 2 AZs, public IP, security group with no inbound and egress TCP 443 only, S3 and DynamoDB gateway endpoints, no NAT. VPC flow logs for `REJECT` only. | Private subnets with interface endpoints for ECR (2), Logs, IoT data and STS: about 5 endpoints × 2 AZs ≈ USD 70/month in `us-west-2` (hypothesis, measured from the bill). |
| IS-3 | Unverified new Ses_Identity on first deploy (R-11) | **Verification waiter in the Auth_Stack.** Only WHERE the stack creates the domain identity and `sesHostedZoneId` is set, a custom resource (`SesVerificationWaiter`, Provider framework, `totalTimeout` 60 minutes) polls `GetEmailIdentity` until verification and DKIM are `SUCCESS`; the user pool email configuration depends on it. With `sesExistingIdentity=true` (the likely case, because the Kork_App may already own `forkork.com`) no waiter exists. At the first `dev` deploy we record whether Cognito accepts an unverified `SourceArn`; if it does, the waiter is removed in a follow-up PR. | A separate email stack deployed before the Auth_Stack changes Requirement 1.1. A two-step deploy with `COGNITO_DEFAULT` first violates 14.22 for the first deploy. |
| IS-4 | One task definition per job | **Two task definitions** on the SUMO image, `network-prep` and `demand-build`, each with its own task role and execution role, each driven by its own Step Functions Standard state machine (`SimTJ-<Env>-NetworkPrep`, `SimTJ-<Env>-DemandBuild`). This answers `geospatial-persistence` A-02 and `synthetic-demand` A-01. | One shared task with one role merges the write prefixes of network revisions and demand revisions, which breaks 3.1. Starting the task with `ecs:RunTask` from Lambda gives no timeout enforcement and no catch path, so a crashed task would leave a study area `PREPARING`. |
| IS-5 | IoT Core logging is an account singleton (12.6) | The context key `iotLoggingOwner` (`dev` or `demo`, committed in `cdk.json`, default `demo`) chooses the one Environment whose Realtime_Stack creates `AWS::IoT::Logging` at `ERROR`, its role and the `AWSIotLogsV2` log group with that Environment's retention. The other Environment creates none. If the Kork_App already configures IoT logging in the account, set `iotLoggingOwner` to `none` and record the existing level in the README. | Two `AWS::IoT::Logging` resources in one account and region fail the second deploy. |
| IS-6 | AgentCore runtime before its image exists | ECR repositories stay in the Agents_Stack (13.1). At the first `dev` deploy we record whether `CreateAgentRuntime` accepts a digest that is not yet pushed. If it does not, a requirements amendment moves the three ECR repositories into a new `SimTJ-<Env>-Images` stack deployed first (changes 1.1 and 13.1). | A "repositories only" deploy mode contradicts 15.6. |
| IS-7 | Pre token generation trigger event version | `V2_0`, which the Essentials plan supports and which applies `groupsToOverride` to both ID and access tokens. `geo-agent` writes the handler against the V2 event shape. | `V1_0` is enough for ID tokens; the HTTP API authorizer and IoT authorizer read the access token. |
| IS-8 | Runtime_Config field names | Follow `web-shell-auth`'s Runtime_Config (its glossary): `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode`, `emailSandbox`, optional `terrainSourceUrl`, plus `envName` (realtime-mqtt A-02). **Resolved:** Requirement 21.16 and 21.23 now use these names (A-42). | Writing both `apiUrl` and `apiBaseUrl` fails a strict schema. |
| IS-9 | IoT publish ARN for the SUMO task (12.3) | Follow `realtime-mqtt`, which owns topic names: `arn:aws:iot:<region>:<account>:topic/simtj/<env>/projects/*/runs/*`. **Resolved:** Requirement 12.3 now names this pattern (A-43). Property 21 checks it against generated topics. | Keeping the old pattern makes every runner publish fail with an authorization error. |
| IS-10 | ADR number for web hosting | ADR-011. `docs/BeforeDeployment.md` already reserves ADR-010 for MapTiler, while requirements A-11 names the hosting decision ADR-010. | Renumber MapTiler instead. Either way, one document changes. |
| IS-11 | Python Lambdas for the AI APIs | `planning-api`, `planning-worker`, `evaluation-api` and `evaluation-worker` run `python3.12` on `arm64` from `services/agents/*` build outputs (`ai-planning-agent` A-02, `ai-evaluation-agent` A-03). **Resolved:** Requirement 10.4 now lists them, and 5.15 sets the workers to 290 s with 0 async retries (A-44). | Moving them to `services/api` changes ownership to `geo-agent`. |
| IS-12 | Project-scoped index (geo A-35, data-contracts 26.15) | **`ProjectItemsIndex`** on both the Projects_Table and the Simulations_Table, partition key attribute **`ProjectItemsPK`** (string, value `PROJECTITEMS#<projectId>` from `projectItemsPartitionValue`), no sort key, projection `KEYS_ONLY` on the Projects_Table and `INCLUDE` [`status`] on the Simulations_Table (9.12, A-48), so the active-run check reads run status from the index without a `GetItem` per run. The index is sparse: only items that carry `ProjectItemsPK` appear. Every project-owned item carries it (owning specs); the Project_Deletion_Record (`PROJECTDELETION#<projectId>` / `META`) must not, so the cascade never deletes its own audit record. `KEYS_ONLY` returns `PK` and `SK`, which is all `BatchWriteItem` delete requests need. Names are exported as constants from `lib/table-schema.ts` so handler specs can copy them into their config through an environment variable (`PROJECT_ITEMS_INDEX_NAME`). Requirement 9.12 names the index (A-47). | A sort key (for example the item type) adds nothing to a delete-all query and forces every owning spec to agree on its values. `ALL` projection doubles storage cost for no reader. |
| IS-13 | Active-run check before deletion (geo 29.4) | The Project_Delete_Api_Function also gets `dynamodb:Query` on `simulations/index/ProjectItemsIndex` (read-only), so it can refuse with `PROJECT_HAS_ACTIVE_RUNS`. **Resolved:** Requirement 22.3 now allows this read (A-47); the entry is active in IR-019 and synthesized. | Mirroring run status into the Projects_Table makes `services/simulation` write a second table on every transition. |
| IS-14 | Membership_Service Cognito reads (geo A-34, GP-11) | The `membership` role gets `cognito-idp:ListUsers`, `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser` on the user pool ARN, all read-only. **Resolved:** Requirements 3.13 and 14.33 now allow these three read-only actions on `membership` (A-47); they are active in IR-003, and the lint rule `COGNITO_ADMIN_SCOPE` admits them on `membership` only. | Dropping `email`, `displayName` and `role` from the member list reverts geo A-34. |
| IS-15 | `maxProjectDeletionSeconds` vs the worker timeout | Limits_Parameter `maxProjectDeletionSeconds`, default 900, range 60..900, and `loadConfig` also requires it to be ≤ `projectDeleteTimeoutSeconds` (22.7), else `SIMTJ_CONFIG_INVALID: limits.maxProjectDeletionSeconds`. The worker (geo) must stop issuing deletes early enough to write `FAILED` before the Lambda timeout; with both at 900 that margin is the worker's own (Cross-spec gap G-17). | Defaulting the limit to 870 contradicts the 900 that geo and data-contracts record. |
| IS-16 | AgentCore runtime API base URL (PA-13, EA-17) | The Api_Stack writes `/simtj/<env>/planning/apiBaseUrl` and `/simtj/<env>/evaluation/apiBaseUrl` (String, value `apiBaseUrl` of 21.16). Each runtime role gets `ssm:GetParameter` on its own parameter only, by a name-built ARN, so the Agents_Stack takes no Api_Stack reference and no stack cycle appears. | A runtime environment variable needs the Api_Stack output at Agents_Stack synth time, which makes Agents ↔ Api a cycle. |

## Architecture

### Stacks and dependency order

```mermaid
flowchart TB
  subgraph shared["once per account"]
    ci["SimTJ-Shared-CiAccess<br/>OIDC provider, deploy roles, diff role"]
  end
  subgraph use1["us-east-1"]
    cert["SimTJ-&lt;Env&gt;-WebCert<br/>ACM cert (web, P1 auth)"]
  end
  subgraph region["resolved region"]
    net["Network<br/>VPC, SG, gateway endpoints"]
    sto["Storage<br/>Artifact_Bucket"]
    meta["Metadata<br/>Projects, Simulations tables,<br/>ProjectItemsIndex"]
    cost["Cost<br/>Budget, Limits_Parameters, Fallback_Flag"]
    auth["Auth<br/>user pool, groups, clients, SES, Pre_Token_Trigger"]
    agents["Agents<br/>2 AgentCore runtimes, 2 ECR repos"]
    sim["Simulation<br/>cluster, 3 task defs, 3 state machines,<br/>run + lifecycle Lambdas, SUMO ECR"]
    rt["Realtime<br/>IoT authorizer, IoT logging (owner env)"]
    api["Api<br/>HTTP API, JWT authorizer, API Lambdas,<br/>AI workers, project delete worker"]
    web["Web<br/>Web_Bucket, CloudFront, records, config.json"]
    obs["Observability<br/>alarm topic, alarms"]
  end
  net --> sim
  sto --> sim
  meta --> sim
  cost --> sim
  meta --> rt
  auth --> rt
  cost --> api
  auth --> api
  sim --> api
  agents --> api
  sto --> api
  meta --> api
  cert -->|crossRegionReferences| web
  api --> web
  auth --> web
  rt --> web
  cost --> web
  api --> obs
  sim --> obs
  auth --> obs
  meta --> obs
  rt --> obs
```

Deploy order follows the arrows. Teardown is the reverse order (Requirement 17.2, Property 17). Every per-Environment stack is a subclass of `SimtjStack` (below), which sets `env`, tags, the AZ override and the cdk-nag aspect. The Agents_Stack has no data-store dependency, because the runtimes hold no S3 or DynamoDB permission (13.1, 13.5); it reads the API base URL from an SSM parameter the Api_Stack writes (IS-16), referenced by name, not by stack output.

### Request path at runtime

```mermaid
flowchart LR
  browser["Browser"] -->|HTTPS| cf["CloudFront<br/>Web_Distribution"]
  cf -->|OAC sigv4| wb[("Web_Bucket")]
  browser -->|Managed_Login, EMAIL_OTP| cog["Cognito user pool"]
  cog -->|pre token V2| pt["Pre_Token_Trigger"]
  cog -->|DEVELOPER email| ses["SES identity forkork.com<br/>config set simtj-env-auth-email"]
  ses -->|BOUNCE, COMPLAINT| sns["Email_Events_Topic"]
  browser -->|JWT| apigw["HTTP API<br/>JWT authorizer"]
  apigw --> lam["API Lambdas<br/>(one role each)"]
  lam --> ddb[("Projects / Simulations")]
  lam --> s3[("Artifact_Bucket")]
  lam -->|StartExecution| sfnRun["Simulation SM"]
  lam -->|StartExecution| sfnPrep["NetworkPrep SM / DemandBuild SM"]
  lam -->|async invoke| wk["planning-worker / evaluation-worker<br/>project-delete-worker"]
  wk -->|InvokeAgentRuntime + access-token header| ac["AgentCore runtimes"]
  ac -->|caller token| apigw
  wk -->|ListBucket, DeleteObject, Query, BatchWriteItem| s3
  ac --> br["Bedrock inference profile"]
  sfnRun -->|ecs:runTask.sync| sumo["SUMO task"]
  sfnPrep -->|ecs:runTask.sync| prep["network-prep / demand-build task"]
  sumo -->|iot:Publish| iot["IoT Core"]
  browser -->|WSS + token| iot
  iot --> authz["IoT custom authorizer"]
```

### Synth-time configuration flow

```mermaid
flowchart LR
  cdkjson["cdk.json<br/>context.environments.dev / .demo"] --> merge
  cli["-c key=value"] --> merge
  procenv["CDK_DEFAULT_REGION, AWS_REGION,<br/>CDK_DEFAULT_ACCOUNT"] --> merge
  merge["loadConfig(context, env)<br/>pure, throws ConfigError"] --> cfg["InfraConfig (frozen)"]
  cfg --> stacks["stack constructors in bin/app.ts"]
  contracts["@simtj/contracts<br/>Key_Builder templates, ROLES"] --> prefixes["lib/s3-prefixes.ts"]
  prefixes --> perms["lib/permissions.ts"]
  perms --> lint["lintPermissions (test + synth)"]
  perms --> stacks
```

`loadConfig` also runs `lintPermissions(PERMISSIONS, cfg)` and throws `SIMTJ_CONFIG_INVALID: permissions` on any violation, so a bad table fails synth, not only the test run.

### Zone set key prefix

`data-contracts` design ("Cross-spec gaps found") flags that `geospatial-persistence` A-30 assumes `projects/{projectId}/areas/{areaId}/zones/{zoneSetRevisionId}/` while the Key_Builder (`zoneSetGeojsonKey`, `zoneSetTazKey`, `zoneSetManifestKey`, data-contracts 24.42) uses `projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/`. This design defers to the Key_Builder. Every IAM pattern for zone sets is `projects/*/areas/*/zone-sets/*`, derived from the template table, and the Request_Register rows IR-006 and IR-010 record that prefix. No `zones/` pattern exists. Property 12 fails if any key a builder produces is not covered by the role that owns it, so a later rename in `@simtj/contracts` breaks this package's tests instead of breaking production writes.

## Components and Interfaces

### Package layout

```
infrastructure/cdk/                       @simtj/infrastructure (repo-scaffold template, entry lib/)
├── package.json                          scripts: build, test, synth, diff only (15.1); dep @simtj/contracts (workspace)
├── cdk.json                              app + context.environments.{dev,demo} (no secrets, no zone IDs unless agreed)
├── README.md                             deploy prerequisites, first-deploy sequence, measured numbers (13.9, 20.12)
├── REQUESTS.md                           Request_Register (19.1)
├── bin/app.ts                            loadConfig → stacks → typed props (1.5)
├── guard/                                cfn-guard rules + guard/tests/*.yaml
├── lib/
│   ├── index.ts                          PACKAGE_NAME, resolveTargetRegion (from repo-scaffold), public re-exports
│   ├── config.ts                         loadConfig, ConfigError, InfraConfig, CONTEXT_KEYS
│   ├── naming.ts                         envPrefix(), lowerPrefix(), stackName(), checkPhysicalName() (8.5)
│   ├── table-schema.ts                   table, GSI1, MemberIndex and ProjectItemsIndex names and attributes (9.x, 9.12, IS-12)
│   ├── runtime-config.ts                 buildRuntimeConfig (21.16, 21.23)
│   ├── iam-match.ts                      iamGlobMatch for S3 and IoT resource patterns (Properties 12, 21)
│   ├── s3-prefixes.ts                    S3_PATTERNS derived from @simtj/contracts Key_Builder templates
│   ├── permissions.ts                    PERMISSIONS table + lintPermissions + toPolicyStatements
│   ├── iam-exceptions.ts                 unscoped actions with reasons (3.3)
│   ├── external-references.ts            resources referenced but not created by the app (1.6)
│   ├── nag-suppressions.ts               every cdk-nag suppression with rule ID and reason (3.11)
│   ├── limits.ts                         LIMIT_DEFINITIONS, resolveLimits
│   ├── dns-plan.ts                       planDnsRecords (14.45–14.49, 21.8, 21.9, 21.25)
│   ├── auth-urls.ts                      deriveAuthUrls (14.9)
│   ├── csp.ts                            buildCsp (21.14)
│   ├── asl-check.ts                      findValidationBypass (11.4)
│   ├── register.ts                       parseRegister, renderRegister, checkRegisterLinks (19.1, 19.5)
│   ├── aspects/                          tags.ts, log-groups.ts, nag.ts
│   ├── constructs/
│   │   ├── simtj-stack.ts                SimtjStack base class
│   │   ├── component-function.ts         ComponentFunction (Lambda + own role + own log group)
│   │   ├── fargate-job.ts                FargateJob (task def + task role + execution role + log group)
│   │   ├── job-state-machine.ts          JobStateMachine (Standard, runTask.sync, catch, hand-written role)
│   │   ├── ses-identity-policy.ts        AwsCustomResource for simtj-<env>-cognito-send (14.23, 14.50)
│   │   ├── ses-verification-waiter.ts    IS-3
│   │   └── iot-endpoint.ts               AwsCustomResource iot:DescribeEndpoint (A-39)
│   ├── web/spa-rewrite.js                CloudFront Function source (21.11, 21.12)
│   └── stacks/<name>-stack.ts + <name>-stack.test.ts   one pair per stack (1.7)
└── test/                                 cross-stack tests: no-literals, cdk-out scan, nag, register, scripts
```

`lib/**/*.test.ts` and `test/**/*.test.ts` run under the repo-scaffold Vitest config. The repo-scaffold `include` is `lib/**/*.test.ts`; this spec widens it to `['lib/**/*.test.ts', 'test/**/*.test.ts']` in its own `vitest.config.ts` (owned path).

### Base constructs and aspects

```ts
// lib/constructs/simtj-stack.ts
export interface SimtjStackProps { readonly config: InfraConfig; readonly ownerSpec?: OwnerSpec; readonly region?: string }
export abstract class SimtjStack extends Stack {
  constructor(scope: Construct, name: StackName, props: SimtjStackProps);
  /** Two AZs as Fn::Select over Fn::GetAZs, so Vpc never triggers an AZ lookup (1.4). */
  override get availabilityZones(): string[];
}

// lib/constructs/component-function.ts
export interface ComponentFunctionProps {
  readonly componentId: ComponentId;           // key into PERMISSIONS
  readonly codeDir: string;                    // build output dir of the owning package (19.4)
  readonly handler: string;
  readonly runtime: 'nodejs24.x' | 'python3.12';  // python3.12 only for the four AI functions (10.4)
  readonly timeoutSeconds: number;             // ≤ 29 behind API Gateway (5.10); 290 for AI workers (5.15); projectDeleteTimeoutSeconds for the delete worker (22.7)
  readonly memoryMiB?: number;
  readonly environment: Record<string, string>; // names and ARNs only (10.5); checked by assertNoSecretEnv
  readonly reservedConcurrency?: number;
  readonly asyncInvoke?: { readonly maxRetryAttempts: 0 | 1 | 2 };  // creates EventInvokeConfig + SQS on-failure destination (10.6)
}
export class ComponentFunction extends Construct {
  readonly fn: lambda.Function;                // arm64, loggingFormat JSON, app log level INFO (demo) / config (dev)
  readonly role: iam.Role;                     // one role per function (3.1), policy from PERMISSIONS only
  readonly logGroup: logs.LogGroup;            // retention 30 d dev / 90 d demo (5.12)
  readonly onFailureQueue?: sqs.Queue;         // set when asyncInvoke is set; SSE, TLS-only, retention 14 days
}
```

`ComponentFunction` throws at synth when `timeoutSeconds` > 29 for a function that has a route integration, unless its component ID is `planning-worker` or `evaluation-worker` (5.10 exception) — neither worker has a route, so the guard exists to stop a future route on them.

Aspects applied in `bin/app.ts` to every stack:

| Aspect | Effect | Requirement |
|---|---|---|
| `TagAspect` | `simtj:env`, `simtj:stack`, `simtj:owner-spec` on every taggable resource. `owner-spec` comes from the nearest construct carrying `ownerSpec` metadata, else `infrastructure-security`. | 5.4, 19.3 |
| `LogGroupAspect` | For every `AWS::Lambda::Function` without `LoggingConfig.LogGroup` (custom resource providers, `BucketDeployment`, auto-delete provider), creates `/aws/lambda/<Ref>` with Environment retention, sets `LoggingConfig` to that group and `LogFormat: JSON`, and adds the dependency so no implicit log group without retention appears. | 4.6, 5.12 |
| `AwsSolutionsChecks` (cdk-nag) + `NagSuppressions` from `lib/nag-suppressions.ts` | Fails synth on any unsuppressed error. | 3.11 |

### `bin/app.ts` wiring

```ts
const app = new App();
const cfg = loadConfig(app.node, process.env);            // throws ConfigError → synth exits non-zero
const p = (name: string) => `${cfg.envPrefix}${name}`;    // SimTJ-Dev-<Name>

new CiAccessStack(app, 'SimTJ-Shared-CiAccess', { config: cfg });  // once per account; ignores env-specific keys

const webCert = new WebCertStack(app, p('WebCert'), { config: cfg, region: 'us-east-1', crossRegionReferences: true });
const network = new NetworkStack(app, p('Network'), { config: cfg });
const storage = new StorageStack(app, p('Storage'), { config: cfg });
const metadata = new MetadataStack(app, p('Metadata'), { config: cfg });
const cost = new CostStack(app, p('Cost'), { config: cfg });
const auth = new AuthStack(app, p('Auth'), { config: cfg, authCertificate: webCert.authCertificate /* P1, optional */ });
const agents = new AgentsStack(app, p('Agents'), { config: cfg });   // no data-store props (13.1, 13.5); API URL via SSM name (IS-16)
const simulation = new SimulationStack(app, p('Simulation'), { config: cfg, vpc: network.vpc,
  taskSecurityGroup: network.taskSecurityGroup, artifactBucket: storage.artifactBucket,
  projectsTable: metadata.projectsTable, simulationsTable: metadata.simulationsTable, limits: cost.limits });
const realtime = new RealtimeStack(app, p('Realtime'), { config: cfg, userPool: auth.userPool,
  acceptedClientIds: auth.acceptedClientIds, projectsTable: metadata.projectsTable, simulationsTable: metadata.simulationsTable });
const api = new ApiStack(app, p('Api'), { config: cfg, userPool: auth.userPool, acceptedClientIds: auth.acceptedClientIds,
  artifactBucket: storage.artifactBucket, projectsTable: metadata.projectsTable, simulationsTable: metadata.simulationsTable,
  limits: cost.limits, fallbackFlag: cost.fallbackFlag, runFunctions: simulation.runFunctions,
  simulationStateMachine: simulation.runStateMachine, networkPrepStateMachine: simulation.networkPrepStateMachine,
  demandBuildStateMachine: simulation.demandBuildStateMachine, agentRuntimes: agents.runtimes });
const web = new WebStack(app, p('Web'), { config: cfg, certificate: webCert.webCertificate, crossRegionReferences: true,
  apiBaseUrl: api.apiBaseUrl, userPool: auth.userPool, publicClient: auth.publicClient, cognitoDomain: auth.cognitoDomainUrl,
  iotEndpoint: realtime.iotEndpointAddress, fallbackFlag: cost.fallbackFlag });
new ObservabilityStack(app, p('Observability'), { config: cfg, functions: [...auth.functions, ...api.functions,
  ...simulation.functions, ...realtime.functions], runStateMachine: simulation.runStateMachine,
  jobStateMachines: [simulation.networkPrepStateMachine, simulation.demandBuildStateMachine],
  httpApi: api.httpApi, tables: [metadata.projectsTable, metadata.simulationsTable],
  preTokenTrigger: auth.preTokenTrigger, sesConfigurationSetName: auth.configurationSetName, emailEventsTopic: auth.emailEventsTopic,
  projectDeleteFailureQueue: api.projectDeleteWorker.onFailureQueue! });
app.synth();
```

Every cross-stack value is a construct reference passed as a typed prop; CDK generates the exports (1.5). The literal `'us-east-1'` appears only here, and the no-literal test (8.4) allowlists exactly this occurrence with the reason "CloudFront accepts ACM certificates only from us-east-1". When the account is unresolved at synth, the Web_Cert_Stack and Web_Stack still carry explicit regions, which is what cross-region references need; the first credential-free synth verifies this (R-04).

### CDK context keys

`cdk.json` holds `context.environments.dev` and `context.environments.demo`. Resolution per key: `-c key=value` at the top level, then `environments[env][key]`, then the default. Lists given with `-c` are JSON strings. All validation lives in `loadConfig`; rules are checked in the order of this table, and the first failure is thrown.

| Key | Type, default | Rule → error | Req |
|---|---|---|---|
| `env` | `dev` \| `demo`, required | other or missing → `SIMTJ_CONFIG_INVALID: env` | 8.1 |
| `region` | string; then `CDK_DEFAULT_REGION`, then `AWS_REGION` | none set → `SIMTJ_CONFIG_MISSING: region` | 8.2 |
| `account` | 12 digits; then `CDK_DEFAULT_ACCOUNT`; may stay unresolved for synth | not 12 digits → `INVALID: account` | 8.3 |
| `devAccount`, `demoAccount` | 12 digits, optional | both set and `account` ≠ account of `env` → `INVALID: account` | 8.8 |
| `webDomainName` | lowercase DNS name, required | missing, bad, not strict subdomain of `webHostedZoneName`, or same in both env blocks → `INVALID: webDomainName` | 21.6 |
| `webHostedZoneName` | default `forkork.com` | not a lowercase DNS name → `INVALID: webHostedZoneName` | 21.8 |
| `webHostedZoneId` | default `sesHostedZoneId`, else `UNSET` | set and not `^Z[A-Z0-9]{1,31}$` → `INVALID: webHostedZoneId` | 21.7, 21.19 |
| `webOrigins` | string[], required | missing, contains `*` → `INVALID: webOrigins`; `demo` with `http` or localhost → same; not exactly `https://<webDomainName>` (+ `http://localhost:5173` in `dev` only) → same | 2.9, 14.10, 21.20 |
| `apiDomainName`, `authDomainName` | optional (P1) | not strict subdomain of `webHostedZoneName` → `INVALID: <key>` | 21.25 |
| `authDomainPrefix` | default `simtj-<env>-auth` | not `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$` or contains `aws`/`amazon`/`cognito` → `INVALID: authDomainPrefix` | 14.4 |
| `authCallbackPath`, `authLogoutPath` | `/auth/callback`, `/signed-out` | not starting with `/`, contains `//`, `?`, `#` or whitespace → `INVALID: <key>` | 14.9 |
| `refreshTokenValidityHours` | integer, default 12 | outside 1..720 → `INVALID: refreshTokenValidityHours` | 14.12 |
| `sesSenderDomain` | optional; `forkork.com` committed for both | not lowercase DNS name with ≥ 2 labels → `INVALID: sesSenderDomain` | 14.46 |
| `sesSenderLocalPart` | default `noreply` | not 1–64 of `[a-z0-9._-]`, alnum at both ends → `INVALID: sesSenderLocalPart` | 14.53 |
| `sesSenderEmail` | fallback only | domain unset and missing → `MISSING: sesSenderEmail`; set and malformed → `INVALID: sesSenderEmail` | 14.19, 14.20 |
| `sesExistingIdentity` | boolean, default `false` | committed blocks share `sesSenderDomain` and neither is `true` → `INVALID: sesExistingIdentity` | 14.52 |
| `sesHostedZoneId` | optional at synth | set and not `^Z[A-Z0-9]{1,31}$` → `INVALID: sesHostedZoneId` | 14.54, 14.55 |
| `sesRequireProductionAccess` | boolean, default `false` | — (read by deploy gates) | 14.29 |
| `sesDailySendAlarmThreshold` | integer, default 160 | < 1 → `INVALID: sesDailySendAlarmThreshold` | 14.30 |
| `emailSandbox` | boolean, default `true` | — (Runtime_Config) | 21.16 |
| `monthlyBudgetUsd` | positive number, required | missing → `MISSING: monthlyBudgetUsd`; ≤ 0 → `INVALID` | 5.1, 5.3 |
| `alertEmails` | string[] of emails, required | missing/empty → `MISSING: alertEmails`; malformed → `INVALID` | 5.2, 5.3 |
| `bedrockModelArns` | string[] | missing, empty, any `*` or `?`, or no `inference-profile/` ARN → `INVALID: bedrockModelArns` | 13.3, 13.8 |
| `sumoImageDigest`, `planningImageDigest`, `evaluationImageDigest` | `sha256:<64 hex>` or `UNSET` (default) | other value → `INVALID: <key>` | 11.7, 13.2, 15.6 |
| `runTaskTimeoutSeconds` | integer, default 3,600 | outside 300..`MAX_RUN_DURATION_SECONDS`+3,600 → `INVALID` | 5.7 |
| `sumoCpu`, `sumoMemoryMiB` | 2,048 / 4,096 | > 4,096 CPU or > 16,384 MiB or invalid Fargate pair → `INVALID: <key>` | 5.8 |
| `prepCpu`, `prepMemoryMiB` | 1,024 / 4,096 (IR-009/IR-010) | same rule as `sumoCpu` | IR-009 |
| `limits` | object of Limits_Parameter overrides | unknown name or out of range → `INVALID: limits.<name>`; `maxProjectDeletionSeconds` > `projectDeleteTimeoutSeconds` → `INVALID: limits.maxProjectDeletionSeconds` (IS-15) | 5.5 |
| `projectDeleteTimeoutSeconds` | integer, default 900 | not an integer or outside 60..900 → `INVALID: projectDeleteTimeoutSeconds` | 22.7, 22.8 |
| `tracing` | boolean, default `false` (P1) | — | 4.8 |
| `devLogLevel` | `INFO` \| `DEBUG`, default `DEBUG`; ignored in `demo` | other → `INVALID: devLogLevel` | 18.6 |
| `tileApiKey` | default `UNSET`; never in `cdk.json` | — (deploy gate; scan test) | 21.18 |
| `tileStyleUrl`, `tileAttribution` | committed per env | `tileStyleUrl` not `https://` → `INVALID: tileStyleUrl` | 21.16 |
| `terrainSourceUrl` | optional; written to the Runtime_Config only when set | set and not an absolute URL with scheme exactly `https` (parsed with `new URL`, non-empty host, no whitespace, no credentials) → `INVALID: terrainSourceUrl` | 21.16, 21.26 |
| `githubRepo` | `<owner>/<repo>`, required for CiAccess | malformed → `INVALID: githubRepo` | 16.2 |
| `iotLoggingOwner` | `dev` \| `demo` \| `none`, default `demo` | other → `INVALID: iotLoggingOwner` | 12.6, IS-5 |

Keys never allowed in `cdk.json`: `tileApiKey`, any key whose name contains `admin` (14.56), any secret. `test/committed-config.test.ts` enforces both.

### Stacks

Physical names use `SimTJ-<Env>-` or, where the service needs lowercase, `simtj-<env>-` (8.5). The single exception is the two AgentCore runtimes, named `simtj_<env>_planning` and `simtj_<env>_evaluation` because `CreateAgentRuntime` forbids hyphens (8.5, 13.1). `checkPhysicalName` in `lib/naming.ts` encodes the rule and the whole-app scan calls it (Property 22). Stateful resources get `RETAIN` and deletion protection in `demo`, `DESTROY` in `dev` (8.7).

**Network_Stack** (`SimTJ-<Env>-Network`)

- VPC, 2 AZs (`SimtjStack.availabilityZones`), public subnets only, no NAT gateway (IS-2).
- `taskSecurityGroup`: no ingress rules; one egress rule TCP 443 to `0.0.0.0/0` (11.9, requirements R-07).
- Gateway endpoints for S3 (11.9) and DynamoDB. Flow logs: `REJECT` traffic to a log group with Environment retention.

**Storage_Stack** (`SimTJ-<Env>-Storage`)

- `artifactBucket` `simtj-<env>-artifacts-<account>`: `BlockPublicAccess.BLOCK_ALL`, `BucketOwnerEnforced`, `S3_MANAGED` encryption, `enforceSSL`, versioning, lifecycle (noncurrent expiry 30/90 days, abort multipart after 7 days), CORS (`webOrigins`, `GET`/`PUT`/`HEAD`, max age 3,600), `RETAIN` in `demo` (2.1–2.10).
- Bucket policy statement `DenyStalePresignedUrls`: `Deny` `s3:GetObject`, `s3:PutObject` for `*` when `NumericGreaterThan s3:signatureAge 900000` (2.5).
- No grants here. Each consuming stack adds its role statements from `PERMISSIONS`.

**Metadata_Stack** (`SimTJ-<Env>-Metadata`)

| Table | Keys | GSIs | Other |
|---|---|---|---|
| `SimTJ-<Env>-Projects` | `PK`, `SK` (S) | `GSI1` (`GSI1PK`, `GSI1SK`, ALL); `MemberIndex` (`MemberPK`, `MemberSK`, projection `INCLUDE` with `addedAt`); `ProjectItemsIndex` (`ProjectItemsPK`, no sort key, `KEYS_ONLY`) | on-demand, PITR, SSE (AWS-owned key), TTL `expiresAt` |
| `SimTJ-<Env>-Simulations` | `PK`, `SK` (S) | `GSI1` (`GSI1PK`, `GSI1SK`, ALL); `ProjectItemsIndex` (`ProjectItemsPK`, no sort key, `INCLUDE` [`status`]) | same |

No third table (9.10). `ProjectItemsIndex` (IS-12, IR-019) is the project-scoped index of geo A-35 and data-contracts 26.15: every project-owned item in either table carries `ProjectItemsPK` = `PROJECTITEMS#<projectId>`, and the Project_Delete_Worker reaches the whole project with `Query` on it and never `Scan` (22.5, 9.9). Requirement 9.12 names this index (A-47, Cross-spec gap G-15 resolved); the Metadata_Stack test asserts its name, key and projection in both Environments so the owning specs can rely on it. Index and attribute names live in `lib/table-schema.ts` and reach handlers as the environment variables `PROJECT_ITEMS_INDEX_NAME` and `PROJECT_ITEMS_PK_ATTRIBUTE`. The Simulations_Table index projects `status` (`INCLUDE`) so the active-run check of geo 29.4 reads it from the index (9.12, simulation-lifecycle SR-14); the Projects_Table index stays `KEYS_ONLY`. The comparison list needs no new index: Comparison_Pointer items carry `GSI1PK` = `PROJECT#<projectId>#COMPARISONS` on the Projects_Table `GSI1`, and `comparison` queries it (3.17, IR-014, G-10 resolved).

**Cost_Stack** (`SimTJ-<Env>-Cost`)

- `AWS::Budgets::Budget` `SimTJ-<Env>-Monthly`, `COST`, `MONTHLY`, amount `monthlyBudgetUsd`, cost filter `TagKeyValue: user:simtj:env$<env>`, notifications ACTUAL 50/80/100 % and FORECASTED 100 % to each of `alertEmails` (5.1, 5.2). The `simtj:env` cost allocation tag must be activated once in Billing; this is a README prerequisite.
- Limits_Parameters: one `AWS::SSM::Parameter` (String) per entry of `LIMIT_DEFINITIONS` at `/simtj/<env>/limits/<name>` (see "Limits_Parameters").
- Fallback_Flag `/simtj/demo/demo/fallbackMode` = `off`, `demo` only (7.1).
- Exposes `limits: LimitsHandle` (`parameterArn(name)`, `pathArn()`) and `fallbackFlag`.

**Auth_Stack** (`SimTJ-<Env>-Auth`)

| Resource | Configuration | Req |
|---|---|---|
| `userPool` `simtj-<env>-users` | `featurePlan: ESSENTIALS`, `selfSignUpEnabled: false`, `signInAliases: { email: true }`, `standardAttributes.email.required`, `signInPolicy.allowedFirstAuthFactors: { password: true, emailOtp: true }`, `mfa: OFF`, password policy ≥ 12 with all four classes, `accountRecovery: EMAIL_ONLY`, `deletionProtection` + `RETAIN` in `demo` | 14.1–14.3, 14.15, 14.43 |
| Cognito domain | prefix `authDomainPrefix`, `managedLoginVersion: NEWER_MANAGED_LOGIN` | 14.4 |
| `CfnManagedLoginBranding` | `ClientId` = Public_Client, `UseCognitoProvidedValues: true`; no per-language settings (Research: localization is by `lang` parameter) | 14.5, 14.6 |
| `publicClient` `simtj-<env>-web` | no secret; `authFlows: { user: true }` + refresh (exactly `ALLOW_USER_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`); OAuth `authorizationCodeGrant` only; scopes `openid`, `email`, `profile`; IdP `COGNITO`; callback/logout URLs from `deriveAuthUrls`; access/ID 60 min; refresh `refreshTokenValidityHours`; `enableTokenRevocation`; `preventUserExistenceErrors` | 14.7–14.9, 14.11 |
| `e2eClient` `simtj-dev-e2e` (dev only) | no secret, no OAuth, exactly `ALLOW_USER_PASSWORD_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`; same validity settings | 14.13, 14.14 |
| Role_Groups | `CfnUserPoolGroup` `simtj-admin` 0, `simtj-scenario-admin` 1, `simtj-scenario-runner` 2, `simtj-player` 3; names from `ROLES` in `@simtj/contracts`, precedence from `ROLE_RANK` (precedence = 4 − rank) | 14.16 |
| Ses_Identity | domain path: `ses.EmailIdentity` with `Identity.domain(sesSenderDomain)`, Easy DKIM (RSA 2048), no MAIL FROM, `RETAIN`; existing path: no resource, ARN `arn:aws:ses:<region>:<account>:identity/<domain>`; fallback: `Identity.email(sesSenderEmail)` | 14.18, 14.25, 14.49, 14.51 |
| DKIM records | three `CnameRecord`s from `planDnsRecords` using `identity.dkimRecords`, zone from `fromHostedZoneAttributes(sesHostedZoneId, sesSenderDomain zone)` | 14.45, 14.47, 14.48 |
| `SesIdentityPolicy` | `AwsCustomResource` calling SESv2 `CreateEmailIdentityPolicy` / `UpdateEmailIdentityPolicy` / `DeleteEmailIdentityPolicy` for policy `simtj-<env>-cognito-send` only; role limited to those three actions on the identity ARN | 14.23, 14.50 |
| `SesVerificationWaiter` | IS-3, domain-create path with zone ID only | R-11 |
| Ses_Configuration_Set `simtj-<env>-auth-email` | event destination SNS (`BOUNCE`, `COMPLAINT`) → Email_Events_Topic; event destination CloudWatch (`SEND`, `DELIVERY`, `BOUNCE`, `COMPLAINT`, `REJECT`) with dimension `ses:configuration-set` from `MESSAGE_TAG` | 14.21 |
| Email_Events_Topic `SimTJ-<Env>-EmailEvents` | SSE with the AWS-managed SNS key, TLS-only topic policy, SES publish allowed with `aws:SourceAccount` and `aws:SourceArn` of the configuration set, email subscriptions `alertEmails` | 14.21 |
| Email configuration | `UserPoolEmail.withSES({ fromEmail: Sender_Address, configurationSet, sesVerifiedDomain })` → `DEVELOPER`, `SourceArn` = Ses_Identity ARN | 14.22 |
| `preTokenTrigger` | `ComponentFunction` `pre-token`, `nodejs24.x`, `arm64`, code `services/api/dist/pre-token`, timeout 5 s, no environment secret, logs only; attached with `UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG`, `LambdaVersion.V2_0` (IS-7) | 20.1, 20.7–20.9 |
| E2E_Users_Secret `/simtj/dev/auth/e2e-users` (dev only) | `secretsmanager.Secret` with generated placeholder content (`generateSecretString` with an empty template), never a value from the repo | 14.36 |
| Outputs | user pool ID, Cognito domain, Public_Client ID, Ses_Identity ARN, Sender_Address, DKIM names/values (domain-create path) | 14.26, 14.44 |
| P1 `authDomainName` | `UserPoolDomain` custom domain with the us-east-1 cert from Web_Cert_Stack, alias `A` record | 21.24 |

`acceptedClientIds` = `[publicClient]` plus `e2eClient` in `dev` (14.42). No `AWS::Cognito::UserPoolUser` (14.17).

**Agents_Stack** (`SimTJ-<Env>-Agents`)

- ECR `simtj-<env>-planning`, `simtj-<env>-evaluation`: immutable tags, scan on push, keep 10 images (5.13, 13.1).
- `CfnRuntime` `simtj_<env>_planning` and `simtj_<env>_evaluation` (the 8.5 underscore exception, because `CreateAgentRuntime` names match `[a-zA-Z][a-zA-Z0-9_]{0,47}`). Container URI `<repo>@<digest>`, `NetworkMode: PUBLIC`, no `AuthorizerConfiguration` (IAM SigV4 only, 13.7), `RequestHeaderConfiguration.RequestHeaderAllowlist` exactly `['X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token']` (13.10), environment `BEDROCK_MODEL_ID` (inference profile ID parsed from `bedrockModelArns`) and `API_BASE_URL_PARAMETER` (`/simtj/<env>/planning/apiBaseUrl` or `/simtj/<env>/evaluation/apiBaseUrl`, IS-16). No table or bucket name is passed.
- One execution role per runtime: Bedrock invoke on `bedrockModelArns` (same list for both, 13.8), ECR pull on its own repository, logs on its own log group (13.4), `ssm:GetParameter` on its own API base URL parameter (IS-16). **No S3 and no DynamoDB action of any kind** (13.1); product agent tools read data only through the SimTJ HTTP API with the caller's access token from the Access_Token_Header (13.5), so `PERMISSIONS` holds no S3 or DynamoDB entry for either runtime and the lint rule `AGENT_NO_DATA` enforces it. No permission on the approval route or function (13.6).
- The assertion test checks in both Environments: both runtime names, both repository names, the header allowlist equal to the one-element list, and that neither role's policies contain an action starting `s3:` or `dynamodb:` (13.1, 13.10).
- Runtime log group: AgentCore names it `/aws/bedrock-agentcore/runtimes/<runtimeId>-DEFAULT`. A `PutRetentionPolicy` custom resource sets the Environment retention after creation, and the role's logs statement is a separate `iam.Policy` scoped to that name, which avoids a role ↔ runtime dependency cycle.

**Simulation_Stack** (`SimTJ-<Env>-Simulation`)

| Resource | Configuration | Req |
|---|---|---|
| ECR `simtj-<env>-sumo-runner` | immutable tags, scan on push, keep 10 | 11.8, 5.13 |
| Cluster `SimTJ-<Env>-Sim` | Fargate capacity providers only | 11.6 |
| `FargateJob` `sumo` | `runtimePlatform` LINUX/ARM64, image `<repo>@<sumoImageDigest>` (or `@UNSET`), CPU/memory `sumoCpu`/`sumoMemoryMiB`, own task role and execution role | 11.6, 11.7, 5.8, 3.4, 3.5 |
| `FargateJob` `network-prep` | same image, command `prepare-network` (entrypoint agreed with `simulation-agent`), `prepCpu`/`prepMemoryMiB`, own roles | IR-009 |
| `FargateJob` `demand-build` | same image, command `build-demand`, own roles | IR-010 |
| `runStateMachine` `SimTJ-<Env>-Run` | `JobStateMachine`, below | 11.1–11.5, 4.2–4.5 |
| `networkPrepStateMachine` `SimTJ-<Env>-NetworkPrep`, `demandBuildStateMachine` `SimTJ-<Env>-DemandBuild` | `JobStateMachine`, task timeout `maxPreparationSeconds` / `maxDemandBuildSeconds`, machine timeout + 300 s | IR-009, IR-010 |
| Run Lambdas (from `services/simulation`) | `run-create` (reserved concurrency `maxConcurrentRuns`), `run-read`, `run-cancel`, `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler` | 5.9, 7.2 |
| Prep failure Lambdas (from `services/api`) | `network-prep-failure`, `demand-build-failure` (Cross-spec gap G-03) | IR-009, IR-010 |
| EventBridge rule `SimTJ-<Env>-RunStatusChange` | source `aws.states`, detail-type `Step Functions Execution Status Change`, `stateMachineArn` = run machine, statuses `FAILED`, `TIMED_OUT`, `ABORTED` → `run-reconciler`, with DLQ | IR-012 |

`JobStateMachine` builds the definition from `CustomState` JSON so CDK adds no automatic grants, and its role is written from `PERMISSIONS` only. The run machine definition:

```mermaid
stateDiagram-v2
  [*] --> RunValidator: input {runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds}
  RunValidator --> SumoTask
  SumoTask --> RunFinalizer: task stopped
  RunFinalizer --> Done
  RunValidator --> FailureHandler: Catch States.ALL
  SumoTask --> FailureHandler: Catch States.ALL
  RunFinalizer --> FailureHandler: Catch States.ALL
  FailureHandler --> Failed
  Done --> [*]
  Failed --> [*]
```

- `SumoTask`: `arn:aws:states:::ecs:runTask.sync`, `LaunchType: FARGATE`, `NetworkConfiguration` public IP + task SG, `Overrides.ContainerOverrides[0].Environment` exactly `RUN_ID`, `CORRELATION_ID`, `RUN_INPUT_MANIFEST_KEY`, `OUTPUT_PREFIX`, `MAX_RUNTIME_SECONDS` from `$.…` (4.3, simulation-lifecycle 2.2), `Tags` `simtj:runId` and `simtj:correlationId` (4.4), `PropagateTags: TASK_DEFINITION`, `TimeoutSeconds: runTaskTimeoutSeconds` (5.7).
- Every Lambda step uses `arn:aws:states:::lambda:invoke` with `Payload` containing `correlationId.$: $.correlationId` and `runId.$: $.runId`; the Catch uses `ResultPath: $.error`, so the failure handler payload keeps both IDs (4.5).
- `RunFinalizer` is the manifest validation step and the only state that can write `SUCCEEDED` (11.4). Each state carries a `Comment` of the form `simtj:writes=<status list>` that `findValidationBypass` reads.
- Machine `TimeoutSeconds` = `runTaskTimeoutSeconds` + 600 (5.7). Logging `ERROR`, `includeExecutionData: false`, log group `/aws/vendedlogs/states/SimTJ-<Env>-Run` (11.10).
- Execution name equal to `runId` (11.5) is set by `run-create` in `StartExecution`; IAM cannot constrain the name, so this criterion is verified by the `simulation-lifecycle` handler test, and the infra test asserts that the definition reads `$.runId` and that only `run-create` may start executions.

The two job machines have the same shape: `Task` (runTask.sync, env `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID` (`areaId` or `demandBuildId`), `INPUT_KEY`) → `Done`, with `Catch States.ALL` → `<job>-failure` Lambda → `Failed`. Execution name equals the job ID, so a repeated start is rejected.

**Realtime_Stack** (`SimTJ-<Env>-Realtime`)

- `iot-authorizer` `ComponentFunction` from `services/realtime`, environment: user pool ID, accepted client IDs (14.42), table names, topic prefix `simtj/<env>/`.
- `AWS::IoT::Authorizer` `simtj-<env>-authorizer` (hyphenated: IoT authorizer names allow `-`, and 8.5 now permits underscores only for AgentCore runtimes; Cross-spec gap G-16), `SigningDisabled: true` (realtime-mqtt A-08), `EnableCachingForHttp: false`, status `ACTIVE`; `lambda:InvokeFunction` permission for `iot.amazonaws.com` with `SourceArn` = authorizer ARN (12.1).
- No IoT policy resource for browsers: the authorizer returns the per-connection policy. A synth test asserts no `AWS::IoT::Policy` in the template grants `iot:Publish`, `iot:Subscribe` or `iot:Receive` on `*` (12.2, 12.4).
- `IotEndpoint` custom resource (`iot:DescribeEndpoint`, `endpointType: iot:Data-ATS`), output `iotEndpointAddress` for the Web_Stack (A-39).
- IoT logging, owner Environment only (IS-5): `AWS::IoT::Logging` `DefaultLogLevel: ERROR`, its role (`logs:CreateLogStream`, `logs:PutLogEvents` on `AWSIotLogsV2`), and the `AWSIotLogsV2` log group with retention (12.6).

**Api_Stack** (`SimTJ-<Env>-Api`)

- HTTP API `SimTJ-<Env>-Api`, `HttpJwtAuthorizer` with issuer `https://cognito-idp.<region>.amazonaws.com/<userPoolId>` and audience `acceptedClientIds` (10.1, 14.42). Every route has `authorizer` set; the test fails on any route without it (10.2).
- CORS: `allowOrigins` = `webOrigins`, `allowMethods` = union of route methods, `allowHeaders` = `Authorization`, `Content-Type`, `Idempotency-Key`, `X-Correlation-Id`, `maxAge` 600 s (10.3).
- `$default` stage, auto-deploy, throttling 20 rps / burst 40; route throttling 1 rps / burst 3 on the two routes that invoke a product agent (5.11).
- Access log group `/aws/apigateway/SimTJ-<Env>-Api`, format `{"requestId":"$context.requestId","routeKey":"$context.routeKey","status":"$context.status","responseLatency":"$context.responseLatency","integrationLatency":"$context.integrationLatency","requestTime":"$context.requestTime"}` (4.1). No body, no `Authorization`.
- Functions: see "Function inventory". The TypeScript functions run `nodejs24.x`, the four AI functions `python3.12`, all on `arm64` (10.4). Every function with a route integration has a timeout ≤ 29 s (5.10).
- Asynchronous functions (10.6): `planning-worker` and `evaluation-worker` have timeout 290 s, `EventInvokeConfig` `MaximumRetryAttempts: 0` and an SQS on-failure destination (5.15, the only exception to 5.10); `project-delete-worker` has timeout `projectDeleteTimeoutSeconds` (default 900), the default async retry count of 2 and an SQS on-failure destination (22.7). Its handler is idempotent, because a retried event re-runs the cascade over what is left.
- SSM parameters `/simtj/<env>/planning/apiBaseUrl` and `/simtj/<env>/evaluation/apiBaseUrl`, value `apiBaseUrl` (IS-16). They are not Limits_Parameters, and no route writes them.
- Project deletion (Requirement 22): route `DELETE /projects/{projectId}` and the status route `GET /projects/{projectId}/deletion` (geo 29.8), both with the JWT authorizer, integrated with `project-delete-api`; `project-delete-worker` invoked only by `project-delete-api` (`lambda:InvokeFunction`, 22.3). Both functions receive `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `ARTIFACT_BUCKET`, `PROJECT_ITEMS_INDEX_NAME`, `PROJECT_ITEMS_PK_ATTRIBUTE` and, for the worker, the Limits_Parameter path of `maxProjectDeletionSeconds`.
- P1 `apiDomainName`: regional `DomainName` with a regional ACM certificate validated in the Web_Hosted_Zone, `ApiMapping`, alias `A` and `AAAA` (21.23); `disableExecuteApiEndpoint` only then (10.7).

**Web_Cert_Stack** (`SimTJ-<Env>-WebCert`, `us-east-1`)

- ACM certificate for `webDomainName`, `CertificateValidation.fromDns(zone)` with `HostedZone.fromHostedZoneAttributes(webHostedZoneId, webHostedZoneName)` (21.5). P1: certificate for `authDomainName`.

**Web_Stack** (`SimTJ-<Env>-Web`)

| Resource | Configuration | Req |
|---|---|---|
| `webBucket` | BPA all, `BucketOwnerEnforced`, `S3_MANAGED`, `enforceSSL`, no website config, `DESTROY` + `autoDeleteObjects` | 21.1, 21.2, 21.21 |
| OAC | `S3OriginAccessControl`, signing `always`, `sigv4`; bucket policy allows `s3:GetObject` to `cloudfront.amazonaws.com` with `aws:SourceArn` = this distribution; no OAI | 21.2, 21.3 |
| `spaRewrite` CloudFront Function | `cloudfront-js-2.0`, source `lib/web/spa-rewrite.js`, viewer request on the default behavior only | 21.11, 21.12 |
| Response headers policy `SimTJ-<Env>-Web` | HSTS 31,536,000 without subdomains or preload, `nosniff`, `strict-origin-when-cross-origin`, `DENY`, all with override; CSP from `buildCsp` | 21.13, 21.14 |
| Distribution | alternate name `webDomainName` only, certificate from Web_Cert_Stack, `redirect-to-https`, `TLSv1.2_2021`, `HTTP2_AND_3`, default root object `index.html`, no custom error responses; behaviors `/*` (managed `CachingOptimized`) and `/assets/*` (same policy, no function) | 21.4, 21.10 |
| Records | exactly the `A` and `AAAA` alias from `planDnsRecords`, no `deleteExisting` | 21.8, 21.9 |
| `BucketDeployment` `Assets` | `apps/web/dist/assets/**` → `assets/`, `Cache-Control: public, max-age=31536000, immutable`, `prune: false` | 21.15, 21.16 |
| `BucketDeployment` `Shell` | `index.html`, other root files and `Source.jsonData('config.json', runtimeConfig)`, `Cache-Control: no-cache`, `distributionPaths: ['/index.html', '/config.json']` | 21.15–21.17 |

The Runtime_Config object is built by the pure function `buildRuntimeConfig` (`lib/runtime-config.ts`, Property 20) from deploy-time tokens: `envName` from `cfg.env`, `apiBaseUrl` from `api.apiBaseUrl` (or `https://<apiDomainName>` when set, 21.23), `cognitoRegion` equal to the resolved region of 8.2, user pool and client IDs from the Auth_Stack, `cognitoDomain` as `https://<prefix>.auth.<region>.amazoncognito.com` (or `https://<authDomainName>`), `iotEndpoint` from the `IotEndpoint` custom resource, `fallbackMode` from `ssm.StringParameter.valueForStringParameter` of the Fallback_Flag in `demo` and the literal `off` in `dev`, the tile fields and `emailSandbox` from context, and `terrainSourceUrl` only when the context key is set (21.16).

**Observability_Stack** (`SimTJ-<Env>-Observability`)

- Alarm topic `SimTJ-<Env>-Alarms`, SSE, TLS-only policy, email subscriptions `alertEmails` (18.1).
- Alarms (all → alarm topic, `TreatMissingData: notBreaching`):

| Alarm | Metric and threshold | Req |
|---|---|---|
| Run machine failed / timed out | `AWS/States` `ExecutionsFailed` ≥ 1, `ExecutionsTimedOut` ≥ 1, 5 min | 18.2 |
| Job machines failed / timed out | same metrics for NetworkPrep and DemandBuild | IR-009, IR-010 |
| Per function | `Errors` ≥ 1, `Throttles` ≥ 1, 5 min, for every `ComponentFunction` | 18.3 |
| API 5xx | `100 * 5xx / Count` > 5 over 5 min | 18.4 |
| DynamoDB throttles | `ThrottledRequests` (summed over operations) ≥ 1 per table, 5 min | 18.5 |
| Pre_Token_Trigger | `Duration` p95 > 1,000 ms over 15 min; `Errors` ≥ 1 in 5 min | 20.11 |
| SES | `AWS/SES Reputation.BounceRate` ≥ 0.05; `Reputation.ComplaintRate` ≥ 0.001; `Send` for dimension `ses:configuration-set` = this set, sum over 24 h > `sesDailySendAlarmThreshold` | 14.30 |
| Project deletion failures | `AWS/SQS` `NumberOfMessagesSent` on the `project-delete-worker` on-failure queue, sum ≥ 1 over 5 min | 22.9 |

The SES reputation metrics are account-level, so both Environments, and the Kork_App, feed the same metric (requirements R-13); the alarm names say so.

**CI_Access_Stack** (`SimTJ-Shared-CiAccess`)

- `OpenIdConnectProvider` `token.actions.githubusercontent.com`, client ID `sts.amazonaws.com` (16.1).
- `SimTJ-Shared-Deploy-dev`, `SimTJ-Shared-Deploy-demo`: trust `sts:AssumeRoleWithWebIdentity` with `aud` = `sts.amazonaws.com` and `sub` = `repo:<githubRepo>:environment:<env>` (16.2); permission `sts:AssumeRole` only on the CDK bootstrap roles `cdk-hnb659fds-{deploy,file-publishing,image-publishing}-role-<account>-<region>` and the same in `us-east-1`; plus `ses:GetAccount` for the 14.29 gate. Max session 3,600 s (16.4).
- `SimTJ-Shared-Diff`: trust `sub` = `repo:<githubRepo>:environment:<env>-plan` for both Environments; permissions `cloudformation:DescribeStacks`, `cloudformation:GetTemplate`, `cloudformation:ListStacks`, `ssm:GetParameter` on `/cdk-bootstrap/hnb659fds/version`, `s3:GetObject` and `s3:ListBucket` on the bootstrap asset buckets (16.3). Max session 3,600 s.

### Function inventory

Each row is one `ComponentFunction` with its own role. `Spec` is the owner of the code and of the `simtj:owner-spec` tag.

| Component ID | Code dir (build output) | Runtime | Stack | Spec | Trigger |
|---|---|---|---|---|---|
| `pre-token` | `services/api/dist/pre-token` | node24 | Auth | geospatial-persistence | Cognito |
| `project` | `services/api/dist/project` | node24 | Api | geospatial-persistence | routes |
| `project-delete-api` | `services/api/dist/project-delete-api` | node24, ≤ 29 s | Api | geospatial-persistence | routes (22.1, 22.2) |
| `project-delete-worker` | `services/api/dist/project-delete-worker` | node24, `projectDeleteTimeoutSeconds` | Api | geospatial-persistence | async from `project-delete-api` (22.2, 22.7) |
| `membership` | `services/api/dist/membership` | node24 | Api | geospatial-persistence | routes |
| `area` | `services/api/dist/area` | node24 | Api | geospatial-persistence | routes |
| `version` | `services/api/dist/version` | node24 | Api | geospatial-persistence | routes |
| `artifact-access` | `services/api/dist/artifact-access` | node24 | Api | geospatial-persistence | routes |
| `zone-set` | `services/api/dist/zone-set` | node24 | Api | geospatial-persistence | routes |
| `demand-input` | `services/api/dist/demand-input` | node24 | Api | geospatial-persistence | routes |
| `approval` | `services/api/dist/approval` | node24 | Api | geospatial-persistence | route |
| `allowlist-admin` | `services/api/dist/allowlist-admin` | node24 | Api | geospatial-persistence | routes |
| `orphan-sweeper` | `services/api/dist/orphan-sweeper` | node24, 300 s | Api | geospatial-persistence | EventBridge schedule `rate(1 day)` |
| `network-prep-failure`, `demand-build-failure` | `services/api/dist/<id>` | node24 | Simulation | geospatial-persistence / synthetic-demand | state machine catch |
| `run-create`, `run-read`, `run-cancel` | `services/simulation/dist/<id>` | node24 | Simulation | simulation-lifecycle | routes |
| `run-validator`, `run-finalizer`, `run-failure-handler` | `services/simulation/dist/<id>` | node24, 60–300 s | Simulation | simulation-lifecycle | state machine |
| `run-reconciler` | `services/simulation/dist/run-reconciler` | node24 | Simulation | simulation-lifecycle | EventBridge |
| `comparison` | `services/comparison/dist/comparison` | node24 | Api | scenario-comparison | routes; env adds `PROJECT_ITEMS_PK_ATTRIBUTE` (3.18) |
| `iot-authorizer` | `services/realtime/dist/iot-authorizer` | node24, 5 s | Realtime | realtime-mqtt | IoT |
| `planning-api`, `planning-worker` | `services/agents/planning/dist/<id>` | py312 (worker 290 s, retries 0) | Api | ai-planning-agent | route / async |
| `evaluation-api`, `evaluation-worker` | `services/agents/evaluation/dist/<id>` | py312 (worker 290 s, retries 0) | Api | ai-evaluation-agent | route / async |

If a `dist` directory is missing, synth uses the placeholder build from `repo-scaffold` (requirements A-12). `test/no-handler-copies.test.ts` fails if any `.ts`, `.js` or `.py` handler file exists under `infrastructure/cdk/` outside `lib/web/spa-rewrite.js` (19.4).

### Route table

All routes use the JWT authorizer. Throttle column `agent` means 1 rps / burst 3.

| Route | Function | Source |
|---|---|---|
| `GET /projects`, `POST /projects`, `GET /projects/{projectId}` | `project` | IR-005 |
| `DELETE /projects/{projectId}`, `GET /projects/{projectId}/deletion` | `project-delete-api` | IR-019 (22.1, geo 29.8) |
| `GET/POST /projects/{projectId}/members`, `GET/PUT/DELETE /projects/{projectId}/members/{userSub}` | `membership` | IR-003, IR-005 |
| `GET /fixture-boundary` | `area` | IR-008 (D-14) |
| `POST /projects/{projectId}/areas`, `GET /projects/{projectId}/areas/{areaId}` | `area` | IR-008, IR-009 |
| `GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/feature-index` | `artifact-access` | IR-005 |
| `POST /projects/{projectId}/areas/{areaId}/zone-sets`, `GET …/zone-sets`, `GET …/zone-sets/{zoneSetRevisionId}` | `zone-set` | IR-006 (D-14) |
| `POST /projects/{projectId}/demand-builds`, `GET /projects/{projectId}/demand-builds/{demandBuildId}` | `demand-input` | IR-007 (D-14) |
| `GET /projects/{projectId}/demand-revisions`, `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` | `demand-input` | IR-007 |
| `POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch` | `demand-input` | IR-007 (D-14) |
| `POST /projects/{projectId}/scenarios`, `POST/GET /projects/{projectId}/scenarios/{scenarioId}/versions` | `version` | IR-005 |
| `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve` | `approval` | IR-005 |
| `GET/POST /admin/users`, `PUT /admin/users/{userSub}/role`, `POST /admin/users/{userSub}/disable`, `POST /admin/users/{userSub}/enable` | `allowlist-admin` | IR-004 |
| `POST /runs` | `run-create` | IR-012 |
| `GET /runs/{runId}`, `GET /runs/{runId}/results`, `GET /scenarios/{scenarioId}/runs` | `run-read` | IR-012 |
| `POST /runs/{runId}/cancel` | `run-cancel` | IR-012 |
| `POST /comparisons`, `GET /comparisons/{comparisonId}`, `GET /projects/{projectId}/comparisons` | `comparison` | IR-014 |
| `POST /projects/{projectId}/ai/planning-requests` (agent), `GET …/planning-requests/{requestId}` | `planning-api` | IR-015 |
| `POST /projects/{projectId}/ai/evaluation-requests` (agent), `GET /projects/{projectId}/ai/evaluation-requests`, `GET …/evaluation-requests/{requestId}` | `evaluation-api` | IR-016 (list route: data-contracts 27, EA-13) |

No route writes a Limits_Parameter or the Fallback_Flag (5.14). The route list lives in `lib/routes.ts` as data, so `integrated-e2e` can compare it with the exported API (its A-16).

### S3 patterns (`lib/s3-prefixes.ts`)

```ts
import { KEY_TEMPLATES } from '@simtj/contracts';   // template table behind the Key_Builder (name pinned at implementation)
export type KeyKind = keyof typeof KEY_TEMPLATES;    // networkManifestKey, zoneSetGeojsonKey, runTrajectoryKey, …
/** '{projectId}' → '*', '{chunkIndex}' → '*'; result is an IAM object-ARN suffix. */
export function toIamPattern(template: string): string;
export const S3_PATTERNS = {
  networkRevision: 'projects/*/areas/*/revisions/*',
  zoneSet:         'projects/*/areas/*/zone-sets/*',
  scenarioVersion: 'projects/*/scenarios/*/versions/*',
  demand:          'projects/*/demand/*',
  demandBuild:     'projects/*/demand-builds/*',
  runInputs:       'projects/*/runs/*/inputs/*',
  runOutputs:      'projects/*/runs/*/outputs/*',
  ai:              'projects/*/ai/*',
  comparison:      'projects/*/comparisons/*',
  project:         'projects/*',             // whole-project pattern; only the Project_Delete_Worker may delete on it (22.4, 22.6)
  // Self_Cleanup patterns (3.16): each equals toIamPattern of its single Key_Builder template
  comparisonResult: 'projects/*/comparisons/*/result.json',      // comparisonResultKey
  planningResult:   'projects/*/ai/*/result.json',               // planning result key
  evaluationReport: 'projects/*/ai/evaluations/*/report.json',   // evaluation report key
} as const;  // each value except `project` and the Self_Cleanup patterns is asserted equal to the common prefix of its templates, never hand-maintained;
             // `project` is asserted to be the common prefix of every template
```

If `@simtj/contracts` does not export the template table under a public name, this spec requests that export (Cross-spec gap G-01) and, until it lands, `s3-prefixes.test.ts` builds keys with the public Key_Builder functions and checks the same coverage (Property 12).

### Permission table (`lib/permissions.ts`)

```ts
export type DataAction = `s3:${'GetObject' | 'PutObject' | 'DeleteObject' | 'ListBucket'}`
  | `dynamodb:${'GetItem' | 'Query' | 'PutItem' | 'UpdateItem' | 'DeleteItem' | 'ConditionCheckItem' | 'BatchGetItem' | 'BatchWriteItem'}`
  | `iot:${'Publish' | 'Connect'}` | `bedrock:${'InvokeModel' | 'InvokeModelWithResponseStream'}`
  | 'bedrock-agentcore:InvokeAgentRuntime';
export type ResourceRef =
  | { kind: 's3'; bucket: 'artifact'; pattern: S3PatternName | `${S3PatternName}/${string}` }
  | { kind: 's3Bucket'; bucket: 'artifact' }                 // ListBucket; always carries an s3:prefix condition
  | { kind: 'table'; table: 'projects' | 'simulations'; index?: 'GSI1' | 'MemberIndex' | 'ProjectItemsIndex' }
  | { kind: 'limits'; names: LimitName[] | 'ALL' } | { kind: 'fallbackFlag' }
  | { kind: 'apiBaseUrlParameter'; agent: 'planning' | 'evaluation' }   // IS-16
  | { kind: 'userPool' } | { kind: 'stateMachine'; name: 'run' | 'networkPrep' | 'demandBuild' }
  | { kind: 'function'; id: ComponentId } | { kind: 'agentRuntime'; id: 'planning' | 'evaluation' }
  | { kind: 'iotTopic'; pattern: string } | { kind: 'iotClient'; prefix: string }
  | { kind: 'bedrockModels' } | { kind: 'ecsTaskDef'; job: JobId } | { kind: 'ecsTask'; cluster: 'sim' }
  | { kind: 'role'; of: RoleRef } | { kind: 'logGroup'; own: true } | { kind: 'ecrRepo'; repo: RepoId }
  | { kind: 'sfnEcsRule' } | { kind: 'execution'; machine: 'run' };
export interface PermissionEntry {
  readonly component: ComponentId;      // one entry list per Component_Role
  readonly actions: readonly string[];
  readonly resources: readonly ResourceRef[];
  readonly conditions?: Readonly<Record<string, Record<string, string | string[]>>>;
  readonly requestingSpec: OwnerSpec;   // 19.5
  readonly requestId: `IR-${number}` | 'PLATFORM';
  readonly reason: string;
  readonly blocked?: true;              // awaiting a requirements amendment; linted, not synthesized
}
export const PERMISSIONS: readonly PermissionEntry[];
export function toPolicyStatements(entries: readonly PermissionEntry[], ctx: ArnContext): iam.PolicyStatement[];
export interface PolicyViolation { component: ComponentId; rule: LintRule; detail: string }
export function lintPermissions(entries: readonly PermissionEntry[], cfg: Pick<InfraConfig, 'env'>): PolicyViolation[];
```

Every role also gets a logs statement for its own log group (`logs:CreateLogStream`, `logs:PutLogEvents`), added by the construct and tagged `PLATFORM`. The table below is the data in `PERMISSIONS`; resource patterns are object ARNs on the Artifact_Bucket of the same Environment, and table ARNs include `/index/<name>` only where listed.

| Component_Role | Actions → resources | IR |
|---|---|---|
| `pre-token` | none beyond own logs | IR-001 |
| `project` | DDB `GetItem`, `Query`, `PutItem`, `ConditionCheckItem` → projects, projects/GSI1, projects/MemberIndex | IR-005 |
| `membership` | DDB `GetItem`, `Query`, `PutItem`, `DeleteItem` → projects, projects/MemberIndex; `cognito-idp:ListUsers` → user pool; `cognito-idp:AdminGetUser`, `cognito-idp:AdminListGroupsForUser` → user pool (read-only, geo A-34, GP-11; 3.13, 14.33, IS-14) | IR-003 |
| `project-delete-api` | DDB `GetItem`, `Query`, `PutItem`, `UpdateItem`, `ConditionCheckItem` → projects (transaction of geo 29.1, 29.7) as declared for it with `requestingSpec` `geospatial-persistence`; `lambda:InvokeFunction` → `project-delete-worker` only (22.3); DDB `Query` → simulations/ProjectItemsIndex for the active-run check (read-only, 22.3, IS-13) | IR-019 |
| `project-delete-worker` | S3 `ListBucket` → bucket with `s3:prefix` `StringLike` `projects/*` (22.4); S3 `DeleteObject` → `project` (`projects/*`) (22.4); DDB `Query`, `GetItem`, `UpdateItem`, `DeleteItem`, `BatchWriteItem` → projects, simulations, projects/GSI1, projects/MemberIndex, projects/ProjectItemsIndex, simulations/GSI1, simulations/ProjectItemsIndex (22.5); `ssm:GetParameter` → limits `maxProjectDeletionSeconds`. No `s3:DeleteObjectVersion` (deleted objects stay recoverable as noncurrent versions until the 30/90-day lifecycle rule expires them, A-46); the S3 `DeleteObjects` batch API needs no extra action, because S3 authorizes each key in it with `s3:DeleteObject`, and the handler must send no `VersionId`. No `dynamodb:Scan` | IR-019 |
| `area` | DDB `GetItem`, `Query`, `PutItem`, `UpdateItem` → projects; S3 `PutObject` → `networkRevision/*/boundary.geojson`; `ssm:GetParameter` → limits `maxStudyAreaKm2`; `states:StartExecution` → networkPrep | IR-008, IR-009 |
| `version` | DDB `GetItem`, `Query`, `PutItem`, `UpdateItem`, `ConditionCheckItem` → projects; S3 `PutObject`, `GetObject` → `scenarioVersion`; S3 `GetObject` → `networkRevision/*/network-id-index.json`, `demand/*/manifest.json` | IR-005 |
| `artifact-access` | DDB `GetItem`, `Query` → projects; S3 `GetObject` → `networkRevision`, `zoneSet`, `demand/*/od-inputs.json` (presign) | IR-005, IR-006 |
| `zone-set` | DDB `GetItem`, `Query`, `PutItem`, `ConditionCheckItem` → projects; S3 `PutObject`, `GetObject` → `zoneSet`; S3 `GetObject` → `networkRevision` | IR-006 |
| `demand-input` | DDB `GetItem`, `Query`, `PutItem`, `UpdateItem`, `ConditionCheckItem` → projects; S3 `PutObject` → `demandBuild`; S3 `GetObject` → `demand`, `zoneSet/*/manifest.json`; `ssm:GetParameter` → limits `maxDemandTrips`, `maxDemandWindowSeconds`; `states:StartExecution` → demandBuild | IR-007 |
| `approval` | DDB `GetItem`, `Query`, `PutItem`, `UpdateItem`, `ConditionCheckItem` → projects (`GetItem` covers the Source_Version item `SCENARIO#*`/`VERSION#*` with `ConsistentRead` and the proposal item `PROPOSAL#*`/`META`, 3.14); S3 `GetObject` → `ai`, `networkRevision/*/network-id-index.json`, `scenarioVersion` (Source_Version `interventions.json`, 3.14); S3 `PutObject` → `scenarioVersion` | IR-005 |
| `allowlist-admin` | `cognito-idp:AdminCreateUser`, `AdminAddUserToGroup`, `AdminRemoveUserFromGroup`, `AdminDisableUser`, `AdminEnableUser`, `AdminUserGlobalSignOut`, `AdminGetUser`, `ListUsers`, `AdminListGroupsForUser` → user pool (14.33) | IR-004 |
| `orphan-sweeper` | S3 `ListBucket` → bucket with `s3:prefix` `StringLike` `projects/*`; S3 `DeleteObject` → `networkRevision`, `zoneSet`, `scenarioVersion`; DDB `GetItem`, `Query` → projects | IR-011 |
| `network-prep-failure` | DDB `UpdateItem` → projects | IR-009 |
| `demand-build-failure` | DDB `UpdateItem` → projects | IR-010 |
| `run-create` | DDB `GetItem`, `Query` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15) (SR-13); DDB `GetItem`, `Query`, `PutItem`, `UpdateItem` → simulations, simulations/GSI1; S3 `GetObject` → `scenarioVersion`, `networkRevision/*/manifest.json`, `demand/*/manifest.json`; S3 `PutObject` → `runInputs`; `ssm:GetParameter` → limits ALL, fallbackFlag; `states:StartExecution` → run | IR-012 |
| `run-read` | DDB `GetItem`, `Query` → projects, simulations, simulations/GSI1; S3 `GetObject` → `runOutputs` (presign); `ssm:GetParameter` → fallbackFlag | IR-012 |
| `run-cancel` | DDB `GetItem`, `Query` → projects; DDB `GetItem`, `UpdateItem` → simulations; `states:StopExecution` → executions of run; `ecs:StopTask` → tasks in sim cluster | IR-012 |
| `run-validator` | DDB `GetItem`, `UpdateItem` → simulations; DDB `GetItem` → projects; S3 `GetObject` → `runInputs`, `scenarioVersion`, `networkRevision`, `demand`; `iot:Publish` → `topic/simtj/<env>/projects/*/runs/*` | IR-012 |
| `run-finalizer` | DDB `GetItem`, `UpdateItem` → simulations; S3 `GetObject` → `runOutputs`, `runInputs`; `iot:Publish` → same topic | IR-012 |
| `run-failure-handler` | DDB `GetItem`, `UpdateItem` → simulations; `iot:Publish` → same topic | IR-012 |
| `run-reconciler` | DDB `GetItem`, `UpdateItem` → simulations; `states:DescribeExecution` → executions of run; `iot:Publish` → same topic | IR-012 |
| `comparison` | DDB `GetItem`, `Query` → projects, simulations; DDB `Query` → projects/GSI1 (Comparison_Pointer list, `GSI1PK` `PROJECT#<projectId>#COMPARISONS`, 3.17); DDB `PutItem` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15); S3 `GetObject` → `runOutputs/manifest.json`, `runOutputs/metrics.json`, `demand/*/manifest.json`, `comparison`; S3 `PutObject` → `comparison`; S3 `DeleteObject` → `comparisonResult` only (Self_Cleanup, 3.16) | IR-014 |
| `iot-authorizer` | DDB `GetItem` → simulations, projects | IR-013 |
| `planning-api` | DDB `GetItem`, `Query`, `PutItem` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15); `ssm:GetParameter` → limits `maxAiRequestsPerUserPerDay`; `lambda:InvokeFunction` → `planning-worker` | IR-015 |
| `planning-worker` | DDB `GetItem`, `UpdateItem` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15); S3 `PutObject` → `ai`; S3 `DeleteObject` → `planningResult` only (Self_Cleanup, 3.16); `bedrock-agentcore:InvokeAgentRuntime` → planning runtime (+ endpoints) only (3.9); `ssm:GetParameter` → planning API base URL parameter | IR-015 |
| `evaluation-api` | same as `planning-api` (including the `ConditionCheckItem` statement of 3.15) with `evaluation-worker` | IR-016 |
| `evaluation-worker` | DDB `GetItem`, `UpdateItem` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15); S3 `GetObject` → `comparison`; S3 `PutObject` → `ai`; S3 `DeleteObject` → `evaluationReport` only (Self_Cleanup, 3.16); `bedrock-agentcore:InvokeAgentRuntime` → evaluation runtime (+ endpoints) only (3.9); `ssm:GetParameter` → evaluation API base URL parameter | IR-016 |
| `sumo` task | S3 `GetObject` → `networkRevision`, `scenarioVersion`, `demand`, `runInputs`; S3 `PutObject` → `runOutputs`; DDB `UpdateItem` → simulations; `iot:Publish` → `topic/simtj/<env>/projects/*/runs/*`; `iot:Connect` → `client/simtj-<env>-runner-*` | 3.4, 12.3, IR-012 |
| `sumo` execution | `ecr:BatchGetImage`, `ecr:GetDownloadUrlForLayer` → SUMO repo; `ecr:GetAuthorizationToken` → `*` (exception); logs → SUMO log group | 3.5 |
| `network-prep` task | S3 `GetObject`, `PutObject` → `networkRevision`; DDB `GetItem`, `UpdateItem` → projects; `ssm:GetParameter` → limits `maxNetworkEdges`, `maxPreparationSeconds` | IR-009 |
| `demand-build` task | S3 `GetObject` → `demandBuild`, `networkRevision`, `zoneSet`; S3 `PutObject` → `demand`; DDB `GetItem`, `Query`, `PutItem`, `UpdateItem` → projects; DDB `ConditionCheckItem` → projects with `dynamodb:LeadingKeys` `PROJECT#*` (3.15); `ssm:GetParameter` → limits `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxUnroutableFraction` | IR-010 |
| `network-prep`, `demand-build` execution | ECR pull on SUMO repo; logs on own group | IR-009, IR-010 |
| `run` state machine | `ecs:RunTask` → `sumo` task def family (with `ecs:cluster` condition); `iam:PassRole` → `sumo` task + execution roles (`iam:PassedToService` `ecs-tasks.amazonaws.com`); `ecs:StopTask`, `ecs:DescribeTasks` → tasks in sim cluster; `events:PutTargets`, `PutRule`, `DescribeRule` → `rule/StepFunctionsGetEventsForECSTaskRule`; `lambda:InvokeFunction` → `run-validator`, `run-finalizer`, `run-failure-handler`; `dynamodb:UpdateItem` → simulations | 3.6 |
| `networkPrep`, `demandBuild` state machines | same pattern for their job and failure function; no DynamoDB | IR-009, IR-010 |
| `planning` runtime | Bedrock invoke → `bedrockModelArns`; ECR pull own repo; `ssm:GetParameter` → `/simtj/<env>/planning/apiBaseUrl`. No S3, no DynamoDB (13.1, 13.5) | 13.1, 13.5, IR-015 |
| `evaluation` runtime | Bedrock invoke → `bedrockModelArns`; ECR pull own repo; `ssm:GetParameter` → `/simtj/<env>/evaluation/apiBaseUrl`. No S3, no DynamoDB (13.1, 13.5) | 13.1, 13.5, IR-016 |
| custom-resource providers | SES policy CR: `ses:CreateEmailIdentityPolicy`, `UpdateEmailIdentityPolicy`, `DeleteEmailIdentityPolicy` → identity ARN; waiter: `ses:GetEmailIdentity` → identity ARN; IoT endpoint CR: `iot:DescribeEndpoint` → `*` (exception); runtime log retention CR: `logs:PutRetentionPolicy` → runtime log group | PLATFORM |

`lib/iam-exceptions.ts` lists the only `Resource: "*"` statements, each with a reason: `iot:DescribeEndpoint` (AWS defines no resource), `ecr:GetAuthorizationToken` (same), `logs:CreateLogDelivery`/`GetLogDelivery`/`UpdateLogDelivery`/`DeleteLogDelivery`/`ListLogDeliveries`/`PutResourcePolicy`/`DescribeResourcePolicies`/`DescribeLogGroups` for Step Functions vended logs (same), and `xray:PutTraceSegments`/`PutTelemetryRecords` when `tracing` is on.

**Lint rules** (`lintPermissions`, checked at synth and in tests):

| Rule | Fails when | Req |
|---|---|---|
| `NO_SERVICE_WILDCARD` | any action is `*` or `<service>:*`, or contains `*` for S3, DynamoDB, IoT, Bedrock or AgentCore | 3.2 |
| `NO_STAR_RESOURCE` | `Resource: "*"` with an action not in `iam-exceptions.ts` | 3.3 |
| `NO_SCAN` | `dynamodb:Scan` anywhere | 9.9 |
| `NO_SES_SEND` | any `ses:Send*` | 14.24 |
| `NO_SSM_WRITE` | `ssm:PutParameter`, `DeleteParameter(s)`, `LabelParameterVersion`, `AddTagsToResource` on limits or the flag | 5.14 |
| `AGENT_NO_DATA` | a runtime role holds any action starting `s3:` or `dynamodb:` (supersedes the former write-only rule; 3.8 is a subset) | 3.8, 13.1, 13.5 |
| `AGENTCORE_INVOKERS` | `bedrock-agentcore:InvokeAgentRuntime` on a role other than `planning-worker`, `evaluation-worker`, or on a runtime other than the worker's own (`planning-worker` → planning, `evaluation-worker` → evaluation) | 3.9 |
| `COGNITO_ADMIN_SCOPE` | an allowlist action on a role other than `allowlist-admin`, except the read-only `ListUsers`, `AdminGetUser` and `AdminListGroupsForUser` on `membership`; any other Cognito action on `membership` | 3.13, 14.33 |
| `PROJECT_DELETE_EXCLUSIVE` | `s3:DeleteObject` on the `project` pattern (`projects/*`), `s3:DeleteObjectVersion` anywhere, or `dynamodb:BatchWriteItem` on either table, on any role other than `project-delete-worker`; or `s3:DeleteObject` on any role other than `project-delete-worker` on a pattern outside that role's allowed narrow set (`orphan-sweeper`: `networkRevision`, `zoneSet`, `scenarioVersion`; `comparison`: `comparisonResult`; `planning-worker`: `planningResult`; `evaluation-worker`: `evaluationReport`; every other role: none); or `project-delete-worker` holds `s3:DeleteObjectVersion`, `s3:ListBucket` without the `s3:prefix` `projects/*` condition, or any S3 or DynamoDB resource outside 22.4 and 22.5 | 3.16, 22.4, 22.5, 22.6 |
| `PROJECT_DELETE_INVOKER` | `lambda:InvokeFunction` on `project-delete-worker` from a role other than `project-delete-api`, or `project-delete-api` invoking any other function | 22.3 |
| `PRETOKEN_LOGS_ONLY` | `pre-token` has any non-logs action | 20.8 |
| `NO_E2E_SECRET_READ` | any role can read `/simtj/dev/auth/e2e-users` | 14.42 |
| `SINGLE_OWNER` | one `ComponentId` appears in two stacks or two roles share an ID | 3.1 |
| `PROJECT_CONDITION_CHECK` | `dynamodb:ConditionCheckItem` on the Projects_Table for `demand-build`, `comparison`, `planning-api`, `planning-worker`, `evaluation-api`, `evaluation-worker` or `run-create` without the `ForAllValues:StringLike` `dynamodb:LeadingKeys` `PROJECT#*` condition, or on the Simulations_Table for any of them | 3.15 |
| `REGISTERED` | `requestId` is not `PLATFORM` and has no Request_Register row | 19.5 |

`PROJECT_DELETE_EXCLUSIVE` reads 22.6 as the whole-project pattern `projects/*`. The `orphan-sweeper` (IR-011) keeps `s3:DeleteObject` on the narrower `networkRevision`, `zoneSet` and `scenarioVersion` patterns, which predate Requirement 22; 22.6 now states that these narrower grants stay (A-47, Cross-spec gap G-18 resolved). The Self_Cleanup grants of 3.16 are the only other narrow deletes: each writer may delete only the one key kind it writes, after its `ConditionCheck` on `deleting = true` fails (A-48). Entries marked **BLOCKED** in the table above are kept in `PERMISSIONS` with `blocked: true` and are skipped by `toPolicyStatements`, so they are visible in review but not synthesized.

### Limits_Parameters (`lib/limits.ts`)

| Name | Default | Allowed range (override) | Unit | Readers | Source |
|---|---|---|---|---|---|
| `maxConcurrentRuns` | 2 | 1..20 | runs | `run-create` | 5.5 |
| `maxRunsPerUserPerDay` | 20 | 1..500 | runs | `run-create` | 5.5 |
| `maxStudyAreaKm2` | 4 | 0.1..10 | km² | `area` | 5.5, D-01 |
| `maxRunDurationSeconds` | 7,200 | 60..`MAX_RUN_DURATION_SECONDS` | s | `run-create` | 5.5 |
| `maxAiRequestsPerUserPerDay` | 30 | 1..500 | requests | `planning-api`, `evaluation-api` | 5.5 |
| `runTaskTimeoutSeconds` | = context `runTaskTimeoutSeconds` (mirror, not overridable separately) | — | s | `run-create` (simulation-lifecycle 2.6) | IR-012 |
| `maxNetworkEdges` | 20,000 | 100..`MAX_INDEX_EDGES` (50,000) | edges | `network-prep` | IR-009 |
| `maxPreparationSeconds` | 900 | 60..3,600 | s | `network-prep` (task timeout too) | IR-009 |
| `maxDemandTrips` | 20,000 | 1..`MAX_TRIP_COUNT` | trips | `demand-input`, `demand-build` | IR-010 |
| `maxDemandWindowSeconds` | 7,200 | 3,600..`MAX_SIM_TIME_SECONDS`, multiple of 3,600 | s | `demand-input`, `demand-build` | IR-010 |
| `maxDemandBuildSeconds` | 600 | 60..3,600 | s | `demand-build` (task timeout too) | IR-010 |
| `maxUnroutableFraction` | 0.02 | 0..1 | fraction | `demand-build` | IR-010 |
| `maxProjectDeletionSeconds` | 900 | 60..900, and ≤ `projectDeleteTimeoutSeconds` (IS-15) | s | `project-delete-worker` | IR-019, geo 29.17 |

Every default is a hypothesis until measured on Zona Río (requirements A-10, synthetic-demand A-03, geospatial A-04). Values are written as decimal strings. `maxPreparationSeconds` and `maxDemandBuildSeconds` also set the `TimeoutSeconds` of the job task steps at synth, which is safe because these parameters change only through a deploy (5.14).

### CI and deploy workflows (`.github/`)

**`.github/workflows/ci.yml`** (6.x)

- Triggers: `pull_request` to `main`, `push` to `main`. No `pull_request_target` anywhere in `.github/` (6.11).
- `permissions: contents: read` at workflow level; no `id-token` (6.9). `concurrency: { group: ci-${{ github.event.pull_request.number || github.ref }}, cancel-in-progress: true }` (6.12).
- Job `checks` on `ubuntu-latest`, `timeout-minutes: 30`. Steps, each its own `name` so the failing step is reported (6.8): checkout (SHA-pinned, `fetch-depth: 0` for the diff scan); `pnpm/action-setup` (version from `packageManager`); `actions/setup-node` with `node-version-file: .nvmrc`; `actions/setup-python` 3.12; `astral-sh/setup-uv`; then `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .`, `uv run ruff format --check .`, `pnpm --filter @simtj/contracts check:generated` (6.3, 6.4).
- Synth: `pnpm --filter infrastructure synth -c env=dev -c region=${{ vars.AWS_REGION }}` then the same for `demo`, with `AWS_ACCESS_KEY_ID`, `AWS_PROFILE` and every credential variable unset, and `CDK_DEFAULT_ACCOUNT` unset (6.5). Output to `cdk.out/dev` and `cdk.out/demo` with `--output`.
- Guard: `scripts/ci/install-cfn-guard.sh` downloads a pinned release and verifies its SHA-256, then `cfn-guard validate -r infrastructure/cdk/guard -d cdk.out --show-summary fail` and `cfn-guard test -d infrastructure/cdk/guard` (6.6).
- Secrets scan: `scripts/ci/install-gitleaks.sh` (pinned release, SHA-256 check; the `gitleaks-action` needs a license for organizations, the binary does not), then `gitleaks git --log-opts "origin/main..HEAD"` and `gitleaks dir cdk.out` (6.7, 16.7).
- Job `sumo-image` (P1, 6.13): runs when `containers/sumo-runner/**` changed (`dorny/paths-filter`, SHA-pinned), `docker/setup-qemu-action` + `docker/setup-buildx-action`, `docker buildx build --platform linux/arm64 --load=false --push=false`.
- `test/workflows.test.ts` parses every workflow YAML and checks 6.9–6.12 and that every `uses:` is `owner/repo@<40-hex>` (6.10).

**`.github/workflows/deploy.yml`** (15.x, 16.5)

```yaml
on:
  workflow_dispatch:
    inputs:
      environment: { type: choice, options: [dev, demo], required: true }
      sesHostedZoneId: { type: string, required: false }
permissions: { contents: read }
jobs:
  plan:      # environment "<env>-plan" (no reviewers), diff role
    environment: ${{ inputs.environment }}-plan
    permissions: { contents: read, id-token: write }
    steps: [checkout, setup, install, build,
            aws-actions/configure-aws-credentials@<sha> (role-to-assume: SimTJ-Shared-Diff),
            "scripts/deploy-gates.sh --env ${{ inputs.environment }}",
            "pnpm --filter infrastructure diff -c env=… (printed to the job summary)"]
  deploy:    # environment "<env>" with required reviewers (A-07)
    needs: plan
    environment: ${{ inputs.environment }}
    permissions: { contents: read, id-token: write }
    steps: [checkout, setup, install, build,
            configure-aws-credentials (role-to-assume: SimTJ-Shared-Deploy-<env>),
            "scripts/deploy-gates.sh --env …", "cdk diff", "cdk deploy --all --require-approval never -c env=…"]
```

The reviewer approves the `deploy` job after reading the `plan` job's diff (15.3, 15.7). `tileApiKey` comes from the GitHub environment secret `TILE_API_KEY`, the region from `vars.AWS_REGION`, the hosted zone ID from the input or `vars.SES_HOSTED_ZONE_ID`. The workflow references no `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` (16.5).

### Scripts (`scripts/`)

All operator scripts source `scripts/lib/guard.sh`:

```bash
require_interactive()   # exit 3 if [ ! -t 0 ] or [ -n "${CI:-}" ]  (before any aws call)
require_env "$1"        # exit 2 unless dev|demo (dev only where stated)
confirm_env "$env"      # print env, account (aws sts get-caller-identity), region; read -r; exit 4 on mismatch
```

| Script | Behavior | Req |
|---|---|---|
| `deploy.sh --env <env> [-c k=v…]` | `require_interactive`, `confirm_env`, `deploy-gates.sh`, `cdk diff`, `cdk deploy --all` | 15.4–15.7 |
| `deploy-gates.sh --env <env>` (also used by CI) | exits 5 naming the first failing key: `sumoImageDigest`, `planningImageDigest`, `evaluationImageDigest` missing/`UNSET`; `tileApiKey` missing/empty/`UNSET`; `webHostedZoneId` `UNSET`; `sesHostedZoneId` missing when domain-create path; for `demo` with `sesRequireProductionAccess`, `aws sesv2 get-account` `ProductionAccessEnabled` must be `true` | 14.29, 14.55, 15.6, 21.18, 21.19 |
| `teardown.sh <env> [--execute] [--include-demo] [--include-shared]` | dry run lists stacks (order from `scripts/lib/stack-order.mjs` over `cdk.out/manifest.json`) and retained resources; `--execute` needs interactive + typed name; deletes in reverse dependency order; prints every retained ARN at the end | 17.1–17.6 |
| `create-first-admin.sh --env <env> <email>` | `require_interactive`; email checked with the contracts `Email` pattern (lowercase); `AdminGetUser` must return `UserNotFoundException`; `AdminCreateUser` (`email`, `email_verified=true`, `--message-action SUPPRESS`, no password) → `AdminAddUserToGroup simtj-admin` → prints `sub` and env | 14.31, 14.32, 14.56 |
| `set-auth-secrets.sh dev [--file <path>]` | `dev` only; reads with `read -rs` or from file; writes with `aws secretsmanager put-secret-value --secret-string file:///dev/stdin`; never echoes | 14.39, 14.40 |
| `create-e2e-users.sh dev` | `dev` only; reads the secret, for each user `AdminCreateUser` with a temporary password (random, piped), `AdminSetUserPassword --permanent`, `AdminAddUserToGroup` to the group named in the secret; refuses unknown group names; creates no group | 14.34, 14.40 |
| `revoke-user-sessions.sh <env> <username>` | `AdminUserGlobalSignOut`, prints username and env (P1) | 14.35 |
| `seed-demo-fallback.sh --source-env dev --run-id <runId>` | wrapper around `scripts/seed-demo-fallback.mjs`, which uses `@simtj/contracts` `parseContract('ResultManifest', …)` and `checkSeedSource` (P1) | 7.3–7.6, 7.8 |

The secret value format (E2E_Users_Secret) is JSON `{ "users": [{ "username", "password", "group" }] }` with `group` one of `ROLES`; the script maps User_A to User_D as in the Glossary.

`test/scripts.test.ts` runs each script with a fake `aws` binary first in `PATH` that records its arguments, and asserts the exit code and that no AWS call happened in each refusal case (no TTY, `CI=1`, bad env, bad email, existing user).

### Runbooks and README

- `docs/runbooks/ses-email.md`: the eight sections of 14.28 in order. `test/runbook.test.ts` reads the `##` headings and checks their order and the required commands. `docs/runbooks/` gets `infra-agent` as owner in a `structure.md` PR (requirements A-16).
- `infrastructure/cdk/README.md`: deploy prerequisites (bootstrap in the region and `us-east-1`, Bedrock model access with `aws bedrock list-inference-profiles` and the confirmation date (13.9), cost allocation tag activation, GitHub environments and reviewers (A-07), IS-3/IS-5/IS-6 checks), the first-deploy sequence, and a "Measured" section for the Pre_Token_Trigger p95 (20.12), first synth time and the first month's cost.

### Request_Register (`infrastructure/cdk/REQUESTS.md`)

Format (19.1). One Markdown table, rows ordered by `requestId`, IDs `IR-NNN` with no gaps. `status` ∈ `REQUESTED`, `ACCEPTED`, `BLOCKED`, `IMPLEMENTED`, `REJECTED`. `pr` is `—` or `#<number>`. A `BLOCKED` or `REJECTED` row names the reason in `resources`. `lib/register.ts` parses the file; `test/register.test.ts` checks the format and that every `PERMISSIONS` entry and every `ComponentFunction` references an existing row (19.5).

```markdown
| requestId | requestingSpec | resources | permissions | status | pr |
|---|---|---|---|---|---|
| IR-001 | geospatial-persistence | … | … | ACCEPTED | — |
```

Initial rows, written by the first infrastructure PR:

| requestId | requestingSpec | resources | permissions | status |
|---|---|---|---|---|
| IR-001 | geospatial-persistence | Pre_Token_Trigger function `pre-token` (V2_0) wired to the user pool (20.2) | own logs only | ACCEPTED |
| IR-002 | geospatial-persistence | Projects_Table `GSI1` with `PROJECTS` partition, `MemberIndex` (9.2, 9.11; geo A-13) | — | ACCEPTED |
| IR-003 | geospatial-persistence (A-34, GP-11) | `membership` function, member routes | `cognito-idp:ListUsers`, `AdminGetUser` and `AdminListGroupsForUser` on user pool, read-only (3.13, 14.33, IS-14) | ACCEPTED |
| IR-004 | geospatial-persistence | `allowlist-admin` function, `/admin/users` routes | 14.33 action list. The former `ListUsersInGroup` request is withdrawn: geo GP-10 pages with `ListUsers` + `AdminListGroupsForUser` (G-04 resolved) | ACCEPTED |
| IR-005 | geospatial-persistence | `project`, `version`, `artifact-access`, `approval` functions and routes | per permission table. Amendment (A-48): `approval` `GetItem` on the Source_Version item (`SCENARIO#*`/`VERSION#*`, `ConsistentRead`) and `PROPOSAL#*`/`META`, `s3:GetObject` on `scenarioVersion` for `interventions.json` (3.14) | ACCEPTED (amended) |
| IR-006 | geospatial-persistence (D-14) | `zone-set` function; zone set routes; S3 `projects/*/areas/*/zone-sets/*` per the data-contracts Key_Builder (not `zones/`, geo A-30 superseded) | per permission table | ACCEPTED |
| IR-007 | geospatial-persistence (D-14) | `demand-input` function; `demand-builds`, `demand-revisions`, `demand-switch` routes; start of DemandBuild machine (geo A-29) | per permission table | ACCEPTED |
| IR-008 | geospatial-persistence (D-14) | `GET /fixture-boundary`, `GET /projects/{projectId}/areas/{areaId}`; `maxStudyAreaKm2` read | `ssm:GetParameter` | ACCEPTED |
| IR-009 | geospatial-persistence (A-02, A-04) | `network-prep` Fargate job and roles, NetworkPrep machine, `network-prep-failure` function, Limits `maxNetworkEdges`, `maxPreparationSeconds` | per permission table | ACCEPTED (needs G-02, G-03) |
| IR-010 | synthetic-demand (A-01, A-03) | `demand-build` Fargate job and roles, DemandBuild machine, `demand-build-failure` function, Limits `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds`, `maxUnroutableFraction` | per permission table. Amendment (A-48): `demand-build` task `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15) | ACCEPTED (amended; needs G-02, G-03) |
| IR-011 | geospatial-persistence | `orphan-sweeper` daily schedule | S3 list/delete on area and scenario prefixes | ACCEPTED |
| IR-012 | simulation-lifecycle (A-01, 2.1, 2.9) | Run machine, run routes, run and lifecycle functions, reconciler rule, SUMO task `dynamodb:UpdateItem`, IoT publish, `runTaskTimeoutSeconds` Limits_Parameter mirror | per permission table. Amendments (A-48): SR-13 `run-create` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); SR-14 Simulations_Table `ProjectItemsIndex` projection `INCLUDE` [`status`] (9.12) | ACCEPTED (amended: SR-13, SR-14) |
| IR-013 | realtime-mqtt (A-06, A-08, A-10) | IoT authorizer, signing disabled | `GetItem` on both tables | ACCEPTED |
| IR-014 | scenario-comparison (A-03, A-15, SC-3, G-02) | `comparison` function and routes; comparison list on the existing Projects_Table `GSI1` (partition `PROJECT#<projectId>#COMPARISONS`), no new index (the A-09 index request is closed); env `PROJECT_ITEMS_PK_ATTRIBUTE` (3.18) | per permission table. Amendment (A-48): `Query` on projects/GSI1 (3.17), `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15), `s3:DeleteObject` on `projects/*/comparisons/*/result.json` only (3.16) | ACCEPTED (amended) |
| IR-015 | ai-planning-agent (A-02, PA-1, PA-13, PA-15) | `planning-api`, `planning-worker` (python3.12, worker 290 s, retries 0), planning runtime with the Access_Token_Header allowlist, SSM `/simtj/<env>/planning/apiBaseUrl` | per permission table; the bearer-token inbound request is replaced by the allowlisted header (13.10, G-08 resolved). Amendment (A-48): `planning-api` and `planning-worker` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); `planning-worker` `s3:DeleteObject` on `projects/*/ai/*/result.json` only (3.16) | ACCEPTED (amended) |
| IR-016 | ai-evaluation-agent (A-03, EA-1, EA-13, EA-16, EA-17) | `evaluation-api`, `evaluation-worker` (same settings), evaluation runtime with the header allowlist, SSM `/simtj/<env>/evaluation/apiBaseUrl`, route `GET /projects/{projectId}/ai/evaluation-requests` | per permission table. Amendment (A-48): `evaluation-api` and `evaluation-worker` `ConditionCheckItem` on projects with `LeadingKeys` `PROJECT#*` (3.15); `evaluation-worker` `s3:DeleteObject` on `projects/*/ai/evaluations/*/report.json` only (3.16) | ACCEPTED (amended) |
| IR-017 | web-shell-auth, realtime-mqtt (A-02) | Runtime_Config fields per IS-8 incl. `envName`, `cognitoRegion`, `emailSandbox`, optional `terrainSourceUrl` | — | ACCEPTED (21.16 amended, A-42) |
| IR-018 | integrated-e2e (A-02, A-13, A-20) | Local_Fixture_Mode CI job, `e2e-cloud` environment; User_E in E2E_Users_Secret; dev-only token path without email | User_E: ACCEPTED (data only). Token path: **REJECTED**, conflicts with 14.13 (E2E_Client is the only password client and no other path issues tokens) | REQUESTED |
| IR-019 | geospatial-persistence (A-35, Requirement 29; infra Requirement 22) | `project-delete-api` and `project-delete-worker` functions; routes `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`; `ProjectItemsIndex` (`ProjectItemsPK`) on both tables (9.12); Limits_Parameter `maxProjectDeletionSeconds`; on-failure queue and alarm (22.9) | per permission table; `Query` on simulations/ProjectItemsIndex for `project-delete-api`, read-only (22.3, IS-13); `states:StopExecution` not granted (A-46) | ACCEPTED |

## Data Models

This package declares no shared wire shape. It imports from `@simtj/contracts`: `ROLES` and `ROLE_RANK` (group names and precedence), the Key_Builder template table (S3 patterns), `MAX_RUN_DURATION_SECONDS`, `MAX_INDEX_EDGES`, `MAX_TRIP_COUNT`, `MAX_SIM_TIME_SECONDS` (limit ranges), the `Email` pattern (scripts and `alertEmails`), `ID_PATTERNS.run` (seeder argument), and `parseContract('ResultManifest', …)` (seeder). The types below are internal to `infrastructure/cdk` and `scripts/`.

### `InfraConfig` (`lib/config.ts`)

```ts
export type EnvName = 'dev' | 'demo';
export class ConfigError extends Error {           // message is exactly `SIMTJ_CONFIG_${kind}: ${key}`
  readonly kind: 'INVALID' | 'MISSING'; readonly key: string;
}
export type SesMode =
  | { kind: 'DOMAIN_CREATE'; domain: string; localPart: string; hostedZoneId: string | 'UNSET' }
  | { kind: 'DOMAIN_EXISTING'; domain: string; localPart: string }
  | { kind: 'EMAIL_FALLBACK'; email: string };
export interface InfraConfig {
  readonly env: EnvName;
  readonly envPrefix: `SimTJ-${'Dev' | 'Demo'}-`;
  readonly lowerPrefix: `simtj-${EnvName}-`;
  readonly region: string;
  readonly account: string | undefined;               // undefined only for synth (8.3)
  readonly web: { domainName: string; hostedZoneId: string | 'UNSET'; hostedZoneName: string;
                  origins: readonly string[]; apiDomainName?: string; authDomainName?: string };
  readonly auth: { domainPrefix: string; callbackPath: string; logoutPath: string;
                   refreshTokenValidityHours: number; e2eClient: boolean };   // e2eClient === (env === 'dev')
  readonly ses: { mode: SesMode; senderAddress: string; requireProductionAccess: boolean;
                  dailySendAlarmThreshold: number; emailSandbox: boolean };
  readonly cost: { monthlyBudgetUsd: number; alertEmails: readonly string[] };
  readonly limits: Readonly<Record<LimitName, number>>;
  readonly bedrock: { modelArns: readonly string[]; inferenceProfileId: string };
  readonly images: { sumo: Digest; planning: Digest; evaluation: Digest };   // Digest = `sha256:${string}` | 'UNSET'
  readonly compute: { runTaskTimeoutSeconds: number; sumoCpu: number; sumoMemoryMiB: number;
                      prepCpu: number; prepMemoryMiB: number; projectDeleteTimeoutSeconds: number };
  readonly tiles: { styleUrl: string; apiKey: string | 'UNSET'; attribution: string; terrainSourceUrl?: string };
  readonly observability: { tracing: boolean; logLevel: 'INFO' | 'DEBUG'; retentionDays: 30 | 90 };
  readonly removal: { stateful: 'RETAIN' | 'DESTROY'; deletionProtection: boolean };
  readonly githubRepo: string | undefined;
  readonly iotLoggingOwner: EnvName | 'none';
}
export function loadConfig(ctx: ContextReader, procEnv: Readonly<Record<string, string | undefined>>): InfraConfig;
export interface ContextReader { tryGetContext(key: string): unknown }
```

`ConfigError.message` never contains the rejected value, so a mistyped secret pasted into context cannot reach CI logs.

### Planner outputs

```ts
// lib/runtime-config.ts (21.16, 21.23)
export interface RuntimeConfigInput { cfg: Pick<InfraConfig, 'env' | 'region' | 'web' | 'tiles' | 'ses'>;
  httpApiUrl: string; userPoolId: string; publicClientId: string; cognitoDomain: string; iotEndpoint: string; fallbackMode: string }
export function buildRuntimeConfig(i: RuntimeConfigInput): RuntimeConfigDocument;   // apiBaseUrl = https://<apiDomainName> when set

// lib/naming.ts (8.5)
export type NameKind = 'stack' | 'mixedCase' | 'lowercase' | 'agentCoreRuntime';
export function checkPhysicalName(kind: NameKind, name: string, env: EnvName): boolean;

// lib/iam-match.ts
export function iamGlobMatch(pattern: string, value: string): boolean;   // IAM '*' and '?' semantics, no other metacharacters

// lib/table-schema.ts (IS-12)
export const PROJECT_ITEMS_INDEX_NAME = 'ProjectItemsIndex';
export const PROJECT_ITEMS_PK_ATTRIBUTE = 'ProjectItemsPK';   // value from @simtj/contracts projectItemsPartitionValue()
export const PROJECT_ITEMS_PROJECTION = { projects: 'KEYS_ONLY', simulations: { INCLUDE: ['status'] } } as const;   // 9.12
export const PROJECT_LEADING_KEYS_CONDITION = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJECT#*'] } } as const;   // 3.15

// lib/dns-plan.ts
export type PlannedRecord =
  | { type: 'CNAME'; purpose: 'DKIM'; zone: 'ses'; name: string; value: string }
  | { type: 'A' | 'AAAA'; purpose: 'WEB' | 'API' | 'AUTH'; zone: 'web'; name: string; alias: 'distribution' | 'apiDomain' | 'cognitoDomain' }
  | { type: 'CNAME'; purpose: 'ACM_VALIDATION'; zone: 'web'; name: 'FROM_CERTIFICATE' };
export function planDnsRecords(cfg: Pick<InfraConfig, 'ses' | 'web'>, dkim?: readonly { name: string; value: string }[]): PlannedRecord[];

// lib/auth-urls.ts
export function deriveAuthUrls(origins: readonly string[], callbackPath: string, logoutPath: string):
  { callbackUrls: string[]; logoutUrls: string[] };

// lib/csp.ts
export interface CspInput { apiOrigin: string; cognitoOrigin: string; iotWssOrigin: string; extraStyleSrc?: readonly string[];
  terrainOrigin?: string }   // origin of terrainSourceUrl when set; added to connect-src and img-src only (A-39 widening)
export function buildCsp(i: CspInput): string;        // directives in a fixed order, separated by '; '

// lib/web/spa-rewrite.js (CloudFront Function, also loaded by tests through node:vm)
// function handler(event) → event.request with uri '/index.html' iff isNavigationPath(uri)
export function isNavigationPath(uri: string): boolean;   // exported for tests via a module.exports shim

// lib/asl-check.ts
export interface AslState { name: string; next: string[]; writes: readonly ('SUCCEEDED' | 'FAILED' | string)[] }
export function findValidationBypass(states: readonly AslState[], from: string, validator: string): string[] | null;

// lib/limits.ts
export interface LimitDefinition { name: LimitName; default: number; min: number; max: number;
  integer: boolean; multipleOf?: number; requestId: `IR-${number}` | 'REQ-5.5'; readers: ComponentId[] }
export const LIMIT_DEFINITIONS: readonly LimitDefinition[];
export function resolveLimits(overrides: unknown): Readonly<Record<LimitName, number>>;   // throws ConfigError

// scripts/lib/stack-order.mjs
export function teardownOrder(manifest: { stacks: Record<string, { dependencies: string[] }> },
  opts: { env: 'dev' | 'demo'; includeDemo: boolean; includeShared: boolean }): string[];

// scripts/lib/seed-check.mjs
export type SeedRefusal = 'NOT_SUCCEEDED' | 'CHECKSUM_MISMATCH' | 'BAD_SUMO_VERSION' | 'INVALID_MANIFEST' | 'NOT_SUMO_WRITTEN' | 'MISSING_OBJECT';
export function checkSeedSource(manifestJson: unknown, objects: ReadonlyMap<string, Uint8Array>,
  writer: { manifestWriterRole: string; expectedRole: string }): { ok: true } | { ok: false; reason: SeedRefusal };
```

### Runtime_Config document (`/config.json`)

Owned by `web-shell-auth` (its glossary and Requirement 21.16, A-40, A-42). Written per IS-8 by `buildRuntimeConfig`; the key set is exactly the rows below, with `terrainSourceUrl` present only when the context key is set:

| Field | Source |
|---|---|
| `envName` | `cfg.env` |
| `apiBaseUrl` | HTTP API URL or `https://<apiDomainName>` |
| `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId` | `cfg.region`, Auth_Stack outputs (Public_Client only) |
| `cognitoDomain` | `https://<authDomainPrefix>.auth.<region>.amazoncognito.com` or `https://<authDomainName>` |
| `iotEndpoint` | `IotEndpoint` custom resource (`<prefix>-ats.iot.<region>.amazonaws.com`) |
| `tileStyleUrl`, `tileApiKey`, `tileAttribution` | context (key at deploy only) |
| `terrainSourceUrl` | context, only WHERE set (validated by 21.26) |
| `fallbackMode` | Fallback_Flag value at deploy (`demo`), `off` (`dev`) (A-40) |
| `emailSandbox` | context `emailSandbox` |

### Tags

| Tag | Value |
|---|---|
| `simtj:env` | `dev` \| `demo` (`shared` on CI_Access_Stack) |
| `simtj:stack` | stack name |
| `simtj:owner-spec` | owning spec of the runtime code, or `infrastructure-security` |

### Request_Register row

```ts
export interface RegisterRow { requestId: `IR-${string}`; requestingSpec: string; resources: string; permissions: string;
  status: 'REQUESTED' | 'ACCEPTED' | 'BLOCKED' | 'IMPLEMENTED' | 'REJECTED'; pr: '—' | `#${number}` }
export function parseRegister(markdown: string): RegisterRow[];      // throws RegisterFormatError(line, reason)
export function renderRegister(rows: readonly RegisterRow[]): string;
export function checkRegisterLinks(rows: readonly RegisterRow[], ids: readonly string[]): string[];  // missing IDs
```

Cells may not contain `|` or newlines; `renderRegister` rejects them instead of escaping, so the file stays readable as plain Markdown.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The requirements of this spec contain no `FOR ALL` criterion, because most of the spec is declarative CDK, which is tested with assertion tests, cfn-guard and cdk-nag. That still holds after the A-42 to A-46 amendments: the new and changed criteria are declarative, so they are covered by widening Properties 6 and 11 and by the new Properties 20 to 22 on the pure logic behind them. The pure decision logic behind those templates is property-tested, as `testing.md` requires. Each property names the pure function it targets. Generators are bounded by `Contract_Constants`, and every test runs under the central fast-check budget from `vitest.setup.ts` (100 runs, fixed CI seed).

### Property 1: Environment, region and account resolution

*For any* combination of the context keys `env`, `region`, `account`, `devAccount`, `demoAccount` and the variables `CDK_DEFAULT_REGION`, `AWS_REGION`, `CDK_DEFAULT_ACCOUNT` (each present, absent or malformed), `loadConfig` returns the region from the first set source in the order context, `CDK_DEFAULT_REGION`, `AWS_REGION`, and the account from context, then `CDK_DEFAULT_ACCOUNT`. It throws `SIMTJ_CONFIG_INVALID: env` exactly when `env` is not `dev` or `demo`, `SIMTJ_CONFIG_MISSING: region` exactly when no region source is set, and `SIMTJ_CONFIG_INVALID: account` exactly when both per-env accounts are set and the resolved account differs from the one for `env`.

Target: `loadConfig`. **Validates: Requirements 8.1, 8.2, 8.3, 8.8**

### Property 2: Missing required keys are named

*For any* otherwise valid context from which a non-empty subset of the required keys (`monthlyBudgetUsd`, `alertEmails`, and `sesSenderEmail` when `sesSenderDomain` is unset) is removed, `loadConfig` throws `SIMTJ_CONFIG_MISSING: <key>` where `<key>` is the first removed key in `CONTEXT_KEYS` order, and the message contains no context value.

Target: `loadConfig`. **Validates: Requirements 5.3, 14.19**

### Property 3: Web origins are exactly the allowed list

*For any* `env`, valid `webDomainName` and generated `webOrigins` list (including `*`, `http` and `https` schemes, `localhost`, `127.0.0.1`, duplicates, extra origins and the empty list), `loadConfig` accepts the list exactly when it equals `["https://<webDomainName>"]` in `demo` or that origin plus optionally `http://localhost:5173` in `dev`, and otherwise throws `SIMTJ_CONFIG_INVALID: webOrigins`.

Target: `loadConfig` (`validateWebOrigins`). **Validates: Requirements 2.9, 14.10, 21.20**

### Property 4: Domain names and hosted zone IDs

*For any* generated `webDomainName`, `webHostedZoneName`, `apiDomainName`, `authDomainName`, `webHostedZoneId` and `sesHostedZoneId`, `loadConfig` throws `SIMTJ_CONFIG_INVALID: <key>` exactly when the reference predicate says so: a domain key that is not a lowercase DNS name, not a strict subdomain of `webHostedZoneName`, or (for `webDomainName`) equal in both Environment blocks; a zone ID that is set and does not match `^Z[A-Z0-9]{1,31}$`. `webHostedZoneId` resolves to `sesHostedZoneId` when unset and to `UNSET` when both are unset.

Target: `loadConfig`. **Validates: Requirements 21.6, 21.7, 21.19, 21.25, 14.54**

### Property 5: SES configuration resolves to exactly one mode

*For any* generated `sesSenderDomain`, `sesSenderLocalPart`, `sesSenderEmail`, `sesExistingIdentity` per Environment block and `sesHostedZoneId`, `loadConfig` either throws the error the reference predicate names (`sesSenderDomain`, `sesSenderLocalPart`, `sesSenderEmail` or `sesExistingIdentity` for a shared domain with neither block `true`) or returns exactly one `SesMode`: `DOMAIN_EXISTING` when the domain is set and `sesExistingIdentity` is `true`, `DOMAIN_CREATE` when the domain is set and it is not, and `EMAIL_FALLBACK` otherwise. The Sender_Address equals `<localPart>@<domain>` in both domain modes and `sesSenderEmail` in the fallback.

Target: `loadConfig` (`resolveSes`). **Validates: Requirements 14.18, 14.20, 14.25, 14.46, 14.49, 14.52, 14.53**

### Property 6: Numeric bounds and Limits_Parameters

*For any* generated override map for the Limits_Parameters and any values of `refreshTokenValidityHours`, `sumoCpu`, `sumoMemoryMiB`, `prepCpu`, `prepMemoryMiB` and `projectDeleteTimeoutSeconds`, `resolveLimits` and `loadConfig` return every name in `LIMIT_DEFINITIONS` exactly once, with the override when it is inside the declared range (and integer and multiple-of rules) and the default when absent, and throw `SIMTJ_CONFIG_INVALID: <key>` for an unknown limit name, an out-of-range value, `refreshTokenValidityHours` outside 1..720, CPU above 4,096, memory above 16,384 MiB, a CPU/memory pair Fargate does not offer, `projectDeleteTimeoutSeconds` that is not an integer in 60..900, or `maxProjectDeletionSeconds` greater than the resolved `projectDeleteTimeoutSeconds`. With no overrides, `projectDeleteTimeoutSeconds` is 900 and `maxProjectDeletionSeconds` is 900.

Target: `resolveLimits`, `loadConfig`. **Validates: Requirements 5.5, 5.8, 14.12, 22.7, 22.8**

### Property 7: Bedrock model list

*For any* generated `bedrockModelArns` list, `loadConfig` throws `SIMTJ_CONFIG_INVALID: bedrockModelArns` exactly when the list is missing or empty, any entry contains `*` or `?`, any entry is not a Bedrock ARN, or no entry is an inference profile ARN; otherwise `bedrock.inferenceProfileId` equals the resource ID after `inference-profile/` of the single inference profile entry, and `bedrock.modelArns` equals the input list in order.

Target: `loadConfig`. **Validates: Requirements 13.3, 13.8**

### Property 8: Callback and logout URLs come only from origins and paths

*For any* list of valid origins and valid `authCallbackPath` and `authLogoutPath`, `deriveAuthUrls` returns `callbackUrls` equal to `origin + callbackPath` for each origin in input order, and `logoutUrls` equal to `origin + logoutPath` likewise, with no other entry and no duplicate.

Target: `deriveAuthUrls`. **Validates: Requirements 14.9**

### Property 9: Content-Security-Policy shape

*For any* generated HTTPS origins for the API, the Cognito domain and the IoT WSS endpoint (including duplicates of each other), `buildCsp` returns a policy with exactly the directives of 21.14 in a fixed order; `script-src` is exactly `'self'`; `connect-src` contains `'self'`, each distinct input origin once (including `terrainOrigin` when given, which also appears in `img-src`) and `https://api.maptiler.com`; `form-action` contains `'self'` and the Cognito origin; and no directive contains `'unsafe-eval'`, and no directive other than `style-src` (when `extraStyleSrc` contains it) contains `'unsafe-inline'`.

Target: `buildCsp`. **Validates: Requirements 21.14, 21.16**

### Property 10: Only Navigation_Paths are rewritten to `/index.html`

*For any* generated request URI (with and without extensions, under and outside `/assets/`, `/config.json`, trailing slashes, dots in earlier segments, percent-encoding and query strings removed by CloudFront before the function runs), the CloudFront Function `handler` returns a request whose `uri` is `/index.html` exactly when the reference predicate says the URI is a Navigation_Path, and returns the URI unchanged otherwise.

Target: `lib/web/spa-rewrite.js` `handler`, executed through `node:vm`. **Validates: Requirements 21.11, 21.12**

### Property 11: The permission linter matches the IAM rules

*For any* generated permission table (components, actions drawn from real and wildcard service actions including `s3:DeleteObjectVersion` and `dynamodb:BatchWriteItem`, resource refs including `*`, `projects/*` and every index, conditions, request IDs, and `blocked` flags), `lintPermissions` reports a violation with rule R for component C exactly when the independent reference predicate for R holds for C's entries, for every rule in the lint rule table, including `AGENT_NO_DATA`, the per-runtime pairing of `AGENTCORE_INVOKERS`, `PROJECT_DELETE_EXCLUSIVE` (with the per-role Self_Cleanup patterns), `PROJECT_DELETE_INVOKER` and `PROJECT_CONDITION_CHECK`.

Target: `lintPermissions`. **Validates: Requirements 3.1, 3.2, 3.3, 3.8, 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 20.8, 22.3, 22.4, 22.5, 22.6**

### Property 12: Key_Builder keys are covered by exactly the owning roles

*For any* Key_Builder function and valid arguments generated from `@simtj/contracts/testing`, the key it returns matches the S3 `GetObject` patterns of every role declared to read that key kind and the `PutObject` patterns of exactly the roles declared to write it in the ownership model of `lib/permissions.ts`, and the `DeleteObject` patterns of exactly the roles declared to delete it (the Project_Delete_Worker for every key, the `orphan-sweeper` for its three kinds, and each Self_Cleanup writer for the one key kind it writes); no other role's `PutObject` or `DeleteObject` pattern matches it. For zone set builders this means `projects/*/areas/*/zone-sets/*`.

Target: `toIamPattern`, `S3_PATTERNS`, `PERMISSIONS`. **Validates: Requirements 2.11, 3.4, 3.14, 3.16, 22.6**

### Property 13: No statement crosses Environments

*For any* generated permission entry and either Environment, every resource ARN that `toPolicyStatements` renders for Environment E contains E's prefix (`SimTJ-<Env>-` or `simtj-<env>-`) or E's topic and parameter paths (`simtj/<env>/`, `/simtj/<env>/`), and none contains the prefix or paths of the other Environment.

Target: `toPolicyStatements`. **Validates: Requirements 8.6**

### Property 14: DNS records are exactly the planned set

*For any* resolved SES mode, hosted zone IDs (set or `UNSET`), DKIM token lists and optional `apiDomainName`/`authDomainName`, `planDnsRecords` returns three DKIM `CNAME` records exactly when the mode is `DOMAIN_CREATE` and `sesHostedZoneId` is set, no SES record otherwise, exactly one `A` and one `AAAA` record named `webDomainName`, one `A`/`AAAA` pair for `apiDomainName` and one `A` for `authDomainName` only when set, and no TXT, MX, SPF or `_dmarc` record in any case.

Target: `planDnsRecords`. **Validates: Requirements 14.45, 14.47, 14.48, 14.49, 21.8, 21.9, 21.25**

### Property 15: The manifest validation step cannot be bypassed

*For any* generated directed state graph with a start state, an ECS step, a validator state and states tagged with the statuses they write, `findValidationBypass` returns a path exactly when a brute-force enumeration of simple paths finds one from the ECS step to a state that writes `SUCCEEDED` without visiting the validator, and every path it returns is such a path.

Target: `findValidationBypass`. **Validates: Requirements 11.4**

### Property 16: Request_Register round trip

*For any* list of valid register rows with unique, gap-free `IR-NNN` IDs, `parseRegister(renderRegister(rows))` deep-equals `rows`; and *for any* rendered register with one defect injected (duplicate ID, gap, unknown status, bad `pr`, missing column, `|` in a cell), `parseRegister` throws `RegisterFormatError` naming that line.

Target: `parseRegister`, `renderRegister`. **Validates: Requirements 19.1**

### Property 17: Teardown order is reverse dependency order

*For any* generated acyclic stack dependency graph containing per-Environment stacks for `dev` and `demo` and `SimTJ-Shared-CiAccess`, `teardownOrder` returns only stacks of the target Environment (plus the shared stack exactly when `includeShared`), returns an empty list for `demo` without `includeDemo`, and orders the result so that every stack appears before every stack it depends on.

Target: `teardownOrder` (`scripts/lib/stack-order.mjs`). **Validates: Requirements 17.2, 17.3, 17.6**

### Property 18: The fallback seeder copies only verified real runs

*For any* generated result manifest (valid or with one defect) and object map, `checkSeedSource` returns `ok` exactly when `parseContract('ResultManifest', …)` succeeds, `status` is `SUCCEEDED`, `sumoVersion` matches the contract pattern, every `artifactChecksums` entry names an object present in the map whose SHA-256 equals the listed checksum, and the manifest was written by the SUMO task role; otherwise it returns the first failing reason in `SeedRefusal` order.

Target: `checkSeedSource`. **Validates: Requirements 7.3, 7.4, 7.6**

### Property 19: Every permission links to a register row

*For any* generated register and set of `requestId` references, `checkRegisterLinks` returns exactly the referenced IDs that have no row, in sorted order, and treats `PLATFORM` as always linked.

Target: `checkRegisterLinks`. **Validates: Requirements 19.5**

### Property 20: Runtime_Config has exactly the declared fields

*For any* valid `InfraConfig` (either Environment, with and without `apiDomainName`, `authDomainName` and `terrainSourceUrl`) and any deploy-time output values, `buildRuntimeConfig` returns an object whose key set is exactly `envName`, `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode` and `emailSandbox`, plus `terrainSourceUrl` exactly when it is set; `cognitoRegion` equals the resolved region; `apiBaseUrl` equals `https://<apiDomainName>` when that key is set and the HTTP API URL otherwise; and no key named `apiUrl` appears. *For any* generated `terrainSourceUrl` string (relative paths, `http:`, `HTTPS:` (accepted, because URL schemes are case-insensitive and `new URL` lowercases them), `javascript:`, embedded whitespace, credentials, empty host), `loadConfig` throws `SIMTJ_CONFIG_INVALID: terrainSourceUrl` exactly when the reference predicate says it is not an absolute `https` URL.

Target: `buildRuntimeConfig`, `loadConfig`. **Validates: Requirements 21.16, 21.23, 21.26**

### Property 21: The SUMO publish grant covers exactly the run topics of its Environment

*For any* Environment, any valid `projectId` and `runId` (generated from the `@simtj/contracts` ID patterns) and any topic suffix used by `realtime-mqtt`, `iamGlobMatch` of the SUMO task's `iot:Publish` resource pattern from `PERMISSIONS` accepts the topic ARN `topic/simtj/<env>/projects/<projectId>/runs/<runId>/<suffix>` of the same Environment, and rejects the same topic for the other Environment and any topic under `simtj/<env>/` that does not have the `projects/<projectId>/runs/<runId>` shape.

Target: `iamGlobMatch`, `PERMISSIONS`. **Validates: Requirements 12.3, 8.6**

### Property 22: Physical names follow the prefix rule and its single exception

*For any* generated name, resource kind and Environment, `checkPhysicalName` accepts the name exactly when the reference predicate does: kind `stack` or `mixedCase` and the name starts with `SimTJ-<Env>-`; kind `lowercase` and the name starts with `simtj-<env>-`; kind `agentCoreRuntime` and the name starts with `simtj_<env>_`, matches `[a-zA-Z][a-zA-Z0-9_]{0,47}` and contains no hyphen. No other kind accepts an underscore prefix, and no name with the other Environment's prefix is accepted.

Target: `checkPhysicalName`. **Validates: Requirements 8.5, 13.1**

## Error Handling

### Synth-time errors

| Condition | Behavior |
|---|---|
| Any context rule fails | `loadConfig` throws `ConfigError`; `bin/app.ts` lets it propagate, `cdk synth` exits non-zero with `SIMTJ_CONFIG_INVALID: <key>` or `SIMTJ_CONFIG_MISSING: <key>`. The value is never printed. |
| Permission table violates a lint rule | `loadConfig` throws `SIMTJ_CONFIG_INVALID: permissions`; the test run prints the `PolicyViolation` list. |
| Unsuppressed cdk-nag error | Synth fails with the rule ID and construct path. A new suppression needs a reason in `nag-suppressions.ts` (3.11). |
| Missing `dist` build output | Synth uses the `repo-scaffold` placeholder, so CI keeps working; deploy gates reject `UNSET` digests but not placeholder Lambda code, so the README first-deploy sequence requires `pnpm build` from a clean tree first. |

### Deploy-time gates (`scripts/deploy-gates.sh`)

Exit codes: `2` bad Environment, `3` not interactive or `CI` set (operator scripts only, never the workflow), `4` typed name mismatch, `5` deploy prerequisite missing, with the key name on stderr. The workflow and the script share the gate, so a gate cannot pass in one path and fail in the other.

### Deploy failures and rollback

| Failure | Handling |
|---|---|
| `SesVerificationWaiter` times out (60 min) | The Auth_Stack rolls back. The `RETAIN` identity stays; the runbook tells the operator to check DKIM records and redeploy with `sesExistingIdentity=true` for that Environment. |
| Existing SES identity policy with the same name | `CreateEmailIdentityPolicy` fails; the custom resource reports the SES error code. The operator removes the stale policy only if it belongs to SimTJ City (runbook). |
| Cross-region export of the certificate fails | The Web_Stack rolls back; the Web_Cert_Stack stays. No data loss, because the Web_Bucket holds only rebuildable output. |
| IoT logging singleton conflict (IS-5) | The second deploy fails with `AlreadyExists`; fix `iotLoggingOwner`. |
| Stateful resource replacement in `demo` | `RETAIN` and deletion protection make CloudFormation fail instead of deleting; `cdk diff` in the plan job shows `replace` before approval. |

### Runtime errors this spec influences

- **API Gateway-generated responses are not `ErrorEnvelope`s.** The HTTP API JWT authorizer returns `401 {"message":"Unauthorized"}` and throttling returns `429 {"message":"Too Many Requests"}`. HTTP APIs cannot customize these bodies. Clients map a 401 without an envelope to `UNAUTHENTICATED` and a 429 to `RATE_LIMITED` (retryable), both from the `data-contracts` error code table. Cross-spec gap G-05.
- **Reserved concurrency on `run-create`** turns a burst above `maxConcurrentRuns` concurrent create requests into Lambda throttles, which API Gateway returns as `503`/`429`-class errors. `run-create`'s own admission check still returns `RATE_LIMITED` envelopes for the daily and concurrent run limits.
- **Async failures** of `planning-worker` and `evaluation-worker` are not retried (5.15); the event lands in the on-failure queue and raises the per-function `Errors` alarm. The worker's request item is moved to `FAILED` by the stuck-request rule of the owning spec (PA-11, EA-15).
- **Project deletion failures**: a `project-delete-worker` event that still fails after the two async retries lands in its on-failure queue, which raises the 22.9 alarm. The Project_Deletion_Record stays `FAILED` or `DELETING` (geo 29.17), and a repeated `DELETE` restarts the cascade (geo 29.7). Because the worker holds no `s3:DeleteObjectVersion`, an operator can restore objects from noncurrent versions during the 30/90-day window.
- **Job crashes** route through `Catch States.ALL` to the `*-failure` functions, which set the study area or demand build to `FAILED`; the job machine alarms fire on `ExecutionsFailed`.
- **Pre_Token_Trigger errors** fail the sign-in (20.5) and fire its `Errors` alarm.

## Testing Strategy

### Layers

1. **Property tests** (fast-check, Properties 1–22) on the pure functions in `lib/` and `scripts/lib/`. Each test is named `Property N: <title>` and carries the tag comment `// Feature: infrastructure-security, Property N: <title>` and `Validates: Requirements X.Y`. One test per property. No test passes `numRuns` or `seed` (repo-scaffold WS-PBT); the budget is 100 runs from `vitest.setup.ts`.
2. **Stack assertion tests**, one file per stack (`lib/stacks/<name>-stack.test.ts`, 1.7), each synthesizing the stack for `dev` and `demo` with a fixture config and using `Template.fromStack` to assert resource counts and key properties. These cover the EXAMPLE criteria: bucket settings (2.x), tables (9.x) and `ProjectItemsIndex` on both tables (IS-12), user pool and clients (14.x), groups and no users (14.16, 14.17), state machine definition (4.2–4.5, 11.x), IoT (12.x), runtimes, repositories, header allowlist and no data actions (13.1, 13.10), Python runtimes (10.4), AI worker timeout, zero retries and on-failure destination (5.10, 5.15), the project deletion route, functions, roles, worker timeout and on-failure destination (22.1–22.5, 22.7, 22.11), web (21.22), alarms (18.x, 14.30, 20.11, 22.9).
3. **Per-role policy snapshots** (3.12): `test/role-policies.test.ts` collects every `AWS::IAM::Policy` and inline policy per Component_Role and compares action and resource lists with the expectation rendered from `PERMISSIONS`. An added action or resource fails the test.
4. **Whole-app scans** after synth of both Environments into a temp `cdk.out`: tags on every taggable resource (5.4), physical name prefixes through `checkPhysicalName` (8.5), log retention on every log group and `LoggingConfig` on every function (4.6, 5.12), no `AWS::IAM::User`/`AccessKey` (3.10), no `SecretValue.unsafePlainText` in sources (14.37), the sentinel scan with `E2E_USER_PASSWORD` set (14.38), no literal region or account in `bin/` and `lib/` with the single `us-east-1` allowlist entry (8.4), no `fromLookup` (1.4), no `exportName` (1.5), only allowlisted external references (1.6), no email or username in policy conditions (14.41).
5. **cfn-guard** rules with `guard/tests/*.yaml` positive and negative cases: buckets (2.12, 21.1), log groups and Step Functions logging (18.8), IAM wildcards and users (3.2, 3.10), Lambda log config (4.6).
6. **Workflow and script tests**: YAML checks for 6.x and 15.2/16.5; scripts run against a fake `aws` binary for every refusal and success case of 14.31–14.40, 15.4–15.6, 17.1–17.5, 21.18, 21.19, 14.29, 14.55.
7. **Document tests**: SES_Runbook heading order (14.28), README prerequisites (13.9), committed `cdk.json` contains no `tileApiKey` and no `admin` key (14.56, 21.18), Request_Register format and links, including the IR-019 row for both project deletion functions and the route (22.10). `test/no-handler-copies.test.ts` covers the "no copy of either handler source" half of 22.10.

### Per-requirement minimum (testing.md)

Each requirement gets one happy path (valid config, both Environments synthesize), one invalid input asserting the exact `SIMTJ_CONFIG_*` message or script exit code, and one fixture-based boundary test. For this spec the boundary is the synthesized template set in `cdk.out/` read by cfn-guard and gitleaks, run the same way in CI.

### Environment-dependent checks (human-approved deploy only, recorded in README and PR)

| Check | Evidence recorded |
|---|---|
| IS-3: Cognito with an unverified domain `SourceArn` | accepted or rejected, error text |
| IS-6: AgentCore runtime with an unpushed digest | accepted or rejected |
| 13.10: a worker call with the Access_Token_Header reaches the runtime, and a call with another custom header does not pass it | runtime log line (header name only, never the value), date |
| Project deletion on a seeded `dev` project: object and item counts before and after, `ListObjectVersions` shows noncurrent versions remain | counts, duration in s, date |
| Managed login sign-in with `EMAIL_OTP` for a password-less user | sign-in succeeded, date |
| Pre_Token_Trigger p95 over ≥ 20 sign-ins and refreshes (20.12) | number in ms, Environment, date |
| IoT authorizer connection allow/deny | realtime-mqtt integration test in `dev` |
| CloudFront: `/config.json` missing → 403/404, deep link → `index.html` (21.11, 21.12) | `curl -I` output |
| First full synth duration and first month cost | numbers |

Each has a local alternative that runs in CI without credentials: synth, assertion tests and property tests. No cloud result is claimed until a human-approved deploy has run it.

### Negative checks (run once in a scratch worktree, recorded in the PR)

Add `s3:*` to one entry (lint fails); add `dynamodb:Scan` (lint fails); remove the authorizer from one route (Api test fails); add a route that bypasses `RunFinalizer` (Property 15 example on the real definition fails); commit `tileApiKey` in `cdk.json` (scan fails); set `webOrigins` to `*` (synth fails); rename `zone-sets` to `zones` in a local Key_Builder stub (Property 12 fails); grant `s3:DeleteObjectVersion` to `project-delete-worker` or `s3:DeleteObject` on `projects/*` to `orphan-sweeper`, or widen the `planning-worker` Self_Cleanup delete to `ai` (`PROJECT_DELETE_EXCLUSIVE` fails); drop the `dynamodb:LeadingKeys` condition from the `comparison` `ConditionCheckItem` statement (`PROJECT_CONDITION_CHECK` fails); add `s3:GetObject` to a runtime role (`AGENT_NO_DATA` fails).

## Cross-spec gaps found

| ID | Spec | Gap | Proposed resolution |
|---|---|---|---|
| G-01 | `data-contracts` | The Key_Builder template table is emitted to Python but its TS export name is not stated. | Export it (for example `KEY_TEMPLATES`) from `@simtj/contracts`. Until then Property 12 uses the public builder functions. |
| G-02 | `simulation-lifecycle`, `geospatial-persistence`, `synthetic-demand` | The `network-prep` and `demand-build` jobs reuse the SUMO image, which must also contain `packages/geospatial/prep`, `packages/demand` and the Zona Río source extract, with entrypoints `prepare-network` and `build-demand`. | `simulation-agent` adds both entrypoints to `containers/sumo-runner`; `geo-agent` supplies the Python packages. |
| G-03 | `geospatial-persistence`, `synthetic-demand` | No spec owns the handlers that set a study area or demand build to `FAILED` when a job task crashes or times out. | `geo-agent` adds `network-prep-failure` and `demand-build-failure` to `services/api`. |
| G-04 | `geospatial-persistence` | A-13/A-22 asked for `cognito-idp:ListUsersInGroup` on the allowlist role; Requirement 14.33 does not list it. | **Resolved:** geo GP-10 pages with `ListUsers` + `AdminListGroupsForUser`; the request is withdrawn (IR-004). |
| G-05 | `web-shell-auth`, all API consumers | Gateway-generated 401 and 429 bodies are not `ErrorEnvelope`s. | Clients map by status code (Error Handling). |
| G-06 | `web-shell-auth`, `data-contracts` | Runtime_Config field names differed from Requirement 21.16 (IS-8). | **Resolved:** 21.16 now follows `web-shell-auth` (A-42); `web-shell-auth` adds `envName` (its WS-1). |
| G-07 | `realtime-mqtt` | Topics are `simtj/{env}/projects/{projectId}/runs/{runId}/…`, but 12.3 granted `topic/simtj/<env>/runs/*` (IS-9). | **Resolved:** 12.3 amended (A-43); Property 21. |
| G-08 | `ai-planning-agent` | A-08 wanted the Cognito token as an inbound bearer, which AgentCore rejects together with IAM inbound auth (13.7). | **Resolved:** the token travels in the allowlisted Access_Token_Header (13.10, PA-1, EA-1). |
| G-09 | `ai-planning-agent`, `ai-evaluation-agent` | Their API and worker Lambdas are Python, while 10.4 listed only `nodejs24.x` (IS-11). | **Resolved:** 10.4 and 5.15 amended (A-44). |
| G-10 | `scenario-comparison` | A-09 asks for a project-keyed index over Comparison_Pointer items; 9.10 allows no new table and the requirements define only two indexes. | **Resolved:** Comparison_Pointer items reuse the Projects_Table `GSI1` with the partition `PROJECT#<projectId>#COMPARISONS` (scenario-comparison SC-3, G-02); requirements 3.17 grants `comparison` `Query` on `projects/index/GSI1`, and IR-014 is amended with no index (A-48). |
| G-11 | `integrated-e2e` | A-13 adds User_E, but the Glossary of this spec fixes User_A to User_D; A-20 asks for a dev token path without email, which 14.13 forbids. | User_E is data in the secret (amend the Glossary list). A-20 is rejected. |
| G-12 | `integrated-e2e` | A-14 asks the Pre_Token_Trigger to keep the native group of E2E users. With native Role_Groups (14.16) the normal resolution already does that, so no infra change. | `geo-agent` confirms. |
| G-13 | docs | ADR numbering conflict (IS-10); `docs/DATA_MODEL.md` lacks the `SimTJ-<Env>-` table prefix (requirements A-02); `docs/runbooks/` has no owner. | Doc PRs listed in `docs/BeforeDeployment.md`. |
| G-14 | `simulation-lifecycle` | 2.6 reads `runTaskTimeoutSeconds` as a Limits_Parameter, while this spec defines it as context. | The Cost_Stack mirrors the context value into `/simtj/<env>/limits/runTaskTimeoutSeconds` (IR-012). |
| G-15 | this spec's requirements | Requirement 9 names `GSI1` and `MemberIndex` but no criterion names the project-scoped index that geo A-35 and Requirement 22.5 depend on. | **Resolved:** criterion 9.12 names `ProjectItemsIndex` (`ProjectItemsPK`, `KEYS_ONLY`, both tables) (A-47). The design provisions it (IS-12) and the Metadata_Stack test pins it. |
| G-16 | `realtime-mqtt` | It derives the IoT authorizer name `simtj_<env>_authorizer` in the browser (its design, Property 23, R-09); amended 8.5 allows underscores only for AgentCore runtimes, so this design names it `simtj-<env>-authorizer`. | `realtime-mqtt` updates the derived name, or adds `iotAuthorizerName` to the Runtime_Config (its R-09 fallback). |
| G-17 | `geospatial-persistence` | With `maxProjectDeletionSeconds` and the worker timeout both 900 s (IS-15), the worker can be killed before it writes `FAILED` (geo 29.17). | The worker stops issuing deletes at `min(maxProjectDeletionSeconds, remaining time − 30 s)`, using the Lambda context's remaining time. |
| G-18 | this spec's requirements, `geospatial-persistence` | 22.6 and A-46 reserve `s3:DeleteObject` on `projects/*` to the Project_Delete_Worker, while the `orphan-sweeper` (IR-011) deletes stranded artifacts under narrower `projects/*/…` prefixes. | **Resolved:** 22.6 now reserves only the whole-project pattern to the Project_Delete_Worker; the narrower existing delete grants stay (A-47). |
| G-19 | this spec's requirements | 22.3 limits the Project_Delete_Api_Function to Projects_Table actions, but geo 29.4 needs it to see active runs in the Simulations_Table (IS-13). 3.13 and 14.33 reserve `AdminGetUser` and `AdminListGroupsForUser` to the Allowlist_Admin_Role, but geo A-34 needs them on `membership` (IS-14). | **Resolved:** 22.3 allows the read-only `Query` on `simulations/index/ProjectItemsIndex`, and 3.13/14.33 allow the read-only Cognito actions on `membership` (A-47). Both entries are active in IR-019 and IR-003. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | AgentCore CloudFormation schema or behavior changes (requirements R-01). | L1 `CfnRuntime` only, pinned `aws-cdk-lib`, Agents_Stack isolated; IS-6 checked at first deploy. |
| R-02 | `Runtime.NODEJS_24_X` missing in the pinned CDK (requirements R-02). | Checked at first synth; the version is recorded in the PR. |
| R-03 | Cross-region inference profiles need foundation-model ARNs in several regions (requirements R-03). | Explicit list in `bedrockModelArns`, Property 7, one real call after deploy. |
| R-04 | Cross-region references with an unresolved account may fail credential-free synth. | First synth verifies it. Fallback: the Web_Cert_Stack writes the certificate ARN to an SSM parameter in `us-east-1` and the Web_Stack reads it with a deploy-time `AwsCustomResource`, which still needs no lookup at synth. |
| R-05 | `SimtjStack.availabilityZones` override behaves differently in a future CDK version. | The Network_Stack test asserts `Fn::GetAZs` in the subnets; a CDK upgrade PR reruns it. |
| R-06 | S3 prefix scoping is per prefix, not per run (requirements R-04). | Manifest checksums and `RunFinalizer` validation; session tags later. |
| R-07 | Shared `forkork.com` SES reputation and account-level SES metrics with the Kork_App (requirements R-13). | Alarm names state the shared scope; separate configuration set; P1 subdomain. |
| R-08 | Budgets lag by hours (requirements R-05). | Concurrency, timeouts and throttles are the real caps. |
| R-09 | Serialized merges on `infrastructure/cdk/**` (requirements R-06). | Request_Register batches requests per wave; the first PR lands all IR-001 to IR-019 rows. |
| R-10 | The `LogGroupAspect` misses a function created by a future CDK construct. | The whole-app scan fails on any function without `LoggingConfig.LogGroup`. |
| R-11 | Manual change of the Fallback_Flag is overwritten if a deploy changes the parameter definition. | The Cost_Stack never changes the flag's value after creation (`off` is fixed); the runbook says to check the flag after each `demo` deploy. |
| R-12 | Limit defaults are guesses (A-10, synthetic-demand A-03, geospatial A-04). | Each is a context override; measured values replace them after the first Zona Río runs. |
| R-13 | AgentCore runtime log group name pattern changes. | The retention custom resource reads the name from the runtime output where available; the whole-account log group check in the README after deploy. |
| R-14 | A project-owned item written without `ProjectItemsPK` survives the cascade. | Owning specs set it through `projectItemsPartitionValue`; the deletion check in the environment-dependent checks counts remaining items per table for the seeded project. |
| R-15 | A misdirected project deletion removes current objects of the wrong project. | Only `projects/*` is deletable, never `DeleteObjectVersion`; noncurrent versions stay for 30/90 days, and the 22.9 alarm fires on failures. Selection of the target project is geo's Deletion_Target_Selector. |
