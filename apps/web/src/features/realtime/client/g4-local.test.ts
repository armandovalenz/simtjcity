// @vitest-environment node
// LOCAL G4 (task 12.2). Real createRunEventPublisher -> LABELLED-FAKE local aedes broker applying
// the REAL Iot_Authorizer decision -> real mqtt.js transport (MQTT 3.1.1, because aedes speaks
// nothing newer) -> real Realtime_Controller -> `realtime.runState` -> Run_Status_Panel markup.
// NOT run here: AWS IoT Core, Cognito, a deployed authorizer, MQTT 5, a browser. The cloud G4 run
// stays open until a human-approved dev deploy (IR-013).
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import {
  createLocalIotDataPort,
  createLocalJwks,
  createMemoryLookups,
  startLocalBroker,
  type LocalBroker,
  type LocalJwks,
} from '@simtj/realtime/testing';
import { createRunEventPublisher } from '@simtj/realtime';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RuntimeConfig } from '../../../shared';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { createEventBus } from '../../../shared/events/event-bus';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { installEventBus } from '../../../shared/events/use-bus';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { installSessionReader } from '../../../shared/session/active-session';
import { createSessionStore } from '../../../shared/session/session-store';
import { makeEvent, TEST_CORRELATION_ID } from '../model/testing/run-event-arbitraries';
import { RunStatusPanel } from '../ui/RunStatusPanel';
import { makeRealtimeControllerFactory } from './controller';
import type { ControllerPlatform } from './controller-core';
import { createFakeApi, makeRun, okRun } from './testing/harness';
import { createMqttJsTransport, type MqttTransport } from './transport';

const PROJECT = 'prj-abc';
const RUN = 'run-abc';
const SUB = '0b1c2d3e-0000-4000-8000-000000000001';
// Sequences follow rank × 1,000,000 + counter (simulation-lifecycle).
const SEQ = { running: 4_000_000, p25: 4_000_001, p60: 4_000_002, tel: 4_000_003, done: 6_000_001 };

let broker: LocalBroker;
let jwks: LocalJwks;

beforeAll(async () => {
  jwks = createLocalJwks();
  broker = await startLocalBroker({
    jwks,
    lookups: createMemoryLookups({
      runs: { [RUN]: PROJECT },
      projects: { [PROJECT]: 'active' },
      members: { [PROJECT]: [SUB] },
    }),
  });
});
afterAll(async () => {
  await broker.close();
});

async function until(what: string, predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const settle = (ms = 150): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The real mqtt.js transport; only the origin of the URL is redirected to the local broker. */
function localTransport(): MqttTransport {
  const real = createMqttJsTransport({ protocolVersion: 4 });
  return {
    connect: (o) =>
      real.connect({
        ...o,
        url: o.url.replace(/^wss:\/\/[^/]+/, `ws://127.0.0.1:${String(broker.port)}`),
      }),
  };
}

function newPublisher() {
  return createRunEventPublisher({
    transport: createLocalIotDataPort(broker),
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    clock: { nowMs: () => Date.now() },
    log: () => undefined,
  });
}
const target = { env: 'dev', projectId: PROJECT };
const stage = (sequence: number) =>
  makeEvent<'run.stage'>(RUN, sequence, {
    type: 'run.stage',
    fromStatus: 'PREPARING',
    toStatus: 'RUNNING',
  });
const progress = (sequence: number, percent: number) =>
  makeEvent<'run.progress'>(RUN, sequence, {
    type: 'run.progress',
    status: 'RUNNING',
    progressPercent: percent,
  });

describe('local G4: authorized progress is displayed, stale and replayed sequences are ignored', () => {
  it('runs the whole chain against the local broker', async () => {
    expect(CURRENT_SCHEMA_VERSION.RunEvent).toBeDefined();
    const logger = createRecordingLogger();
    const bus = createEventBus(logger);
    installEventBus(bus);
    const { reader, writer } = createSessionStore();
    installSessionReader(reader);
    writer.setClaims({
      userSub: SUB,
      role: 'simtj-scenario-runner',
      origin: 'managedLogin',
      accessExp: 2_000_000_000,
    });

    const snapshots: RunStateSnapshot[] = [];
    bus.subscribe('realtime.runState', (s) => {
      if (s !== null) snapshots.push(s);
    });
    const labels: Array<'LIVE' | null> = [];
    const replayReady: unknown[] = [];
    bus.on('realtime.replayReady', (p) => {
      replayReady.push(p);
    });

    // The stored Run the controller reads through the stub Api_Client (an in-memory Run).
    const api = createFakeApi(okRun(makeRun('RUNNING')));
    const platform: ControllerPlatform = {
      transport: localTransport(),
      clock: { nowMs: () => performance.now() },
      epochMs: () => Date.now(),
      setTimer: (atMs, fn) => {
        const id = setTimeout(fn, Math.max(0, atMs - performance.now()));
        return () => {
          clearTimeout(id);
        };
      },
      random: () => 0.5,
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      setLiveLabel: (_bus, v) => {
        labels.push(v);
      },
    };
    const handle = makeRealtimeControllerFactory(platform)({
      projectId: PROJECT,
      runId: RUN,
      bus,
      api,
      getAccessToken: () =>
        Promise.resolve(
          jwks.signAccessToken({ sub: SUB, 'cognito:groups': ['simtj-scenario-runner'] }),
        ),
      logger,
      config: { envName: 'dev', iotEndpoint: 'local-broker.invalid' } as RuntimeConfig,
    });

    await handle.start();
    await until('connected', () => snapshots.at(-1)?.connection?.kind === 'connected');
    expect(broker.authorizerLines.some((l) => l.includes('"decision":"allow"'))).toBe(true);

    // Authorized events from the REAL publisher are displayed through realtime.runState.
    const publisher = newPublisher();
    const results = [
      await publisher.publish(stage(SEQ.running), target),
      await publisher.publish(progress(SEQ.p25, 25), target),
      await publisher.publish(progress(SEQ.p60, 60), target),
      await publisher.publish(
        makeEvent<'run.telemetry'>(RUN, SEQ.tel, {
          type: 'run.telemetry',
          sample: {
            simTimeSeconds: 12,
            part: 1,
            partCount: 1,
            vehicles: [
              { vehicleId: 'veh0', position: [-117.02, 32.53], speedMps: 8, headingDeg: 90 },
            ],
          },
        }),
        target,
      ),
    ];
    expect(results.every((r) => r.ok)).toBe(true);
    await until('RUNNING at 60', () => {
      const d = snapshots.at(-1)?.displayedState;
      return d?.status === 'RUNNING' && d.progressPercent === 60 && d.latestTelemetry !== null;
    });
    expect(labels.at(-1)).toBe('LIVE');
    // A Player was never involved; this member Scenario Runner passed the authorizer.
    expect(broker.decisions.some((d) => d.action === 'receive' && d.allowed)).toBe(true);

    // A second publisher instance sends an OLDER sequence, and a direct broker publish replays
    // the 25 event. Both reach the client; neither changes the displayed state.
    const received = (): number => broker.decisions.filter((d) => d.action === 'receive').length;
    const before = received();
    const stalePublisher = newPublisher();
    expect((await stalePublisher.publish(progress(SEQ.p25, 10), target)).ok).toBe(true);
    await new Promise<void>((resolve, reject) => {
      broker.aedes.publish(
        {
          cmd: 'publish',
          qos: 1,
          dup: false,
          retain: false,
          topic: `simtj/dev/projects/${PROJECT}/runs/${RUN}/events`,
          payload: Buffer.from(JSON.stringify(progress(SEQ.p25, 25))),
        },
        (e) => {
          if (e) reject(e);
          else resolve();
        },
      );
    });
    await until('both stale deliveries reached the client', () => received() >= before + 2);
    await settle();
    expect(snapshots.at(-1)?.displayedState.progressPercent).toBe(60);
    expect(snapshots.at(-1)?.displayedState.status).toBe('RUNNING');

    // run.completed + a stored SUCCEEDED run: one replayReady, connection closed.
    api.fallback = okRun(makeRun('SUCCEEDED'));
    const done = await publisher.publish(
      makeEvent<'run.completed'>(RUN, SEQ.done, {
        type: 'run.completed',
        status: 'SUCCEEDED',
        resultManifestS3Key: `projects/${PROJECT}/runs/${RUN}/result-manifest.json`,
      }),
      target,
    );
    expect(done.ok).toBe(true);
    await until('final snapshot', () => snapshots.at(-1)?.displayedState.phase === 'final');
    await until('connection closed', () => broker.aedes.connectedClients === 0);
    expect(replayReady).toEqual([
      { runId: RUN, projectId: PROJECT, correlationId: TEST_CORRELATION_ID },
    ]);
    expect(labels.at(-1)).toBeNull();

    // The final snapshot renders in the Run_Status_Panel with the replay copy.
    const markup = renderToStaticMarkup(
      createElement(
        I18nProvider,
        {
          environment: {
            storage: null,
            languages: ['en-US'],
            document: { documentElement: { lang: '' } } as unknown as Document,
          },
          catalogs: SHIPPED_CATALOGS,
        },
        createElement(
          ApiClientProvider,
          { client: api },
          createElement(
            MemoryRouter,
            null,
            createElement(RunStatusPanel, { projectId: PROJECT, runId: RUN }),
          ),
        ),
      ),
    );
    expect(markup).toContain('Succeeded');
    expect(markup).toContain('Live progress ended. Replay uses the verified stored results');
    expect(markup).toContain(`/projects/${PROJECT}/playback?runId=${RUN}`);
    expect(markup).not.toContain('LIVE');
    handle.stop();
  }, 30_000);
});
