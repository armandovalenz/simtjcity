// Lambda host substitute: runs the REAL esbuild bundle of a component (services/<svc>/dist/<id>/index.mjs,
// the exact artifact CDK ships) in a fresh Node process, with only the environment variables the
// synthesized function declares plus emulator endpoints. A variable the deployed function would lack
// is therefore missing here too. The Lambda runtime itself is NOT emulated (no cold start, memory,
// timeout enforcement beyond a kill, IAM); this is a labeled substitute.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, type LambdaFacts } from './synth.js';

export interface LambdaInvokeResult {
  readonly ok: boolean;
  readonly payload: unknown;
  readonly errorType?: string;
  readonly logs: string;
}

export interface EmulatorEnv {
  readonly region: string;
  readonly endpoints: Readonly<Record<string, string>>;
  readonly accessKey: string;
  readonly secretKey: string;
}

export function bundlePath(componentId: string): string {
  for (const svc of ['api', 'simulation', 'realtime', 'comparison']) {
    const p = join(REPO_ROOT, 'services', svc, 'dist', componentId, 'index.mjs');
    if (existsSync(p)) return p;
  }
  throw new Error(`E2E_LAMBDA_BUNDLE_MISSING: ${componentId} (run pnpm build)`);
}

const RUNNER = `
const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const mod = await import(process.argv[1]);
try {
  const result = await mod.handler(event, { awsRequestId: 'local-' + Date.now(), getRemainingTimeInMillis: () => 30000 });
  process.stdout.write('\\n@@RESULT@@' + JSON.stringify({ ok: true, payload: result ?? null }));
} catch (e) {
  process.stdout.write('\\n@@RESULT@@' + JSON.stringify({ ok: false, errorType: e && e.name ? e.name : 'Error' }));
}
`;

export function lambdaEnv(fn: LambdaFacts, emu: EmulatorEnv): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    ...fn.environment,
    AWS_REGION: emu.region,
    AWS_DEFAULT_REGION: emu.region,
    AWS_ACCESS_KEY_ID: emu.accessKey,
    AWS_SECRET_ACCESS_KEY: emu.secretKey,
    // Emulator compatibility, same as services/api/test/local: MinIO without flexible checksums.
    AWS_REQUEST_CHECKSUM_CALCULATION: 'WHEN_REQUIRED',
    AWS_RESPONSE_CHECKSUM_VALIDATION: 'WHEN_REQUIRED',
    AWS_EC2_METADATA_DISABLED: 'true',
  };
  for (const [svc, url] of Object.entries(emu.endpoints))
    env[`AWS_ENDPOINT_URL_${svc.toUpperCase()}`] = url;
  return env;
}

export async function invokeLambda(
  fn: LambdaFacts,
  event: unknown,
  emu: EmulatorEnv,
): Promise<LambdaInvokeResult> {
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', RUNNER, bundlePath(fn.componentId)],
    {
      env: lambdaEnv(fn, emu),
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let out = '';
  let err = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (err += d.toString()));
  const killer = setTimeoutBound(() => child.kill('SIGKILL'), fn.timeoutSeconds * 1000);
  child.stdin.end(JSON.stringify(event));
  await new Promise<void>((resolve) =>
    child.on('close', () => {
      resolve();
    }),
  );
  killer();
  const marker = out.lastIndexOf('@@RESULT@@');
  const logs = `${out.slice(0, marker < 0 ? undefined : marker)}${err}`;
  if (marker < 0) return { ok: false, payload: null, errorType: 'Lambda.Timeout', logs };
  const parsed = JSON.parse(out.slice(marker + '@@RESULT@@'.length)) as {
    ok: boolean;
    payload?: unknown;
    errorType?: string;
  };
  return {
    ok: parsed.ok,
    payload: parsed.payload ?? null,
    ...(parsed.errorType === undefined ? {} : { errorType: parsed.errorType }),
    logs,
  };
}

function setTimeoutBound(fn: () => void, ms: number): () => void {
  const t = globalThis.setTimeout(fn, ms);
  return () => {
    globalThis.clearTimeout(t);
  };
}
