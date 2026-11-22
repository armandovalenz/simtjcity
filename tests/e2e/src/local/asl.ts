// A deliberately small Amazon States Language interpreter for the two job machines (NetworkPrep and
// DemandBuild). It executes the SYNTHESIZED definition, so a wrong payload mapping, a missing field
// or a mis-wired Catch in the infrastructure fails here. Supported: Task (lambda:invoke,
// ecs:runTask.sync), Succeed, Fail, Pass; Parameters with `.$` JSONPath (`$`, `$.a.b`), ResultPath
// (`$.x` or null), Catch with States.ALL. Anything else throws `E2E_ASL_UNSUPPORTED`, never silently.
// Not emulated: Retry back-off (Retry blocks are ignored; the host reports no service errors),
// machine TimeoutSeconds, Map/Parallel/Choice/Wait.
import type { AslDefinition } from './synth.js';

export interface TaskOutcome {
  readonly ok: boolean;
  readonly output?: unknown;
  readonly error?: string;
  readonly cause?: string;
}
export interface AslHooks {
  /** `arn:aws:states:::lambda:invoke` with the resolved Parameters. */
  lambdaInvoke(functionArn: string, payload: unknown): Promise<TaskOutcome>;
  /** `arn:aws:states:::ecs:runTask.sync` with the resolved Parameters and the state's TimeoutSeconds. */
  ecsRunTask(
    parameters: Record<string, unknown>,
    timeoutSeconds: number | undefined,
  ): Promise<TaskOutcome>;
}
export interface Visit {
  readonly state: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly outcome: 'OK' | 'CAUGHT' | 'FAILED';
  readonly error?: string;
}
export interface ExecutionResult {
  readonly status: 'SUCCEEDED' | 'FAILED';
  readonly output: unknown;
  readonly error?: string;
  readonly visits: readonly Visit[];
}

function pathGet(root: unknown, path: string): unknown {
  if (path === '$') return root;
  if (!path.startsWith('$.')) throw new Error(`E2E_ASL_UNSUPPORTED: path ${path}`);
  let cur: unknown = root;
  for (const seg of path.slice(2).split('.')) {
    if (typeof cur !== 'object' || cur === null || !(seg in cur))
      throw new Error(`E2E_ASL_PATH_NOT_FOUND: ${path}`);
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}
function pathSet(root: unknown, path: string, value: unknown): unknown {
  if (path === '$') return value;
  if (!path.startsWith('$.') || path.includes('.', 2))
    throw new Error(`E2E_ASL_UNSUPPORTED: result path ${path}`);
  return { ...(root as Record<string, unknown>), [path.slice(2)]: value };
}
export function evalParameters(template: unknown, input: unknown): unknown {
  if (Array.isArray(template)) return template.map((t) => evalParameters(t, input));
  if (typeof template !== 'object' || template === null) return template;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(template)) {
    if (k.endsWith('.$')) {
      if (typeof v !== 'string' || v.startsWith('States.') || v.startsWith('$$'))
        throw new Error(`E2E_ASL_UNSUPPORTED: ${k}`);
      out[k.slice(0, -2)] = pathGet(input, v);
    } else out[k] = evalParameters(v, input);
  }
  return out;
}

export async function runAsl(
  def: AslDefinition,
  input: unknown,
  hooks: AslHooks,
): Promise<ExecutionResult> {
  const visits: Visit[] = [];
  let name = def.StartAt;
  let data = input;
  for (let steps = 0; steps < 50; steps++) {
    const s = def.States[name];
    if (s === undefined) throw new Error(`E2E_ASL_UNKNOWN_STATE: ${name}`);
    const type = s['Type'];
    if (type === 'Succeed') {
      visits.push({ state: name, input: data, output: data, outcome: 'OK' });
      return { status: 'SUCCEEDED', output: data, visits };
    }
    if (type === 'Fail') {
      visits.push({ state: name, input: data, output: data, outcome: 'FAILED' });
      return {
        status: 'FAILED',
        output: data,
        error: typeof s['Error'] === 'string' ? s['Error'] : 'States.Failed',
        visits,
      };
    }
    if (type === 'Pass') {
      visits.push({ state: name, input: data, output: data, outcome: 'OK' });
      name = String(s['Next']);
      continue;
    }
    if (type !== 'Task') throw new Error(`E2E_ASL_UNSUPPORTED: state type ${String(type)}`);
    const params = evalParameters(s['Parameters'], data) as Record<string, unknown>;
    const resource = String(s['Resource']);
    let outcome: TaskOutcome;
    if (resource === 'arn:aws:states:::lambda:invoke') {
      outcome = await hooks.lambdaInvoke(String(params['FunctionName']), params['Payload']);
    } else if (resource === 'arn:aws:states:::ecs:runTask.sync') {
      outcome = await hooks.ecsRunTask(
        params,
        typeof s['TimeoutSeconds'] === 'number' ? s['TimeoutSeconds'] : undefined,
      );
    } else throw new Error(`E2E_ASL_UNSUPPORTED: resource ${resource}`);
    if (outcome.ok) {
      const resultPath = 'ResultPath' in s ? (s['ResultPath'] as string | null) : '$';
      const next = resultPath === null ? data : pathSet(data, resultPath, outcome.output ?? null);
      visits.push({ state: name, input: data, output: next, outcome: 'OK' });
      data = next;
      if (s['End'] === true) return { status: 'SUCCEEDED', output: data, visits };
      name = String(s['Next']);
      continue;
    }
    const catches = (s['Catch'] ?? []) as {
      ErrorEquals: string[];
      ResultPath?: string | null;
      Next: string;
    }[];
    const hit = catches.find(
      (c) => c.ErrorEquals.includes('States.ALL') || c.ErrorEquals.includes(outcome.error ?? ''),
    );
    if (hit === undefined) {
      visits.push({
        state: name,
        input: data,
        output: data,
        outcome: 'FAILED',
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
      });
      return {
        status: 'FAILED',
        output: data,
        error: outcome.error ?? 'States.TaskFailed',
        visits,
      };
    }
    const errorValue = { Error: outcome.error ?? 'States.TaskFailed', Cause: outcome.cause ?? '' };
    const resultPath = Object.hasOwn(hit, 'ResultPath') ? (hit.ResultPath ?? null) : '$';
    const next = resultPath === null ? data : pathSet(data, resultPath, errorValue);
    visits.push({
      state: name,
      input: data,
      output: next,
      outcome: 'CAUGHT',
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
    });
    data = next;
    name = hit.Next;
  }
  throw new Error('E2E_ASL_TOO_MANY_STEPS');
}
