// Minimal SigV4 S3 client for MinIO (path style). No SDK dependency: the lockfile is not ours to change.
import { createHash, createHmac } from 'node:crypto';
export const LOCAL_ACCESS_KEY = 'simtje2elocal';
export const LOCAL_SECRET_KEY = 'simtje2elocalsecret';
const sha256 = (d: string | Buffer): string => createHash('sha256').update(d).digest('hex');
const hmac = (k: string | Buffer, d: string): Buffer => createHmac('sha256', k).update(d).digest();
export interface S3Response { status: number; body: string; bytes: Buffer }
export async function s3Request(
  endpoint: string,
  region: string,
  method: string,
  path: string,
  opts: { query?: string; body?: string | Buffer; headers?: Record<string, string> } = {},
): Promise<S3Response> {
  const url = new URL(endpoint);
  const body = opts.body ?? '';
  const amz = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amz.slice(0, 8);
  const payloadHash = sha256(body);
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-date': amz,
    'x-amz-content-sha256': payloadHash,
    ...Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
  };
  const names = Object.keys(headers).sort();
  const canonical = [method, path, opts.query ?? '', ...names.map((n) => `${n}:${headers[n] ?? ''}`), '', names.join(';'), payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amz, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${LOCAL_SECRET_KEY}`, date), region), 's3'), 'aws4_request');
  headers['authorization'] = `AWS4-HMAC-SHA256 Credential=${LOCAL_ACCESS_KEY}/${scope}, SignedHeaders=${names.join(';')}, Signature=${createHmac('sha256', key).update(sts).digest('hex')}`;
  const res = await fetch(`${endpoint}${path}${opts.query ? `?${opts.query}` : ''}`, {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: typeof body === 'string' ? body : new Uint8Array(body) }),
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return { status: res.status, body: bytes.toString('utf8'), bytes };
}
