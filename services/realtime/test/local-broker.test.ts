// Local analogue of criteria 1.10 and 1.15, against the LABELLED-FAKE aedes broker that applies
// the real Iot_Authorizer decision. This is not IoT Core and does not replace the dev run.
import { ROLES, type Role } from '@simtj/contracts';
import mqtt, { type MqttClient } from 'mqtt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryLookups } from '../src/authorizer/memory-lookups.js';
import { buildRunTopics } from '../src/topics.js';
import {
  createLocalJwks,
  startLocalBroker,
  type LocalBroker,
  type LocalJwks,
} from '../src/testing/index.js';

const PROJECT = 'prj-localproj';
const RUN = 'run-localrun';
const OTHER_RUN = 'run-otherrun';
const SUBS: Record<Role, string> = {
  'simtj-admin': '00000000-0000-4000-8000-000000000001',
  'simtj-scenario-admin': '00000000-0000-4000-8000-000000000002',
  'simtj-scenario-runner': '00000000-0000-4000-8000-000000000003',
  'simtj-player': '00000000-0000-4000-8000-000000000004',
};

let broker: LocalBroker;
let jwks: LocalJwks;
const open: MqttClient[] = [];

const tokenFor = (role: Role): string =>
  jwks.signAccessToken({ sub: SUBS[role], 'cognito:groups': [role] });

function connect(
  role: Role,
  clientId = `${SUBS[role]}-t${String(open.length)}`,
): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(broker.urlFor({ token: tokenFor(role), runId: RUN }), {
      protocolVersion: 4,
      clientId,
      reconnectPeriod: 0,
      connectTimeout: 3_000,
      clean: true,
    });
    open.push(client);
    client.once('connect', () => {
      resolve(client);
    });
    client.once('error', (e) => {
      reject(e);
    });
    client.once('close', () => {
      reject(new Error('closed before CONNACK'));
    });
  });
}

const closed = (client: MqttClient): Promise<void> =>
  new Promise((resolve) => {
    if (!client.connected) resolve();
    else
      client.once('close', () => {
        resolve();
      });
  });

beforeAll(async () => {
  jwks = createLocalJwks();
  const lookups = createMemoryLookups({
    runs: { [RUN]: PROJECT, [OTHER_RUN]: PROJECT },
    projects: { [PROJECT]: 'active' },
    // The Admin needs no membership; the other three Roles are members.
    members: {
      [PROJECT]: [
        SUBS['simtj-scenario-admin'],
        SUBS['simtj-scenario-runner'],
        SUBS['simtj-player'],
      ],
    },
  });
  broker = await startLocalBroker({ jwks, lookups });
});

afterAll(async () => {
  await Promise.all(
    open.map(
      (c) =>
        new Promise<void>((r) => {
          c.end(true, {}, () => {
            r();
          });
        }),
    ),
  );
  await broker.close();
});

describe('local broker, real Iot_Authorizer decision (local analogue of 1.10, 1.15)', () => {
  it('refuses a Player member and lets Scenario Runner, Scenario Admin and Admin connect', async () => {
    const before = broker.refusedConnections();
    await expect(connect('simtj-player')).rejects.toBeDefined();
    expect(broker.refusedConnections()).toBe(before + 1);
    for (const role of ROLES.filter((r) => r !== 'simtj-player')) {
      const c = await connect(role);
      expect(c.connected).toBe(true);
    }
    const lines = broker.authorizerLines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.some((l) => l['reason'] === 'ROLE_DENIED' && l['decision'] === 'deny')).toBe(true);
    expect(lines.filter((l) => l['decision'] === 'allow').length).toBeGreaterThanOrEqual(3);
  });

  it('refuses a client ID outside the connect grant', async () => {
    await expect(connect('simtj-scenario-runner', 'someone-elses-client')).rejects.toBeDefined();
    expect(
      broker.decisions.some(
        (d) => d.action === 'connect' && !d.allowed && d.resource.endsWith('someone-elses-client'),
      ),
    ).toBe(true);
  });

  it('delivers an injected event on the own Events_Topic to a connected subscriber', async () => {
    const topics = buildRunTopics('dev', PROJECT, RUN);
    const client = await connect('simtj-scenario-runner');
    const ack = await client.subscribeAsync([topics.events, topics.telemetry], { qos: 1 });
    expect(ack.every((g) => g.qos < 128)).toBe(true);
    const got = new Promise<string>((resolve) => {
      client.once('message', (topic) => {
        resolve(topic);
      });
    });
    await new Promise<void>((resolve, reject) => {
      broker.aedes.publish(
        {
          cmd: 'publish',
          qos: 1,
          dup: false,
          retain: false,
          topic: topics.events,
          payload: Buffer.from('{}'),
        },
        (e) => {
          if (e) reject(e);
          else resolve();
        },
      );
    });
    expect(await got).toBe(topics.events);
  });

  it('rejects a connected client publishing to its own Events_Topic', async () => {
    const topics = buildRunTopics('dev', PROJECT, RUN);
    const watcher = await connect('simtj-admin');
    await watcher.subscribeAsync(topics.events, { qos: 1 });
    const received: string[] = [];
    watcher.on('message', (t) => {
      received.push(t);
    });
    const publisher = await connect('simtj-scenario-runner');
    await publisher.subscribeAsync(topics.events, { qos: 1 });
    publisher.publish(topics.events, 'forged', { qos: 1 }, () => undefined);
    await closed(publisher);
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toEqual([]);
    expect(
      broker.decisions.some(
        (d) => d.action === 'publish' && !d.allowed && d.resource.endsWith(topics.events),
      ),
    ).toBe(true);
  });

  it("fails a subscription to another run's topic (SUBACK failure)", async () => {
    const other = buildRunTopics('dev', PROJECT, OTHER_RUN);
    const client = await connect('simtj-scenario-admin');
    // mqtt.js reports a SUBACK failure code (>= 128) as an error carrying the SUBACK packet.
    const failure = await client.subscribeAsync([other.events], { qos: 1 }).then(
      () => null,
      (e: unknown) => e as { packet?: { granted?: number[] } },
    );
    expect(failure).not.toBeNull();
    expect(failure?.packet?.granted?.every((g) => g >= 128)).toBe(true);
    expect(
      broker.decisions.some(
        (d) => d.action === 'subscribe' && !d.allowed && d.resource.endsWith(other.events),
      ),
    ).toBe(true);
  });
});
