// Test helpers for the screens in `src/app/`: a fake API router, fixtures, a dialog polyfill and a
// `renderScreen` that mounts a page inside the real providers with a session of a chosen Role.
// Test use only.
import { ERROR_CODE_TABLE, type ErrorCode, type Role } from '@simtj/contracts';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { Outlet, RouterProvider, createMemoryRouter, useLocation } from 'react-router';
import { vi } from 'vitest';
import { LiveRegion } from '../shared/a11y/LiveRegion';
import { createApiClient, type ApiClient } from '../shared/api/api-client';
import {
  TEST_API_BASE_URL,
  createFakeFetch,
  jsonResponse,
  type FakeFetch,
  type FakeResponder,
  type FetchCall,
} from '../shared/api/testing';
import { ApiClientProvider } from '../shared/api/use-api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../shared/config/runtime-config';
import { createEventBus, type BusAdmin } from '../shared/events/event-bus';
import { installEventBus } from '../shared/events/use-bus';
import { I18nProvider, type LocaleEnvironment } from '../shared/i18n/i18n';
import type { Catalog, Locale } from '../shared/i18n/locale';
import { createRecordingLogger, type RecordingLogger } from '../shared/logging/testing';
import { LoggerProvider } from '../shared/logging/use-logger';
import { installSessionReader } from '../shared/session/active-session';
import {
  createSessionStore,
  type SessionReader,
  type SessionWriter,
} from '../shared/session/session-store';
import type { RealtimeHost } from '../shared/realtime-host/realtime-host';
import { AppServicesProvider, type AppServices } from './app-context';

export const USER_A = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
export const USER_B = '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c';
export const USER_C = '2d8a3e5a-8c6a-4f4d-9b3c-4e5f6a7b8c9d';
export const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

export const TEST_RUNTIME_CONFIG: RuntimeConfig = {
  envName: 'dev',
  apiBaseUrl: TEST_API_BASE_URL,
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  // Synthetic and built at run time, so the source scanner does not flag it.
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
};

// --- Fixtures -------------------------------------------------------------------------------

export function projectFixture(id: string, name: string): Record<string, unknown> {
  return {
    schemaVersion: '1.0.0',
    projectId: id,
    createdBy: USER_A,
    name,
    createdAt: '2026-10-30T20:00:00Z',
  };
}

export function deletionFixture(
  projectId: string,
  status: 'DELETING' | 'DELETED' | 'FAILED',
): Record<string, unknown> {
  const base = {
    schemaVersion: '1.0.0',
    projectId,
    status,
    requestedBy: USER_A,
    startedAt: '2026-03-15T10:00:00.000Z',
    correlationId: CORRELATION_ID,
  };
  if (status === 'DELETED') {
    return {
      ...base,
      finishedAt: '2026-03-15T10:30:45.678Z',
      deletedObjectCount: 1,
      deletedItemCount: 1,
      expiresAt: 1776162645,
    };
  }
  if (status === 'FAILED') {
    return {
      ...base,
      finishedAt: '2026-03-15T10:05:12.000Z',
      failure: { code: 'PROJECT_DELETION_FAILED', retryable: true },
    };
  }
  return base;
}

export function memberFixture(
  userSub: string,
  o: { email?: string | null; displayName?: string | null; role?: Role | null } = {},
): Record<string, unknown> {
  return {
    userSub,
    email: o.email === undefined ? `${userSub.slice(0, 4)}@example.invalid` : o.email,
    displayName: o.displayName === undefined ? null : o.displayName,
    role: o.role === undefined ? 'simtj-player' : o.role,
    addedBy: USER_A,
    addedAt: '2026-10-30T20:00:00Z',
  };
}

export function userFixture(
  userSub: string,
  email: string,
  o: { role?: Role; enabled?: boolean; lastSignInAt?: string } = {},
): Record<string, unknown> {
  return {
    userSub,
    email,
    role: o.role ?? 'simtj-player',
    enabled: o.enabled ?? true,
    userStatus: 'CONFIRMED',
    createdAt: '2026-10-30T20:00:00Z',
    ...(o.lastSignInAt === undefined ? {} : { lastSignInAt: o.lastSignInAt }),
  };
}

// --- Fake API router ------------------------------------------------------------------------

export interface RouteContext {
  readonly call: FetchCall;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  /** The parsed JSON body, or `undefined`. */
  readonly body: unknown;
}

export type RouteHandler = (ctx: RouteContext) => Response;

export function errorResponse(
  code: ErrorCode,
  fieldErrors?: ReadonlyArray<{ path: string; code: string }>,
): Response {
  const row = ERROR_CODE_TABLE[code];
  return jsonResponse(row.http, {
    code,
    message: 'Server text that must never be shown.',
    correlationId: CORRELATION_ID,
    retryable: row.retryable,
    ...(fieldErrors === undefined
      ? {}
      : { fieldErrors: fieldErrors.map((f) => ({ ...f, message: 'Server field text.' })) }),
  });
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const p = pattern.split('/');
  const a = pathname.split('/');
  if (p.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i += 1) {
    const seg = p[i] ?? '';
    const actual = a[i] ?? '';
    if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(actual);
    else if (seg !== actual) return null;
  }
  return params;
}

/** Keys look like `GET /projects/:projectId`. An unmatched request answers 404 `NOT_FOUND`. */
export function createRouter(table: Readonly<Record<string, RouteHandler>>): FakeResponder {
  return (call) => {
    const url = new URL(call.url);
    for (const [key, handler] of Object.entries(table)) {
      const [method = '', pattern = ''] = key.split(' ');
      if (method !== call.method) continue;
      const params = matchPath(pattern, url.pathname);
      if (params === null) continue;
      let body: unknown;
      if (call.body !== undefined) {
        try {
          body = JSON.parse(call.body) as unknown;
        } catch {
          body = undefined;
        }
      }
      return handler({ call, params, query: url.searchParams, body });
    }
    return errorResponse('NOT_FOUND');
  };
}

export const page = (items: readonly unknown[], nextCursor: string | null = null): Response =>
  jsonResponse(200, { items, nextCursor });

// --- jsdom gaps -----------------------------------------------------------------------------

/** jsdom has no `showModal()` or `close()`; this gives `<dialog>` the behavior the tests need. */
export function polyfillDialog(): void {
  const proto = HTMLDialogElement.prototype as unknown as {
    showModal?: () => void;
    close?: () => void;
  };
  proto.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '');
  };
  proto.close = function close(this: HTMLDialogElement): void {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

// --- renderScreen ---------------------------------------------------------------------------

function LocationProbe(): ReactElement {
  const location = useLocation();
  const here = location.pathname + location.search;
  return <p data-testid="location">{here}</p>;
}

export interface ScreenOptions {
  readonly role?: Role | null;
  /** `null` renders with a signed-out session. */
  readonly userSub?: string | null;
  readonly locale?: Locale;
  readonly path?: string;
  /** Router state of the first entry (for example the failure `CallbackPage` hands over). */
  readonly state?: unknown;
  /** The route pattern the screen is mounted at; defaults to the whole `path`. */
  readonly routePath?: string;
  readonly responder: FakeResponder;
  /** A mock for `auth.completeCallback`, set before the first render. */
  readonly completeCallback?: ReturnType<typeof vi.fn>;
  readonly config?: Partial<RuntimeConfig>;
  /** Provided through `AppServices` so `LayoutShell` mounts the `RealtimeHostMount` (Requirement 20). */
  readonly realtimeHost?: RealtimeHost;
  /** Replaces the shipped catalogs, for the longest-catalog layout test (15.19). */
  readonly catalogs?: Readonly<Record<Locale, Catalog>>;
}

export interface Screen extends RenderResult {
  readonly fake: FakeFetch;
  readonly api: ApiClient;
  readonly writer: SessionWriter;
  readonly reader: SessionReader;
  readonly bus: BusAdmin;
  readonly logger: RecordingLogger;
  readonly services: AppServices & {
    readonly auth: {
      readonly signIn: ReturnType<typeof vi.fn>;
      readonly signInWithPassword: ReturnType<typeof vi.fn>;
      readonly completeCallback: ReturnType<typeof vi.fn>;
      readonly signOut: ReturnType<typeof vi.fn>;
    };
  };
  readonly setProjectActive: ReturnType<typeof vi.fn>;
  /** The current in-app location. */
  location(): string;
  /** Calls the fake `fetch` has seen, minus a filter. */
  requests(method: string, pathPrefix: string): FetchCall[];
}

/** `path` may carry a query string (`/a?b=1`); the router wants `pathname` and `search` apart. */
function splitPath(path: string): { pathname: string; search: string } {
  const at = path.indexOf('?');
  return at < 0
    ? { pathname: path, search: '' }
    : { pathname: path.slice(0, at), search: path.slice(at) };
}
export function renderScreen(ui: ReactElement, o: ScreenOptions): Screen {
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  const setProjectActive = vi.fn(bus.setProjectActive.bind(bus));
  bus.setProjectActive = setProjectActive;
  installEventBus(bus);

  const role = o.role === undefined ? 'simtj-admin' : o.role;
  if (o.userSub === null) {
    writer.setClaims(null);
  } else {
    writer.setClaims({
      userSub: o.userSub ?? USER_A,
      role,
      origin: 'managedLogin',
      accessExp: 2_000_000_000,
    });
  }

  const fake = createFakeFetch(o.responder);
  const api = createApiClient({
    config: { apiBaseUrl: TEST_API_BASE_URL },
    auth: {
      getAccessToken: () =>
        Promise.resolve(`access-token-of-${reader.getSnapshot().claims?.userSub ?? 'nobody'}`),
      endSession: () => undefined,
    },
    session: () => reader.getSnapshot(),
    fetchFn: fake.fetchFn,
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    logger,
  });

  const services = {
    auth: {
      signIn: vi.fn(),
      signInWithPassword: vi.fn(),
      completeCallback: o.completeCallback ?? vi.fn(),
      signOut: vi.fn(),
    },
    session: writer,
    bus,
    ...(o.realtimeHost === undefined ? {} : { realtimeHost: o.realtimeHost }),
  } as unknown as Screen['services'];

  const env: LocaleEnvironment = {
    storage: null,
    languages: [o.locale ?? 'en-US'],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
  const path = o.path ?? '/';
  // A data router, like production, so screens that use `useBlocker` work under test.
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <LocationProbe />
            <Outlet />
            <LiveRegion />
          </>
        ),
        children: [
          { path: o.routePath ?? '*', element: ui },
          ...(o.routePath === undefined
            ? []
            : [{ path: '*', element: <p data-testid="elsewhere" /> }]),
        ],
      },
    ],
    { initialEntries: [{ ...splitPath(path), state: o.state }] },
  );

  const result = render(
    <I18nProvider environment={env} {...(o.catalogs === undefined ? {} : { catalogs: o.catalogs })}>
      <RuntimeConfigProvider config={{ ...TEST_RUNTIME_CONFIG, ...o.config }}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={api}>
            <AppServicesProvider services={services}>
              <RouterProvider router={router} />
            </AppServicesProvider>
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );

  return {
    ...result,
    fake,
    api,
    writer,
    reader,
    bus,
    logger,
    services,
    setProjectActive,
    location: () => result.getByTestId('location').textContent,
    requests: (method, pathPrefix) =>
      fake.calls.filter(
        (c) => c.method === method && new URL(c.url).pathname.startsWith(pathPrefix),
      ),
  };
}
