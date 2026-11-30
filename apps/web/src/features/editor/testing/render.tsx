// Test-only render harness for the editor: real providers (i18n, event bus, session reader, router,
// runtime config) around a scripted Api_Client and a scripted `fetch`. Nothing here reaches a
// network or AWS. A fake is labeled a fake: `ScriptedApi` answers from tables the test writes.
import type { Role } from '@simtj/contracts';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { HelperBridgeProvider, type HelperBridge } from '../../../shared/helper';
import { registerLiveRegion } from '../../../shared/a11y/announce';
import type { ApiClient } from '../../../shared/api/api-client';
import type { ApiResult } from '../../../shared/api/types';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../../../shared/config/runtime-config';
import { createEventBus, type BusAdmin } from '../../../shared/events/event-bus';
import { installEventBus } from '../../../shared/events/use-bus';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { createRecordingLogger, type RecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { installSessionReader } from '../../../shared/session/active-session';
import { createSessionStore, type SessionWriter } from '../../../shared/session/session-store';
import { EditorView } from '../EditorView';
import { forgetStartedRuns } from '../run/run-chip-rules';
import EditorEntry from '../index';
import { parseEditorRoute } from '../session/route-params';
import { EditorStoreProvider } from '../session/store';
import { setBeforeUnloadListener } from '../session/before-unload';
import {
  PROJECT_ID,
  SCENARIO_ID,
  USER_SUB,
  emptyPatchSet,
  scenario,
  scenarioVersion,
  smallRoads,
  studyArea,
  FEATURE_INDEX_STUB,
  DEFAULT_DEMAND_ID,
  defaultManifest,
  defaultPointerView,
  demandPointerView,
  smallOdInputs,
  smallZoneSet,
  zoneManifest,
  zonePointer,
} from './fixtures';
import { indexOf } from '@simtj/scenario-engine/testing';
import type { PatchSet } from '@simtj/contracts';

const RUNTIME_CONFIG: RuntimeConfig = {
  envName: 'dev',
  apiBaseUrl: 'https://api.example.invalid',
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

export interface ApiCall {
  readonly id: string;
  readonly params: Record<string, string> | undefined;
  readonly body: unknown;
  readonly idempotencyKey: string | undefined;
}

export type Responder = (call: ApiCall, index: number) => ApiResult<unknown>;

export interface ScriptedApi extends ApiClient {
  readonly calls: ApiCall[];
}

const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

export function okResult<T>(data: T, status = 200): ApiResult<T> {
  return { ok: true, status, data, correlationId: CORRELATION };
}

export function errorResult(
  code: string,
  options: { status?: number; retryable?: boolean; fieldErrors?: unknown[] } = {},
): ApiResult<never> {
  return {
    ok: false,
    error: {
      envelope: {
        code,
        message: 'server text that must never be shown',
        correlationId: CORRELATION,
        retryable: options.retryable ?? false,
        ...(options.fieldErrors === undefined ? {} : { fieldErrors: options.fieldErrors }),
      } as never,
      status: options.status ?? 409,
      source: 'server',
    },
  };
}

export interface Scenery {
  readonly patchSet: PatchSet;
  readonly head: string;
  readonly versionId: string;
  readonly saveResponse: Responder | null;
  /** Rewrites the answer for one endpoint id, e.g. to fail a presign. */
  readonly override: Partial<Record<string, Responder>>;
  /** Replaces what the presigned URL of an artifact role returns; a function is called per fetch. */
  readonly fetchBodies?: Partial<Record<string, unknown>>;
}

export function scriptedApi(scene: Scenery): ScriptedApi {
  const calls: ApiCall[] = [];
  let saves = 0;
  const send = ((
    endpoint: { id: string },
    args?: { params?: Record<string, string>; body?: unknown; idempotencyKey?: string },
  ) => {
    const call: ApiCall = {
      id: endpoint.id,
      params: args?.params,
      body: args?.body,
      idempotencyKey: args?.idempotencyKey,
    };
    calls.push(call);
    const override = scene.override[endpoint.id];
    if (override !== undefined) return Promise.resolve(override(call, calls.length));
    switch (endpoint.id) {
      case 'scenarios.get':
        return Promise.resolve(okResult(scenario(scene.head)));
      case 'versions.get':
        return Promise.resolve(
          okResult(
            scenarioVersion(
              args?.params?.['versionId'] ?? scene.versionId,
              scene.patchSet.operations.length,
            ),
          ),
        );
      case 'areas.list':
        return Promise.resolve(okResult({ items: [studyArea()], nextCursor: null }));
      case 'scenarios.list':
        return Promise.resolve(okResult({ items: [scenario(scene.head)], nextCursor: null }));
      case 'areas.get':
        return Promise.resolve(okResult(studyArea()));
      case 'network.artifact':
      case 'network.featureIndex':
      case 'versions.artifact': {
        const role =
          endpoint.id === 'network.featureIndex'
            ? 'featureIndex'
            : endpoint.id === 'versions.artifact'
              ? 'interventions'
              : (args?.params?.['role'] ?? 'roads');
        return Promise.resolve(
          okResult({
            role: role === 'interventions' ? 'interventions' : role,
            url: `https://s3.example.invalid/${role}`,
            expiresAt: '2026-10-30T20:10:00Z',
          }),
        );
      }
      case 'zoneSets.list':
        return Promise.resolve(okResult({ items: [zonePointer()], nextCursor: null }));
      case 'zoneSets.get':
        return Promise.resolve(okResult({ pointer: zonePointer(), manifest: zoneManifest() }));
      case 'demandRevisions.get':
        return Promise.resolve(
          okResult(
            args?.params?.['demandRevisionId'] === DEFAULT_DEMAND_ID
              ? defaultPointerView()
              : demandPointerView(),
          ),
        );
      case 'zoneSets.artifact':
      case 'demandRevisions.artifact': {
        const role =
          endpoint.id === 'zoneSets.artifact'
            ? 'zonesGeojson'
            : (args?.params?.['role'] ?? 'odInputs');
        return Promise.resolve(
          okResult({
            role,
            url: `https://s3.example.invalid/${role}`,
            expiresAt: '2026-10-30T20:10:00Z',
          }),
        );
      }
      case 'versions.create': {
        saves += 1;
        if (scene.saveResponse !== null) return Promise.resolve(scene.saveResponse(call, saves));
        const body = args?.body as { patchSet: PatchSet };
        return Promise.resolve(
          okResult(scenarioVersion('v000002', body.patchSet.operations.length), 201),
        );
      }
      default:
        return Promise.resolve(errorResult('NOT_FOUND', { status: 404 }));
    }
  }) as ApiClient['send'];
  return { calls, send, clearCache: () => undefined, invalidate: () => undefined };
}

/** Answers the presigned URLs of `scriptedApi` from the same scene. */
export function stubArtifactFetch(scene: Scenery): { urls: string[]; init: unknown[] } {
  const roads = smallRoads();
  const bodies: Record<string, unknown> = {
    roads,
    networkIdIndex: indexOf(roads),
    featureIndex: FEATURE_INDEX_STUB,
    interventions: scene.patchSet,
    zonesGeojson: smallZoneSet(),
    odInputs: smallOdInputs(),
    manifest: defaultManifest(),
    ...scene.fetchBodies,
  };
  const urls: string[] = [];
  const init: unknown[] = [];
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | Request | URL, options?: unknown) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      // Only presigned artifact URLs are scripted; anything else (a map style, say) is real.
      if (!url.startsWith('https://s3.example.invalid/')) {
        return realFetch(input, options as RequestInit | undefined);
      }
      urls.push(url);
      init.push(options);
      const role = url.split('/').pop() ?? '';
      const entry = bodies[role];
      const body: unknown = typeof entry === 'function' ? (entry as () => unknown)() : entry;
      return Promise.resolve(
        body === undefined
          ? new Response('{}', { status: 404 })
          : new Response(JSON.stringify(body), { status: 200 }),
      );
    }),
  );
  return { urls, init };
}

export interface EditorRender extends RenderResult {
  readonly api: ScriptedApi;
  readonly bus: BusAdmin;
  readonly logger: RecordingLogger;
  readonly spoken: string[];
  readonly session: SessionWriter;
  readonly fetched: { urls: string[]; init: unknown[] };
  /** Set when rendered with `dataRouter`: push search params with `router.navigate`. */
  readonly router: ReturnType<typeof createMemoryRouter> | null;
}

export interface RenderOptions {
  readonly config?: Partial<RuntimeConfig>;
  /** Extra children mounted inside the Map_Provider (browser probes). */
  readonly mapChildren?: ReactNode;
  /** jsdom has no `<dialog>` methods; a real browser needs no polyfill. */
  readonly polyfillDialog?: boolean;
  readonly role?: Role | null;
  readonly locale?: Locale;
  readonly query?: string;
  readonly scene?: Partial<Scenery>;
  /** Mount the real route component under a data router, so search-param changes are testable. */
  readonly dataRouter?: boolean;
  /** Wrap the editor in the shell's HelperBridgeProvider with this bridge. */
  readonly helperBridge?: HelperBridge;
  /** Mount the Proposal_Review_Panel, which production hides (`SHOW_PLANNING_PROPOSAL_PANEL`). */
  readonly proposalPanel?: boolean;
}

export function captureAnnouncements(
  options: { stubCanvas?: boolean; syncFrames?: boolean } = {},
): { spoken: string[]; restore: () => void } {
  const spoken: string[] = [];
  // jsdom has no canvas and prints a notice per probe; the shell's WebGL check just needs `null`.
  if (options.stubCanvas ?? true) {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  }
  // Synchronous frames make announce() testable in jsdom; a real map needs real frames.
  if (options.syncFrames ?? true) {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  }
  registerLiveRegion((text) => {
    if (text !== '') spoken.push(text);
  });
  return {
    spoken,
    restore: () => {
      registerLiveRegion(null);
      setBeforeUnloadListener(false);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

/** Gives `<dialog>` the two methods jsdom lacks. */
export function polyfillDialog(): void {
  const proto = HTMLDialogElement.prototype as unknown as {
    showModal?: () => void;
    close?: () => void;
  };
  proto.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

function withHelper(node: ReactNode, bridge: HelperBridge | undefined): ReactNode {
  return bridge === undefined ? (
    node
  ) : (
    <HelperBridgeProvider bridge={bridge}>{node}</HelperBridgeProvider>
  );
}
export function renderEditor(o: RenderOptions = {}, spoken: string[] = []): EditorRender {
  forgetStartedRuns();
  if (o.polyfillDialog ?? true) polyfillDialog();
  const scene: Scenery = {
    patchSet: emptyPatchSet(),
    head: 'v000001',
    versionId: 'v000001',
    saveResponse: null,
    override: {},
    ...o.scene,
  };
  const role = o.role === undefined ? 'simtj-scenario-admin' : o.role;
  const locale = o.locale ?? 'en-US';
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  writer.setClaims(
    role === null
      ? null
      : { userSub: USER_SUB, role, origin: 'managedLogin', accessExp: 2_000_000_000 },
  );
  writer.setActiveProject(PROJECT_ID);
  writer.addVisibleProjects([PROJECT_ID]);
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  installEventBus(bus);
  const api = scriptedApi(scene);
  const fetched = stubArtifactFetch(scene);
  const route = parseEditorRoute(o.query ?? `scenarioId=${SCENARIO_ID}`);
  const router = o.dataRouter
    ? createMemoryRouter([{ path: '*', element: <EditorEntry projectId={PROJECT_ID} /> }], {
        initialEntries: [`/?${o.query ?? `scenarioId=${SCENARIO_ID}`}`],
      })
    : null;
  const result = render(
    <I18nProvider
      environment={{ storage: null, languages: [locale], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <RuntimeConfigProvider config={{ ...RUNTIME_CONFIG, ...o.config }}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={api}>
            {router !== null ? (
              <RouterProvider router={router} />
            ) : (
              <MemoryRouter>
                <EditorStoreProvider projectId={PROJECT_ID} route={route}>
                  {withHelper(
                    <EditorView
                      {...(o.proposalPanel === undefined
                        ? {}
                        : { showPlanningProposalPanel: o.proposalPanel })}
                      {...(o.mapChildren === undefined ? {} : { mapChildren: o.mapChildren })}
                    />,
                    o.helperBridge,
                  )}
                </EditorStoreProvider>
              </MemoryRouter>
            )}
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
  return { ...result, api, bus, logger, spoken, session: writer, fetched, router };
}
