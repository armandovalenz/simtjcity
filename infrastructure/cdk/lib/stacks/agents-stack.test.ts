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
import {
  ACCESS_TOKEN_HEADER,
  AgentsStack,
  HELPER_MEMORY_EVENT_EXPIRY_DAYS,
  HELPER_MEMORY_NAMESPACES,
} from './agents-stack.js';
import { HELPER_MEMORY_ACTIONS } from '../permissions.js';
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

interface GuardrailProps {
  Name: string;
  BlockedInputMessaging: string;
  BlockedOutputsMessaging: string;
  ContentPolicyConfig: { FiltersConfig: Array<Record<string, string>> };
  SensitiveInformationPolicyConfig: {
    PiiEntitiesConfig: Array<Record<string, string>>;
    RegexesConfig: Array<Record<string, string>>;
  };
}
interface Statement {
  Action?: unknown;
  Resource?: unknown;
  Effect?: string;
  Condition?: unknown;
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
    'passes BEDROCK_MODEL_ID = inference profile id, API_BASE_URL_PARAMETER, SIMTJ_ENV_NAME and AWS_REGION per agent, with no table/bucket env in %s',
    (env) => {
      const cfg = configFor(env);
      const runtimes = runtimeProps(templateFor(env));
      for (const agent of AGENTS) {
        const envVars = runtimes[agent]['EnvironmentVariables'] as Record<string, unknown>;
        expect(envVars['BEDROCK_MODEL_ID']).toBe(cfg.bedrock.inferenceProfileId);
        expect(envVars['API_BASE_URL_PARAMETER']).toBe(`/simtj/${env}/${agent}/apiBaseUrl`);
        expect(envVars['SIMTJ_ENV_NAME']).toBe(env);
        expect(envVars['AWS_REGION']).toBe(cfg.region);
        // Exactly these keys — never a table or bucket name (13.1, IS-16). The planning
        // runtime also carries the two AI Helper variables (IR-045).
        expect(Object.keys(envVars).sort()).toEqual(
          [
            'API_BASE_URL_PARAMETER',
            'AWS_REGION',
            'BEDROCK_MODEL_ID',
            'SIMTJ_ENV_NAME',
            ...(agent === 'planning'
              ? [
                  'HELPER_GUARDRAIL_ID',
                  'HELPER_GUARDRAIL_VERSION',
                  'HELPER_MEMORY_ID',
                  'HELPER_MODEL_ID',
                  'SPIN_DELEGATION_ENABLED',
                ]
              : []),
          ].sort(),
        );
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
        const invokes = statements.filter((s) =>
          actionsOf(s).some((a) => a.startsWith('bedrock:')),
        );
        // The planning runtime also holds the Helper statements: its model invoke (always a
        // separate statement, because it carries the guardrail condition) and ApplyGuardrail.
        expect(invokes).toHaveLength(agent === 'planning' ? 3 : 1);
        const bedrock = invokes.find(
          (s) =>
            s.Condition === undefined &&
            new Set(resourceTexts(s)).has(cfg.bedrock.modelArns[0] ?? ''),
        );
        expect(bedrock).toBeDefined();
        expect(actionsOf(bedrock ?? {}).sort()).toEqual([
          'bedrock:InvokeModel',
          'bedrock:InvokeModelWithResponseStream',
        ]);
        // Exactly the configured model ARNs — same list for both runtimes (13.8).
        expect(new Set(resourceTexts(bedrock ?? {}))).toEqual(new Set(cfg.bedrock.modelArns));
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

  // ---- Own-log-group write and explicit runtime log group -------------------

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
    'creates one explicit LogGroup per runtime named from the runtime id, no retention custom resource in %s',
    (env) => {
      const template = templateFor(env);
      const groups = Object.values(template.findResources('AWS::Logs::LogGroup'));
      expect(groups).toHaveLength(2);
      const names = groups.map((g) =>
        JSON.stringify((g as { Properties: { LogGroupName: unknown } }).Properties.LogGroupName),
      );
      for (const agent of ['Planning', 'Evaluation']) {
        const expected = JSON.stringify({
          'Fn::Join': [
            '',
            [
              '/aws/bedrock-agentcore/runtimes/',
              {
                'Fn::GetAtt': [
                  Object.keys(template.findResources('AWS::BedrockAgentCore::Runtime')).find((k) =>
                    k.startsWith(`${agent}Runtime`),
                  ),
                  'AgentRuntimeId',
                ],
              },
              '-DEFAULT',
            ],
          ],
        });
        expect(names).toContain(expected);
      }
      expect(Object.keys(template.findResources('Custom::LogRetention'))).toHaveLength(0);
      expect(Object.keys(template.findResources('Custom::SimtjRuntimeLogRetention'))).toHaveLength(
        0,
      );
      expect(Object.keys(template.findResources('AWS::Lambda::Function'))).toHaveLength(0);
    },
  );

  it('sets runtime log group retention to 30 days and DESTROY removal in dev', () => {
    const groups = templateFor('dev').findResources('AWS::Logs::LogGroup');
    for (const group of Object.values(groups)) {
      expect(
        (group as { Properties: { RetentionInDays: number } }).Properties.RetentionInDays,
      ).toBe(30);
      expect((group as { DeletionPolicy?: string }).DeletionPolicy).toBe('Delete');
    }
  });

  it('sets runtime log group retention to 90 days in demo', () => {
    const groups = templateFor('demo').findResources('AWS::Logs::LogGroup');
    expect(Object.keys(groups)).toHaveLength(2);
    for (const group of Object.values(groups)) {
      expect(
        (group as { Properties: { RetentionInDays: number } }).Properties.RetentionInDays,
      ).toBe(90);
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

  // ---- AI Helper memory, model and runtime grants (IR-045) -------------------
  it.each(ENVS)('creates one AgentCore Memory with expiry and three strategies in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::BedrockAgentCore::Memory', 1);
    template.hasResourceProperties('AWS::BedrockAgentCore::Memory', {
      Name: `simtj_${env}_helper_memory`,
      EventExpiryDuration: HELPER_MEMORY_EVENT_EXPIRY_DAYS,
      MemoryStrategies: [
        {
          SummaryMemoryStrategy: {
            Name: 'helper_summary',
            NamespaceTemplates: ['/simtj/helper/actors/{actorId}/summaries/{sessionId}/'],
          },
        },
        {
          SemanticMemoryStrategy: {
            Name: 'helper_semantic',
            NamespaceTemplates: ['/simtj/helper/actors/{actorId}/semantic/'],
          },
        },
        {
          UserPreferenceMemoryStrategy: {
            Name: 'helper_preference',
            NamespaceTemplates: ['/simtj/helper/actors/{actorId}/preferences/'],
          },
        },
      ],
    });
    // The exported constants are the ones the template carries (and the Python agent mirrors).
    expect(Object.values(HELPER_MEMORY_NAMESPACES)).toEqual([
      '/simtj/helper/actors/{actorId}/summaries/{sessionId}/',
      '/simtj/helper/actors/{actorId}/semantic/',
      '/simtj/helper/actors/{actorId}/preferences/',
    ]);
  });
  it.each(ENVS)(
    'passes HELPER_MEMORY_ID and HELPER_MODEL_ID to the planning runtime only in %s',
    (env) => {
      const cfg = configFor(env);
      const runtimes = runtimeProps(templateFor(env));
      const planning = runtimes.planning['EnvironmentVariables'] as Record<string, unknown>;
      expect(planning['HELPER_MODEL_ID']).toBe(cfg.bedrock.helperInferenceProfileId);
      expect(JSON.stringify(planning['HELPER_MEMORY_ID'])).toContain('HelperMemory');
      expect(planning['AWS_REGION']).toBe(cfg.region);
      const evaluation = runtimes.evaluation['EnvironmentVariables'] as Record<string, unknown>;
      expect(evaluation['HELPER_MEMORY_ID']).toBeUndefined();
      expect(evaluation['HELPER_MODEL_ID']).toBeUndefined();
      expect(evaluation['HELPER_GUARDRAIL_ID']).toBeUndefined();
      expect(evaluation['HELPER_GUARDRAIL_VERSION']).toBeUndefined();
    },
  );
  it.each(ENVS)('passes SPIN_DELEGATION_ENABLED from config to planning only in %s', (env) => {
    const cfg = configFor(env);
    const runtimes = runtimeProps(templateFor(env));
    const planning = runtimes.planning['EnvironmentVariables'] as Record<string, unknown>;
    const evaluation = runtimes.evaluation['EnvironmentVariables'] as Record<string, unknown>;
    expect(planning['SPIN_DELEGATION_ENABLED']).toBe(String(cfg.spinDelegationEnabled));
    // The committed values: on in dev, off in demo.
    expect(planning['SPIN_DELEGATION_ENABLED']).toBe(env === 'dev' ? 'true' : 'false');
    expect(evaluation['SPIN_DELEGATION_ENABLED']).toBeUndefined();
  });
  // ---- AI Helper guardrail (IR-045) ----------------------------------------
  it.each(ENVS)('creates the Helper guardrail with the required filters in %s', (env) => {
    const template = templateFor(env);
    const guardrails = Object.values(template.findResources('AWS::Bedrock::Guardrail'));
    expect(guardrails).toHaveLength(1);
    const p = (guardrails[0] as { Properties: GuardrailProps }).Properties;
    expect(p.Name).toBe(`SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-HelperGuardrail`);
    // Neutral, bilingual blocked messages that name no rule, model or policy.
    for (const text of [p.BlockedInputMessaging, p.BlockedOutputsMessaging]) {
      expect(text).toContain(' / ');
      expect(text.length).toBeLessThanOrEqual(500);
      expect(text).not.toMatch(/guardrail|filter|policy|model|bedrock|arn:/i);
    }
    const filters = p.ContentPolicyConfig.FiltersConfig;
    const attack = filters.find((f) => f['Type'] === 'PROMPT_ATTACK');
    expect(attack).toEqual({
      Type: 'PROMPT_ATTACK',
      InputStrength: 'HIGH',
      OutputStrength: 'NONE',
    });
    expect(filters.map((f) => f['Type']).sort()).toEqual(
      ['HATE', 'INSULTS', 'MISCONDUCT', 'PROMPT_ATTACK', 'SEXUAL', 'VIOLENCE'].sort(),
    );
    const pii = p.SensitiveInformationPolicyConfig.PiiEntitiesConfig;
    const action = (type: string): string | undefined =>
      pii.find((e) => e['Type'] === type)?.['Action'];
    expect(action('EMAIL')).toBe('ANONYMIZE');
    expect(action('PHONE')).toBe('ANONYMIZE');
    for (const type of ['AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'PASSWORD']) {
      expect(action(type)).toBe('BLOCK');
    }
    const regexes = p.SensitiveInformationPolicyConfig.RegexesConfig;
    expect(regexes.map((r) => r['Name']).sort()).toEqual(['bearer-token', 'jwt-like-token']);
    expect(regexes.every((r) => r['Action'] === 'BLOCK')).toBe(true);
    // A pattern that matches a JWT and a bearer header, and nothing in ordinary prose.
    const jwt = new RegExp(
      String(regexes.find((r) => r['Name'] === 'jwt-like-token')?.['Pattern']),
    );
    const bearer = new RegExp(
      String(regexes.find((r) => r['Name'] === 'bearer-token')?.['Pattern']),
    );
    // Samples are assembled at runtime so no token-shaped literal sits in source.
    const b64url = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
    const jwtSample = [
      b64url(JSON.stringify({ alg: 'HS256' })),
      b64url(JSON.stringify({ sub: '1234' })),
      b64url('not-a-real-signature'),
    ].join('.');
    expect(jwtSample.startsWith('eyJ')).toBe(true);
    const bearerSample = ['Authorization:', ['bEaReR', 'abcDEF0123456789._~+/=-x'].join(' ')].join(
      ' ',
    );
    expect(jwt.test(jwtSample)).toBe(true);
    expect(bearer.test(bearerSample)).toBe(true);
    expect(jwt.test('Reverse the direction of Avenida Revolución')).toBe(false);
    expect(bearer.test('The bus bearer of the route is not a token')).toBe(false);
  });
  it.each(ENVS)(
    'pins the Helper guardrail version and passes both ids to the runtime in %s',
    (env) => {
      const template = templateFor(env);
      const versions = template.findResources('AWS::Bedrock::GuardrailVersion');
      expect(Object.keys(versions)).toHaveLength(1);
      const [versionId] = Object.keys(versions);
      expect(versionId).toMatch(/^HelperGuardrailVersion[0-9a-f]{8}$/);
      const props = (versions[versionId ?? ''] as { Properties: Record<string, unknown> })
        .Properties;
      expect(JSON.stringify(props['GuardrailIdentifier'])).toContain('HelperGuardrail');
      const planning = runtimeProps(template).planning['EnvironmentVariables'] as Record<
        string,
        unknown
      >;
      expect(JSON.stringify(planning['HELPER_GUARDRAIL_ID'])).toContain('GuardrailId');
      expect(JSON.stringify(planning['HELPER_GUARDRAIL_VERSION'])).toContain(versionId);
      expect(JSON.stringify(planning['HELPER_GUARDRAIL_VERSION'])).toContain('Version');
    },
  );
  it.each(ENVS)(
    'scopes ApplyGuardrail to the guardrail ARN and conditions Helper model invoke on the pinned version in %s',
    (env) => {
      const cfg = configFor(env);
      const planning = runtimeRoleStatements(templateFor(env), env, 'planning');
      const apply = only(planning.filter((s) => actionsOf(s).includes('bedrock:ApplyGuardrail')));
      expect(actionsOf(apply)).toEqual(['bedrock:ApplyGuardrail']);
      const applyResource = JSON.stringify(apply.Resource);
      expect(applyResource).toContain('HelperGuardrail');
      expect(applyResource).not.toContain('*');
      const model = planning.find(
        (s) =>
          s.Condition !== undefined &&
          new Set(resourceTexts(s)).has(cfg.bedrock.helperModelArns?.[0] ?? ''),
      );
      expect(model).toBeDefined();
      const condition = JSON.stringify(model?.Condition);
      expect(condition).toContain('StringEquals');
      expect(condition).toContain('bedrock:GuardrailIdentifier');
      // The condition value is `<guardrail ARN>:<pinned version>`.
      expect(condition).toContain('HelperGuardrail');
      expect(condition).toContain('Version');
      // The planner model grant stays unconditioned and the evaluation runtime has no guardrail grant.
      const evaluation = runtimeRoleStatements(templateFor(env), env, 'evaluation');
      expect(evaluation.some((s) => actionsOf(s).includes('bedrock:ApplyGuardrail'))).toBe(false);
    },
  );
  it('defaults the dev Helper model to us.anthropic.claude-haiku-4-5-20251001-v1:0 on exact ARNs', () => {
    const cfg = configFor('dev');
    expect(cfg.bedrock.helperInferenceProfileId).toBe(
      'us.anthropic.claude-haiku-4-5-20251001-v1:0',
    );
    expect(cfg.bedrock.helperModelArns).toEqual([
      'arn:aws:bedrock:us-west-2:925307898120:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0',
      'arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0',
      'arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0',
      'arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0',
    ]);
  });
  it.each(ENVS)(
    'grants the planning runtime the Helper model and Memory, exactly, in %s',
    (env) => {
      const cfg = configFor(env);
      const planning = runtimeRoleStatements(templateFor(env), env, 'planning');
      const model = planning.find(
        (s) =>
          s.Condition !== undefined &&
          new Set(resourceTexts(s)).has(cfg.bedrock.helperModelArns?.[0] ?? ''),
      );
      expect(model).toBeDefined();
      expect(actionsOf(model ?? {}).sort()).toEqual([
        'bedrock:InvokeModel',
        'bedrock:InvokeModelWithResponseStream',
      ]);
      expect(new Set(resourceTexts(model ?? {}))).toEqual(new Set(cfg.bedrock.helperModelArns));
      const memory = only(
        planning.filter((s) => actionsOf(s).includes('bedrock-agentcore:CreateEvent')),
      );
      expect(actionsOf(memory).sort()).toEqual([...HELPER_MEMORY_ACTIONS].sort());
      expect(actionsOf(memory)).toContain('bedrock-agentcore:DeleteEvent');
      const resources = resourceTexts(memory);
      expect(resources).toHaveLength(1);
      expect(resources[0]).not.toContain('*');
      expect(JSON.stringify(memory.Resource)).toContain('HelperMemory');
      // The evaluation runtime holds neither.
      const evaluation = runtimeRoleStatements(templateFor(env), env, 'evaluation');
      for (const statement of evaluation) {
        expect(actionsOf(statement).some((a) => a.startsWith('bedrock-agentcore:'))).toBe(false);
      }
    },
  );
  it.each(ENVS)(
    'keeps the planning runtime ssm:GetParameter and no S3 or DynamoDB in %s',
    (env) => {
      const planning = runtimeRoleStatements(templateFor(env), env, 'planning');
      expect(planning.some((s) => actionsOf(s).includes('ssm:GetParameter'))).toBe(true);
      for (const statement of planning) {
        for (const action of actionsOf(statement)) {
          expect(action.startsWith('s3:') || action.startsWith('dynamodb:')).toBe(false);
        }
      }
    },
  );
});
