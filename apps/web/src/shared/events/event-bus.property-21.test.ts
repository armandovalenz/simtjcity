import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createRecordingLogger } from '../logging/testing';
import { createEventBus } from './event-bus';
import { BUS_GUARDS, type BusEventName, type BusStateName } from './event-map';

const lon = fc.double({ min: -180, max: 180, noNaN: true });
const lat = fc.double({ min: -90, max: 90, noNaN: true });
const secretKey = fc.constantFrom(
  'token',
  'accessToken',
  'url',
  'clientId',
  's3Key',
  'email',
  'extra',
);

const telemetry = fc.record({
  runId: fc.constant('run-demo'),
  simTimeSeconds: fc.integer({ min: 0, max: 3600 }),
  part: fc.constant(1),
  partCount: fc.constant(1),
  vehicles: fc.array(
    fc.record({
      vehicleId: fc.constantFrom('veh1', 'veh2', 'bus_3'),
      position: fc.tuple(lon, lat),
      speedMps: fc.double({ min: 0, max: 40, noNaN: true }),
      headingDeg: fc.double({ min: 0, max: 359, noNaN: true }),
      vehicleType: fc.option(fc.constantFrom('passenger', 'bus'), { nil: undefined }),
    }),
    { maxLength: 5 },
  ),
});
const replayReady = fc.record({
  runId: fc.constant('run-demo'),
  projectId: fc.constant('prj-demo'),
  correlationId: fc.uuid(),
});
const projectActive = fc.constant({ projectId: 'prj-demo' });
const mapView = fc.record({
  center: fc.tuple(lon, lat),
  zoom: fc.double({ min: 0, max: 24, noNaN: true }),
  bearing: fc.double({ min: -180, max: 180, noNaN: true }),
  pitch: fc.double({ min: 0, max: 85, noNaN: true }),
});
const runGate = fc.record({ visible: fc.boolean(), enabled: fc.boolean() });
const dataMode = fc.record({
  playback: fc.constantFrom('LIVE', 'REPLAY', 'NO_RUN', null),
  realtime: fc.constantFrom('LIVE', null),
});
const simulated = fc.uniqueArray(fc.constantFrom('editor', 'playback', 'realtime', 'comparison'));

const EVENTS: Array<readonly [BusEventName, fc.Arbitrary<unknown>]> = [
  ['realtime.telemetrySample', telemetry],
  ['realtime.replayReady', replayReady],
];
const STATES: Array<readonly [BusStateName, fc.Arbitrary<unknown>]> = [
  ['project.active', projectActive],
  ['map.view', mapView],
  ['editor.runGate', runGate],
  ['labels.dataMode', dataMode],
  ['labels.simulated', simulated],
  ['realtime.runState', fc.constant(null)],
];

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 21: The App_Event_Bus delivers only payloads that pass their guards
  it('Property 21: The App_Event_Bus delivers only payloads that pass their guards (Validates: Requirements 4.5, 4.7, 8.5)', () => {
    fc.assert(
      fc.property(
        fc.oneof(...[...EVENTS, ...STATES].map(([n, a]) => a.map((v) => [n, v] as const))),
        secretKey,
        fc.stringMatching(/^SECRET-[a-z]{8,16}$/),
        fc.anything(),
        (entry, key, secret, garbage) => {
          const [name, valid] = entry;
          const logger = createRecordingLogger();
          const bus = createEventBus(logger);
          const isEvent = EVENTS.some(([n]) => n === name);
          const delivered = vi.fn();
          if (isEvent) bus.on(name as BusEventName, delivered);
          else bus.subscribe(name as BusStateName, delivered);
          delivered.mockClear();

          const deliver = (payload: unknown): boolean =>
            isEvent
              ? bus.emit(name as BusEventName, payload as never)
              : name === 'project.active'
                ? bus.setProjectActive(payload as never)
                : bus.set(name as never, payload as never);

          // Accepted exactly when the guard accepts.
          expect(BUS_GUARDS[name](valid)).toBe(true);
          expect(deliver(valid)).toBe(true);
          expect(delivered).toHaveBeenCalledTimes(1);
          expect(delivered).toHaveBeenLastCalledWith(valid);
          expect(logger.entries).toEqual([]);

          // A payload with an added token, URL, client ID, S3 key or email key is dropped.
          const stateBefore = isEvent ? null : bus.get(name as BusStateName);
          const rejected: unknown[] = [garbage];
          if (typeof valid === 'object' && valid !== null && !Array.isArray(valid)) {
            rejected.push({ ...valid, [key]: secret });
          }
          if (name === 'realtime.runState') rejected.push({ runId: 'run-demo' });
          for (const payload of rejected) {
            if (BUS_GUARDS[name](payload)) continue; // fc.anything() can hit a valid value; skip it
            delivered.mockClear();
            logger.clear();
            expect(deliver(payload)).toBe(false);
            expect(delivered).not.toHaveBeenCalled();
            if (!isEvent) expect(bus.get(name as BusStateName)).toBe(stateBefore);
            expect(logger.entries).toEqual([
              { level: 'warn', event: name, failureCategory: 'EVENT_PAYLOAD_INVALID' },
            ]);
            expect(JSON.stringify(logger.entries)).not.toContain(secret);
          }
        },
      ),
    );
  });
});
