// Effects the reducer asks for (design "Session state and effects"). Plain data: the Effect_Runner
// performs them and reports results back as events. No function values, so tests compare lists.
import type { RunGate } from '../../../shared';
import type { EditorMessageKey } from '../i18n/editor-messages';
import type { CameraView } from './camera-store';
import type { EditorLogEntry } from './editor-log';

export type EditorEndpointId =
  | 'scenarios.get'
  | 'versions.get'
  | 'versions.artifact'
  | 'versions.create'
  | 'areas.get'
  | 'network.artifact'
  | 'network.featureIndex'
  | 'planning.create'
  | 'planning.get'
  | 'proposals.approve'
  | 'scenarios.create'
  | 'zoneSets.list'
  | 'zoneSets.get'
  | 'zoneSets.artifact'
  | 'zoneSets.create'
  | 'demandRevisions.get'
  | 'demandRevisions.list'
  | 'demandRevisions.artifact'
  | 'demandBuilds.create'
  | 'demandBuilds.get'
  | 'versions.demandSwitch'
  | 'fixtureBoundary.get'
  | 'areas.create'
  | 'areas.defaultDemand';

/** Which request an `apiResult` event answers. */
export type ApiTag =
  | 'scenario'
  | 'version'
  | 'area'
  | 'presign.roads'
  | 'presign.networkIdIndex'
  | 'presign.networkGeometry'
  | 'presign.featureIndex'
  | 'presign.interventions'
  | 'save'
  | 'saveHead'
  | 'planningCreate'
  | 'planningPoll'
  | 'approve'
  | 'zonePointers'
  | 'demandPointer'
  | 'zoneSet'
  | 'zonePresign'
  | 'odInputsPresign'
  | 'zoneSave'
  | 'fixtureBoundary'
  | 'studyAreaCreate'
  | 'studyAreaPoll'
  | 'createRevisions'
  | 'switchRevisions'
  | 'createScenario'
  | 'demandBuildCreate'
  | 'demandBuildPoll'
  | 'demandSwitch'
  | 'defaultDemandPoll'
  | 'defaultDemandRetry'
  | 'defaultDemandPointer'
  | 'defaultManifestPresign'
  | 'defaultOdPresign';

export type ArtifactSchemaId =
  | 'roads'
  | 'networkIdIndex'
  | 'networkGeometry'
  | 'featureIndex'
  | 'interventions'
  | 'zonesGeojson'
  | 'odInputs'
  | 'demandManifest'
  | 'defaultOdInputs';

export interface MessageEffect {
  readonly key: EditorMessageKey;
  readonly params?: Readonly<Record<string, string>>;
}

export type Effect =
  | {
      readonly kind: 'api';
      readonly tag: ApiTag;
      readonly endpoint: EditorEndpointId;
      readonly params: Readonly<Record<string, string>>;
      readonly body?: unknown;
      /** Query string of a list read, for example `zoneSetRevisionId`. */
      readonly query?: Readonly<Record<string, string | number>>;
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
  | { readonly kind: 'pollSchedule'; readonly tag: ApiTag; readonly delayMs: number }
  /** Stops the poll of one tag, or every poll when no tag is named. */
  | { readonly kind: 'pollStop'; readonly tag?: ApiTag }
  | {
      readonly kind: 'fitBounds';
      readonly bounds: readonly [readonly [number, number], readonly [number, number]];
    }
  | { readonly kind: 'navigate'; readonly search: string }
  | { readonly kind: 'beforeUnload'; readonly register: boolean };
