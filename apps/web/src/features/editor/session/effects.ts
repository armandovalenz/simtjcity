// Effects the reducer asks for (design "Session state and effects"). Plain data: the Effect_Runner
// performs them and reports results back as events. No function values, so tests compare lists.
import type { MessageKey } from '../../../shared';
import type { RunGate } from '../../../shared';
import type { CameraView } from './camera-store';
import type { EditorLogEntry } from './editor-log';

export type EditorEndpointId =
  | 'scenarios.get'
  | 'versions.get'
  | 'versions.artifact'
  | 'versions.create'
  | 'areas.get'
  | 'areas.create'
  | 'fixtureBoundary.get'
  | 'network.artifact'
  | 'network.featureIndex'
  | 'zoneSets.create'
  | 'demandBuilds.create'
  | 'demandBuilds.get'
  | 'demandRevisions.get';

/** Which request an `apiResult` event answers. */
export type ApiTag =
  | 'scenario'
  | 'version'
  | 'area'
  | 'presign.roads'
  | 'presign.networkIdIndex'
  | 'presign.featureIndex'
  | 'presign.interventions'
  | 'save'
  | 'saveHead'
  | 'fixtureBoundary'
  | 'areaCreate'
  | 'areaPoll'
  | 'zoneSetCreate'
  | 'demandBuildCreate'
  | 'demandBuildPoll'
  | 'demandRevision';

/** The status polls the editor runs. Each has its own timer and its own due event. */
export type PollTag = Extract<ApiTag, 'areaPoll' | 'demandBuildPoll'>;

export type ArtifactSchemaId = 'roads' | 'networkIdIndex' | 'featureIndex' | 'interventions';

export interface MessageEffect {
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string>>;
}

export type Effect =
  | {
      readonly kind: 'api';
      readonly tag: ApiTag;
      readonly endpoint: EditorEndpointId;
      readonly params: Readonly<Record<string, string>>;
      readonly body?: unknown;
      /** Set on writes; reused by a manual retry of the same attempt (ED-10). */
      readonly idempotencyKey?: string;
      readonly token: number;
      readonly correlationId?: string;
    }
  | {
      readonly kind: 'fetchArtifact';
      readonly role: ArtifactSchemaId;
      /** A presigned URL. Held in the effect only; never logged or stored in state (13.1). */
      readonly url: string;
      readonly token: number;
      readonly correlationId: string;
    }
  | ({ readonly kind: 'announce' } & MessageEffect)
  | { readonly kind: 'log'; readonly entry: EditorLogEntry }
  | { readonly kind: 'busRunGate'; readonly gate: RunGate }
  | {
      readonly kind: 'busMapView';
      readonly scenarioVersionId: string | null;
      readonly selectedFeature: { readonly kind: 'edge' | 'junction'; readonly id: string } | null;
    }
  | { readonly kind: 'cameraWrite'; readonly view: CameraView }
  | { readonly kind: 'cameraRestore' }
  | { readonly kind: 'fitFeatures'; readonly ids: readonly string[] }
  | { readonly kind: 'pollSchedule'; readonly tag: PollTag; readonly delayMs: number }
  | { readonly kind: 'pollStop'; readonly tag: PollTag }
  | { readonly kind: 'navigate'; readonly search: string }
  | { readonly kind: 'beforeUnload'; readonly register: boolean };
