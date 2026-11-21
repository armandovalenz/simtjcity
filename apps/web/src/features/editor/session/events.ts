// Events the reducer accepts (design "Session state and effects").
import type { EditAction } from '@simtj/scenario-engine';
import type { ApiResult } from '../../../shared';
import type { CameraView } from './camera-store';
import type { ApiTag, ArtifactSchemaId } from './effects';
import type { RouteDraft, Selection } from './editor-state';
import type { EditorRoute } from './route-params';
import type { ClientError } from '../../../shared';
import type { StudyAreaEvent } from '../study-area/study-area-state';
import type { ZoneEvent } from '../zones/zone-state';
import type { DemandEvent } from '../demand/demand-state';

export type ArtifactOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ClientError };

export type EditorEvent =
  | { readonly type: 'loadRequested'; readonly route: EditorRoute; readonly projectId: string }
  | {
      readonly type: 'apiResult';
      readonly tag: ApiTag;
      readonly token: number;
      readonly result: ApiResult<unknown>;
    }
  | {
      readonly type: 'artifactResult';
      readonly role: ArtifactSchemaId;
      readonly token: number;
      readonly outcome: ArtifactOutcome;
    }
  | { readonly type: 'availabilityChanged' }
  // Selection and highlight
  | { readonly type: 'select'; readonly selection: Selection }
  | { readonly type: 'selectionCleared'; readonly announce?: 'none' | 'noFeature' }
  | { readonly type: 'networkMismatchOnClick' }
  | { readonly type: 'highlight'; readonly ids: readonly string[] }
  // Editing
  | { readonly type: 'edit'; readonly action: EditAction }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'routeDraftChanged'; readonly draft: RouteDraft | null }
  // Save, conflict and reload
  | { readonly type: 'saveRequested' }
  | { readonly type: 'saveRetry' }
  | { readonly type: 'conflictSaveAsBranch' }
  | { readonly type: 'conflictKeepEditing' }
  | { readonly type: 'conflictReloadConfirmed' }
  | { readonly type: 'saveErrorDismissed' }
  // Misc
  | { readonly type: 'cameraMoved'; readonly view: CameraView }
  | { readonly type: 'showOnMap'; readonly ids: readonly string[] }
  | { readonly type: 'loadRetry' }
  // Study area selector (scenario-setup-ux Step 1, 2d-editor Requirement 18)
  | StudyAreaEvent
  // Zones and demand (2d-editor Requirements 19 to 22, scenario-setup-ux steps 2 to 6)
  | ZoneEvent
  | DemandEvent;
