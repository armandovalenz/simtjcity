// `lib/constructs/job-state-machine.ts` — the reusable Step Functions
// **Standard** state machine that drives one `FargateJob` through
// `ecs:runTask.sync` and wires the run lifecycle (design Simulation_Stack
// "JobStateMachine"; 4.2–4.5, 4.8, 11.1–11.3, 11.10, 18.7).
//
// Three machines are built from this one construct — the run machine
// (`SimTJ-<Env>-Run`), the network-prep machine and the demand-build machine —
// and they share the same shape:
//
//   <ValidatorStep?> -> <RunTaskStep> -> <FinalizerStep> -> Done
//   every task/Lambda step --Catch States.ALL--> <FailureStep> -> Failed
//
// Everything the design fixes about these machines is enforced here so the
// owning Simulation_Stack only supplies data (the already-rendered ASL state
// objects, its machine key and timeouts), never IAM or ASL plumbing:
//
//  1. **Standard** type (`StateMachineType.STANDARD`), never Express: the run
//     workflow is long-running and uses `ecs:runTask.sync` (tech.md locked
//     stack; 11.1).
//  2. The definition is assembled from `CustomState` JSON (design: "builds the
//     definition from `CustomState` JSON so CDK adds no automatic grants"), so
//     CDK never injects a managed `ecs:RunTask`, `iam:PassRole` or
//     `lambda:InvokeFunction` grant. Pass/Succeed/Fail terminals are the only
//     non-custom states.
//  3. The role is hand-written from `PERMISSIONS` through `toPolicyStatements`
//     for this machine's `RoleId` (`run-machine` / `network-prep-machine` /
//     `demand-build-machine`), plus the sanctioned unscoped vended-log-delivery
//     actions from `iam-exceptions` and, when tracing is on, the X-Ray write
//     actions (4.5, 18.7). No `grant*` helper adds anything unreviewed.
//  4. Every state carries a `Comment` of the form `simtj:writes=<status list>`
//     so `findValidationBypass` (`asl-check.ts`, Property 15 / 11.4) can read
//     the synthesized ASL and prove no path reaches a `SUCCEEDED`-writing state
//     without visiting the validation state. The construct exposes the
//     definition object (`definitionObject`) and the finalizer/validator state
//     names so the whole-app ASL scan and the construct tests can run the check
//     against exactly what was synthesized.
//  5. Machine `TimeoutSeconds` and the task step's `TimeoutSeconds` come from
//     the caller (run: `runTaskTimeoutSeconds` on the task, `+600` on the
//     machine; the two job machines: `maxPreparationSeconds` /
//     `maxDemandBuildSeconds` on the task, `+300` on the machine) (4.8, 5.7).
//  6. Vended CloudWatch Logs delivery at `ERROR`, `includeExecutionData: false`,
//     to `/aws/vendedlogs/states/<machineName>` (11.10). X-Ray tracing when
//     `config.observability.tracing` (18.7).
//
// The construct reads no CDK context and calls no AWS at synth: it takes the
// resolved `InfraConfig`, the resolved role statements and the plain ASL state
// map, so the stack (task 8+) owns the single reviewed source of every grant.

import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';

import {
  type AslDefinition,
  type AslState,
  findValidationBypass,
  readAslStates,
} from '../asl-check.js';
import type { InfraConfig } from '../config.js';
import { STEP_FUNCTIONS_VENDED_LOG_ACTIONS, XRAY_TRACING_ACTIONS } from '../iam-exceptions.js';

/** The machine key, selecting the `PERMISSIONS` role and the physical name. */
export type MachineKey = 'run' | 'networkPrep' | 'demandBuild';

/** Props for a `JobStateMachine` (one Standard state machine). */
export interface JobStateMachineProps {
  /** The shared, frozen configuration (retention, tracing, env). */
  readonly config: InfraConfig;
  /**
   * The machine key. It is only used to name the log group and for the public
   * `machine`/`stateMachineName` accessors; the physical name itself is passed
   * explicitly (`stateMachineName`) because the stack builds it from `naming`.
   */
  readonly machine: MachineKey;
  /** The physical state-machine name, e.g. `SimTJ-Dev-Run` (checked by the stack). */
  readonly stateMachineName: string;
  /**
   * The role statements rendered from `PERMISSIONS` for this machine's
   * `RoleId` via `toPolicyStatements` (`run-machine` /
   * `network-prep-machine` / `demand-build-machine`). Built by the owning
   * stack — never hand-rolled here (4.5). The construct adds only the
   * vended-log-delivery and (when tracing) X-Ray actions on top.
   */
  readonly roleStatements: readonly iam.PolicyStatement[];
  /**
   * The Amazon States Language `States` map for this machine, already rendered
   * by the stack as plain JSON (`CustomState` bodies for the task and Lambda
   * steps, terminals for the Pass/Succeed/Fail states). Each state carries its
   * `simtj:writes=` `Comment` (4.4, 11.4). The construct wraps it with
   * `StartAt` and synthesizes it verbatim so the synthesized ASL is exactly
   * what `findValidationBypass` reasons over.
   */
  readonly states: Record<string, unknown>;
  /** The machine's `StartAt` state name. */
  readonly startAt: string;
  /** Machine `TimeoutSeconds`: task timeout + 600 (run) / + 300 (jobs) (4.8, 5.7). */
  readonly machineTimeoutSeconds: number;
  /**
   * The validation-gate state name — the only state allowed to write
   * `SUCCEEDED` (run: `RunFinalizer`, 11.4). The construct runs
   * `findValidationBypass` from `startAt` against this state at synth and
   * throws if a bypassing path exists, so a mis-wired definition fails the
   * build, not a later scan. `undefined` for the two job machines, which write
   * no `SUCCEEDED` status and have no validation gate.
   */
  readonly validationState?: string;
}

/**
 * One Standard state machine driving a `FargateJob` via `ecs:runTask.sync`,
 * with a hand-written role, vended `ERROR` logging, optional X-Ray tracing and
 * a built-in manifest-validation-bypass check. Consumed by the
 * Simulation_Stack to build the run, network-prep and demand-build machines.
 */
export class JobStateMachine extends Construct {
  /** The Standard state machine. */
  readonly stateMachine: sfn.StateMachine;
  /** The machine's own role; statements from `PERMISSIONS` + sanctioned exceptions only. */
  readonly role: iam.Role;
  /** The vended-log-delivery log group `/aws/vendedlogs/states/<name>`. */
  readonly logGroup: logs.LogGroup;
  /** The machine key. */
  readonly machine: MachineKey;
  /**
   * The ASL definition object exactly as synthesized (`{ StartAt, States }`),
   * exposed so the whole-app ASL scan and construct tests can run
   * `findValidationBypass` against what was actually built (11.4).
   */
  readonly definitionObject: AslDefinition;
  /** The reduced `AslState[]` graph model of `definitionObject`. */
  readonly aslStates: readonly AslState[];

  constructor(scope: Construct, id: string, props: JobStateMachineProps) {
    super(scope, id);

    const { config, machine } = props;
    this.machine = machine;

    // The full ASL definition: the caller's `States` map wrapped with `StartAt`
    // and the machine timeout. This exact object is handed to CDK and is what
    // the bypass check reasons over, so there is no drift between the verified
    // graph and the synthesized one.
    const definition = {
      StartAt: props.startAt,
      TimeoutSeconds: props.machineTimeoutSeconds,
      States: props.states,
    };
    this.definitionObject = definition as unknown as AslDefinition;
    this.aslStates = readAslStates(this.definitionObject);

    // Manifest-validation gate (11.4, Property 15): when this machine has a
    // validation state, assert at synth that no path from StartAt reaches a
    // SUCCEEDED-writing state without passing through it. A mis-wired ASL fails
    // the build here rather than slipping to a later scan.
    if (props.validationState !== undefined) {
      const bypass = findValidationBypass(this.aslStates, props.startAt, props.validationState);
      if (bypass !== null) {
        throw new Error(
          `JobStateMachine "${props.stateMachineName}" has a path to a SUCCEEDED write ` +
            `that bypasses the validation state "${props.validationState}": ` +
            `${bypass.join(' -> ')} (11.4)`,
        );
      }
    }

    // The machine's own role. Data/control statements come only from the caller
    // (rendered from PERMISSIONS for this machine's RoleId). The construct adds
    // the sanctioned unscoped exceptions the table does not carry: the Step
    // Functions vended-log-delivery actions (always) and the X-Ray write
    // actions (only when tracing is on). Both are resourceless by AWS design
    // and listed in iam-exceptions (18.7).
    this.role = new iam.Role(this, 'Role', {
      assumedBy: new iam.ServicePrincipal('states.amazonaws.com'),
      description: `SimTJ ${config.env} ${machine} state-machine role`,
    });
    for (const statement of props.roleStatements) {
      this.role.addToPolicy(statement);
    }
    this.role.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [...STEP_FUNCTIONS_VENDED_LOG_ACTIONS],
        resources: ['*'],
      }),
    );
    if (config.observability.tracing) {
      this.role.addToPolicy(
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: [...XRAY_TRACING_ACTIONS],
          resources: ['*'],
        }),
      );
    }

    // The vended-log-delivery log group, retained for this Environment's window
    // (5.12 retention; removal follows the stateful policy so a torn-down dev
    // stack leaves nothing). Logging level ERROR with execution data off (11.10).
    this.logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/vendedlogs/states/${props.stateMachineName}`,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      retention:
        config.observability.retentionDays === 90
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_MONTH,
    });

    // The Standard state machine, built from the raw ASL so CDK adds no
    // automatic grants. `DefinitionBody.fromString` emits the definition
    // verbatim; the role, logging and tracing are the only things CDK manages.
    this.stateMachine = new sfn.StateMachine(this, 'Machine', {
      stateMachineName: props.stateMachineName,
      stateMachineType: sfn.StateMachineType.STANDARD,
      role: this.role,
      definitionBody: sfn.DefinitionBody.fromString(JSON.stringify(definition)),
      logs: {
        destination: this.logGroup,
        level: sfn.LogLevel.ERROR,
        includeExecutionData: false,
      },
      tracingEnabled: config.observability.tracing,
      timeout: Duration.seconds(props.machineTimeoutSeconds),
    });
  }
}
