// `lib/stacks/observability-stack.test.ts` — the full `Template.fromStack` unit
// suite for the Observability_Stack (`SimTJ-<Env>-Observability`), task 19.2. It
// synthesizes the stack for `dev` and `demo` from the committed `cdk.json`
// through the same `loadConfig(reader, {})` pattern the sibling stack tests use,
// building every upstream stack as a typed prop exactly as `bin/app.ts` wires
// them (Network, Storage, Metadata, Cost, Auth, Agents, Simulation, Realtime,
// Api), then the Observability_Stack on top.
//
// The Observability_Stack is the alarm plane of one Environment (design
// "Observability_Stack"; Requirements 18.1–18.5, 20.11, 22.9, 14.30). This
// suite pins, for both Environments unless a case is inherently env-specific:
//
//   - the single alarm topic `SimTJ-<Env>-Alarms`, its TLS-only topic policy
//     (the `aws:SecureTransport=false` publish deny) and one email subscription
//     per `alertEmails` address (18.1);
//   - the total alarm count DERIVED from the real function inventory —
//     `2 * functionCount + 16` — so the assertion tracks the function list and
//     is not a hardcoded 70 (18.1–18.5, 20.11, 22.9, 14.30);
//   - every alarm's threshold, period and statistic against the design alarm
//     table, metric by metric;
//   - every alarm carries `TreatMissingData: notBreaching` and its single
//     `AlarmActions` entry is the alarm topic — with no `OKActions` and no
//     second action anywhere (design "all → alarm topic, TreatMissingData:
//     notBreaching");
//   - the SES reputation alarm NAMES state the account-wide scope (R-13);
//   - the synth is credential-free and byte-stable (1.7): no `fromLookup`,
//     SSM-parameter-lookup or AZ-lookup markers in the rendered template.

import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { AgentsStack } from './agents-stack.js';
import { ImagesStack } from './images-stack.js';
import { ApiStack } from './api-stack.js';
import { AuthStack } from './auth-stack.js';
import { CostStack } from './cost-stack.js';
import { MetadataStack } from './metadata-stack.js';
import { NetworkStack } from './network-stack.js';
import { ObservabilityStack } from './observability-stack.js';
import { RealtimeStack } from './realtime-stack.js';
import { SimulationStack } from './simulation-stack.js';
import { StorageStack } from './storage-stack.js';

type Env = 'dev' | 'demo';

const ENVS = ['dev', 'demo'] as const;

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

function configFor(env: Env, top: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2', ...top }), {});
}

const prefixWord = (env: Env): string => (env === 'dev' ? 'Dev' : 'Demo');
const lowerWord = (env: Env): string => (env === 'dev' ? 'dev' : 'demo');

/**
 * Build the Observability_Stack with its real upstream stacks as typed props,
 * exactly as `bin/app.ts` does, and return it together with the concatenated
 * function list so a test can derive the expected alarm count from the actual
 * inventory rather than a magic number.
 */
function buildObservability(
  env: Env,
  top: Record<string, unknown> = {},
): { stack: ObservabilityStack; functionCount: number } {
  const config = configFor(env, top);
  const prefix = config.envPrefix;
  const app = new App();

  const auth = new AuthStack(app, `${prefix}Auth`, { config });
  const images = new ImagesStack(app, `${prefix}Images`, { config });
  const agents = new AgentsStack(app, `${prefix}Agents`, {
    config,
    repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
  });
  const network = new NetworkStack(app, `${prefix}Network`, { config });
  const storage = new StorageStack(app, `${prefix}Storage`, { config });
  const metadata = new MetadataStack(app, `${prefix}Metadata`, { config });
  const cost = new CostStack(app, `${prefix}Cost`, { config });
  const simulation = new SimulationStack(app, `${prefix}Simulation`, {
    config,
    sumoRepository: images.sumoRepository,
    ownerSpec: 'simulation-lifecycle',
    vpc: network.vpc,
    taskSecurityGroup: network.taskSecurityGroup,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    limits: cost.limits,
    iotDataEndpoint: 'a1b2c3d4e5f6g7-ats.iot.us-west-2.amazonaws.com',
  });
  const realtime = new RealtimeStack(app, `${prefix}Realtime`, {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });
  const api = new ApiStack(app, `${prefix}Api`, {
    config,
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    runFunctions: {
      runCreate: simulation.functionsById['run-create'].fn,
      runRead: simulation.functionsById['run-read'].fn,
      runCancel: simulation.functionsById['run-cancel'].fn,
    },
    jobStateMachineArns: {
      networkPrep: simulation.networkPrepStateMachine.stateMachine.stateMachineArn,
      demandBuild: simulation.demandBuildStateMachine.stateMachine.stateMachineArn,
    },
    agents: agents.runtimes,
  });

  // The exact `functions` list bin/app.ts concatenates for the per-function
  // Errors/Throttles alarms (Auth, Simulation, Realtime, Api), in that order.
  const functions = [
    ...auth.functions,
    ...simulation.functions,
    ...realtime.functions,
    ...api.functions,
  ];

  const projectDeleteOnFailureQueue = api.projectDeleteWorker.onFailureQueue;
  if (projectDeleteOnFailureQueue === undefined) {
    throw new Error('project-delete-worker has no on-failure queue — cannot wire the 22.9 alarm');
  }

  const stack = new ObservabilityStack(app, `${prefix}Observability`, {
    config,
    runStateMachine: simulation.runStateMachine.stateMachine,
    networkPrepStateMachine: simulation.networkPrepStateMachine.stateMachine,
    demandBuildStateMachine: simulation.demandBuildStateMachine.stateMachine,
    functions,
    httpApiId: api.httpApi.apiId,
    apiStageName: api.defaultStage.stageName,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    preTokenTrigger: auth.preTokenTrigger,
    helperFunction: api.functionsById['helper'],
    sesConfigurationSetName: auth.configurationSetName,
    projectDeleteOnFailureQueue,
  });

  return { stack, functionCount: functions.length };
}

function templateFor(env: Env, top: Record<string, unknown> = {}): Template {
  return Template.fromStack(buildObservability(env, top).stack);
}

// ---------------------------------------------------------------------------
// Template helpers.
// ---------------------------------------------------------------------------

interface AlarmProps {
  AlarmName: string;
  AlarmDescription?: string;
  ComparisonOperator?: string;
  Threshold?: number;
  Period?: number;
  Statistic?: string;
  ExtendedStatistic?: string;
  EvaluationPeriods?: number;
  MetricName?: string;
  Namespace?: string;
  TreatMissingData?: string;
  AlarmActions?: unknown[];
  OKActions?: unknown[];
  Metrics?: Array<{
    Id: string;
    Expression?: string;
    ReturnData?: boolean;
    MetricStat?: {
      Period?: number;
      Stat?: string;
      Metric?: { MetricName?: string; Namespace?: string };
    };
  }>;
}

/** Every `AWS::CloudWatch::Alarm` property block, keyed by its `AlarmName`. */
function alarmsByName(template: Template): Map<string, AlarmProps> {
  const out = new Map<string, AlarmProps>();
  for (const alarm of Object.values(template.findResources('AWS::CloudWatch::Alarm'))) {
    const props = (alarm as { Properties: AlarmProps }).Properties;
    out.set(props.AlarmName, props);
  }
  return out;
}

/** Narrow an optional alarm to defined, failing the test with the alarm name if absent. */
function alarm(alarms: Map<string, AlarmProps>, name: string): AlarmProps {
  const found = alarms.get(name);
  if (found === undefined) throw new Error(`no alarm named ${name}`);
  return found;
}

/** The logical id of the single SNS topic (the alarm topic). */
function alarmTopicLogicalId(template: Template): string {
  const topics = Object.keys(template.findResources('AWS::SNS::Topic'));
  expect(topics).toHaveLength(1);
  const [id] = topics;
  if (id === undefined) throw new Error('no alarm topic');
  return id;
}

describe('Feature: infrastructure-security — Observability_Stack', () => {
  // ---- Stack identity ------------------------------------------------------

  it('names the stack SimTJ-Dev-Observability / SimTJ-Demo-Observability', () => {
    expect(buildObservability('dev').stack.stackName).toBe('SimTJ-Dev-Observability');
    expect(buildObservability('demo').stack.stackName).toBe('SimTJ-Demo-Observability');
  });

  it('creates no Lambda, state machine, table, bucket or queue — only the alarm plane', () => {
    // The stack reads upstream references and attaches alarms; it must not
    // recreate any monitored resource of its own.
    for (const env of ENVS) {
      const template = templateFor(env);
      template.resourceCountIs('AWS::Lambda::Function', 0);
      template.resourceCountIs('AWS::StepFunctions::StateMachine', 0);
      template.resourceCountIs('AWS::DynamoDB::Table', 0);
      template.resourceCountIs('AWS::S3::Bucket', 0);
      template.resourceCountIs('AWS::SQS::Queue', 0);
    }
  });

  // ---- The alarm topic (18.1) ----------------------------------------------

  it.each(ENVS)('creates exactly one SNS alarm topic SimTJ-<Env>-Alarms in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::SNS::Topic', 1);
    template.hasResourceProperties('AWS::SNS::Topic', {
      TopicName: `SimTJ-${prefixWord(env)}-Alarms`,
    });
  });

  it.each(ENVS)('gives the alarm topic a TLS-only publish-deny topic policy in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::SNS::TopicPolicy', 1);
    template.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Deny',
            Action: 'sns:Publish',
            Principal: '*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          },
        ],
      },
    });
  });

  it.each(ENVS)('subscribes each alertEmails address to the topic by email in %s', (env) => {
    const template = templateFor(env);
    const cfg = configFor(env);
    template.resourceCountIs('AWS::SNS::Subscription', cfg.cost.alertEmails.length);
    for (const address of cfg.cost.alertEmails) {
      template.hasResourceProperties('AWS::SNS::Subscription', {
        Protocol: 'email',
        Endpoint: address,
      });
    }
  });

  it.each(ENVS)('exposes the topic and the flat alarms list on the construct in %s', (env) => {
    const { stack, functionCount } = buildObservability(env);
    expect(stack.alarmTopic).toBeDefined();
    expect(stack.alarms.length).toBe(2 * functionCount + 16);
  });

  // ---- Total alarm count derived from the function inventory ---------------

  it.each(ENVS)(
    'creates exactly 2*functionCount + 14 alarms, derived from the real function list in %s',
    (env) => {
      const { functionCount } = buildObservability(env);
      // 2 per-function (Errors + Throttles) + 6 state-machine (3 × Failed +
      // TimedOut) + 1 API 5xx + 2 DynamoDB throttle + 1 Pre_Token p95 Duration
      // + 3 SES (BounceRate, ComplaintRate, Send) + 1 project-delete queue
      // + 2 AI Helper (p95 Duration, helper_agent.failed count).
      const expected = 2 * functionCount + 16;
      templateFor(env).resourceCountIs('AWS::CloudWatch::Alarm', expected);
    },
  );

  it.each(ENVS)('builds one Errors and one Throttles alarm for every function in %s', (env) => {
    const { functionCount } = buildObservability(env);
    const alarms = alarmsByName(templateFor(env));
    const names = [...alarms.keys()];
    const errorAlarms = names.filter((n) => /^SimTJ-\w+-Fn-.+-Errors$/.test(n));
    const throttleAlarms = names.filter((n) => /^SimTJ-\w+-Fn-.+-Throttles$/.test(n));
    expect(errorAlarms).toHaveLength(functionCount);
    expect(throttleAlarms).toHaveLength(functionCount);
  });

  // ---- Every alarm action is the single alarm topic, notBreaching ----------

  it.each(ENVS)(
    'gives every alarm TreatMissingData notBreaching, exactly one action — the alarm topic — and no OKActions in %s',
    (env) => {
      const template = templateFor(env);
      const topicId = alarmTopicLogicalId(template);
      const alarms = alarmsByName(template);
      expect(alarms.size).toBeGreaterThan(0);
      for (const [name, props] of alarms) {
        expect(props.TreatMissingData, `${name} TreatMissingData`).toBe('notBreaching');
        expect(props.EvaluationPeriods, `${name} EvaluationPeriods`).toBe(1);
        expect(props.AlarmActions, `${name} AlarmActions`).toEqual([{ Ref: topicId }]);
        // No OK actions — the design wires alarm actions only, to the one topic.
        expect(props.OKActions, `${name} OKActions`).toBeUndefined();
      }
    },
  );

  it.each(ENVS)('never references a second SNS topic in any alarm action in %s', (env) => {
    const template = templateFor(env);
    const topicId = alarmTopicLogicalId(template);
    for (const props of alarmsByName(template).values()) {
      for (const action of props.AlarmActions ?? []) {
        expect(action).toEqual({ Ref: topicId });
      }
    }
  });

  // ---- State-machine alarms (18.2, IR-009, IR-010) -------------------------

  it.each(ENVS)(
    'alarms each state machine on ExecutionsFailed and ExecutionsTimedOut >= 1 / 300s Sum in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      const word = prefixWord(env);
      for (const label of ['Run', 'NetworkPrep', 'DemandBuild']) {
        for (const [metric, suffix] of [
          ['ExecutionsFailed', 'ExecutionsFailed'],
          ['ExecutionsTimedOut', 'ExecutionsTimedOut'],
        ] as const) {
          const a = alarm(alarms, `SimTJ-${word}-Sfn-${label}-${suffix}`);
          expect(a.Namespace).toBe('AWS/States');
          expect(a.MetricName).toBe(metric);
          expect(a.Threshold).toBe(1);
          expect(a.Period).toBe(300);
          expect(a.Statistic).toBe('Sum');
          expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
        }
      }
    },
  );

  // ---- Per-function alarms (18.3) ------------------------------------------

  it.each(ENVS)(
    'builds the per-function Errors/Throttles alarms at >= 1 / 300s Sum in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      const word = prefixWord(env);
      // Spot-check a representative function present across the inventory; the
      // count test above guarantees one pair for every function.
      for (const [suffix, metric] of [
        ['Errors', 'Errors'],
        ['Throttles', 'Throttles'],
      ] as const) {
        const a = alarm(alarms, `SimTJ-${word}-Fn-project-${suffix}`);
        expect(a.Namespace).toBe('AWS/Lambda');
        expect(a.MetricName).toBe(metric);
        expect(a.Threshold).toBe(1);
        expect(a.Period).toBe(300);
        expect(a.Statistic).toBe('Sum');
        expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
      }
      // Every per-function alarm shares the same threshold/period/statistic.
      for (const [name, a] of alarms) {
        if (/^SimTJ-\w+-Fn-.+-(Errors|Throttles)$/.test(name)) {
          expect(a.Namespace, name).toBe('AWS/Lambda');
          expect(a.Threshold, name).toBe(1);
          expect(a.Period, name).toBe(300);
          expect(a.Statistic, name).toBe('Sum');
          expect(a.ComparisonOperator, name).toBe('GreaterThanOrEqualToThreshold');
        }
      }
    },
  );

  it.each(ENVS)(
    'includes the Pre_Token_Trigger Errors alarm in the per-function loop in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      expect(alarms.has(`SimTJ-${prefixWord(env)}-Fn-pre-token-Errors`)).toBe(true);
      expect(alarms.has(`SimTJ-${prefixWord(env)}-Fn-pre-token-Throttles`)).toBe(true);
    },
  );

  // ---- API 5xx error-rate alarm (18.4) -------------------------------------

  it.each(ENVS)('alarms the API 5xx rate as a MathExpression > 5 over 300s in %s', (env) => {
    const alarms = alarmsByName(templateFor(env));
    const a = alarm(alarms, `SimTJ-${prefixWord(env)}-Api-5xxErrorRate`);
    expect(a.Threshold).toBe(5);
    expect(a.ComparisonOperator).toBe('GreaterThanThreshold');
    // The expression and its two component metrics live in `Metrics`.
    const metrics = a.Metrics ?? [];
    const expr = metrics.find((m) => m.Expression !== undefined);
    expect(expr?.Expression).toBe('100 * m5xx / mCount');
    expect(expr?.ReturnData).toBe(true);

    const m5xx = metrics.find((m) => m.Id === 'm5xx');
    const mCount = metrics.find((m) => m.Id === 'mCount');
    for (const m of [m5xx, mCount]) {
      expect(m?.MetricStat?.Metric?.Namespace).toBe('AWS/ApiGatewayV2');
      expect(m?.MetricStat?.Period).toBe(300);
      expect(m?.MetricStat?.Stat).toBe('Sum');
      expect(m?.ReturnData).toBe(false);
    }
    expect(m5xx?.MetricStat?.Metric?.MetricName).toBe('5xx');
    expect(mCount?.MetricStat?.Metric?.MetricName).toBe('Count');
  });

  // ---- DynamoDB throttle alarms (18.5) -------------------------------------

  it.each(ENVS)('alarms ThrottledRequests >= 1 / 300s Sum once per table in %s', (env) => {
    const alarms = alarmsByName(templateFor(env));
    const word = prefixWord(env);
    for (const label of ['Projects', 'Simulations']) {
      const a = alarm(alarms, `SimTJ-${word}-Ddb-${label}-ThrottledRequests`);
      expect(a.Namespace).toBe('AWS/DynamoDB');
      expect(a.MetricName).toBe('ThrottledRequests');
      expect(a.Threshold).toBe(1);
      expect(a.Period).toBe(300);
      expect(a.Statistic).toBe('Sum');
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
    }
  });

  // ---- Pre_Token_Trigger p95 Duration alarm (20.11) ------------------------

  it.each(ENVS)('alarms the Pre_Token_Trigger p95 Duration > 1000 ms over 900s in %s', (env) => {
    const alarms = alarmsByName(templateFor(env));
    const a = alarm(alarms, `SimTJ-${prefixWord(env)}-PreToken-DurationP95`);
    expect(a.Namespace).toBe('AWS/Lambda');
    expect(a.MetricName).toBe('Duration');
    expect(a.Threshold).toBe(1000);
    expect(a.Period).toBe(900);
    // p95 renders as an ExtendedStatistic, not a named Statistic.
    expect(a.ExtendedStatistic).toBe('p95');
    expect(a.Statistic).toBeUndefined();
    expect(a.ComparisonOperator).toBe('GreaterThanThreshold');
  });

  // ---- SES alarms (14.30) --------------------------------------------------

  it.each(ENVS)('alarms the account-level SES bounce rate >= 0.05 / 300s Maximum in %s', (env) => {
    const alarms = alarmsByName(templateFor(env));
    const a = alarm(alarms, `SimTJ-${prefixWord(env)}-SES-AccountBounceRate`);
    expect(a.Namespace).toBe('AWS/SES');
    expect(a.MetricName).toBe('Reputation.BounceRate');
    expect(a.Threshold).toBe(0.05);
    expect(a.Period).toBe(300);
    expect(a.Statistic).toBe('Maximum');
    expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
  });

  it.each(ENVS)(
    'alarms the account-level SES complaint rate >= 0.001 / 300s Maximum in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      const a = alarm(alarms, `SimTJ-${prefixWord(env)}-SES-AccountComplaintRate`);
      expect(a.Namespace).toBe('AWS/SES');
      expect(a.MetricName).toBe('Reputation.ComplaintRate');
      expect(a.Threshold).toBe(0.001);
      expect(a.Period).toBe(300);
      expect(a.Statistic).toBe('Maximum');
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
    },
  );

  it.each(ENVS)(
    'alarms the configuration-set Send sum over 86400s > sesDailySendAlarmThreshold in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      const cfg = configFor(env);
      const a = alarm(alarms, `SimTJ-${prefixWord(env)}-SES-ConfigSetDailySend`);
      expect(a.Namespace).toBe('AWS/SES');
      expect(a.MetricName).toBe('Send');
      expect(a.Threshold).toBe(cfg.ses.dailySendAlarmThreshold);
      expect(a.Period).toBe(86400);
      expect(a.Statistic).toBe('Sum');
      expect(a.ComparisonOperator).toBe('GreaterThanThreshold');
    },
  );

  it.each(ENVS)(
    'dimensions the daily-send alarm on this Environment configuration set in %s',
    (env) => {
      templateFor(env).hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: `SimTJ-${prefixWord(env)}-SES-ConfigSetDailySend`,
        Dimensions: [
          { Name: 'ses:configuration-set', Value: `simtj-${lowerWord(env)}-auth-email` },
        ],
      });
    },
  );

  it.each(ENVS)(
    'states the account-wide scope in the two SES reputation alarm names (R-13) in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      for (const metric of ['BounceRate', 'ComplaintRate']) {
        const name = `SimTJ-${prefixWord(env)}-SES-Account${metric}`;
        const a = alarm(alarms, name);
        // Both the NAME and the description carry "Account" so the shared scope
        // is unmistakable to an operator (R-13).
        expect(name).toContain('Account');
        expect(a.AlarmDescription ?? '').toContain('Account');
      }
    },
  );

  // ---- Project-deletion failure alarm (22.9) -------------------------------

  it.each(ENVS)(
    'alarms NumberOfMessagesSent >= 1 / 300s Sum on the project-delete queue in %s',
    (env) => {
      const alarms = alarmsByName(templateFor(env));
      const a = alarm(alarms, `SimTJ-${prefixWord(env)}-ProjectDeletion-Failures`);
      expect(a.Namespace).toBe('AWS/SQS');
      expect(a.MetricName).toBe('NumberOfMessagesSent');
      expect(a.Threshold).toBe(1);
      expect(a.Period).toBe(300);
      expect(a.Statistic).toBe('Sum');
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
    },
  );

  // ---- AI Helper alarms (IR-045) -------------------------------------------
  it.each(ENVS)(
    'alarms the helper Lambda p95 Duration above 24000 ms over 300 s and sends it to the alarm topic in %s',
    (env) => {
      const template = templateFor(env);
      const a = alarm(alarmsByName(template), `SimTJ-${prefixWord(env)}-Helper-DurationP95`);
      expect(a.Namespace).toBe('AWS/Lambda');
      expect(a.MetricName).toBe('Duration');
      expect(a.ExtendedStatistic).toBe('p95');
      expect(a.Threshold).toBe(24_000);
      expect(a.Period).toBe(300);
      expect(a.ComparisonOperator).toBe('GreaterThanThreshold');
      expect(a.TreatMissingData).toBe('notBreaching');
      expect(JSON.stringify(a)).toContain(alarmTopicLogicalId(template));
    },
  );
  it.each(ENVS)(
    'counts helper_agent.failed with a JSON metric filter and alarms at >= 5 per 300 s in %s',
    (env) => {
      const template = templateFor(env);
      const filters = Object.values(template.findResources('AWS::Logs::MetricFilter')).map(
        (r) =>
          (
            r as {
              Properties: {
                FilterPattern: string;
                MetricTransformations: {
                  MetricNamespace: string;
                  MetricName: string;
                  MetricValue: string;
                  DefaultValue: number;
                }[];
              };
            }
          ).Properties,
      );
      expect(filters).toHaveLength(1);
      const [filter] = filters;
      expect(filter?.FilterPattern).toBe('{ $.message = "helper_agent.failed" }');
      expect(filter?.MetricTransformations).toEqual([
        {
          MetricNamespace: `SimTJ/${env}/Helper`,
          MetricName: 'HelperAgentFailed',
          MetricValue: '1',
          DefaultValue: 0,
        },
      ]);
      const a = alarm(alarmsByName(template), `SimTJ-${prefixWord(env)}-Helper-AgentFailed`);
      expect(a.Namespace).toBe(`SimTJ/${env}/Helper`);
      expect(a.MetricName).toBe('HelperAgentFailed');
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(5);
      expect(a.Period).toBe(300);
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
      expect(a.TreatMissingData).toBe('notBreaching');
      expect(JSON.stringify(a)).toContain(alarmTopicLogicalId(template));
    },
  );
  // ---- Credential-free / byte-stable synth (1.7) ---------------------------

  it.each(ENVS)('synthesizes with no fromLookup / context-lookup markers in %s', (env) => {
    const raw = JSON.stringify(templateFor(env).toJSON());
    // The credential-requiring context-lookup fingerprints: `fromLookup` itself,
    // the `dummy-value-for-*` placeholders a failed lookup leaves in the context,
    // the `SsmParameterValue` resolver id a `valueFromLookup` emits, and the
    // `Fn::GetAZs` AZ lookup. The universal CDK `BootstrapVersion` template
    // parameter (type `AWS::SSM::Parameter::Value<String>`) is NOT a lookup — it
    // is byte-stable and resolved at deploy, so it is not in this list.
    for (const marker of ['fromLookup', 'SsmParameterValue', 'Fn::GetAZs', 'dummy-value-for']) {
      expect(raw).not.toContain(marker);
    }
  });
});
