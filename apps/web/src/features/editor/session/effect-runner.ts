// Effect_Runner (design "Session state and effects", Requirements 1.6, 6.5, 13.1 to 13.3, 15.13).
// Performs every Effect the reducer returns and reports results back as events. The only `fetch`
// in the feature is `fetchArtifact`: no credentials, no custom headers, and the presigned URL is
// never logged or kept after the call (13.1). A response that arrives under an old `loadToken` is
// dropped, so a late answer never overwrites newer state.
import { MAX_NETWORK_GEOMETRY_BYTES, parseContract } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import type {
  ApiClient,
  ApiResult,
  ClientError,
  LogEntry,
  RunGate,
  SharedViewState,
  Translated,
} from '../../../shared';
import type { EditorMessageKey } from '../i18n/editor-messages';
import {
  areasCreate,
  areasDefaultDemand,
  areasGet,
  demandBuildsCreate,
  demandBuildsGet,
  demandRevisionsArtifact,
  demandRevisionsGet,
  demandRevisionsList,
  fixtureBoundaryGet,
  networkArtifact,
  networkFeatureIndex,
  planningCreate,
  planningGet,
  proposalsApprove,
  scenariosCreate,
  scenariosGet,
  versionsArtifact,
  versionsCreate,
  versionsDemandSwitch,
  versionsGet,
  zoneSetsArtifact,
  zoneSetsCreate,
  zoneSetsGet,
  zoneSetsList,
} from '../endpoints';
import {
  CAMERA_WRITE_INTERVAL_MS,
  cameraWriter,
  serializeCameraEntry,
  type CameraView,
} from './camera-store';
import { editorLog } from './editor-log';
import { browserClock, perfEntry, type PerfClock, type PerfEvent } from './perf';
import type { ApiTag, ArtifactSchemaId, Effect, EditorEndpointId } from './effects';
import type { EditorEvent } from './events';

/** The browser's `fetch`, for presigned artifact URLs only. The one `fetch` call of the feature. */
export const browserFetch: typeof fetch = (input, init) => fetch(input, init);

export interface RunnerDeps {
  readonly send: ApiClient['send'];
  readonly fetchFn: typeof fetch;
  readonly translate: (
    key: EditorMessageKey,
    params?: Readonly<Record<string, string>>,
  ) => Translated;
  readonly announce: (message: Translated) => void;
  readonly log: (entry: LogEntry) => void;
  readonly setRunGate: (gate: RunGate) => void;
  readonly setMapView: (view: SharedViewState | null) => void;
  readonly storage: Pick<Storage, 'setItem'> | null;
  /** The Camera_Store key for the open study area, or null before one is known. */
  readonly cameraKey: () => string | null;
  readonly now: () => number;
  /** The `loadToken` of the current session; responses under another token are dropped. */
  readonly currentToken: () => number;
  readonly navigate: (search: string) => void;
  readonly setBeforeUnload: (register: boolean) => void;
  readonly fitFeatures: (ids: readonly string[]) => void;
  readonly fitBounds: (
    bounds: readonly [readonly [number, number], readonly [number, number]],
  ) => void;
  readonly restoreCamera: () => void;
  readonly schedule: (fn: () => void, ms: number) => () => void;
  readonly newCorrelationId: () => string;
  /** The clock of the parse-time marks (14.1); the browser's `performance.now()` by default. */
  readonly perfClock?: PerfClock;
}

export interface EffectRunner {
  run(effects: readonly Effect[], dispatch: (event: EditorEvent) => void): void;
  dispose(): void;
}

const ENDPOINTS = {
  'scenarios.get': scenariosGet,
  'versions.get': versionsGet,
  'versions.artifact': versionsArtifact,
  'versions.create': versionsCreate,
  'areas.get': areasGet,
  'network.artifact': networkArtifact,
  'network.featureIndex': networkFeatureIndex,
  'planning.create': planningCreate,
  'planning.get': planningGet,
  'proposals.approve': proposalsApprove,
  'scenarios.create': scenariosCreate,
  'zoneSets.list': zoneSetsList,
  'zoneSets.get': zoneSetsGet,
  'zoneSets.artifact': zoneSetsArtifact,
  'zoneSets.create': zoneSetsCreate,
  'demandRevisions.get': demandRevisionsGet,
  'demandRevisions.list': demandRevisionsList,
  'demandRevisions.artifact': demandRevisionsArtifact,
  'demandBuilds.create': demandBuildsCreate,
  'demandBuilds.get': demandBuildsGet,
  'versions.demandSwitch': versionsDemandSwitch,
  'fixtureBoundary.get': fixtureBoundaryGet,
  'areas.create': areasCreate,
  'areas.defaultDemand': areasDefaultDemand,
} as const satisfies Record<EditorEndpointId, unknown>;

function clientError(
  code: 'VALIDATION_ERROR' | 'SERVICE_UNAVAILABLE',
  correlationId: string,
): ClientError {
  return {
    envelope: {
      code,
      message: 'Client error.',
      correlationId,
      retryable: code === 'SERVICE_UNAVAILABLE',
    },
    status: null,
    source: 'client',
  };
}

const PARSE_PERF_EVENT: Partial<Record<ArtifactSchemaId, PerfEvent>> = {
  roads: 'editor.perf.parse.roads',
  featureIndex: 'editor.perf.parse.featureIndex',
  networkGeometry: 'editor.perf.parse.networkGeometry',
};
/** Thrown (and caught as a validation failure) when an artifact is over its contract byte cap. */
class ArtifactTooLarge extends Error {}
/**
 * Reads a response body as JSON. The geometry artifact is size-checked against
 * `MAX_NETWORK_GEOMETRY_BYTES` before `JSON.parse` (the contract leaves the byte ceiling to the
 * reader): by `Content-Length` when present, then by the text length, which never exceeds the
 * byte length.
 */
async function readJson(role: ArtifactSchemaId, response: Response): Promise<unknown> {
  if (role !== 'networkGeometry') return (await response.json()) as unknown;
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_NETWORK_GEOMETRY_BYTES)
    throw new ArtifactTooLarge();
  const text = await response.text();
  if (text.length > MAX_NETWORK_GEOMETRY_BYTES) throw new ArtifactTooLarge();
  return JSON.parse(text) as unknown;
}
type ArtifactParse = { ok: true; value: unknown } | { ok: false };

function parseArtifact(role: ArtifactSchemaId, json: unknown): ArtifactParse {
  switch (role) {
    case 'roads': {
      const parsed = RoadsFeatureCollectionSchema.safeParse(json);
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
    }
    case 'networkIdIndex': {
      const parsed = parseContract('NetworkIdIndex', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'networkGeometry': {
      const parsed = parseContract('NetworkGeometry', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'featureIndex': {
      const parsed = parseContract('FeatureIndex', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'interventions': {
      const parsed = parseContract('PatchSet', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'zonesGeojson': {
      const parsed = parseContract('ZoneSet', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'odInputs':
    case 'defaultOdInputs': {
      const parsed = parseContract('DemandOdInputs', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'demandManifest': {
      const parsed = parseContract('DemandRevisionManifest', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
  }
}

export function createEffectRunner(deps: RunnerDeps): EffectRunner {
  const writer = cameraWriter(deps.now);
  let cancelFlush: (() => void) | null = null;
  // One pending poll per tag: planning, study area and demand build can poll at the same time.
  const polls = new Map<ApiTag, () => void>();
  let lastCamera: CameraView | null = null;
  let meta: {
    scenarioVersionId: string | null;
    selectedFeature: { kind: 'edge' | 'junction'; id: string } | null;
  } = { scenarioVersionId: null, selectedFeature: null };
  let disposed = false;

  function publishView(): void {
    if (lastCamera === null) return;
    deps.setMapView({
      center: [lastCamera.center[0], lastCamera.center[1]],
      zoom: lastCamera.zoom,
      bearing: lastCamera.bearing,
      pitch: lastCamera.pitch,
      ...(meta.scenarioVersionId === null ? {} : { scenarioVersionId: meta.scenarioVersionId }),
      ...(meta.selectedFeature === null ? {} : { selectedFeature: meta.selectedFeature }),
    });
  }

  function storeCamera(view: CameraView): void {
    const key = deps.cameraKey();
    if (key === null || deps.storage === null) return;
    try {
      deps.storage.setItem(key, serializeCameraEntry(view));
    } catch {
      // Storage may be full or blocked; the camera simply is not remembered.
    }
  }

  async function performApi(
    effect: Extract<Effect, { kind: 'api' }>,
    dispatch: (event: EditorEvent) => void,
  ): Promise<void> {
    const endpoint = ENDPOINTS[effect.endpoint];
    const result: ApiResult<unknown> = await deps.send<unknown, unknown>(endpoint, {
      params: { ...effect.params },
      ...(effect.query === undefined ? {} : { query: { ...effect.query } }),
      ...(effect.body === undefined ? {} : { body: effect.body }),
      ...(effect.idempotencyKey === undefined ? {} : { idempotencyKey: effect.idempotencyKey }),
      ...(effect.correlationId === undefined ? {} : { correlationId: effect.correlationId }),
    });
    if (disposed || effect.token !== deps.currentToken()) return;
    dispatch({ type: 'apiResult', tag: effect.tag, token: effect.token, result });
  }

  async function performFetch(
    effect: Extract<Effect, { kind: 'fetchArtifact' }>,
    dispatch: (event: EditorEvent) => void,
  ): Promise<void> {
    let outcome: Extract<EditorEvent, { type: 'artifactResult' }>['outcome'];
    try {
      const response = await deps.fetchFn(effect.url, { credentials: 'omit', method: 'GET' });
      if (effect.role === 'networkGeometry' && response.status === 404) {
        // The presign answered but the object is not there: an older revision (26.2).
        outcome = { ok: true, value: null };
      } else if (!response.ok) {
        outcome = { ok: false, error: clientError('SERVICE_UNAVAILABLE', effect.correlationId) };
      } else {
        const json = await readJson(effect.role, response);
        const clock = deps.perfClock ?? browserClock;
        const startedAt = clock.now();
        const parsed = parseArtifact(effect.role, json);
        const parseEvent = PARSE_PERF_EVENT[effect.role];
        if (parseEvent !== undefined) {
          deps.log(editorLog(perfEntry(parseEvent, startedAt, clock)));
        }
        outcome = parsed.ok
          ? { ok: true, value: parsed.value }
          : { ok: false, error: clientError('VALIDATION_ERROR', effect.correlationId) };
      }
    } catch (error) {
      outcome = {
        ok: false,
        error: clientError(
          error instanceof ArtifactTooLarge ? 'VALIDATION_ERROR' : 'SERVICE_UNAVAILABLE',
          effect.correlationId,
        ),
      };
    }
    if (disposed || effect.token !== deps.currentToken()) return;
    dispatch({ type: 'artifactResult', role: effect.role, token: effect.token, outcome });
  }

  function perform(effect: Effect, dispatch: (event: EditorEvent) => void): void {
    switch (effect.kind) {
      case 'api':
        void performApi(effect, dispatch);
        return;
      case 'fetchArtifact':
        void performFetch(effect, dispatch);
        return;
      case 'announce':
        deps.announce(deps.translate(effect.key, effect.params));
        return;
      case 'log':
        deps.log(editorLog(effect.entry));
        return;
      case 'busRunGate':
        deps.setRunGate(effect.gate);
        return;
      case 'busMapView':
        meta = {
          scenarioVersionId: effect.scenarioVersionId,
          selectedFeature: effect.selectedFeature,
        };
        publishView();
        return;
      case 'cameraWrite': {
        lastCamera = effect.view;
        publishView();
        const now = writer.onMove(effect.view);
        if (now !== null) storeCamera(now);
        cancelFlush?.();
        cancelFlush = deps.schedule(() => {
          const trailing = writer.flush();
          if (trailing !== null) storeCamera(trailing);
        }, CAMERA_WRITE_INTERVAL_MS);
        return;
      }
      case 'cameraRestore':
        deps.restoreCamera();
        return;
      case 'fitFeatures':
        deps.fitFeatures(effect.ids);
        return;
      case 'pollSchedule':
        // One pending poll per tag; the reducer asks again after each read returns (17.3).
        polls.get(effect.tag)?.();
        polls.set(
          effect.tag,
          deps.schedule(() => {
            polls.delete(effect.tag);
            if (disposed) return;
            dispatch(
              effect.tag === 'planningPoll'
                ? { type: 'planningPollTick' }
                : { type: 'pollTick', tag: effect.tag },
            );
          }, effect.delayMs),
        );
        return;
      case 'pollStop':
        if (effect.tag === undefined) {
          for (const cancel of polls.values()) cancel();
          polls.clear();
        } else {
          polls.get(effect.tag)?.();
          polls.delete(effect.tag);
        }
        return;
      case 'fitBounds':
        deps.fitBounds(effect.bounds);
        return;
      case 'navigate':
        deps.navigate(effect.search);
        return;
      case 'beforeUnload':
        deps.setBeforeUnload(effect.register);
        return;
    }
  }

  return {
    run(effects, dispatch) {
      for (const effect of effects) perform(effect, dispatch);
    },
    dispose() {
      disposed = true;
      cancelFlush?.();
      cancelFlush = null;
      for (const cancel of polls.values()) cancel();
      polls.clear();
    },
  };
}
