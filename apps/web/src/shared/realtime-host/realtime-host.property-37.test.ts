// Feature: web-shell-auth, Property 37: The Realtime_Host runs a controller exactly while the route
// has a run and the Role may watch live (model-based)
// Validates: Requirements 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.11, 20.12
import { authorize, ID_PATTERNS, ROLES, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRecordingLogger } from '../logging/testing';
import { activeRunFromLocation } from './active-run-id';
import {
  createRealtimeHost,
  decideRealtimeTarget,
  type RealtimeControllerDeps,
  type RealtimeControllerFactory,
} from './realtime-host';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RUN_IDS = ['run-a1', 'run-b2', 'run-c3'] as const;
const PROJECT = 'prj-p1';

interface Location {
  pathname: string;
  search: string;
}

const locations: fc.Arbitrary<Location> = fc.oneof(
  fc.constant({ pathname: '/projects', search: '' }),
  fc.constant({ pathname: `/projects/${PROJECT}/editor`, search: '' }),
  fc.constant({ pathname: `/projects/${PROJECT}/playback`, search: '' }),
  fc
    .constantFrom(...RUN_IDS)
    .map((r) => ({ pathname: `/projects/${PROJECT}/runs/${r}/live`, search: '' })),
  fc
    .constantFrom(...RUN_IDS)
    .map((r) => ({ pathname: `/projects/${PROJECT}/playback`, search: `?runId=${r}` })),
  fc
    .constantFrom('Run_X', 'run-', 'run-A', 'x')
    .map((r) => ({ pathname: `/projects/${PROJECT}/runs/${r}/live`, search: '' })),
  fc
    .constantFrom('Run_X', 'run-', '', 'prj-1')
    .map((r) => ({ pathname: `/projects/${PROJECT}/playback`, search: `?runId=${r}` })),
);

type Step =
  | { kind: 'navigate'; location: Location }
  | { kind: 'role'; role: Role | null }
  | { kind: 'signOut' }
  | { kind: 'signIn'; role: Role | null };

const steps: fc.Arbitrary<Step> = fc.oneof(
  locations.map((location) => ({ kind: 'navigate', location }) as const),
  fc.constantFrom<Role | null>(...ROLES, null).map((role) => ({ kind: 'role', role }) as const),
  fc.constant({ kind: 'signOut' } as const),
  fc.constantFrom<Role | null>(...ROLES, null).map((role) => ({ kind: 'signIn', role }) as const),
);

const faultSet = fc.record({ load: fc.boolean(), start: fc.boolean() });
const scenario = fc.record({
  role: fc.constantFrom<Role | null>(...ROLES, null),
  location: locations,
  script: fc.array(fc.tuple(steps, faultSet), { maxLength: 25 }),
});

const mayWatchLive = (role: Role | null): boolean =>
  authorize({ role, permission: 'run.viewLive', isProjectMember: true, isRunCreator: false })
    .allowed;

describe('Property 37: Realtime_Host (model-based)', () => {
  it('activeRunFromLocation returns a run only for the two route shapes with a valid runId', () => {
    fc.assert(
      fc.property(locations, (loc) => {
        const run = activeRunFromLocation(loc.pathname, loc.search);
        const live = /^\/projects\/([^/]+)\/runs\/([^/]+)\/live$/.exec(loc.pathname);
        const playback = loc.pathname === `/projects/${PROJECT}/playback`;
        const queryRun = new URLSearchParams(loc.search).get('runId');
        const expectedRun = live !== null ? (live[2] ?? '') : playback ? queryRun : null;
        if (expectedRun !== null && ID_PATTERNS.run.test(expectedRun)) {
          expect(run).toEqual({ projectId: PROJECT, runId: expectedRun });
        } else {
          expect(run).toBeNull();
        }
      }),
    );
  });

  it('runs a controller exactly while the route has a run and the Role may watch live', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario,
        async ({ role: initialRole, location: initialLocation, script }) => {
          const events: string[] = [];
          let started = 0;
          let maxStarted = 0;
          let loadCalls = 0;
          const factoryDeps: RealtimeControllerDeps[] = [];
          const startArgs: unknown[] = [];
          let fault = { load: false, start: false };
          const logger = createRecordingLogger();
          let busWrites = 0;
          const bus = {
            emit: () => true,
            on: () => () => undefined,
            get: () => null,
            set: () => {
              busWrites += 1;
              return true;
            },
            subscribe: () => () => undefined,
          } as unknown as RealtimeControllerDeps['bus'];

          const factory: RealtimeControllerFactory = (deps) => {
            factoryDeps.push(deps);
            return {
              start(target) {
                startArgs.push(target);
                if (fault.start) throw new Error('start failed');
                started += 1;
                maxStarted = Math.max(maxStarted, started);
                events.push(`start:${deps.runId}`);
              },
              stop() {
                started -= 1;
                events.push(`stop:${deps.runId}`);
              },
            };
          };
          let counter = 0;
          const host = createRealtimeHost({
            load: () => {
              loadCalls += 1;
              return fault.load ? Promise.reject(new Error('chunk')) : Promise.resolve(factory);
            },
            services: {
              bus,
              api: {} as RealtimeControllerDeps['api'],
              getAccessToken: () => Promise.resolve('t'),
              logger,
              config: {} as RealtimeControllerDeps['config'],
            },
            logger,
            newCorrelationId: () =>
              `00000000-0000-4000-8000-${String((counter += 1)).padStart(12, '0')}`,
          });

          let role = initialRole;
          let sessionActive = true;
          let location = initialLocation;
          let modelRun: string | null = null; // runId of the handle the model expects
          let factoryLoaded = false;

          const check = async (stepFault: { load: boolean; start: boolean }): Promise<void> => {
            fault = stepFault;
            const eventsBefore = events.length;
            const loadsBefore = loadCalls;
            const depsBefore = factoryDeps.length;
            const logsBefore = logger.entries.length;
            const target = decideRealtimeTarget({
              activeRun: activeRunFromLocation(location.pathname, location.search),
              liveAllowed: mayWatchLive(role),
              sessionActive,
            });
            await host.sync(target);
            const stepEvents = events.slice(eventsBefore);
            const failures = logger.entries.slice(logsBefore);

            const hadRun = modelRun;
            let expectLoad = false;
            let expectFailure = false;
            if (target === null) {
              modelRun = null;
            } else if (hadRun === target.runId) {
              // same run: nothing changes (20.5)
            } else {
              modelRun = null;
              if (!factoryLoaded) {
                expectLoad = true;
                if (stepFault.load) expectFailure = true;
                else factoryLoaded = true;
              }
              if (!expectFailure) {
                if (stepFault.start) expectFailure = true;
                else modelRun = target.runId;
              }
            }

            // Events: stop of the old handle first, then start of the new one.
            const expectedEvents: string[] = [];
            if (hadRun !== null && (target === null || hadRun !== target.runId))
              expectedEvents.push(`stop:${hadRun}`);
            if (modelRun !== null && modelRun !== hadRun) expectedEvents.push(`start:${modelRun}`);
            expect(stepEvents).toEqual(expectedEvents);
            expect(started).toBe(modelRun === null ? 0 : 1);
            expect(maxStarted).toBeLessThanOrEqual(1);
            expect(host.current()?.runId ?? null).toBe(modelRun);
            expect(loadCalls - loadsBefore).toBe(expectLoad ? 1 : 0);
            if (target === null) expect(loadCalls - loadsBefore).toBe(0);

            // Factory deps and start target (20.8, 20.12).
            for (let i = depsBefore; i < factoryDeps.length; i += 1) {
              const deps = factoryDeps[i];
              expect(Object.keys(deps ?? {}).sort()).toEqual([
                'api',
                'bus',
                'config',
                'getAccessToken',
                'logger',
                'projectId',
                'runId',
              ]);
              expect(startArgs[i]).toEqual({ projectId: deps?.projectId, runId: deps?.runId });
            }

            // Failures: one entry with the run and a UUID Correlation_Id, and no LIVE claim.
            expect(failures).toHaveLength(expectFailure ? 1 : 0);
            if (expectFailure && target !== null) {
              const entry = failures[0];
              expect(entry?.['failureCategory']).toBe('REALTIME_HOST_START_FAILED');
              expect(entry?.['runId']).toBe(target.runId);
              expect(UUID.test(String(entry?.['correlationId']))).toBe(true);
              expect(host.current()).toBeNull();
            }
            expect(busWrites).toBe(0);
          };

          await check({ load: false, start: false });
          for (const [step, stepFault] of script) {
            switch (step.kind) {
              case 'navigate':
                location = step.location;
                break;
              case 'role':
                role = step.role;
                break;
              case 'signOut':
                sessionActive = false;
                role = null;
                break;
              case 'signIn':
                sessionActive = true;
                role = step.role;
                break;
            }
            await check(stepFault);
          }
        },
      ),
    );
  });
});
