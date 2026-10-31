# Requirements Document

## Introduction

`infrastructure-security` defines every AWS resource SimTJ City runs on, the IAM boundaries between them, the cost guards that keep usage bounded, and the CI and deploy gates for the whole repository. All resources are AWS CDK v2 TypeScript stacks, one file per stack. Runtime code owned by other specs (Lambda handlers, the SUMO image, the product agents) is packaged and deployed by these stacks; this spec does not write that code.

- **Owner:** `infra-agent` (development agent).
- **Owned paths (per `structure.md`):** `infrastructure/cdk/**`, `.github/**`, `scripts/**`. Root workspace manifests belong to `repo-scaffold`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/ARCHITECTURE_V2.md`, `docs/AIDLC_SPEC_MAP.md` (decisions D-01, D-03), `packages/contracts` (S3 key builders, error codes, size constants, `check:generated` drift check), build outputs of `services/api`, `services/simulation`, `services/realtime`, `services/comparison`, and container images from `containers/sumo-runner`, `services/agents/planning` and `services/agents/evaluation`.
- **Depends on:** `repo-scaffold` (gate G0), `data-contracts` (gate G1 contract shapes and key layout).
- **AI-DLC wave:** Wave 1 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G1:** `pnpm --filter infrastructure synth` passes without credentials.
- **Merge rule:** `infrastructure/cdk/**` is a shared file. One open PR at a time touches it. Other specs request infrastructure changes through this spec (Requirement 19); they do not edit `infrastructure/cdk/**` directly.

**Out of scope:**

- Lambda handler logic, server-side authorization checks and admission-limit enforcement in code. These belong to `geospatial-persistence` (`services/api`), `simulation-lifecycle` (`services/simulation`) and `scenario-comparison` (`services/comparison`). This spec supplies the resources, roles and limit parameters they read.
- The SUMO Dockerfile, entrypoint and result manifest validation. These belong to `simulation-lifecycle`.
- The workflow semantics of the simulation state machine (which states exist and what each checks). These belong to `simulation-lifecycle`; this spec implements them in CDK on request.
- IoT topic names and the topic authorization decision. These belong to `realtime-mqtt`; this spec provisions the IoT resources and roles.
- Product agent code, tools and prompts. These belong to `ai-planning-agent` and `ai-evaluation-agent`.
- Sign-in UI and token handling in the browser. These belong to `web-shell-auth`.
- Contract schemas and the drift check implementation. These belong to `data-contracts`.
- Root workspace manifests and the empty CDK app skeleton. These belong to `repo-scaffold`.
- UI rendering of the precomputed-replay label. This belongs to `3d-playback` and `web-shell-auth`; this spec provides the flag and the labeled data.

## Glossary

- **Infra_App**: The CDK v2 TypeScript application in `infrastructure/cdk`, with its entry in `bin/` and stacks in `lib/stacks/`.
- **Environment**: One isolated deployment of the Infra_App. Allowed values are `dev` and `demo`, selected with the CDK context key `env`.
- **Env_Prefix**: The string `SimTJ-<Env>-` (for example `SimTJ-Dev-`) that begins every stack name and every physical resource name in one Environment.
- **Network_Stack**: `lib/stacks/network-stack.ts`. The VPC, subnets, security groups and VPC endpoints used by Fargate tasks.
- **Storage_Stack**: `lib/stacks/storage-stack.ts`. The Artifact_Bucket and its policies.
- **Metadata_Stack**: `lib/stacks/metadata-stack.ts`. The Projects_Table and Simulations_Table.
- **Auth_Stack**: `lib/stacks/auth-stack.ts`. The Cognito user pool and app client (decision D-03).
- **Api_Stack**: `lib/stacks/api-stack.ts`. API Gateway and the request/response Lambda functions.
- **Simulation_Stack**: `lib/stacks/simulation-stack.ts`. The ECS cluster, Sumo_Task_Definition, ECR repository and Simulation_State_Machine.
- **Realtime_Stack**: `lib/stacks/realtime-stack.ts`. AWS IoT Core policies, the custom authorizer resource and publish permissions.
- **Agents_Stack**: `lib/stacks/agents-stack.ts`. The two AgentCore runtimes, their ECR repositories and execution roles.
- **Observability_Stack**: `lib/stacks/observability-stack.ts`. Log groups, alarms and the alarm SNS topic.
- **Cost_Stack**: `lib/stacks/cost-stack.ts`. AWS Budgets and the Limits_Parameters.
- **CI_Access_Stack**: `lib/stacks/ci-access-stack.ts`. The GitHub OIDC provider and CI roles, deployed once per AWS account as `SimTJ-Shared-CiAccess`.
- **Artifact_Bucket**: The private S3 bucket per Environment that holds every key in the `docs/DATA_MODEL.md` layout.
- **Projects_Table**: The DynamoDB table `SimTJ-<Env>-Projects` (logical name `SimTJ-Projects` in `docs/DATA_MODEL.md`).
- **Simulations_Table**: The DynamoDB table `SimTJ-<Env>-Simulations` (logical name `SimTJ-Simulations`).
- **Simulation_State_Machine**: The Step Functions Standard state machine that runs one run through `ecs:runTask.sync`.
- **Sumo_Task_Definition**: The ECS Fargate task definition for the SUMO image, Linux ARM64.
- **Component_Role**: An IAM role assumed by exactly one component: one Lambda function, the SUMO task, the ECS task execution, the Simulation_State_Machine, one AgentCore runtime, or one CI job.
- **Data_Service**: Any of S3, DynamoDB, AWS IoT Core, Amazon Bedrock and Bedrock AgentCore.
- **Nag_Check**: The `cdk-nag` `AwsSolutionsChecks` rule pack applied to every stack during synth.
- **Guard_Check**: `cfn-guard` run against the synthesized templates in `cdk.out/` with the rule files in `infrastructure/cdk/guard/`.
- **Secrets_Scan**: A gitleaks scan of the repository and of `cdk.out/`.
- **CI_Workflow**: `.github/workflows/ci.yml`, run on every pull request to `main`.
- **Deploy_Workflow**: `.github/workflows/deploy.yml`, the only automated path that runs `cdk deploy`.
- **Deploy_Script**: `scripts/deploy.sh`, the manual human deploy path.
- **Teardown_Script**: `scripts/teardown.sh`.
- **Limits_Parameters**: SSM Parameter Store parameters under `/simtj/<env>/limits/` holding admission limits read by service code.
- **Fallback_Flag**: The SSM parameter `/simtj/<env>/demo/fallbackMode` with value `off` or `precomputed`.
- **Fallback_Seeder**: `scripts/seed-demo-fallback.sh`, which copies one verified completed run into the demo Environment as precomputed replay data.
- **Request_Register**: `infrastructure/cdk/REQUESTS.md`, the log of infrastructure change requests from other specs.
- **correlationId**: The request-scoped ID defined by `packages/contracts` that links API request, Step Functions execution, ECS task, MQTT events and result manifest.
- **study area**, **network revision**, **demand revision**, **scenario version**, **patch set**, **run**, **baseline**, **candidate**, **result manifest**: As defined in `.kiro/steering/glossary.md`.
- **development agent** / **product agent**: As defined in `.kiro/steering/glossary.md`. The planning agent and the evaluation agent are product agents.

## Requirements

### Requirement 1: Environment stacks (REQ-INFRASTRUCTURE-SECURITY-01, P0)

**User Story:** As `infra-agent`, I want every AWS resource defined in CDK stacks with one file per stack, so that the whole platform can be reviewed, synthesized and recreated from git.

#### Acceptance Criteria

1. THE Infra_App SHALL define the Network_Stack, Storage_Stack, Metadata_Stack, Auth_Stack, Api_Stack, Simulation_Stack, Realtime_Stack, Agents_Stack, Observability_Stack and Cost_Stack for each Environment, each in its own file under `infrastructure/cdk/lib/stacks/`, plus the CI_Access_Stack once per account.
2. THE Infra_App SHALL name each per-Environment stack `<Env_Prefix><Name>`, for example `SimTJ-Dev-Storage`.
3. WHEN `pnpm --filter infrastructure synth -c env=dev` is run with no AWS credentials and no `AWS_PROFILE` set, THE Infra_App SHALL exit 0 and write one template per stack to `cdk.out/`.
4. THE Infra_App SHALL contain no `fromLookup` call or other context lookup that requires AWS credentials during synth.
5. THE Infra_App SHALL pass resource references between stacks only through typed construct properties in `bin/`, and SHALL contain no hand-written CloudFormation export name.
6. THE Infra_App SHALL contain no resource created outside CDK; a resource referenced by ARN or name SHALL be one created by another stack of the Infra_App or an AWS-managed resource.
7. THE Infra_App SHALL include one Vitest assertion test file per stack, colocated as `lib/stacks/<name>-stack.test.ts`, that synthesizes the stack and asserts its resource counts and key properties, and `pnpm test` SHALL run those tests.

### Requirement 2: Private storage (REQ-INFRASTRUCTURE-SECURITY-02, P0)

**User Story:** As a project owner, I want every uploaded and generated artifact stored privately and encrypted, so that my study areas, scenario versions and runs are never readable by anyone else.

#### Acceptance Criteria

1. THE Storage_Stack SHALL create one Artifact_Bucket per Environment with all four S3 Block Public Access settings set to `true`.
2. THE Storage_Stack SHALL set Object Ownership to `BucketOwnerEnforced` on the Artifact_Bucket, so that ACLs are disabled.
3. THE Storage_Stack SHALL enable default server-side encryption on the Artifact_Bucket (SSE-S3 by default; see Assumptions A-04).
4. THE Storage_Stack SHALL attach a bucket policy that denies every request where `aws:SecureTransport` is `false`.
5. THE Storage_Stack SHALL attach a bucket policy statement that denies `s3:GetObject` and `s3:PutObject` on presigned requests whose `s3:signatureAge` exceeds 900,000 milliseconds (15 minutes).
6. THE Storage_Stack SHALL enable S3 Versioning on the Artifact_Bucket as recovery only, with a lifecycle rule that expires noncurrent object versions after 30 days in `dev` and 90 days in `demo`; scenario branching SHALL rely on immutable keys, not on object versions.
7. THE Storage_Stack SHALL add a lifecycle rule that aborts incomplete multipart uploads after 7 days.
8. THE Storage_Stack SHALL restrict the Artifact_Bucket CORS configuration to the web origins listed in the CDK context key `webOrigins`, the methods `GET`, `PUT` and `HEAD`, and a maximum age of 3,600 seconds.
9. IF the CDK context key `webOrigins` is missing or contains `*`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: webOrigins`.
10. THE Storage_Stack SHALL set the removal policy of the `demo` Artifact_Bucket to `RETAIN`.
11. THE Storage_Stack SHALL grant write access to the Artifact_Bucket only to the Component_Roles named in Requirement 3, each scoped to the key prefixes in that requirement; project ownership checks before issuing a presigned URL remain the responsibility of `services/api`.
12. THE Guard_Check SHALL include a rule that fails when any bucket in `cdk.out/` lacks Block Public Access, default encryption or the TLS-only deny statement.

### Requirement 3: Least-privilege IAM and no static keys (REQ-INFRASTRUCTURE-SECURITY-03, P0)

**User Story:** As a security reviewer, I want each component limited to the exact actions and S3 prefixes it needs, so that a compromised component cannot read or overwrite other components' data.

#### Acceptance Criteria

1. THE Infra_App SHALL give each component its own Component_Role, and SHALL share no Component_Role between two Lambda functions, two AgentCore runtimes, or the SUMO task role and the ECS task execution role.
2. THE Infra_App SHALL contain no IAM policy statement whose `Action` is `*` or `<service>:*` for any Data_Service.
3. THE Infra_App SHALL contain no IAM policy statement that grants a Data_Service action on `Resource: "*"`, except actions that AWS defines as unscoped (for example `iot:DescribeEndpoint`), each listed with a reason in `infrastructure/cdk/lib/iam-exceptions.ts`.
4. THE Simulation_Stack SHALL grant the SUMO task role `s3:GetObject` only on `projects/*/areas/*/revisions/*`, `projects/*/scenarios/*/versions/*`, `projects/*/demand/*` and `projects/*/runs/*/inputs/*`, and `s3:PutObject` only on `projects/*/runs/*/outputs/*`.
5. THE Simulation_Stack SHALL grant the ECS task execution role only ECR image pull on the SUMO repository and CloudWatch Logs writes on the SUMO log group.
6. THE Simulation_Stack SHALL grant the Simulation_State_Machine role `ecs:RunTask` only on the Sumo_Task_Definition family, `iam:PassRole` only on the SUMO task role and the ECS task execution role, `ecs:StopTask` and `ecs:DescribeTasks` only on tasks in the SimTJ cluster, `lambda:InvokeFunction` only on the simulation lifecycle functions, and `dynamodb:UpdateItem` only on the Simulations_Table.
7. THE Api_Stack SHALL grant each API Lambda Component_Role only the DynamoDB actions, table and index ARNs, S3 actions and key prefixes declared for that function in `infrastructure/cdk/lib/permissions.ts`, where every entry names the consuming spec.
8. THE Agents_Stack SHALL grant each AgentCore runtime role `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` only on the model and inference profile ARNs listed in the CDK context key `bedrockModelArns`, and SHALL grant no `s3:PutObject`, `s3:DeleteObject`, `dynamodb:PutItem`, `dynamodb:UpdateItem`, `dynamodb:DeleteItem` or `dynamodb:BatchWriteItem` permission.
9. THE Api_Stack SHALL grant `bedrock-agentcore:InvokeAgentRuntime` only to the API Lambda Component_Roles that call a product agent, and only on the two AgentCore runtime ARNs.
10. THE Infra_App SHALL contain no `AWS::IAM::User` and no `AWS::IAM::AccessKey` resource.
11. WHEN synth runs, THE Nag_Check SHALL report zero unsuppressed errors, and every suppression SHALL carry a written reason and the rule ID.
12. THE Infra_App SHALL include an assertion test per Component_Role that compares the synthesized policy document with an expected action and resource list, and IF a role gains an action or resource absent from the expected list, THEN the test SHALL fail.

### Requirement 4: Correlation ID propagation (REQ-INFRASTRUCTURE-SECURITY-04, P0)

**User Story:** As a developer debugging a run, I want one correlationId visible at every hop, so that I can follow a run from the API request to the result manifest.

#### Acceptance Criteria

1. THE Api_Stack SHALL configure API Gateway access logs in JSON with at least `requestId`, `routeKey`, `status`, `responseLatency`, `integrationLatency` and `requestTime`, and SHALL exclude request and response bodies and the `Authorization` header.
2. THE Simulation_Stack SHALL configure the Simulation_State_Machine to read `correlationId` and `runId` from the execution input.
3. THE Simulation_Stack SHALL pass `correlationId` and `runId` to the SUMO container as the environment overrides `CORRELATION_ID` and `RUN_ID` in the `ecs:runTask.sync` parameters.
4. THE Simulation_Stack SHALL tag each ECS task started by the Simulation_State_Machine with `simtj:runId` and `simtj:correlationId`.
5. THE Simulation_Stack SHALL pass `correlationId` in the payload of every Lambda invocation made by the Simulation_State_Machine, including the failure handler.
6. THE Infra_App SHALL configure every Lambda function with the JSON log format, so that log lines are machine-parseable by `correlationId`.
7. THE Infra_App SHALL include an assertion test that reads the synthesized Simulation_State_Machine definition and verifies criteria 3, 4 and 5.
8. WHERE AWS X-Ray tracing is enabled through the CDK context key `tracing`, THE Infra_App SHALL enable active tracing on every Lambda function and on the Simulation_State_Machine (P1 criterion).

### Requirement 5: Cost controls (REQ-INFRASTRUCTURE-SECURITY-05, P0)

**User Story:** As the project owner paying the AWS bill, I want hard caps on runs, task time, log storage and spend alerts, so that a mistake or abuse cannot produce unbounded cost.

#### Acceptance Criteria

1. THE Cost_Stack SHALL create a monthly AWS Budget per Environment with the amount from the CDK context key `monthlyBudgetUsd`, filtered by the cost allocation tag `simtj:env`.
2. THE Cost_Stack SHALL send budget notifications at 50%, 80% and 100% of actual spend and at 100% of forecast spend to the email addresses in the CDK context key `alertEmails`.
3. IF `monthlyBudgetUsd` or `alertEmails` is missing, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_MISSING: <key>`.
4. THE Infra_App SHALL tag every taggable resource with `simtj:env`, `simtj:stack` and `simtj:owner-spec`.
5. THE Cost_Stack SHALL create the Limits_Parameters `maxConcurrentRuns` (default 2), `maxRunsPerUserPerDay` (default 20), `maxStudyAreaKm2` (default 4, per D-01), `maxRunDurationSeconds` (default 7,200, matching the `MAX_RUN_DURATION_SECONDS` contract constant) and `maxAiRequestsPerUserPerDay` (default 30), each overridable by CDK context.
6. THE Api_Stack SHALL grant `ssm:GetParameter` on `/simtj/<env>/limits/*` to the Component_Roles of the functions that admit study areas, runs and AI requests, so that `services/api`, `services/simulation` and the agent-invoking functions enforce the limits server-side.
7. THE Simulation_Stack SHALL set the ECS task step `TimeoutSeconds` from the CDK context key `runTaskTimeoutSeconds` (default 3,600) and the Simulation_State_Machine overall `TimeoutSeconds` to that value plus 600.
8. THE Simulation_Stack SHALL cap the Sumo_Task_Definition at the CPU and memory in the CDK context keys `sumoCpu` and `sumoMemoryMiB` (defaults 2,048 and 4,096), and IF either value exceeds 4,096 CPU units or 16,384 MiB, THEN THE Infra_App SHALL fail synth.
9. THE Simulation_Stack SHALL set reserved concurrency on the run-start Lambda function to the value of `maxConcurrentRuns`, so that run admission cannot fan out beyond the cap.
10. THE Api_Stack SHALL set Lambda timeouts to at most 29 seconds for every function behind API Gateway.
11. THE Api_Stack SHALL configure default API stage throttling of 20 requests per second with a burst of 40, and route throttling of 1 request per second with a burst of 3 on routes that invoke a product agent.
12. THE Infra_App SHALL set an explicit retention on every CloudWatch log group, 30 days in `dev` and 90 days in `demo`, and SHALL create no log group with unlimited retention.
13. THE Simulation_Stack and THE Agents_Stack SHALL configure each ECR repository with a lifecycle rule that keeps the 10 most recent images.

### Requirement 6: CI gates (REQ-INFRASTRUCTURE-SECURITY-06, P0)

**User Story:** As the integration owner, I want every pull request checked by the same commands development agents run locally, so that a red gate blocks merge before review.

#### Acceptance Criteria

1. THE CI_Workflow SHALL run on `pull_request` events targeting `main` and on `push` to `main`.
2. THE CI_Workflow SHALL install Node from `.nvmrc`, the pnpm version from the root `packageManager` field, Python 3.12 and uv, on `ubuntu-latest`.
3. THE CI_Workflow SHALL run, as separate steps, `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .` and `uv run ruff format --check .`.
4. THE CI_Workflow SHALL run `pnpm --filter @simtj/contracts check:generated` and fail when committed JSON Schema or Pydantic models differ from regenerated output.
5. THE CI_Workflow SHALL run `pnpm --filter infrastructure synth -c env=dev` and `-c env=demo` without AWS credentials, with the region taken from the GitHub repository variable `AWS_REGION`.
6. THE CI_Workflow SHALL run the Guard_Check against `cdk.out/` after synth.
7. THE CI_Workflow SHALL run the Secrets_Scan over the full pull request diff and over `cdk.out/`.
8. IF any step in criteria 3 to 7 exits non-zero, THEN THE CI_Workflow SHALL fail the job and report the failing step name.
9. THE CI_Workflow SHALL set the workflow-level `permissions` to `contents: read` and SHALL request no `id-token: write` permission.
10. THE CI_Workflow SHALL pin every third-party action to a full commit SHA.
11. THE `.github/` workflows SHALL contain no `pull_request_target` trigger.
12. THE CI_Workflow SHALL set `timeout-minutes` to at most 30 per job and SHALL cancel in-progress runs for the same pull request.
13. WHERE a pull request changes `containers/sumo-runner/**`, THE CI_Workflow SHALL build the SUMO image for `linux/arm64` without pushing it (P1 criterion).

### Requirement 7: Demo fallback replay (REQ-INFRASTRUCTURE-SECURITY-07, P1)

**User Story:** As a presenter during judging, I want to replay a real, previously completed SUMO run when a live AWS service is down, so that the demo continues without claiming a live run.

#### Acceptance Criteria

1. THE Cost_Stack SHALL create the Fallback_Flag for the `demo` Environment with the default value `off`.
2. THE Api_Stack SHALL grant `ssm:GetParameter` on the Fallback_Flag to the run-creation and run-read Lambda Component_Roles, so that `services/simulation` can refuse new runs and the web app can label replays while the flag is `precomputed`.
3. WHEN the Fallback_Seeder is run with a source run ID, THE Fallback_Seeder SHALL validate the source result manifest against the `ResultManifest` contract, verify every artifact checksum, and copy the run artifacts to the canonical run keys in the `demo` Artifact_Bucket.
4. IF the source result manifest status is not `SUCCEEDED`, a checksum does not match, or `sumoVersion` fails the contract pattern, THEN THE Fallback_Seeder SHALL exit non-zero and copy no object.
5. THE Fallback_Seeder SHALL write the run record with the label `PRECOMPUTED` in addition to `SIMULATED` and `SYNTHETIC_DEMAND`, and SHALL record the original `runId`, the original completion timestamp and the source Environment (see Assumptions A-09).
6. THE Fallback_Seeder SHALL refuse a source run that is not a real SUMO execution, defined as a run without a result manifest written by the SUMO task.
7. WHILE the Fallback_Flag is `precomputed`, THE demo replay path SHALL depend only on Cognito, API Gateway, Lambda, DynamoDB and S3, with no dependency on ECS, Step Functions, AWS IoT Core or AgentCore.
8. WHEN the Fallback_Seeder finishes, THE Fallback_Seeder SHALL print the source run ID, the number of objects copied and the label set, and exit 0.

### Requirement 8: Environment isolation and region resolution (REQ-INFRASTRUCTURE-SECURITY-08, P0)

**User Story:** As `infra-agent`, I want dev and demo fully separated and the region read from configuration, so that testing in dev cannot damage the demo and no region is hardcoded.

#### Acceptance Criteria

1. THE Infra_App SHALL accept only `dev` and `demo` as the CDK context key `env`, and IF `env` is missing or has another value, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: env`.
2. THE Infra_App SHALL resolve the region from the CDK context key `region`, then `CDK_DEFAULT_REGION`, then `AWS_REGION`, and IF none is set, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_MISSING: region`.
3. THE Infra_App SHALL resolve the account from the CDK context key `account`, then `CDK_DEFAULT_ACCOUNT`, and SHALL allow an unresolved account only for synth.
4. THE `infrastructure/cdk` source files SHALL contain no literal `us-west-2` string and no literal 12-digit account ID, verified by a test that scans `infrastructure/cdk/bin` and `infrastructure/cdk/lib`.
5. THE Infra_App SHALL begin every physical resource name with the Env_Prefix or with `simtj-<env>-` where the service requires lowercase names.
6. THE Infra_App SHALL create no IAM statement in one Environment whose resource ARN names a resource of the other Environment, verified by an assertion test.
7. THE Infra_App SHALL set `RETAIN` removal policies and deletion protection on stateful resources (Artifact_Bucket, Projects_Table, Simulations_Table, Cognito user pool) in `demo`, and `DESTROY` in `dev`.
8. WHERE the CDK context keys `devAccount` and `demoAccount` are both set, THE Infra_App SHALL deploy each Environment only to its configured account and SHALL fail synth if `account` differs from the account configured for `env` (P1 criterion).

### Requirement 9: DynamoDB metadata tables (REQ-INFRASTRUCTURE-SECURITY-09, P0)

**User Story:** As a development agent writing API handlers, I want the tables and indexes from `docs/DATA_MODEL.md` provisioned exactly, so that every access pattern is a key query and never a scan.

#### Acceptance Criteria

1. THE Metadata_Stack SHALL create the Projects_Table with partition key `PK` (string) and sort key `SK` (string).
2. THE Metadata_Stack SHALL create on the Projects_Table the global secondary index `GSI1` with partition key `GSI1PK` (string, values `OWNER#<sub>`) and sort key `GSI1SK` (string, values `PROJECT#<createdAt>#<projectId>`), projecting all attributes.
3. THE Metadata_Stack SHALL create the Simulations_Table with partition key `PK` (string, values `RUN#<runId>`) and sort key `SK` (string, value `META`).
4. THE Metadata_Stack SHALL create on the Simulations_Table the global secondary index `GSI1` with partition key `GSI1PK` (string, values `SCENARIO#<scenarioId>`) and sort key `GSI1SK` (string, values `STARTED#<timestamp>#<runId>`), projecting all attributes.
5. THE Metadata_Stack SHALL configure both tables with on-demand (`PAY_PER_REQUEST`) billing.
6. THE Metadata_Stack SHALL enable point-in-time recovery on both tables in every Environment.
7. THE Metadata_Stack SHALL enable server-side encryption on both tables.
8. THE Metadata_Stack SHALL enable a TTL attribute named `expiresAt` on both tables, so that idempotency records can expire.
9. THE Infra_App SHALL grant no Component_Role the `dynamodb:Scan` action on either table.
10. THE Metadata_Stack SHALL create no third table; the optional `SimTJ-AgentSessions` table in `docs/DATA_MODEL.md` requires a request through Requirement 19.

### Requirement 10: API Gateway and Lambda (REQ-INFRASTRUCTURE-SECURITY-10, P0)

**User Story:** As a development agent writing API handlers, I want authenticated API routes backed by isolated Lambda functions, so that every request is authenticated before handler code runs.

#### Acceptance Criteria

1. THE Api_Stack SHALL create one API Gateway HTTP API per Environment (see Assumptions A-05) with a Cognito JWT authorizer bound to the Auth_Stack user pool and app client.
2. THE Api_Stack SHALL attach the JWT authorizer to every route, and IF a route is defined without an authorizer, THEN the Api_Stack assertion test SHALL fail.
3. THE Api_Stack SHALL restrict API CORS to the origins in `webOrigins`, the methods each route uses, and the headers `Authorization`, `Content-Type`, `Idempotency-Key` and `X-Correlation-Id`.
4. THE Api_Stack SHALL create Lambda functions with the `nodejs24.x` runtime and the `arm64` architecture, packaged from the build output of `services/api`, `services/simulation` and `services/comparison`.
5. THE Api_Stack SHALL pass table names, bucket name, state machine ARN, AgentCore runtime ARNs and parameter paths to Lambda functions as environment variables, and SHALL pass no secret value as an environment variable.
6. THE Api_Stack SHALL configure a dead-letter queue or on-failure destination for every asynchronously invoked Lambda function.
7. THE Api_Stack SHALL disable the default `execute-api` endpoint only when a custom domain is configured through the CDK context key `apiDomainName` (P1 criterion).

### Requirement 11: Simulation orchestration (REQ-INFRASTRUCTURE-SECURITY-11, P0)

**User Story:** As `simulation-agent`, I want a Step Functions Standard workflow that runs the SUMO image on Fargate ARM64 and catches every failure, so that no run is left in a non-terminal state or marked SUCCEEDED without a validated manifest.

#### Acceptance Criteria

1. THE Simulation_Stack SHALL create the Simulation_State_Machine with type `STANDARD`.
2. THE Simulation_Stack SHALL run the SUMO task with the `arn:aws:states:::ecs:runTask.sync` integration.
3. THE Simulation_Stack SHALL attach a `Catch` for `States.ALL` to the ECS task step and to every Lambda step, routing to a failure handler that writes status `FAILED` with a failure category.
4. THE Simulation_Stack SHALL route a successful ECS task step to a manifest validation step from `services/simulation` before any step writes status `SUCCEEDED`, and IF the assertion test finds a path from the ECS task step to a `SUCCEEDED` write that skips the manifest validation step, THEN the test SHALL fail.
5. THE Simulation_Stack SHALL start each execution with the execution name equal to `runId`, so that a repeated start for the same run is rejected by Step Functions.
6. THE Simulation_Stack SHALL create an ECS cluster with Fargate capacity only and the Sumo_Task_Definition with `runtimePlatform` `LINUX` / `ARM64`.
7. THE Simulation_Stack SHALL reference the SUMO image by ECR image digest from the CDK context key `sumoImageDigest`, and WHEN that key is missing, THE Infra_App SHALL synthesize the image reference as the placeholder digest `UNSET`, which the deploy gates in Requirement 15 reject.
8. THE Simulation_Stack SHALL create the SUMO ECR repository with immutable image tags and scan on push enabled.
9. THE Network_Stack SHALL run Fargate tasks in subnets with a security group that allows no inbound traffic, and SHALL provide an S3 gateway endpoint.
10. THE Simulation_Stack SHALL configure the Simulation_State_Machine logging at level `ERROR` with `includeExecutionData` set to `false`.

### Requirement 12: AWS IoT Core realtime resources (REQ-INFRASTRUCTURE-SECURITY-12, P0)

**User Story:** As `realtime-agent`, I want IoT Core resources that let only authorized users subscribe to their own run topics over WSS, so that run status never leaks across projects.

#### Acceptance Criteria

1. THE Realtime_Stack SHALL create an AWS IoT Core custom authorizer backed by a Lambda function from `services/realtime` that validates the Cognito access token presented on the WSS connection (see Assumptions A-06).
2. THE Realtime_Stack SHALL scope every IoT permission to the topic prefix `simtj/<env>/` supplied by `realtime-mqtt`, and SHALL contain no IoT policy statement with resource `*` for `iot:Subscribe`, `iot:Receive` or `iot:Publish`.
3. THE Simulation_Stack SHALL grant the SUMO task role `iot:Publish` only on `arn:aws:iot:<region>:<account>:topic/simtj/<env>/runs/*` and `iot:Connect` only on client IDs beginning `simtj-<env>-runner-`.
4. THE Realtime_Stack SHALL grant browser clients no `iot:Publish` permission.
5. THE Realtime_Stack SHALL grant the custom authorizer Lambda read-only access to the Projects_Table and Simulations_Table and no S3 permission.
6. THE Realtime_Stack SHALL enable IoT Core logging at level `ERROR` with the log group retention from Requirement 5.

### Requirement 13: AgentCore runtimes and Bedrock access (REQ-INFRASTRUCTURE-SECURITY-13, P0)

**User Story:** As `planning-agent` and `evaluation-agent`, I want separate AgentCore runtimes with separate roles, so that each product agent can call only its approved models and read-only tools.

#### Acceptance Criteria

1. THE Agents_Stack SHALL create two AgentCore runtimes, `simtj-<env>-planning` and `simtj-<env>-evaluation`, each with its own execution role and its own ECR repository.
2. THE Agents_Stack SHALL reference each agent image by ECR image digest from the CDK context keys `planningImageDigest` and `evaluationImageDigest`, built for `linux/arm64`.
3. IF `bedrockModelArns` is missing, empty, or contains a wildcard character, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
4. THE Agents_Stack SHALL grant each runtime role CloudWatch Logs writes only on its own log group.
5. THE Agents_Stack SHALL give each runtime the read-only tool access declared for it in `infrastructure/cdk/lib/permissions.ts`, limited to `s3:GetObject` on named prefixes and `dynamodb:GetItem` and `dynamodb:Query` on named tables.
6. THE Agents_Stack SHALL grant no runtime role permission to invoke the scenario version approval route or its Lambda function, so that applying a proposal always goes through a user-authenticated API call.
7. THE Agents_Stack SHALL expose each runtime only to invocation by IAM principals named in Requirement 3 criterion 9, with no public endpoint.

### Requirement 14: Cognito identity (REQ-INFRASTRUCTURE-SECURITY-14, P0)

**User Story:** As a signed-in user, I want identity managed by one Cognito user pool per Environment, so that API and realtime access are tied to a verified identity (decision D-03).

#### Acceptance Criteria

1. THE Auth_Stack SHALL create one Cognito user pool per Environment with email as the sign-in identifier.
2. THE Auth_Stack SHALL disable self sign-up by default, controlled by the CDK context key `selfSignUp`.
3. THE Auth_Stack SHALL set a password policy of at least 12 characters with lowercase, uppercase, digit and symbol required.
4. THE Auth_Stack SHALL set MFA to `OPTIONAL` with TOTP enabled and SMS disabled.
5. THE Auth_Stack SHALL create one public app client with no client secret, the authorization code grant with PKCE only, and callback and logout URLs from `webOrigins`.
6. THE Auth_Stack SHALL set access and ID token validity to 60 minutes and refresh token validity to 7 days, and SHALL enable token revocation.
7. THE Auth_Stack SHALL enable deletion protection on the `demo` user pool.

### Requirement 15: Human-approved deploys (REQ-INFRASTRUCTURE-SECURITY-15, P0)

**User Story:** As the human operator, I want every deploy to need my explicit approval, so that no development agent session changes cloud resources on its own.

#### Acceptance Criteria

1. THE `infrastructure/cdk` package SHALL define no `deploy` or `destroy` script; its scripts SHALL be limited to `build`, `test`, `synth` and `diff`.
2. THE Deploy_Workflow SHALL run only on `workflow_dispatch` with an `environment` input restricted to `dev` and `demo`.
3. THE Deploy_Workflow SHALL use the GitHub environment matching the input, and THE GitHub environments `dev` and `demo` SHALL require at least one human reviewer before the job starts (configured by a human; see Assumptions A-07).
4. WHEN the Deploy_Script is run, THE Deploy_Script SHALL print the target Environment, account ID and region, and SHALL require the operator to type the Environment name on an interactive terminal.
5. IF the Deploy_Script runs without an interactive terminal on stdin, or the `CI` environment variable is set, THEN THE Deploy_Script SHALL exit non-zero without calling AWS.
6. IF `sumoImageDigest`, `planningImageDigest` or `evaluationImageDigest` is missing or `UNSET`, THEN THE Deploy_Workflow and THE Deploy_Script SHALL exit non-zero before calling `cdk deploy`, naming the missing key.
7. THE Deploy_Workflow and THE Deploy_Script SHALL run `cdk diff` and print its output before `cdk deploy`.
8. WHERE a development agent session runs infrastructure commands, THE development agent SHALL run only `pnpm --filter infrastructure synth`, `pnpm --filter infrastructure diff` and `pnpm test`, per `agent-coordination.md` rule 7.

### Requirement 16: GitHub OIDC and secrets handling (REQ-INFRASTRUCTURE-SECURITY-16, P1)

**User Story:** As a security reviewer, I want CI to reach AWS only through short-lived OIDC credentials and every secret kept in a managed store, so that no long-lived credential exists in git or in GitHub.

#### Acceptance Criteria

1. THE CI_Access_Stack SHALL create an IAM OIDC identity provider for `token.actions.githubusercontent.com` with audience `sts.amazonaws.com`.
2. THE CI_Access_Stack SHALL create one deploy role per Environment whose trust policy requires `token.actions.githubusercontent.com:sub` to equal `repo:<owner>/<repo>:environment:<env>`, with `<owner>/<repo>` from the CDK context key `githubRepo`.
3. THE CI_Access_Stack SHALL create one read-only diff role whose permissions are limited to CloudFormation describe and get-template actions and reading the CDK bootstrap resources.
4. THE CI_Access_Stack SHALL set the maximum session duration of every CI role to 3,600 seconds.
5. THE Deploy_Workflow SHALL obtain AWS credentials only through `aws-actions/configure-aws-credentials` with `role-to-assume`, and SHALL reference no `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` secret.
6. THE Infra_App SHALL store every secret value in AWS Secrets Manager or as an SSM `SecureString` parameter created outside the template, and SHALL reference secrets by name or ARN only.
7. WHEN the Secrets_Scan runs on `cdk.out/`, THE Secrets_Scan SHALL report zero findings.

### Requirement 17: Teardown (REQ-INFRASTRUCTURE-SECURITY-17, P1)

**User Story:** As the human operator, I want one script that removes an Environment safely, so that unused environments stop costing money without deleting demo data by accident.

#### Acceptance Criteria

1. WHEN the Teardown_Script is run with `<env>` and no other flag, THE Teardown_Script SHALL list the stacks it would delete and the retained resources, and exit 0 without deleting anything.
2. WHEN the Teardown_Script is run with `--execute` on an interactive terminal and the operator types the Environment name, THE Teardown_Script SHALL delete the Environment stacks in reverse dependency order.
3. IF the Teardown_Script targets `demo` without the `--include-demo` flag, THEN THE Teardown_Script SHALL exit non-zero without deleting anything.
4. IF the Teardown_Script runs without an interactive terminal on stdin, or the `CI` environment variable is set, THEN THE Teardown_Script SHALL exit non-zero without calling AWS.
5. WHEN the Teardown_Script finishes, THE Teardown_Script SHALL print every resource left in place by a `RETAIN` policy, with its ARN.
6. THE Teardown_Script SHALL leave the CI_Access_Stack in place unless the `--include-shared` flag is given.

### Requirement 18: Logs, alarms and sanitized logging (REQ-INFRASTRUCTURE-SECURITY-18, P1)

**User Story:** As a developer on call for the demo, I want alarms on failed runs and errors, and logs without secrets or personal data, so that I find problems fast without exposing users.

#### Acceptance Criteria

1. THE Observability_Stack SHALL create one SNS alarm topic per Environment, subscribed to `alertEmails`.
2. THE Observability_Stack SHALL create alarms on Simulation_State_Machine `ExecutionsFailed` at 1 or more and `ExecutionsTimedOut` at 1 or more in 5 minutes.
3. THE Observability_Stack SHALL create an alarm per Lambda function on `Errors` at 1 or more in 5 minutes and on `Throttles` at 1 or more in 5 minutes.
4. THE Observability_Stack SHALL create an alarm on API Gateway 5xx responses above 5% of requests over 5 minutes.
5. THE Observability_Stack SHALL create an alarm on DynamoDB `ThrottledRequests` at 1 or more in 5 minutes for each table.
6. THE Infra_App SHALL set the Lambda application log level to `INFO` in `demo` and allow `DEBUG` only in `dev`.
7. THE Infra_App SHALL configure no log destination that records HTTP request bodies, Step Functions execution input or output, or MQTT payloads.
8. THE Guard_Check SHALL include a rule that fails when any log group lacks a retention period or when Step Functions logging has `includeExecutionData` set to `true`.

### Requirement 19: Infrastructure change requests (REQ-INFRASTRUCTURE-SECURITY-19, P1)

**User Story:** As a development agent on another spec, I want one channel for requesting infrastructure, so that runtime code I own gets deployed without me editing `infrastructure/cdk/**`.

#### Acceptance Criteria

1. THE Infra_App SHALL keep the Request_Register as a table with columns `requestId` (`IR-NNN`), `requestingSpec`, `resources`, `permissions`, `status` and `pr`.
2. WHEN a change to `infrastructure/cdk/**` adds or widens a resource or permission for another spec, THE same PR SHALL add or update one Request_Register row naming that spec.
3. THE Infra_App SHALL tag every resource with `simtj:owner-spec` set to the spec that owns the deployed runtime code, or `infrastructure-security` for platform resources.
4. THE Infra_App SHALL reference Lambda code from the build output directories of the owning service packages, and SHALL contain no copy of handler source.
5. THE `infrastructure/cdk/lib/permissions.ts` file SHALL declare each Component_Role permission entry with the requesting spec and the Request_Register `requestId`.

## Assumptions and open decisions

- **A-01 One account, two Environments.** The default deploys `dev` and `demo` into one AWS account, separated by Env_Prefix, tags and IAM scoping. Separate accounts give stronger isolation and are supported by Requirement 8 criterion 8. Confirm which one to use.
- **A-02 Physical table names.** `docs/DATA_MODEL.md` names the tables `SimTJ-Projects` and `SimTJ-Simulations`. Environment isolation needs the physical names `SimTJ-<Env>-Projects` and `SimTJ-<Env>-Simulations`. Handlers read the names from environment variables, so no code hardcodes either form. `docs/DATA_MODEL.md` should note the prefix.
- **A-03 Demo fallback moved to P1.** The old spec marked REQ-07 P0. The MVP exit test in `docs/DELIVERY_ROADMAP.md` does not use it, so this rewrite marks it P1. Raise it back to P0 if judging needs a guaranteed fallback.
- **A-04 SSE-S3, not KMS.** SSE-S3 has no per-request KMS cost and no key policy to manage. A customer-managed KMS key adds key-level audit and revocation. Default: SSE-S3. Switching later rewrites only new objects.
- **A-05 HTTP API, not REST API.** An HTTP API has a native JWT authorizer and lower cost. A REST API adds request validators, usage plans and WAF attachment. Payload validation happens in handlers against `packages/contracts` either way. Default: HTTP API.
- **A-06 IoT custom authorizer.** Per-run topic authorization needs a check against project ownership. A custom authorizer Lambda from `services/realtime` that validates the Cognito access token and returns a topic-scoped policy does this directly. The alternative is a Cognito identity pool plus a per-identity IoT policy. `realtime-mqtt` must confirm before Requirement 12 is built.
- **A-07 GitHub settings are human-configured.** Branch protection on `main`, required status checks and GitHub environment reviewers live in repository settings, not in `.github/`. A human applies them; the PR that adds the CI_Workflow lists the exact settings.
- **A-08 Fargate networking without NAT.** The default puts SUMO tasks in public subnets with a public IP and a security group that allows no inbound traffic, plus an S3 gateway endpoint. This avoids a NAT gateway (about USD 32 per month per AZ, plus data charges). Private subnets with interface endpoints for ECR, CloudWatch Logs and IoT are the stricter alternative at similar cost. Confirm.
- **A-09 `PRECOMPUTED` label.** Requirement 7 criterion 5 needs a `PRECOMPUTED` label and origin fields on the run record. `data-contracts` Requirement 10 criterion 10 only lists `SIMULATED` and `SYNTHETIC_DEMAND`. This needs a contract change PR before Requirement 7 is built.
- **A-10 Limit defaults.** The defaults in Requirement 5 criterion 5 (2 concurrent runs, 20 runs per user per day, 4 km² study areas, 30 AI requests per user per day) are starting values, not measured ones. Revise them after the first measured cost report.
- **A-11 Web app hosting is not covered.** No stack here hosts the SPA. `tech.md` permits CloudFront for artifact access, but hosting the web app on S3 and CloudFront is not listed. Decide before Week 5 whether a hosting stack is added through Requirement 19 or the demo runs from a local build.
- **A-12 Stacks before runtime code exists.** In Wave 1 the handler packages and images are placeholders from `repo-scaffold`. Synth uses those build outputs and the `UNSET` image digests. Deploys stay blocked by Requirement 15 criterion 6 until real images exist.
- **A-13 Format check command.** Requirement 6 criterion 3 runs `uv run ruff format --check .`, which `tech.md` does not list. A `pnpm format:check` script is the TypeScript equivalent (repo-scaffold A-06). Both need a `tech.md` update in a steering PR.
- **A-14 Extra S3 prefixes.** Requirement 3 criterion 4 grants read on `projects/*/demand/*`, which comes from `data-contracts` Requirement 22 criterion 2 and is not yet in `docs/DATA_MODEL.md`.

## Risks

- **R-01 AgentCore CDK support.** AgentCore runtimes are new. CloudFormation support exists, but the CDK L2 construct is alpha and may change. Mitigation: use the L1 `CfnRuntime` resource, pin the CDK version, and keep the Agents_Stack separate so changes stay contained.
- **R-02 `nodejs24.x` in the pinned CDK version.** If the pinned `aws-cdk-lib` has no `Runtime.NODEJS_24_X`, Requirement 10 criterion 4 needs a newer CDK. Mitigation: check this at the first synth and record the CDK version in the PR.
- **R-03 Cross-region inference profiles.** Bedrock inference profiles send requests to several regions, so the role needs the foundation-model ARNs in each of those regions. Mitigation: list every ARN explicitly in `bedrockModelArns` and test the role with one real call after a human-approved deploy.
- **R-04 S3 prefix scoping is per prefix, not per run.** IAM wildcards cannot tie the SUMO task role to a single `runId`. A compromised task could write outputs for another run in the same Environment. Mitigation: the run manifest checksums and the state machine's manifest validation catch foreign writes. Session-tag scoping per run is possible later.
- **R-05 Budgets lag.** AWS Budgets update several times a day, so an alert can arrive hours after spend starts. Mitigation: the hard caps in Requirement 5 (concurrency, timeouts, throttling) are the real limit; budgets are the backstop.
- **R-06 Serialized merge bottleneck.** Every spec that needs infrastructure queues behind one open `infrastructure/cdk/**` PR. Mitigation: keep requests small, batch them per wave in the Request_Register, and merge infrastructure PRs before dependent feature PRs.
- **R-07 Public subnets for SUMO tasks.** With A-08, tasks have public IPs. Inbound is blocked, but outbound traffic is unrestricted. Mitigation: a restrictive egress rule to HTTPS only, and a later move to private subnets if the review requires it.
