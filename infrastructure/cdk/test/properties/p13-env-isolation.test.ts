// Feature: infrastructure-security, Property 13: No statement crosses Environments
//
// Property 13 (design "Correctness Properties"; Requirements 8.6): every ARN and
// every condition value `toPolicyStatements(PERMISSIONS, ctx)` renders for one
// Environment's `ArnContext` is scoped to that Environment alone. A `dev` render
// never names a `demo` resource and never carries the `demo` env-scoped SSM path
// or IoT topic, and a `demo` render never names a `dev` resource — so no single
// statement can grant access across the Environment boundary.
//
// The check is built from scratch here. The fixture `ArnResourceNames` stamps the
// current Environment into every physical name (dev names carry `dev`/`Dev`, demo
// names carry `demo`/`Demo`), and the renderer stamps `ctx.env` into the
// `/simtj/<env>/` SSM parameter paths and the `simtj/<env>/` IoT topics. The
// reference tokens below are the OTHER Environment's physical names plus its
// env-scoped `/simtj/<other>/` and `simtj/<other>/` path fragments. The property
// asserts no rendered resource ARN or condition value contains any of them, and
// that the current Environment's own scope marker is present wherever a token is.
//
// The generators vary the Environment (`dev`, `demo`) and the partition, region
// and account the ARNs are built against, with the physical names parameterized
// by Environment, so the isolation holds for any account/region/partition triple
// and in both directions.
//
// Validates: Requirements 8.6

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EnvName } from '../../lib/config.js';
import type { ArnContext, ArnResourceNames } from '../../lib/permissions.js';
import { PERMISSIONS, toPolicyStatements } from '../../lib/permissions.js';

const ENVS: readonly EnvName[] = ['dev', 'demo'];

/** The mixed-case Environment marker that every physical name carries (8.5). */
function marker(env: EnvName): string {
  return env === 'dev' ? 'Dev' : 'Demo';
}

/**
 * Physical names for `env`, each stamped with the Environment so a name belonging
 * to one Environment can never be mistaken for the other's. The lowercase
 * `simtj-<env>-` prefix carries the lowercase marker; the mixed-case names carry
 * `Dev`/`Demo`; the SSM paths and IoT topics pick up `ctx.env` inside the
 * renderer. Every field is required, matching `ArnResourceNames`.
 */
function namesFor(env: EnvName): ArnResourceNames {
  const m = marker(env); // 'Dev' | 'Demo'
  return {
    artifactBucket: `simtj-${env}-artifacts`,
    projectsTable: `SimTJ-${m}-Projects`,
    simulationsTable: `SimTJ-${m}-Simulations`,
    userPoolId: `simtj-${env}-pool`,
    functionName: (id) => `simtj-${env}-${id}`,
    roleName: (id) => `simtj-${env}-${id}-role`,
    stateMachineName: (name) => `SimTJ-${m}-${name}`,
    agentRuntimeId: (agent) => `simtj_${env}_${agent}`,
    ecrRepoName: (repo) => `simtj-${env}-${repo}`,
    taskDefinitionFamily: (job) => `simtj-${env}-${job}`,
    simClusterName: `simtj-${env}-sim`,
    // The own log group ARN is stamped with the Environment too, since it is
    // rendered verbatim into the role's statements.
    ownLogGroupArn: `arn:aws:logs:us-west-2:111111111111:log-group:/aws/lambda/simtj-${env}:*`,
    bedrockModelArns: [
      `arn:aws:bedrock:us-west-2:111111111111:inference-profile/simtj-${env}-claude`,
    ],
    helperBedrockModelArns: [
      `arn:aws:bedrock:us-west-2:111111111111:inference-profile/simtj-${env}-helper`,
    ],
    helperMemoryArn: `arn:aws:bedrock-agentcore:us-west-2:111111111111:memory/simtj_${env}_helper_memory-AbC1234567`,
    helperGuardrailArn: `arn:aws:bedrock:us-west-2:111111111111:guardrail/gr-${env}`,
    helperGuardrailVersionArn: `arn:aws:bedrock:us-west-2:111111111111:guardrail/gr-${env}:1`,
  };
}

/**
 * The scope tokens that belong to `env` alone: its mixed-case marker, its
 * lowercase prefix, and its env-scoped SSM and IoT path fragments. If any of the
 * OTHER Environment's tokens appears in a render, a statement crossed the
 * boundary.
 */
function envTokens(env: EnvName): readonly string[] {
  return [
    `SimTJ-${marker(env)}-`, // mixed-case physical-name prefix
    `simtj-${env}-`, // lowercase physical-name prefix
    `simtj_${env}_`, // AgentCore runtime prefix
    `/simtj/${env}/`, // env-scoped SSM parameter path
    `simtj/${env}/`, // env-scoped IoT topic path
  ];
}

/** Flatten a condition block to the list of its string values. */
function conditionValues(
  condition: Record<string, Record<string, string | string[]>> | undefined,
): string[] {
  if (condition === undefined) return [];
  const out: string[] = [];
  for (const keys of Object.values(condition)) {
    for (const value of Object.values(keys)) {
      if (typeof value === 'string') out.push(value);
      else out.push(...value);
    }
  }
  return out;
}

/** A twelve-digit account number. */
const account = fc
  .array(fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9'), {
    minLength: 12,
    maxLength: 12,
  })
  .map((d) => d.join(''));

const partition = fc.constantFrom('aws', 'aws-cn', 'aws-us-gov');
const region = fc.constantFrom('us-west-2', 'us-east-1', 'eu-west-1', 'ap-south-1');

describe('Feature: infrastructure-security', () => {
  it('Property 13: No statement crosses Environments (Validates: Requirements 8.6)', () => {
    const scenario = fc.record({
      env: fc.constantFrom(...ENVS),
      partition,
      region,
      account,
    });

    fc.assert(
      fc.property(scenario, (s) => {
        const ctx: ArnContext = {
          partition: s.partition,
          region: s.region,
          account: s.account,
          env: s.env,
          names: namesFor(s.env),
        };
        const other: EnvName = s.env === 'dev' ? 'demo' : 'dev';
        const foreignTokens = envTokens(other);
        const ownTokens = envTokens(s.env);

        const statements = toPolicyStatements(PERMISSIONS, ctx);
        // The real table always renders at least one statement.
        expect(statements.length).toBeGreaterThan(0);

        for (const statement of statements) {
          const json = statement.toStatementJson() as {
            Resource?: string | string[];
            Condition?: Record<string, Record<string, string | string[]>>;
          };
          const resources =
            json.Resource === undefined
              ? []
              : Array.isArray(json.Resource)
                ? json.Resource
                : [json.Resource];
          const values = [...resources, ...conditionValues(json.Condition)];

          for (const value of values) {
            // No token of the other Environment ever appears.
            for (const token of foreignTokens) {
              expect(value.includes(token)).toBe(false);
            }
            // Any value that carries an Environment scope marker carries this
            // Environment's, never a bare or foreign one.
            const carriesOwnMarker = ownTokens.some((token) => value.includes(token));
            const looksEnvScoped =
              value.includes('simtj') || value.includes('SimTJ') || value.includes('/simtj/');
            if (looksEnvScoped) {
              expect(carriesOwnMarker).toBe(true);
            }
          }
        }
      }),
    );
  });
});
