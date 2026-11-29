// Events the reducer accepts (design "Session state and effects").
import type {
  HelperReviewScenarioProposalAction,
  OdCell,
  PlanningGoal,
  PlanningLocale,
  TimeProfile,
  ZoneKind,
} from '@simtj/contracts';
import type { EditAction } from '@simtj/scenario-engine';
import type { ApiResult } from '../../../shared';
import type { ScenarioVersion } from './editor-state';
import type { CameraView } from './camera-store';
import type { ApiTag, ArtifactSchemaId } from './effects';
import type { RouteDraft, Selection } from './editor-state';
import type { EditorRoute } from './route-params';
import type { ClientError } from '../../../shared';
import type { BoxDraft } from '../study-area/box-draft';
import type { VertexOp } from '../zones/zone-draft';

export type ArtifactOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ClientError };

/** The part of a `reviewScenarioProposal` action the reducer reads. */
export type HelperProposalCard = Pick<
  HelperReviewScenarioProposalAction,
  | 'proposalId'
  | 'candidateId'
  | 'scenarioId'
  | 'sourceScenarioVersionId'
  | 'networkRevisionId'
  | 'operations'
  | 'rationale'
  | 'assumptions'
  | 'risks'
>;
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
  // Proposals (14)
  | {
      readonly type: 'planningRequested';
      readonly goal: PlanningGoal;
      readonly locale: PlanningLocale;
      readonly note?: string;
    }
  | { readonly type: 'planningPollTick' }
  | { readonly type: 'planningDismissed' }
  | { readonly type: 'previewOpened'; readonly candidateId: string }
  | { readonly type: 'previewClosed' }
  | { readonly type: 'approveRequested' }
  | { readonly type: 'approveRetry' }
  | { readonly type: 'approveReloadConfirmed' }
  // Helper proposals (Requirement 17.25 to 17.43): the Helper_Proposal_Port in `helper/` calls the
  // API itself and reports back through these four events.
  | { readonly type: 'helperPreviewOpened'; readonly card: HelperProposalCard }
  | { readonly type: 'helperPreviewClosed'; readonly proposalId: string }
  | {
      readonly type: 'helperApproved';
      readonly card: HelperProposalCard;
      readonly saved: ScenarioVersion;
      readonly correlationId: string;
    }
  | { readonly type: 'helperHeadReloadRequested' }
  // Area_Mode and scenario creation (25)
  | { readonly type: 'createScenarioOpened'; readonly name?: string }
  | { readonly type: 'createScenarioQuick'; readonly name: string }
  | { readonly type: 'createScenarioClosed' }
  | { readonly type: 'createScenarioName'; readonly name: string }
  | { readonly type: 'createScenarioSelect'; readonly demandRevisionId: string }
  | { readonly type: 'createScenarioSubmit' }
  | { readonly type: 'createScenarioRetry' }
  // Study area selection (18)
  | { readonly type: 'studyAreaOpened' }
  | { readonly type: 'studyAreaFixtureRetry' }
  | { readonly type: 'studyAreaBox'; readonly draft: BoxDraft }
  | { readonly type: 'studyAreaName'; readonly name: string }
  | { readonly type: 'studyAreaPrepare' }
  | { readonly type: 'studyAreaRetry' }
  | { readonly type: 'studyAreaOpenArea' }
  // Zones (19, 20): these change only `state.zones`
  | { readonly type: 'zoneReadRetry' }
  | { readonly type: 'zoneSetChosen'; readonly zoneSetRevisionId: string }
  | { readonly type: 'zoneHighlighted'; readonly zoneId: string }
  | { readonly type: 'desireLineHighlighted'; readonly lineId: string; readonly label: string }
  | { readonly type: 'zoneDrawToggled' }
  | { readonly type: 'zoneVertexClicked'; readonly position: readonly [number, number] }
  | { readonly type: 'zoneDrawFinished' }
  /** Delete or the second click of a double-click while drawing: drops the last pending vertex. */
  | { readonly type: 'zonePendingVertexRemoved' }
  | { readonly type: 'zoneRenamed'; readonly zoneId: string; readonly name: string }
  | { readonly type: 'zoneKindSet'; readonly zoneId: string; readonly kind: ZoneKind }
  | { readonly type: 'zoneVertexOp'; readonly zoneId: string; readonly op: VertexOp }
  | { readonly type: 'zoneDeleted'; readonly zoneId: string }
  | { readonly type: 'zoneGatewayLinked'; readonly zoneId: string; readonly edgeId: string }
  | { readonly type: 'zoneGatewayUnlinked'; readonly zoneId: string; readonly edgeId: string }
  | { readonly type: 'zoneSaveRequested' }
  | { readonly type: 'zoneSaveRetry' }
  | { readonly type: 'zoneSaveDismissed' }
  // Demand (21, 22, 24): these change only `state.demand`
  | {
      readonly type: 'trafficInputSet';
      readonly edgeId: string;
      readonly zoneId: string;
      readonly source: boolean;
      readonly sink: boolean;
    }
  /** `cell` is the Simple trips view's way to add one passenger cell in a single step (R6.3). */
  | { readonly type: 'demandRowAdded'; readonly cell?: OdCell }
  /** "Start from typical weekday morning": adds cells for keys with no row; edited rows are kept. */
  | { readonly type: 'demandStarterApplied'; readonly cells: readonly OdCell[] }
  | { readonly type: 'demandRowRemoved'; readonly rowKey: string }
  | { readonly type: 'demandCellEdited'; readonly rowKey: string; readonly patch: Partial<OdCell> }
  | { readonly type: 'demandTimeProfile'; readonly timeProfile: TimeProfile }
  | { readonly type: 'demandSeed'; readonly seed: number }
  | { readonly type: 'demandBuildRequested' }
  | { readonly type: 'demandBuildRetry' }
  | { readonly type: 'demandBuildDismissed' }
  | { readonly type: 'demandRevisionsRequested' }
  | { readonly type: 'demandSwitchTarget'; readonly demandRevisionId: string | null }
  | { readonly type: 'demandSwitchRequested' }
  | { readonly type: 'demandSwitchRetry' }
  | { readonly type: 'demandSwitchReloadConfirmed' }
  | { readonly type: 'demandSwitchDismissed' }
  // Default synthetic demand (27): these change only `state.defaultDemand`
  | { readonly type: 'defaultDemandRetry' }
  | { readonly type: 'defaultDemandReplace' }
  // Misc
  | { readonly type: 'pollTick'; readonly tag: ApiTag }
  | { readonly type: 'cameraMoved'; readonly view: CameraView }
  | { readonly type: 'showOnMap'; readonly ids: readonly string[] }
  | { readonly type: 'loadRetry' };
