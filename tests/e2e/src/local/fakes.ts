// Contract fakes for the AWS services that have no emulator in the Local_Stack: SSM (Parameter
// Store) and Step Functions. Both speak the real AWS JSON wire protocol, so the unmodified AWS SDK
// (Lambda bundles) and boto3 (Fargate task entrypoints) talk to them through `AWS_ENDPOINT_URL_*`.
// They are fakes: labeled as such in every evidence record, never a stand-in for real AWS behavior.
//
//  * SSM serves the `AWS::SSM::Parameter` values of the synthesized stacks (the real limits).
//  * Step Functions runs the SYNTHESIZED NetworkPrep and DemandBuild definitions with `runAsl`.
//    Lambda tasks run the real bundles (`lambda-host.ts`); ECS tasks run the real container
//    entrypoint (`containers/sumo-runner/entrypoint.sh`) as a local process with the task
//    definition's environment plus the state machine overrides (what Fargate would inject).
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { runAsl, type AslHooks, type ExecutionResult, type TaskOutcome } from './asl.js';
import { invokeLambda, type EmulatorEnv } from './lambda-host.js';
import { REPO_ROOT, type LambdaFacts, type Synth } from './synth.js';

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  contentType = 'application/x-amz-json-1.1',
): void {
  res.writeHead(status, { 'content-type': contentType });
  res.end(JSON.stringify(body));
}
function listen(server: Server, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
  });
}
const close = (server: Server): Promise<void> =>
  new Promise((resolve) =>
    server.close(() => {
      resolve();
    }),
  );

export interface SsmFake {
  readonly endpoint: string;
  readonly reads: string[];
  stop(): Promise<void>;
}
export async function startSsmFake(
  params: ReadonlyMap<string, string>,
  port: number,
): Promise<SsmFake> {
  const reads: string[] = [];
  const server = createServer((req, res) => {
    void readBody(req).then((raw) => {
      const target = String(req.headers['x-amz-target'] ?? '');
      if (target !== 'AmazonSSM.GetParameter') {
        json(res, 400, { __type: 'UnsupportedOperation', message: target });
        return;
      }
      const name = (JSON.parse(raw) as { Name?: string }).Name ?? '';
      reads.push(name);
      const value = params.get(name);
      if (value === undefined) {
        json(res, 400, { __type: 'ParameterNotFound', message: name });
        return;
      }
      json(res, 200, { Parameter: { Name: name, Type: 'String', Value: value, Version: 1 } });
    });
  });
  const endpoint = await listen(server, port);
  return { endpoint, reads, stop: () => close(server) };
}

export interface CallRecord {
  readonly kind: 'lambda' | 'ecs';
  readonly target: string;
  readonly input: unknown;
  readonly ok: boolean;
  readonly output?: unknown;
  readonly logs: string;
}
export interface ExecutionRecord {
  readonly executionArn: string;
  readonly machine: string;
  readonly name: string;
  readonly input: unknown;
  result?: ExecutionResult;
  readonly done: Promise<ExecutionResult>;
}
export interface EcsTaskInfo {
  readonly command: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}
export interface SfnFake {
  readonly endpoint: string;
  /**
   * FAULT INJECTION, off by default: runs before a container task starts. A test that sets it must
   * say so in its title. May alter the task's input objects or return environment overrides; it never
   * fakes a task result.
   */
  beforeEcsTask: ((info: EcsTaskInfo) => Promise<Record<string, string>>) | undefined;
  /** FAULT INJECTION, off by default: when it returns true for a machine name, StartExecution answers AccessDeniedException. */
  denyStart: ((machineName: string) => boolean) | undefined;
  readonly executions: ExecutionRecord[];
  readonly calls: CallRecord[];
  /** Resolves when no execution is running, including executions those executions start. */
  idle(): Promise<void>;
  stop(): Promise<void>;
}

export interface SfnOptions {
  readonly port: number;
  readonly synth: Synth;
  readonly lambdas: readonly LambdaFacts[];
  readonly emulators: () => EmulatorEnv;
  /** Extra environment for container entrypoints (local fixture dir, SUMO_HOME). */
  readonly containerEnv: Readonly<Record<string, string>>;
  readonly machines: readonly string[];
}

export async function startSfnFake(opts: SfnOptions): Promise<SfnFake> {
  const machines = new Map(
    opts.machines.map((n) => [opts.synth.machineArn(n), opts.synth.machine(n)] as const),
  );
  const executions: ExecutionRecord[] = [];
  const calls: CallRecord[] = [];
  const faults: {
    beforeEcsTask: ((info: EcsTaskInfo) => Promise<Record<string, string>>) | undefined;
    denyStart: ((machineName: string) => boolean) | undefined;
  } = { beforeEcsTask: undefined, denyStart: undefined };
  const byArn = new Map(
    opts.lambdas.map((f) => [opts.synth.functionArn(f.functionName), f] as const),
  );
  let seq = 0;

  const hooks: AslHooks = {
    async lambdaInvoke(functionArn, payload): Promise<TaskOutcome> {
      const fn = byArn.get(functionArn);
      if (fn === undefined)
        return { ok: false, error: 'Lambda.ResourceNotFoundException', cause: functionArn };
      const r = await invokeLambda(fn, payload, opts.emulators());
      calls.push({
        kind: 'lambda',
        target: fn.componentId,
        input: payload,
        ok: r.ok,
        output: r.payload,
        logs: r.logs,
      });
      return r.ok
        ? { ok: true, output: { StatusCode: 200, Payload: r.payload } }
        : { ok: false, error: r.errorType ?? 'Lambda.Unknown', cause: r.logs.slice(-500) };
    },
    async ecsRunTask(parameters, timeoutSeconds): Promise<TaskOutcome> {
      const def = opts.synth.taskDef(String(parameters['TaskDefinition']));
      const overrides = (
        (
          parameters['Overrides'] as
            | {
                ContainerOverrides?: {
                  Name: string;
                  Environment?: { Name: string; Value: string }[];
                }[];
              }
            | undefined
        )?.ContainerOverrides ?? []
      ).find((o) => o.Name === def.containerName);
      const emu = opts.emulators();
      const env: Record<string, string> = {
        PATH: `${join(REPO_ROOT, '.venv', 'bin')}:${process.env['PATH'] ?? ''}`,
        HOME: process.env['HOME'] ?? '',
        ...def.environment,
        ...Object.fromEntries((overrides?.Environment ?? []).map((e) => [e.Name, e.Value])),
        ...opts.containerEnv,
        AWS_REGION: emu.region,
        AWS_DEFAULT_REGION: emu.region,
        AWS_ACCESS_KEY_ID: emu.accessKey,
        AWS_SECRET_ACCESS_KEY: emu.secretKey,
        AWS_EC2_METADATA_DISABLED: 'true',
      };
      for (const [svc, url] of Object.entries(emu.endpoints))
        env[`AWS_ENDPOINT_URL_${svc.toUpperCase()}`] = url;
      Object.assign(env, await faults.beforeEcsTask?.({ command: def.command, env }));
      const child = spawn(
        'sh',
        [join(REPO_ROOT, 'containers', 'sumo-runner', 'entrypoint.sh'), ...def.command],
        { env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let logs = '';
      child.stdout.on('data', (d: Buffer) => (logs += d.toString()));
      child.stderr.on('data', (d: Buffer) => (logs += d.toString()));
      const timeout = { fired: false };
      const timer =
        timeoutSeconds === undefined
          ? undefined
          : globalThis.setTimeout(() => {
              timeout.fired = true;
              child.kill('SIGTERM');
            }, timeoutSeconds * 1000);
      const code = await new Promise<number | null>((resolve) =>
        child.on('close', (c) => {
          resolve(c);
        }),
      );
      if (timer !== undefined) globalThis.clearTimeout(timer);
      const ok = code === 0 && !timeout.fired;
      calls.push({
        kind: 'ecs',
        target: def.command.join(' '),
        input: overrides?.Environment ?? [],
        ok,
        logs,
      });
      return ok
        ? { ok: true, output: { ExitCode: 0 } }
        : {
            ok: false,
            error: timeout.fired ? 'States.Timeout' : 'States.TaskFailed',
            cause: `exit ${String(code)}: ${logs.slice(-500)}`,
          };
    },
  };

  const server = createServer((req, res) => {
    void readBody(req).then((raw) => {
      const target = String(req.headers['x-amz-target'] ?? '');
      if (target !== 'AWSStepFunctions.StartExecution') {
        json(
          res,
          400,
          { __type: 'UnknownOperationException', message: target },
          'application/x-amz-json-1.0',
        );
        return;
      }
      const body = JSON.parse(raw) as { stateMachineArn: string; name?: string; input?: string };
      // The synthesized ARN carries the dev account id; match on the state machine name.
      const machine = [...machines.values()].find((m) =>
        body.stateMachineArn.endsWith(`:stateMachine:${m.name}`),
      );
      if (machine === undefined) {
        json(
          res,
          400,
          { __type: 'StateMachineDoesNotExist', message: body.stateMachineArn },
          'application/x-amz-json-1.0',
        );
        return;
      }
      if (faults.denyStart?.(machine.name) === true) {
        json(
          res,
          400,
          {
            __type: 'AccessDeniedException',
            message: 'not authorized to perform states:StartExecution (fault injection)',
          },
          'application/x-amz-json-1.0',
        );
        return;
      }
      const name = body.name ?? `exec-${String(++seq)}`;
      const executionArn =
        body.stateMachineArn.replace(':stateMachine:', ':execution:') + `:${name}`;
      const existing = executions.find((e) => e.executionArn === executionArn);
      if (existing !== undefined) {
        const running = existing.result === undefined;
        if (
          running &&
          JSON.stringify(existing.input) === JSON.stringify(JSON.parse(body.input ?? '{}'))
        ) {
          json(
            res,
            200,
            { executionArn, startDate: Date.now() / 1000 },
            'application/x-amz-json-1.0',
          );
          return;
        }
        json(
          res,
          400,
          { __type: 'ExecutionAlreadyExists', message: executionArn },
          'application/x-amz-json-1.0',
        );
        return;
      }
      const input: unknown = JSON.parse(body.input ?? '{}');
      const record: ExecutionRecord = {
        executionArn,
        machine: machine.name,
        name,
        input,
        done: runAsl(machine.definition, input, hooks).then((r) => {
          record.result = r;
          return r;
        }),
      };
      executions.push(record);
      json(res, 200, { executionArn, startDate: Date.now() / 1000 }, 'application/x-amz-json-1.0');
    });
  });
  const endpoint = await listen(server, opts.port);
  return {
    endpoint,
    executions,
    calls,
    get beforeEcsTask() {
      return faults.beforeEcsTask;
    },
    set beforeEcsTask(v) {
      faults.beforeEcsTask = v;
    },
    get denyStart() {
      return faults.denyStart;
    },
    set denyStart(v) {
      faults.denyStart = v;
    },
    async idle() {
      for (let seen = -1; seen !== executions.length;) {
        seen = executions.length;
        await Promise.allSettled(executions.map((e) => e.done));
      }
    },
    stop: () => close(server),
  };
}
