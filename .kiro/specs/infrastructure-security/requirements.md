# Requirements Document

## Introduction

`infrastructure-security` defines every AWS resource SimTJ City runs on, the IAM boundaries between them, the cost guards that keep usage bounded, and the CI and deploy gates for the whole repository. All resources are AWS CDK v2 TypeScript stacks, one file per stack. Runtime code owned by other specs (Lambda handlers, the SUMO image, the product agents) is packaged and deployed by these stacks; this spec does not write that code.

- **Owner:** `infra-agent` (development agent).
- **Owned paths (per `structure.md`):** `infrastructure/cdk/**`, `.github/**`, `scripts/**`. Root workspace manifests belong to `repo-scaffold`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/ARCHITECTURE_V2.md`, `docs/AIDLC_SPEC_MAP.md` (decisions D-01, D-03), `docs/ACCESS_CONTROL.md` (decision D-06, roles and permission matrix), `packages/contracts` (including `resolveRole` and the role values) (S3 key builders, error codes, size constants, `check:generated` drift check), build outputs of `services/api`, `services/simulation`, `services/realtime`, `services/comparison`, and container images from `containers/sumo-runner`, `services/agents/planning` and `services/agents/evaluation`.
- **Depends on:** `repo-scaffold` (gate G0), `data-contracts` (gate G1 contract shapes and key layout).
- **AI-DLC wave:** Wave 1 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G1:** `pnpm --filter infrastructure synth` passes without credentials.
- **Merge rule:** `infrastructure/cdk/**` is a shared file. One open PR at a time touches it. Other specs request infrastructure changes through this spec (Requirement 19); they do not edit `infrastructure/cdk/**` directly.

**Out of scope:**

- Lambda handler logic, server-side authorization checks and admission-limit enforcement in code, including the Pre_Token_Trigger and Allowlist_Admin_Function handler code in `services/api` (owned by `geo-agent` per `structure.md`). These belong to `geospatial-persistence` (`services/api`), `simulation-lifecycle` (`services/simulation`) and `scenario-comparison` (`services/comparison`). This spec supplies the resources, roles and limit parameters they read.
- The SUMO Dockerfile, entrypoint and result manifest validation. These belong to `simulation-lifecycle`.
- The workflow semantics of the simulation state machine (which states exist and what each checks). These belong to `simulation-lifecycle`; this spec implements them in CDK on request.
- IoT topic names and the topic authorization decision. These belong to `realtime-mqtt`; this spec provisions the IoT resources and roles.
- Product agent code, tools and prompts. These belong to `ai-planning-agent` and `ai-evaluation-agent`.
- Sign-in UI and token handling in the browser. These belong to `web-shell-auth`.
- Contract schemas and the drift check implementation. These belong to `data-contracts`.
- Root workspace manifests and the empty CDK app skeleton. These belong to `repo-scaffold`.
- UI rendering of the precomputed-replay label. This belongs to `3d-playback` and `web-shell-auth`; this spec provides the flag and the labeled data.
- The UI note that tells an Admin that, while the account is in the SES sandbox, a new user must also be verified as a Tester_Identity before that user receives codes. This belongs to `web-shell-auth`; the allowlist screen and the Allowlist_Admin_Function are otherwise unaffected.

## Glossary

- **Infra_App**: The CDK v2 TypeScript application in `infrastructure/cdk`, with its entry in `bin/` and stacks in `lib/stacks/`.
- **Environment**: One isolated deployment of the Infra_App. Allowed values are `dev` and `demo`, selected with the CDK context key `env`.
- **Env_Prefix**: The string `SimTJ-<Env>-` (for example `SimTJ-Dev-`) that begins every stack name and every physical resource name in one Environment.
- **Network_Stack**: `lib/stacks/network-stack.ts`. The VPC, subnets, security groups and VPC endpoints used by Fargate tasks.
- **Storage_Stack**: `lib/stacks/storage-stack.ts`. The Artifact_Bucket and its policies.
- **Metadata_Stack**: `lib/stacks/metadata-stack.ts`. The Projects_Table and Simulations_Table.
- **Auth_Stack**: `lib/stacks/auth-stack.ts`. The Cognito user pool, its Cognito domain and Managed_Login branding, the app clients, the four Role_Groups, the Ses_Identity, the Ses_Configuration_Set, the Email_Events_Topic, the Cognito email configuration and its sending authorization, the Route 53 Easy DKIM records, the Pre_Token_Trigger function and its wiring to the user pool, and the E2E_Users_Secret container (decisions D-03, passwordless email sign-in, and D-06, access control).
- **Managed_Login**: The Cognito managed login pages (managed login version 2) served from the Cognito domain of the user pool, on which a user enters an email address and the one-time code Cognito sends to it.
- **Role_Groups**: The four native Cognito user pool groups `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` and `simtj-player`, created by the Auth_Stack in each Environment with precedence 0, 1, 2 and 3 in that order (decision D-06, `docs/ACCESS_CONTROL.md`).
- **Ses_Sender_Domain**: The email domain from the CDK context key `sesSenderDomain`, committed per Environment in `infrastructure/cdk/cdk.json`. For this deployment the value is `forkork.com` in both `dev` and `demo` (P0). WHERE `sesSenderDomain` is set, it takes precedence over `sesSenderEmail`.
- **Ses_Sender_Local_Part**: The local part of the Sender_Address from the CDK context key `sesSenderLocalPart`, default `noreply`. No mailbox exists or is needed for it.
- **Ses_Sender_Email**: The fallback email address from the CDK context key `sesSenderEmail`, used only WHERE `sesSenderDomain` is not set.
- **Sender_Address**: The from address of every Cognito email in one Environment: `<Ses_Sender_Local_Part>@<Ses_Sender_Domain>` (for this deployment `noreply@forkork.com`), or the Ses_Sender_Email WHERE `sesSenderDomain` is not set.
- **Kork_App**: The user's separate Kork application, deployed in the same AWS account, which also uses the domain `forkork.com` and may already own an SES identity, SPF, DMARC and MX records for it. SimTJ City does not manage any Kork_App resource.
- **Ses_Existing_Identity**: The CDK context key `sesExistingIdentity`, default `false`. WHERE it is `true`, an SES domain identity for the Ses_Sender_Domain already exists in the account and region (created by the Kork_App or by the other Environment), and the Auth_Stack references that identity by name instead of creating one.
- **Ses_Identity**: The Amazon SES identity that Cognito sends from. In P0 an SES **domain identity** for the Ses_Sender_Domain with Easy DKIM enabled, created by the Auth_Stack, or referenced by name WHERE `sesExistingIdentity` is `true`. WHERE `sesSenderDomain` is not set (fallback), an SES email address identity for the Ses_Sender_Email, with no DNS record and no DKIM record, verified by a human clicking the SES verification link.
- **Tester_Identity**: An SES email address identity for one tester's email address, created by a human with `aws sesv2 create-email-identity` and verified by the tester through the SES verification link. While the account is in the SES sandbox, a user receives one-time codes only if the user's address is a verified Tester_Identity.
- **Ses_Configuration_Set**: The Amazon SES configuration set `simtj-<env>-auth-email` that the Cognito email configuration names, with event publishing to the Email_Events_Topic and to CloudWatch.
- **Email_Events_Topic**: The SNS topic `SimTJ-<Env>-EmailEvents` that receives SES bounce and complaint events and is subscribed to `alertEmails`.
- **Ses_Hosted_Zone**: The Route 53 public hosted zone identified by the CDK context key `sesHostedZoneId`, in the same AWS account as SimTJ City, whose zone name equals the Ses_Sender_Domain or a parent domain of it. For this deployment it is the `forkork.com` public hosted zone. The zone ID is supplied at deploy time and is committed to `infrastructure/cdk/cdk.json` only if known and agreed.
- **SES_Runbook**: `docs/runbooks/ses-email.md`, the manual procedure a human follows to run the SES and DNS pre-checks, configure the Ses_Sender_Domain, confirm the Ses_Identity and DKIM verification, verify each tester's address as a Tester_Identity while the account is in the SES sandbox, create the first Admin, use the fallback email address identity when no domain is configured, and (P1) request SES production access or move to a dedicated subdomain, with an execution log.
- **First_Admin_Script**: `scripts/create-first-admin.sh`, invoked as `scripts/create-first-admin.sh --env <env> <email>`, the documented human path that creates the first Admin of one Environment. The email address is supplied only as the positional argument at run time.
- **Allowlist_Admin_Function**: The API Lambda function in `services/api`, owned by `geospatial-persistence`, through which an Admin adds users to the allowlist, assigns, changes or removes their Role_Group, disables or enables them, and revokes their sessions.
- **Allowlist_Admin_Role**: The Component_Role of the Allowlist_Admin_Function.
- **Role_Value**: One of the four Cognito group / token values `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` and `simtj-player`, defined in `packages/contracts`; each Role_Value is also the name of one Role_Group.
- **Role_Resolver**: The `resolveRole` function in `packages/contracts` that maps a set of Cognito group names to exactly one Role_Value, choosing the highest role (Admin > Scenario Admin > Scenario Runner > Player) and ignoring names that are not Role_Values, or to no role when the set holds no Role_Value.
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda trigger attached to the user pool of each Environment. Its handler code lives in `services/api` and is owned by `geo-agent` (`structure.md`); the function resource, its Component_Role and the user pool trigger wiring are owned by this spec in the Auth_Stack.
- **E2E_Test_User**: A `dev` user pool user that signs in only through the E2E_Client with a Cognito password, created by the E2E_Users_Script for the `integrated-e2e` tests. E2E_Test_Users exist only in `dev`; every other user signs in with an email one-time code through the Public_Client.
- **Public_Client**: The Cognito app client used by the web app in every Environment, with no client secret, signing users in through Managed_Login with an email one-time code.
- **E2E_Client**: The Cognito app client `simtj-dev-e2e`, created only in `dev`, that lets the E2E_Test_Users sign in with a password.
- **E2E_Users_Secret**: The Secrets Manager secret `/simtj/dev/auth/e2e-users`, created only in `dev`, holding the usernames and passwords of the E2E_Test_Users.
- **Auth_Secrets_Script**: `scripts/set-auth-secrets.sh`, the documented human path for writing the value of the E2E_Users_Secret. The script handles no other secret.
- **E2E_Users_Script**: `scripts/create-e2e-users.sh`, which creates the E2E_Test_Users in the `dev` user pool from E2E_Users_Secret and adds each one to exactly one existing Role_Group: User_A to `simtj-scenario-admin`, User_B to `simtj-scenario-runner`, User_C to `simtj-player` and User_D to `simtj-admin`.
- **Revoke_Sessions_Script**: `scripts/revoke-user-sessions.sh`, the documented human path that revokes the refresh tokens of one user pool user with `AdminUserGlobalSignOut`.
- **User_Sub**: The Cognito `sub` claim. An immutable identifier per user pool user, used as `createdBy` and as the Project_Membership key.
- **Project_Membership**: The Projects_Table item that grants one User_Sub access to one project, keyed `PK` `PROJECT#<projectId>` and `SK` `MEMBER#<userSub>` and indexed by `MemberIndex`, as defined by `geospatial-persistence` under decision D-06 (`docs/ACCESS_CONTROL.md`).
- **Membership_Service**: The API Lambda function in `services/api` that adds, changes and removes Project_Membership items, owned by `geospatial-persistence`.
- **Api_Stack**: `lib/stacks/api-stack.ts`. API Gateway and the request/response Lambda functions.
- **Simulation_Stack**: `lib/stacks/simulation-stack.ts`. The ECS cluster, Sumo_Task_Definition, ECR repository and Simulation_State_Machine.
- **Realtime_Stack**: `lib/stacks/realtime-stack.ts`. AWS IoT Core policies, the custom authorizer resource and publish permissions.
- **Agents_Stack**: `lib/stacks/agents-stack.ts`. The two AgentCore runtimes, their ECR repositories and execution roles.
- **Observability_Stack**: `lib/stacks/observability-stack.ts`. Log groups, alarms and the alarm SNS topic.
- **Cost_Stack**: `lib/stacks/cost-stack.ts`. AWS Budgets and the Limits_Parameters.
- **CI_Access_Stack**: `lib/stacks/ci-access-stack.ts`. The GitHub OIDC provider and CI roles, deployed once per AWS account as `SimTJ-Shared-CiAccess`.
- **Web_Stack**: `lib/stacks/web-stack.ts`. Per Environment, the Web_Bucket, the Web_Distribution, its Origin Access Control, response headers policy and cache policies, the Route 53 alias records for the Web_Domain_Name, the bundle deployment and the Runtime_Config.
- **Web_Cert_Stack**: `lib/stacks/web-cert-stack.ts`. Per Environment, deployed in `us-east-1` because CloudFront accepts certificates only from that region, holding the ACM certificate for the Web_Domain_Name (and, P1, for the Auth_Domain_Name), validated by DNS in the Web_Hosted_Zone.
- **Web_Domain_Name**: The host name of the web app in one Environment, from the CDK context key `webDomainName`, committed per Environment in `infrastructure/cdk/cdk.json`: `dev.simtjcity.forkork.com` in `dev` and `simtjcity.forkork.com` in `demo`.
- **Web_Hosted_Zone**: The Route 53 public hosted zone identified by the CDK context key `webHostedZoneId` (defaulting to `sesHostedZoneId`) and named by the CDK context key `webHostedZoneName` (default `forkork.com`), in the same AWS account. For this deployment it is the same `forkork.com` zone as the Ses_Hosted_Zone.
- **Web_Bucket**: The private S3 bucket per Environment that holds the built `apps/web` bundle and the Runtime_Config.
- **Web_Distribution**: The CloudFront distribution per Environment that serves the Web_Bucket at the Web_Domain_Name.
- **Runtime_Config**: The object `/config.json` in the Web_Bucket, written at deploy time from stack outputs, that the web app reads at start-up to find its API, Cognito, IoT and tile settings. Its field names follow the Runtime_Config defined by `web-shell-auth` (Requirement 21 criterion 16).
- **AI_Worker_Functions**: The two asynchronously invoked Python Lambda functions `planning-worker` (from `services/agents/planning`) and `evaluation-worker` (from `services/agents/evaluation`), the only components that call `bedrock-agentcore:InvokeAgentRuntime`.
- **AI_Api_Functions**: The two Python Lambda functions `planning-api` and `evaluation-api` behind the HTTP API, which admit product agent requests and invoke the matching AI_Worker_Function asynchronously.
- **Access_Token_Header**: The AgentCore runtime custom request header `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`, in which an AI_Worker_Function passes the caller's Cognito access token to a product agent, so that the product agent's tools read data through the SimTJ APIs as the caller.
- **Project_Delete_Api_Function**: The API Lambda function in `services/api`, owned by `geospatial-persistence`, that serves `DELETE /projects/{projectId}`, checks the Admin permission `project.delete`, records the deletion status and invokes the Project_Delete_Worker asynchronously.
- **Project_Delete_Worker**: The asynchronously invoked Lambda function in `services/api`, owned by `geospatial-persistence`, that deletes every Artifact_Bucket object under `projects/{projectId}/` and every Projects_Table and Simulations_Table item of one project.
- **Navigation_Path**: A request path for the single-page app's client-side routes: a path whose last segment has no file extension, that is not under `/assets/`, and that is not `/config.json`.
- **Hashed_Asset**: A file of the built `apps/web` bundle under `/assets/` whose file name contains a content hash.
- **Tile_Api_Key**: The MapTiler browser API key supplied at deploy time as the CDK context key `tileApiKey`, restricted in the MapTiler account to the Web_Domain_Name origin. The key is readable by any browser that loads the web app, so it is not an AWS secret, but it is not committed to git.
- **Api_Domain_Name**: The optional (P1) custom host name of the API from the CDK context key `apiDomainName`, for example `api.simtjcity.forkork.com` in `demo`.
- **Auth_Domain_Name**: The optional (P1) custom host name of the Cognito domain from the CDK context key `authDomainName`, for example `auth.simtjcity.forkork.com` in `demo`.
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

1. THE Infra_App SHALL define the Network_Stack, Storage_Stack, Metadata_Stack, Auth_Stack, Api_Stack, Simulation_Stack, Realtime_Stack, Agents_Stack, Observability_Stack, Cost_Stack, Web_Stack and Web_Cert_Stack for each Environment, each in its own file under `infrastructure/cdk/lib/stacks/`, with the Web_Cert_Stack in `us-east-1` and every other per-Environment stack in the resolved region (Requirement 8 criterion 2), plus the CI_Access_Stack once per account.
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
9. THE Api_Stack SHALL grant `bedrock-agentcore:InvokeAgentRuntime` only to the AI_Worker_Function Component_Roles, the `planning-worker` role only on the planning runtime ARN and the `evaluation-worker` role only on the evaluation runtime ARN.
10. THE Infra_App SHALL contain no `AWS::IAM::User` and no `AWS::IAM::AccessKey` resource.
11. WHEN synth runs, THE Nag_Check SHALL report zero unsuppressed errors, and every suppression SHALL carry a written reason and the rule ID.
12. THE Infra_App SHALL include an assertion test per Component_Role that compares the synthesized policy document with an expected action and resource list, and IF a role gains an action or resource absent from the expected list, THEN the test SHALL fail.
13. THE Api_Stack SHALL grant the Membership_Service Component_Role (component `membership`) only the read-only actions `cognito-idp:ListUsers`, `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser`, each only on the user pool ARN of the same Environment, for email-to-User_Sub lookup and for returning `email`, `displayName` and role in the project member list (decision G5), declared in `infrastructure/cdk/lib/permissions.ts` with the consuming spec `geospatial-persistence`, and SHALL grant those three actions to no Component_Role other than the Membership_Service Component_Role and the Allowlist_Admin_Role; every Cognito write action stays reserved to the Allowlist_Admin_Role (Requirement 14 criterion 33, see Assumptions A-47).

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
10. THE Api_Stack SHALL set Lambda timeouts to at most 29 seconds for every function behind API Gateway, and SHALL apply the timeout and retry settings of criterion 15 to the AI_Worker_Functions as the only exception to this criterion.
11. THE Api_Stack SHALL configure default API stage throttling of 20 requests per second with a burst of 40, and route throttling of 1 request per second with a burst of 3 on routes that invoke a product agent.
12. THE Infra_App SHALL set an explicit retention on every CloudWatch log group, 30 days in `dev` and 90 days in `demo`, and SHALL create no log group with unlimited retention.
13. THE Simulation_Stack and THE Agents_Stack SHALL configure each ECR repository with a lifecycle rule that keeps the 10 most recent images.
14. THE Infra_App SHALL grant no Component_Role `ssm:PutParameter`, `ssm:DeleteParameter`, `ssm:DeleteParameters`, `ssm:LabelParameterVersion` or `ssm:AddTagsToResource` on `/simtj/<env>/limits/*` or on the Fallback_Flag, and THE Api_Stack SHALL define no route that writes a Limits_Parameter or the Fallback_Flag, so that in MVP these values change only through a human-approved CDK deploy (Requirement 15) or a human operator, verified by an assertion test (see Assumptions A-24).
15. THE Api_Stack SHALL set the timeout of each AI_Worker_Function to 290 seconds and its asynchronous invocation maximum retry attempts to 0, with the on-failure destination of Requirement 10 criterion 6, verified by an assertion test.

### Requirement 6: CI gates (REQ-INFRASTRUCTURE-SECURITY-06, P0)

**User Story:** As the integration owner, I want every pull request checked by the same commands development agents run locally, so that a red gate blocks merge before review.

#### Acceptance Criteria

1. THE CI_Workflow SHALL run on `pull_request` events targeting `main` and on `push` to `main`.
2. THE CI_Workflow SHALL install Node from `.nvmrc`, the pnpm version from the root `packageManager` field, Python 3.12 and uv, on `ubuntu-latest`.
3. THE CI_Workflow SHALL run, as separate steps, `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .` and `uv run ruff format --check .`.
4. THE CI_Workflow SHALL run `pnpm --filter @simtj/contracts check:generated` and fail when committed JSON Schema or Pydantic models differ from regenerated output.
5. THE CI_Workflow SHALL run `pnpm --filter infrastructure synth -c env=dev` and `-c env=demo` without AWS credentials, with the region taken from the GitHub repository variable `AWS_REGION` and every other non-secret context value, including `sesSenderDomain`, `sesSenderLocalPart` and `sesExistingIdentity` (and the fallback `sesSenderEmail` WHERE `sesSenderDomain` is not set), read from the committed `infrastructure/cdk/cdk.json`; CI synth SHALL succeed without `sesHostedZoneId` (see Assumptions A-32).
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
7. WHILE the Fallback_Flag is `precomputed`, THE demo replay path SHALL depend only on Cognito, Amazon SES (for sign-in codes), CloudFront and Route 53 (for the web app), API Gateway, Lambda, DynamoDB and S3, with no dependency on ECS, Step Functions, AWS IoT Core or AgentCore.
8. WHEN the Fallback_Seeder finishes, THE Fallback_Seeder SHALL print the source run ID, the number of objects copied and the label set, and exit 0.

### Requirement 8: Environment isolation and region resolution (REQ-INFRASTRUCTURE-SECURITY-08, P0)

**User Story:** As `infra-agent`, I want dev and demo fully separated and the region read from configuration, so that testing in dev cannot damage the demo and no region is hardcoded.

#### Acceptance Criteria

1. THE Infra_App SHALL accept only `dev` and `demo` as the CDK context key `env`, and IF `env` is missing or has another value, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: env`.
2. THE Infra_App SHALL resolve the region from the CDK context key `region`, then `CDK_DEFAULT_REGION`, then `AWS_REGION`, and IF none is set, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_MISSING: region`.
3. THE Infra_App SHALL resolve the account from the CDK context key `account`, then `CDK_DEFAULT_ACCOUNT`, and SHALL allow an unresolved account only for synth.
4. THE `infrastructure/cdk` source files SHALL contain no literal AWS region string and no literal 12-digit account ID, verified by a test that scans `infrastructure/cdk/bin` and `infrastructure/cdk/lib`; the only allowlisted exception is the literal `us-east-1` for the Web_Cert_Stack (Requirement 21 criterion 5), declared once in the test allowlist with the reason "CloudFront accepts ACM certificates only from us-east-1".
5. THE Infra_App SHALL begin every physical resource name with the Env_Prefix or with `simtj-<env>-` where the service requires lowercase names, with one exception: AgentCore runtime names begin with `simtj_<env>_`, because the CreateAgentRuntime API restricts runtime names to `[a-zA-Z][a-zA-Z0-9_]{0,47}` and forbids hyphens (Requirement 13 criterion 1).
6. THE Infra_App SHALL create no IAM statement in one Environment whose resource ARN names a resource of the other Environment, verified by an assertion test.
7. THE Infra_App SHALL set `RETAIN` removal policies and deletion protection on stateful resources (Artifact_Bucket, Projects_Table, Simulations_Table, Cognito user pool) in `demo`, and `DESTROY` in `dev`.
8. WHERE the CDK context keys `devAccount` and `demoAccount` are both set, THE Infra_App SHALL deploy each Environment only to its configured account and SHALL fail synth if `account` differs from the account configured for `env` (P1 criterion).

### Requirement 9: DynamoDB metadata tables (REQ-INFRASTRUCTURE-SECURITY-09, P0)

**User Story:** As a development agent writing API handlers, I want the tables and indexes from `docs/DATA_MODEL.md` provisioned exactly, so that every access pattern is a key query and never a scan.

#### Acceptance Criteria

1. THE Metadata_Stack SHALL create the Projects_Table with partition key `PK` (string) and sort key `SK` (string).
2. THE Metadata_Stack SHALL create on the Projects_Table the global secondary index `GSI1` with partition key `GSI1PK` (string, value `PROJECTS` for every project, used for the Admin listing of all projects) and sort key `GSI1SK` (string, values `PROJECT#<createdAt>#<projectId>`), projecting all attributes; no key or index value in either table SHALL take the form `OWNER#<sub>`.
3. THE Metadata_Stack SHALL create the Simulations_Table with partition key `PK` (string, values `RUN#<runId>`) and sort key `SK` (string, value `META`).
4. THE Metadata_Stack SHALL create on the Simulations_Table the global secondary index `GSI1` with partition key `GSI1PK` (string, values `SCENARIO#<scenarioId>`) and sort key `GSI1SK` (string, values `STARTED#<timestamp>#<runId>`), projecting all attributes.
5. THE Metadata_Stack SHALL configure both tables with on-demand (`PAY_PER_REQUEST`) billing.
6. THE Metadata_Stack SHALL enable point-in-time recovery on both tables in every Environment.
7. THE Metadata_Stack SHALL enable server-side encryption on both tables.
8. THE Metadata_Stack SHALL enable a TTL attribute named `expiresAt` on both tables, so that idempotency records can expire.
9. THE Infra_App SHALL grant no Component_Role the `dynamodb:Scan` action on either table.
10. THE Metadata_Stack SHALL create no third table; the optional `SimTJ-AgentSessions` table in `docs/DATA_MODEL.md` requires a request through Requirement 19.
11. THE Metadata_Stack SHALL create on the Projects_Table a second global secondary index `MemberIndex` with partition key `MemberPK` (string, values `MEMBER#<userSub>`) and sort key `MemberSK` (string, values `PROJECT#<projectId>`), projecting the table and index keys plus the `addedAt` attribute, so that `services/api` lists the projects a user is a member of with `dynamodb:Query` and no `dynamodb:Scan` (requested by `geospatial-persistence` Assumptions A-13).
12. THE Metadata_Stack SHALL create on both the Projects_Table and the Simulations_Table a sparse global secondary index `ProjectItemsIndex` with partition key `ProjectItemsPK` (string, values `PROJECTITEMS#<projectId>`), no sort key and a `KEYS_ONLY` projection, so that the Project_Delete_Worker and the active-run check of `geospatial-persistence` Requirement 29 criterion 4 find every item of one project with `dynamodb:Query` and no `dynamodb:Scan` (decision G6, see Assumptions A-47).

### Requirement 10: API Gateway and Lambda (REQ-INFRASTRUCTURE-SECURITY-10, P0)

**User Story:** As a development agent writing API handlers, I want authenticated API routes backed by isolated Lambda functions, so that every request is authenticated before handler code runs.

#### Acceptance Criteria

1. THE Api_Stack SHALL create one API Gateway HTTP API per Environment (see Assumptions A-05) with a Cognito JWT authorizer bound to the Auth_Stack user pool and app client.
2. THE Api_Stack SHALL attach the JWT authorizer to every route, and IF a route is defined without an authorizer, THEN the Api_Stack assertion test SHALL fail.
3. THE Api_Stack SHALL restrict API CORS to the origins in `webOrigins`, the methods each route uses, and the headers `Authorization`, `Content-Type`, `Idempotency-Key` and `X-Correlation-Id`.
4. THE Api_Stack SHALL create the TypeScript Lambda functions with the `nodejs24.x` runtime and the `arm64` architecture, packaged from the build output of `services/api`, `services/simulation` and `services/comparison`, and SHALL create the four Python Lambda functions `planning-api`, `planning-worker`, `evaluation-api` and `evaluation-worker` with the `python3.12` runtime and the `arm64` architecture, packaged from the build outputs of `services/agents/planning` and `services/agents/evaluation`.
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
3. THE Simulation_Stack SHALL grant the SUMO task role `iot:Publish` only on `arn:aws:iot:<region>:<account>:topic/simtj/<env>/projects/*/runs/*` and `iot:Connect` only on client IDs beginning `simtj-<env>-runner-`.
4. THE Realtime_Stack SHALL grant browser clients no `iot:Publish` permission.
5. THE Realtime_Stack SHALL grant the custom authorizer Lambda read-only access to the Projects_Table and Simulations_Table and no S3 permission.
6. THE Realtime_Stack SHALL enable IoT Core logging at level `ERROR` with the log group retention from Requirement 5.

### Requirement 13: AgentCore runtimes and Bedrock access (REQ-INFRASTRUCTURE-SECURITY-13, P0)

**User Story:** As `planning-agent` and `evaluation-agent`, I want separate AgentCore runtimes with separate roles, so that each product agent can call only its approved models and read-only tools.

#### Acceptance Criteria

1. THE Agents_Stack SHALL create two AgentCore runtimes, `simtj_<env>_planning` and `simtj_<env>_evaluation`, each with its own execution role and its own ECR repository (`simtj-<env>-planning` and `simtj-<env>-evaluation` respectively), and SHALL grant neither runtime role any S3 or DynamoDB action, verified by an assertion test.
2. THE Agents_Stack SHALL reference each agent image by ECR image digest from the CDK context keys `planningImageDigest` and `evaluationImageDigest`, built for `linux/arm64`.
3. IF `bedrockModelArns` is missing, empty, or contains a wildcard character, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
4. THE Agents_Stack SHALL grant each runtime role CloudWatch Logs writes only on its own log group.
5. THE Agents_Stack SHALL give each runtime read-only tool access only through the SimTJ HTTP API, authenticated with the caller's Cognito access token from the Access_Token_Header, and SHALL declare no S3 or DynamoDB entry for either runtime in `infrastructure/cdk/lib/permissions.ts`.
6. THE Agents_Stack SHALL grant no runtime role permission to invoke the scenario version approval route or its Lambda function, so that applying a proposal always goes through a user-authenticated API call.
7. THE Agents_Stack SHALL expose each runtime only to invocation by IAM principals named in Requirement 3 criterion 9, with no public endpoint.
8. THE `bedrockModelArns` value for each Environment SHALL list the inference profile ARN of the latest Anthropic Claude Sonnet model available on Amazon Bedrock in the deployment region and the foundation-model ARN in every region that inference profile routes to, THE Agents_Stack SHALL grant the same list to both runtime roles, and THE Agents_Stack SHALL pass the inference profile ID to both runtimes as the environment variable `BEDROCK_MODEL_ID` (see Assumptions A-37).
9. THE `infrastructure/cdk/README.md` SHALL list as a deploy prerequisite that Amazon Bedrock model access for the model in `bedrockModelArns` is enabled in the deployment account and region, with the verification command `aws bedrock list-inference-profiles` and the date the access was confirmed.
10. THE Agents_Stack SHALL configure the request header allowlist of each AgentCore runtime to exactly the Access_Token_Header, verified by an assertion test in both Environments.

### Requirement 14: Cognito identity (REQ-INFRASTRUCTURE-SECURITY-14, P0)

**User Story:** As an Admin of SimTJ City, I want only the users I add to the allowlist to sign in, each with a one-time code sent to their email address, so that only allowlisted people reach the API and realtime channels and SimTJ City stores no password for them (decisions D-03 and D-06, `docs/ACCESS_CONTROL.md`).

#### Acceptance Criteria

1. THE Auth_Stack SHALL create one Cognito user pool per Environment on the Essentials feature plan, with self sign-up disabled, email as the only sign-in alias, and email as a required standard attribute.
2. THE Auth_Stack SHALL set the user pool sign-in policy `AllowedFirstAuthFactors` to exactly `EMAIL_OTP` and `PASSWORD`, with no `SMS_OTP` and no `WEB_AUTHN` value, where `PASSWORD` is present only because Cognito requires it in every sign-in policy (see Assumptions A-30), verified by an assertion test in both Environments.
3. THE Auth_Stack SHALL set the user pool MFA configuration to `OFF`, because Cognito cannot require MFA while email one-time code is an allowed first factor ([authentication flow methods](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html); see Assumptions A-26).
4. THE Auth_Stack SHALL create a Cognito domain with managed login version 2 and the domain prefix from the CDK context key `authDomainPrefix`, defaulting to `simtj-<env>-auth`.
5. THE Auth_Stack SHALL create a Managed_Login branding resource for the Public_Client.
6. WHERE Cognito Managed_Login supports the languages `es-MX` and `en-US`, THE Auth_Stack SHALL configure the Managed_Login branding for both languages (see Assumptions A-27).
7. THE Auth_Stack SHALL create the Public_Client with no client secret and with explicit auth flows limited to exactly `ALLOW_USER_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`, so that the Public_Client enables no `ALLOW_USER_PASSWORD_AUTH`, `ALLOW_USER_SRP_AUTH`, `ALLOW_ADMIN_USER_PASSWORD_AUTH` or `ALLOW_CUSTOM_AUTH` flow, verified by an assertion test in both Environments.
8. THE Auth_Stack SHALL configure the Public_Client for Managed_Login with the OAuth authorization code grant as the only OAuth flow, the scopes `openid`, `email` and `profile`, and the supported identity provider `COGNITO` only; `web-shell-auth` sends a PKCE challenge on every authorization request (see Assumptions A-20).
9. THE Auth_Stack SHALL derive the callback URLs of the Public_Client as `<origin><authCallbackPath>` and the logout URLs as `<origin><authLogoutPath>` for each origin in `webOrigins`, with `authCallbackPath` (default `/auth/callback`) and `authLogoutPath` (default `/signed-out`) read from CDK context, and the `infrastructure/cdk` source files SHALL contain no literal callback URL, logout URL, Cognito domain URL, sender email address or sender email domain.
10. IF the Environment is `demo` and `webOrigins` contains an origin with the `http` scheme or the host `localhost` or `127.0.0.1`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: webOrigins`.
11. THE Auth_Stack SHALL set access and ID token validity to 60 minutes on every app client, set refresh token validity from the CDK context key `refreshTokenValidityHours` (default 12, allowed range 1 to 720), and enable token revocation and prevent-user-existence errors.
12. IF `refreshTokenValidityHours` is outside the range 1 to 720, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: refreshTokenValidityHours`.
13. WHILE the Environment is `dev`, THE Auth_Stack SHALL create the E2E_Client `simtj-dev-e2e` with no client secret, no OAuth flow, and explicit auth flows limited to exactly `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`; the E2E_Client SHALL be the only app client that enables `ALLOW_USER_PASSWORD_AUTH`.
14. WHILE the Environment is `demo`, THE Auth_Stack SHALL create no E2E_Client and no app client that enables `ALLOW_USER_PASSWORD_AUTH`, `ALLOW_USER_SRP_AUTH`, `ALLOW_ADMIN_USER_PASSWORD_AUTH` or `ALLOW_CUSTOM_AUTH`, verified by an assertion test.
15. THE Auth_Stack SHALL set a password policy of at least 12 characters with lowercase, uppercase, digit and symbol required; the policy applies only to the E2E_Test_Users, because no other user receives a usable password (criterion 31 and Assumptions A-30).
16. THE Auth_Stack SHALL create the four Role_Groups in each Environment, `simtj-admin` with precedence 0, `simtj-scenario-admin` with precedence 1, `simtj-scenario-runner` with precedence 2 and `simtj-player` with precedence 3, and no other user pool group, verified by an assertion test in both Environments.
17. THE Auth_Stack SHALL create no `AWS::Cognito::UserPoolUser` resource in either Environment, verified by an assertion test; users are created only by the First_Admin_Script, the Allowlist_Admin_Function and, in `dev`, the E2E_Users_Script.
18. WHERE `sesSenderDomain` is not set, THE Auth_Stack SHALL create the Ses_Identity as an Amazon SES email address identity for the Ses_Sender_Email, with no DKIM configuration and no DNS record, so that SES sends a verification link to the Ses_Sender_Email for a human to click (fallback path only; SES_Runbook section 6).
19. IF `sesSenderDomain` is not set and the CDK context key `sesSenderEmail` is missing for the target Environment, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_MISSING: sesSenderEmail`.
20. IF `sesSenderEmail` is set and is not a lowercase email address with exactly one `@` and a domain part of at least two labels, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: sesSenderEmail`.
21. THE Auth_Stack SHALL create the Ses_Configuration_Set with an event destination that publishes `BOUNCE` and `COMPLAINT` events to the Email_Events_Topic and an event destination that publishes `SEND`, `DELIVERY`, `BOUNCE`, `COMPLAINT` and `REJECT` events to CloudWatch, and SHALL subscribe the Email_Events_Topic to `alertEmails`.
22. THE Auth_Stack SHALL set the user pool email configuration to email sending account `DEVELOPER`, the Ses_Identity ARN as the source ARN, the Sender_Address as the from address, and the Ses_Configuration_Set as the configuration set.
23. THE Auth_Stack SHALL attach to the Ses_Identity, whether created by the Auth_Stack or referenced through `sesExistingIdentity`, a sending authorization policy named `simtj-<env>-cognito-send` that allows only the service principal `cognito-idp.amazonaws.com` to call `ses:SendEmail` and `ses:SendRawEmail` on that Ses_Identity only, conditioned on `aws:SourceAccount` equal to the Environment account, `aws:SourceArn` equal to the user pool ARN of the same Environment, and `ses:FromAddress` equal to the Sender_Address.
24. THE Infra_App SHALL grant no Component_Role any `ses:Send*` action, so that Amazon SES sends SimTJ City email only from the Ses_Identity on behalf of the user pool, verified by an assertion test.
25. WHERE the CDK context key `sesSenderDomain` is set and `sesExistingIdentity` is not `true`, THE Auth_Stack SHALL create the Ses_Identity as an Amazon SES domain identity for the Ses_Sender_Domain with Easy DKIM enabled, in place of the email address identity of criterion 18, with no mailbox and no custom MAIL FROM domain (see Assumptions A-29 and A-36).
26. THE Auth_Stack SHALL emit as stack outputs the user pool ID, the Cognito domain, the Public_Client ID, the Ses_Identity ARN and the Sender_Address.
27. WHERE `sesSenderDomain` is set, THE SES_Runbook SHALL instruct the operator, after the Auth_Stack deploy, to run `aws sesv2 get-email-identity --email-identity <Ses_Sender_Domain>` and wait until the verification status and the DKIM status are both `SUCCESS` before any tester signs in.
28. THE SES_Runbook SHALL contain these sections in this order, verified by a test in `infrastructure/cdk` that reads the SES_Runbook headings: (1) deploy-time pre-checks in the target account and region: run `aws sesv2 get-email-identity --email-identity forkork.com` and set `sesExistingIdentity` to `true` if the identity exists, confirm with `aws route53 get-hosted-zone --id <sesHostedZoneId>` that the zone name is `forkork.com`, and read the existing SPF (`TXT forkork.com`) and DMARC (`TXT _dmarc.forkork.com`) records to confirm that they allow SES mail aligned by DKIM (see Assumptions A-36); (2) set `sesSenderDomain`, `sesSenderLocalPart` and `sesExistingIdentity` per Environment in `infrastructure/cdk/cdk.json`, and supply `sesHostedZoneId` at deploy time; (3) after the Auth_Stack deploy, confirm the Ses_Identity verification and DKIM status are `SUCCESS` (criterion 27); (4) while the account is in the SES sandbox, verify each tester's address, including the first Admin's, with one `aws sesv2 create-email-identity --email-identity <tester-email>` command per tester, and have each tester click the SES verification link before the Admin adds that tester to the allowlist (see Assumptions A-35); (5) create the first Admin with the First_Admin_Script, typing the email address as the script argument at run time; (6) fallback, only WHERE `sesSenderDomain` is not set: set `sesSenderEmail`, open the SES verification email sent to the Ses_Sender_Email and click the verification link; (7) P1, deferred: request SES production access for the account and region before real users sign in, and optionally move the Sender_Address to a dedicated subdomain such as `mail.forkork.com` (see Assumptions A-29 and A-36); (8) execution log with date, operator, Environment, account ID and region.
29. WHERE the CDK context key `sesRequireProductionAccess` is `true` (default `false`), WHEN the Deploy_Workflow or the Deploy_Script targets `demo`, THE Deploy_Workflow and THE Deploy_Script SHALL read the SES account status with `aws sesv2 get-account`, and IF `ProductionAccessEnabled` is `false`, THEN THE Deploy_Workflow and THE Deploy_Script SHALL exit non-zero before calling `cdk deploy`, naming SES production access as the missing prerequisite (P1 criterion, deferred).
30. THE Observability_Stack SHALL create alarms on the SES account metric `Reputation.BounceRate` at 0.05 or more, on `Reputation.ComplaintRate` at 0.001 or more, and on the Ses_Configuration_Set `Send` sum over 24 hours above the CDK context key `sesDailySendAlarmThreshold` (default 160), each notifying the alarm SNS topic of Requirement 18 (see Assumptions A-33).
31. WHEN the First_Admin_Script is run with `--env <env>` and an email address as its positional argument on an interactive terminal, THE First_Admin_Script SHALL call `AdminCreateUser` on the user pool of that Environment with the email address as username, the attributes `email` and `email_verified=true`, `MessageAction` `SUPPRESS` and no temporary password, then call `AdminAddUserToGroup` with the group `simtj-admin`, print the new User_Sub and the Environment, and exit 0.
32. IF the First_Admin_Script runs without an interactive terminal on stdin, with the `CI` environment variable set, with an Environment other than `dev` or `demo`, or with an argument that is not an email address, THEN THE First_Admin_Script SHALL exit non-zero without calling AWS; IF the user already exists in the user pool, THEN THE First_Admin_Script SHALL exit non-zero without changing that user.
33. THE Api_Stack SHALL grant the Allowlist_Admin_Role only `cognito-idp:AdminCreateUser`, `cognito-idp:AdminAddUserToGroup`, `cognito-idp:AdminRemoveUserFromGroup`, `cognito-idp:AdminDisableUser`, `cognito-idp:AdminEnableUser`, `cognito-idp:AdminUserGlobalSignOut`, `cognito-idp:AdminGetUser`, `cognito-idp:ListUsers` and `cognito-idp:AdminListGroupsForUser`, each only on the user pool ARN of the same Environment, declared in `infrastructure/cdk/lib/permissions.ts` with the consuming spec `geospatial-persistence`, and SHALL grant those actions to no other Component_Role, with one stated exception: the Membership_Service Component_Role holds the read-only actions `cognito-idp:ListUsers`, `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser` (Requirement 3 criterion 13); the write actions `AdminCreateUser`, `AdminAddUserToGroup`, `AdminRemoveUserFromGroup`, `AdminDisableUser`, `AdminEnableUser` and `AdminUserGlobalSignOut` stay reserved to the Allowlist_Admin_Role (see Assumptions A-47).
34. WHEN the E2E_Users_Script is run with `dev` on an interactive terminal, THE E2E_Users_Script SHALL create each E2E_Test_User from the E2E_Users_Secret with a permanent password and add the E2E_Test_User to exactly one existing Role_Group as defined in the Glossary, and SHALL create no group.
35. WHEN the Revoke_Sessions_Script is run with `<env>` and a user pool username on an interactive terminal, THE Revoke_Sessions_Script SHALL call `AdminUserGlobalSignOut` for that user, print the username and Environment, and exit 0; IF the script runs without an interactive terminal on stdin or with the `CI` environment variable set, THEN the script SHALL exit non-zero without calling AWS (P1 criterion; see Assumptions A-18).
36. WHILE the Environment is `dev`, THE Auth_Stack SHALL create the E2E_Users_Secret holding no value taken from the repository, CDK context or the synth environment; THE Auth_Stack SHALL create no other auth secret in either Environment.
37. THE `infrastructure/cdk` source files SHALL contain no `SecretValue.unsafePlainText`, no `SecretValue.plainText` and no environment-variable read of an auth secret value.
38. THE Infra_App SHALL include an assertion test that sets a sentinel value in the environment variable `E2E_USER_PASSWORD`, synthesizes the Infra_App for both Environments, scans every file in `cdk.out/`, and fails WHEN the sentinel value or the string `BEGIN PRIVATE KEY` appears.
39. WHEN the Auth_Secrets_Script is run with `dev` on an interactive terminal, THE Auth_Secrets_Script SHALL read the E2E_Users_Secret value from a no-echo prompt or a file path, write the value with `aws secretsmanager put-secret-value`, pass no secret value as a command-line argument, and print no secret value.
40. IF the Auth_Secrets_Script or the E2E_Users_Script targets an Environment other than `dev`, runs without an interactive terminal on stdin, or runs with the `CI` environment variable set, THEN the script SHALL exit non-zero without calling AWS.
41. THE Infra_App SHALL use User_Sub as the only user identity value in `createdBy` and in every Project_Membership key (`MEMBER#<sub>`), user-scoped IAM condition and IoT policy it defines, and SHALL use the email address and the username in no key, ARN or policy condition (see Assumptions A-19).
42. THE Api_Stack JWT authorizer audience and the client IDs accepted by the Realtime_Stack custom authorizer configuration SHALL list the Public_Client ID in every Environment and the E2E_Client ID only in `dev`; THE Infra_App SHALL grant no Component_Role read access to the E2E_Users_Secret.
43. THE Auth_Stack SHALL set deletion protection and the `RETAIN` removal policy on the `demo` user pool.
44. WHERE `sesSenderDomain` is set and `sesExistingIdentity` is not `true`, THE Auth_Stack SHALL also emit as stack outputs the name and value of each of the three Easy DKIM CNAME records of the Ses_Identity.
45. WHERE `sesSenderDomain` and `sesHostedZoneId` are both set and `sesExistingIdentity` is not `true`, THE Auth_Stack SHALL create the three Easy DKIM CNAME records of the Ses_Identity in the Ses_Hosted_Zone, referencing the hosted zone by `sesHostedZoneId` and the Ses_Sender_Domain with no context lookup (Requirement 1 criterion 4).
46. IF `sesSenderDomain` is set and is not a lowercase DNS domain name of at least two labels, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: sesSenderDomain`.
47. WHERE `sesSenderDomain` is not set, THE Auth_Stack SHALL create no Route 53 record and no DKIM record, so that the fallback email configuration needs no domain and no DNS change, verified by an assertion test in both Environments.
48. THE Auth_Stack SHALL create in the Ses_Hosted_Zone only the Easy DKIM CNAME records of criterion 45, and SHALL create, change or delete no TXT, SPF, `_dmarc`, MX or other record, so that the existing SPF, DMARC and MX records of the Kork_App on `forkork.com` stay unchanged, verified by an assertion test (see Assumptions A-36).
49. WHERE `sesExistingIdentity` is `true`, THE Auth_Stack SHALL reference the existing Ses_Identity by its name, the Ses_Sender_Domain, and by the ARN built from the Environment account, region and that name, SHALL create no `AWS::SES::EmailIdentity` resource and no Route 53 record, and SHALL add only the Ses_Configuration_Set, the Email_Events_Topic, the Cognito email configuration and the sending authorization policy of criterion 23, verified by an assertion test.
50. THE Auth_Stack SHALL add, update and, on stack deletion, remove only the sending authorization policy named `simtj-<env>-cognito-send` on the Ses_Identity, and SHALL leave every other identity policy, the DKIM settings, the default configuration set and the feedback settings of the Ses_Identity unchanged.
51. THE Auth_Stack SHALL set the `RETAIN` removal policy on a Ses_Identity it creates in either Environment, because the other Environment and the Kork_App can depend on the same domain identity.
52. IF the committed `infrastructure/cdk/cdk.json` sets the same `sesSenderDomain` for `dev` and `demo` and `sesExistingIdentity` is not `true` in either Environment, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: sesExistingIdentity`, so that at most one Environment creates the domain identity in the shared account.
53. IF `sesSenderLocalPart` is set and is not 1 to 64 characters from lowercase letters, digits, `.`, `-` and `_`, starting and ending with a letter or digit, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: sesSenderLocalPart`.
54. IF `sesHostedZoneId` is set and does not match `^Z[A-Z0-9]{1,31}$`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: sesHostedZoneId`.
55. IF `sesSenderDomain` is set, `sesExistingIdentity` is not `true` and `sesHostedZoneId` is not supplied, THEN THE Deploy_Workflow and THE Deploy_Script SHALL exit non-zero before calling `cdk deploy`, naming `sesHostedZoneId` as the missing key; synth without credentials (Requirement 6 criterion 5) SHALL still succeed and emit the DKIM outputs of criterion 44.
56. THE First_Admin_Script SHALL read the first Admin's email address only from its positional argument, with no default value, no prompt fallback and no read from a file, environment variable or CDK context; the First_Admin_Script source SHALL contain no email-address literal, and the committed `infrastructure/cdk/cdk.json` SHALL contain no context key whose name contains `admin` (case-insensitive), verified by a test that scans both files, so that the first Admin's email address is never committed to the repository (see Assumptions A-38).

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
6. THE Infra_App SHALL store every secret value in AWS Secrets Manager or as an SSM `SecureString` parameter, SHALL create secret containers only without a value from the repository (Requirement 14 criterion 36), and SHALL reference secrets by name or ARN only.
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

### Requirement 20: Role resolution at token issuance (REQ-INFRASTRUCTURE-SECURITY-20, P0)

**User Story:** As the project owner, I want every issued token to carry exactly one role resolved from the user's Role_Group membership, so that server-side authorization in every handler, the IoT authorizer and the agent endpoints uses one trusted role value (decision D-06).

#### Acceptance Criteria

1. THE Auth_Stack SHALL create the Pre_Token_Trigger as a Lambda function with the `nodejs24.x` runtime and the `arm64` architecture, packaged from the build output of `services/api`, and attach the Pre_Token_Trigger to the user pool as its pre token generation trigger.
2. THE Request_Register SHALL hold one row with `requestingSpec` `geospatial-persistence` for the Pre_Token_Trigger handler, and THE Infra_App SHALL contain no copy of the handler source (Requirement 19 criterion 4).
3. WHEN Cognito invokes the Pre_Token_Trigger on sign-in or on a token refresh, THE Pre_Token_Trigger SHALL read the user's Cognito group names only from the `groupConfiguration` of the trigger event.
4. WHEN the group names from the event include one or more Role_Values, THE Pre_Token_Trigger SHALL set `cognito:groups` through `groupsToOverride` to a list holding exactly the one Role_Value returned by the Role_Resolver for those group names.
5. IF the group names from the event include no Role_Value, THEN THE Pre_Token_Trigger SHALL throw an error, so that Cognito fails the sign-in or refresh and issues no token.
6. THE Pre_Token_Trigger SHALL resolve the role from the trigger event alone and SHALL call no AWS API, including no Cognito and no Identity Store API.
7. THE Auth_Stack SHALL set the Pre_Token_Trigger timeout to 5 seconds.
8. THE Auth_Stack SHALL grant the Pre_Token_Trigger Component_Role only CloudWatch Logs writes on its own log group, with no `cognito-idp`, `identitystore` or `sts` action, verified by an assertion test.
9. THE Auth_Stack SHALL pass no secret value to the Pre_Token_Trigger as an environment variable.
10. THE Pre_Token_Trigger log lines SHALL contain the resolved Role_Value and a SHA-256 hash of the User_Sub, and SHALL contain no email address, no one-time code and no token.
11. THE Observability_Stack SHALL create an alarm on the Pre_Token_Trigger p95 `Duration` above 1,000 milliseconds over 15 minutes and an alarm on its `Errors` at 1 or more in 5 minutes.
12. WHEN the first human-approved deploy of an Environment with the Pre_Token_Trigger completes, THE `infrastructure/cdk/README.md` SHALL record the measured p95 `Duration` of the Pre_Token_Trigger over at least 20 sign-ins and refreshes, with date and Environment; the 1,000 millisecond alarm threshold remains a hypothesis until that number is recorded.
13. THE Infra_App SHALL include an assertion test that verifies criteria 1, 7, 8 and 9 for both Environments; criteria 3 to 6 and 10 are verified by the handler tests in `services/api`.

### Requirement 21: Web app hosting (REQ-INFRASTRUCTURE-SECURITY-21, P0)

**User Story:** As a tester or judge, I want to open SimTJ City at `simtjcity.forkork.com` (demo) or `dev.simtjcity.forkork.com` (dev) over HTTPS, so that I use the deployed web app without a local build and without the hosting affecting the Kork_App records on `forkork.com`.

#### Acceptance Criteria

1. THE Web_Stack SHALL create one Web_Bucket per Environment with all four S3 Block Public Access settings set to `true`, Object Ownership `BucketOwnerEnforced`, default server-side encryption, and a bucket policy that denies every request where `aws:SecureTransport` is `false`.
2. THE Web_Stack SHALL configure no S3 static website hosting on the Web_Bucket and SHALL attach a bucket policy that allows `s3:GetObject` only to the service principal `cloudfront.amazonaws.com` conditioned on `aws:SourceArn` equal to the Web_Distribution ARN of the same Environment.
3. THE Web_Stack SHALL connect the Web_Distribution to the Web_Bucket through a CloudFront Origin Access Control with signing behavior `always` and protocol `sigv4`, and SHALL create no Origin Access Identity.
4. THE Web_Stack SHALL set the Web_Domain_Name as the only alternate domain name of the Web_Distribution.
5. THE Web_Cert_Stack SHALL create, in `us-east-1`, one ACM certificate for the Web_Domain_Name validated by DNS in the Web_Hosted_Zone, and THE Web_Stack SHALL receive the certificate ARN through a typed construct property with CDK cross-region references enabled (Requirement 1 criterion 5).
6. IF `webDomainName` is missing, is not a lowercase DNS name, is not a strict subdomain of `webHostedZoneName`, or is the same value in `dev` and `demo`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: webDomainName`.
7. IF `webHostedZoneId` (after defaulting to `sesHostedZoneId`) is set and does not match `^Z[A-Z0-9]{1,31}$`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: webHostedZoneId`.
8. THE Web_Stack SHALL create in the Web_Hosted_Zone exactly one alias `A` record and one alias `AAAA` record, both named Web_Domain_Name and targeting the Web_Distribution, referencing the hosted zone by `webHostedZoneId` and `webHostedZoneName` with no context lookup (Requirement 1 criterion 4), and SHALL set `deleteExisting` on neither record.
9. THE Web_Stack and THE Web_Cert_Stack SHALL create, change or delete no Route 53 record in the Web_Hosted_Zone other than the records of criterion 8 and the ACM DNS validation `CNAME` records of criterion 5, so that the Kork_App apex, `www`, `api`, `ws`, MX, SPF and DMARC records on `forkork.com` stay unchanged.
10. THE Web_Stack SHALL configure every Web_Distribution cache behavior with viewer protocol policy `redirect-to-https`, the minimum viewer TLS protocol `TLSv1.2_2021`, and the HTTP versions HTTP/2 and HTTP/3.
11. WHEN a viewer requests a Navigation_Path, THE Web_Distribution SHALL return the object `/index.html` with status 200.
12. IF a viewer requests `/config.json` or a path that is not a Navigation_Path and the Web_Bucket holds no object at that key, THEN THE Web_Distribution SHALL return status 404 or 403 and SHALL NOT return `/index.html` (see Assumptions A-11).
13. THE Web_Stack SHALL attach to every Web_Distribution cache behavior a response headers policy that sets `Strict-Transport-Security` to `max-age=31536000` with `includeSubDomains` off and `preload` off, `X-Content-Type-Options` to `nosniff`, `Referrer-Policy` to `strict-origin-when-cross-origin`, and `X-Frame-Options` to `DENY`, each with override enabled.
14. THE response headers policy SHALL set a `Content-Security-Policy` built at synth from stack outputs and CDK context, with `default-src 'self'`; `script-src 'self'`; `worker-src 'self' blob:`; `child-src blob:`; `style-src 'self' https://fonts.googleapis.com`; `font-src 'self' https://fonts.gstatic.com`; `img-src 'self' data: blob: https://api.maptiler.com`; `connect-src 'self'` plus the API origin, the Cognito domain origin, the AWS IoT Core WSS endpoint origin and `https://api.maptiler.com`; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'`; and `form-action 'self'` plus the Cognito domain origin; with no `'unsafe-eval'` and no `'unsafe-inline'` in `script-src` (see Assumptions A-39).
15. THE Web_Stack SHALL serve Hashed_Assets with `Cache-Control: public, max-age=31536000, immutable`, and `/index.html` and `/config.json` with `Cache-Control: no-cache`.
16. WHEN the Web_Stack is deployed, THE Web_Stack SHALL upload the built `apps/web` bundle to the Web_Bucket and write the Runtime_Config with the fields `envName`, `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode` and `emailSandbox`, plus `terrainSourceUrl` only WHERE the CDK context key `terrainSourceUrl` is set, every value taken from stack outputs of the same Environment or from CDK context, with `cognitoRegion` equal to the resolved region of Requirement 8 criterion 2 (see Assumptions A-40).
17. WHEN the bundle upload of criterion 16 completes, THE Web_Stack SHALL create a CloudFront invalidation for exactly the paths `/index.html` and `/config.json`.
18. THE committed `infrastructure/cdk/cdk.json` and the `infrastructure/cdk` source files SHALL contain no `tileApiKey` value, verified by a test that scans both; IF `tileApiKey` is missing or empty, THEN THE Deploy_Workflow and THE Deploy_Script SHALL exit non-zero before calling `cdk deploy`, naming `tileApiKey` as the missing key.
19. WHEN `pnpm --filter infrastructure synth` runs without AWS credentials and without `webHostedZoneId`, `sesHostedZoneId` or `tileApiKey`, THE Infra_App SHALL synthesize the Web_Stack and the Web_Cert_Stack with the placeholder value `UNSET` for each missing key and exit 0; IF any of those keys is `UNSET` at deploy time, THEN THE Deploy_Workflow and THE Deploy_Script SHALL exit non-zero before calling `cdk deploy`, naming the key.
20. IF `webOrigins` for an Environment differs from the list holding `https://<webDomainName>`, plus `http://localhost:5173` only in `dev`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: webOrigins`; the Public_Client callback and logout URLs derive from `webOrigins` through Requirement 14 criterion 9.
21. THE Web_Stack SHALL set the removal policy of the Web_Bucket to `DESTROY` with automatic object deletion in both Environments, because the Web_Bucket holds only rebuildable output.
22. THE Infra_App SHALL include assertion tests for the Web_Stack and the Web_Cert_Stack that verify criteria 1 to 5, 8 to 10, 13 to 15 and 17, including that the Web_Bucket has no public access and no website configuration, that the Web_Distribution uses Origin Access Control, that the response headers policy matches criteria 13 and 14, and that the only `AWS::Route53::RecordSet` resources are the `A` and `AAAA` alias records named Web_Domain_Name, in both Environments.
23. WHERE the CDK context key `apiDomainName` is set, THE Api_Stack SHALL create an API Gateway regional custom domain for the Api_Domain_Name with an ACM certificate in the resolved region validated by DNS in the Web_Hosted_Zone, map it to the HTTP API default stage, create alias `A` and `AAAA` records for the Api_Domain_Name in the Web_Hosted_Zone, and use `https://<apiDomainName>` as `apiBaseUrl` in the Runtime_Config and in the `Content-Security-Policy` (P1 criterion; Requirement 10 criterion 7).
24. WHERE the CDK context key `authDomainName` is set, THE Auth_Stack SHALL create the Cognito custom domain Auth_Domain_Name with managed login version 2 and an ACM certificate from the Web_Cert_Stack in `us-east-1`, create an alias `A` record for the Auth_Domain_Name in the Web_Hosted_Zone targeting the Cognito CloudFront distribution, and use `https://<authDomainName>` as `cognitoDomain` in the Runtime_Config and in the `Content-Security-Policy` (P1 criterion; see Assumptions A-41).
25. IF `apiDomainName` or `authDomainName` is set and is not a strict subdomain of `webHostedZoneName`, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: <key>`; the records of criteria 23 and 24 are the only additions to the record set of criterion 9.
26. IF the CDK context key `terrainSourceUrl` is set and is not an absolute URL with the `https` scheme, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: terrainSourceUrl`.

### Requirement 22: Project deletion resources (REQ-INFRASTRUCTURE-SECURITY-22, P0)

**User Story:** As an Admin of SimTJ City, I want the platform to provide an authenticated, asynchronous project deletion path with permissions limited to one project's data, so that I can remove a project and all of its artifacts and metadata without any other component gaining delete access (decision G6).

#### Acceptance Criteria

1. THE Api_Stack SHALL create the route `DELETE /projects/{projectId}` on the HTTP API with the JWT authorizer of Requirement 10 criterion 1, integrated with the Project_Delete_Api_Function; the Admin-only `project.delete` check, the typed-name confirmation and the idempotency behavior remain the responsibility of `services/api` and `web-shell-auth`.
2. THE Api_Stack SHALL create the Project_Delete_Api_Function and the Project_Delete_Worker with the `nodejs24.x` runtime and the `arm64` architecture, packaged from the build output of `services/api`, each with its own Component_Role.
3. THE Api_Stack SHALL grant the Project_Delete_Api_Function Component_Role `lambda:InvokeFunction` only on the Project_Delete_Worker, only the DynamoDB actions on the Projects_Table declared for it in `infrastructure/cdk/lib/permissions.ts` with the consuming spec `geospatial-persistence`, and the read-only `dynamodb:Query` on the Simulations_Table index `ProjectItemsIndex` of the same Environment for the active-run check of `geospatial-persistence` Requirement 29 criterion 4 (see Assumptions A-47).
4. THE Api_Stack SHALL grant the Project_Delete_Worker Component_Role `s3:ListBucket` on the Artifact_Bucket only with an `s3:prefix` condition matching `projects/*`, and `s3:DeleteObject` only on `projects/*` in the Artifact_Bucket of the same Environment.
5. THE Api_Stack SHALL grant the Project_Delete_Worker Component_Role `dynamodb:Query`, `dynamodb:GetItem`, `dynamodb:UpdateItem`, `dynamodb:DeleteItem` and `dynamodb:BatchWriteItem` only on the Projects_Table, the Simulations_Table and their indexes in the same Environment, with no `dynamodb:Scan` (Requirement 9 criterion 9).
6. THE Infra_App SHALL grant `s3:DeleteObject` on the whole `projects/*` prefix of the Artifact_Bucket and `dynamodb:BatchWriteItem` on either table to no Component_Role other than the Project_Delete_Worker Component_Role, verified by an assertion test; a Component_Role that already holds `s3:DeleteObject` on a narrower `projects/*/...` prefix (for example an orphan sweeper) keeps that narrower grant unchanged (see Assumptions A-47).
7. THE Api_Stack SHALL configure the Project_Delete_Worker as an asynchronously invoked function with the on-failure destination of Requirement 10 criterion 6 and a timeout from the CDK context key `projectDeleteTimeoutSeconds` (default 900, allowed range 60 to 900).
8. IF `projectDeleteTimeoutSeconds` is outside the range 60 to 900, THEN THE Infra_App SHALL fail synth with the message `SIMTJ_CONFIG_INVALID: projectDeleteTimeoutSeconds`.
9. THE Observability_Stack SHALL create an alarm on the Project_Delete_Worker on-failure destination receiving 1 or more messages in 5 minutes, notifying the alarm SNS topic of Requirement 18.
10. THE Request_Register SHALL hold one row with `requestingSpec` `geospatial-persistence` for the Project_Delete_Api_Function, the Project_Delete_Worker and the route of criterion 1, and THE Infra_App SHALL contain no copy of either handler source (Requirement 19 criterion 4).
11. THE Infra_App SHALL include an assertion test that verifies criteria 1 to 5 and 7 for both Environments.

## Assumptions and open decisions

- **A-01 One account, two Environments.** The default deploys `dev` and `demo` into one AWS account, separated by Env_Prefix, tags and IAM scoping. Separate accounts give stronger isolation and are supported by Requirement 8 criterion 8. Confirm which one to use.
- **A-02 Physical table names.** `docs/DATA_MODEL.md` names the tables `SimTJ-Projects` and `SimTJ-Simulations`. Environment isolation needs the physical names `SimTJ-<Env>-Projects` and `SimTJ-<Env>-Simulations`. Handlers read the names from environment variables, so no code hardcodes either form. `docs/DATA_MODEL.md` should note the prefix.
- **A-03 Demo fallback moved to P1.** The old spec marked REQ-07 P0. The MVP exit test in `docs/AIDLC_SPEC_MAP.md` does not use it, so this rewrite marks it P1. Raise it back to P0 if judging needs a guaranteed fallback.
- **A-04 SSE-S3, not KMS.** SSE-S3 has no per-request KMS cost and no key policy to manage. A customer-managed KMS key adds key-level audit and revocation. Default: SSE-S3. Switching later rewrites only new objects.
- **A-05 HTTP API, not REST API.** An HTTP API has a native JWT authorizer and lower cost. A REST API adds request validators, usage plans and WAF attachment. Payload validation happens in handlers against `packages/contracts` either way. Default: HTTP API.
- **A-06 IoT custom authorizer.** Per-run topic authorization needs a check against project ownership. A custom authorizer Lambda from `services/realtime` that validates the Cognito access token and returns a topic-scoped policy does this directly. The alternative is a Cognito identity pool plus a per-identity IoT policy. `realtime-mqtt` must confirm before Requirement 12 is built.
- **A-07 GitHub settings are human-configured.** Branch protection on `main`, required status checks and GitHub environment reviewers live in repository settings, not in `.github/`. A human applies them; the PR that adds the CI_Workflow lists the exact settings.
- **A-08 Fargate networking without NAT.** The default puts SUMO tasks in public subnets with a public IP and a security group that allows no inbound traffic, plus an S3 gateway endpoint. This avoids a NAT gateway (about USD 32 per month per AZ, plus data charges). Private subnets with interface endpoints for ECR, CloudWatch Logs and IoT are the stricter alternative at similar cost. Confirm.
- **A-09 `PRECOMPUTED` label.** Requirement 7 criterion 5 needs a `PRECOMPUTED` label and origin fields on the run record. `data-contracts` Requirement 10 criterion 10 only lists `SIMULATED` and `SYNTHETIC_DEMAND`. This needs a contract change PR before Requirement 7 is built.
- **A-10 Limit defaults.** The defaults in Requirement 5 criterion 5 (2 concurrent runs, 20 runs per user per day, 4 km² study areas, 30 AI requests per user per day) are starting values, not measured ones. Revise them after the first measured cost report.
- **A-11 Web app hosting on S3 and CloudFront (decided).** The web app is hosted by the Web_Stack (Requirement 21) at `simtjcity.forkork.com` (demo) and `dev.simtjcity.forkork.com` (dev), in the existing `forkork.com` public hosted zone in the same account. `tech.md` lists CloudFront only for artifact access, and ACM and Route 53 hosting records are not listed; a decision-register row (ADR-010: S3 + CloudFront with Origin Access Control, ACM in `us-east-1`, Route 53 alias records in the shared `forkork.com` zone; risk: shared zone with the Kork_App, cross-region certificate) is added to `docs/ARCHITECTURE_V2.md` in its own PR before the Web_Stack is implemented. CloudFront distribution-wide custom error responses would also rewrite missing `/config.json` and asset requests to `/index.html`, so Requirement 21 criteria 11 and 12 are expected to need a viewer-request CloudFront Function; design confirms. Cross-region references need the Web_Stack and Web_Cert_Stack to have an explicit region at synth; design confirms that credential-free synth (Requirement 1 criterion 3) still passes with an unresolved account. AWS WAF, geo restriction and CloudFront access logs (cdk-nag rules `AwsSolutions-CFR1`, `CFR2`, `CFR3`) are not in MVP; each suppression carries a reason (Requirement 3 criterion 11).
- **A-39 Content-Security-Policy origins.** The AWS IoT Core endpoint is account-specific and has no synth-time value without a lookup, so design resolves it at deploy (for example with a custom resource calling `iot:DescribeEndpoint`, already an allowed unscoped action in Requirement 3 criterion 3). MapLibre styles and fonts may need `'unsafe-inline'` in `style-src` or extra MapTiler hosts; design measures this against the real tile style and widens only `style-src`, `img-src` or `connect-src`, never `script-src`.
- **A-40 Runtime_Config snapshot.** `fallbackMode` in the Runtime_Config is the Fallback_Flag value at deploy time and only drives UI labeling; the Fallback_Flag in SSM stays authoritative for `services/simulation`. `emailSandbox` comes from CDK context (default `true`) until SES production access is granted. The Runtime_Config schema belongs to `web-shell-auth`; this spec writes the fields listed in Requirement 21 criterion 16 under the names that `web-shell-auth` defines. The Tile_Api_Key ends up in the deployed `/config.json` and in the deploy-time `cdk.out/` asset; it is protected by the MapTiler origin restriction, not by secrecy, and CI synth never sees it.
- **A-41 Optional custom domains (P1).** `api.simtjcity.forkork.com` and `auth.simtjcity.forkork.com` are example `demo` values; `dev` uses its own names under `dev.simtjcity.forkork.com`. A Cognito custom domain needs its parent domain to resolve, which the Web_Domain_Name alias record provides. Without these keys the API uses the `execute-api` URL and Cognito uses the `authDomainPrefix` domain.
- **A-12 Stacks before runtime code exists.** In Wave 1 the handler packages and images are placeholders from `repo-scaffold`. Synth uses those build outputs and the `UNSET` image digests. Deploys stay blocked by Requirement 15 criterion 6 until real images exist.
- **A-13 Format check command.** Requirement 6 criterion 3 runs `uv run ruff format --check .`, which `tech.md` does not list. A `pnpm format:check` script is the TypeScript equivalent (repo-scaffold A-06). Both need a `tech.md` update in a steering PR.
- **A-14 Extra S3 prefixes.** Requirement 3 criterion 4 grants read on `projects/*/demand/*`, which comes from `data-contracts` Requirement 22 criterion 2 and is not yet in `docs/DATA_MODEL.md`.
- **A-16 Amazon SES needs ADR-009 (D-03).** Amazon SES is not listed in `tech.md`, so it is not approved by default. Decision D-03 sends the email one-time codes through SES with the Cognito `DEVELOPER` email configuration. Using SES requires a new decision-register row, ADR-009, in `docs/ARCHITECTURE_V2.md` (decision: Amazon SES for Cognito sign-in email from `noreply@forkork.com` through an SES domain identity with Easy DKIM, in the sandbox for early testing, with an email address identity as fallback; reason: the Cognito default email sender has a low daily limit and no custom sender address; risk: SES sandbox limits, per-tester verification, sender reputation shared with the Kork_App on `forkork.com`, and DMARC alignment of the Sender_Address), written in its own PR before the Auth_Stack is implemented. P0 now uses the domain path: CDK creates the domain identity (or references the existing one) and writes the DKIM CNAME records into the Ses_Hosted_Zone; no mailbox is needed for `noreply`. The human steps are the SES_Runbook pre-checks, supplying `sesHostedZoneId` at deploy, and one verification per tester while in the sandbox. The ADR-009 wording from the previous IAM Identity Center revision is withdrawn. Every auth resource, including the Ses_Identity, stays in CDK; no auth resource is created in the console. Tester_Identities are created by a human through the SES_Runbook, not by CDK, because they change with the tester list. `docs/runbooks/` has no owner in `structure.md`; the SES_Runbook PR should assign it to `infra-agent`.
- **A-18 Access control and revocation.** Who can sign in is decided by the allowlist: only users created by the First_Admin_Script or by an Admin through the Allowlist_Admin_Function exist in the user pool, and self sign-up is disabled. Which role a user holds is decided at every token issuance by the Pre_Token_Trigger from the user's Role_Group membership (Requirement 20); a user in no Role_Group gets no token. An Admin removes access with `AdminDisableUser` and `AdminUserGlobalSignOut`; a role change takes effect within one access token lifetime (60 minutes). The Revoke_Sessions_Script is the operator path for the same revocation. Cost stays bounded by the limits in Requirement 5 criterion 5.
- **A-19 `sub` versus `identities`.** User_Sub is the only user identity value everywhere: `createdBy` on a project and the Project_Membership keys `MEMBER#<sub>` (Requirement 9 criterion 11). No key uses `ownerId` or `OWNER#<sub>`, and the email address and username are never keys, because an Admin can recreate a user with the same email and receive a new `sub`. Handler code in `services/api` and `services/realtime` follows the same rule; this spec only enforces it for the resources it defines.
- **A-20 PKCE is client-side.** Cognito does not let CDK make PKCE mandatory on an app client. `web-shell-auth` sends the PKCE challenge on every authorization request to Managed_Login; this spec limits the Public_Client to the authorization code grant.
- **A-24 No admin API for limits in MVP.** `docs/ACCESS_CONTROL.md` lists `admin.limits` and `admin.fallbackFlag` as Admin permissions. In MVP no API route implements them: Limits_Parameters change through CDK context and a human-approved deploy, and the Fallback_Flag changes through a human operator (Requirement 5 criterion 14). Adding an admin route later needs a request through Requirement 19 and an Admin-only authorization check in `services/api`.
- **A-25 Role resolution source.** `cognito:groups` set by the Pre_Token_Trigger is the only role source for server-side authorization. The Role_Groups are native Cognito groups created by the Auth_Stack in both Environments (Requirement 14 criterion 16); users are added to them by the First_Admin_Script, the Allowlist_Admin_Function and, in `dev`, the E2E_Users_Script. The user pool has no custom group attribute.
- **A-26 Email one-time code is a single factor (D-03).** With `EMAIL_OTP` as a first factor, Cognito cannot require MFA ([authentication flow methods](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-authentication-flow-methods.html)), so sign-in strength equals control of the user's mailbox. Passkeys (`WEB_AUTHN`) are a P1 option that needs a passkey relying-party ID and a change to Requirement 14 criterion 2. Confirm that a single email factor is acceptable for the demo.
- **A-27 Managed login languages.** Requirement 14 criterion 6 assumes that Cognito managed login can present `es-MX` and `en-US`. If managed login supports only a generic Spanish or English locale, or selects the language only from a request parameter, the criterion is adjusted to the closest supported option, and `web-shell-auth` passes the language on the authorization request.
- **A-28 No threat protection.** The user pool uses the Essentials feature plan. Threat protection (adaptive authentication and compromised-credential checks) requires the Plus plan and is not used. Self sign-up is disabled and the user base is a small allowlist, so the added cost is not justified for MVP.
- **A-29 SES sandbox in P0, production access in P1.** A new SES account is in the sandbox, which sends only to verified addresses and limits daily volume. For early testing both `dev` and `demo` stay in the sandbox: every tester's address, including the first Admin's, must be verified as a Tester_Identity (SES_Runbook section 4) before that tester receives codes. The allowlist screen and the Allowlist_Admin_Function are unaffected; they do not create Tester_Identities, and the Allowlist_Admin_Role gets no SES permission. `web-shell-auth` tells the Admin in the UI that a new user needs SES verification while in the sandbox. The domain identity with Easy DKIM is P0 (Requirement 14 criteria 25, 44 to 46); SES production access stays P1: before real users, a human requests it through SES_Runbook section 7; production access is an account setting, not a resource. The `demo` deploy gate on production access (Requirement 14 criterion 29) applies only WHERE `sesRequireProductionAccess` is `true`, so that the sandbox `demo` Environment can deploy during early testing.
- **A-30 `PASSWORD` stays in the sign-in policy.** The requested policy was `AllowedFirstAuthFactors` = [`EMAIL_OTP`] only. Cognito requires `PASSWORD` in every sign-in policy (the CDK `AllowedFirstAuthFactors.password` property "must be true"; [CDK reference](https://docs.aws.amazon.com/cdk/api/v2/python/aws_cdk.aws_cognito/AllowedFirstAuthFactors.html)). Email one-time code remains the only usable factor on the Public_Client because no allowlisted user has a known password: users are created with no temporary password and a suppressed invitation (Requirement 14 criterion 31), and the Allowlist_Admin_Role has no `AdminSetUserPassword` or `AdminResetUserPassword` action (criterion 33). Confirm that this is acceptable. The design must also confirm that a user created this way, in `FORCE_CHANGE_PASSWORD` status with `email_verified=true`, can sign in with `EMAIL_OTP`; if Cognito blocks that, the First_Admin_Script and the Allowlist_Admin_Function need an extra step.
- **A-31 Sending authorization resource.** CloudFormation has no resource type for an SES identity policy, so Requirement 14 criterion 23 is expected to need a CDK custom resource that calls `PutEmailIdentityPolicy`. Whether Cognito requires the policy when the Ses_Identity is in the same account as the user pool must be confirmed in design; the criterion stays because it narrows who can send from the Ses_Identity.
- **A-32 Non-secret auth context in `cdk.json`.** `sesSenderDomain` (`forkork.com`), `sesSenderLocalPart` (`noreply`), `sesExistingIdentity`, `authDomainPrefix` and `webOrigins` are not secrets and are committed per Environment in `infrastructure/cdk/cdk.json`, so that credential-free CI synth (Requirement 6 criterion 5) needs no placeholder mode. `sesHostedZoneId` is supplied at deploy time (Deploy_Workflow input or repository variable, or `-c` on the Deploy_Script) and is committed only if known and agreed; CI synth runs without it. `sesSenderEmail` is set only for the fallback path. The `docs/ACCESS_CONTROL.md` open point on the sender domain is resolved as `forkork.com`; that document should be updated.
- **A-33 SES alarm thresholds.** The default `sesDailySendAlarmThreshold` of 160 is 80% of the SES sandbox limit of 200 messages per 24 hours. The bounce (5%) and complaint (0.1%) thresholds sit below the levels at which AWS reviews an account. All three are hypotheses; raise the send threshold after production access is granted and the real quota is known.
- **A-34 Free-mailbox sender deliverability (fallback only).** Resolved for this deployment by the `forkork.com` domain identity. If the fallback Ses_Sender_Email is ever a free mailbox (Gmail, Outlook), mail sent through SES fails DMARC alignment and may be rejected or marked as spam; use a mailbox on a domain the team controls.
- **A-36 `forkork.com` is shared with the Kork_App.** (a) IF an SES identity for `forkork.com` already exists in the account and region, CDK does not create a second one: the operator sets `sesExistingIdentity=true` after the SES_Runbook pre-check `aws sesv2 get-email-identity --email-identity forkork.com`, and the Auth_Stack adds only the Ses_Configuration_Set and the Cognito sending authorization (Requirement 14 criteria 49 and 50). Because `dev` and `demo` share one account, at most one Environment creates the identity (criterion 52) and it is retained on teardown (criterion 51). (b) The existing SPF and DMARC records on `forkork.com` must allow SES mail. Easy DKIM signs with `d=forkork.com`, which satisfies DMARC alignment in relaxed and strict mode; SPF is not aligned because SES uses its own MAIL FROM domain, which DMARC does not require when DKIM aligns. CDK creates, changes or deletes no SPF, DMARC or MX record (criterion 48). (c) P1: a dedicated subdomain such as `mail.forkork.com` isolates SimTJ City sender reputation from the Kork_App. It needs only a change of `sesSenderDomain`; the DKIM records go into the `forkork.com` zone, which is a parent of the subdomain (Ses_Hosted_Zone).
- **A-37 Bedrock model.** Both product agents use the latest Anthropic Claude Sonnet model available on Amazon Bedrock in the deployment region, through its inference profile. The exact model ID and inference profile ARN are pinned in `bedrockModelArns` at design time after checking `aws bedrock list-inference-profiles` in the region, not chosen by this document. Model access must be enabled in the account before the first deploy (Requirement 13 criterion 9). Sharing one model between the two product agents is a cost and simplicity choice; separate models per agent need only a second list.
- **A-38 First Admin email is run-time input.** The first Admin's email address is typed as the First_Admin_Script argument at run time and recorded only in the SES_Runbook execution log kept outside git or redacted there, so that no personal address is committed (Requirement 14 criterion 56). `alertEmails` and the fallback `sesSenderEmail` are operational addresses and are not covered by this rule.
- **A-35 Sandbox quota is enough for testing.** The SES sandbox allows 200 messages per 24 hours and 1 message per second. One sign-in sends one code, so a small tester group fits well within the quota. The `sesDailySendAlarmThreshold` of 160 (A-33) warns before the cap. Revisit when the tester group grows or before real users (P1).
- **A-42 Amended after design (2026-10-31): Runtime_Config names (IS-8).** Requirement 21 criterion 16 now writes `apiBaseUrl` (was `apiUrl`), adds `cognitoRegion` and the optional `terrainSourceUrl`, and keeps `envName`, following the `web-shell-auth` Runtime_Config; criterion 23 uses `apiBaseUrl`; new criterion 26 validates `terrainSourceUrl`. `web-shell-auth` adds `envName` to its required fields in its own amendment (WS-1).
- **A-43 Amended after design (2026-10-31): IoT publish ARN (IS-9).** Requirement 12 criterion 3 now scopes the SUMO task's `iot:Publish` to `topic/simtj/<env>/projects/*/runs/*`, the topic layout `realtime-mqtt` defines; the old `topic/simtj/<env>/runs/*` matched no topic.
- **A-44 Amended after design (2026-10-31): Python AI Lambdas (IS-11, PA-15).** Requirement 10 criterion 4 adds the `python3.12` / `arm64` functions `planning-api`, `planning-worker`, `evaluation-api` and `evaluation-worker`. New Requirement 5 criterion 15 sets the two AI_Worker_Functions to a 290-second timeout with 0 async retries, and Requirement 5 criterion 10 names this as its only exception (the workers are not behind API Gateway, but the exception is stated explicitly). Requirement 3 criterion 9 now grants `InvokeAgentRuntime` only to the AI_Worker_Functions, each on its own runtime, because the workers, not the API functions, call the runtimes in both product agent designs.
- **A-45 Amended after design (2026-10-31): runtimes hold no data permission (PA-1, EA-1).** Requirement 13 criterion 1 now states that neither AgentCore runtime role holds any S3 or DynamoDB action, and criterion 5 replaces the former `s3:GetObject` / `dynamodb:GetItem` / `dynamodb:Query` tool grants with reads through the SimTJ HTTP API using the caller's access token. New criterion 10 allowlists exactly the Access_Token_Header on each runtime. Requirement 3 criterion 8 stays as written and is now a subset of criterion 13.1.
- **A-46 Amended after design (2026-10-31): project deletion (G6).** New Requirement 22 provisions `DELETE /projects/{projectId}`, the Project_Delete_Api_Function and the asynchronous Project_Delete_Worker with cascade permissions limited to `projects/*` in the Artifact_Bucket and both tables, with no `dynamodb:Scan`. It is marked P0 because `integrated-e2e` cleanup depends on it. The worker gets `s3:DeleteObject` but no `s3:DeleteObjectVersion`, so deleted objects stay recoverable as noncurrent versions until the lifecycle rule of Requirement 2 criterion 6 expires them (30 days in `dev`, 90 in `demo`); purging versions immediately needs a change here. The deletion status item, the status read route and the handling of runs that are still active belong to `geospatial-persistence`; if the worker must stop active executions, a Request_Register row adds `states:StopExecution`. Any future Component_Role that needs `s3:DeleteObject` on `projects/*` (for example stranded-artifact cleanup) requires an amendment to Requirement 22 criterion 6.
- **A-47 Amended after design (2026-10-31): member list and project delete (G5, G6; IS-12, IS-13, IS-14, G-15, G-18).** Requirement 3 criterion 13 and Requirement 14 criterion 33 now let the Membership_Service Component_Role (`membership`) hold the read-only `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser` besides `ListUsers`, on the user pool ARN only, so that the member list returns `email`, `displayName` and role from Cognito; Cognito write actions stay reserved to the Allowlist_Admin_Role. New Requirement 9 criterion 12 adds the sparse `KEYS_ONLY` GSI `ProjectItemsIndex` (partition key `ProjectItemsPK` = `PROJECTITEMS#<projectId>`, no sort key) on both tables. Requirement 22 criterion 3 adds a read-only `dynamodb:Query` on the Simulations_Table `ProjectItemsIndex` for the Project_Delete_Api_Function, for the active-run check of `geospatial-persistence` Requirement 29 criterion 4. Requirement 22 criterion 6 now reserves `s3:DeleteObject` on the whole `projects/*` prefix to the Project_Delete_Worker and leaves existing narrower `projects/*/...` delete grants, such as an orphan sweeper's, unchanged.

## Risks

- **R-01 AgentCore CDK support.** AgentCore runtimes are new. CloudFormation support exists, but the CDK L2 construct is alpha and may change. Mitigation: use the L1 `CfnRuntime` resource, pin the CDK version, and keep the Agents_Stack separate so changes stay contained.
- **R-02 `nodejs24.x` in the pinned CDK version.** If the pinned `aws-cdk-lib` has no `Runtime.NODEJS_24_X`, Requirement 10 criterion 4 needs a newer CDK. Mitigation: check this at the first synth and record the CDK version in the PR.
- **R-03 Cross-region inference profiles.** Bedrock inference profiles send requests to several regions, so the role needs the foundation-model ARNs in each of those regions. Recent Claude Sonnet models on Bedrock are invoked through inference profiles, so this applies to the model of A-37. Mitigation: list every ARN explicitly in `bedrockModelArns` and test the role with one real call after a human-approved deploy.
- **R-04 S3 prefix scoping is per prefix, not per run.** IAM wildcards cannot tie the SUMO task role to a single `runId`. A compromised task could write outputs for another run in the same Environment. Mitigation: the run manifest checksums and the state machine's manifest validation catch foreign writes. Session-tag scoping per run is possible later.
- **R-05 Budgets lag.** AWS Budgets update several times a day, so an alert can arrive hours after spend starts. Mitigation: the hard caps in Requirement 5 (concurrency, timeouts, throttling) are the real limit; budgets are the backstop.
- **R-06 Serialized merge bottleneck.** Every spec that needs infrastructure queues behind one open `infrastructure/cdk/**` PR. Mitigation: keep requests small, batch them per wave in the Request_Register, and merge infrastructure PRs before dependent feature PRs.
- **R-07 Public subnets for SUMO tasks.** With A-08, tasks have public IPs. Inbound is blocked, but outbound traffic is unrestricted. Mitigation: a restrictive egress rule to HTTPS only, and a later move to private subnets if the review requires it.
- **R-11 Cognito may reject an unverified Ses_Identity.** The Ses_Identity and the user pool email configuration are in the same stack, but a new domain identity verifies only after the DKIM records propagate (and the fallback email address identity only after a human clicks the SES verification link); an existing identity referenced through `sesExistingIdentity` is already verified. If Cognito rejects a `DEVELOPER` email configuration whose identity is not yet verified, the first Auth_Stack deploy fails. Mitigation: design decides between a two-step first deploy and moving the Ses_Identity to a stack deployed before the Auth_Stack; Requirement 1 criterion 1 changes if a stack is added.
- **R-12 Sign-in depends on email delivery.** Email one-time code is the only factor (A-26), so an SES outage, the sandbox limit, an unverified Tester_Identity, a suspended sending account caused by bounces or complaints, DMARC rejection of a free-mailbox Sender_Address (A-34), or a mail filter that delays the code blocks Public_Client sign-in in that Environment. Mitigation: the SES alarms of Requirement 14 criterion 30, the bounce and complaint events on the Email_Events_Topic, the SES_Runbook tester verification step, the DKIM-aligned domain identity, P1 production access, and refresh tokens that keep active sessions valid for up to 12 hours.
- **R-13 Shared sender reputation with the Kork_App.** SimTJ City and the Kork_App send from the same `forkork.com` domain in one account. Bounces or complaints from either application lower the reputation of both, and an SES enforcement action on the account stops sign-in codes for both. Mitigation: the SES alarms of Requirement 14 criterion 30, the separate Ses_Configuration_Set per Environment, and the P1 dedicated subdomain of A-36 (c).
