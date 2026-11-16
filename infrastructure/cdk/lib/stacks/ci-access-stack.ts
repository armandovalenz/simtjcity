// `lib/stacks/ci-access-stack.ts` — the CI_Access_Stack (`SimTJ-Shared-CiAccess`).
//
// Unlike every other stack, this one is ACCOUNT-SCOPED, not per-Environment: it
// is constructed ONCE in `bin/app.ts` with the literal name
// `SimTJ-Shared-CiAccess` (design "flowchart: once per account"), never through
// the `p()` per-Environment helper. `SimtjStack`'s `StackName` template type
// already anticipates this exact name. It holds the GitHub OIDC trust the
// CI/deploy workflows (design "Deploy_Workflow") use to obtain short-lived
// credentials with no stored `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`
// (Requirement 16 criterion 5), so it is deployed once per account and shared by
// both Environments.
//
// It creates (design "CI_Access_Stack"):
//   - `OpenIdConnectProvider` for `token.actions.githubusercontent.com`, client
//     id `sts.amazonaws.com` (16.1).
//   - `SimTJ-Shared-Deploy-dev` and `SimTJ-Shared-Deploy-demo`: one deploy role
//     per Environment, trusting `sts:AssumeRoleWithWebIdentity` with `aud` =
//     `sts.amazonaws.com` and `sub` = `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>`
//     (16.2). Permission: `sts:AssumeRole` ONLY on the CDK bootstrap roles in
//     BOTH the resolved region and `us-east-1` (the Web_Cert_Stack cross-region
//     deploy also needs the `us-east-1` bootstrap roles), plus `ses:GetAccount`
//     for the 14.29 sandbox gate. Max session 3,600 s (16.4).
//   - `SimTJ-Shared-Diff`: one read-only diff role trusting `sub` =
//     `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>-plan` for BOTH Environments.
//     Permission: CloudFormation describe/get-template/list only, read on the
//     bootstrap version SSM parameter and read on the bootstrap asset buckets in
//     both regions. No mutating action (16.3). Max session 3,600 s (16.4).
//
// GATING on `githubRepo`. `cfg.githubRepo` is `string | undefined`: `loadConfig`
// validates it against the `GITHUB_REPO` regex and throws
// `SIMTJ_CONFIG_INVALID: githubRepo` on a malformed value, but leaves it
// `undefined` when the key is absent. The trust policies are meaningless without
// a repo slug, so `bin/app.ts` constructs this stack ONLY when
// `cfg.githubRepo !== undefined` (see the guard there). The committed `cdk.json`
// sets `githubRepo` to a valid slug, so the committed `dev`/`demo` synth always
// exercises the full path and is byte-stable; an operator who has not configured
// the repo simply gets no CI_Access_Stack rather than a half-formed one. The
// constructor therefore takes the resolved repo slug as a required, non-optional
// prop, so the type system guarantees the gate held.
//
// TAGGING. The app-wide `TagAspect` in `bin/app.ts` tags every stack
// `simtj:env = cfg.env` (`dev`/`demo`). This account-scoped stack must instead
// carry `simtj:env = shared` (design "Standard tags"). `bin/app.ts` makes the
// `shared` value win by adding a stack-scoped `TagAspect({ env: 'shared' })` to
// exactly this stack at `AspectPriority.READONLY` — a higher priority than the
// app-wide aspect's default — so it runs last and overwrites the `simtj:env`
// tag. Both aspects write the same tag key at the same `TagManager` priority
// (100), so the later-executed one wins; the higher aspect priority makes that
// ordering deterministic. See the comment at the `Aspects.of(ciAccess)` call.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass, the
// literal physical name `SimTJ-Shared-CiAccess`, typed props only, no
// `fromLookup`, no `tryGetContext`. The bootstrap-role, asset-bucket and
// version-parameter ARNs are composed by string templates over the account and
// both regions through the `external-references.ts` helpers (the single
// allowlist for resources this app references but does not create, 1.6) — never
// discovered by an API call, so synth stays credential-free. This stack creates
// no Lambda function and needs no statement from `PERMISSIONS`: its roles are
// the external CI principals, not Component_Roles.

import { Arn, ArnFormat, Duration } from 'aws-cdk-lib';
import {
  Effect,
  OpenIdConnectProvider,
  PolicyStatement,
  Role,
  WebIdentityPrincipal,
} from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';
import {
  CDK_BOOTSTRAP_QUALIFIER,
  cdkAssetBucketArn,
  cdkBootstrapRoleArns,
} from '../external-references.js';

/** The fixed account-scoped name of this stack (design "once per account"). */
export const CI_ACCESS_STACK_NAME = 'SimTJ-Shared-CiAccess' as const;

/** The GitHub Actions OIDC issuer host (16.1). */
const GITHUB_OIDC_URL = 'https://token.actions.githubusercontent.com' as const;
/** The OIDC audience (client id) GitHub Actions presents to STS (16.1). */
const GITHUB_OIDC_AUDIENCE = 'sts.amazonaws.com' as const;
/** The claim key the OIDC token carries the repo/environment subject under. */
const SUB_CLAIM = 'token.actions.githubusercontent.com:sub' as const;
/** The claim key the OIDC token carries the audience under. */
const AUD_CLAIM = 'token.actions.githubusercontent.com:aud' as const;
/** Every CI role is capped at this session length (16.4). */
const MAX_SESSION = Duration.hours(1);

/** The two Environments that get a deploy role, in a stable order. */
const DEPLOY_ENVS = ['dev', 'demo'] as const;

/**
 * The GitHub immutable OIDC subject prefix for a repository:
 * `repo:<owner>@<ownerId>/<repo>@<repoId>`. The repository enables immutable
 * subjects (`use_immutable_subject`), so GitHub's token `sub` carries the numeric
 * owner and repository ids; the plain `repo:<owner>/<repo>` form never matches.
 */
export function oidcSubjectPrefix(
  githubRepo: string,
  githubOwnerId: number,
  githubRepoId: number,
): string {
  const [owner, repo] = githubRepo.split('/') as [string, string];
  return `repo:${owner}@${String(githubOwnerId)}/${repo}@${String(githubRepoId)}`;
}

/**
 * Props for the CI_Access_Stack. In addition to the shared frozen config, it
 * takes the resolved GitHub repo slug (`<owner>/<repo>`) as a REQUIRED prop:
 * `bin/app.ts` constructs the stack only when `cfg.githubRepo` is defined and
 * passes it here, so the type system reflects that the gate held and the trust
 * policies always have a concrete subject (16.2).
 */
export interface CiAccessStackProps extends SimtjStackProps {
  /** The `<owner>/<repo>` slug from `cfg.githubRepo`, validated by `loadConfig`. */
  readonly githubRepo: string;
  /** GitHub numeric owner id from `cfg.githubOwnerId` (immutable OIDC subject). */
  readonly githubOwnerId: number;
  /** GitHub numeric repository id from `cfg.githubRepoId` (immutable OIDC subject). */
  readonly githubRepoId: number;
}

/**
 * The GitHub OIDC provider and the three CI roles the deploy and diff workflows
 * assume (Requirement 16). Account-scoped: one instance per account, named
 * `SimTJ-Shared-CiAccess`, tagged `simtj:env = shared`.
 *
 * Exposes the provider and the three roles as typed construct references so the
 * colocated test (task 20.2) and any future consumer can reach them without
 * importing a role by name.
 */
export class CiAccessStack extends SimtjStack {
  /** The GitHub Actions OIDC identity provider (16.1). */
  readonly oidcProvider: OpenIdConnectProvider;
  /** The two per-Environment deploy roles, keyed by Environment (16.2). */
  readonly deployRoles: Readonly<Record<(typeof DEPLOY_ENVS)[number], Role>>;
  /** The single read-only diff role trusting both `<env>-plan` subjects (16.3). */
  readonly diffRole: Role;

  constructor(scope: Construct, name: string, props: CiAccessStackProps) {
    // `bin/app.ts` passes the literal `SimTJ-Shared-CiAccess`; `SimtjStack` sets
    // it as the stack name and asserts the `SimTJ-` prefix type. This name does
    // NOT carry an Environment prefix, so it is deliberately not run through
    // `checkPhysicalName('stack')` (which requires `SimTJ-Dev-`/`SimTJ-Demo-`):
    // the account-scoped stack is the sanctioned exception the `StackName`
    // template type anticipates.
    super(scope, name as StackName, props);
    const { config, githubRepo, githubOwnerId, githubRepoId } = props;
    const subjectPrefix = oidcSubjectPrefix(githubRepo, githubOwnerId, githubRepoId);

    const deployRegion = config.region;

    // The GitHub Actions OIDC provider (16.1). A single provider per account
    // backs all three roles' web-identity trust. GitHub Actions presents a token
    // whose audience is `sts.amazonaws.com`; the federated principal below pins
    // both that audience and the per-role `sub` subject.
    this.oidcProvider = new OpenIdConnectProvider(this, 'GitHubOidcProvider', {
      url: GITHUB_OIDC_URL,
      clientIds: [GITHUB_OIDC_AUDIENCE],
    });

    // `sts:AssumeRole` on exactly the CDK bootstrap roles in BOTH the resolved
    // region and `us-east-1`. A `cdk deploy` assumes the deploy /
    // file-publishing / image-publishing bootstrap roles (external reference
    // `cdk-bootstrap-roles`, 16.2); the Web_Cert_Stack is deployed in `us-east-1`
    // (design R-04), so its deploy needs the same bootstrap roles there. The ARNs
    // are composed from the account token and the two regions by
    // `cdkBootstrapRoleArns` — never discovered — so synth is credential-free and
    // the account token resolves at deploy. `this.account` is the stack's account
    // token (possibly unresolved at synth, which is fine for the template).
    const bootstrapRoleArns = [
      ...cdkBootstrapRoleArns(this, this.account, deployRegion),
      ...cdkBootstrapRoleArns(this, this.account, 'us-east-1'),
    ];

    // One deploy role per Environment, trusting the repo's `environment:<env>`
    // GitHub environment through the OIDC provider (16.2).
    this.deployRoles = Object.fromEntries(
      DEPLOY_ENVS.map((env) => [env, this.createDeployRole(env, subjectPrefix, bootstrapRoleArns)]),
    ) as Record<(typeof DEPLOY_ENVS)[number], Role>;

    // The single read-only diff role, trusting both `<env>-plan` GitHub
    // environments (16.3).
    this.diffRole = this.createDiffRole(subjectPrefix, deployRegion);
  }

  /**
   * One deploy role for `env`: federated on the OIDC provider with the exact
   * `sub` = `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>` and `aud` = `sts.amazonaws.com`
   * conditions (16.2), allowed only `sts:AssumeRole` on the bootstrap roles in
   * both regions and `ses:GetAccount` for the 14.29 gate, capped at 3,600 s
   * (16.4). `ses:GetAccount` is the one SES read the deploy gate uses to check
   * the account's sandbox state before a deploy; it carries no resource ARN, so
   * its statement is resource-`*` by AWS's own action definition — an SES read,
   * not a cross-resource grant (noted in the CiAccess nag suppression).
   */
  private createDeployRole(
    env: (typeof DEPLOY_ENVS)[number],
    subjectPrefix: string,
    bootstrapRoleArns: readonly string[],
  ): Role {
    const role = new Role(this, `Deploy${env === 'dev' ? 'Dev' : 'Demo'}Role`, {
      roleName: `SimTJ-Shared-Deploy-${env}`,
      maxSessionDuration: MAX_SESSION,
      assumedBy: new WebIdentityPrincipal(this.oidcProvider.openIdConnectProviderArn, {
        StringEquals: {
          [SUB_CLAIM]: `${subjectPrefix}:environment:${env}`,
          [AUD_CLAIM]: GITHUB_OIDC_AUDIENCE,
        },
      }),
    });

    role.addToPolicy(
      new PolicyStatement({
        sid: 'AssumeCdkBootstrapRoles',
        effect: Effect.ALLOW,
        actions: ['sts:AssumeRole'],
        resources: [...bootstrapRoleArns],
      }),
    );

    role.addToPolicy(
      new PolicyStatement({
        sid: 'SesSandboxGate',
        effect: Effect.ALLOW,
        actions: ['ses:GetAccount'],
        // `ses:GetAccount` is account-scoped and defined by AWS with no resource
        // ARN, so it must be granted on `*`. It is a read used only by the 14.29
        // sandbox-state deploy gate.
        resources: ['*'],
      }),
    );

    return role;
  }

  /**
   * The single read-only diff role: federated on the OIDC provider, trusting the
   * `<env>-plan` GitHub environment of BOTH Environments (one role, two allowed
   * `sub` subjects, matched with `StringLike`), allowed only read CloudFormation
   * actions, read on the bootstrap version SSM parameter and read on the
   * bootstrap asset buckets in both regions (16.3). No mutating action. Capped at
   * 3,600 s (16.4).
   */
  private createDiffRole(subjectPrefix: string, deployRegion: string): Role {
    const planSubjects = DEPLOY_ENVS.map((env) => `${subjectPrefix}:environment:${env}-plan`);

    const role = new Role(this, 'DiffRole', {
      roleName: 'SimTJ-Shared-Diff',
      maxSessionDuration: MAX_SESSION,
      assumedBy: new WebIdentityPrincipal(this.oidcProvider.openIdConnectProviderArn, {
        // One role trusting both `<env>-plan` subjects. `StringLike` over the two
        // exact subjects (no wildcard metacharacter in them) is an exact-match
        // set, not a loosening — it is the idiomatic way to allow a `sub` that is
        // one of several fixed values.
        StringLike: { [SUB_CLAIM]: planSubjects },
        StringEquals: { [AUD_CLAIM]: GITHUB_OIDC_AUDIENCE },
      }),
    });

    // Read-only CloudFormation: everything `cdk diff` needs to read deployed
    // stacks and templates, and nothing that mutates (16.3). CloudFormation
    // describe/get-template/list actions do not accept a resource ARN narrower
    // than the account's stacks for the list actions, so they are granted on `*`;
    // they are all read-only (the NO_* mutation guard is satisfied by the action
    // list itself).
    role.addToPolicy(
      new PolicyStatement({
        sid: 'CloudFormationRead',
        effect: Effect.ALLOW,
        actions: [
          'cloudformation:DescribeStacks',
          'cloudformation:DescribeStackEvents',
          'cloudformation:DescribeStackResources',
          'cloudformation:GetTemplate',
          'cloudformation:ListStacks',
          'cloudformation:ListStackResources',
        ],
        resources: ['*'],
      }),
    );

    // Read the CDK bootstrap version SSM parameter, so `cdk diff` can check the
    // bootstrap version (external reference `cdk-bootstrap-version-parameter`).
    // The parameter is account/region-scoped; `cdk diff` runs in the deploy
    // region, so the deploy-region parameter is the one it reads.
    role.addToPolicy(
      new PolicyStatement({
        sid: 'ReadBootstrapVersion',
        effect: Effect.ALLOW,
        actions: ['ssm:GetParameter', 'ssm:GetParameters'],
        resources: [
          Arn.format(
            {
              service: 'ssm',
              region: deployRegion,
              resource: 'parameter',
              resourceName: `cdk-bootstrap/${CDK_BOOTSTRAP_QUALIFIER}/version`,
              arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
            },
            this,
          ),
        ],
      }),
    );

    // Read the CDK bootstrap asset buckets in both regions, so `cdk diff` can
    // read the synthesized templates and assets `cdk synth` published (external
    // reference `cdk-asset-buckets`, 16.3). `ListBucket` on the bucket ARN,
    // `GetObject` on its object-key space; no write.
    const assetBucketArns = [
      cdkAssetBucketArn(this, this.account, deployRegion),
      cdkAssetBucketArn(this, this.account, 'us-east-1'),
    ];
    role.addToPolicy(
      new PolicyStatement({
        sid: 'ReadBootstrapAssetBuckets',
        effect: Effect.ALLOW,
        actions: ['s3:ListBucket'],
        resources: [...assetBucketArns],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        sid: 'ReadBootstrapAssetObjects',
        effect: Effect.ALLOW,
        actions: ['s3:GetObject'],
        resources: assetBucketArns.map((arn) => `${arn}/*`),
      }),
    );

    return role;
  }
}
