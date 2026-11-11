// LOCAL TEST FIXTURE, not AWS IoT Core. An `aedes` MQTT broker behind a `ws` server on 127.0.0.1
// that applies the REAL Iot_Authorizer decision (createAuthorizerHandler, local JWKS, memory
// lookups) and then enforces the policy documents it returns for connect client ID, subscribe,
// publish and receive, with the explicit Deny winning, as IoT Core does.
//
// What this is NOT: it proves nothing about IoT Core itself (custom authorizer invocation,
// signing, MQTT 5, quotas, real policy evaluation edge cases). It is the local analogue of
// criteria 1.10 and 1.15, never a substitute for the human-approved dev run (IR-013).
//
// Protocol: aedes speaks MQTT 3.1 / 3.1.1 only, so clients must connect with protocolVersion 4.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import {
  createAuthorizerHandler,
  type AuthorizerDeps,
  type AuthorizerResponse,
} from '../authorizer/handler.js';
import { loadAuthorizerConfig } from '../authorizer/config.js';
import type { MemoryLookups } from '../authorizer/memory-lookups.js';
import type { IotPolicyDocument } from '../authorizer/policy.js';
import { createTokenVerifier } from '../authorizer/token.js';
import type { IotDataPort } from '../publisher/publisher.js';
import type { EnvName } from '../topics.js';
import type { LocalJwks } from './local-jwks.js';

export const LOCAL_BROKER_ACCOUNT_ID = '123456789012';
export const LOCAL_BROKER_REGION = 'us-west-2';

export type BrokerAction = 'connect' | 'subscribe' | 'publish' | 'receive';
export interface BrokerDecision {
  readonly action: BrokerAction;
  readonly resource: string;
  readonly allowed: boolean;
}

export interface LocalBrokerOptions {
  jwks: LocalJwks;
  lookups: Pick<MemoryLookups, 'runs' | 'members' | 'projects'>;
  env?: EnvName;
  region?: string;
  accountId?: string;
  /** Epoch ms used by the authorizer (token expiry and TTLs). Default: the wall clock. */
  nowMs?: () => number;
}

export interface LocalBroker {
  readonly isFake: true;
  readonly port: number;
  /** `ws://127.0.0.1:<port>/mqtt?...`, built the way the browser builds the WSS URL. */
  urlFor(i: { token: string; runId: string }): string;
  /** Every line the real authorizer handler logged. */
  readonly authorizerLines: readonly string[];
  /** Every policy decision the broker made after the authorizer allowed a connection. */
  readonly decisions: readonly BrokerDecision[];
  /** Number of upgrade requests the authorizer refused. */
  readonly refusedConnections: () => number;
  /** The broker, for direct injection in tests (a publish that bypasses client policy). */
  readonly aedes: Aedes;
  close(): Promise<void>;
}

interface Session {
  readonly docs: readonly IotPolicyDocument[];
}

const escapeRegExp = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const globToRegExp = (g: string): RegExp =>
  new RegExp(`^${g.split('*').map(escapeRegExp).join('.*')}$`);

/** Pure. IoT evaluation in miniature: an explicit Deny wins; otherwise an Allow is required. */
export function evaluatePolicy(
  docs: readonly IotPolicyDocument[],
  action: string,
  resource: string,
): boolean {
  let allowed = false;
  for (const doc of docs) {
    for (const st of doc.Statement) {
      const actions = typeof st.Action === 'string' ? [st.Action] : st.Action;
      const resources = typeof st.Resource === 'string' ? [st.Resource] : st.Resource;
      const actionMatch = actions.some((a) => globToRegExp(a).test(action));
      const resourceMatch = resources.some((r) => globToRegExp(r).test(resource));
      if (!actionMatch || !resourceMatch) continue;
      if (st.Effect === 'Deny') return false;
      allowed = true;
    }
  }
  return allowed;
}

export async function startLocalBroker(o: LocalBrokerOptions): Promise<LocalBroker> {
  const env: EnvName = o.env ?? 'dev';
  const region = o.region ?? LOCAL_BROKER_REGION;
  const accountId = o.accountId ?? LOCAL_BROKER_ACCOUNT_ID;
  const arn = `arn:aws:iot:${region}:${accountId}`;
  const nowMs = o.nowMs ?? ((): number => Date.now());

  const config = loadAuthorizerConfig({
    USER_POOL_ID: o.jwks.userPoolId,
    ACCEPTED_CLIENT_IDS: o.jwks.clientId,
    SIMULATIONS_TABLE: 'local-sim',
    PROJECTS_TABLE: 'local-prj',
    TOPIC_PREFIX: `simtj/${env}/`,
    AWS_REGION: region,
  });
  const authorizerLines: string[] = [];
  const verifier = createTokenVerifier(
    { userPoolId: o.jwks.userPoolId, clientIds: [o.jwks.clientId] },
    {
      onVerifier: (v) => {
        o.jwks.preload(v);
      },
    },
  );
  const deps: AuthorizerDeps = {
    config,
    verifier,
    runs: o.lookups.runs,
    projects: o.lookups.projects,
    members: o.lookups.members,
    clock: { nowMs },
    log: (line) => {
      authorizerLines.push(line);
    },
  };
  const authorize = createAuthorizerHandler(deps);
  const lambdaArn = `arn:aws:lambda:${region}:${accountId}:function:local-authorizer`;

  const decisions: BrokerDecision[] = [];
  let refused = 0;
  const sessions = new WeakMap<IncomingMessage, Session>();
  const decide = (
    session: Session | undefined,
    action: BrokerAction,
    iotAction: string,
    resource: string,
  ): boolean => {
    const allowed = session !== undefined && evaluatePolicy(session.docs, iotAction, resource);
    decisions.push({ action, resource, allowed });
    return allowed;
  };
  const sessionOf = (client: { req?: IncomingMessage | undefined }): Session | undefined =>
    client.req === undefined ? undefined : sessions.get(client.req);

  const aedes = await Aedes.createBroker({
    authenticate: (client, _u, _p, done) => {
      const clientId = client.id;
      const ok = decide(sessionOf(client), 'connect', 'iot:Connect', `${arn}:client/${clientId}`);
      if (ok) {
        done(null, true);
        return;
      }
      const err = Object.assign(new Error('not authorized'), { returnCode: 2 });
      done(err, false);
    },
    authorizeSubscribe: (client, sub, done) => {
      const ok = decide(
        sessionOf(client),
        'subscribe',
        'iot:Subscribe',
        `${arn}:topicfilter/${sub.topic}`,
      );
      // `null` makes aedes answer with SUBACK 128 (failure) for this filter.
      done(null, ok ? sub : null);
    },
    authorizePublish: (client, packet, done) => {
      if (client === null) {
        done(null);
        return;
      }
      const ok = decide(
        sessionOf(client),
        'publish',
        'iot:Publish',
        `${arn}:topic/${packet.topic}`,
      );
      done(ok ? null : new Error('publish not authorized'));
    },
    authorizeForward: (client, packet) => {
      const ok = decide(
        sessionOf(client),
        'receive',
        'iot:Receive',
        `${arn}:topic/${packet.topic}`,
      );
      return ok ? packet : null;
    },
  });

  const http: Server = createServer();
  const wss = new WebSocketServer({
    server: http,
    handleProtocols: (protocols) => (protocols.has('mqtt') ? 'mqtt' : false),
    // The authorizer runs on the upgrade request, as IoT Core's custom authorizer does.
    verifyClient: (info, cb) => {
      const req = info.req;
      const queryString = (req.url ?? '').split('?')[1] ?? '';
      authorize({ protocolData: { http: { queryString } } }, { invokedFunctionArn: lambdaArn })
        .then((response: AuthorizerResponse) => {
          if (response.isAuthenticated) {
            sessions.set(req, { docs: response.policyDocuments });
            cb(true);
          } else {
            refused += 1;
            cb(false, 401, 'Unauthorized');
          }
        })
        .catch(() => {
          refused += 1;
          cb(false, 401, 'Unauthorized');
        });
    },
  });
  wss.on('connection', (socket, req) => {
    const stream = createWebSocketStream(socket);
    stream.on('error', () => undefined);
    aedes.handle(stream, req);
  });
  await new Promise<void>((resolve) => {
    http.listen(0, '127.0.0.1', resolve);
  });
  const port = (http.address() as AddressInfo).port;

  return {
    isFake: true,
    port,
    urlFor: ({ token, runId }) =>
      `ws://127.0.0.1:${String(port)}/mqtt?x-amz-customauthorizer-name=${encodeURIComponent(
        `simtj-${env}-authorizer`,
      )}&runId=${encodeURIComponent(runId)}&token=${encodeURIComponent(token)}`,
    authorizerLines,
    decisions,
    refusedConnections: () => refused,
    aedes,
    async close() {
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
      await new Promise<void>((resolve) => {
        aedes.close(() => {
          resolve();
        });
      });
      await new Promise<void>((resolve) => {
        http.close(() => {
          resolve();
        });
        http.closeAllConnections();
      });
    },
  };
}

/**
 * LABELLED FAKE `IotDataPort`: injects into the local broker, so the real
 * `createRunEventPublisher` publishes into it. Bypasses client publish policy, as IoT Data Plane
 * `Publish` does.
 */
export function createLocalIotDataPort(broker: Pick<LocalBroker, 'aedes'>): IotDataPort & {
  readonly isFake: true;
} {
  return {
    isFake: true,
    publish: (m) =>
      new Promise<void>((resolve, reject) => {
        broker.aedes.publish(
          {
            cmd: 'publish',
            qos: m.qos,
            dup: false,
            retain: m.retain,
            topic: m.topic,
            payload: Buffer.from(m.payload),
          },
          (err) => {
            if (err) reject(err);
            else resolve();
          },
        );
      }),
  };
}
