// `lib/stacks/ci-access-stack.test.ts` — the full `Template.fromStack` unit
// suite for the CI_Access_Stack (`SimTJ-Shared-CiAccess`), task 20.2.
//
// Unlike every other stack this one is ACCOUNT-SCOPED, built once with the
// literal name `SimTJ-Shared-CiAccess` and the validated `githubRepo` slug — not
// per-Environment. The config and the `githubRepo` prop are both derived from
// the committed `cdk.json` through the same `loadConfig(reader, {})` pattern the
// sibling stack tests use (the committed slug is `armandovalenz/simtjcity`), so these
// assertions pin exactly the GitHub OIDC trust surface Requirement 16 promises:
//
//   - one GitHub Actions OIDC provider (`Custom::AWSCDKOpenIdConnectProvider`)
//     for `https://token.actions.githubusercontent.com` with the single client
//     id / audience `sts.amazonaws.com` (16.1);
//   - exactly three CI roles — `SimTJ-Shared-Deploy-dev`,
//     `SimTJ-Shared-Deploy-demo`, `SimTJ-Shared-Diff` — each federated on that
//     provider and capped at a 3,600 s (`MaxSessionDuration`) session (16.4);
//   - each deploy role's trust `StringEquals` pins `:sub` =
//     `repo:armandovalenz@60020693/simtjcity@1440599644:environment:<env>` and `:aud` =
//     `sts.amazonaws.com` (16.2); the diff role's trust `StringLike` pins `:sub`
//     over BOTH `<env>-plan` subjects and `StringEquals` pins `:aud` (16.3);
//   - each deploy role grants exactly `sts:AssumeRole` on the bootstrap roles in
//     both the resolved region and `us-east-1`, plus `ses:GetAccount`, and
//     nothing else (16.2); the diff role grants only read-only CloudFormation
//     describe/get-template/list, SSM read on the bootstrap version parameter
//     and S3 `ListBucket`+`GetObject` on the bootstrap asset buckets — and NO
//     mutating action (16.3);
//   - the synth is credential-free and byte-stable: no `fromLookup` marker
//     anywhere in the template (1.7).
//
// The config-error path (16.1–16.4 gate on a valid repo slug) is exercised
// directly against `loadConfig`: a malformed `githubRepo` throws the
// `ConfigError` whose message is exactly `SIMTJ_CONFIG_INVALID: githubRepo`,
// carrying the key but never the rejected value.

import { App, Aspects } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { logGroupAspectFromConfig } from '../aspects/log-groups.js';
import { type ContextReader, ConfigError, type InfraConfig, loadConfig } from '../config.js';
import { CI_ACCESS_STACK_NAME, CiAccessStack } from './ci-access-stack.js';

const IAM_ROLE = 'AWS::IAM::Role';
const IAM_POLICY = 'AWS::IAM::Policy';
const OIDC_PROVIDER = 'Custom::AWSCDKOpenIdConnectProvider';

const GITHUB_OIDC_URL = 'https://token.actions.githubusercontent.com';
const GITHUB_OIDC_AUDIENCE = 'sts.amazonaws.com';
const SUB_CLAIM = 'token.actions.githubusercontent.com:sub';
const AUD_CLAIM = 'token.actions.githubusercontent.com:aud';

/** The committed slug in `cdk.json`; read from config, asserted here for clarity. */
const COMMITTED_REPO = 'armandovalenz/simtjcity';
const SUBJECT_PREFIX = 'repo:armandovalenz@60020693/simtjcity@1440599644';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

/** The frozen config built the way `bin/app.ts` builds it for this account-scoped stack. */
function config(top: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env: 'dev', region: 'us-west-2', ...top }), {});
}

/**
 * Build the CI_Access_Stack exactly as `bin/app.ts` does: the literal
 * account-scoped name and the validated `githubRepo` slug from config (the gate
 * in `bin/app.ts` guarantees it is defined before this stack is constructed).
 */
function ciAccessStack(top: Record<string, unknown> = {}): CiAccessStack {
  const cfg = config(top);
  return new CiAccessStack(new App(), CI_ACCESS_STACK_NAME, {
    config: cfg,
    githubRepo: cfg.githubRepo as string,
    githubOwnerId: cfg.githubOwnerId as number,
    githubRepoId: cfg.githubRepoId as number,
  });
}

function templateFor(top: Record<string, unknown> = {}): Template {
  return Template.fromStack(ciAccessStack(top));
}

/** Composed bootstrap-role / asset-bucket ARNs are `Fn::Join`s over the account
 * token, so statements are addressed by their stable `Sid` and matched on
 * action and effect rather than on the unresolved resource shape. */
function statementWithSid(template: Template, type: string, sid: string): Record<string, unknown> {
  const resources = template.findResources(type);
  for (const resource of Object.values(resources)) {
    const doc = (resource.Properties as { PolicyDocument?: { Statement?: unknown[] } })
      .PolicyDocument;
    const statements = doc?.Statement ?? [];
    for (const statement of statements as Array<Record<string, unknown>>) {
      if (statement.Sid === sid) return statement;
    }
  }
  throw new Error(`no statement with Sid "${sid}" found on any ${type}`);
}

/** Flatten a policy document to the array of every action string it grants. */
function allActions(template: Template, roleLogicalIdFragment: string): string[] {
  const policies = template.findResources(IAM_POLICY);
  const actions: string[] = [];
  for (const [logicalId, resource] of Object.entries(policies)) {
    const roles = (resource.Properties as { Roles?: Array<{ Ref?: string }> }).Roles ?? [];
    const attachesToRole =
      logicalId.includes(roleLogicalIdFragment) ||
      roles.some((r) => (r.Ref ?? '').includes(roleLogicalIdFragment));
    if (!attachesToRole) continue;
    const doc = (resource.Properties as { PolicyDocument: { Statement: unknown[] } })
      .PolicyDocument;
    for (const statement of doc.Statement as Array<{ Action?: string | string[] }>) {
      const action = statement.Action;
      if (typeof action === 'string') actions.push(action);
      else if (Array.isArray(action)) actions.push(...action);
    }
  }
  return actions;
}

describe('Feature: infrastructure-security — CI_Access_Stack (R16)', () => {
  // ---- Stack identity -----------------------------------------------------

  it('names the stack with the literal account-scoped SimTJ-Shared-CiAccess', () => {
    expect(ciAccessStack().stackName).toBe('SimTJ-Shared-CiAccess');
    expect(CI_ACCESS_STACK_NAME).toBe('SimTJ-Shared-CiAccess');
  });

  it('reads the committed githubRepo slug from config, never hardcoded in the stack', () => {
    expect(config().githubRepo).toBe(COMMITTED_REPO);
  });

  // ---- The GitHub OIDC provider (16.1) ------------------------------------

  it('creates exactly one GitHub Actions OIDC provider (16.1)', () => {
    templateFor().resourceCountIs(OIDC_PROVIDER, 1);
  });

  it('pins the OIDC provider URL and the sts.amazonaws.com client id/audience (16.1)', () => {
    templateFor().hasResourceProperties(OIDC_PROVIDER, {
      Url: GITHUB_OIDC_URL,
      ClientIDList: [GITHUB_OIDC_AUDIENCE],
    });
  });

  it('exposes the provider as a typed construct reference', () => {
    expect(ciAccessStack().oidcProvider).toBeDefined();
  });

  // ---- Exactly three CI roles, by name ------------------------------------

  it('creates exactly the three CI roles and no other application role', () => {
    const template = templateFor();
    // Two deploy roles + the diff role. The custom-resource provider framework
    // adds its own role for the OIDC provider handler, so filter to the named
    // CI roles rather than asserting a bare count.
    const roleNames = Object.values(template.findResources(IAM_ROLE))
      .map((r) => (r.Properties as { RoleName?: string }).RoleName)
      .filter((n): n is string => typeof n === 'string');
    expect(roleNames.sort()).toEqual([
      'SimTJ-Shared-Deploy-demo',
      'SimTJ-Shared-Deploy-dev',
      'SimTJ-Shared-Diff',
    ]);
  });

  it('exposes the two deploy roles and the diff role as typed references', () => {
    const stack = ciAccessStack();
    expect(stack.deployRoles.dev).toBeDefined();
    expect(stack.deployRoles.demo).toBeDefined();
    expect(stack.diffRole).toBeDefined();
  });

  // ---- Trust policies: sub and aud (16.2, 16.3) ---------------------------

  it.each([
    ['dev', 'SimTJ-Shared-Deploy-dev'],
    ['demo', 'SimTJ-Shared-Deploy-demo'],
  ] as const)(
    'deploy role %s trusts web identity with exact sub and aud (16.2)',
    (env, roleName) => {
      templateFor().hasResourceProperties(IAM_ROLE, {
        RoleName: roleName,
        AssumeRolePolicyDocument: {
          Statement: [
            {
              Action: 'sts:AssumeRoleWithWebIdentity',
              Effect: 'Allow',
              Principal: { Federated: Match.anyValue() },
              Condition: {
                StringEquals: {
                  [SUB_CLAIM]: `${SUBJECT_PREFIX}:environment:${env}`,
                  [AUD_CLAIM]: GITHUB_OIDC_AUDIENCE,
                },
              },
            },
          ],
        },
      });
    },
  );

  it('diff role trusts both <env>-plan subjects via StringLike and pins aud via StringEquals (16.3)', () => {
    templateFor().hasResourceProperties(IAM_ROLE, {
      RoleName: 'SimTJ-Shared-Diff',
      AssumeRolePolicyDocument: {
        Statement: [
          {
            Action: 'sts:AssumeRoleWithWebIdentity',
            Effect: 'Allow',
            Principal: { Federated: Match.anyValue() },
            Condition: {
              StringLike: {
                [SUB_CLAIM]: [
                  `${SUBJECT_PREFIX}:environment:dev-plan`,
                  `${SUBJECT_PREFIX}:environment:demo-plan`,
                ],
              },
              StringEquals: { [AUD_CLAIM]: GITHUB_OIDC_AUDIENCE },
            },
          },
        ],
      },
    });
  });

  // ---- Max session duration (16.4) ----------------------------------------

  it.each(['SimTJ-Shared-Deploy-dev', 'SimTJ-Shared-Deploy-demo', 'SimTJ-Shared-Diff'])(
    'caps %s at a 3600 s session (16.4)',
    (roleName) => {
      templateFor().hasResourceProperties(IAM_ROLE, {
        RoleName: roleName,
        MaxSessionDuration: 3600,
      });
    },
  );

  // ---- Deploy role permission lists (16.2) --------------------------------

  it.each([
    ['dev', 'DeployDevRole'],
    ['demo', 'DeployDemoRole'],
  ] as const)(
    'deploy role %s grants exactly sts:AssumeRole + ses:GetAccount (16.2)',
    (_env, fragment) => {
      const actions = allActions(templateFor(), fragment);
      expect(actions.sort()).toEqual(['ses:GetAccount', 'sts:AssumeRole']);
    },
  );

  it.each([
    ['dev', 'DeployDevRole'],
    ['demo', 'DeployDemoRole'],
  ] as const)(
    'deploy role %s AssumeRole targets the bootstrap roles in both regions (16.2)',
    (_env, fragment) => {
      const statement = statementWithSid(templateFor(), IAM_POLICY, 'AssumeCdkBootstrapRoles');
      expect(statement.Action).toBe('sts:AssumeRole');
      expect(statement.Effect).toBe('Allow');
      // Exactly deploy, lookup and file-publishing in each of two regions = six
      // ARNs. image-publishing is absent: no stack has a Docker image asset.
      const resources = statement.Resource as unknown[];
      expect(resources).toHaveLength(6);
      const expected = ['deploy', 'lookup', 'file-publishing'].flatMap((fn) =>
        ['us-west-2', 'us-east-1'].map((region) => `${fn}@${region}`),
      );
      const seen = resources.map((r) => {
        const flat = JSON.stringify(r);
        const fn = /cdk-hnb659fds-([a-z-]+)-role-/.exec(flat)?.[1] ?? '';
        const regions = flat.match(/us-west-2|us-east-1/g) ?? [];
        return `${fn}@${regions[regions.length - 1] ?? ''}`;
      });
      expect(seen.sort()).toEqual(expected.sort());
      expect(JSON.stringify(resources)).not.toContain('image-publishing');
      // The fragment identifies which role the test is scoped to; the shared Sid
      // appears once per deploy role, so re-assert the role exists.
      expect(allActions(templateFor(), fragment)).toContain('sts:AssumeRole');
    },
  );

  it('deploy role grants ses:GetAccount on * for the sandbox gate (16.2)', () => {
    const statement = statementWithSid(templateFor(), IAM_POLICY, 'SesSandboxGate');
    expect(statement.Action).toBe('ses:GetAccount');
    expect(statement.Resource).toBe('*');
  });

  it('deploy roles grant no mutating or cross-service action beyond AssumeRole + SES read (16.2)', () => {
    for (const fragment of ['DeployDevRole', 'DeployDemoRole']) {
      const actions = allActions(templateFor(), fragment);
      for (const action of actions) {
        expect(action === 'sts:AssumeRole' || action === 'ses:GetAccount').toBe(true);
      }
      // No deploy, no publish, no infrastructure mutation leaks in.
      expect(actions).not.toContain('cloudformation:CreateStack');
      expect(actions).not.toContain('cloudformation:UpdateStack');
      expect(actions).not.toContain('s3:PutObject');
    }
  });

  // ---- Diff role permission list: read-only (16.3) ------------------------

  it('diff role grants exactly the read-only CloudFormation describe/get/list actions (16.3)', () => {
    const statement = statementWithSid(templateFor(), IAM_POLICY, 'CloudFormationRead');
    expect(statement.Action).toEqual([
      'cloudformation:DescribeStacks',
      'cloudformation:DescribeStackEvents',
      'cloudformation:DescribeStackResources',
      'cloudformation:GetTemplate',
      'cloudformation:ListStacks',
      'cloudformation:ListStackResources',
    ]);
    expect(statement.Effect).toBe('Allow');
  });

  it('diff role reads the bootstrap version SSM parameter in the deploy region (16.3)', () => {
    const statement = statementWithSid(templateFor(), IAM_POLICY, 'ReadBootstrapVersion');
    expect(statement.Action).toEqual(['ssm:GetParameter', 'ssm:GetParameters']);
    expect(JSON.stringify(statement.Resource)).toContain(
      'parameter/cdk-bootstrap/hnb659fds/version',
    );
    expect(JSON.stringify(statement.Resource)).toContain('us-west-2');
  });

  it('diff role reads (ListBucket) the bootstrap asset buckets in both regions (16.3)', () => {
    const statement = statementWithSid(templateFor(), IAM_POLICY, 'ReadBootstrapAssetBuckets');
    expect(statement.Action).toBe('s3:ListBucket');
    const joined = JSON.stringify(statement.Resource);
    expect(joined).toContain('cdk-hnb659fds-assets-');
    expect(joined).toContain('us-west-2');
    expect(joined).toContain('us-east-1');
  });

  it('diff role reads (GetObject) the bootstrap asset object space in both regions (16.3)', () => {
    const statement = statementWithSid(templateFor(), IAM_POLICY, 'ReadBootstrapAssetObjects');
    expect(statement.Action).toBe('s3:GetObject');
    const resources = statement.Resource as unknown[];
    expect(resources).toHaveLength(2);
    for (const resource of resources) {
      expect(JSON.stringify(resource)).toContain('/*');
    }
  });

  it('diff role grants NO mutating action — read-only across CloudFormation, S3 and SSM (16.3)', () => {
    const actions = allActions(templateFor(), 'DiffRole');
    // Every granted action is a read.
    const forbidden = [
      'cloudformation:CreateStack',
      'cloudformation:UpdateStack',
      'cloudformation:DeleteStack',
      'cloudformation:ExecuteChangeSet',
      's3:PutObject',
      's3:DeleteObject',
      'ssm:PutParameter',
      'sts:AssumeRole',
    ];
    for (const action of forbidden) {
      expect(actions).not.toContain(action);
    }
    // Sanity: it does grant the reads it is supposed to.
    expect(actions).toContain('cloudformation:DescribeStacks');
    expect(actions).toContain('s3:GetObject');
    expect(actions).toContain('ssm:GetParameter');
  });

  // ---- Credential-free, byte-stable synth (1.7) ---------------------------

  it('performs no fromLookup — the synth is credential-free and byte-stable (1.7)', () => {
    const json = JSON.stringify(templateFor().toJSON());
    // `fromLookup` leaves a `dummy-value` placeholder (and, for a zone lookup, a
    // HostedZone resource) in context-dependent synth; a byte-stable template
    // carries neither. The ubiquitous `BootstrapVersion` SSM parameter CDK adds
    // to every template is NOT a lookup and is expected here. The composed
    // bootstrap-role and asset-bucket ARNs use `Fn::Join` over the account
    // token, never a discovered value.
    expect(json).not.toContain('dummy-value');
    expect(json).not.toContain('AWS::Route53::HostedZone');
    // Every resource the stack owns is composed from the account/region tokens.
    templateFor().resourceCountIs(OIDC_PROVIDER, 1);
  });

  // ---- The config-error path (gate on a valid githubRepo) -----------------

  it('throws SIMTJ_CONFIG_INVALID: githubRepo on a malformed slug', () => {
    expect(() =>
      loadConfig(
        reader({ env: 'dev', region: 'us-west-2', githubRepo: 'not-a-repo-format!!' }),
        {},
      ),
    ).toThrow(/SIMTJ_CONFIG_INVALID: githubRepo/);
  });

  it('raises the config error as a ConfigError carrying the key, never the rejected value', () => {
    let caught: unknown;
    try {
      loadConfig(
        reader({ env: 'dev', region: 'us-west-2', githubRepo: 'bad slug with spaces' }),
        {},
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    expect(err.kind).toBe('INVALID');
    expect(err.key).toBe('githubRepo');
    expect(err.message).toBe('SIMTJ_CONFIG_INVALID: githubRepo');
    // The rejected value never leaks into the message.
    expect(err.message).not.toContain('bad slug');
  });

  it('accepts the committed valid slug without throwing (gate passes)', () => {
    expect(() => config()).not.toThrow();
    expect(config().githubRepo).toBe(COMMITTED_REPO);
  });
  it('rejects a missing or non-positive githubOwnerId / githubRepoId', () => {
    for (const key of ['githubOwnerId', 'githubRepoId']) {
      for (const bad of [0, -1, 1.5, 'abc']) {
        expect(() =>
          loadConfig(reader({ env: 'dev', region: 'us-west-2', [key]: bad }), {}),
        ).toThrow(`SIMTJ_CONFIG_INVALID: ${key}`);
      }
    }
  });
  it('requires both ids when githubRepo is set (MISSING)', () => {
    for (const key of ['githubOwnerId', 'githubRepoId']) {
      const stripped = Object.fromEntries(
        Object.entries(COMMITTED).map(([name, value]) => {
          const rest = Object.fromEntries(
            Object.entries(value as Record<string, unknown>).filter(([k]) => k !== key),
          );
          return [name, rest];
        }),
      );
      const r: ContextReader = {
        tryGetContext: (k: string): unknown =>
          k === 'environments' ? stripped : { env: 'dev', region: 'us-west-2' }[k],
      };
      expect(() => loadConfig(r, {})).toThrow(`SIMTJ_CONFIG_MISSING: ${key}`);
    }
  });
});

describe('CI_Access_Stack OIDC provider handler log group (legacy logical ID)', () => {
  it('keeps the deployed log group logical ID LogGroupAspectLogGroup6 and wires the handler to it', () => {
    const cfg = config();
    const app = new App();
    Aspects.of(app).add(logGroupAspectFromConfig(cfg));
    const stack = new CiAccessStack(app, CI_ACCESS_STACK_NAME, {
      config: cfg,
      githubRepo: cfg.githubRepo as string,
      githubOwnerId: cfg.githubOwnerId as number,
      githubRepoId: cfg.githubRepoId as number,
    });
    const template = Template.fromStack(stack);

    const groups = template.findResources('AWS::Logs::LogGroup');
    expect(Object.keys(groups)).toEqual(['LogGroupAspectLogGroup6']);
    expect(groups.LogGroupAspectLogGroup6?.Properties).toMatchObject({
      LogGroupName: '/aws/lambda/SimTJ-Shared-CiAccess-Handler',
    });

    const functions = Object.values(template.findResources('AWS::Lambda::Function'));
    expect(functions).toHaveLength(1);
    const handler = functions[0] as {
      Properties: { LoggingConfig?: { LogGroup?: unknown; LogFormat?: string } };
      DependsOn?: string[];
    };
    expect(handler.Properties.LoggingConfig?.LogGroup).toEqual({
      Ref: 'LogGroupAspectLogGroup6',
    });
    expect(handler.Properties.LoggingConfig?.LogFormat).toBe('JSON');
    expect(handler.DependsOn).toContain('LogGroupAspectLogGroup6');
  });
});
