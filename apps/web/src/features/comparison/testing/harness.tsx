// Component test harness: the real shell providers over a fake `fetch`. A feature may not import
// `src/app`, so the providers are composed here from `src/shared` (the playback harness does the
// same). Test use only.
import type { Role } from '@simtj/contracts';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { LiveRegion } from '../../../shared/a11y/LiveRegion';
import { createApiClient, type ApiClient } from '../../../shared/api/api-client';
import {
  TEST_API_BASE_URL,
  createFakeFetch,
  jsonResponse,
  type FakeResponder,
  type FetchCall,
} from '../../../shared/api/testing';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../../../shared/config/runtime-config';
import { createEventBus, type BusAdmin } from '../../../shared/events/event-bus';
import { installEventBus } from '../../../shared/events/use-bus';
import { LabelBar } from '../../../shared/labels/LabelBar';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { createRecordingLogger, type RecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { installSessionReader } from '../../../shared/session/active-session';
import { createSessionStore } from '../../../shared/session/session-store';

export const PROJECT_ID = 'prj-fixture-zona-rio';
export const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
const USER = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

const CONFIG: RuntimeConfig = {
  envName: 'dev',
  apiBaseUrl: TEST_API_BASE_URL,
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
};

export function errorBody(code: string, retryable = false): Record<string, unknown> {
  return {
    code,
    message: 'Server text that must never be shown.',
    correlationId: CORRELATION_ID,
    retryable,
  };
}

function LocationProbe(): ReactElement {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}</p>;
}

export interface HarnessOptions {
  readonly role: Role | null;
  readonly locale?: Locale;
  readonly path: string;
  /** The route pattern that mounts the UI; the default matches any path. */
  readonly routePath?: string;
  readonly state?: unknown;
  readonly responder?: FakeResponder | undefined;
  /** Shows the shell Label_Bar next to the UI. */
  readonly labelBar?: boolean;
}

export interface Harness extends RenderResult {
  readonly calls: FetchCall[];
  readonly api: ApiClient;
  readonly bus: BusAdmin;
  readonly logger: RecordingLogger;
  location(): string;
}

/**
 * Gives jsdom's `<dialog>` the `open` state, `showModal()` and `close()` it lacks, for the modal
 * Report_Viewer. The editor test helpers do the same; a feature never imports a sibling feature.
 */
export function polyfillDialog(): void {
  const proto = HTMLDialogElement.prototype as unknown as {
    showModal?: () => void;
    close?: () => void;
  };
  if (typeof proto.showModal === 'function') return;
  if (!('open' in HTMLDialogElement.prototype)) {
    Object.defineProperty(HTMLDialogElement.prototype, 'open', {
      configurable: true,
      get(this: HTMLDialogElement) {
        return this.hasAttribute('open');
      },
    });
  }
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

export function renderComparison(ui: ReactElement, o: HarnessOptions): Harness {
  polyfillDialog();
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  writer.setClaims({
    userSub: USER,
    role: o.role,
    origin: 'managedLogin',
    accessExp: 2_000_000_000,
  });
  writer.addVisibleProjects([PROJECT_ID]);
  writer.setActiveProject(PROJECT_ID);
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  installEventBus(bus);
  const fake = createFakeFetch(
    o.responder ?? ((): Response => jsonResponse(404, errorBody('NOT_FOUND'))),
  );
  const api = createApiClient({
    config: { apiBaseUrl: TEST_API_BASE_URL },
    auth: { getAccessToken: () => Promise.resolve('token'), endSession: () => undefined },
    session: () => reader.getSnapshot(),
    fetchFn: fake.fetchFn,
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    logger,
  });
  const env: LocaleEnvironment = {
    storage: null,
    languages: [o.locale ?? 'en-US'],
    document: { documentElement: document.documentElement },
  };
  const result = render(
    <I18nProvider environment={env}>
      <RuntimeConfigProvider config={CONFIG}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={api}>
            <MemoryRouter initialEntries={[{ pathname: o.path, state: o.state }]}>
              <LiveRegion />
              {o.labelBar === true ? <LabelBar authenticated fallbackMode="off" /> : null}
              <LocationProbe />
              <Routes>
                <Route path={o.routePath ?? '*'} element={ui} />
              </Routes>
            </MemoryRouter>
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
  return Object.assign(result, {
    calls: fake.calls,
    api,
    bus,
    logger,
    location: () => result.getByTestId('location').textContent,
  });
}
