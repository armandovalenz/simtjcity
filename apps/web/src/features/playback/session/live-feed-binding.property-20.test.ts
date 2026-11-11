// Feature: 3d-playback, Property 20: Telemetry dots follow only the active run, its status and the Role
// Validates: Requirements 15.10 (and 7.2, 7.3, 7.5, 13.4, 15.5, 15.6, 15.8)
// @vitest-environment node
import {
  PERMISSION_MATRIX,
  ROLES,
  RUN_STATUSES,
  TERMINAL_RUN_STATUSES,
  type RunStatus,
  type TelemetrySample,
} from '@simtj/contracts';
import {
  derivePlaybackView,
  effectiveRunStatus,
  emptyLiveFeed,
  isTelemetryFresh,
  liveDots,
  type LiveFeedState,
} from '@simtj/playback';
import { arbLiveEventSequence } from '@simtj/playback/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bindLiveFeed, type LiveBus } from './live-feed-binding';
import { createRoleGate, grantsFor } from '../role-gate';

const terminal = new Set<string>(TERMINAL_RUN_STATUSES);
const FRESH_MS = 10_000;

interface StubBus extends LiveBus {
  emitSample(runId: string, sample: TelemetrySample): void;
  emitReady(runId: string): void;
  emitState(runId: string | null, status: RunStatus | null): void;
  handlerCount(): number;
}

function stubBus(): StubBus {
  const sample: Array<(p: never) => void> = [];
  const ready: Array<(p: never) => void> = [];
  const state: Array<(p: never) => void> = [];
  const bus = {
    on(name: string, fn: (p: never) => void) {
      const list = name === 'realtime.telemetrySample' ? sample : ready;
      list.push(fn);
      return () => {
        list.splice(list.indexOf(fn), 1);
      };
    },
    subscribe(_name: string, fn: (p: never) => void) {
      state.push(fn);
      fn(null as never);
      return () => {
        state.splice(state.indexOf(fn), 1);
      };
    },
    emitSample: (runId: string, s: TelemetrySample) => {
      sample.forEach((f) => {
        f({ ...s, runId } as never);
      });
    },
    emitReady: (runId: string) => {
      ready.forEach((f) => {
        f({
          runId,
          projectId: 'prj-x',
          correlationId: '11111111-2222-3333-4444-555555555555',
        } as never);
      });
    },
    emitState: (runId: string | null, status: RunStatus | null) => {
      state.forEach((f) => {
        f(
          (runId === null
            ? null
            : { runId, displayedState: { status }, connection: null }) as never,
        );
      });
    },
    handlerCount: () => sample.length + ready.length + state.length,
  };
  return bus;
}

const arbRole = fc.option(fc.constantFrom(...ROLES), { nil: null });
const arbFetched = fc.option(fc.constantFrom<RunStatus>(...RUN_STATUSES), { nil: null });

describe('Property 20: Telemetry dots follow only the active run, its status and the Role', () => {
  it('matches an oracle written from PERMISSION_MATRIX after every step', () => {
    fc.assert(
      fc.property(
        arbRole,
        arbFetched,
        fc.boolean(),
        arbLiveEventSequence,
        (role, fetched, hasActive, seq) => {
          const gate = createRoleGate(role);
          const viewLive = gate('run.viewLive');
          expect(viewLive).toBe(
            role !== null && PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW',
          );
          const activeRunId = hasActive ? seq.ids.active : null;
          const bus = stubBus();
          let now = 0;
          let state: LiveFeedState = emptyLiveFeed(activeRunId);
          const ctx = () => ({ activeRunId, viewLive, fetchedStatus: fetched });
          const unbind = bindLiveFeed(
            bus,
            ctx,
            (s) => {
              state = s;
            },
            () => now,
          );

          // The oracle.
          let lastSample: TelemetrySample | null = null;
          let lastAt: number | null = null;
          let readySeen = false;
          let terminalSeen = fetched !== null && terminal.has(fetched);

          for (const step of seq.steps) {
            const before = state;
            let otherRun = false;
            if (step.kind === 'advance') {
              now += step.ms;
            } else {
              const e = step.event;
              if (e.kind === 'telemetrySample') {
                bus.emitSample(e.runId, e.sample);
                otherRun = e.runId !== activeRunId;
                if (!otherRun && viewLive && activeRunId !== null && !readySeen) {
                  lastSample = e.sample;
                  lastAt = now;
                }
              } else if (e.kind === 'replayReady') {
                bus.emitReady(e.runId);
                otherRun = e.runId !== activeRunId;
                if (!otherRun && viewLive && activeRunId !== null) readySeen = true;
              } else {
                bus.emitState(e.state?.runId ?? null, e.state?.status ?? null);
                otherRun = e.state !== null && e.state.runId !== activeRunId;
                if (e.state !== null && !otherRun && viewLive && activeRunId !== null) {
                  if (e.state.status !== null && terminal.has(e.state.status)) terminalSeen = true;
                }
              }
              if (otherRun) expect(state).toBe(before); // 15.6
            }

            const dots = liveDots(state, ctx(), now);
            const fresh = lastAt !== null && now - lastAt < FRESH_MS;
            const expected =
              viewLive &&
              activeRunId !== null &&
              !terminalSeen &&
              fresh &&
              !readySeen &&
              lastSample !== null
                ? lastSample.vehicles.map((v) => v.vehicleId)
                : [];
            expect(dots.map((d) => d.vehicleId)).toEqual(expected);

            // 15.8: the waiting notice and LIVE are mutually exclusive.
            if (activeRunId !== null && fetched !== null) {
              const status = effectiveRunStatus(fetched, state.liveStatus) ?? fetched;
              const vm = derivePlaybackView({
                roleKnown: role !== null,
                grants: grantsFor(gate),
                run: { kind: 'run', status, hasManifestKey: false },
                replay: 'idle',
                telemetryFresh: isTelemetryFresh(state.lastSampleAtMs, now),
                replayReadyReceived: state.replayReadyReceived,
                buildingsAvailable: false,
              });
              const nonTerminal = !terminalSeen;
              const waiting = viewLive && nonTerminal && !readySeen && !fresh && gate('run.replay');
              if (vm.dataMode === 'LIVE') expect(vm.liveNotice).toBeNull();
              if (viewLive && nonTerminal && !terminal.has(fetched) && !readySeen && !fresh) {
                expect(vm.liveNotice).toBe(waiting ? 'waitingForLiveSamples' : null);
                expect(vm.dataMode).not.toBe('LIVE');
              }
            }
          }
          unbind();
          expect(bus.handlerCount()).toBe(0);
        },
      ),
    );
  });
});
