// Effect_Runner (design "Session state and effects", Requirements 1.6, 6.5, 13.1 to 13.3, 15.13).
// Performs every Effect the reducer returns and reports results back as events. The only `fetch`
// in the feature is `fetchArtifact`: no credentials, no custom headers, and the presigned URL is
// never logged or kept after the call (13.1). A response that arrives under an old `loadToken` is
// dropped, so a late answer never overwrites newer state.
import { parseContract } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import type {
  ApiClient,
  ApiResult,
  ClientError,
  LogEntry,
  MessageKey,
  RunGate,
  SharedViewState,
  Translated,
} from '../../../shared';
import {
  areasCreate,
  areasGet,
  fixtureBoundaryGet,
  networkArtifact,
  networkFeatureIndex,
  scenariosGet,
  versionsArtifact,
  versionsCreate,
  versionsGet,
  demandBuildsCreate,
  demandBuildsGet,
  demandRevisionsGet,
  zoneSetsCreate,
} from '../endpoints';
import {
  CAMERA_WRITE_INTERVAL_MS,
  cameraWriter,
  serializeCameraEntry,
  type CameraView,
} from './camera-store';
import { editorLog } from './editor-log';
import type { ArtifactSchemaId, Effect, EditorEndpointId, PollTag } from './effects';
import type { EditorEvent } from './events';

export interface RunnerDeps {
  readonly send: ApiClient['send'];
  readonly fetchFn: typeof fetch;
  readonly translate: (key: MessageKey, params?: Readonly<Record<string, string>>) => Translated;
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
  readonly restoreCamera: () => void;
  readonly schedule: (fn: () => void, ms: number) => () => void;
  readonly newCorrelationId: () => string;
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
  'areas.create': areasCreate,
  'fixtureBoundary.get': fixtureBoundaryGet,
  'network.artifact': networkArtifact,
  'network.featureIndex': networkFeatureIndex,
  'zoneSets.create': zoneSetsCreate,
  'demandBuilds.create': demandBuildsCreate,
  'demandBuilds.get': demandBuildsGet,
  'demandRevisions.get': demandRevisionsGet,
} as const satisfies Record<EditorEndpointId, unknown>;

/** The event each poll timer dispatches when it is due. A new poll tag must add its row here. */
export const POLL_DUE_EVENT: Readonly<Record<PollTag, EditorEvent>> = {
  areaPoll: { type: 'studyAreaPollDue' },
  demandBuildPoll: { type: 'demandBuildPollDue' },
};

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
    case 'featureIndex': {
      const parsed = parseContract('FeatureIndex', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
    case 'interventions': {
      const parsed = parseContract('PatchSet', json);
      return parsed.ok ? { ok: true, value: parsed.value } : { ok: false };
    }
  }
}

export function createEffectRunner(deps: RunnerDeps): EffectRunner {
  const writer = cameraWriter(deps.now);
  let cancelFlush: (() => void) | null = null;
  // One pending poll per tag, so a study area poll and a demand build poll never cancel each other.
  const polls = new Map<string, () => void>();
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
      if (!response.ok) {
        outcome = { ok: false, error: clientError('SERVICE_UNAVAILABLE', effect.correlationId) };
      } else {
        const parsed = parseArtifact(effect.role, (await response.json()) as unknown);
        outcome = parsed.ok
          ? { ok: true, value: parsed.value }
          : { ok: false, error: clientError('VALIDATION_ERROR', effect.correlationId) };
      }
    } catch {
      outcome = { ok: false, error: clientError('SERVICE_UNAVAILABLE', effect.correlationId) };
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
      case 'pollSchedule': {
        const due = POLL_DUE_EVENT[effect.tag];
        polls.get(effect.tag)?.();
        polls.set(
          effect.tag,
          deps.schedule(() => {
            polls.delete(effect.tag);
            if (disposed) return;
            dispatch(due);
          }, effect.delayMs),
        );
        return;
      }
      case 'pollStop':
        polls.get(effect.tag)?.();
        polls.delete(effect.tag);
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
