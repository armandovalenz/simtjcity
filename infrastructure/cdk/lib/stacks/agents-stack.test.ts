// `lib/stacks/agents-stack.test.ts` — the full `Template.fromStack` unit suite
// for the Agents_Stack (`SimTJ-<Env>-Agents`), task 13.2 (expands the task 13.1
// smoke block, consolidated into this one file).
//
// The stack hosts the two product-agent AgentCore runtimes — planning and
// evaluation — and the ECR repositories that hold their images (design
// "Agents_Stack", IS-16; Requirement 13). This suite pins every requirement in
// both Environments, synthesized from the committed `cdk.json` through the same
// `loadConfig(reader, {})` pattern as the other stack tests:
//
//   - exactly two `AWS::BedrockAgentCore::Runtime`, named `simtj_<env>_planning`
//     and `simtj_<env>_evaluation` (the 8.5 underscore exception, no hyphen),
//     container URI `<repo>@<digest>` (the `UNSET` placeholder at synth),
//     `NetworkMode: PUBLIC`, NO `AuthorizerConfiguration` (IAM SigV4 only, 13.7),
//     the header allowlist exactly `[ACCESS_TOKEN_HEADER]` (13.10), environment
//     `BEDROCK_MODEL_ID` = the inference profile id and `API_BASE_URL_PARAMETER`
//     = `/simtj/<env>/<agent>/apiBaseUrl`, and no table or bucket env (13.1,
//     IS-16);
//   - exactly two `AWS::ECR::Repository`, `simtj-<env>-planning` / `-evaluation`:
//     IMMUTABLE tags, scan on push, keep 10 images, RETAIN + no empty-on-delete
//     in demo / DESTROY + empty-on-delete in dev (5.13, 13.1, IS-6);
//   - the two runtime execution roles rendered from `PERMISSIONS`: Bedrock
//     invoke on exactly `cfg.bedrock.modelArns`, ECR pull on its own repo,
//     `ssm:GetParameter` on its own `/simtj/<env>/<agent>/apiBaseUrl`, and — the
//     AGENT_NO_DATA guarantee (13.8) — no `s3:`/`dynamodb:` or write action
//     anywhere on either runtime role;
//   - the own-log-group write scoped to
//     `/aws/bedrock-agentcore/runtimes/<id>-DEFAULT:*` and the
//     `PutRetentionPolicy` custom resource (30 d dev / 90 d demo) scoped to that
//     one group (13.4, 5.12);
//   - the exposed `runtimes.planning` / `runtimes.evaluation` references.

import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { ACCESS_TOKEN_HEADER, AgentsStack } from './agents-stack.js';
import { ImagesStack } from './images-stack.js';

type Env = 'dev' | 'demo';
type Agent = 'planning' | 'evaluation';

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

function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

function stackNameFor(env: Env): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Agents`;
}

function agentsStack(env: Env): AgentsStack {
  const app = new App();
  const config = configFor(env);
  const images = new ImagesStack(app, `${config.envPrefix}Images`, { config });
  return new AgentsStack(app, stackNameFor(env), {
    config,
    repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
  });
}

function templateFor(env: Env): Template {
  return Template.fromStack(agentsStack(env));
}

// ---------------------------------------------------------------------------
// Template helpers. A rendered ARN is usually a `Fn::Join` of literal fragments
// and CloudFormation intrinsics; `joinText` flattens the literal parts so a test
// can match on the resource path without caring about the token structure.
// ---------------------------------------------------------------------------

/** Concatenate the literal string fragments of a `Fn::Join` (ignoring tokens). */
function joinText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const parts = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
    return parts.map((p) => (typeof p === 'string' ? p : '')).join('');
  }
  return '';
}

/** Assert that `items` holds exactly one element and return it (narrowing). */
function only<T>(items: T[]): T {
  expect(items).toHaveLength(1);
  const [first] = items;
  if (first === undefined) throw new Error('expected exactly one element');
  return first;
}

/** Flatten a statement's `Action` (string or string[]) to a string array. */
function actionsOf(statement: { Action?: unknown }): string[] {
  const a = statement.Action;
  if (typeof a === 'string') return [a];
  if (Array.isArray(a)) return a.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Flatten a statement's `Resource` (string, intrinsic, or array) to literal text. */
function resourceTexts(statement: { Resource?: unknown }): string[] {
  const r = statement.Resource;
  if (Array.isArray(r)) return r.map(joinText);
  return [joinText(r)];
}

interface Statement {
  Action?: unknown;
  Resource?: unknown;
  Effect?: string;
}

interface PolicyResource {
  Properties: {
    PolicyDocument: { Statement: Statement[] };
    Roles?: Array<{ Ref?: string }>;
  };
}

/** The logical id of the runtime execution role for `agent` (matched by RoleName). */
function runtimeRoleLogicalId(template: Template, env: Env, agent: Agent): string {
  const roleName = `${configFor(env).envPrefix}${agent}-runtime-role`;
  const roles = template.findResources('AWS::IAM::Role');
  for (const [logicalId, role] of Object.entries(roles)) {
    const name = (role as { Properties?: { RoleName?: string } }).Properties?.RoleName;
    if (name === roleName) return logicalId;
  }
  throw new Error(`no runtime role found for ${agent} named ${roleName}`);
}

/** Every statement across the IAM policies attached to the `agent` runtime role. */
function runtimeRoleStatements(template: Template, env: Env, agent: Agent): Statement[] {
  const roleId = runtimeRoleLogicalId(template, env, agent);
  const policies = template.findResources('AWS::IAM::Policy');
  const out: Statement[] = [];
  for (const policy of Object.values(policies)) {
    const props = (policy as PolicyResource).Properties;
    const attached = (props.Roles ?? []).some((ref) => ref.Ref === roleId);
    if (attached) out.push(...props.PolicyDocument.Statement);
  }
  return out;
}

/** The two runtimes keyed by agent name, read straight from the template. */
function runtimeProps(
  template: Template,
): Record<Agent, Record<string, unknown> & { AgentRuntimeName?: string }> {
  const runtimes = template.findResources('AWS::BedrockAgentCore::Runtime');
  const out: Partial<Record<Agent, Record<string, unknown>>> = {};
  for (const runtime of Object.values(runtimes)) {
    const props = (runtime as { Properties: Record<string, unknown> }).Properties;
    const name = String(props['AgentRuntimeName']);
    if (name.endsWith('_planning')) out.planning = props;
    else if (name.endsWith('_evaluation')) out.evaluation = props;
  }
  if (out.planning === undefined || out.evaluation === undefined) {
    throw new Error('expected both planning and evaluation runtimes');
  }
  return out as Record<Agent, Record<string, unknown> & { AgentRuntimeName?: string }>;
}

const ENVS = ['dev', 'demo'] as const;
const AGENTS = ['planning', 'evaluation'] as const;

/** Data actions a runtime role must never carry (AGENT_NO_DATA, 13.1, 13.8). */
const FORBIDDEN_WRITE_ACTIONS = [
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
  'dynamodb:DeleteItem',
  'dynamodb:BatchWriteItem',
];

describe('Feature: infrastructure-security — Agents_Stack', () => {
  // ---- Stack identity ------------------------------------------------------

  it.each(ENVS)('names the stack SimTJ-<Env>-Agents in %s', (env) => {
    expect(agentsStack(env).stackName).toBe(stackNameFor(env));
  });

  // ---- AgentCore runtimes --------------------------------------------------

  it.each(ENVS)('creates exactly two AgentCore runtimes in %s', (env) => {
    templateFor(env).resourceCountIs('AWS::BedrockAgentCore::Runtime', 2);
  });

  it.each(ENVS)(
    'names the runtimes simtj_<env>_planning and simtj_<env>_evaluation (underscore, no hyphen) in %s',
    (env) => {
      const runtimes = runtimeProps(templateFor(env));
      expect(runtimes.planning.AgentRuntimeName).toBe(`simtj_${env}_planning`);
      expect(runtimes.evaluation.AgentRuntimeName).toBe(`simtj_${env}_evaluation`);
      for (const agent of AGENTS) {
        expect(String(runtimes[agent].AgentRuntimeName)).not.toContain('-');
      }
    },
  );

  // AgentCore validates the ECR pull grants at create time, so each runtime must
  // be created after the policy that carries them.
  it.each(ENVS)('orders each runtime after the policy holding its ECR pull grants in %s', (env) => {
    const template = templateFor(env);
    const runtimes = template.findResources('AWS::BedrockAgentCore::Runtime');
    const policies = template.findResources('AWS::IAM::Policy');
    for (const agent of AGENTS) {
      const roleId = runtimeRoleLogicalId(template, env, agent);
      const ecrPolicyIds = Object.entries(policies)
        .filter(([, policy]) => {
          const props = (policy as PolicyResource).Properties;
          const attached = (props.Roles ?? []).some((ref) => ref.Ref === roleId);
          return (
            attached &&
            props.PolicyDocument.Statement.some((s) => actionsOf(s).includes('ecr:BatchGetImage'))
          );
        })
        .map(([id]) => id);
      expect(ecrPolicyIds).toHaveLength(1);
      const runtime = Object.values(runtimes).find((r) =>
        String(
          (r as { Properties: { AgentRuntimeName?: string } }).Properties.AgentRuntimeName,
        ).endsWith(`_${agent}`),
      ) as { DependsOn?: string[] | string } | undefined;
      const dependsOn = [runtime?.DependsOn ?? []].flat();
      expect(dependsOn).toContain(ecrPolicyIds[0]);
    }
  });

  // AgentCore requires all three ECR actions at create time; the runtime must
  // depend on the policy that holds them, GetAuthorizationToken on "*" and the
  // pull actions on exactly its own repository.
  it.each(ENVS)('gives each runtime a DependsOn policy with all three ECR actions in %s', (env) => {
    const template = templateFor(env);
    const runtimes = template.findResources('AWS::BedrockAgentCore::Runtime');
    const policies = template.findResources('AWS::IAM::Policy');
    for (const agent of AGENTS) {
      const runtime = Object.values(runtimes).find((r) =>
        String(
          (r as { Properties: { AgentRuntimeName?: string } }).Properties.AgentRuntimeName,
        ).endsWith(`_${agent}`),
      ) as { DependsOn?: string[] | string } | undefined;
      const dependsOn = [runtime?.DependsOn ?? []].flat();
      const roleId = runtimeRoleLogicalId(template, env, agent);
      const policyId = only(
        dependsOn.filter((id) =>
          ((policies[id] as PolicyResource | undefined)?.Properties.Roles ?? []).some(
            (ref) => ref.Ref === roleId,
          ),
        ),
      );
      const statements = (policies[policyId] as PolicyResource).Properties.PolicyDocument.Statement;
      const auth = only(
        statements.filter((st) => actionsOf(st).includes('ecr:GetAuthorizationToken')),
      );
      expect(actionsOf(auth)).toEqual(['ecr:GetAuthorizationToken']);
      expect(resourceTexts(auth)).toEqual(['*']);
      const pull = only(statements.filter((st) => actionsOf(st).includes('ecr:BatchGetImage')));
      expect(actionsOf(pull).sort()).toEqual(['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer']);
      expect(resourceTexts(pull)).toHaveLength(1);
      expect(resourceTexts(pull)[0]).toMatch(new RegExp(`:repository/simtj-${env}-${agent}$`));
    }
  });
  it.each(ENVS)(
    'references the container image by <repo>@<digest> (UNSET placeholder) in %s',
    (env) => {
      const runtimes = runtimeProps(templateFor(env));
      for (const agent of AGENTS) {
        const artifact = runtimes[agent]['AgentRuntimeArtifact'] as {
          ContainerConfiguration: { ContainerUri: unknown };
        };
        const uri = joinText(artifact.ContainerConfiguration.ContainerUri);
        // The digest is `UNSET` at synth (A-12/IS-6); the `@<digest>` suffix is a
        // literal fragment of the Fn::Join even though the repo URI is a token.
        expect(uri).toContain(`@${configFor(env).images[agent]}`);
        expect(uri).toContain('@UNSET');
      }
    },
  );

  it.each(ENVS)('sets NetworkMode PUBLIC on both runtimes in %s', (env) => {
    const runtimes = runtimeProps(templateFor(env));
    for (const agent of AGENTS) {
      const network = runtimes[agent]['NetworkConfiguration'] as { NetworkMode?: string };
      expect(network.NetworkMode).toBe('PUBLIC');
    }
  });

  it.each(ENVS)('declares no AuthorizerConfiguration — IAM SigV4 only (13.7) in %s', (env) => {
    const runtimes = runtimeProps(templateFor(env));
    for (const agent of AGENTS) {
      expect(runtimes[agent]['AuthorizerConfiguration']).toBeUndefined();
    }
  });

  it.each(ENVS)(
    'sets the request header allowlist to exactly [ACCESS_TOKEN_HEADER] (13.10) in %s',
    (env) => {
      const runtimes = runtimeProps(templateFor(env));
      for (const agent of AGENTS) {
        const header = runtimes[agent]['RequestHeaderConfiguration'] as {
          RequestHeaderAllowlist?: string[];
        };
        expect(header.RequestHeaderAllowlist).toEqual([ACCESS_TOKEN_HEADER]);
      }
    },
  );

  it.each(ENVS)(
    'passes BEDROCK_MODEL_ID = inference profile id and API_BASE_URL_PARAMETER per agent, with no table/bucket env in %s',
    (env) => {
      const cfg = configFor(env);
      const runtimes = runtimeProps(templateFor(env));
      for (const agent of AGENTS) {
        const envVars = runtimes[agent]['EnvironmentVariables'] as Record<string, unknown>;
        expect(envVars['BEDROCK_MODEL_ID']).toBe(cfg.bedrock.inferenceProfileId);
        expect(envVars['API_BASE_URL_PARAMETER']).toBe(`/simtj/${env}/${agent}/apiBaseUrl`);
        // Exactly these two keys — never a table or bucket name (13.1, IS-16).
        expect(Object.keys(envVars).sort()).toEqual(['API_BASE_URL_PARAMETER', 'BEDROCK_MODEL_ID']);
        const serialized = JSON.stringify(envVars).toLowerCase();
        expect(serialized).not.toContain('table');
        expect(serialized).not.toContain('bucket');
      }
    },
  );

  // ---- ECR repositories: owned by the Images_Stack (IS-6) --------------------
  it.each(ENVS)('creates no ECR repository in %s (the Images_Stack owns them)', (env) => {
    templateFor(env).resourceCountIs('AWS::ECR::Repository', 0);
  });
  // ---- Runtime execution roles (rendered from PERMISSIONS) -----------------

  it.each(ENVS)(
    'grants bedrock:InvokeModel + InvokeModelWithResponseStream on exactly cfg.bedrock.modelArns to both roles in %s',
    (env) => {
      const cfg = configFor(env);
      for (const agent of AGENTS) {
        const statements = runtimeRoleStatements(templateFor(env), env, agent);
        const bedrock = only(
          statements.filter((s) => actionsOf(s).some((a) => a.startsWith('bedrock:'))),
        );
        expect(actionsOf(bedrock).sort()).toEqual([
          'bedrock:InvokeModel',
          'bedrock:InvokeModelWithResponseStream',
        ]);
        // Exactly the configured model ARNs — same list for both runtimes (13.8).
        expect(new Set(resourceTexts(bedrock))).toEqual(new Set(cfg.bedrock.modelArns));
      }
    },
  );

  it.each(ENVS)(
    'grants ECR pull (BatchGetImage + GetDownloadUrlForLayer) on its own repository to each role in %s',
    (env) => {
      for (const agent of AGENTS) {
        const statements = runtimeRoleStatements(templateFor(env), env, agent);
        const ecr = only(statements.filter((s) => actionsOf(s).includes('ecr:BatchGetImage')));
        const actions = actionsOf(ecr);
        expect(actions.sort()).toEqual(['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer']);
        const resource = resourceTexts(ecr).join(' ');
        expect(resource).toContain(`repository/simtj-${env}-${agent}`);
      }
    },
  );

  it.each(ENVS)(
    'grants ssm:GetParameter on its own /simtj/<env>/<agent>/apiBaseUrl parameter only in %s',
    (env) => {
      for (const agent of AGENTS) {
        const statements = runtimeRoleStatements(templateFor(env), env, agent);
        const ssm = only(statements.filter((s) => actionsOf(s).includes('ssm:GetParameter')));
        const resource = resourceTexts(ssm).join(' ');
        expect(resource).toContain(`parameter/simtj/${env}/${agent}/apiBaseUrl`);
        // The planning role never sees evaluation's parameter and vice versa.
        const other: Agent = agent === 'planning' ? 'evaluation' : 'planning';
        expect(resource).not.toContain(`/${other}/apiBaseUrl`);
      }
    },
  );

  it.each(ENVS)(
    'carries no s3: / dynamodb: action and no write action on either runtime role (AGENT_NO_DATA, 13.8) in %s',
    (env) => {
      const template = templateFor(env);
      for (const agent of AGENTS) {
        const statements = runtimeRoleStatements(template, env, agent);
        const actions = statements.flatMap(actionsOf);
        expect(actions.length).toBeGreaterThan(0);
        for (const action of actions) {
          expect(action.startsWith('s3:')).toBe(false);
          expect(action.startsWith('dynamodb:')).toBe(false);
          expect(FORBIDDEN_WRITE_ACTIONS).not.toContain(action);
        }
      }
    },
  );

  // ---- Own-log-group write and retention custom resource -------------------

  it.each(ENVS)(
    'scopes each role own-log-group write to /aws/bedrock-agentcore/runtimes/<id>-DEFAULT:* (13.4) in %s',
    (env) => {
      for (const agent of AGENTS) {
        const statements = runtimeRoleStatements(templateFor(env), env, agent);
        const logStatement = only(
          statements.filter((s) => actionsOf(s).includes('logs:CreateLogStream')),
        );
        expect(actionsOf(logStatement).sort()).toEqual([
          'logs:CreateLogStream',
          'logs:PutLogEvents',
        ]);
        const resource = resourceTexts(logStatement).join(' ');
        expect(resource).toContain('/aws/bedrock-agentcore/runtimes/');
        expect(resource).toContain('-DEFAULT:*');
      }
    },
  );

  it.each(ENVS)(
    'creates two PutRetentionPolicy custom resources scoped to the runtime log groups in %s',
    (env) => {
      const template = templateFor(env);
      const resources = template.findResources('Custom::SimtjRuntimeLogRetention');
      expect(Object.keys(resources)).toHaveLength(2);
      for (const resource of Object.values(resources)) {
        const create = joinText(
          (resource as { Properties: { Create: unknown } }).Properties.Create,
        );
        expect(create).toContain('"action":"putRetentionPolicy"');
        expect(create).toContain('/aws/bedrock-agentcore/runtimes/');
        expect(create).toContain('-DEFAULT');
      }
      // The provider policy grants only logs:PutRetentionPolicy, scoped to the
      // runtime log group (no wildcard resource) — one per agent.
      const policies = template.findResources('AWS::IAM::Policy');
      const retentionPolicies = Object.values(policies).filter((policy) =>
        (policy as PolicyResource).Properties.PolicyDocument.Statement.some((s) =>
          actionsOf(s).includes('logs:PutRetentionPolicy'),
        ),
      );
      expect(retentionPolicies).toHaveLength(2);
      for (const policy of retentionPolicies) {
        for (const statement of (policy as PolicyResource).Properties.PolicyDocument.Statement) {
          // Only the one scoped action — never a wildcard resource.
          expect(actionsOf(statement)).toEqual(['logs:PutRetentionPolicy']);
          const resource = resourceTexts(statement).join(' ');
          expect(resource).toContain('/aws/bedrock-agentcore/runtimes/');
          expect(resource).toContain('-DEFAULT:*');
          expect(resource).not.toBe('*');
        }
      }
    },
  );

  it('sets the runtime-log retention to 30 days in dev', () => {
    const resources = templateFor('dev').findResources('Custom::SimtjRuntimeLogRetention');
    for (const resource of Object.values(resources)) {
      const create = joinText((resource as { Properties: { Create: unknown } }).Properties.Create);
      expect(create).toContain('"retentionInDays":30');
    }
  });

  it('sets the runtime-log retention to 90 days in demo', () => {
    const resources = templateFor('demo').findResources('Custom::SimtjRuntimeLogRetention');
    for (const resource of Object.values(resources)) {
      const create = joinText((resource as { Properties: { Create: unknown } }).Properties.Create);
      expect(create).toContain('"retentionInDays":90');
    }
  });

  // ---- Exposed runtime references ------------------------------------------

  it.each(ENVS)(
    'exposes typed runtime references { arn, id, repository, executionRole } in %s',
    (env) => {
      const stack = agentsStack(env);
      for (const agent of AGENTS) {
        const ref = stack.runtimes[agent];
        expect(ref.arn).toBeDefined();
        expect(ref.id).toBeDefined();
        expect(ref.repository).toBeDefined();
        expect(ref.executionRole).toBeDefined();
      }
    },
  );
});
