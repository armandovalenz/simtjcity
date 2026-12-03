// Start-up (design "Start-up sequence"; Requirements 2.4, 3.1, 13.1, 13.3, 13.6, 14, 17.13, 17.15).
// 1. Select the initial Locale and set `<html lang>`.   2. Load Runtime_Config before any route.
// 3. On `CONFIG_INVALID` render only the Config_Error_Page.   4. Otherwise create the logger, the
// session store and writer, the bus, the Api_Client and the Auth_Module, then render the router.
import { createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NavigateFunction } from 'react-router';
import { announce } from '../shared/a11y/announce';
import { createApiClient, type ApiClient } from '../shared/api/api-client';
import { loadRuntimeConfig, type RuntimeConfig } from '../shared/config/runtime-config';
import { installEventBus } from '../shared/events/use-bus';
import { createEventBus, type AppEventBus } from '../shared/events/event-bus';
import {
  I18nProvider,
  SHIPPED_CATALOGS,
  translate,
  type LocaleEnvironment,
} from '../shared/i18n/i18n';
import { LOCALE_STORAGE_KEY, selectInitialLocale } from '../shared/i18n/locale';
import { consoleSink, createClientLogger } from '../shared/logging/client-logger';
import type { ClientLogger } from '../shared/logging/types';
import { installAccessTokenSource } from '../shared/session/access-token';
import { installSessionReader } from '../shared/session/active-session';
import { createSessionStore } from '../shared/session/session-store';
import { App } from './App';
import type { AppServices } from './app-context';
import { loadRealtimeController } from './features/registry';
import { createRealtimeHost, type RealtimeHost } from '../shared/realtime-host/realtime-host';
import { newCorrelationId } from '../shared/ids';
import { browserTourStorage } from '../shared/tour/tour-storage';
import { createAuthModule } from './auth/auth-module';
import { systemClock } from './auth/refresh';
import { maybeInstallSessionHook } from './auth/test-build';
import { createTokenStore } from './auth/token-store';
import { ConfigErrorPage } from './pages/ConfigErrorPage';

export interface BootstrapOptions {
  /** Defaults to `window.fetch`. */
  readonly fetchFn?: typeof fetch;
  readonly logger?: ClientLogger;
  /** Tests only: render in a memory router at these entries. */
  readonly initialEntries?: readonly string[];
  readonly localeEnvironment?: LocaleEnvironment;
  /** Tests only: the Auth_Module's source of random bytes. */
  readonly random?: (n: number) => Uint8Array;
}

const CALLBACK_PATH = '/auth/callback';

function savedLocale(): string | null {
  try {
    return window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** The directive and the blocked origin only (14.2): never the sample, the source or the URL path. */
export function cspViolationFields(event: { violatedDirective: string; blockedURI: string }): {
  failureCategory: 'CSP_VIOLATION';
  directive: string;
  blockedOrigin: string;
} {
  let blockedOrigin = '';
  try {
    blockedOrigin = new URL(event.blockedURI).origin;
  } catch {
    // A keyword such as `inline`, `eval` or `data` is not a URL.
    blockedOrigin = /^[a-z-]{1,20}$/.test(event.blockedURI) ? event.blockedURI : '';
  }
  if (blockedOrigin === 'null') blockedOrigin = '';
  return {
    failureCategory: 'CSP_VIOLATION',
    directive: event.violatedDirective.split(/\s+/, 1)[0] ?? '',
    blockedOrigin,
  };
}

/** The controller gets the read and claim side only, never `setProjectActive` or `reset` (20.8). */
function readOnlyBus(bus: AppEventBus): AppEventBus {
  return {
    emit: (name, payload) => bus.emit(name, payload),
    on: (name, fn) => bus.on(name, fn),
    get: (name) => bus.get(name),
    set: (name, value) => bus.set(name, value),
    subscribe: (name, fn) => bus.subscribe(name, fn),
  };
}

function render(root: Root, element: ReactElement): void {
  root.render(element);
}

export async function bootstrap(
  container: HTMLElement,
  options: BootstrapOptions = {},
): Promise<Root> {
  const root = createRoot(container);
  const fetchFn =
    options.fetchFn ??
    ((input: RequestInfo | URL, init?: RequestInit) => window.fetch(input, init));
  const logger =
    options.logger ?? createClientLogger({ production: import.meta.env.PROD, sink: consoleSink });

  // The Locale is chosen before the config fetch, so the config error page is localized (13.3).
  const initialLocale = selectInitialLocale(savedLocale(), navigator.languages);
  document.documentElement.lang = initialLocale;

  window.addEventListener('securitypolicyviolation', (event) => {
    logger.warn('csp.violation', cspViolationFields(event));
  });

  const loaded = await loadRuntimeConfig(fetchFn, { logger, origin: window.location.origin });
  if (!loaded.ok) {
    render(
      root,
      createElement(
        I18nProvider,
        options.localeEnvironment ? { environment: options.localeEnvironment } : {},
        createElement(ConfigErrorPage),
      ),
    );
    return root;
  }
  const config: RuntimeConfig = loaded.config;

  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  const bus = createEventBus(logger);
  installEventBus(bus);

  // The Realtime_Host stops its controller before any bus reset (Requirement 20.7). It is created
  // below, once the Api_Client exists.
  const hostRef: { current: RealtimeHost | null } = { current: null };
  const stopRealtime = (): void => {
    void hostRef.current?.sync(null);
  };

  const navigateRef: { current: NavigateFunction | null } = { current: null };
  let api: ApiClient | null = null;
  const currentLocale = (): ReturnType<typeof selectInitialLocale> =>
    selectInitialLocale(savedLocale(), navigator.languages);
  const origin = window.location.origin;

  const auth = createAuthModule({
    config,
    store: createTokenStore(),
    session: writer,
    fetchFn,
    clock: systemClock,
    random: options.random ?? ((n) => crypto.getRandomValues(new Uint8Array(n))),
    sessionStorage: window.sessionStorage,
    navigate: (url) => {
      window.location.assign(url);
    },
    replaceUrl: (path) => {
      window.history.replaceState(null, '', path);
    },
    // Sign-out and session end clear the bus, the cache and the Visible_Project set (2.5, 17.20, 17.21).
    onSessionCleared: () => {
      stopRealtime();
      bus.reset();
      api?.clearCache();
      writer.clearVisibleProjects();
    },
    origin,
    locale: currentLocale,
    t: (key, params) => translate(SHIPPED_CATALOGS[currentLocale()], key, params),
    announce,
    currentPath: () =>
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    goToSignIn: () => {
      if (navigateRef.current !== null) void navigateRef.current('/sign-in', { replace: true });
      else window.location.assign('/sign-in');
    },
    clearCache: () => {
      api?.clearCache();
    },
    resetBus: () => {
      stopRealtime();
      bus.reset();
    },
    logger,
  });

  api = createApiClient({
    config,
    auth: {
      getAccessToken: () => auth.getAccessToken(),
      endSession: (reason) => {
        auth.endSession(reason);
      },
    },
    session: () => reader.getSnapshot(),
    fetchFn,
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    random: () => Math.random(),
    logger,
  });
  installAccessTokenSource(() => auth.getAccessToken());
  const realtimeHost = createRealtimeHost({
    load: loadRealtimeController,
    services: {
      bus: readOnlyBus(bus),
      api,
      getAccessToken: () => auth.getAccessToken(),
      logger,
      config,
    },
    logger,
    newCorrelationId: () => newCorrelationId(),
  });
  hostRef.current = realtimeHost;

  // A page load starts with an empty Token_Store (2.4). Only the callback route may resolve a
  // session; on any other path the Route_Guard must not wait forever, so publish "signed out".
  if (window.location.pathname !== CALLBACK_PATH && options.initialEntries?.[0] !== CALLBACK_PATH) {
    writer.setClaims(null);
  }
  // Test builds only: installs `window.__simtjSessionHook` (Requirement 16.4).
  maybeInstallSessionHook(auth);

  // The guided tour auto-starts only in production builds: in test builds (Playwright E2E) its
  // modal overlay would cover the screens the suites drive.
  const tourStorage = __SIMTJ_TEST_BUILD__ ? null : browserTourStorage();
  const services: AppServices = {
    auth,
    session: writer,
    bus,
    realtimeHost,
    ...(tourStorage === null ? {} : { tourStorage }),
  };
  render(
    root,
    createElement(App, {
      config,
      logger,
      api,
      services,
      navigateRef,
      ...(options.initialEntries ? { initialEntries: options.initialEntries } : {}),
      ...(options.localeEnvironment ? { localeEnvironment: options.localeEnvironment } : {}),
    }),
  );
  return root;
}
