import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CLOUD_HOST_SUFFIXES } from './egress-guard.js';
import { createEgressLog, egressFailure, installBrowserEgressGuard, serveEgressLog } from './egress-log.js';

const preload = fileURLToPath(new URL('./egress-preload.mjs', import.meta.url));
const pyGuard = fileURLToPath(new URL('./egress_guard.py', import.meta.url));

async function runChild(cmd: string, args: string[], log = createEgressLog()) {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-egress-'));
  const sock = join(dir, 's.sock');
  const server = await serveEgressLog(log, sock);
  const { spawn } = await import('node:child_process');
  const child = spawn(cmd, args, { env: { PATH: process.env['PATH'] ?? '', SIMTJ_EGRESS_SOCKET: sock }, stdio: 'pipe' });
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (out += d.toString()));
  const code = await new Promise<number | null>((r) => child.on('close', r));
  await new Promise((r) => setTimeout(r, 50));
  server.close();
  return { code, out, entries: log.drain() };
}

// @req REQ-INTEGRATED-E2E-01
describe('Egress_Guard', () => {
  it('preload and Python shim use the same suffix list as isCloudHost', () => {
    for (const s of CLOUD_HOST_SUFFIXES) {
      expect(readFileSync(preload, 'utf8')).toContain(`'${s}'`);
      expect(readFileSync(pyGuard, 'utf8')).toContain(`"${s}"`);
    }
  });
  it('a node child resolving a cloud host records one entry and fails the lookup', async () => {
    const r = await runChild(process.execPath, [
      '--import', preload, '-e',
      "require('node:dns').lookup('sts.us-west-2.amazonaws.com',(e)=>{console.log(e&&e.code)})",
    ]);
    expect(r.out).toContain('ENOTFOUND');
    expect(r.entries).toEqual([{ host: 'sts.us-west-2.amazonaws.com', source: 'node-host' }]);
    expect(egressFailure(r.entries)).toBe('E2E_LOCAL_CLOUD_EGRESS: sts.us-west-2.amazonaws.com');
  });
  it('a loopback lookup records nothing', async () => {
    const r = await runChild(process.execPath, ['--import', preload, '-e', "require('node:dns').lookup('localhost',()=>{console.log('ok')})"]);
    expect(r.out).toContain('ok');
    expect(r.entries).toEqual([]);
    expect(egressFailure(r.entries)).toBeNull();
  });
  it('the Python shim records a cloud lookup', async () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const r = await runChild('python3', [
      '-c',
      `import sys; sys.path.insert(0, ${JSON.stringify(dir)}); import egress_guard, socket\ntry:\n socket.getaddrinfo('x.amazoncognito.com', 443)\nexcept socket.gaierror: print('blocked')`,
    ]);
    expect(r.out).toContain('blocked');
    expect(r.entries).toEqual([{ host: 'x.amazoncognito.com', source: 'python-host' }]);
  });
  it('the browser guard aborts a cloud host and continues a loopback one', async () => {
    const log = createEgressLog();
    let handler: ((r: never) => Promise<void>) | undefined;
    await installBrowserEgressGuard({ route: (_p, h) => { handler = h; return Promise.resolve(); } }, log);
    const calls: string[] = [];
    const mk = (url: string) => ({ request: () => ({ url: () => url }), abort: () => { calls.push('abort'); return Promise.resolve(); }, continue: () => { calls.push('continue'); return Promise.resolve(); } });
    await handler?.(mk('https://cognito-idp.us-west-2.amazonaws.com/') as never);
    await handler?.(mk('https://127.0.0.1:4173/x') as never);
    expect(calls).toEqual(['abort', 'continue']);
    expect(log.drain()).toEqual([{ host: 'cognito-idp.us-west-2.amazonaws.com', source: 'browser' }]);
  });
});
