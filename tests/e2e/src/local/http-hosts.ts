// HTTPS hosts of the Local_Stack for the default-demand path:
//  * `startApiGateway`: an HTTP API v2 substitute. Routes, integrations and CORS come from the
//    synthesized `SimTJ-Dev-Api` template; every matched route runs the REAL Lambda bundle through
//    `lambda-host.ts`. The JWT authorizer is substituted: it checks issuer, audience/client_id and
//    expiry of the bearer token like API Gateway does, but CANNOT verify the Cognito signature (no
//    JWKS locally). Labeled substitute; it proves nothing about Cognito.
//  * `startWebServer`: serves the TEST build of apps/web (`dist-test`, the only build that carries the
//    Session_Hook), a generated `/config.json`, a stub map style, and the production
//    Content-Security-Policy computed by the real `buildCsp` of infrastructure/cdk.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer as createHttps, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { invokeLambda, type EmulatorEnv } from './lambda-host.js';
import { CDK_DIR, REPO_ROOT, type LambdaFacts } from './synth.js';

export interface TlsMaterial {
  readonly key: Buffer;
  readonly cert: Buffer;
}
/** Self-signed certificate for 127.0.0.1, generated with the system `openssl` (loopback only). */
export function makeTls(dir: string): TlsMaterial {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  if (!existsSync(cert)) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '2',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
      ],
      {
        stdio: 'pipe',
      },
    );
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

function listen(server: Server, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(`https://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
  });
}
const close = (server: Server): Promise<void> => {
  server.closeAllConnections();
  return new Promise((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
};
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export interface Cors {
  readonly allowHeaders: readonly string[];
  readonly allowMethods: readonly string[];
  readonly maxAge: number;
}
export interface ApiRequestRecord {
  readonly method: string;
  readonly path: string;
  readonly routeKey: string | null;
  readonly status: number;
  /** Lambda stdout/stderr (sanitized JSON logs of the real handler). */
  readonly logs: string;
}
export interface ApiGateway {
  readonly endpoint: string;
  readonly requests: ApiRequestRecord[];
  stop(): Promise<void>;
}
export interface ApiGatewayOptions {
  readonly port: number;
  readonly tls: TlsMaterial;
  readonly routes: ReadonlyMap<string, string>;
  readonly lambdas: readonly LambdaFacts[];
  readonly emulators: () => EmulatorEnv;
  readonly webOrigin: string;
  readonly cors: Cors;
  readonly issuer: string;
  readonly audience: string;
}

function routePattern(key: string): { method: string; regex: RegExp; literal: number } {
  const [method, path] = key.split(' ') as [string, string];
  const regex = new RegExp(`^${path.replace(/\{[^}]+\}/g, '([^/]+)')}$`);
  return { method, regex, literal: path.replace(/\{[^}]+\}/g, '').length };
}

function decodeClaims(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (part === undefined) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function startApiGateway(o: ApiGatewayOptions): Promise<ApiGateway> {
  const table = [...o.routes.entries()]
    .map(([key, fn]) => ({ key, fn, ...routePattern(key) }))
    .sort((a, b) => b.literal - a.literal);
  const fnByName = new Map(o.lambdas.map((f) => [f.functionName, f] as const));
  const requests: ApiRequestRecord[] = [];
  let seq = 0;
  const cors = (res: ServerResponse): void => {
    res.setHeader('access-control-allow-origin', o.webOrigin);
    res.setHeader('access-control-expose-headers', 'x-correlation-id');
    res.setHeader('vary', 'origin');
  };
  const server = createHttps({ key: o.tls.key, cert: o.tls.cert }, (req, res) => {
    void (async () => {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'https://local');
      if (method === 'OPTIONS') {
        cors(res);
        res.setHeader('access-control-allow-methods', o.cors.allowMethods.join(','));
        res.setHeader('access-control-allow-headers', o.cors.allowHeaders.join(','));
        res.setHeader('access-control-max-age', String(o.cors.maxAge));
        res.writeHead(204).end();
        return;
      }
      const finish = (status: number, routeKey: string | null, logs = ''): void => {
        requests.push({ method, path: url.pathname, routeKey, status, logs });
      };
      const found = table.find((r) => r.method === method && r.regex.test(url.pathname));
      cors(res);
      if (found === undefined) {
        finish(404, null);
        res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not Found"}');
        return;
      }
      const bearer = /^Bearer (.+)$/.exec(req.headers['authorization'] ?? '')?.[1];
      const claims = bearer === undefined ? null : decodeClaims(bearer);
      const now = Date.now() / 1000;
      const authorized =
        claims !== null &&
        claims['iss'] === o.issuer &&
        (claims['aud'] === o.audience || claims['client_id'] === o.audience) &&
        typeof claims['exp'] === 'number' &&
        claims['exp'] > now;
      if (!authorized) {
        finish(401, found.key);
        res
          .writeHead(401, { 'content-type': 'application/json' })
          .end('{"message":"Unauthorized"}');
        return;
      }
      const fn = fnByName.get(found.fn);
      if (fn === undefined) throw new Error(`E2E_APIGW_NO_FUNCTION: ${found.fn}`);
      const match = found.regex.exec(url.pathname) ?? [];
      const names = [...found.key.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] as string);
      const pathParameters = Object.fromEntries(
        names.map((n, i) => [n, decodeURIComponent(match[i + 1] ?? '')]),
      );
      const headers = Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.join(',') : (v ?? ''),
        ]),
      );
      const body = await readBody(req);
      const event = {
        version: '2.0',
        routeKey: found.key,
        rawPath: url.pathname,
        rawQueryString: url.search.slice(1),
        headers,
        queryStringParameters: url.search === '' ? undefined : Object.fromEntries(url.searchParams),
        pathParameters: Object.keys(pathParameters).length === 0 ? undefined : pathParameters,
        body: body === '' ? undefined : body,
        isBase64Encoded: false,
        requestContext: {
          requestId: `local-${String(++seq)}`,
          http: { method, path: url.pathname },
          authorizer: { jwt: { claims, scopes: null } },
        },
      };
      const r = await invokeLambda(fn, event, o.emulators());
      const out = (r.payload ?? {}) as {
        statusCode?: number;
        headers?: Record<string, string>;
        body?: string;
      };
      const status = r.ok ? (out.statusCode ?? 200) : 502;
      finish(status, found.key, r.logs);
      res.writeHead(
        status,
        r.ok
          ? { 'content-type': 'application/json', ...(out.headers ?? {}) }
          : { 'content-type': 'application/json' },
      );
      res.end(r.ok ? (out.body ?? '') : '{"message":"Internal Server Error"}');
    })().catch((e: unknown) => {
      res.writeHead(500).end(String(e));
    });
  });
  const endpoint = await listen(server, o.port);
  return { endpoint, requests, stop: () => close(server) };
}

export interface WebServer {
  readonly origin: string;
  /** The Content-Security-Policy header value served with every HTML response. */
  readonly csp: string;
  stop(): Promise<void>;
}
export interface WebServerOptions {
  readonly port: number;
  readonly tls: TlsMaterial;
  readonly distDir: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly apiOrigin: string;
  readonly artifactOrigin: string;
  readonly styleJson: unknown;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

export async function startWebServer(o: WebServerOptions): Promise<WebServer> {
  const cspModule = (await import(pathToFileURL(join(CDK_DIR, 'dist', 'lib', 'csp.js')).href)) as {
    buildCsp(i: Record<string, unknown>): string;
  };
  const csp = cspModule.buildCsp({
    apiOrigin: o.apiOrigin,
    cognitoOrigin: new URL(String(o.config['cognitoDomain'])).origin,
    iotWssOrigin: `wss://${String(o.config['iotEndpoint'])}`,
    artifactOrigin: o.artifactOrigin,
  });
  const server = createHttps({ key: o.tls.key, cert: o.tls.cert }, (req, res) => {
    const url = new URL(req.url ?? '/', 'https://local');
    const send = (status: number, type: string, body: string | Buffer): void => {
      res.writeHead(status, {
        'content-type': type,
        'content-security-policy': csp,
        'cache-control': 'no-store',
      });
      res.end(body);
    };
    if (url.pathname === '/config.json') {
      send(200, 'application/json', JSON.stringify(o.config));
      return;
    }
    if (url.pathname === '/tiles/style.json') {
      send(200, 'application/json', JSON.stringify(o.styleJson));
      return;
    }
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(o.distDir, rel);
    if (file.startsWith(o.distDir) && existsSync(file) && statSync(file).isFile()) {
      send(200, MIME[extname(file)] ?? 'application/octet-stream', readFileSync(file));
      return;
    }
    send(200, MIME['.html'] as string, readFileSync(join(o.distDir, 'index.html')));
  });
  const origin = await listen(server, o.port);
  return { origin, csp, stop: () => close(server) };
}

export const WEB_DIST_TEST = join(REPO_ROOT, 'apps', 'web', 'dist-test');
