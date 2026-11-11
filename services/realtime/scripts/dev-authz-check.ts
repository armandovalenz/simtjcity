// Dev authorizer check (criteria 1.10, 1.11, 1.15). ENVIRONMENT-DEPENDENT. It talks to a real IoT
// Core dev endpoint with real Cognito tokens, so it is run by a human after a human-approved dev
// deploy (IR-013) and is NEVER run from an agent session. Without its inputs it prints
// "skipped: needs a human-approved dev deploy" and exits non-zero (exit code 2).
//
// Inputs (environment variables; nothing is read from files except the optional log export):
//   SIMTJ_DEV_IOT_ENDPOINT        IoT Core data endpoint host, for example abc-ats.iot.us-west-2.amazonaws.com
//   SIMTJ_DEV_ENV                 `dev` or `demo` (default `dev`)
//   SIMTJ_DEV_PROJECT_ID          a project all four test users belong to
//   SIMTJ_DEV_RUN_ID              a run of that project
//   SIMTJ_DEV_OTHER_RUN_ID        another run (the subscription to its topics must fail)
//   SIMTJ_DEV_TOKEN_ADMIN, SIMTJ_DEV_TOKEN_SCENARIO_ADMIN, SIMTJ_DEV_TOKEN_SCENARIO_RUNNER,
//   SIMTJ_DEV_TOKEN_PLAYER        Cognito access tokens of the four test users (never printed)
//   SIMTJ_DEV_AUTHORIZER_LOG_FILE optional: authorizer log lines exported from CloudWatch Logs
//                                 (one JSON object per line); `durationMs` is read from it
//   SIMTJ_DEV_CONNECT_COUNT       connect attempts for 1.11 (default 50, minimum 50)
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import mqtt from 'mqtt';
import { ENV_NAMES, buildRunTopics, type EnvName } from '../src/topics.js';

export const SKIP_MESSAGE = 'skipped: needs a human-approved dev deploy';
export const MIN_CONNECT_COUNT = 50;

export const ROLE_VARIABLES = {
  'simtj-admin': 'SIMTJ_DEV_TOKEN_ADMIN',
  'simtj-scenario-admin': 'SIMTJ_DEV_TOKEN_SCENARIO_ADMIN',
  'simtj-scenario-runner': 'SIMTJ_DEV_TOKEN_SCENARIO_RUNNER',
  'simtj-player': 'SIMTJ_DEV_TOKEN_PLAYER',
} as const;
type RoleName = keyof typeof ROLE_VARIABLES;

export interface CheckConfig {
  endpoint: string;
  env: EnvName;
  projectId: string;
  runId: string;
  otherRunId: string;
  tokens: Record<RoleName, string>;
  connectCount: number;
  authorizerLogFile: string | null;
}

/** Pure. `null` means a required input is missing, which is the skip path. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): CheckConfig | null {
  const get = (name: string): string | null => {
    const v = env[name];
    return v === undefined || v.trim().length === 0 ? null : v.trim();
  };
  const endpoint = get('SIMTJ_DEV_IOT_ENDPOINT');
  const projectId = get('SIMTJ_DEV_PROJECT_ID');
  const runId = get('SIMTJ_DEV_RUN_ID');
  const otherRunId = get('SIMTJ_DEV_OTHER_RUN_ID');
  const envName = get('SIMTJ_DEV_ENV') ?? 'dev';
  if (endpoint === null || projectId === null || runId === null || otherRunId === null) return null;
  if (!(ENV_NAMES as readonly string[]).includes(envName)) return null;
  const tokens: Partial<Record<RoleName, string>> = {};
  for (const [role, variable] of Object.entries(ROLE_VARIABLES) as [RoleName, string][]) {
    const t = get(variable);
    if (t === null) return null;
    tokens[role] = t;
  }
  const requested = Number(get('SIMTJ_DEV_CONNECT_COUNT') ?? MIN_CONNECT_COUNT);
  const connectCount = Number.isInteger(requested)
    ? Math.max(MIN_CONNECT_COUNT, requested)
    : MIN_CONNECT_COUNT;
  return {
    endpoint,
    env: envName as EnvName,
    projectId,
    runId,
    otherRunId,
    tokens: tokens as Record<RoleName, string>,
    connectCount,
    authorizerLogFile: get('SIMTJ_DEV_AUTHORIZER_LOG_FILE'),
  };
}

/** Pure. Nearest-rank percentile (p in 0..100) of a non-empty sample; `NaN` for an empty one. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)] ?? Number.NaN;
}

export interface Summary {
  count: number;
  p50: number;
  p95: number;
  max: number;
}
export function summarize(values: readonly number[]): Summary {
  return {
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: values.length === 0 ? Number.NaN : Math.max(...values),
  };
}

/** Pure. `durationMs` of every `authorizer.decision` line; other and malformed lines are skipped. */
export function durationsFromLog(text: string): number[] {
  const out: number[] = [];
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      if (o['event'] === 'authorizer.decision' && typeof o['durationMs'] === 'number') {
        out.push(o['durationMs']);
      }
    } catch {
      // Not JSON (for example a CloudWatch START/END line).
    }
  }
  return out;
}

function subOf(token: string): string {
  const payload = token.split('.')[1] ?? '';
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: string };
  if (typeof claims.sub !== 'string') throw new Error('token has no sub');
  return claims.sub;
}

function urlFor(c: CheckConfig, token: string, runId: string): string {
  return (
    `wss://${c.endpoint}/mqtt?x-amz-customauthorizer-name=${encodeURIComponent(`simtj-${c.env}-authorizer`)}` +
    `&runId=${encodeURIComponent(runId)}&token=${encodeURIComponent(token)}`
  );
}

let counter = 0;
function open(c: CheckConfig, role: RoleName, runId = c.runId): Promise<mqtt.MqttClient> {
  const token = c.tokens[role];
  counter += 1;
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(urlFor(c, token, runId), {
      protocolVersion: 5,
      clientId: `${subOf(token)}-check${String(counter)}`,
      reconnectPeriod: 0,
      connectTimeout: 10_000,
      clean: true,
    });
    client.once('connect', () => {
      resolve(client);
    });
    client.once('error', (e) => {
      client.end(true);
      reject(e);
    });
    client.once('close', () => {
      reject(new Error('closed before CONNACK'));
    });
  });
}

interface Result {
  name: string;
  ok: boolean;
  detail?: string;
}

export async function runChecks(
  c: CheckConfig,
): Promise<{ results: Result[]; connectMs: number[] }> {
  const results: Result[] = [];
  const topics = buildRunTopics(c.env, c.projectId, c.runId);
  const other = buildRunTopics(c.env, c.projectId, c.otherRunId);

  // 1.10: the Player is refused; the other three connect.
  try {
    (await open(c, 'simtj-player')).end(true);
    results.push({ name: 'Player is refused', ok: false, detail: 'the Player connected' });
  } catch {
    results.push({ name: 'Player is refused', ok: true });
  }
  const clients: Partial<Record<RoleName, mqtt.MqttClient>> = {};
  for (const role of ['simtj-admin', 'simtj-scenario-admin', 'simtj-scenario-runner'] as const) {
    try {
      clients[role] = await open(c, role);
      results.push({ name: `${role} connects`, ok: true });
    } catch (e) {
      results.push({ name: `${role} connects`, ok: false, detail: String(e) });
    }
  }

  // 1.15: a publish to the own Events_Topic is rejected; a subscription to another run fails.
  const runner = clients['simtj-scenario-runner'];
  if (runner !== undefined) {
    const publishRejected = await new Promise<boolean>((resolve) => {
      runner.once('close', () => {
        resolve(true);
      });
      runner.publish(topics.events, 'check', { qos: 1 }, (err) => {
        if (err) resolve(true);
        else
          setTimeout(() => {
            resolve(false);
          }, 2_000);
      });
    });
    results.push({ name: 'publish to own Events_Topic is rejected', ok: publishRejected });
  }
  const sub = clients['simtj-scenario-admin'];
  if (sub !== undefined) {
    const failed = await sub.subscribeAsync([other.events], { qos: 1 }).then(
      () => false,
      () => true,
    );
    results.push({ name: "subscription to another run's topic fails", ok: failed });
  }
  for (const client of Object.values(clients)) client.end(true);

  // 1.11: connect attempts, client-observed time (the authorizer `durationMs` comes from its log).
  const connectMs: number[] = [];
  for (let i = 0; i < c.connectCount; i += 1) {
    const start = performance.now();
    try {
      (await open(c, 'simtj-scenario-runner')).end(true);
      connectMs.push(performance.now() - start);
    } catch (e) {
      results.push({ name: `connect attempt ${String(i + 1)}`, ok: false, detail: String(e) });
    }
  }
  return { results, connectMs };
}

export async function main(
  env: Readonly<Record<string, string | undefined>>,
  out: { log: (s: string) => void } = console,
): Promise<number> {
  const config = readConfig(env);
  if (config === null) {
    out.log(SKIP_MESSAGE);
    return 2;
  }
  const { results, connectMs } = await runChecks(config);
  for (const r of results) {
    out.log(
      `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail === undefined ? '' : `  (${r.detail})`}`,
    );
  }
  const client = summarize(connectMs);
  out.log(
    `client-observed connect ms (NOT the authorizer durationMs): n=${String(client.count)} p50=${client.p50.toFixed(0)} p95=${client.p95.toFixed(0)} max=${client.max.toFixed(0)}`,
  );
  if (config.authorizerLogFile !== null) {
    const d = summarize(durationsFromLog(readFileSync(config.authorizerLogFile, 'utf8')));
    out.log(
      `authorizer durationMs from log: n=${String(d.count)} p50=${String(d.p50)} p95=${String(d.p95)} max=${String(d.max)}`,
    );
  } else {
    out.log(
      'authorizer durationMs: not computed (set SIMTJ_DEV_AUTHORIZER_LOG_FILE to a CloudWatch export).',
    );
  }
  return results.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).then(
    (code) => {
      process.exit(code);
    },
    () => {
      process.exit(1);
    },
  );
}
