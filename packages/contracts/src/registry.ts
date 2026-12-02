// Contract registry (design "Contract registry"). Every Contract a boundary
// validates is registered here by name. The JSON Schema generator and the
// fixture runners walk this table, so a Contract that is not registered has no
// generated schema and no fixture coverage.

import {
  ComparisonListResponseSchema,
  ComparisonSummarySchema,
  CreateComparisonRequestSchema,
} from './comparison/comparison-requests.js';
import { EdgeMetricItemSchema, EdgeMetricsSchema } from './run/edge-metrics.js';
import { SignalStateChunkSchema } from './run/signal-state-chunk.js';
import type { z } from 'zod';
import {
  AllowlistUserSchema,
  ChangeRoleRequestSchema,
  CreateAllowlistUserRequestSchema,
} from './access/allowlist.js';
import { ProjectMemberListResponseSchema, ProjectMemberViewSchema } from './access/member-view.js';
import { ProjectMembershipSchema } from './access/membership.js';
import { ErrorEnvelopeSchema } from './errors/envelope.js';
import { NetworkIdIndexSchema, NetworkRevisionManifestSchema } from './network/network-revision.js';
import { CreateProjectRequestSchema, ProjectSchema } from './project/project.js';
import { ProjectDeletionRecordSchema } from './project/project-deletion.js';
import { StudyAreaSchema } from './project/study-area.js';
import {
  CreateZoneSetRequestSchema,
  ZoneInputSchema,
  ZoneSchema,
  ZoneSetManifestSchema,
  ZoneSetSchema,
} from './demand/zones.js';
import {
  CreateDemandBuildRequestSchema,
  DemandOdInputsSchema,
  DemandRequestSchema,
  DemandSwitchRequestSchema,
  DemandSwitchSchema,
  OdCellSchema,
  OdMatrixSchema,
  TimeProfileSchema,
  TrafficInputSchema,
} from './demand/demand-inputs.js';
import {
  DemandBuildSchema,
  DemandRevisionManifestSchema,
  PerClassCountsSchema,
} from './demand/demand-builds.js';
import { DemandPointerSchema } from './demand/demand-pointer.js';
import { DefaultDemandInputsSchema, DefaultDemandSchema } from './demand/default-demand.js';
import { PatchSetSchema } from './scenario/patch-set.js';
import {
  CreateScenarioVersionRequestSchema,
  ScenarioSchema,
  ScenarioVersionSchema,
} from './scenario/scenario-version.js';
import {
  CreateRunRequestSchema,
  ResultManifestSchema,
  RunMetricsSchema,
  RunSchema,
} from './run/run.js';
import {
  CandidateIdMapSchema,
  RunInputManifestSchema,
  RunResultsViewSchema,
  RunnerFailureReportSchema,
  UnroutableTripsSchema,
} from './run/run-documents.js';
import { RunEventSchema, TelemetrySampleSchema } from './run/run-event.js';
import { TrajectoryChunkSchema } from './run/trajectory.js';
import {
  ComparisonDisclosureSchema,
  ComparisonLimitationSchema,
  ComparisonProvenanceEntrySchema,
  ComparisonResultSchema,
  DeltaEntrySchema,
  DemandTotalsEntrySchema,
} from './comparison/comparison-result.js';
import {
  CreatePlanningRequestSchema,
  PlanningCandidateSchema,
  PlanningProposalSchema,
} from './ai/planning.js';
import { EvaluationFindingSchema, EvaluationReportSchema } from './ai/evaluation-report.js';
import {
  EvaluationReportListSchema,
  EvaluationReportSummarySchema,
} from './ai/evaluation-report-list.js';
import {
  AllowlistUserPageSchema,
  PageQuerySchema,
  ProjectPageSchema,
  RunPageSchema,
  ScenarioPageSchema,
  StudyAreaPageSchema,
  ZoneSetPageSchema,
  DemandRevisionPageSchema,
  ZoneSetQuerySchema,
} from './api/page.js';
import { CreateScenarioResponseSchema, ZoneSetWithManifestSchema } from './api/scenario-zone-views.js';
import {
  CreateEvaluationRequestSchema,
  EvaluationRequestAcceptedSchema,
  EvaluationRequestViewSchema,
  PlanningRequestAcceptedSchema,
  PlanningRequestViewSchema,
} from './ai/ai-requests.js';
import {
  HelperChatContextSchema,
  HelperChatRequestSchema,
  HelperAgentChatResponseSchema,
  HelperChatResponseSchema,
  HelperComputedChangeSchema,
  HelperProposeScenarioEditActionSchema,
  HelperReviewScenarioProposalActionSchema,
  HelperDelegateToPlanningActionSchema,
  HelperDelegateToEvaluationActionSchema,
  HelperShowDelegationActionSchema,
  HelperDelegationSchema,
  HelperMemoryClearRequestSchema,
  HelperMemoryClearResponseSchema,
  HelperMemoryListRequestSchema,
  HelperMemoryListResponseSchema,
  HelperMemoryRecordSchema,
} from './ai/helper-chat.js';
import { CandidateDecisionSchema, RejectCandidateRequestSchema } from './ai/proposal-decision.js';
import { RecommendationItemSchema, RecommendationSchema } from './ai/recommendation.js';
import { RecommendationTargetSchema } from './ai/recommendation-target.js';
import {
  ApproveCandidateRequestSchema,
  CreateMembershipRequestSchema,
  CreateScenarioRequestSchema,
  CreateStudyAreaRequestSchema,
} from './api/requests.js';
import {
  DemandPointerViewSchema,
  FixtureBoundaryResponseSchema,
  PresignedArtifactSchema,
} from './api/views.js';
import { ZoneSetPointerSchema } from './demand/zone-set-pointer.js';
import { ConversionSettingsSchema } from './network/conversion-settings.js';
import { FeatureIndexSchema } from './network/feature-index.js';
import { SidewalksFeatureCollectionSchema } from './network/sidewalks.js';
import {
  TransitStopCatalogManifestSchema,
  TransitStopCatalogStopsSchema,
} from './network/transit-stop-catalog.js';
import { IdMappingSchema } from './network/id-mapping.js';
import { NetworkGeometrySchema } from './network/network-geometry.js';
import { CURRENT_SCHEMA_VERSION, type SemVer } from './primitives/schema-version.js';

/**
 * `document`: stored or published, carries `schemaVersion`. `request`: API body.
 * `view`: API response. `embedded`: only appears inside another Contract.
 */
export type ContractKind = 'document' | 'request' | 'view' | 'embedded';

export interface ContractEntry {
  readonly schema: z.ZodType;
  readonly kind: ContractKind;
  /** `CURRENT_SCHEMA_VERSION[name]` for documents; `null` for every other kind. */
  readonly currentVersion: SemVer | null;
}

export const CONTRACTS = Object.freeze({
  ErrorEnvelope: Object.freeze({
    schema: ErrorEnvelopeSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ProjectMembership: Object.freeze({
    schema: ProjectMembershipSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ProjectMembership,
  }),
  AllowlistUser: Object.freeze({
    schema: AllowlistUserSchema,
    kind: 'view',
    currentVersion: null,
  }),
  CreateAllowlistUserRequest: Object.freeze({
    schema: CreateAllowlistUserRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ChangeRoleRequest: Object.freeze({
    schema: ChangeRoleRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ProjectMemberView: Object.freeze({
    schema: ProjectMemberViewSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ProjectMemberListResponse: Object.freeze({
    schema: ProjectMemberListResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  Project: Object.freeze({
    schema: ProjectSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.Project,
  }),
  CreateProjectRequest: Object.freeze({
    schema: CreateProjectRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  StudyArea: Object.freeze({
    schema: StudyAreaSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.StudyArea,
  }),
  NetworkRevisionManifest: Object.freeze({
    schema: NetworkRevisionManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.NetworkRevisionManifest,
  }),
  NetworkIdIndex: Object.freeze({
    schema: NetworkIdIndexSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.NetworkIdIndex,
  }),
  Zone: Object.freeze({
    schema: ZoneSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  ZoneInput: Object.freeze({
    schema: ZoneInputSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  CreateZoneSetRequest: Object.freeze({
    schema: CreateZoneSetRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ZoneSet: Object.freeze({
    schema: ZoneSetSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ZoneSet,
  }),
  ZoneSetManifest: Object.freeze({
    schema: ZoneSetManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ZoneSetManifest,
  }),
  TrafficInput: Object.freeze({
    schema: TrafficInputSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  OdCell: Object.freeze({
    schema: OdCellSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  OdMatrix: Object.freeze({
    schema: OdMatrixSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  TimeProfile: Object.freeze({
    schema: TimeProfileSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  CreateDemandBuildRequest: Object.freeze({
    schema: CreateDemandBuildRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  DemandRequest: Object.freeze({
    schema: DemandRequestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DemandRequest,
  }),
  DemandOdInputs: Object.freeze({
    schema: DemandOdInputsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DemandOdInputs,
  }),
  DemandSwitch: Object.freeze({
    schema: DemandSwitchSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  DemandSwitchRequest: Object.freeze({
    schema: DemandSwitchRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  DemandBuild: Object.freeze({
    schema: DemandBuildSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DemandBuild,
  }),
  PerClassCounts: Object.freeze({
    schema: PerClassCountsSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  DemandPointer: Object.freeze({
    schema: DemandPointerSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DemandPointer,
  }),
  DemandRevisionManifest: Object.freeze({
    schema: DemandRevisionManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DemandRevisionManifest,
  }),
  PatchSet: Object.freeze({
    schema: PatchSetSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  }),
  Scenario: Object.freeze({
    schema: ScenarioSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.Scenario,
  }),
  ScenarioVersion: Object.freeze({
    schema: ScenarioVersionSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ScenarioVersion,
  }),
  CreateScenarioVersionRequest: Object.freeze({
    schema: CreateScenarioVersionRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  Run: Object.freeze({
    schema: RunSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.Run,
  }),
  CreateRunRequest: Object.freeze({
    schema: CreateRunRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ResultManifest: Object.freeze({
    schema: ResultManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ResultManifest,
  }),
  RunMetrics: Object.freeze({
    schema: RunMetricsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.RunMetrics,
  }),
  RunEvent: Object.freeze({
    schema: RunEventSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.RunEvent,
  }),
  TelemetrySample: Object.freeze({
    schema: TelemetrySampleSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  TrajectoryChunk: Object.freeze({
    schema: TrajectoryChunkSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.TrajectoryChunk,
  }),
  ComparisonResult: Object.freeze({
    schema: ComparisonResultSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
  }),
  DeltaEntry: Object.freeze({
    schema: DeltaEntrySchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  ComparisonDisclosure: Object.freeze({
    schema: ComparisonDisclosureSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  ComparisonLimitation: Object.freeze({
    schema: ComparisonLimitationSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  ComparisonProvenanceEntry: Object.freeze({
    schema: ComparisonProvenanceEntrySchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  DemandTotalsEntry: Object.freeze({
    schema: DemandTotalsEntrySchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  PlanningProposal: Object.freeze({
    schema: PlanningProposalSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
  }),
  PlanningCandidate: Object.freeze({
    schema: PlanningCandidateSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  CreatePlanningRequest: Object.freeze({
    schema: CreatePlanningRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  EvaluationReport: Object.freeze({
    schema: EvaluationReportSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.EvaluationReport,
  }),
  EvaluationFinding: Object.freeze({
    schema: EvaluationFindingSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  EvaluationReportSummary: Object.freeze({
    schema: EvaluationReportSummarySchema,
    kind: 'view',
    currentVersion: null,
  }),
  EvaluationReportList: Object.freeze({
    schema: EvaluationReportListSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ProjectDeletionRecord: Object.freeze({
    schema: ProjectDeletionRecordSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ProjectDeletionRecord,
  }),
  CreateStudyAreaRequest: Object.freeze({
    schema: CreateStudyAreaRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  CreateScenarioRequest: Object.freeze({
    schema: CreateScenarioRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  CreateMembershipRequest: Object.freeze({
    schema: CreateMembershipRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ApproveCandidateRequest: Object.freeze({
    schema: ApproveCandidateRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  FixtureBoundaryResponse: Object.freeze({
    schema: FixtureBoundaryResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ZoneSetPointer: Object.freeze({
    schema: ZoneSetPointerSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ZoneSetPointer,
  }),
  RunInputManifest: Object.freeze({
    schema: RunInputManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.RunInputManifest,
  }),
  CandidateIdMap: Object.freeze({
    schema: CandidateIdMapSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.CandidateIdMap,
  }),
  UnroutableTrips: Object.freeze({
    schema: UnroutableTripsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.UnroutableTrips,
  }),
  RunnerFailureReport: Object.freeze({
    schema: RunnerFailureReportSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.RunnerFailureReport,
  }),
  RunResultsView: Object.freeze({
    schema: RunResultsViewSchema,
    kind: 'view',
    currentVersion: null,
  }),
  DemandPointerView: Object.freeze({
    schema: DemandPointerViewSchema,
    kind: 'view',
    currentVersion: null,
  }),
  DefaultDemandInputs: Object.freeze({
    schema: DefaultDemandInputsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.DefaultDemandInputs,
  }),
  DefaultDemand: Object.freeze({
    schema: DefaultDemandSchema,
    kind: 'view',
    currentVersion: null,
  }),
  PresignedArtifact: Object.freeze({
    schema: PresignedArtifactSchema,
    kind: 'view',
    currentVersion: null,
  }),
  PageQuery: Object.freeze({
    schema: PageQuerySchema,
    kind: 'request',
    currentVersion: null,
  }),
  ZoneSetQuery: Object.freeze({
    schema: ZoneSetQuerySchema,
    kind: 'request',
    currentVersion: null,
  }),
  ConversionSettings: Object.freeze({
    schema: ConversionSettingsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.ConversionSettings,
  }),
  IdMapping: Object.freeze({
    schema: IdMappingSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.IdMapping,
  }),
  FeatureIndex: Object.freeze({
    schema: FeatureIndexSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.FeatureIndex,
  }),
  // web-shell-auth gap G-1 (X-03). Appended last so earlier corpora keep their seeds.
  ProjectPage: Object.freeze({
    schema: ProjectPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  AllowlistUserPage: Object.freeze({
    schema: AllowlistUserPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  // scenario-comparison CR-03, CR-06 and 3d-playback A-01 (DC-31). Appended last so
  // earlier corpora keep their seeds.
  CreateComparisonRequest: Object.freeze({
    schema: CreateComparisonRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  ComparisonSummary: Object.freeze({
    schema: ComparisonSummarySchema,
    kind: 'view',
    currentVersion: null,
  }),
  ComparisonListResponse: Object.freeze({
    schema: ComparisonListResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  EdgeMetricItem: Object.freeze({
    schema: EdgeMetricItemSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  EdgeMetrics: Object.freeze({
    schema: EdgeMetricsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.EdgeMetrics,
  }),
  // scenario-comparison G-08 and the AI request contracts (DC-33). Appended last so
  // earlier corpora keep their seeds.
  RunPage: Object.freeze({
    schema: RunPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ScenarioPage: Object.freeze({
    schema: ScenarioPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  CreateEvaluationRequest: Object.freeze({
    schema: CreateEvaluationRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  EvaluationRequestAccepted: Object.freeze({
    schema: EvaluationRequestAcceptedSchema,
    kind: 'view',
    currentVersion: null,
  }),
  EvaluationRequestView: Object.freeze({
    schema: EvaluationRequestViewSchema,
    kind: 'view',
    currentVersion: null,
  }),
  PlanningRequestAccepted: Object.freeze({
    schema: PlanningRequestAcceptedSchema,
    kind: 'view',
    currentVersion: null,
  }),
  PlanningRequestView: Object.freeze({
    schema: PlanningRequestViewSchema,
    kind: 'view',
    currentVersion: null,
  }),
  // 2d-editor G-03 (DC-36), appended last so earlier corpora keep their seeds.
  CreateScenarioResponse: Object.freeze({
    schema: CreateScenarioResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  StudyAreaPage: Object.freeze({
    schema: StudyAreaPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ZoneSetPage: Object.freeze({
    schema: ZoneSetPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  ZoneSetWithManifest: Object.freeze({
    schema: ZoneSetWithManifestSchema,
    kind: 'view',
    currentVersion: null,
  }),
  DemandRevisionPage: Object.freeze({
    schema: DemandRevisionPageSchema,
    kind: 'view',
    currentVersion: null,
  }),
  // contracts-network-geometry (DC-41). Appended last so earlier corpora keep their seeds.
  NetworkGeometry: Object.freeze({
    schema: NetworkGeometrySchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.NetworkGeometry,
  }),
  // 3d-sumo-scene Requirement 5 (DC-44). Appended last so earlier corpora keep their seeds.
  SignalStateChunk: Object.freeze({
    schema: SignalStateChunkSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.SignalStateChunk,
  }),
  // sidewalk-geometry proposal C-1 (DC-46). Appended last so earlier corpora keep their seeds.
  SidewalksFeatureCollection: Object.freeze({
    schema: SidewalksFeatureCollectionSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.SidewalksFeatureCollection,
  }),
  // transit stop catalog (DC-48). Appended last so earlier corpora keep their seeds.
  TransitStopCatalogManifest: Object.freeze({
    schema: TransitStopCatalogManifestSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.TransitStopCatalogManifest,
  }),
  TransitStopCatalogStops: Object.freeze({
    schema: TransitStopCatalogStopsSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.TransitStopCatalogStops,
  }),
  // AI Helper chat and memory (DC-49), appended last.
  HelperChatContext: Object.freeze({
    schema: HelperChatContextSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperChatRequest: Object.freeze({
    schema: HelperChatRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  HelperChatResponse: Object.freeze({
    schema: HelperChatResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  HelperMemoryRecord: Object.freeze({
    schema: HelperMemoryRecordSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperMemoryListRequest: Object.freeze({
    schema: HelperMemoryListRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  HelperMemoryListResponse: Object.freeze({
    schema: HelperMemoryListResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  HelperMemoryClearRequest: Object.freeze({
    schema: HelperMemoryClearRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  HelperMemoryClearResponse: Object.freeze({
    schema: HelperMemoryClearResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  // AI Helper scenario edits (DC-55), appended last.
  HelperComputedChange: Object.freeze({
    schema: HelperComputedChangeSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperReviewScenarioProposalAction: Object.freeze({
    schema: HelperReviewScenarioProposalActionSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperProposeScenarioEditAction: Object.freeze({
    schema: HelperProposeScenarioEditActionSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperAgentChatResponse: Object.freeze({
    schema: HelperAgentChatResponseSchema,
    kind: 'view',
    currentVersion: null,
  }),
  RejectCandidateRequest: Object.freeze({
    schema: RejectCandidateRequestSchema,
    kind: 'request',
    currentVersion: null,
  }),
  CandidateDecision: Object.freeze({
    schema: CandidateDecisionSchema,
    kind: 'view',
    currentVersion: null,
  }),
  // Spín agent delegation and recommendations, appended last.
  HelperDelegateToPlanningAction: Object.freeze({
    schema: HelperDelegateToPlanningActionSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperDelegateToEvaluationAction: Object.freeze({
    schema: HelperDelegateToEvaluationActionSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperShowDelegationAction: Object.freeze({
    schema: HelperShowDelegationActionSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  HelperDelegation: Object.freeze({
    schema: HelperDelegationSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  RecommendationTarget: Object.freeze({
    schema: RecommendationTargetSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  RecommendationItem: Object.freeze({
    schema: RecommendationItemSchema,
    kind: 'embedded',
    currentVersion: null,
  }),
  Recommendation: Object.freeze({
    schema: RecommendationSchema,
    kind: 'document',
    currentVersion: CURRENT_SCHEMA_VERSION.Recommendation,
  }),
} as const satisfies Record<string, ContractEntry>);

export type ContractName = keyof typeof CONTRACTS;

/** Registered contract names, in registration order. */
export const CONTRACT_NAMES = Object.freeze(Object.keys(CONTRACTS) as ContractName[]);
