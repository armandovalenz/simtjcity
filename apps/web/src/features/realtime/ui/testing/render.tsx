// Test-only render helper for the Run_Status_Panel: real providers (i18n, event bus, session
// reader, router) around a stubbed Api_Client. Nothing here talks to a network or to AWS.
import type { Role, Run } from '@simtj/contracts';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { registerLiveRegion } from '../../../../shared/a11y/announce';
import { ApiClientProvider } from '../../../../shared/api/use-api-client';
import { createEventBus, type BusAdmin } from '../../../../shared/events/event-bus';
import type { RunStateSnapshot } from '../../../../shared/events/run-state-snapshot';
import { installEventBus } from '../../../../shared/events/use-bus';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../../shared/i18n/i18n';
import type { Locale } from '../../../../shared/i18n/locale';
import { createRecordingLogger } from '../../../../shared/logging/testing';
import { installSessionReader } from '../../../../shared/session/active-session';
import { createSessionStore } from '../../../../shared/session/session-store';
import type { ApiClient, ApiResult } from '../../../../shared';

export const TEST_RUN_ID = 'run-abc';
export const TEST_PROJECT_ID = 'prj-abc';
const CORRELATION_ID = '11111111-2222-4333-8444-555555555555';

/** A Run in the given status; only the fields the panel reads. */
export function makeRun(status: Run['status']): Run {
  return {
    runId: TEST_RUN_ID,
    projectId: TEST_PROJECT_ID,
    status,
    correlationId: CORRELATION_ID,
    ...(status === 'SUCCEEDED'
      ? { resultManifestS3Key: 'projects/prj-abc/runs/run-abc/result-manifest.json' }
      : {}),
    ...(status === 'FAILED'
      ? { failure: { category: 'SUMO_ERROR', code: 'INTERNAL_ERROR', message: 'x' } }
      : {}),
  } as unknown as Run;
}

export interface FakeApi extends ApiClient {
  readonly calls: Array<{ path: string; params?: Record<string, string> }>;
}

function createFakeApi(run: Run): FakeApi {
  const calls: FakeApi['calls'] = [];
  const result: ApiResult<Run> = {
    ok: true,
    status: 200,
    data: run,
    correlationId: CORRELATION_ID,
  };
  return {
    calls,
    send: ((endpoint: { path: string }, args?: { params?: Record<string, string> }) => {
      calls.push({
        path: endpoint.path,
        ...(args?.params !== undefined ? { params: args.params } : {}),
      });
      return Promise.resolve(result);
    }) as ApiClient['send'],
    clearCache: () => undefined,
    invalidate: () => undefined,
  };
}

export interface PanelRender extends RenderResult {
  bus: BusAdmin;
  api: FakeApi;
  /** Everything passed to `announce()`, in order. */
  spoken: string[];
  /** Publishes a snapshot on `realtime.runState`, as the controller would. */
  publish(snapshot: RunStateSnapshot | null): void;
}

export interface PanelRenderOptions {
  role?: Role | null;
  locale?: Locale;
  stored?: Run;
}

/** Runs `announce()` synchronously and records what reaches the Live_Region. */
export function captureAnnouncements(): { spoken: string[]; restore: () => void } {
  const spoken: string[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    cb(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  registerLiveRegion((text) => {
    if (text !== '') spoken.push(text);
  });
  return {
    spoken,
    restore: () => {
      registerLiveRegion(null);
      vi.unstubAllGlobals();
    },
  };
}

export function renderWithProviders(
  ui: ReactElement,
  o: PanelRenderOptions = {},
  spoken: string[] = [],
): PanelRender {
  const role = o.role === undefined ? 'simtj-scenario-runner' : o.role;
  const locale = o.locale ?? 'en-US';
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  writer.setClaims(
    role === null
      ? null
      : {
          userSub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
          role,
          origin: 'managedLogin',
          accessExp: 2_000_000_000,
        },
  );
  const bus = createEventBus(createRecordingLogger());
  installEventBus(bus);
  const api = createFakeApi(o.stored ?? makeRun('RUNNING'));
  const result = render(
    <I18nProvider
      environment={{ storage: null, languages: [locale], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <ApiClientProvider client={api}>
        <MemoryRouter>{ui}</MemoryRouter>
      </ApiClientProvider>
    </I18nProvider>,
  );
  return {
    ...result,
    bus,
    api,
    spoken,
    publish: (snapshot) => {
      bus.set('realtime.runState', snapshot);
    },
  };
}

type DisplayedWire = RunStateSnapshot['displayedState'];

/** A valid snapshot for the test run; override any displayed field or the connection. */
export function snapshotOf(
  displayed: Partial<DisplayedWire> = {},
  connection: RunStateSnapshot['connection'] = { kind: 'connected' },
): RunStateSnapshot {
  return {
    runId: TEST_RUN_ID,
    displayedState: {
      status: 'RUNNING',
      progressPercent: null,
      warnings: [],
      lastEventsSequence: null,
      lastTelemetrySequence: null,
      latestTelemetry: null,
      lastEventAt: null,
      phase: 'live',
      stale: false,
      outcome: null,
      error: null,
      ...displayed,
    },
    connection,
  };
}
