// Feature: infrastructure-security, Property 21: The SUMO publish grant covers exactly the run topics of its Environment
//
// Property 21 (design "Correctness Properties"; Requirements 12.3, 8.6):
// the SUMO Fargate task's `iot:Publish` grant resolves, for an Environment E, to
// exactly the run topics of E — every concrete run topic of E matches the granted
// resource, while the same logical topic in the other Environment does not (8.6
// isolation), and a non-run topic under the same project is excluded (the grant
// is scoped to `.../runs/*`, 12.3).
//
// The granted pattern, re-derived here independently from the requirements and
// the design "Permission table" so the property never compares the renderer with
// itself:
//   - 12.3: the SUMO task publishes only to run topics under its project, i.e.
//     the IoT topic resource `topic/simtj/<env>/projects/*/runs/*`.
//   - 8.6: the `<env>` segment is the task's own Environment; a statement never
//     reaches another Environment's topics.
// Rendered through `toPolicyStatements` against an `ArnContext` for E and an
// account A in region R, that resource ARN is
//   arn:aws:iot:<R>:<A>:topic/simtj/<E>/projects/*/runs/*
// and the test reconstructs this expected string from scratch below.
//
// For generated `projectId` (a `prj-…` id) and `runId` (a `run-…` id) from the
// `@simtj/contracts` ID patterns, the concrete run topic ARN
//   arn:aws:iot:<R>:<A>:topic/simtj/<E>/projects/<projectId>/runs/<runId>
// MUST `iamGlobMatch` the granted resource; the same topic built for the OTHER
// Environment MUST NOT match (8.6); and a non-run topic
//   arn:aws:iot:<R>:<A>:topic/simtj/<E>/projects/<projectId>/other
// MUST NOT match, because the grant is runs-scoped (12.3).
//
// The match is asserted on the topic-resource portion of the ARN (everything
// after `topic/`) via `iamGlobMatch`, exactly as IAM evaluates an `iot:Publish`
// resource, and the ARN prefix (`arn:aws:iot:<R>:<A>:`) is checked to be shared
// so a cross-Environment ARN difference is attributed to the `<env>` segment, not
// to region or account.
//
// Validates: Requirements 12.3, 8.6

import { projectIdArbitrary, runIdArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EnvName } from '../../lib/config.js';
import { iamGlobMatch } from '../../lib/iam-match.js';
import {
  type ArnContext,
  type ArnResourceNames,
  PERMISSIONS,
  toPolicyStatements,
} from '../../lib/permissions.js';

const ENVS: readonly EnvName[] = ['dev', 'demo'];

/** The other Environment, for the 8.6 isolation half. */
function otherEnv(env: EnvName): EnvName {
  return env === 'dev' ? 'demo' : 'dev';
}

/**
 * A fully populated `ArnResourceNames`. Every field is required by the type, but
 * only the IoT-topic rendering is exercised here, so the name helpers return
 * obvious sentinels — the property asserts nothing about them.
 */
function names(): ArnResourceNames {
  const never = (): never => {
    throw new Error('unused name helper');
  };
  return {
    artifactBucket: 'bucket',
    projectsTable: 'projects',
    simulationsTable: 'simulations',
    userPoolId: 'pool',
    functionName: never,
    roleName: never,
    stateMachineName: never,
    agentRuntimeId: never,
    ecrRepoName: never,
    taskDefinitionFamily: never,
    simClusterName: 'cluster',
    ownLogGroupArn: 'arn:aws:logs:::log-group:own',
    bedrockModelArns: [],
    helperBedrockModelArns: [],
    helperMemoryArn: 'UNUSED_HELPER_MEMORY',
  };
}

/** An `ArnContext` for Environment `env`, region `region`, account `account`. */
function context(env: EnvName, region: string, account: string): ArnContext {
  return { partition: 'aws', region, account, env, names: names() };
}

/**
 * The single `iot:Publish` resource ARN granted to the `sumo-task` role for
 * `ctx`, read out of the rendered statements. Exactly one such statement/resource
 * must exist for the property to be meaningful.
 */
function sumoPublishResource(ctx: ArnContext): string {
  const entries = PERMISSIONS.filter((e) => e.component === 'sumo-task');
  const statements = toPolicyStatements(entries, ctx);
  const resources: string[] = [];
  for (const statement of statements) {
    const json = statement.toStatementJson() as {
      Action?: string | string[];
      Resource?: string | string[];
    };
    const actions = Array.isArray(json.Action) ? json.Action : [json.Action];
    if (!actions.includes('iot:Publish')) continue;
    const res = json.Resource;
    if (res === undefined) continue;
    resources.push(...(Array.isArray(res) ? res : [res]));
  }
  expect(resources).toHaveLength(1);
  const [only] = resources;
  if (only === undefined) throw new Error('no iot:Publish resource rendered');
  return only;
}

/**
 * The topic-resource portion of an `iot` ARN: everything after the shared
 * `arn:<partition>:iot:<region>:<account>:` prefix. Splitting on the first five
 * colons isolates the `topic/...` tail that IAM matches an `iot:Publish` resource
 * against.
 */
function iotArnPrefixAndTopic(arn: string): { prefix: string; topic: string } {
  // arn:aws:iot:<region>:<account>:<resource>  → 6 fields, resource may be empty.
  const idx = nthColon(arn, 5);
  return { prefix: arn.slice(0, idx + 1), topic: arn.slice(idx + 1) };
}

/** The index of the `n`-th `:` in `s` (0-based count), or -1 if absent. */
function nthColon(s: string, n: number): number {
  let count = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === ':') {
      if (count === n) return i;
      count += 1;
    }
  }
  return -1;
}

/** The expected granted topic ARN, reconstructed independently from 12.3/8.6. */
function expectedGrantedArn(env: EnvName, region: string, account: string): string {
  return `arn:aws:iot:${region}:${account}:topic/simtj/${env}/projects/*/runs/*`;
}

/** A concrete run-topic ARN for one project/run in `env`. */
function runTopicArn(
  env: EnvName,
  region: string,
  account: string,
  projectId: string,
  runId: string,
): string {
  return `arn:aws:iot:${region}:${account}:topic/simtj/${env}/projects/${projectId}/runs/${runId}`;
}

/** A concrete non-run topic ARN under the same project in `env`. */
function nonRunTopicArn(env: EnvName, region: string, account: string, projectId: string): string {
  return `arn:aws:iot:${region}:${account}:topic/simtj/${env}/projects/${projectId}/other`;
}

const regionArb = fc.constantFrom('us-west-2', 'eu-west-1', 'ap-south-1', 'us-east-1');
const accountArb = fc
  .array(fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9'), {
    minLength: 12,
    maxLength: 12,
  })
  .map((d) => d.join(''));

describe('Feature: infrastructure-security', () => {
  it('Property 21: The SUMO publish grant covers exactly the run topics of its Environment (Validates: Requirements 12.3, 8.6)', () => {
    const scenario = fc.record({
      env: fc.constantFrom(...ENVS),
      region: regionArb,
      account: accountArb,
      projectId: projectIdArbitrary,
      runId: runIdArbitrary,
    });

    fc.assert(
      fc.property(scenario, ({ env, region, account, projectId, runId }) => {
        const ctx = context(env, region, account);
        const granted = sumoPublishResource(ctx);

        // The rendered grant equals the independently reconstructed pattern.
        expect(granted).toBe(expectedGrantedArn(env, region, account));

        const grantedParts = iotArnPrefixAndTopic(granted);

        // 12.3: the concrete run topic of this Environment matches the grant.
        const own = runTopicArn(env, region, account, projectId, runId);
        const ownParts = iotArnPrefixAndTopic(own);
        expect(ownParts.prefix).toBe(grantedParts.prefix);
        expect(iamGlobMatch(grantedParts.topic, ownParts.topic)).toBe(true);

        // 8.6: the same logical topic in the OTHER Environment does not match.
        // The ARN prefix (region/account) is identical, so only the `<env>`
        // segment differs — the mismatch is Environment isolation, nothing else.
        const other = runTopicArn(otherEnv(env), region, account, projectId, runId);
        const otherParts = iotArnPrefixAndTopic(other);
        expect(otherParts.prefix).toBe(grantedParts.prefix);
        expect(iamGlobMatch(grantedParts.topic, otherParts.topic)).toBe(false);

        // 12.3: a non-run topic under the same project is runs-scoped out.
        const nonRun = nonRunTopicArn(env, region, account, projectId);
        const nonRunParts = iotArnPrefixAndTopic(nonRun);
        expect(nonRunParts.prefix).toBe(grantedParts.prefix);
        expect(iamGlobMatch(grantedParts.topic, nonRunParts.topic)).toBe(false);
      }),
    );
  });
});
