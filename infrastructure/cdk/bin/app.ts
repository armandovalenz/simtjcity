// `bin/app.ts` — the credential-free synth entry point for the Infra_App.
//
// This is the single place that turns CDK context + the process environment into
// the frozen `InfraConfig` (one `loadConfig` call, design mechanism 1),
// constructs the stacks in the design's app-assembly order, and applies the
// three shared aspects across every stack (design "Aspects applied in
// bin/app.ts"). No stack reads context itself; every cross-stack link is a typed
// construct prop, so CDK generates the exports (1.5).
//
// Synth needs no AWS credentials (mechanism 4): `loadConfig` reads the region
// from `-c region=` or the environment and never hardcodes it, the account may
// stay unresolved (SimtjStack then synthesizes a region-only environment), and
// `SimtjStack.availabilityZones` is a `Fn::GetAZs` override so no VPC AZ lookup
// runs. `loadConfig` throws `ConfigError` on any bad context, which propagates
// out of synth as a non-zero exit with a `SIMTJ_CONFIG_*` message that never
// prints the rejected value.
//
// Stacks are added here as their tasks land. Today only the Network_Stack
// exists (task 8.1); the remaining `const <stack> = new …Stack(app, p('…'), …)`
// lines from the design wiring are appended by their own tasks, each passing the
// construct references the earlier stacks expose.

import { App, AspectPriority, Aspects } from 'aws-cdk-lib';

import { withBuiltCodePolicy } from '../lib/built-code-policy.js';
import { loadConfig } from '../lib/config.js';
import { applyNagChecks } from '../lib/aspects/nag.js';
import { logGroupAspectFromConfig } from '../lib/aspects/log-groups.js';
import { TagAspect } from '../lib/aspects/tags.js';
import { AgentsStack } from '../lib/stacks/agents-stack.js';
import { CiAccessStack, CI_ACCESS_STACK_NAME } from '../lib/stacks/ci-access-stack.js';
import { ImagesStack } from '../lib/stacks/images-stack.js';
import { ApiStack } from '../lib/stacks/api-stack.js';
import { AuthStack } from '../lib/stacks/auth-stack.js';
import { CostStack } from '../lib/stacks/cost-stack.js';
import { MetadataStack } from '../lib/stacks/metadata-stack.js';
import { NetworkStack } from '../lib/stacks/network-stack.js';
import { ObservabilityStack } from '../lib/stacks/observability-stack.js';
import { RealtimeStack } from '../lib/stacks/realtime-stack.js';
import { SimulationStack } from '../lib/stacks/simulation-stack.js';
import { StorageStack } from '../lib/stacks/storage-stack.js';
import { WebCertStack } from '../lib/stacks/web-cert-stack.js';
import { WebStack } from '../lib/stacks/web-stack.js';

const app = new App();

// One `loadConfig` call (mechanism 1): reads context + env, validates every key
// in the design table order, lints the permission table, and returns a deeply
// frozen config. A `ConfigError` here fails synth with `SIMTJ_CONFIG_*: <key>`.
// `requireBuiltCode` defaults to true here (placeholders only with
// `-c allowPlaceholderCode=true`), so a `cdk deploy` cannot ship placeholders.
const cfg = loadConfig(withBuiltCodePolicy(app.node), process.env);

/** Per-Environment stack-name helper: `SimTJ-Dev-<Name>` / `SimTJ-Demo-<Name>`. */
const p = (name: string): string => `${cfg.envPrefix}${name}`;

// Stacks, in the design's app-assembly order. Each is a `SimtjStack` subclass
// taking the shared config; later stacks will take construct references from the
// ones above (e.g. the Simulation_Stack takes `network.vpc` and
// `network.taskSecurityGroup`). The binding is named so the stacks added by
// later tasks can pass its construct references as typed props.
// Images_Stack: the three ECR repositories (sumo-runner, planning, evaluation).
// Depends only on config and is deployed first (after layer 0) so images can be
// pushed and their digests read before Simulation and Agents deploy (IS-6). Its
// repositories are RETAIN in every Environment.
const images = new ImagesStack(app, p('Images'), { config: cfg });
const network = new NetworkStack(app, p('Network'), { config: cfg });

// Storage_Stack: the Artifact_Bucket for all bulk data. Later stacks
// (Simulation, Api) take `storage.artifactBucket` as a typed prop and add their
// own scoped IAM from `PERMISSIONS`; this stack grants nothing itself.
const storage = new StorageStack(app, p('Storage'), { config: cfg });

// Metadata_Stack: the authoritative DynamoDB state store (Projects_Table,
// Simulations_Table). Later stacks (Api, Simulation) take `metadata.projectsTable`
// / `metadata.simulationsTable` as typed props and add their own scoped IAM from
// `PERMISSIONS`; this stack grants nothing itself.
const metadata = new MetadataStack(app, p('Metadata'), { config: cfg });

// Cost_Stack: the monthly budget, the Limits_Parameters and the Fallback_Flag.
// The reader roles (Api, Simulation, Realtime) reach their limits through their
// own scoped `ssm:GetParameter` grants from `PERMISSIONS`; later stacks that
// need a parameter ARN take `cost.limits` / `cost.fallbackFlag` as typed props.
const cost = new CostStack(app, p('Cost'), { config: cfg });

// Web_Cert_Stack: the `us-east-1` ACM certificates CloudFront (and the P1
// Cognito custom domain) require (design R-04, requirement 21.5). This is the
// single sanctioned place the literal `us-east-1` appears (tech.md): CloudFront
// accepts a certificate only from that region, while every other stack lives in
// `cfg.region`. `crossRegionReferences: true` lets the Web_Stack and the P1
// Auth_Stack custom domain — both in the deploy region — consume these
// certificates through CDK's cross-region export mechanism. With the account
// possibly unresolved at synth (SimtjStack then yields a region-only env), the
// cross-region references resolve to the `us-east-1`/deploy-region pair without
// any credentialed lookup (R-04). It depends only on `config`, so it is
// constructed here — ahead of the Auth_Stack — because the P1 Auth_Stack custom
// domain (task 18.3) reads `webCert.authCertificate` (defined only when
// `authDomainName` is set) as a cross-region typed prop. The Web_Stack (task
// 18.2) reads `webCert.webCertificate`.
const webCert = new WebCertStack(app, p('WebCert'), {
  config: cfg,
  region: 'us-east-1',
  crossRegionReferences: true,
});

// Auth_Stack: the Cognito identity plane (user pool, managed-login domain, app
// clients, the four Role_Groups and, in `dev`, the E2E_Users_Secret). Later
// stacks take `auth.userPool`, `auth.acceptedClientIds` and `auth.publicClient`
// as typed props (the Api_Stack JWT audience, the Realtime_Stack authorizer).
// SES, the Pre_Token_Trigger and the outputs are added by tasks 12.2 and 12.3.
// The P1 `authCertificate` (task 18.3) is the `us-east-1` Web_Cert_Stack
// certificate for `authDomainName`, defined only when that key is set; it backs
// the Cognito custom `UserPoolDomain`. Because the certificate is a cross-region
// (us-east-1) reference consumed in the deploy-region Auth_Stack,
// `crossRegionReferences: true` is set so CDK generates the cross-region export.
// The Realtime_Stack reads `auth.userPool` and `auth.acceptedClientIds` below.
const auth = new AuthStack(app, p('Auth'), {
  config: cfg,
  crossRegionReferences: true,
  // Spread the optional cert so `exactOptionalPropertyTypes` sees the prop as
  // absent (not `undefined`) when `authDomainName` is unset — the committed
  // default — which keeps the Auth_Stack on its Cognito prefix domain.
  ...(webCert.authCertificate !== undefined ? { authCertificate: webCert.authCertificate } : {}),
});

// Agents_Stack: the two product-agent AgentCore runtimes (planning, evaluation)
// and their ECR image repositories. The Api_Stack will take `agents.runtimes`
// as a typed prop so the AI_Worker_Functions get
// `bedrock-agentcore:InvokeAgentRuntime` on exactly these runtimes. The stack
// hosts the runtime code of two specs (ai-planning-agent, ai-evaluation-agent),
// so it carries no single `ownerSpec` and the TagAspect tags it
// `infrastructure-security` (Requirement 19 criterion 3). It takes no data-store
// prop: the runtime roles hold no S3/DynamoDB action (AGENT_NO_DATA), and the
// API base URL reaches each runtime through an SSM parameter the Api_Stack
// writes, so no stack cycle appears (IS-16). The Api_Stack below reads
// `agents.runtimes` so the AI_Worker_Functions get
// `bedrock-agentcore:InvokeAgentRuntime` on exactly these runtimes (13.9).
const agents = new AgentsStack(app, p('Agents'), {
  config: cfg,
  repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
});
// The repositories are referenced by literal physical name, so CDK adds no
// implicit edge; make the Images-first ordering explicit.
agents.addStackDependency(images);

// Realtime_Stack: the AWS IoT Core authenticated-MQTT-over-WSS plane (the IoT
// custom authorizer and its `ComponentFunction`, the ATS endpoint custom
// resource, and — only in the Environment named by `cfg.iotLoggingOwner` — the
// account-level IoT logging). It owns `realtime-mqtt` runtime code, so it is
// tagged with that `ownerSpec`. It takes `auth.userPool` and
// `auth.acceptedClientIds` (the authorizer validates the connection JWT against
// them, 14.42) and the two Metadata_Stack tables (the authorizer's
// `dynamodb:GetItem` grant, IR-013), and adds its own scoped IAM from
// `PERMISSIONS`. The Web_Stack (task 18) reads `realtime.iotEndpointAddress` for
// the Runtime_Config `iotEndpoint` field and `realtime.authorizerName` for the
// browser WSS connection; the Observability_Stack reads `realtime.functions`.
const realtime = new RealtimeStack(app, p('Realtime'), {
  config: cfg,
  ownerSpec: 'realtime-mqtt',
  userPool: auth.userPool,
  acceptedClientIds: auth.acceptedClientIds,
  projectsTable: metadata.projectsTable,
  simulationsTable: metadata.simulationsTable,
});

// Simulation_Stack: the run-lifecycle compute plane (SUMO ECR repository, the
// ECS cluster, the three ARM64 Fargate jobs and the run lifecycle Lambda
// functions). It takes the Network_Stack VPC + task security group, the
// Storage_Stack bucket, the two Metadata_Stack tables and the Cost_Stack limits
// handle as typed props, and adds its own scoped IAM from `PERMISSIONS`. It owns
// `simulation-lifecycle` runtime code, so it is tagged with that `ownerSpec`.
// The run / NetworkPrep / DemandBuild state machines and the reconciler
// EventBridge rule are built inside the stack (task 14.2). The binding stays
// unused until the Api_Stack (task 17) reads `simulation.runStateMachine` to
// inject the run-machine ARN into `run-create`'s environment. The Api_Stack
// below reads `simulation.functionsById` to wire the three `run-*` routes.
const simulation = new SimulationStack(app, p('Simulation'), {
  config: cfg,
  ownerSpec: 'simulation-lifecycle',
  vpc: network.vpc,
  taskSecurityGroup: network.taskSecurityGroup,
  artifactBucket: storage.artifactBucket,
  projectsTable: metadata.projectsTable,
  simulationsTable: metadata.simulationsTable,
  limits: cost.limits,
  sumoRepository: images.sumoRepository,
  // SR-08 / IR-013: the run functions and the SUMO task publish over the IoT
  // data plane, so the Realtime_Stack (which resolves the endpoint) comes first.
  iotDataEndpoint: realtime.iotEndpointAddress,
});

simulation.addStackDependency(images);
// Api_Stack: the API Gateway v2 HTTP API — the single authenticated front door
// for every request/response operation (Requirement 6/10). Task 17.1 builds the
// shared surface: the `HttpApi` with CORS from `cfg.web.origins`, a Cognito JWT
// authorizer set as the API default (issuer = the Auth_Stack user pool, audience
// = `auth.acceptedClientIds`), and the `$default` stage with access logging and
// the 20 rps / burst 40 throttle. The request/response function integrations
// (17.2), project deletion (17.3), the AI API/worker functions (17.4) and the P1
// custom domain (17.5) attach to this stack in later parts, taking
// `simulation.runStateMachine`, `agents.runtimes`, `storage.artifactBucket`, the
// two Metadata tables and the Cost limits handle as additional typed props — the
// `ApiStackProps` shape already reserves those seams, so no re-plumbing is
// needed. It owns `geospatial-persistence` request code on most routes but hosts
// several specs' functions, so it carries no single `ownerSpec` and the
// TagAspect tags it `infrastructure-security` (Requirement 19 criterion 3).
const api = new ApiStack(app, p('Api'), {
  config: cfg,
  userPool: auth.userPool,
  acceptedClientIds: auth.acceptedClientIds,
  artifactBucket: storage.artifactBucket,
  projectsTable: metadata.projectsTable,
  simulationsTable: metadata.simulationsTable,
  // The three run routes reuse the Simulation_Stack functions (design "Function
  // inventory": `run-*` live on the Simulation_Stack); the Api_Stack only wires
  // their route integrations, it never recreates them.
  runFunctions: {
    runCreate: simulation.functionsById['run-create'].fn,
    runRead: simulation.functionsById['run-read'].fn,
    runCancel: simulation.functionsById['run-cancel'].fn,
  },
  // `area` and `demand-input` start these machines (IR-009, IR-007).
  jobStateMachineArns: {
    networkPrep: simulation.networkPrepStateMachine.stateMachine.stateMachineArn,
    demandBuild: simulation.demandBuildStateMachine.stateMachine.stateMachineArn,
  },
  // The two AgentCore runtimes back the AI_Worker_Functions'
  // `bedrock-agentcore:InvokeAgentRuntime` grants on exactly their own runtime
  // (13.9); each worker's environment carries the runtime ARN/id (17.4).
  agents: agents.runtimes,
});

// Web_Stack: the S3 + CloudFront + OAC static-hosting plane (ADR-011,
// Requirement 21). It consumes the `us-east-1` Web_Cert_Stack certificate as a
// cross-region typed prop (CloudFront accepts a viewer certificate only from
// `us-east-1`), and folds the Auth, Api and Realtime stack outputs into the
// Web_Distribution CSP header and the Runtime_Config `config.json` the SPA reads
// at startup: the Cognito user pool / public-client ids and hosted-UI domain,
// the API base URL, and the IoT ATS endpoint. `crossRegionReferences: true`
// because the certificate lives in `us-east-1` while this stack is in the deploy
// region. `fallbackMode` is the literal `off` in `dev`; in `demo` the stack
// resolves the Fallback_Flag at deploy by its SSM parameter NAME (A-40), so no
// cross-stack export of the Cost_Stack parameter is created. The binding is
// unused today — the Web_Stack is the leaf of the web path — but named so a
// future consumer (and the colocated test) can reach `web.distribution`.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const web = new WebStack(app, p('Web'), {
  config: cfg,
  crossRegionReferences: true,
  webCertificate: webCert.webCertificate,
  userPool: auth.userPool,
  cognitoClientId: auth.publicClient.userPoolClientId,
  cognitoDomainUrl: auth.cognitoDomainUrl,
  apiBaseUrl: api.apiBaseUrl,
  iotEndpointAddress: realtime.iotEndpointAddress,
  artifactBucket: storage.artifactBucket,
  // In `demo` the Fallback_Flag parameter exists; pass its literal name (a fixed
  // `/simtj/<env>/flags/fallbackMode` contract, NOT the construct's token-valued
  // `.parameterName`, which `valueForStringParameter` cannot resolve) so the
  // Web_Stack resolves the value by name at deploy. In `dev` no parameter exists
  // and `fallbackMode` is the literal `off`.
  ...(cost.fallbackFlag !== undefined
    ? { fallbackFlagParameterName: `/simtj/${cfg.env}/flags/fallbackMode` }
    : {}),
});

// Observability_Stack: the alarm plane (design "Observability_Stack";
// Requirements 18.1–18.5, 20.11, 22.9, 14.30). Constructed LAST so every
// resource it alarms on already exists, and given only typed references: the
// three Simulation_Stack state machines, every `ComponentFunction` across the
// Auth, Simulation, Realtime and Api stacks (concatenated for the per-function
// Errors/Throttles alarms), the Api HTTP-API id + `$default` stage name (the
// 5xx MathExpression), the two Metadata tables (their throttle alarms), the
// Auth Pre_Token_Trigger and SES configuration-set name, and the Api
// `project-delete-worker` on-failure queue. The `ComponentFunction` always sets
// an `asyncInvoke` on the delete worker, so its `onFailureQueue` is defined; the
// fallback throw guards the optional type and would surface a wiring regression
// at synth rather than silently dropping the 22.9 alarm. The binding is unused
// (the alarm plane is a leaf), so it carries the same eslint-disable the other
// leaf stacks use.
const projectDeleteOnFailureQueue = api.projectDeleteWorker.onFailureQueue;
if (projectDeleteOnFailureQueue === undefined) {
  throw new Error(
    'project-delete-worker has no on-failure queue; the 22.9 deletion-failure alarm cannot be wired',
  );
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const observability = new ObservabilityStack(app, p('Observability'), {
  config: cfg,
  runStateMachine: simulation.runStateMachine.stateMachine,
  networkPrepStateMachine: simulation.networkPrepStateMachine.stateMachine,
  demandBuildStateMachine: simulation.demandBuildStateMachine.stateMachine,
  functions: [...auth.functions, ...simulation.functions, ...realtime.functions, ...api.functions],
  httpApiId: api.httpApi.apiId,
  apiStageName: api.defaultStage.stageName,
  projectsTable: metadata.projectsTable,
  simulationsTable: metadata.simulationsTable,
  preTokenTrigger: auth.preTokenTrigger,
  helperFunction: api.functionsById['helper'],
  sesConfigurationSetName: auth.configurationSetName,
  projectDeleteOnFailureQueue,
});

// CI_Access_Stack: the account-scoped GitHub OIDC provider and the three CI
// roles the deploy / diff workflows assume (Requirement 16). Unlike every other
// stack it is NOT per-Environment — it is constructed ONCE, with the literal
// name `SimTJ-Shared-CiAccess` (design "once per account"), never through the
// `p()` helper. It is gated on `cfg.githubRepo`: the trust policies are
// meaningless without a `<owner>/<repo>` subject, so when the key is unconfigured
// (`undefined`) no CI_Access_Stack is created and synth stays clean. The
// committed `cdk.json` sets `githubRepo`, so the committed `dev`/`demo` synth
// always exercises the full path and both cases synth byte-stable. `loadConfig`
// has already rejected a malformed value with `SIMTJ_CONFIG_INVALID: githubRepo`,
// so a defined `cfg.githubRepo` here is a validated slug, passed as the required
// `githubRepo` prop.
const ciAccess =
  cfg.githubRepo !== undefined
    ? new CiAccessStack(app, CI_ACCESS_STACK_NAME, {
        config: cfg,
        githubRepo: cfg.githubRepo,
        githubOwnerId: cfg.githubOwnerId as number,
        githubRepoId: cfg.githubRepoId as number,
      })
    : undefined;

// The three shared aspects, applied to every stack (design "Aspects applied in
// bin/app.ts"):
//   - TagAspect: `simtj:env` = cfg.env, `simtj:stack`, `simtj:owner-spec`.
//   - LogGroupAspect: an explicit, retention-bounded JSON log group for every
//     framework Lambda that lacks one.
//   - AwsSolutionsChecks (cdk-nag): fails synth on any unsuppressed finding.
Aspects.of(app).add(new TagAspect({ env: cfg.env }));
Aspects.of(app).add(logGroupAspectFromConfig(cfg));
applyNagChecks(app);

// The account-scoped CI_Access_Stack must carry `simtj:env = shared`, not the
// per-Environment `cfg.env` the app-wide TagAspect above stamps on every stack
// (design "Standard tags"). Override it with a stack-scoped `shared` TagAspect
// applied to exactly this stack at `AspectPriority.READONLY` (1000) — a higher
// priority than the app-wide aspect's default (500) — so it runs AFTER and its
// `simtj:env` write wins. Both aspects write directly to each node's TagManager
// at the same tag priority (100), so the later-executed aspect overwrites the
// tag; the explicit higher aspect priority makes that ordering deterministic
// rather than relying on insertion order. `simtj:stack` and `simtj:owner-spec`
// are re-stamped to the same values, so only `simtj:env` changes.
if (ciAccess !== undefined) {
  Aspects.of(ciAccess).add(new TagAspect({ env: 'shared' }), {
    priority: AspectPriority.READONLY,
  });
}

app.synth();
