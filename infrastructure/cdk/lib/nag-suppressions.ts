// `lib/nag-suppressions.ts` — the typed, reason-carrying cdk-nag suppression
// registry.
//
// Requirement 3 criterion 11: synth runs the `AwsSolutionsChecks` rule pack and
// must report zero *unsuppressed* errors, and every suppression carries the rule
// ID and a written reason. This module is the single place those suppressions
// live, so a reviewer sees the complete list — nothing is suppressed inline at a
// construct, out of sight.
//
// `NagAspect` (`lib/aspects/nag.ts`) applies `AwsSolutionsChecks` and then this
// registry's stack-level suppressions through `applyNagSuppressions`. A
// construct-scoped suppression (needed when a rule must stay active elsewhere in
// the same stack) is expressed as a path-scoped entry and applied by the same
// function.
//
// Task 23.2 FINALIZES this registry and writes `test/nag.test.ts`: it adds the
// per-construct suppressions each real stack needs once the stacks exist, and it
// asserts the whole app synthesizes with zero unsuppressed `AwsSolutions`
// errors. This file provides the structure and the initial, known suppressions
// the design names now (the CloudFront A-11 trio), and stays extensible. It does
// not duplicate 23.2's test.

import type { Stack } from 'aws-cdk-lib';
import {
  NagSuppressions,
  type NagPackSuppression,
  type NagPackSuppressionAppliesTo,
} from 'cdk-nag';

/**
 * One cdk-nag suppression with its rule ID and a written reason. `appliesTo`
 * narrows a suppression to specific findings of a rule (for example a single
 * IAM action), exactly as cdk-nag's `NagPackSuppression` allows; omitting it
 * suppresses every finding of `id` in scope.
 */
export interface NagSuppression {
  /** The cdk-nag rule ID, e.g. `AwsSolutions-CFR1`. */
  readonly id: string;
  /** Why the rule is suppressed. cdk-nag requires at least 10 characters. */
  readonly reason: string;
  /**
   * Optional granular targets (resource ARNs, IAM actions, …). When present,
   * only these findings of `id` are suppressed; other findings still fail synth.
   * An entry is an exact finding string or cdk-nag's `{ regex: '/.../' }` form.
   */
  readonly appliesTo?: readonly NagPackSuppressionAppliesTo[];
}

/**
 * A suppression scoped to a construct path within a stack. `path` is the
 * construct-tree path *relative to the stack*, i.e. without the Environment
 * prefix (for example `Web_Distribution/Resource`), so one entry covers both
 * `SimTJ-Dev-<Name>` and `SimTJ-Demo-<Name>`; `applyNagSuppressions` prepends
 * the stack name before handing it to cdk-nag, which matches the full path. An
 * already-absolute path (beginning with the stack name) is accepted verbatim.
 * Path-scoped entries keep a rule active everywhere else in the stack while
 * suppressing it for exactly the resource that legitimately trips it.
 */
export interface PathScopedSuppression extends NagSuppression {
  /** The construct-tree path the suppression applies to. */
  readonly path: string;
  /** Apply the suppression to the construct's children too (default `false`). */
  readonly applyToChildren?: boolean;
}

/**
 * The suppression set for one stack: entries applied at the stack level (every
 * matching finding anywhere in the stack) and entries applied to a specific
 * construct path. A stack with no suppressions simply omits its key.
 */
export interface StackSuppressionSet {
  /** Suppressions applied across the whole stack. */
  readonly stack?: readonly NagSuppression[];
  /** Suppressions applied to specific construct paths within the stack. */
  readonly paths?: readonly PathScopedSuppression[];
}

/**
 * The CloudFront suppressions every Web_Distribution needs (A-11). The MVP web
 * distribution deliberately omits the three controls cdk-nag's `AwsSolutions`
 * pack flags, and each omission is a conscious, documented decision rather than
 * an oversight — so they are suppressed here with a reason, not silenced inline.
 *
 * - `CFR1` (geo restrictions): the planning tool serves a global, allowlisted
 *   tester set; there is no lawful-access reason to restrict by country, and a
 *   geo block would wrongly exclude a tester travelling abroad.
 * - `CFR2` (AWS WAF): access is already gated by Cognito behind the SPA and by
 *   the private, OAC-only S3 origin; a WAF web ACL adds cost without a threat it
 *   mitigates for a static, authenticated-app bucket in the MVP (P1 revisit).
 * - `CFR3` (access logging): CloudFront standard access logs are not enabled in
 *   the MVP; request-level observability comes from the API access log and
 *   application logs, and enabling distribution logging is a P1 cost/benefit
 *   decision tracked in the runbook.
 */
export const WEB_DISTRIBUTION_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-CFR1',
    reason:
      'No CloudFront geo restriction: the tool serves a globally distributed, Cognito-allowlisted tester set, so a country block would wrongly exclude legitimate testers and adds no security for an authenticated SPA (A-11, P1 revisit).',
  },
  {
    id: 'AwsSolutions-CFR2',
    reason:
      'No AWS WAF on the distribution: the S3 origin is private (OAC only) and the app is gated by Cognito; a web ACL adds cost without mitigating a threat to a static authenticated-app bucket in the MVP (A-11, P1 revisit).',
  },
  {
    id: 'AwsSolutions-CFR3',
    reason:
      'CloudFront standard access logging is off in the MVP; request observability comes from the API Gateway access log and application logs, and distribution logging is a P1 cost/benefit decision tracked in the SES/web runbook (A-11).',
  },
] as const;

/**
 * The path-scoped Web_Stack suppressions (Requirement 21). They cover the
 * Web_Bucket's deliberate S3-server-access-logging omission and CDK's
 * framework-owned `BucketDeployment` handler. Each is scoped to exactly its
 * construct path so the rule stays active everywhere else in the stack.
 *
 * - `S1` on `WebBucket/Resource`: the Web_Bucket omits S3 *server access
 *   logging*, exactly as the Artifact_Bucket does (Requirement 21 control set).
 *   The bucket is private (Block Public Access all on, OAC-only read by exactly
 *   this distribution, TLS-only, SSE-S3) and holds only the redeployable SPA
 *   artifacts; access is CloudFront's OAC request alone, so a separate logging
 *   bucket adds storage cost and its own S1/lifecycle surface without a threat it
 *   mitigates for the MVP. Distribution-level request observability is the same
 *   P1 cost/benefit decision tracked in the runbook (A-11, 21.2).
 *
 * Both Web_Stack deployments (Assets, Shell) are served by the one shared CDK
 * `BucketDeployment` handler custom resource (`Custom::CDKBucketDeployment…`), a
 * framework-owned Lambda and role nobody authors. It trips three `AwsSolutions`
 * findings, each scoped to exactly that framework resource:
 *
 * - `L1` (latest runtime): CDK pins the `BucketDeployment` handler to the Python
 *   runtime its bundled asset was built against, which is older than the newest
 *   minor cdk-nag's pack treats as "latest". We do not author this function and
 *   cannot repin it without forking the asset; the runtime moves with the CDK
 *   version (tracked in tech.md), so the finding is a framework-version artifact,
 *   not a deliberate stale runtime of ours.
 * - `IAM4` (AWS-managed policy): CDK gives the handler's role
 *   `AWSLambdaBasicExecutionRole` for its own CloudWatch Logs access. The role is
 *   framework-owned and that managed policy only grants the standard Lambda
 *   log-write actions on the function's own log group. `appliesTo` pins the
 *   suppression to that one managed policy.
 * - `IAM5` (wildcard resource): the handler's inline policy reads the CDK asset
 *   bucket, writes the Web_Bucket and creates the CloudFront invalidation the
 *   Shell deployment requests. Its wildcards are the asset/destination object-key
 *   wildcards under exactly those two buckets and the `cloudfront:CreateInvalida
 *   tion` action (which AWS defines with no resource ARN) — framework-generated
 *   and not a cross-resource star; the Web_Bucket read/write is the very grant a
 *   deployment needs to put the SPA objects.
 *
 * The path carries the stable CDK logical-id hash of the shared handler; it is
 * identical across `dev` and `demo` (asserted by the whole-app synth), so one
 * relative entry covers both Environments.
 */
export const WEB_STACK_PATH_SUPPRESSIONS: readonly PathScopedSuppression[] = [
  {
    path: 'WebBucket/Resource',
    id: 'AwsSolutions-S1',
    reason:
      'Web_Bucket omits S3 server access logging in the MVP: the bucket is private (BPA all, OAC-only read by exactly this distribution, TLS-only, SSE-S3) and holds only redeployable SPA artifacts, so a logging bucket adds cost without a mitigated threat; request observability is the P1 decision tracked in the SES/web runbook (A-11, 21.2).',
  },
  {
    path: 'Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C/Resource',
    id: 'AwsSolutions-L1',
    reason:
      "CDK framework-owned BucketDeployment handler (21.15–21.17): CDK pins its Python runtime to the bundled asset's build, which is older than the newest minor cdk-nag treats as latest. We do not author this function and cannot repin it without forking the asset; the runtime moves with the CDK version tracked in tech.md, so this is a framework-version artifact, not a deliberate stale runtime.",
  },
  {
    path: 'Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C/ServiceRole/Resource',
    id: 'AwsSolutions-IAM4',
    reason:
      'CDK framework-owned BucketDeployment handler role (21.15–21.17). AWSLambdaBasicExecutionRole grants only standard Lambda log writes to the handler function on its own log group; the S3 read/write and CloudFront invalidation permissions are scoped on the handler policy, not this managed policy.',
    appliesTo: [
      'Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole',
    ],
  },
  {
    path: 'Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C/ServiceRole/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'CDK framework-owned BucketDeployment handler policy (21.15–21.17): object-key wildcards under exactly the CDK asset bucket (read) and the Web_Bucket (write) — the grant a deployment needs to put the SPA objects — plus cloudfront:CreateInvalidation, which AWS defines with no resource ARN. All framework-generated; none is a cross-resource star or a service wildcard.',
  },
] as const;

/**
 * The Artifact_Bucket suppression (Requirement 2). The Storage_Stack's bucket
 * implements every control Requirement 2 names — Block Public Access, ownership
 * enforced, SSE-S3, TLS-only, the stale-presign deny, versioning and lifecycle —
 * but deliberately does not enable S3 *server access logging*, which cdk-nag's
 * `AwsSolutions-S1` flags.
 *
 * - `S1` (server access logging): the Requirement 2 control set omits it on
 *   purpose. Access to the bucket is only ever through the app's own
 *   least-privilege Lambda roles and short-lived presigned URLs (capped at 15
 *   minutes by `DenyStalePresignedUrls`); request-level observability comes from
 *   the API access log and application logs. A separate logging bucket adds
 *   storage cost and its own S1/lifecycle surface without a threat it mitigates
 *   for the MVP; enabling it is a P1 decision tracked in the runbook.
 */
export const ARTIFACT_BUCKET_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-S1',
    reason:
      'Artifact_Bucket omits S3 server access logging in the MVP: access is only through least-privilege Lambda roles and ≤15-minute presigned URLs, request observability comes from the API access log and application logs, and a logging bucket adds cost without a mitigated threat (Requirement 2 control set, P1 revisit).',
  },
] as const;

/**
 * The Auth_Stack suppressions (Requirement 14, decision D-03). The user pool and
 * the E2E_Users_Secret implement a deliberately narrow identity model that trips
 * three `AwsSolutions` rules, each a conscious design decision rather than a gap:
 *
 * - `COG8` (Plus feature plan): the user pool runs on the Essentials plan by
 *   requirement 14.1. The Plus-tier advanced-security features (compromised-
 *   credential and adaptive-auth detection) assume a password-based sign-in
 *   surface; SimTJ sign-in is passwordless email one-time code (D-03), so the
 *   extra per-MAU Plus cost buys little for the MVP. Revisit is P1.
 * - `COG2` (require MFA): MFA is `OFF` on purpose. Cognito cannot require MFA
 *   while email one-time code is an allowed first authentication factor
 *   (requirement 14.3, A-26); the email OTP first factor is itself the
 *   possession-based control. Suppressed so the deliberate choice is documented,
 *   not silently warned.
 * - `SMG4` (automatic secret rotation): the E2E_Users_Secret holds the dev-only
 *   E2E test-user credentials. It is written out-of-band by the Auth_Secrets_
 *   Script (task 25.7) and read by no Component_Role (NO_E2E_SECRET_READ, 14.42);
 *   automatic rotation would fight the manual, human-controlled workflow and
 *   there is no database or service behind it to rotate against.
 *
 * The `IAM4` finding on the SES sending-authorization custom resource is
 * path-scoped below (`AUTH_STACK_PATH_SUPPRESSIONS`), not here, because it is a
 * property of one CDK-synthesized provider role rather than the stack at large.
 */
export const AUTH_STACK_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-COG8',
    reason:
      'User pool runs on the Essentials plan by requirement 14.1; SimTJ sign-in is passwordless email one-time code (D-03), so the Plus-tier password-oriented advanced-security features add per-MAU cost without a matching threat for the MVP (P1 revisit).',
  },
  {
    id: 'AwsSolutions-COG2',
    reason:
      'MFA is OFF by design (requirement 14.3, A-26): Cognito cannot require MFA while email one-time code is an allowed first authentication factor, and the email OTP first factor is itself the possession-based control.',
  },
  {
    id: 'AwsSolutions-SMG4',
    reason:
      'E2E_Users_Secret (dev only) holds E2E test-user credentials written out-of-band by set-auth-secrets.sh and read by no role (14.42); there is no backing service to rotate against, so automatic rotation does not apply.',
  },
] as const;

/**
 * The path-scoped Auth_Stack suppression for the SES sending-authorization
 * custom resource (task 12.2, Requirements 14.23, 14.50). `SesIdentityPolicy`
 * drives SESv2 `CreateEmailIdentityPolicy` / `Update` / `Delete` through an
 * `AwsCustomResource`, whose SDK-call provider Lambda CDK synthesizes as the
 * shared `AWS679f53fac002430cb0da5b7982bd2287` singleton. CDK gives that
 * framework provider role the AWS-managed `AWSLambdaBasicExecutionRole` for its
 * CloudWatch Logs access, which trips `AwsSolutions-IAM4`.
 *
 * - `IAM4` (AWS-managed policy): scoped to exactly the `AWSLambdaBasicExecution
 *   Role` managed policy on the CDK custom-resource provider role. The role is
 *   framework-owned (we do not author it) and that managed policy only grants
 *   the standard Lambda log-write actions on the function's own log group; the
 *   SES *send-authorization* permissions are scoped separately on the custom
 *   resource's own policy (the three SESv2 identity-policy actions on the
 *   identity ARN, never `ses:Send*` — NO_SES_SEND, 14.33). `appliesTo` pins the
 *   suppression to this one managed policy, so any other IAM4 finding in the
 *   Auth_Stack still fails synth.
 */
export const AUTH_STACK_PATH_SUPPRESSIONS: readonly PathScopedSuppression[] = [
  {
    path: 'AWS679f53fac002430cb0da5b7982bd2287/ServiceRole/Resource',
    id: 'AwsSolutions-IAM4',
    reason:
      'CDK framework-owned AwsCustomResource provider role for the SES sending-authorization custom resource (SesIdentityPolicy, 14.23/14.50). AWSLambdaBasicExecutionRole grants only standard Lambda log writes to the provider function; the SES identity-policy actions are scoped on the custom resource itself and never include ses:Send* (NO_SES_SEND, 14.33).',
    appliesTo: [
      'Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole',
    ],
  },
  {
    // The Pre_Token_Trigger Component_Role's only statement is the own-log-group
    // write every `ComponentFunction` adds: `logs:CreateLogStream` and
    // `logs:PutLogEvents` on `<its own log group>:*`, where the `:*` is the log
    // *stream* wildcard under one specific group, not a cross-resource wildcard.
    // cdk-nag's `AwsSolutions-IAM5` flags that trailing `:*`. The path scopes the
    // suppression to exactly this role's policy, so IAM5 still fails synth
    // anywhere else in the Auth_Stack. The pre-token role holds no other action
    // (20.8, PRETOKEN_LOGS_ONLY), so the own-log wildcard is the sole finding.
    path: 'PreTokenTrigger/Role/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'Pre_Token_Trigger role own-log-group write only: logs:CreateLogStream / logs:PutLogEvents on its own log group streams (<group>:*), the standard ComponentFunction own-log statement. The :* is a log-stream wildcard under one group, not a cross-resource wildcard, and the role has no other action (20.8, PRETOKEN_LOGS_ONLY).',
  },
  {
    // P1 custom domain (18.3, Requirement 21.25): the Route 53 alias record for
    // `authDomainName` targets the custom `UserPoolDomain`'s CloudFront endpoint,
    // which CDK resolves at deploy through a framework-owned `AwsCustomResource`
    // (`Custom::UserPoolCloudFrontDomainName`). That SDK-call custom resource runs
    // a single `cognito-idp:DescribeUserPoolDomain`, an action AWS defines with no
    // resource ARN, so CDK renders its inline policy as `Resource::*`. The `*` is
    // that sanctioned unscoped read action, not a cross-resource grant; the custom
    // resource holds no other action and no data permission. Path- and
    // `appliesTo`-scoped to exactly this one finding, so any other IAM5 finding in
    // the Auth_Stack still fails synth. Only present when `authDomainName` is set.
    path: 'UserPool/Domain/CloudFrontDomainName/CustomResourcePolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'P1 custom-domain alias target (18.3, 21.25): the framework-owned Custom::UserPoolCloudFrontDomainName AwsCustomResource runs one cognito-idp:DescribeUserPoolDomain call to resolve the Cognito custom domain CloudFront endpoint for the Route 53 alias. AWS defines DescribeUserPoolDomain with no resource ARN, so CDK renders Resource::*; it is the sanctioned unscoped read, not a cross-resource wildcard, and the resource holds no other or data action.',
    appliesTo: ['Resource::*'],
  },
  // SesVerificationWaiter (only synthesized on the SES DOMAIN_CREATE path with a
  // known `sesHostedZoneId`, IS-3). Every role is authored in
  // `ses-verification-waiter.ts` with an inline log-write statement instead of
  // `AWSLambdaBasicExecutionRole`, so there is no IAM4 finding. The remaining
  // findings are listed by exact path; each `appliesTo` regex matches only the
  // one wildcard shape named in its reason.
  {
    path: 'SesVerificationWaiter/OnEventRole/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'SesVerificationWaiter OnEvent handler role: logs:CreateLogStream / logs:PutLogEvents on its own explicit log group, expressed as <log group ARN>:* (the log-stream wildcard under one group). No other action on the role.',
    appliesTo: [
      { regex: '/^Resource::<SesVerificationWaiterOnEventLogGroup[0-9A-F]{8}\\.Arn>:\\*$/' },
    ],
  },
  {
    path: 'SesVerificationWaiter/IsCompleteRole/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'SesVerificationWaiter IsComplete handler role: logs:CreateLogStream / logs:PutLogEvents on its own explicit log group, expressed as <log group ARN>:* (the log-stream wildcard under one group). Its only other statement is ses:GetEmailIdentity on the identity ARN, which is not a wildcard.',
    appliesTo: [
      { regex: '/^Resource::<SesVerificationWaiterIsCompleteLogGroup[0-9A-F]{8}\\.Arn>:\\*$/' },
    ],
  },
  {
    path: 'SesVerificationWaiter/FrameworkOnEventRole/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'Provider framework onEvent role (aws-cdk-lib custom-resources Provider): (1) logs write on the waiter framework log group as <log group ARN>:*, the log-stream wildcard under one group; (2) lambda:InvokeFunction on the waiter OnEvent and IsComplete functions, which the framework renders as <function ARN>:* to cover function versions and aliases. Both resources are fixed by the construct; no other wildcard.',
    appliesTo: [
      { regex: '/^Resource::<SesVerificationWaiterFrameworkLogGroup[0-9A-F]{8}\\.Arn>:\\*$/' },
      { regex: '/^Resource::<SesVerificationWaiter(OnEvent|IsComplete)[0-9A-F]{8}\\.Arn>:\\*$/' },
    ],
  },
  {
    path: 'SesVerificationWaiter/FrameworkCompleteAndTimeoutRole/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'Provider framework isComplete/onTimeout role (aws-cdk-lib custom-resources Provider): (1) logs write on the waiter framework log group as <log group ARN>:*, the log-stream wildcard under one group; (2) lambda:InvokeFunction on the waiter OnEvent and IsComplete functions, which the framework renders as <function ARN>:* to cover function versions and aliases. Both resources are fixed by the construct; no other wildcard.',
    appliesTo: [
      { regex: '/^Resource::<SesVerificationWaiterFrameworkLogGroup[0-9A-F]{8}\\.Arn>:\\*$/' },
      { regex: '/^Resource::<SesVerificationWaiter(OnEvent|IsComplete)[0-9A-F]{8}\\.Arn>:\\*$/' },
    ],
  },
  {
    path: 'SesVerificationWaiter/Provider/waiter-state-machine/Role/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'Provider framework waiter state machine role (aws-cdk-lib, not authored here): (1) lambda:InvokeFunction on the framework isComplete and onTimeout functions as <function ARN>:*, covering versions and aliases; (2) the CloudWatch Logs delivery actions Step Functions requires for state machine logging, which AWS defines without resource-level scoping, so CDK renders Resource::*.',
    appliesTo: [
      'Resource::*',
      {
        regex:
          '/^Resource::<SesVerificationWaiterProviderframework(isComplete|onTimeout)[0-9A-F]{8}\\.Arn>:\\*$/',
      },
    ],
  },
  {
    path: 'SesVerificationWaiter/Provider/waiter-state-machine/Resource',
    id: 'AwsSolutions-SF2',
    reason:
      'The waiter state machine is created inside the aws-cdk-lib custom-resources Provider, which exposes no tracing option. It only loops isComplete with a wait and has no downstream call graph for X-Ray to trace. Execution logging (SF1) is enabled instead.',
  },
] as const;

/**
 * The suppression registry, keyed by the suffix of the stack name after the
 * Environment prefix (`Web`, `Api`, …) so one entry covers both `SimTJ-Dev-Web`
 * and `SimTJ-Demo-Web`. `bin/app.ts` builds stack names as `${envPrefix}${name}`
 * and the shared `CiAccess` stack is keyed `CiAccess`.
 *
 * Only the suppressions the design names today appear here. Task 23.2 extends
 * this map with the per-construct suppressions each stack turns out to need once
 * synthesized; the shape above is built so those are additive.
 */
/**
 * The Agents_Stack path-scoped suppressions (Requirement 13, task 13.1). The
 * runtime log-group retention is set by a `PutRetentionPolicy` `AwsCustomResource`,
 * whose SDK-call provider Lambda CDK synthesizes as the shared
 * `AWS679f53fac002430cb0da5b7982bd2287` singleton. Two `AwsSolutions` findings on
 * that framework-owned role are deliberate, each scoped to exactly the provider
 * role so the rule stays active everywhere else in the stack:
 *
 * - `IAM4` (AWS-managed policy): CDK gives the framework provider role
 *   `AWSLambdaBasicExecutionRole` for its own CloudWatch Logs access. The role is
 *   framework-owned (we do not author it) and that managed policy grants only the
 *   standard Lambda log-write actions on the provider function's own log group.
 *   `appliesTo` pins the suppression to that one managed policy.
 * - `IAM5` (wildcard resource): the custom resource's own inline policy grants
 *   `logs:PutRetentionPolicy` on exactly the one runtime log group, expressed as
 *   `<group-arn>:*` and `<group-arn>` — the `:*` is the log-stream wildcard under
 *   one specific group, not a cross-resource wildcard, and the action never
 *   touches S3 or DynamoDB (AGENT_NO_DATA is about the runtime *roles*; this is
 *   the retention provider).
 *
 * The two AgentCore runtime *execution* roles themselves need no suppression:
 * they are rendered from `PERMISSIONS` with fully-scoped ARNs (Bedrock model
 * list, own ECR repository, own SSM parameter) and the own-log-group policy is a
 * separate, log-group-scoped statement.
 */
export const AGENTS_STACK_PATH_SUPPRESSIONS: readonly PathScopedSuppression[] = [
  {
    path: 'AWS679f53fac002430cb0da5b7982bd2287/ServiceRole/Resource',
    id: 'AwsSolutions-IAM4',
    reason:
      'CDK framework-owned AwsCustomResource provider role for the runtime log-group retention (PutRetentionPolicy, 5.12). AWSLambdaBasicExecutionRole grants only standard Lambda log writes to the provider function; the custom resource itself holds only logs:PutRetentionPolicy scoped to the one runtime log group.',
    appliesTo: [
      'Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole',
    ],
  },
] as const;

/**
 * The stack-level Agents_Stack suppression for the runtime log-retention custom
 * resources. Each agent's `CustomResourcePolicy` grants `logs:PutRetentionPolicy`
 * on exactly its own runtime log group, expressed as `<group-arn>:*` — the `:*`
 * is the log-stream wildcard under one specific group, not a cross-resource
 * wildcard. `appliesTo` pins the suppression to those two exact resource
 * findings, so any other IAM5 finding in the Agents_Stack still fails synth. The
 * token placeholders (`<PlanningRuntime.AgentRuntimeId>` etc.) are the forms
 * cdk-nag renders for the unresolved runtime-id tokens in the ARN.
 */
export const AGENTS_STACK_IAM5_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-IAM5',
    reason:
      'ecr:GetAuthorizationToken on both runtime execution roles: ECR defines no resource for the registry authorization token, so Resource "*" is the only form AWS supports (sanctioned in iam-exceptions.ts). AgentCore requires it, with the repository-scoped BatchGetImage and GetDownloadUrlForLayer, to validate the container image at runtime creation. appliesTo pins this to Resource::* only.',
    appliesTo: ['Resource::*'],
  },
  {
    id: 'AwsSolutions-IAM5',
    reason:
      'Runtime log-retention custom resources: logs:PutRetentionPolicy scoped to exactly one AgentCore runtime log group each (<group-arn>:* is the log-stream wildcard under a single group, not a cross-resource wildcard). Neither provider touches S3 or DynamoDB (13.1, 13.4).',
    appliesTo: [
      // cdk-nag `{ regex: '/.../' }` form: any region segment, but the account,
      // the log-group path and the runtime-id token stay pinned (anchored). The
      // account renders as `<AWS::AccountId>` when unresolved (credential-free
      // synth) and as the literal 12-digit id when the CLI resolves it (CI/OIDC
      // or an operator session), so both forms are accepted.
      {
        regex:
          '/^Resource::arn:<AWS::Partition>:logs:[a-z0-9-]+:(?:<AWS::AccountId>|[0-9]{12}):log-group:\\/aws\\/bedrock-agentcore\\/runtimes\\/<PlanningRuntime\\.AgentRuntimeId>-DEFAULT:\\*$/',
      },
      {
        regex:
          '/^Resource::arn:<AWS::Partition>:logs:[a-z0-9-]+:(?:<AWS::AccountId>|[0-9]{12}):log-group:\\/aws\\/bedrock-agentcore\\/runtimes\\/<EvaluationRuntime\\.AgentRuntimeId>-DEFAULT:\\*$/',
      },
    ],
  },
] as const;

/**
 * The Simulation_Stack suppressions (Requirement 11 run lifecycle, Requirements
 * 4/5 compute, task 14.1). The run-lifecycle compute plane trips two
 * `AwsSolutions` rules, each a deliberate design decision rather than a gap.
 *
 * - `ECS4` (CloudWatch Container Insights): the `SimTJ-<Env>-Sim` cluster runs
 *   only short-lived, one-off SUMO / network-prep / demand-build jobs driven by
 *   Step Functions (one task per run), not long-running services. Container
 *   Insights bills per observed resource and targets steady-state microservice
 *   fleets; for ephemeral batch tasks whose lifecycle, timing and outcome are
 *   already recorded on the run record and the state-machine execution history,
 *   it adds cost without an operational signal the MVP needs (P1 revisit).
 *
 * - `IAM5` (wildcard resource): every wildcard on a Simulation role is an
 *   instance wildcard that is itself the least-privilege scope — it names a
 *   class of objects under one Environment, never a cross-resource star. Each is
 *   rendered from `PERMISSIONS` through `toPolicyStatements` and reviewed there:
 *     - S3 object-key patterns (run inputs, run outputs, scenario versions,
 *       network revisions, demand, zone-sets, demand-builds) are the
 *       per-project / per-run key prefixes of `S3_PATTERNS` (2.11, 3.4); the
 *       Artifact_Bucket itself is a single resource and the keys scope access
 *       down to the owning project.
 *     - IoT run topics and the runner client-id prefix are the per-run publish
 *       topics and runner client ids of this Environment only (3.4, 12.3).
 *     - The ECS task reference is the task-id wildcard under exactly this
 *       Environment cluster — a run's task id is only known at RunTask time
 *       (3.6) — and the states execution reference is the per-run execution
 *       name under exactly the run machine.
 *     - The SSM limits path is `run-create` reading the whole Limits_Parameter
 *       set of its Environment (5.5).
 *     - The function log-group findings are the own-log-group write every
 *       `ComponentFunction` adds (`logs:CreateLogStream` / `logs:PutLogEvents`
 *       on its own group's streams); the stream suffix is a log-stream wildcard
 *       under one group, not a cross-resource wildcard.
 *   None of these is a service wildcard or a star resource; the permission
 *   linter (`NO_STAR_RESOURCE`, `NO_SERVICE_WILDCARD`, 22.3/22.4) already rejects
 *   those in `loadConfig`, so the only IAM5 findings left are the intended
 *   instance scopes. Suppressed at the stack level with this reason so the
 *   deliberate scoping is documented in one place; any genuinely new wildcard
 *   added to a Simulation role would still surface here for review.
 */
export const SIMULATION_STACK_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-ECS2',
    reason:
      'The three task definitions set plain container environment variables (SR-07): resource names (artifact bucket, table names), the Environment name, the Limits_Parameter path prefix and the IoT data endpoint. None is a secret (10.5): no token, credential or key is ever placed in a task definition, and the per-run values (run id, correlation id, manifest key) are injected per execution by the state machine, not baked in. Moving non-secret names into SSM secrets would add an IAM read per task and an extra failure mode on the run path without protecting anything. Any real secret would still need Secrets Manager.',
  },
  {
    id: 'AwsSolutions-ECS4',
    reason:
      'SimTJ-<Env>-Sim runs only short-lived, Step-Functions-driven SUMO / network-prep / demand-build tasks (one task per run), not steady-state services; Container Insights bills per resource and adds no signal the MVP needs beyond the run record and execution history (11.6, P1 revisit).',
  },
  {
    // The three JobStateMachines log at ERROR, not ALL, by requirement 11.10
    // (design "Logging ERROR, includeExecutionData: false"). ALL-event logging
    // would also capture full execution data — the very thing 11.10 turns off to
    // keep run inputs, keys and correlation IDs out of the vended log — so the
    // deliberate choice is a safer default than the rule's blanket ALL. Scoped
    // to SF1 and documented here; a machine that silently dropped logging
    // entirely would still surface as an SF1 finding elsewhere.
    id: 'AwsSolutions-SF1',
    reason:
      'The run / NetworkPrep / DemandBuild machines log at ERROR with includeExecutionData false by requirement 11.10, not ALL: ALL-event logging would re-capture the execution data 11.10 deliberately excludes (run inputs, keys, correlation IDs) from the vended log group. Troubleshooting uses the ERROR log plus the state-machine execution history (11.10).',
  },
  {
    // X-Ray tracing on the machines is gated on config.observability.tracing
    // (18.7), which is off by default in dev and demo and on only when an
    // operator opts in. JobStateMachine already wires tracingEnabled and the
    // sanctioned X-Ray role actions to that flag, so the control is satisfiable
    // on demand rather than absent; SF2 flags the default-off state.
    id: 'AwsSolutions-SF2',
    reason:
      'State-machine X-Ray tracing is driven by config.observability.tracing (18.7): JobStateMachine sets tracingEnabled and the sanctioned X-Ray role actions from that flag, which is off by default in dev/demo and enabled by an operator when end-to-end tracing is wanted. Tracing is opt-in, not absent (18.7).',
  },
  {
    // The run-reconciler target's dead-letter queue is itself an SQS queue, so
    // AwsSolutions-SQS3 flags it for not having its own DLQ. A DLQ needs no DLQ:
    // it is the terminal sink for events the reconciler Lambda could not accept,
    // and chaining another DLQ behind it only moves the terminal one hop.
    id: 'AwsSolutions-SQS3',
    reason:
      'RunReconcilerDlq is the dead-letter queue for the RunStatusChange rule target; a DLQ is itself the terminal sink for undeliverable events and does not need a further DLQ behind it. It is SSE-encrypted and TLS-only with 14-day retention.',
  },
  {
    id: 'AwsSolutions-IAM5',
    reason:
      'Every wildcard on a Simulation role is an instance wildcard that is itself the least-privilege scope, rendered and reviewed in PERMISSIONS: S3 per-project/per-run object-key prefixes from S3_PATTERNS (2.11, 3.4), IoT per-run topics and runner client ids of this Environment (3.4, 12.3), the ECS task-id wildcard under this Environment cluster and the per-run states execution wildcard under the run machine (3.6), the SSM limits path (5.5), and the ComponentFunction own-log-group stream wildcard. None is a service wildcard or a * resource (NO_STAR_RESOURCE / NO_SERVICE_WILDCARD reject those in loadConfig, 22.3/22.4).',
  },
] as const;

/**
 * The Realtime_Stack suppressions (Requirement 12 IoT MQTT-over-WSS, task 15.1).
 * The realtime plane trips four `AwsSolutions` findings, each a deliberate,
 * scoped design decision rather than a gap; each is path- or target-scoped so the
 * rule stays active everywhere else in the stack.
 *
 * - `IAM4` on the CDK framework provider role
 *   (`AWS679f53fac002430cb0da5b7982bd2287/ServiceRole`): the `IotEndpoint`
 *   custom resource (task 7.6) resolves the account's `iot:Data-ATS` endpoint
 *   through an `AwsCustomResource`, whose SDK-call provider Lambda CDK
 *   synthesizes as the shared singleton. CDK gives that framework-owned role the
 *   AWS-managed `AWSLambdaBasicExecutionRole` for its own CloudWatch Logs access.
 *   `appliesTo` pins the suppression to that one managed policy; the actual IoT
 *   action is scoped separately on the custom resource's own policy (below).
 *
 * - `IAM5` on `IotEndpoint/.../CustomResourcePolicy` (`Resource::*`): the custom
 *   resource grants `iot:DescribeEndpoint`, which carries no resource ARN, so the
 *   `*` is the sanctioned unscoped action declared once in `iam-exceptions.ts`
 *   (`isUnscopedException('iot:DescribeEndpoint')`) and asserted inside the
 *   `IotEndpoint` construct. `appliesTo` pins the suppression to exactly that
 *   `Resource::*` finding.
 *
 * - `IAM5` on `IotAuthorizerFunction/Role/DefaultPolicy`: the only wildcard on
 *   the authorizer role is the own-log-group write every `ComponentFunction`
 *   adds — `logs:CreateLogStream` / `logs:PutLogEvents` on `<its own group>:*`,
 *   where the `:*` is the log-*stream* wildcard under one specific group, not a
 *   cross-resource wildcard. The role's one data grant is `dynamodb:GetItem` on
 *   the two tables (fully scoped, IR-013), which trips no rule.
 *
 * - `IAM5` on `IotLoggingRole/DefaultPolicy` (owner Environment only): the IAM
 *   role AWS IoT Core assumes to write account logs grants `logs:CreateLogGroup`
 *   / `CreateLogStream` / `PutLogEvents` on exactly the `AWSIotLogsV2` group and
 *   its streams (`<group>:*`). The `:*` is a log-stream wildcard under one group,
 *   not a cross-resource wildcard, and this role exists only in the Environment
 *   named by `cfg.iotLoggingOwner` (IS-5, 12.6).
 */
export const REALTIME_STACK_PATH_SUPPRESSIONS: readonly PathScopedSuppression[] = [
  {
    path: 'AWS679f53fac002430cb0da5b7982bd2287/ServiceRole/Resource',
    id: 'AwsSolutions-IAM4',
    reason:
      'CDK framework-owned AwsCustomResource provider role for the IotEndpoint custom resource (iot:DescribeEndpoint, A-39). AWSLambdaBasicExecutionRole grants only standard Lambda log writes to the provider function; the IoT action is scoped on the custom resource itself and is the sanctioned unscoped exception (iam-exceptions.ts).',
    appliesTo: [
      'Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole',
    ],
  },
  {
    path: 'IotEndpoint/DescribeEndpoint/CustomResourcePolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'IotEndpoint custom resource grants iot:DescribeEndpoint, which AWS defines with no resource ARN; the * is the sanctioned unscoped action declared in iam-exceptions.ts (isUnscopedException) and asserted inside the IotEndpoint construct. It performs only the account ATS-endpoint lookup (A-39).',
    appliesTo: ['Resource::*'],
  },
  {
    path: 'IotAuthorizerFunction/Role/DefaultPolicy/Resource',
    id: 'AwsSolutions-IAM5',
    reason:
      'IoT authorizer role own-log-group write only: logs:CreateLogStream / logs:PutLogEvents on its own log group streams (<group>:*), the standard ComponentFunction own-log statement. The :* is a log-stream wildcard under one group, not a cross-resource wildcard; the role\u2019s only data grant is dynamodb:GetItem on the two tables (fully scoped, IR-013).',
  },
  // NOTE: the `IotLoggingRole` IAM5 suppression is NOT registered here. The IoT
  // logging role exists only in the one Environment named by `cfg.iotLoggingOwner`
  // (IS-5), and this registry's path-scoped entries are applied unconditionally
  // for every Environment — a path that matches no resource throws. The stack
  // therefore applies `IOT_LOGGING_ROLE_SUPPRESSION` to the role construct inside
  // the owner-only branch, where the resource is guaranteed to exist.
] as const;

/**
 * The `IAM5` suppression for the IoT Core account-logging role, applied inside
 * `RealtimeStack.createIotLogging` on the role construct itself (not through the
 * path registry, because the role exists only in the owner Environment). The IAM
 * role AWS IoT Core assumes to write account logs grants `logs:CreateLogGroup` /
 * `CreateLogStream` / `PutLogEvents` on exactly the `AWSIotLogsV2` group and its
 * streams (`<group>:*`) — the `:*` is a log-stream wildcard under one group, not
 * a cross-resource wildcard, and IoT Core requires these actions to write
 * account logs (IS-5, 12.6).
 */
export const IOT_LOGGING_ROLE_SUPPRESSION: NagSuppression = {
  id: 'AwsSolutions-IAM5',
  reason:
    'IoT Core account-logging role (owner Environment only, IS-5/12.6): logs:CreateLogGroup / CreateLogStream / PutLogEvents on exactly the AWSIotLogsV2 group and its streams (<group>:*). The :* is a log-stream wildcard under one group, not a cross-resource wildcard, and IoT Core requires these actions to write account logs.',
} as const;

/**
 * The Api_Stack suppressions (Requirement 6/10 HTTP API, task 17.1 and later
 * parts). Task 17.1 builds the `HttpApi`, its Cognito JWT authorizer (set as the
 * API default authorizer, 10.1/10.2) and the `$default` stage with access
 * logging to a dedicated CloudWatch group, the 20 rps / burst 40 throttle and
 * detailed metrics. Synthesized and checked against `AwsSolutionsChecks`, that
 * surface reports NO non-compliant finding:
 *
 *  - `AwsSolutions-APIG1` (access logging) is Compliant — the `$default` stage
 *    writes the six-field JSON access log to `/aws/apigateway/SimTJ-<Env>-Api`
 *    (4.1), so the rule passes rather than being suppressed.
 *  - `AwsSolutions-APIG4` / `COG4` (authorization) are satisfied by the JWT
 *    authorizer set as the API default authorizer; once the route integrations
 *    land (17.2–17.4) every route inherits it, so the rule stays satisfied.
 *
 * The entry is therefore intentionally empty for task 17.1: there is nothing to
 * suppress, and an invented suppression would hide a rule that currently passes.
 * The `Api` key is registered (mapped below) so the later parts — which add the
 * request/response functions, the project-deletion worker, the AI workers and
 * the P1 custom domain — have the reviewed seam to append any genuine,
 * reason-carrying suppression they turn out to need (for example an `IAM5`
 * own-log-group wildcard on a `ComponentFunction` role, scoped per path as the
 * other stacks do), rather than silencing a rule inline at a construct.
 */
export const API_STACK_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    // Task 17.2 adds the request/response `ComponentFunction`s. Every wildcard on
    // an Api request role is an instance wildcard that is itself the
    // least-privilege scope, rendered and reviewed in `PERMISSIONS` through
    // `toPolicyStatements`:
    //   - S3 object-key patterns (scenario versions, network revisions, demand,
    //     zone-sets, demand-builds, AI proposals, comparison results, the
    //     per-project `projects/*` prefix) are the per-project / per-area key
    //     prefixes of `S3_PATTERNS` (2.11, 3.4); the Artifact_Bucket itself is a
    //     single resource and the keys scope access down to the owning project.
    //   - The `membership`/`allowlist-admin` Cognito actions are on exactly the
    //     one user pool ARN (3.13, 14.33); the DynamoDB table/index ARNs are the
    //     two tables and their named indexes.
    //   - The function log-group findings are the own-log-group write every
    //     `ComponentFunction` adds (`logs:CreateLogStream` / `logs:PutLogEvents`
    //     on its own group's streams, `<group>:*`); the `:*` is a log-stream
    //     wildcard under one group, not a cross-resource wildcard.
    //
    // Task 17.3 adds the two project-deletion roles. Their wildcards are the same
    // kind of reviewed instance scope:
    //   - `project-delete-worker`: `s3:ListBucket` on the Artifact_Bucket scoped
    //     by the `projects/*` `s3:prefix` condition, `s3:DeleteObject` on the
    //     whole-project `projects/*` key prefix (PROJECT_DELETE_EXCLUSIVE reserves
    //     this delete to the worker; no `DeleteObjectVersion`, 22.4), and the
    //     DynamoDB cascade (`Query`/`GetItem`/`UpdateItem`/`DeleteItem`/
    //     `BatchWriteItem`) on exactly the two tables and their named indexes
    //     (22.5, no `Scan`). The worker is asynchronous with an on-failure DLQ.
    //   - `project-delete-api`: the Projects_Table transaction and a read-only
    //     `Query` on the Simulations_Table `ProjectItemsIndex`, plus
    //     `lambda:InvokeFunction` on exactly the worker function (IR-019,
    //     PROJECT_DELETE_INVOKER).
    // None is a service wildcard or a `*` resource; the permission linter
    // (`NO_STAR_RESOURCE`, `NO_SERVICE_WILDCARD`, 22.3/22.4) already rejects those
    // in `loadConfig`, so the only IAM5 findings left are the intended instance
    // scopes. A genuinely new wildcard on an Api role would still surface here for
    // review.
    //
    // Task 17.4 adds the four AI roles. Their only wildcards are the same kind of
    // reviewed instance scope:
    //   - `planning-worker` / `evaluation-worker`:
    //     `bedrock-agentcore:InvokeAgentRuntime` on exactly ONE AgentCore runtime
    //     and its endpoints — `runtime/<id>` and `runtime/<id>/runtime-endpoint/*`
    //     (AGENTCORE_INVOKERS reserves each worker to its OWN runtime, 13.9); the
    //     endpoint `*` is the per-runtime endpoint wildcard under one runtime, not
    //     a cross-resource wildcard. Plus the Projects_Table write and the AI
    //     object-key prefixes under `projects/*` (its result / report).
    //   - `planning-api` / `evaluation-api`: the Projects_Table request record and
    //     `lambda:InvokeFunction` on exactly its own worker function (IR-015 /
    //     IR-016, AGENTCORE_INVOKERS pairing).
    // Both AI workers are asynchronous with an on-failure DLQ (maxRetryAttempts 0,
    // A-44).
    id: 'AwsSolutions-IAM5',
    reason:
      'Every wildcard on an Api role is an instance wildcard that is itself the least-privilege scope, rendered and reviewed in PERMISSIONS: S3 per-project/per-area object-key prefixes from S3_PATTERNS (2.11, 3.4), the two DynamoDB tables and their named indexes, the single user-pool ARN for the membership/admin Cognito reads (3.13, 14.33), the project-delete-worker projects/* cascade (ListBucket under the projects/* prefix, DeleteObject on projects/*, the DynamoDB cascade on both tables and their indexes, no Scan/DeleteObjectVersion, 22.4/22.5) and the project-delete-api invoke-worker ARN (IR-019), each AI worker\u2019s bedrock-agentcore:InvokeAgentRuntime on exactly its own runtime and that runtime\u2019s endpoints (runtime/<id>/runtime-endpoint/* is the per-runtime endpoint wildcard, not a cross-resource wildcard; AGENTCORE_INVOKERS, 13.9) with each AI api\u2019s invoke-worker ARN (IR-015/IR-016), and the ComponentFunction own-log-group stream wildcard. None is a service wildcard or a * resource (NO_STAR_RESOURCE / NO_SERVICE_WILDCARD reject those in loadConfig, 22.3/22.4).',
  },
  {
    // The `orphan-sweeper` daily EventBridge rule targets the function with an
    // SQS dead-letter queue; that DLQ is itself an SQS queue, so AwsSolutions-SQS3
    // flags it for not having its own DLQ. A DLQ needs no DLQ: it is the terminal
    // sink for events the target could not accept.
    id: 'AwsSolutions-SQS3',
    reason:
      'OrphanSweeperDlq is the dead-letter queue for the daily orphan-sweeper EventBridge rule target; the project-delete-worker OnFailureQueue is the asyncInvoke on-failure destination for the deletion worker (22.9); and the planning-worker / evaluation-worker OnFailureQueues are the asyncInvoke on-failure destinations for the two AI workers (maxRetryAttempts 0, A-44). A DLQ is itself the terminal sink for undeliverable events and does not need a further DLQ behind it. All are SSE-encrypted and TLS-only with 14-day retention.',
  },
] as const;

/**
 * The path-scoped Api_Stack suppressions.
 *
 * Task 17.4 adds the four AI `ComponentFunction`s, which run on `python3.12` —
 * the Lambda runtime the locked stack pins for the Strands product agents
 * (`tech.md`: Lambda ships `python3.12`, Strands requires 3.10+). cdk-nag's
 * `AwsSolutions-L1` flags any non-container Lambda not on the single "latest"
 * runtime its rule pack knows, and it considers only the newest Python minor the
 * pack was built against to be latest — so it fires on `python3.12` even though
 * that is the deliberate, supported choice (10.4). The suppression is scoped to
 * exactly the four AI function resources by path, so L1 stays active for every
 * other Lambda in the stack: a future Node function pinned below `nodejs24.x`,
 * or any non-AI function on an outdated runtime, still fails synth. The
 * node-runtime functions are unaffected (they are on `nodejs24.x`, which L1
 * accepts). Revisiting the Python minor is a toolchain decision in `tech.md`,
 * not a per-construct override.
 */
export const API_STACK_PATH_SUPPRESSIONS: readonly PathScopedSuppression[] = [
  ...['PlanningApi', 'EvaluationApi', 'PlanningWorker', 'EvaluationWorker'].map(
    (fn): PathScopedSuppression => ({
      path: `${fn}Function/Function/Resource`,
      id: 'AwsSolutions-L1',
      reason:
        'The four AI functions run on python3.12, the Lambda runtime the locked stack pins for the Strands product agents (tech.md: Lambda ships python3.12, Strands requires 3.10+; 10.4). AwsSolutions-L1 treats only the newest Python minor its rule pack knows as "latest" and flags this deliberate, supported choice. Scoped to exactly the four AI function resources, so L1 still fails synth for any other Lambda on an outdated runtime; the Python minor is a toolchain decision tracked in tech.md.',
    }),
  ),
] as const;

/**
 * The CI_Access_Stack suppressions (Requirement 16, task 20.1). The three CI
 * roles (`SimTJ-Shared-Deploy-dev`, `SimTJ-Shared-Deploy-demo`,
 * `SimTJ-Shared-Diff`) are the external GitHub-Actions principals, not
 * Component_Roles rendered from `PERMISSIONS`; their only `AwsSolutions-IAM5`
 * findings are the deliberately unscoped reads and the bootstrap object-key
 * wildcard, each itself the least-privilege scope for a resource AWS defines
 * with no narrower ARN:
 *
 *  - `ses:GetAccount` (deploy roles): the 14.29 sandbox-state deploy gate reads
 *    the account's SES posture. AWS defines `ses:GetAccount` with no resource
 *    ARN, so it must be granted on `*`; it is a read, never `ses:Send*`
 *    (NO_SES_SEND remains true for every runtime role).
 *  - `cloudformation:Describe*`/`GetTemplate`/`List*` (diff role): the read-only
 *    actions `cdk diff` needs to compare deployed stacks. The CloudFormation
 *    list actions take no resource ARN narrower than the account's stacks, so
 *    they are granted on `*`; the statement holds no mutating action.
 *  - `s3:GetObject` on `cdk-hnb659fds-assets-<account>-<region>/*` (diff role):
 *    the object-key wildcard under exactly the two bootstrap asset buckets, the
 *    read a diff needs to fetch the synthesized templates and assets. The bucket
 *    itself is a single named resource and the `/*` is its object-key space, not
 *    a cross-resource star.
 *
 * `sts:AssumeRole` on the bootstrap roles is fully ARN-scoped (the six
 * `cdk-hnb659fds-*-role-<account>-<region>` ARNs across both regions) and trips
 * no rule. Scoped to the whole stack with this reason, so a genuinely new
 * wildcard on a CI role would still surface here for review.
 */
export const CI_ACCESS_STACK_SUPPRESSIONS: readonly NagSuppression[] = [
  {
    id: 'AwsSolutions-IAM5',
    reason:
      'CI roles (external GitHub-Actions principals, Requirement 16): the only wildcards are ses:GetAccount and the read-only cloudformation:Describe*/GetTemplate/List* actions — which AWS defines with no resource ARN, so they are granted on * as reads, never ses:Send* or any mutating CloudFormation action — and s3:GetObject on exactly the two cdk-hnb659fds asset buckets object-key space (<bucket>/*, the read cdk diff needs). sts:AssumeRole is fully ARN-scoped to the bootstrap roles in both regions. None is a cross-resource star or a service wildcard (16.2, 16.3).',
  },
] as const;

export const NAG_SUPPRESSIONS: Readonly<Record<string, StackSuppressionSet>> = {
  CiAccess: {
    stack: CI_ACCESS_STACK_SUPPRESSIONS,
  },
  Api: {
    stack: API_STACK_SUPPRESSIONS,
    paths: API_STACK_PATH_SUPPRESSIONS,
  },
  Web: {
    stack: WEB_DISTRIBUTION_SUPPRESSIONS,
    paths: WEB_STACK_PATH_SUPPRESSIONS,
  },
  Agents: {
    stack: AGENTS_STACK_IAM5_SUPPRESSIONS,
    paths: AGENTS_STACK_PATH_SUPPRESSIONS,
  },
  Simulation: {
    stack: SIMULATION_STACK_SUPPRESSIONS,
  },
  Storage: {
    stack: ARTIFACT_BUCKET_SUPPRESSIONS,
  },
  Auth: {
    stack: AUTH_STACK_SUPPRESSIONS,
    paths: AUTH_STACK_PATH_SUPPRESSIONS,
  },
  Realtime: {
    paths: REALTIME_STACK_PATH_SUPPRESSIONS,
  },
};

/** Strip the known Environment prefix from a stack name, leaving the suffix. */
function stackSuffix(stackName: string): string {
  const match = /^SimTJ-(?:Dev|Demo|Shared)-(.+)$/.exec(stackName);
  return match?.[1] ?? stackName;
}

/** Convert our `NagSuppression` to cdk-nag's `NagPackSuppression`. */
function toPackSuppression(entry: NagSuppression): NagPackSuppression {
  return {
    id: entry.id,
    reason: entry.reason,
    ...(entry.appliesTo !== undefined ? { appliesTo: [...entry.appliesTo] } : {}),
  };
}

/**
 * Apply this registry's suppressions to one stack. Called by `NagAspect` (and,
 * in task 23.2, asserted by `test/nag.test.ts`) after `AwsSolutionsChecks` is
 * added to the app. A stack with no registered suppressions is left untouched.
 *
 * Stack-level entries go through `addStackSuppressions`; path-scoped entries go
 * through `addResourceSuppressionsByPath`, which no-ops when the path is not
 * present, so a suppression for a resource a stack does not yet create is inert
 * rather than an error.
 */
export function applyNagSuppressions(stack: Stack): void {
  const set = NAG_SUPPRESSIONS[stackSuffix(stack.stackName)];
  if (set === undefined) return;

  if (set.stack !== undefined && set.stack.length > 0) {
    NagSuppressions.addStackSuppressions(stack, set.stack.map(toPackSuppression));
  }

  for (const entry of set.paths ?? []) {
    // Registry paths are stack-relative (no Environment in them) so one entry
    // covers `SimTJ-Dev-<Name>` and `SimTJ-Demo-<Name>`. cdk-nag matches against
    // the full construct path (`<stackName>/<relative>`), so prepend the stack
    // name here. An entry whose path begins with the stack name already is used
    // verbatim, keeping older absolute entries working.
    const fullPath = entry.path.startsWith(`${stack.stackName}/`)
      ? entry.path
      : `${stack.stackName}/${entry.path}`;
    try {
      NagSuppressions.addResourceSuppressionsByPath(
        stack,
        fullPath,
        [toPackSuppression(entry)],
        entry.applyToChildren ?? false,
      );
    } catch (err) {
      // cdk-nag throws "did not match any resource" when the path is absent.
      // The registry is deliberately broader than any single stack instance —
      // a suppression for a resource a stack does not create (an empty test
      // stack, or an Environment-gated resource like the owner-only IoT logging
      // role) must be inert, not an error, exactly as this function's contract
      // promises. Swallow only that specific no-match case; any other failure
      // (a malformed suppression) still propagates.
      if (err instanceof Error && err.message.includes('did not match any resource')) {
        continue;
      }
      throw err;
    }
  }
}
