// Host-facing controller factory (RT-15). The shell sees only `{ start, stop }`; reconnect, retry
// and timers stay private to the module (RT-18). Nothing here renders.
import type { RealtimeControllerDeps, RealtimeControllerFactory } from '../../../shared';
import { setDataModeLabel } from '../../../shared';
import { newCorrelationId } from '../../../shared';
import {
  createControllerCore,
  type ControllerPlatform,
  type RealtimeTargetIds,
} from './controller-core';
import { toRealtimeLogEntry } from './log';
import { registerController, unregisterController, type ControllerCommands } from './registry';
import { createMqttJsTransport } from './transport';

export type { RealtimeTargetIds } from './controller-core';

export interface RealtimeControllerHandleImpl {
  /** No argument: start for the `projectId` and `runId` in the deps. */
  start(target?: RealtimeTargetIds): Promise<void>;
  stop(): void;
}

export function makeRealtimeControllerFactory(
  platform: ControllerPlatform,
): (deps: RealtimeControllerDeps) => RealtimeControllerHandleImpl {
  return (deps) => {
    let current: {
      runId: string;
      core: ReturnType<typeof createControllerCore>;
      commands: ControllerCommands;
    } | null = null;

    function stop(): void {
      if (current === null) return;
      const { runId, core, commands } = current;
      current = null;
      try {
        core.shutdown();
      } finally {
        unregisterController(runId, commands);
      }
    }

    async function start(target?: RealtimeTargetIds): Promise<void> {
      const ids = target ?? { projectId: deps.projectId, runId: deps.runId };
      if (current !== null) {
        if (current.runId === ids.runId) return;
        stop();
      }
      const core = createControllerCore({ ...deps, ...ids, ...platform }, (snapshot) => {
        deps.bus.set('realtime.runState', snapshot);
      });
      const commands: ControllerCommands = {
        reconnect: () => {
          core.reconnect();
        },
        retryLoad: () => {
          core.retryLoad();
        },
      };
      current = { runId: ids.runId, core, commands };
      registerController(ids.runId, commands);
      try {
        await core.run(ids);
      } catch {
        deps.logger.log(
          toRealtimeLogEntry(
            'REALTIME_START_FAILED',
            { event: 'realtime', runId: ids.runId, correlationId: newCorrelationId() },
            'error',
          ),
        );
        stop();
        core.shutdown();
      }
    }

    return { start, stop };
  };
}

export const PRODUCTION_PLATFORM: ControllerPlatform = {
  transport: createMqttJsTransport(),
  clock: { nowMs: () => performance.now() },
  epochMs: () => Date.now(),
  setTimer: (atMs, fn) => {
    const id = setTimeout(fn, Math.max(0, atMs - performance.now()));
    return () => {
      clearTimeout(id);
    };
  },
  random: () => Math.random(),
  randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  setLiveLabel: (_bus, v) => {
    setDataModeLabel('realtime', v);
  },
};

export const createRealtimeController: RealtimeControllerFactory =
  makeRealtimeControllerFactory(PRODUCTION_PLATFORM);
