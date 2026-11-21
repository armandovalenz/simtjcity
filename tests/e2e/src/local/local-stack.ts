// Local_Stack: MinIO + DynamoDB Local via docker compose (digest-pinned, loopback only).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tablesFromTemplate } from './dynamo-tables.js';
import { LocalConfigSchema, type LocalConfig } from './model.js';
import { s3Request } from './s3-lite.js';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..', '..');
export const SYNTH_TEMPLATE = join(root, 'infrastructure', 'cdk', 'cdk.out', 'SimTJ-Dev-Metadata.template.json');
export interface LocalStack {
  minioEndpoint: string;
  dynamoEndpoint: string;
  tables: string[];
  stop(): void;
}
export function loadLocalConfig(): LocalConfig {
  return LocalConfigSchema.parse(JSON.parse(readFileSync(join(here, '..', '..', 'config', 'local.json'), 'utf8')));
}
export async function dynamo(endpoint: string, region: string, target: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': `DynamoDB_20120810.${target}`,
      authorization: `AWS4-HMAC-SHA256 Credential=local/20200101/${region}/dynamodb/aws4_request, SignedHeaders=host, Signature=local`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
async function waitFor(fn: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      if (await fn()) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`E2E_LOCAL_STACK_UNHEALTHY: ${what}`);
}
export async function startLocalStack(cfg: LocalConfig, e2eRunId: string, synthTemplate = SYNTH_TEMPLATE): Promise<LocalStack> {
  const project = `simtj-e2e-${e2eRunId.slice(4, 12)}`;
  const minioImage = cfg.images['minio'];
  const dynamoImage = cfg.images['dynamodb-local'];
  const env = { ...process.env, MINIO_IMAGE: minioImage, DYNAMODB_IMAGE: dynamoImage, MINIO_PORT: String(cfg.ports['minio']), DYNAMODB_PORT: String(cfg.ports['dynamodb']) };
  const compose = (...args: string[]): void => {
    execFileSync('docker', ['compose', '-p', project, '-f', join(here, 'compose.yaml'), ...args], { env, stdio: 'pipe' });
  };
  const stop = (): void => {
    try {
      compose('down', '-v', '--remove-orphans');
    } catch {
      /* already down */
    }
  };
  const minioEndpoint = `http://127.0.0.1:${String(cfg.ports['minio'])}`;
  const dynamoEndpoint = `http://127.0.0.1:${String(cfg.ports['dynamodb'])}`;
  try {
    compose('up', '-d', '--wait');
    await waitFor(async () => (await s3Request(minioEndpoint, cfg.region, 'GET', '/')).status === 200, 'minio');
    await waitFor(async () => (await dynamo(dynamoEndpoint, cfg.region, 'ListTables', {})).status === 200, 'dynamodb-local');
    const tables: string[] = [];
    for (const def of tablesFromTemplate(synthTemplate)) {
      const r = await dynamo(dynamoEndpoint, cfg.region, 'CreateTable', def);
      if (r.status !== 200) throw new Error(`E2E_LOCAL_STACK_UNHEALTHY: dynamodb-local createTable ${def.TableName}`);
      tables.push(def.TableName);
    }
    for (const b of Object.values(cfg.buckets)) {
      const r = await s3Request(minioEndpoint, cfg.region, 'PUT', `/${b}`);
      if (r.status !== 200) throw new Error(`E2E_LOCAL_STACK_UNHEALTHY: minio createBucket ${b}`);
    }
    const v = await s3Request(minioEndpoint, cfg.region, 'PUT', `/${cfg.buckets['artifact']}`, {
      query: 'versioning=',
      body: '<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>',
    });
    if (v.status !== 200) throw new Error('E2E_LOCAL_STACK_UNHEALTHY: minio versioning');
  } catch (e) {
    stop();
    throw e;
  }
  return { minioEndpoint, dynamoEndpoint, tables: tablesFromTemplate(synthTemplate).map((t) => t.TableName), stop };
}
