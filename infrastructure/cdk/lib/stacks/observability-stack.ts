// `lib/stacks/observability-stack.ts` — the Observability_Stack
// (`SimTJ-<Env>-Observability`).
//
// The alarm plane of one Environment (design "Observability_Stack";
// Requirements 18.1–18.5, 20.11, 22.9, 14.30). It owns one SNS alarm topic
// `SimTJ-<Env>-Alarms` and the CloudWatch alarms the design's alarm table
// fixes. Every alarm action is an `SnsAction` to that one topic and every alarm
// sets `TreatMissingData.NOT_BREACHING`, so a metric with no data points (the
// steady state for an error/throttle/failure metric) never flips an alarm to
// ALARM on absence alone (design "all → alarm topic, TreatMissingData:
// notBreaching").
//
// This stack creates no new Lambda, state machine, table, bucket or queue: it
// only reads the typed references the upstream stacks expose and attaches
// alarms to the metrics those resources already emit. `bin/app.ts` constructs
// it LAST — after the Web_Stack, before the aspects and `app.synth()` — and
// passes every reference as a typed prop, so no stack reads CDK context here
// and no `fromLookup`/`tryGetContext` appears (Stack task checklist).
//
// The alarm set (design alarm table):
//
//   - Run / job state machines (18.2, IR-009, IR-010): `ExecutionsFailed` ≥ 1
//     and `ExecutionsTimedOut` ≥ 1 over 5 min on each of the run, NetworkPrep
//     and DemandBuild machines, via `StateMachine.metricFailed()` /
//     `metricTimedOut()` on the underlying machine.
//   - Per `ComponentFunction` (18.3): `Errors` ≥ 1 and `Throttles` ≥ 1 over
//     5 min for EVERY function across the Auth, Simulation, Realtime and Api
//     stacks (the concatenated `functions` lists). The Pre_Token_Trigger's
//     `Errors` alarm is included here; its extra p95 `Duration` alarm is added
//     in the Pre_Token section.
//   - API 5xx (18.4): a `MathExpression` `100 * m5xx / mCount` > 5 over 5 min on
//     the HTTP API's `$default` stage (AWS/ApiGatewayV2 `5xx`/`Count`).
//   - DynamoDB throttles (18.5): `ThrottledRequests` summed over operations ≥ 1
//     over 5 min, one alarm per table (Projects, Simulations).
//   - Pre_Token_Trigger (20.11): p95 `Duration` > 1,000 ms over 15 min. (The
//     `Errors` ≥ 1 over 5 min alarm the design row names is already produced by
//     the per-function loop above, so it is not duplicated here.)
//   - SES (14.30): the account-level `AWS/SES` `Reputation.BounceRate` ≥ 0.05
//     and `Reputation.ComplaintRate` ≥ 0.001 (no dimension — these are
//     account-wide and shared with the Kork_App and the sibling Environment,
//     R-13, so the alarm NAMES say "Account"), plus the configuration-set
//     `Send` sum over 24 h > `sesDailySendAlarmThreshold` (dimensioned on
//     `ses:configuration-set` = this Environment's set).
//   - AI Helper (IR-045): p95 `Duration` of the `helper` Lambda over 5 min above
//     `HELPER_P95_DURATION_MS` (close to the 29 s route guard), and a CloudWatch
//     Logs metric filter on the sanitized `helper_agent.failed` log line with a
//     count alarm. The `helper` Lambda's Errors and Throttles alarms come from
//     the per-function loop. AgentCore Runtime metrics are not alarmed: see
//     docs/runbooks/ai-helper.md.
//   - Project-deletion failures (22.9): `AWS/SQS` `NumberOfMessagesSent` ≥ 1
//     summed over 5 min on the `project-delete-worker` on-failure queue.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Observability` via the `p()` helper in
// `bin/app.ts`, typed props only, no `fromLookup`, no `tryGetContext`. The alarm
// topic uses SSE with the AWS-managed SNS key (`masterKey` omitted) and a
// TLS-only policy (`enforceSSL: true`), exactly the Email_Events_Topic pattern
// in `auth-stack.ts`, with one `EmailSubscription` per `alertEmails` address.
// Its name is checked by `checkPhysicalName('mixedCase', …)`. Any cdk-nag
// finding this stack trips is registered under the `Observability` key in
// `lib/nag-suppressions.ts` with a specific reason — nothing is suppressed
// globally.

import { Duration } from 'aws-cdk-lib';
import {
  Alarm,
  ComparisonOperator,
  MathExpression,
  Metric,
  type IMetric,
  Stats,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import type { IStateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';

import type { ComponentFunction } from '../constructs/component-function.js';
import { checkPhysicalName } from '../naming.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** The standard alarm period for every rate/count alarm but the Pre_Token p95 (5 min). */
const FIVE_MINUTES = Duration.minutes(5);

/** The Pre_Token_Trigger p95 Duration evaluation window (15 min, 20.11). */
const FIFTEEN_MINUTES = Duration.minutes(15);

/** The SES configuration-set `Send` evaluation window (24 h, 14.30). */
const ONE_DAY = Duration.hours(24);

/** The Pre_Token_Trigger p95 Duration threshold, in milliseconds (20.11). */
const PRE_TOKEN_P95_MS = 1_000;

/** The API 5xx error-rate threshold, in percent (18.4). */
const API_5XX_PERCENT = 5;

/** The SES account-level bounce-rate alarm threshold (14.30). */
const SES_BOUNCE_RATE = 0.05;

/** The SES account-level complaint-rate alarm threshold (14.30). */
const SES_COMPLAINT_RATE = 0.001;

/**
 * The `helper` Lambda p95 Duration alarm threshold, in milliseconds. The Lambda times out at 29 s
 * (the route guard) and gives up on the planning runtime at 25 s (`HELPER_AGENT_TIMEOUT_MS`), so a
 * p95 above 24 s means more than 1 request in 20 is hitting the agent timeout. A hypothesis until
 * latency is measured on dev (runbook).
 */
const HELPER_P95_DURATION_MS = 24_000;

/** Sanitized failure-category log message of the `helper` Lambda (IR-045). */
const HELPER_FAILED_LOG_MESSAGE = 'helper_agent.failed';

/** `helper_agent.failed` lines per 5 minutes that raise the alarm. A hypothesis to tune on dev. */
const HELPER_FAILED_THRESHOLD = 5;

/** The CloudWatch dimension name for a SES configuration set (matches auth-stack). */
const SES_CONFIG_SET_DIMENSION = 'ses:configuration-set' as const;

/**
 * Props for the Observability_Stack: the shared config plus the typed
 * references the alarms attach to. Every reference is produced by a stack
 * `bin/app.ts` constructs before this one, so no cross-stack export is created
 * beyond the ones CDK derives from these props.
 */
export interface ObservabilityStackProps extends SimtjStackProps {
  /** The run state machine `SimTJ-<Env>-Run` (Simulation_Stack, 18.2). */
  readonly runStateMachine: IStateMachine;
  /** The network-prep state machine `SimTJ-<Env>-NetworkPrep` (Simulation_Stack, IR-009). */
  readonly networkPrepStateMachine: IStateMachine;
  /** The demand-build state machine `SimTJ-<Env>-DemandBuild` (Simulation_Stack, IR-010). */
  readonly demandBuildStateMachine: IStateMachine;
  /**
   * Every `ComponentFunction` across the Auth, Simulation, Realtime and Api
   * stacks, concatenated by `bin/app.ts`. The per-function Errors/Throttles
   * alarms (18.3) are built for each one, including the Pre_Token_Trigger.
   */
  readonly functions: readonly ComponentFunction[];
  /** The HTTP API id (`api.httpApi.apiId`) for the 5xx MathExpression (18.4). */
  readonly httpApiId: string;
  /** The `$default` stage name (`api.defaultStage.stageName`) for the 5xx metric (18.4). */
  readonly apiStageName: string;
  /** The Projects_Table (Metadata_Stack) for its throttle alarm (18.5). */
  readonly projectsTable: ITableV2;
  /** The Simulations_Table (Metadata_Stack) for its throttle alarm (18.5). */
  readonly simulationsTable: ITableV2;
  /** The Pre_Token_Trigger (Auth_Stack) for the p95 Duration alarm (20.11). */
  readonly preTokenTrigger: ComponentFunction;
  /** The `helper` Lambda (Api_Stack) for its duration alarm and log metric filter (IR-045). */
  readonly helperFunction: ComponentFunction;
  /** The SES configuration-set name (Auth_Stack `configurationSetName`, 14.30). */
  readonly sesConfigurationSetName: string;
  /**
   * The `project-delete-worker` on-failure SQS queue (Api_Stack
   * `projectDeleteWorker.onFailureQueue`, 22.9). A message landing here means a
   * project deletion failed every retry.
   */
  readonly projectDeleteOnFailureQueue: IQueue;
}

/**
 * The alarm plane of one Environment (design "Observability_Stack"). Owns the
 * alarm topic and every alarm the design table fixes; exposes `alarmTopic` and
 * the flat `alarms` list the colocated test (task 19.2) reads.
 */
export class ObservabilityStack extends SimtjStack {
  /** The SNS alarm topic `SimTJ-<Env>-Alarms` (18.1). */
  readonly alarmTopic: ITopic;

  /** Every alarm this stack created, in creation order (test reads the count). */
  readonly alarms: readonly Alarm[];

  /** The SnsAction shared by every alarm (one topic, 18.1). */
  private readonly alarmAction: SnsAction;

  /** Accumulates alarms as they are created so `this.alarms` is the full set. */
  private readonly created: Alarm[] = [];

  constructor(scope: Construct, name: string, props: ObservabilityStackProps) {
    // `bin/app.ts` passes `p('Observability')` = `SimTJ-<Env>-Observability`;
    // `SimtjStack` sets it as the stack name and asserts the `SimTJ-` prefix.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env } = config;

    // 1. Alarm topic ----------------------------------------------------------
    //
    // `SimTJ-<Env>-Alarms`: SSE with the AWS-managed SNS key (`masterKey`
    // omitted → AWS-managed key) and a TLS-only topic policy (`enforceSSL`),
    // the Email_Events_Topic pattern (auth-stack.ts). One email subscription per
    // `alertEmails` address (18.1).
    const topic = new Topic(this, 'AlarmTopic', {
      topicName: checkPhysicalName('mixedCase', `${config.envPrefix}Alarms`, env),
      enforceSSL: true,
    });
    for (const address of config.cost.alertEmails) {
      topic.addSubscription(new EmailSubscription(address, { json: false }));
    }
    this.alarmTopic = topic;
    this.alarmAction = new SnsAction(topic);

    // 2. State-machine failure / timeout alarms (18.2, IR-009, IR-010) --------
    //
    // `ExecutionsFailed` ≥ 1 and `ExecutionsTimedOut` ≥ 1 over 5 min on each of
    // the three machines. `StateMachine.metricFailed()` / `metricTimedOut()`
    // emit the AWS/States metrics dimensioned on the machine ARN.
    this.machineAlarms('Run', props.runStateMachine);
    this.machineAlarms('NetworkPrep', props.networkPrepStateMachine);
    this.machineAlarms('DemandBuild', props.demandBuildStateMachine);

    // 3. Per-function Errors / Throttles alarms (18.3) ------------------------
    //
    // For every `ComponentFunction` across all stacks: `Errors` ≥ 1 and
    // `Throttles` ≥ 1 over 5 min. The function name is the per-function alarm's
    // discriminator so one function's two alarms never collide with another's.
    // The Pre_Token_Trigger is included here, so its design-row `Errors` alarm
    // is satisfied by this loop and not duplicated in section 6.
    for (const component of props.functions) {
      // The physical `functionName` is a token at synth, so the stable,
      // globally-unique `componentId` (one per function across all stacks) is
      // the alarm/construct-id discriminator (18.3).
      const id = component.componentId;
      this.addAlarm(
        `Fn-${id}-Errors`,
        `${config.envPrefix}Fn-${id}-Errors`,
        component.fn.metricErrors({ period: FIVE_MINUTES, statistic: Stats.SUM }),
        1,
        ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        `Lambda ${id} reported at least one invocation error over 5 minutes (18.3).`,
      );
      this.addAlarm(
        `Fn-${id}-Throttles`,
        `${config.envPrefix}Fn-${id}-Throttles`,
        component.fn.metricThrottles({ period: FIVE_MINUTES, statistic: Stats.SUM }),
        1,
        ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        `Lambda ${id} was throttled at least once over 5 minutes (18.3).`,
      );
    }

    // 4. API 5xx error-rate alarm (18.4) --------------------------------------
    //
    // `100 * 5xx / Count` > 5 over 5 min on the `$default` stage. The two
    // AWS/ApiGatewayV2 metrics are combined in a `MathExpression`; a period with
    // no requests yields no data and, with `NOT_BREACHING`, does not alarm.
    const apiDimensions = { ApiId: props.httpApiId, Stage: props.apiStageName };
    const m5xx = new Metric({
      namespace: 'AWS/ApiGatewayV2',
      metricName: '5xx',
      dimensionsMap: apiDimensions,
      period: FIVE_MINUTES,
      statistic: Stats.SUM,
    });
    const mCount = new Metric({
      namespace: 'AWS/ApiGatewayV2',
      metricName: 'Count',
      dimensionsMap: apiDimensions,
      period: FIVE_MINUTES,
      statistic: Stats.SUM,
    });
    this.addAlarm(
      'Api5xxRate',
      `${config.envPrefix}Api-5xxErrorRate`,
      new MathExpression({
        expression: '100 * m5xx / mCount',
        usingMetrics: { m5xx, mCount },
        period: FIVE_MINUTES,
        label: 'API 5xx error rate (%)',
      }),
      API_5XX_PERCENT,
      ComparisonOperator.GREATER_THAN_THRESHOLD,
      `HTTP API 5xx responses exceeded ${String(API_5XX_PERCENT)}% of requests over 5 minutes (18.4).`,
    );

    // 5. DynamoDB throttle alarms (18.5) --------------------------------------
    //
    // `ThrottledRequests` summed over operations ≥ 1 over 5 min, one alarm per
    // table. `metricThrottledRequestsForOperations` returns the AWS/DynamoDB
    // metric summed across every operation for the table.
    this.tableThrottleAlarm('Projects', props.projectsTable);
    this.tableThrottleAlarm('Simulations', props.simulationsTable);

    // 6. Pre_Token_Trigger p95 Duration alarm (20.11) -------------------------
    //
    // p95 `Duration` > 1,000 ms over 15 min. The Errors ≥ 1 alarm the 20.11 row
    // also names is already produced by the per-function loop (section 3), so it
    // is not created twice.
    this.addAlarm(
      'PreTokenDurationP95',
      `${config.envPrefix}PreToken-DurationP95`,
      props.preTokenTrigger.fn.metricDuration({
        period: FIFTEEN_MINUTES,
        statistic: Stats.p(95),
      }),
      PRE_TOKEN_P95_MS,
      ComparisonOperator.GREATER_THAN_THRESHOLD,
      `Pre_Token_Trigger p95 Duration exceeded ${String(PRE_TOKEN_P95_MS)} ms over 15 minutes (20.11).`,
    );

    // 7. SES alarms (14.30) ---------------------------------------------------
    //
    // The reputation metrics are ACCOUNT-LEVEL (no dimension): both Environments
    // and the Kork_App feed the same AWS/SES metric (R-13), so the alarm NAMES
    // say "Account" to make the shared scope unmistakable. The `Send` metric is
    // dimensioned on this Environment's configuration set and summed over 24 h.
    this.addAlarm(
      'SesAccountBounceRate',
      `${config.envPrefix}SES-AccountBounceRate`,
      new Metric({
        namespace: 'AWS/SES',
        metricName: 'Reputation.BounceRate',
        period: FIVE_MINUTES,
        statistic: Stats.MAXIMUM,
      }),
      SES_BOUNCE_RATE,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `Account-wide SES bounce rate reached ${String(SES_BOUNCE_RATE)} (shared with the Kork_App and the sibling Environment, R-13; 14.30).`,
    );
    this.addAlarm(
      'SesAccountComplaintRate',
      `${config.envPrefix}SES-AccountComplaintRate`,
      new Metric({
        namespace: 'AWS/SES',
        metricName: 'Reputation.ComplaintRate',
        period: FIVE_MINUTES,
        statistic: Stats.MAXIMUM,
      }),
      SES_COMPLAINT_RATE,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `Account-wide SES complaint rate reached ${String(SES_COMPLAINT_RATE)} (shared with the Kork_App and the sibling Environment, R-13; 14.30).`,
    );
    this.addAlarm(
      'SesConfigSetDailySend',
      `${config.envPrefix}SES-ConfigSetDailySend`,
      new Metric({
        namespace: 'AWS/SES',
        metricName: 'Send',
        dimensionsMap: { [SES_CONFIG_SET_DIMENSION]: props.sesConfigurationSetName },
        period: ONE_DAY,
        statistic: Stats.SUM,
      }),
      config.ses.dailySendAlarmThreshold,
      ComparisonOperator.GREATER_THAN_THRESHOLD,
      `SES configuration-set sends over 24 h exceeded the sesDailySendAlarmThreshold of ${String(config.ses.dailySendAlarmThreshold)} (14.30).`,
    );

    // 8. Project-deletion failure alarm (22.9) --------------------------------
    //
    // `AWS/SQS` `NumberOfMessagesSent` ≥ 1 summed over 5 min on the
    // `project-delete-worker` on-failure queue: a message there means a deletion
    // failed every retry and needs an operator.
    this.addAlarm(
      'ProjectDeleteFailures',
      `${config.envPrefix}ProjectDeletion-Failures`,
      props.projectDeleteOnFailureQueue.metric('NumberOfMessagesSent', {
        period: FIVE_MINUTES,
        statistic: Stats.SUM,
      }),
      1,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      'A project-delete-worker invocation failed every retry and landed on the on-failure queue (22.9).',
    );

    // 9. AI Helper alarms (IR-045) --------------------------------------------
    //
    // The Errors and Throttles alarms for the `helper` Lambda come from section 3. A timeout at the
    // planning runtime is a handled failure, not a Lambda error, so two more signals are needed:
    // p95 Duration near the timeout, and the sanitized `helper_agent.failed` log line counted by a
    // metric filter. The filter pattern matches the JSON `message` field only; no log content is
    // copied into the metric.
    this.addAlarm(
      'HelperDurationP95',
      `${config.envPrefix}Helper-DurationP95`,
      props.helperFunction.fn.metricDuration({
        period: FIVE_MINUTES,
        statistic: Stats.p(95),
      }),
      HELPER_P95_DURATION_MS,
      ComparisonOperator.GREATER_THAN_THRESHOLD,
      `AI Helper Lambda p95 Duration exceeded ${String(HELPER_P95_DURATION_MS)} ms over 5 minutes, near its 29 s timeout (IR-045).`,
    );
    const helperFailedMetric = new MetricFilter(this, 'HelperAgentFailedFilter', {
      logGroup: props.helperFunction.logGroup,
      filterPattern: FilterPattern.stringValue('$.message', '=', HELPER_FAILED_LOG_MESSAGE),
      metricNamespace: `SimTJ/${env}/Helper`,
      metricName: 'HelperAgentFailed',
      metricValue: '1',
      defaultValue: 0,
    });
    this.addAlarm(
      'HelperAgentFailed',
      `${config.envPrefix}Helper-AgentFailed`,
      helperFailedMetric.metric({ period: FIVE_MINUTES, statistic: Stats.SUM }),
      HELPER_FAILED_THRESHOLD,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `The AI Helper logged helper_agent.failed at least ${String(HELPER_FAILED_THRESHOLD)} times over 5 minutes (IR-045).`,
    );

    this.alarms = this.created;
  }

  /**
   * Build the `ExecutionsFailed` and `ExecutionsTimedOut` alarms for one state
   * machine (18.2, IR-009, IR-010). `metricFailed()` / `metricTimedOut()` emit
   * the AWS/States metrics dimensioned on this machine only.
   */
  private machineAlarms(label: string, machine: IStateMachine): void {
    this.addAlarm(
      `Sfn-${label}-Failed`,
      `${this.config.envPrefix}Sfn-${label}-ExecutionsFailed`,
      machine.metricFailed({ period: FIVE_MINUTES, statistic: Stats.SUM }),
      1,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `${label} state machine had at least one failed execution over 5 minutes (18.2).`,
    );
    this.addAlarm(
      `Sfn-${label}-TimedOut`,
      `${this.config.envPrefix}Sfn-${label}-ExecutionsTimedOut`,
      machine.metricTimedOut({ period: FIVE_MINUTES, statistic: Stats.SUM }),
      1,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `${label} state machine had at least one timed-out execution over 5 minutes (18.2).`,
    );
  }

  /**
   * Build the `ThrottledRequests`-summed-over-operations ≥ 1 alarm for one table
   * (18.5). The metric sums the AWS/DynamoDB throttle count across every
   * operation on the table over 5 minutes.
   */
  private tableThrottleAlarm(label: string, table: ITableV2): void {
    this.addAlarm(
      `Ddb-${label}-Throttles`,
      `${this.config.envPrefix}Ddb-${label}-ThrottledRequests`,
      // The table-level `ThrottledRequests` metric (no `Operation` dimension)
      // is the sum across every operation for the table — a single metric, so
      // the alarm needs no MathExpression over the ~12 per-operation metrics
      // (which would exceed CloudWatch's 10-metric math-expression limit).
      table.metric('ThrottledRequests', { period: FIVE_MINUTES, statistic: Stats.SUM }),
      1,
      ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `DynamoDB table ${label} had at least one throttled request (summed over operations) over 5 minutes (18.5).`,
    );
  }

  /**
   * Create one alarm on `metric`, wire its action to the single alarm topic and
   * set `TreatMissingData.NOT_BREACHING` (design "all → alarm topic,
   * TreatMissingData: notBreaching"), evaluating one period. The alarm is
   * recorded in `this.created` so `this.alarms` is the complete set.
   */
  private addAlarm(
    id: string,
    alarmName: string,
    metric: IMetric,
    threshold: number,
    comparisonOperator: ComparisonOperator,
    alarmDescription: string,
  ): Alarm {
    const alarm = new Alarm(this, `Alarm-${id}`, {
      alarmName: checkPhysicalName('mixedCase', alarmName, this.config.env),
      metric,
      threshold,
      comparisonOperator,
      evaluationPeriods: 1,
      treatMissingData: TreatMissingData.NOT_BREACHING,
      alarmDescription,
    });
    alarm.addAlarmAction(this.alarmAction);
    this.created.push(alarm);
    return alarm;
  }
}
