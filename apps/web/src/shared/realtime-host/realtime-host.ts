// Realtime_Host (Requirement 20, WS-16). Starts and stops the headless Realtime_Controller of the
// `realtime` Feature_Module. It never builds topics, WSS URLs or authorizer names (20.8), and it
// never imports a Feature_Module: the loader is injected by `app/features/registry.ts`.
import type { ApiClient } from '../api/api-client';
import type { RuntimeConfig } from '../config/runtime-config';
import type { AppEventBus } from '../events/event-bus';
import type { ClientLogger } from '../logging/types';
import type { ActiveRun } from './active-run-id';

export interface RealtimeControllerDeps {
  projectId: string;
  runId: string;
  bus: AppEventBus;
  api: ApiClient;
  getAccessToken: () => Promise<string>;
  logger: ClientLogger;
  config: RuntimeConfig;
}

export interface RealtimeControllerHandle {
  start(target?: { projectId: string; runId: string }): void;
  stop(): void;
}

export type RealtimeControllerFactory = (deps: RealtimeControllerDeps) => RealtimeControllerHandle;

export type RealtimeTarget = { projectId: string; runId: string } | null;

/** Pure (20.2, 20.3, 20.7). */
export function decideRealtimeTarget(i: {
  activeRun: ActiveRun;
  liveAllowed: boolean;
  sessionActive: boolean;
}): RealtimeTarget {
  if (!i.sessionActive || !i.liveAllowed || i.activeRun === null) return null;
  return { projectId: i.activeRun.projectId, runId: i.activeRun.runId };
}

export interface RealtimeHost {
  sync: (target: RealtimeTarget) => Promise<void>;
  dispose: () => void;
  current: () => RealtimeTarget;
}

export interface RealtimeHostDeps {
  load: () => Promise<RealtimeControllerFactory>;
  services: Omit<RealtimeControllerDeps, 'projectId' | 'runId'>;
  logger: ClientLogger;
  newCorrelationId: () => string;
}

export function createRealtimeHost(d: RealtimeHostDeps): RealtimeHost {
  let factory: RealtimeControllerFactory | null = null;
  let handle: RealtimeControllerHandle | null = null;
  let target: RealtimeTarget = null;
  let disposed = false;
  let pending = 0;
  let chain: Promise<void> = Promise.resolve();

  // A call, so TypeScript does not keep the narrowing from the check at the top of `apply`.
  const isDisposed = (): boolean => disposed;

  const fail = (runId: string): void => {
    d.logger.error('realtime.host', {
      failureCategory: 'REALTIME_HOST_START_FAILED',
      runId,
      correlationId: d.newCorrelationId(),
    });
  };

  const stopCurrent = (): void => {
    const old = handle;
    handle = null;
    target = null;
    if (old === null) return;
    try {
      old.stop();
    } catch {
      // A controller that throws on stop is already gone as far as the host is concerned.
    }
  };

  async function apply(next: RealtimeTarget): Promise<void> {
    if (disposed) return;
    if (next === null) {
      stopCurrent();
      return;
    }
    if (handle !== null && target !== null && target.runId === next.runId) return; // 20.5
    stopCurrent(); // 20.4: stop the old handle before the new one starts
    if (factory === null) {
      try {
        factory = await d.load();
      } catch {
        fail(next.runId);
        return;
      }
      if (isDisposed()) return;
    }
    try {
      // Same ids in the deps and in the start target (20.12).
      const created = factory({ ...d.services, projectId: next.projectId, runId: next.runId });
      created.start({ projectId: next.projectId, runId: next.runId });
      handle = created;
      target = { projectId: next.projectId, runId: next.runId };
    } catch {
      // No handle is kept and no LIVE claim is set (20.9); the next target change tries again.
      fail(next.runId);
    }
  }

  return {
    sync(next) {
      // With nothing in flight the call runs at once, so `sync(null)` stops the controller before
      // the caller resets the bus (20.7). Otherwise it waits for the previous call (serialized).
      const run = pending === 0 ? apply(next) : chain.then(() => apply(next));
      pending += 1;
      const settled = run.then(
        () => undefined,
        () => undefined,
      );
      chain = settled;
      void settled.then(() => {
        pending -= 1;
      });
      return run;
    },
    dispose() {
      disposed = true;
      stopCurrent();
    },
    current() {
      return target;
    },
  };
}
