// Seed documents for the bound fixture generator (Requirement 20.5). Each seed
// is a valid document of its Contract. `tools/bound-fixtures.ts` takes the
// first seed field that carries a bound and pushes it one element, character or
// unit past the bound. Every registered Contract that uses a bound needs seeds
// that reach each of its bounded fields; generation fails otherwise.
//
// Contract families add their seeds here as they land. A seed reaches a field
// inside an array only when the array holds at least one item, and a field of
// an optional or nullable property only when the seed sets it.

import type { Growth } from './growth-rules.js';
import type { JsonValue } from './json-schema.js';

export interface BoundFixtureSeed {
  readonly document: JsonValue;
  /**
   * Builds item `index` when an array at `pointer` is grown past its bound.
   * Defaults to a copy of the last seed item; set it when the items must stay
   * distinct, so the bound is the only defect (for example unique IDs).
   */
  readonly arrayItem?: (pointer: string, index: number, template: JsonValue) => JsonValue;
  /**
   * Growth rule (`tools/growth-rules.ts`) per JSON Pointer of a bounded field.
   * When set, the fixture for that field is built by the rule, whether it is
   * committed as a document or as a recipe. A fixture over
   * `MAX_COMMITTED_FIXTURE_BYTES` without an entry uses `pad-ascii` for
   * strings and `repeat-last-item` for arrays (design DC-23). `arrayItem` is
   * not serializable, so a recipe never uses it: give a growth rule instead.
   */
  readonly growth?: Readonly<Record<string, Growth>>;
}

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

/** A valid Cognito `sub` (lowercase UUID). */
const USER_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const ADDED_BY = '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c';
const ADDED_AT = '2026-01-02T03:04:05.000Z';
/** A member view whose nullable fields are present, so a seed reaches their bounds. */
const MEMBER_VIEW = {
  userSub: USER_SUB,
  email: 'member@example.com',
  displayName: 'Member One',
  role: 'simtj-player',
  addedBy: ADDED_BY,
  addedAt: ADDED_AT,
};

/**
 * A small Axis_Aligned_Box well inside SERVICE_REGION_BBOX_WGS84, with room to
 * spare on every side. The ring is closed and its extent equals the bbox below.
 * The box sits far enough from the service-region edges that growing a longitude
 * or latitude one unit past its bound (181 / 91) leaves it outside the region,
 * so the position bound is the only defect the generator can reach there.
 */
const STUDY_AREA_RING = [
  [-117.0, 32.4],
  [-116.9, 32.4],
  [-116.9, 32.5],
  [-117.0, 32.5],
  [-117.0, 32.4],
];
const STUDY_AREA_BBOX = [-117.0, 32.4, -116.9, 32.5];

/** A small closed Polygon ring for a Zone feature (RF-11); independent of the service region. */
const ZONE_RING = [
  [-117.02, 32.42],
  [-117.0, 32.42],
  [-117.0, 32.44],
  [-117.02, 32.44],
  [-117.02, 32.42],
];

/** A valid Zone feature (SURROUNDING, so `gatewayEdgeIds` is non-empty) for the Zone seed. */
const ZONE_SEED_DOCUMENT: JsonValue = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [ZONE_RING] },
  properties: {
    zoneId: 'zone-otay',
    name: 'Otay',
    kind: 'SURROUNDING',
    gatewayEdgeIds: ['gw1', 'gw2'],
    sourceEdgeIds: ['gw1'],
    sinkEdgeIds: ['gw2'],
  },
};

/** The ZoneInput feature: a Zone feature without the two derived edge lists (24.6). */
const ZONE_INPUT_SEED_DOCUMENT: JsonValue = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [ZONE_RING] },
  properties: {
    zoneId: 'zone-otay',
    name: 'Otay',
    kind: 'SURROUNDING',
    gatewayEdgeIds: ['gw1', 'gw2'],
  },
};

/**
 * `arrayItem` for a Zone/ZoneInput seed: when `gatewayEdgeIds` is grown past
 * MAX_EDGES_PER_ZONE, each appended edge gets a distinct ID so RF-16 uniqueness
 * is not a second defect, and because the extra values are gateways the
 * source/sink subset relation (RF-16) still holds.
 */
function zoneEdgeArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer.endsWith('/gatewayEdgeIds')) return `gw${String(index)}`;
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/**
 * `arrayItem` for the ZoneSet / CreateZoneSetRequest seeds: when the feature
 * list is grown past MAX_ZONES, each appended feature gets a distinct `zoneId`
 * and `name` so RF-17 uniqueness is not a second defect; when a feature's
 * `gatewayEdgeIds` is grown, delegate to the edge rule.
 */
function zoneSetArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer.endsWith('/gatewayEdgeIds')) return `gw${String(index)}`;
  if (pointer === '/features' || pointer === '/zones/features') {
    const feature = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
    const properties = { ...(feature['properties'] as Record<string, JsonValue>) };
    properties['zoneId'] = `zone-${String(index)}`;
    properties['name'] = `Zone ${String(index)}`;
    feature['properties'] = properties;
    return feature;
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/**
 * `arrayItem` for the demand-draft seeds (`CreateDemandBuildRequest`,
 * `DemandRequest`): a grown `trafficInputs` entry gets a distinct `edgeId` so
 * RF-20 is not a second defect, and a grown `odMatrix` cell gets a distinct
 * `originZoneId` so its OD_Key stays unique (RF-19). `sliceShares` grows with a
 * copy of the last share (any value in [0, 1] is fine).
 */
function demandDraftArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer === '/trafficInputs') {
    const base = template as Record<string, JsonValue>;
    const edgeId = typeof base['edgeId'] === 'string' ? base['edgeId'] : 'gw';
    return { ...base, edgeId: `${edgeId}${String(index)}` };
  }
  if (pointer === '/odMatrix') {
    const cell = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
    cell['originZoneId'] = `zone-${String(index)}`;
    return cell;
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/** The FAILED Run seed (reaches every Run bound), shared with the RunResultsView seed. */
const RUN_SEED_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  runId: 'run-001',
  projectId: 'prj-001',
  scenarioId: 'scn-001',
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-001',
  demandRevisionId: 'demand-001',
  seed: 42,
  durationSeconds: 600,
  status: 'FAILED',
  idempotencyKey: 'idem-0123456789abcdef',
  correlationId: CORRELATION_ID,
  createdBy: USER_SUB,
  createdAt: ADDED_AT,
  updatedAt: ADDED_AT,
  executionArn: 'arn:aws:states:us-west-2:111122223333:execution:sim:run-001',
  ecsTaskArn: 'arn:aws:ecs:us-west-2:111122223333:task/cluster/abc123',
  resultManifestS3Key: 'projects/prj-001/runs/run-001/result-manifest.json',
  runFingerprint: `sha256:${'0'.repeat(64)}`,
  failure: {
    category: 'SUMO_ERROR',
    code: 'DEMAND_TOOL_FAILED',
    message: 'The simulation failed.',
  },
  measurements: {
    wallClockSeconds: 120.5,
    queueSeconds: 3,
    estimatedCostUsd: 0.01,
    costIsEstimate: true,
  },
  resultManifestChecksum: `sha256:${'3'.repeat(64)}`,
  cancelRequestedAt: ADDED_AT,
};

/** The CANCELLED ResultManifest seed, shared with the RunResultsView seed. */
const RESULT_MANIFEST_SEED_DOCUMENT_BASE = {
  schemaVersion: '1.0.1',
  runId: 'run-001',
  status: 'CANCELLED',
  sumoVersion: '1.20.0',
  scenarioVersionId: 'v000002',
  networkRevisionId: 'net-001',
  demandRevisionId: 'demand-001',
  seed: 42,
  durationSeconds: 600,
  runFingerprint: `sha256:${'0'.repeat(64)}`,
  correlationId: CORRELATION_ID,
  sumoConfigChecksum: `sha256:${'4'.repeat(64)}`,
  routability: {
    requestedTrips: 3,
    routedTrips: 2,
    unroutableTrips: 1,
    byVehicleClass: {
      passenger: { requestedTrips: 3, routedTrips: 2, unroutableTrips: 1 },
      taxi: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      motorcycle: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      delivery: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      truck: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      trailer: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      coach: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
      bicycle: { requestedTrips: 0, routedTrips: 0, unroutableTrips: 0 },
    },
  },
  teleportCount: 0,
  vehicleCounts: { inserted: 10, arrived: 8, running: 2, waiting: 0, arrivedTransitBuses: 1 },
  stageTimings: {
    patchApplySeconds: 1.5,
    rerouteSeconds: 2.5,
    simulationSeconds: 30,
    uploadSeconds: 4,
  },
  candidateIdMapKey: 'projects/prj-001/runs/run-001/outputs/candidate-id-map.json',
  unroutableTripsKey: 'projects/prj-001/runs/run-001/outputs/unroutable-trips.json',
  labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
  metricsKey: 'projects/prj-001/runs/run-001/metrics.json',
  trajectoryKeys: ['projects/prj-001/runs/run-001/trajectory-0.json'],
  edgeMetricsKey: 'projects/prj-001/runs/run-001/outputs/edge-metrics.json',
  artifactChecksums: [
    {
      s3Key: 'projects/prj-001/runs/run-001/metrics.json',
      checksum: `sha256:${'1'.repeat(64)}`,
    },
    {
      s3Key: 'projects/prj-001/runs/run-001/trajectory-0.json',
      checksum: `sha256:${'2'.repeat(64)}`,
    },
  ],
} satisfies Record<string, JsonValue>;
const RESULT_MANIFEST_SEED_DOCUMENT: JsonValue = RESULT_MANIFEST_SEED_DOCUMENT_BASE;
/** The same seed plus `trajectoryChunks`, so the chunk time and index bounds are reachable (X-01). */
const RESULT_MANIFEST_CHUNKS_SEED_DOCUMENT: JsonValue = {
  ...RESULT_MANIFEST_SEED_DOCUMENT_BASE,
  trajectoryChunks: [{ chunkIndex: 1, startSimTimeSeconds: 0, endSimTimeSeconds: 600 }],
};

/**
 * The same seed plus the DC-44 signal fields (one signal chunk, its window, a checksum for its key
 * and an `inputSummary`), so the signal bounds are reachable. The signal fields come last, so
 * `artifactChecksums` keeps its place and the signal keys are the first location of
 * `MAX_SIGNAL_STATE_KEYS`.
 */
const SIGNAL_STATE_KEY = 'projects/prj-001/runs/run-001/outputs/signal-states-0001.json.gz';
const RESULT_MANIFEST_SIGNALS_SEED_DOCUMENT: JsonValue = {
  ...RESULT_MANIFEST_SEED_DOCUMENT_BASE,
  artifactChecksums: [
    ...RESULT_MANIFEST_SEED_DOCUMENT_BASE.artifactChecksums,
    { s3Key: SIGNAL_STATE_KEY, checksum: `sha256:${'3'.repeat(64)}` },
  ],
  signalStateKeys: [SIGNAL_STATE_KEY],
  signalStateChunks: [{ chunkIndex: 1, startSeconds: 0, endSeconds: 600 }],
  inputSummary: { transitRouteCount: 2, signalizedJunctionCount: 12 },
};
const SYNTHETIC_LIMITATION =
  'Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects.';

/**
 * A recommendation target (spin-agent-delegation) with every optional field set, so a
 * seed reaches the id, display name and cross street bounds. A road segment, because
 * only a road segment may carry cross streets.
 */
const RECOMMENDATION_TARGET_DOCUMENT: JsonValue = {
  kind: 'ROAD_SEGMENT',
  id: 'e1',
  networkRevisionId: 'net-001',
  displayName: 'Avenida Revolucion',
  crossStreets: ['Calle Sexta', 'Calle Septima'],
};
/** A recommendation item with its targets, a truncation flag and a candidate ID. */
const RECOMMENDATION_ITEM_DOCUMENT: JsonValue = {
  text: 'Next step to test: Avenida Revolucion with a longer green phase.',
  targets: [RECOMMENDATION_TARGET_DOCUMENT],
  truncated: false,
  candidateId: 'cand-001',
};
/** A durable Recommendation record (evaluation source, two distinct runs). */
const RECOMMENDATION_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  recommendationId: 'rec-001',
  projectId: 'prj-001',
  sourceAgent: 'evaluation',
  sourceRequestId: 'req-001',
  scenarioId: 'scn-001',
  scenarioVersionId: 'v000001',
  runIds: ['run-base', 'run-cand0'],
  recommendations: [RECOMMENDATION_ITEM_DOCUMENT],
  createdAt: ADDED_AT,
  createdBy: USER_SUB,
};
/** The Delegation card payload of a planning delegation, with its recommendations section. */
const HELPER_PLANNING_DELEGATION_DOCUMENT: JsonValue = {
  target: 'planning',
  requestId: 'req-001',
  recommendationId: 'rec-001',
  recommendations: [RECOMMENDATION_ITEM_DOCUMENT],
  scenarioId: 'scn-001',
  scenarioVersionId: 'v000001',
  goal: 'reduce_travel_time',
  note: 'Focus on the eastbound corridor.',
};
/** The Delegation card payload of an evaluation delegation (the run pair form). */
const HELPER_EVALUATION_DELEGATION_DOCUMENT: JsonValue = {
  target: 'evaluation',
  requestId: 'req-002',
  recommendationId: 'rec-001',
  recommendations: [RECOMMENDATION_ITEM_DOCUMENT],
  baselineRunId: 'run-base',
  comparisonRunIds: ['run-cand0'],
  goal: 'reduce_travel_time',
};
const HELPER_DELEGATE_PLANNING_ACTION_DOCUMENT: JsonValue = {
  type: 'delegateToPlanning',
  goal: 'reduce_travel_time',
  scenarioVersionId: 'v000001',
  note: 'Focus on the eastbound corridor.',
};
const HELPER_DELEGATE_EVALUATION_ACTION_DOCUMENT: JsonValue = {
  type: 'delegateToEvaluation',
  baselineRunId: 'run-base',
  comparisonRunIds: ['run-cand0'],
  goal: 'reduce_travel_time',
};
/** Grown run lists need distinct IDs; other arrays copy the last item. */
function recommendationArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer.endsWith('/runIds') || pointer.endsWith('/comparisonRunIds')) {
    return `run-g${String(index)}`;
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/**
 * A valid EvaluationReport (DC-33) with every optional addition set, so a seed
 * reaches the bounds of `scenarioVersionIds`, `comparabilityNotes`, `caveats`,
 * `recommendation` and the three version strings. The finding's `outcome`
 * follows the delta sign (-10 on a LOWER-is-better metric: IMPROVED).
 */
const EVALUATION_REPORT_EXTRAS_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  reportId: 'rep-001',
  projectId: 'prj-001',
  comparisonId: 'cmp-001',
  comparisonKind: 'STREET_CHANGE',
  baselineRunId: 'run-base',
  comparisonRunIds: ['run-cand0'],
  comparable: true,
  findings: [
    {
      metric: 'meanTravelTimeSeconds',
      candidateRunId: 'run-cand0',
      baseline: 100,
      candidate: 90,
      delta: -10,
      unit: 'seconds',
      evidenceRunIds: ['run-base', 'run-cand0'],
      outcome: 'IMPROVED',
    },
  ],
  numericDeltasSource: 'computed-tool',
  narrative: 'Travel time improves on the main corridor.',
  limitations: [SYNTHETIC_LIMITATION],
  correlationId: CORRELATION_ID,
  createdAt: ADDED_AT,
  numericDeltasRef: 'cmp-001',
  goal: 'reduce_travel_time',
  locale: 'en-US',
  scenarioVersionIds: [
    { runId: 'run-base', scenarioVersionId: 'v000001' },
    { runId: 'run-cand0', scenarioVersionId: 'v000002' },
  ],
  comparabilityNotes: ['The runs share a network revision.'],
  caveats: ['One seed only.'],
  recommendation: 'Run more seeds before relying on the meanTravelTimeSeconds change.',
  recommendationTargets: [RECOMMENDATION_TARGET_DOCUMENT],
  modelId: 'model-1',
  promptVersion: 'prompt-1',
  toolSetVersion: 'tools-1',
};

/**
 * `arrayItem` for an EvaluationReport at `prefix` ('' for the report itself,
 * '/report' inside an EvaluationRequestView): grown runs, findings, evidence and
 * scenario-version entries get distinct run IDs, so the DC-33 couplings are never
 * a second defect.
 */
function evaluationReportArrayItem(
  prefix: string,
): (pointer: string, index: number, template: JsonValue) => JsonValue {
  return (pointer, index, template) => {
    const rel = pointer.startsWith(prefix) ? pointer.slice(prefix.length) : pointer;
    if (rel === '/comparisonRunIds') return `run-g${String(index)}`;
    if (rel === '/findings') {
      const base = template as Record<string, JsonValue>;
      return { ...base, candidateRunId: `run-g${String(index)}` };
    }
    if (rel === '/findings/0/evidenceRunIds') return `run-g${String(index)}`;
    if (rel === '/scenarioVersionIds') {
      return { runId: `run-g${String(index)}`, scenarioVersionId: 'v000002' };
    }
    return JSON.parse(JSON.stringify(template)) as JsonValue;
  };
}

const PLANNING_PROPOSAL_VIEW_CANDIDATE: JsonValue = {
  candidateId: 'cand-001',
  operations: [
    { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
    {
      opId: 'op-002',
      type: 'SET_SIGNAL_PHASE',
      junctionId: 'j1',
      phaseId: 'p1',
      durationSeconds: 30,
    },
    {
      opId: 'op-003',
      type: 'UPSERT_TRANSIT_ROUTE',
      routeId: 'r1',
      name: 'Route 1',
      mode: 'BUS',
      stopIds: ['s1', 's2'],
      headwayMinutes: 10,
    },
  ],
  rationale: 'Reversing e1 shortens the main corridor.',
  assumptions: ['Demand holds steady during the peak hour.'],
  validated: false,
  risks: ['Queues may move to the next junction.'],
  expectedDirection: { metric: 'meanTravelTimeSeconds', direction: 'DECREASE' },
  targets: [RECOMMENDATION_TARGET_DOCUMENT],
};

/** A one-operation PlanningProposal for the PlanningRequestView seed (DC-33 extras set). */
const PLANNING_PROPOSAL_VIEW_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  proposalId: 'prop-001',
  projectId: 'prj-001',
  sourceScenarioVersionId: 'v000001',
  baseNetworkRevisionId: 'net-001',
  goal: 'reduce_travel_time',
  candidates: [PLANNING_PROPOSAL_VIEW_CANDIDATE],
  requiresUserApproval: true,
  locale: 'en-US',
  correlationId: CORRELATION_ID,
  createdAt: ADDED_AT,
};

const AI_USAGE_DOCUMENT: JsonValue = {
  attempts: 1,
  inputTokens: 1200,
  outputTokens: 340,
  agentLatencyMs: 5400,
};

const FAILURE_ENVELOPE_DOCUMENT: JsonValue = {
  code: 'INTERNAL_ERROR',
  message: 'The request failed.',
  correlationId: CORRELATION_ID,
  retryable: false,
  fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
};

// 2d-editor G-03 (DC-36) seeds: the documents the list and create views wrap. Each is the seed
// document of the contract of the same name (above), so a bound reached inside an item stays
// the only defect.
const EDITOR_STUDY_AREA_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  areaId: 'area-001',
  projectId: 'prj-001',
  name: 'Zona Rio study',
  boundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
  bboxWgs84: STUDY_AREA_BBOX,
  boundaryS3Key: 'projects/prj-001/areas/area-001/boundary.geojson',
  status: 'FAILED',
  failure: {
    code: 'NETWORK_PARSE_FAILED',
    reasons: [{ reason: 'netconvert could not parse the extract', ids: ['e1'], count: 1 }],
  },
};
const EDITOR_SCENARIO_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  scenarioId: 'scn-001',
  projectId: 'prj-001',
  areaId: 'area-001',
  networkRevisionId: 'net-001',
  name: 'Zona Rio scenario',
  headVersionId: 'v000001',
  createdBy: USER_SUB,
  createdAt: ADDED_AT,
};
const EDITOR_VERSION_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  versionId: 'v000002',
  scenarioId: 'scn-001',
  projectId: 'prj-001',
  parentVersionId: 'v000001',
  networkRevisionId: 'net-001',
  demandRevisionId: 'demand-001',
  interventionsS3Key: 'projects/prj-001/scenarios/scn-001/versions/v000002/interventions.json',
  interventionsChecksum: `sha256:${'0'.repeat(64)}`,
  operationCount: 1,
  createdBy: { kind: 'USER', userId: USER_SUB },
  createdAt: ADDED_AT,
  status: 'READY',
};
const EDITOR_ZONE_SET_POINTER_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  projectId: 'prj-001',
  areaId: 'area-001',
  zoneSetRevisionId: 'zones-001',
  parentZoneSetRevisionId: 'zones-000',
  networkRevisionId: 'net-001',
  manifestS3Key: 'projects/prj-001/areas/area-001/zone-sets/zones-001/manifest.json',
  manifestChecksum: `sha256:${'0'.repeat(64)}`,
  status: 'READY',
  createdBy: USER_SUB,
  createdAt: ADDED_AT,
};
const EDITOR_ZONE_SET_MANIFEST_DOCUMENT: JsonValue = {
  schemaVersion: '1.0.1',
  zoneSetRevisionId: 'zones-001',
  parentZoneSetRevisionId: null,
  networkRevisionId: 'net-001',
  areaId: 'area-001',
  zoneCount: 2,
  gatewayToleranceMeters: 20,
  artifacts: [
    {
      role: 'zonesGeojson',
      s3Key: 'projects/prj-001/zones/zones-001/zones.geojson',
      checksum: `sha256:${'0'.repeat(64)}`,
      bytes: 2048,
    },
    {
      role: 'zonesTaz',
      s3Key: 'projects/prj-001/zones/zones-001/zones.taz.xml',
      checksum: `sha256:${'1'.repeat(64)}`,
      bytes: 1024,
    },
  ],
  createdBy: USER_SUB,
  createdAt: ADDED_AT,
};
const EDITOR_DEMAND_VIEW_DOCUMENT: JsonValue = {
  demandRevisionId: 'demand-001',
  networkRevisionId: 'net-001',
  zoneSetRevisionId: 'zones-001',
  synthetic: true,
  dataLabel: 'SYNTHETIC_DEMAND',
  createdAt: ADDED_AT,
  // A DEFAULT view reaches the `assumptionsVersion` bound (D-15, DC-43).
  origin: 'DEFAULT',
  assumptionsVersion: 'default-demand-1.0.0',
};
/** Distinct `s3Key` per grown manifest artifact, so RF-28 is not a second defect. */
const editorManifestArrayItem = (
  pointer: string,
  index: number,
  template: JsonValue,
): JsonValue => {
  if (pointer.endsWith('/artifacts')) {
    const base = template as Record<string, JsonValue>;
    const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
    return { ...base, s3Key: `${s3Key}#${String(index)}` };
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
};

/**
 * The three operations of a Helper proposal seed (DC-55): a REVERSE_DIRECTION (`edgeId`), a
 * SET_SIGNAL_PHASE (`durationSeconds`) and an UPSERT_TRANSIT_ROUTE (`name`, `stopIds`,
 * `headwayMinutes`), so the generator reaches every nested operation bound.
 */
const HELPER_PROPOSAL_OPERATIONS: JsonValue = [
  { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
  {
    opId: 'op-002',
    type: 'SET_SIGNAL_PHASE',
    junctionId: 'j1',
    phaseId: 'p1',
    durationSeconds: 30,
  },
  {
    opId: 'op-003',
    type: 'UPSERT_TRANSIT_ROUTE',
    routeId: 'r1',
    name: 'Route 1',
    mode: 'BUS',
    stopIds: ['s1', 's2'],
    headwayMinutes: 10,
  },
];
const HELPER_PROPOSAL_TEXT: Record<string, JsonValue> = {
  rationale: 'Reversing e1 shortens the main corridor.',
  assumptions: ['Demand is synthetic and holds steady during the peak hour.'],
  risks: ['Drivers may need time to adapt to the new direction.'],
  computedChange: [
    { opId: 'op-002', field: 'phaseDurationSeconds', before: 20, after: 30, delta: 10 },
  ],
};
const HELPER_REVIEW_ACTION_DOCUMENT: JsonValue = {
  type: 'reviewScenarioProposal',
  proposalId: 'prop-001',
  candidateId: 'cand-001',
  scenarioId: 'scn-001',
  sourceScenarioVersionId: 'v000001',
  networkRevisionId: 'net-001',
  operations: HELPER_PROPOSAL_OPERATIONS,
  ...HELPER_PROPOSAL_TEXT,
  requiresUserApproval: true,
  validated: true,
  simulated: false,
};
const HELPER_PROPOSE_ACTION_DOCUMENT: JsonValue = {
  type: 'proposeScenarioEdit',
  operations: HELPER_PROPOSAL_OPERATIONS,
  ...HELPER_PROPOSAL_TEXT,
};
/** Grows a Helper proposal list with a distinct `opId`; other lists clone their template. */
const helperProposalArrayItem = (pointer: string, index: number, template: JsonValue): JsonValue => {
  if (pointer.endsWith('/operations')) {
    return { opId: `op-g${String(index)}`, type: 'REVERSE_DIRECTION', edgeId: `eg${String(index)}` };
  }
  if (pointer.endsWith('/assumptions') || pointer.endsWith('/risks')) {
    return `Generated text ${String(index)}.`;
  }
  if (pointer === '/uiActions') {
    return { type: 'highlightTransitRoutes', routeIds: ['bus-01'] };
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
};
export const BOUND_FIXTURE_SEEDS: Readonly<Record<string, readonly BoundFixtureSeed[]>> =
  Object.freeze({
    ErrorEnvelope: [
      {
        document: {
          code: 'VALIDATION_ERROR',
          message: 'The request failed validation.',
          correlationId: CORRELATION_ID,
          retryable: false,
          fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so that padding the bound fixture by
    // repeating the last character keeps the reader pattern matching (the only
    // defect is TOO_LONG, not a format failure).
    ProjectMembership: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          userSub: USER_SUB,
          addedBy: ADDED_BY,
          addedAt: ADDED_AT,
        },
      },
    ],
    AllowlistUser: [
      {
        document: {
          userSub: USER_SUB,
          email: 'user@example.com',
          role: 'simtj-scenario-admin',
          enabled: true,
          userStatus: 'CONFIRMED',
          createdAt: ADDED_AT,
          lastSignInAt: ADDED_AT,
        },
      },
    ],
    CreateAllowlistUserRequest: [
      {
        document: {
          email: 'user@example.com',
          role: 'simtj-scenario-runner',
        },
      },
    ],
    ProjectMemberView: [{ document: { ...MEMBER_VIEW } }],
    ProjectMemberListResponse: [
      {
        document: {
          items: [{ ...MEMBER_VIEW }],
          nextCursor: 'cursor-0',
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding the fixture keeps the
    // reader pattern matching; TOO_LONG is then the only defect.
    Project: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          createdBy: USER_SUB,
          name: 'Zona Rio study',
          createdAt: ADDED_AT,
          deleting: false,
        },
      },
    ],
    CreateProjectRequest: [
      {
        document: {
          name: 'Zona Rio study',
        },
      },
    ],
    // A DELETED record, so the two counts and `expiresAt` are present and the
    // generator reaches MAX_DELETED_COUNT and MAX_EPOCH_SECONDS. `expiresAt`
    // equals projectDeletionExpiresAt(finishedAt), so the seed is a valid record;
    // pushing a numeric field one past its bound fails the base `maximum` check,
    // which suppresses RF-33/RF-34, so the bound is the only defect.
    ProjectDeletionRecord: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          status: 'DELETED',
          requestedBy: USER_SUB,
          startedAt: '2026-01-02T03:00:00.000Z',
          correlationId: CORRELATION_ID,
          finishedAt: '2026-01-02T03:04:05.000Z',
          deletedObjectCount: 10,
          deletedItemCount: 5,
          expiresAt: 1769915045,
        },
      },
    ],
    // A FAILED study area, so `failure` is present and the generator reaches the
    // bounds inside it. The box is well inside the service region (see
    // STUDY_AREA_RING), so growing a coordinate past its bound is the only
    // defect at that position.
    StudyArea: [
      {
        document: {
          schemaVersion: '1.0.1',
          areaId: 'area-001',
          projectId: 'prj-001',
          name: 'Zona Rio study',
          boundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
          bboxWgs84: STUDY_AREA_BBOX,
          boundaryS3Key: 'projects/prj-001/areas/area-001/boundary.geojson',
          status: 'FAILED',
          failure: {
            code: 'NETWORK_PARSE_FAILED',
            reasons: [{ reason: 'netconvert could not parse the extract', ids: ['e1'], count: 1 }],
          },
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding the fixture keeps the
    // reader pattern matching. `artifacts` holds one entry so the generator
    // reaches `s3Key` and the array bound; `arrayItem` gives each grown entry a
    // distinct `s3Key`, so RF-28 (unique keys) is not a second defect when the
    // array is pushed past MAX_ARTIFACTS.
    NetworkRevisionManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          projectId: 'prj-001',
          areaId: 'area-001',
          source: {
            provider: 'Geofabrik',
            extractDate: '2026-01-02',
            license: 'ODbL-1.0',
            attribution: 'OpenStreetMap contributors',
          },
          extractionOptions: {
            highwayTypes: ['primary'],
            includeTransit: true,
          },
          bufferMeters: 300,
          projection: '+proj=utm +zone=11 +datum=WGS84',
          netconvertVersion: '1.20.0',
          edgeCount: 10,
          junctionCount: 8,
          bboxWgs84: STUDY_AREA_BBOX,
          idMappingS3Key: 'projects/prj-001/areas/area-001/revisions/net-001/id-mapping.json',
          idMappingChecksum: `sha256:${'0'.repeat(64)}`,
          quality: {
            vehicleComponents: 1,
            deadEndShare: 0.012,
            nameCoverageAll: 0.9,
            nameCoverageStudy: 1,
            serviceEdgeShare: 0,
            extentRatio: 1.06,
            edges: 10,
            lengthKm: 12.5,
          },
          artifacts: [
            {
              role: 'boundary',
              s3Key: 'projects/prj-001/areas/area-001/revisions/net-001/boundary.geojson',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 1024,
            },
          ],
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // schemaVersion ends in a non-zero digit; each ID list and the signalized
    // junction list hold one item so the generator reaches every list bound and
    // the SumoId item bounds.
    NetworkIdIndex: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          edgeIds: ['e1'],
          junctionIds: ['j1'],
          signalizedJunctionIds: [{ junctionId: 'j1', phaseIds: ['p1'] }],
          transitStopIds: ['s1'],
          transitRouteIds: ['r1'],
        },
      },
    ],
    // A SURROUNDING zone, so `gatewayEdgeIds` is non-empty and the generator can
    // reach MAX_EDGES_PER_ZONE there; the source/sink lists are a subset of the
    // gateways (RF-16). The generator grows the first MAX_EDGES_PER_ZONE field
    // in document order, `gatewayEdgeIds`; `zoneEdgeArrayItem` gives each grown
    // edge a distinct ID, so RF-16 uniqueness is not a second defect and the
    // subset relation still holds. The polygon has one closed ring, so growing
    // its ring or ring count stays a valid Polygon and only the bound fails.
    // `zoneId` is the first SumoId in document order.
    Zone: [{ document: ZONE_SEED_DOCUMENT, arrayItem: zoneEdgeArrayItem }],
    ZoneInput: [{ document: ZONE_INPUT_SEED_DOCUMENT, arrayItem: zoneEdgeArrayItem }],
    // A FeatureCollection of one ZoneInput feature. MAX_ZONES grows
    // `/zones/features`; `zoneSetArrayItem` gives each grown feature a distinct
    // `zoneId` and `name` so RF-17 is not a second defect. MAX_EDGES_PER_ZONE
    // grows the first feature's `gatewayEdgeIds`.
    CreateZoneSetRequest: [
      {
        document: {
          zones: { type: 'FeatureCollection', features: [ZONE_INPUT_SEED_DOCUMENT] },
          parentZoneSetRevisionId: null,
        },
        arrayItem: zoneSetArrayItem,
      },
    ],
    // The `zones.geojson` document. MAX_ZONES grows `/features`, which
    // FIELD_CODE_RULES maps to TOO_MANY_ZONES at `/features` (24.11);
    // `zoneSetArrayItem` keeps `zoneId` and `name` distinct so the bound is the
    // only defect.
    ZoneSet: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          networkRevisionId: 'net-001',
          type: 'FeatureCollection',
          features: [ZONE_SEED_DOCUMENT],
        },
        arrayItem: zoneSetArrayItem,
      },
    ],
    // schemaVersion ends in a non-zero digit. `artifacts` holds the two required
    // roles so RF-18 passes and the generator reaches `s3Key` and the array
    // bound; `arrayItem` gives each grown artifact a distinct `s3Key` so RF-28
    // is not a second defect past MAX_ARTIFACTS. `zoneCount` is in 1..MAX_ZONES.
    ZoneSetManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          parentZoneSetRevisionId: null,
          networkRevisionId: 'net-001',
          areaId: 'area-001',
          zoneCount: 2,
          gatewayToleranceMeters: 20,
          artifacts: [
            {
              role: 'zonesGeojson',
              s3Key: 'projects/prj-001/zones/zones-001/zones.geojson',
              checksum: `sha256:${'0'.repeat(64)}`,
              bytes: 2048,
            },
            {
              role: 'zonesTaz',
              s3Key: 'projects/prj-001/zones/zones-001/zones.taz.xml',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 1024,
            },
          ],
          createdBy: USER_SUB,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // Demand inputs (Requirement 24). `TrafficInput` and `OdCell` carry only
    // SumoId and integer bounds.
    TrafficInput: [
      {
        document: { edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' },
      },
    ],
    OdCell: [
      {
        document: {
          originZoneId: 'zone-centro',
          destinationZoneId: 'zone-otay',
          vehicleClass: 'passenger',
          vehiclesPerHour: 100,
        },
      },
    ],
    // A standalone OdMatrix (a root array) of one cell, so the generator reaches
    // the SumoId/integer bounds of the item and the MAX_OD_CELLS array bound.
    // Growing the array gives each appended cell a distinct originZoneId so the
    // OD_Key stays unique (RF-19 is not a second defect).
    OdMatrix: [
      {
        document: [
          {
            originZoneId: 'zone-centro',
            destinationZoneId: 'zone-otay',
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
        ],
        arrayItem: (_pointer, index, template) => {
          const cell = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
          cell['originZoneId'] = `zone-${String(index)}`;
          return cell;
        },
        // The MAX_OD_CELLS fixture is large and committed as a recipe; a recipe
        // uses a growth rule, not `arrayItem`. `distinct-ids` keeps each cell's
        // originZoneId unique so RF-19 is not a second defect.
        growth: {
          '': { rule: 'distinct-ids', params: { idPointer: '/originZoneId', prefix: 'zone-' } },
        },
      },
    ],
    // A TimeProfile. The window end is below MAX_SIM_TIME_SECONDS with room so
    // growing any of startSeconds/endSeconds/sliceSeconds past the bound leaves
    // RF-21 (end > start) satisfied, and the base max failure on that one field
    // suppresses the object refinement anyway. `sliceShares` holds one share so
    // the MAX_TIME_SLICES array bound and the MAX_SLICE_SHARE item bound are
    // both reached.
    TimeProfile: [
      {
        document: {
          timeWindow: { startSeconds: 0, endSeconds: 3600 },
          sliceSeconds: 900,
          sliceShares: [1],
        },
      },
    ],
    // The Demand_Draft. `trafficInputs` and `odMatrix` hold one item so every
    // nested bound is reached; `timeProfile` is present so its bounds are
    // reached too. Grown traffic inputs get a distinct edgeId (RF-20) and grown
    // OD cells a distinct originZoneId (RF-19), so neither uniqueness rule is a
    // second defect.
    CreateDemandBuildRequest: [
      {
        document: {
          zoneSetRevisionId: 'zones-001',
          trafficInputs: [{ edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' }],
          odMatrix: [
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ],
          timeProfile: {
            timeWindow: { startSeconds: 0, endSeconds: 3600 },
            sliceSeconds: 900,
            sliceShares: [1],
          },
          seed: 42,
        },
        arrayItem: demandDraftArrayItem,
        // Large MAX_OD_CELLS fixture committed as a recipe uses distinct-ids on
        // odMatrix so RF-19 is not a second defect; the traffic-input list is
        // small enough to stay a document (arrayItem suffices).
        growth: {
          '/odMatrix': {
            rule: 'distinct-ids',
            params: { idPointer: '/originZoneId', prefix: 'zone-' },
          },
        },
      },
    ],
    // The stored Demand_Request (inputs.json, DC-9). Same draft fields plus the
    // server-set projectId/networkRevisionId and schemaVersion ending in a
    // non-zero digit so padding keeps the reader pattern matching.
    DemandRequest: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          trafficInputs: [{ edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' }],
          odMatrix: [
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ],
          timeProfile: {
            timeWindow: { startSeconds: 0, endSeconds: 3600 },
            sliceSeconds: 900,
            sliceShares: [1],
          },
          seed: 42,
          projectId: 'prj-001',
          networkRevisionId: 'net-001',
          correlationId: CORRELATION_ID,
        },
        arrayItem: demandDraftArrayItem,
        growth: {
          '/odMatrix': {
            rule: 'distinct-ids',
            params: { idPointer: '/originZoneId', prefix: 'zone-' },
          },
        },
      },
    ],
    // The stored od-inputs.json (X-01): the draft's OD content and the applied
    // Time_Profile, same growth rules as `DemandRequest`. schemaVersion ends in a
    // non-zero digit so padding keeps the reader pattern matching.
    DemandOdInputs: [
      {
        document: {
          schemaVersion: '1.0.1',
          trafficInputs: [{ edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' }],
          odMatrix: [
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ],
          timeProfile: {
            timeWindow: { startSeconds: 0, endSeconds: 3600 },
            sliceSeconds: 900,
            sliceShares: [1],
          },
        },
        arrayItem: demandDraftArrayItem,
        growth: {
          '/odMatrix': {
            rule: 'distinct-ids',
            params: { idPointer: '/originZoneId', prefix: 'zone-' },
          },
        },
      },
    ],
    // A READY DemandPointer (manifest key and checksum present, no failure).
    DemandPointer: [
      {
        document: {
          schemaVersion: '1.0.1',
          demandRevisionId: 'demand-001',
          projectId: 'prj-001',
          networkRevisionId: 'net-001',
          zoneSetRevisionId: 'zones-001',
          demandBuildId: 'dbuild-001',
          inputFingerprint: `sha256:${'a'.repeat(64)}`,
          status: 'READY',
          synthetic: true,
          dataLabel: 'SYNTHETIC_DEMAND',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          manifestS3Key: 'projects/prj-001/demand/demand-001/manifest.json',
          manifestChecksum: `sha256:${'b'.repeat(64)}`,
        },
      },
    ],
    PerClassCounts: [
      {
        document: {
          passenger: 10,
          taxi: 10,
          motorcycle: 10,
          delivery: 10,
          truck: 10,
          trailer: 10,
          coach: 10,
          bicycle: 10,
        },
      },
    ],
    DemandSwitch: [
      {
        document: {
          fromDemandRevisionId: 'demand-001',
          toDemandRevisionId: 'demand-002',
          selectedBy: USER_SUB,
          selectedAt: ADDED_AT,
        },
      },
    ],
    DemandSwitchRequest: [
      {
        document: { expectedHeadVersionId: 'v000001', demandRevisionId: 'demand-002' },
      },
    ],
    // A FAILED DemandBuild, so `failure` is present and the generator reaches the
    // bounds inside it (message, details.totalTrips/byVehicleClass, details.tool);
    // no `demandRevisionId`, so RF-22 passes. The code is non-retryable and
    // `retryable` matches the table (RF-15). Growing any one bounded field fires
    // the base max/length failure, which suppresses the object refinement, so the
    // bound stays the only defect. schemaVersion ends in a non-zero digit so
    // padding keeps the reader pattern matching.
    DemandBuild: [
      {
        document: {
          schemaVersion: '1.0.1',
          demandBuildId: 'dbuild-001',
          projectId: 'prj-001',
          zoneSetRevisionId: 'zones-001',
          networkRevisionId: 'net-001',
          inputsS3Key: 'projects/prj-001/demand-builds/dbuild-001/inputs.json',
          status: 'FAILED',
          synthetic: true,
          dataLabel: 'SYNTHETIC_DEMAND',
          createdBy: USER_SUB,
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          failure: {
            code: 'DEMAND_TOOL_FAILED',
            message: 'The demand build tool failed.',
            retryable: false,
            details: {
              totalTrips: 100,
              byVehicleClass: {
                passenger: 10,
                taxi: 10,
                motorcycle: 10,
                delivery: 10,
                truck: 10,
                trailer: 10,
                coach: 10,
                bicycle: 10,
              },
              tool: 'duarouter',
            },
          },
        },
      },
    ],
    // A balanced DemandRevisionManifest (RF-25): each per-class block is
    // requested=1, routed=1, unroutable=0; the totals are the sum over the eight
    // classes (8, 8, 0); tripCount equals routedTrips (8);
    // assumptions.zoneSetRevisionId equals the manifest zoneSetRevisionId; and
    // the four artifact roles are each present once with distinct S3 keys.
    // Growing any one bounded field fires the base failure, which suppresses the
    // object refinement, so the bound is the only defect. schemaVersion ends in a
    // non-zero digit. unroutableTripIds holds one ID so the MAX_UNROUTABLE_TRIP_IDS
    // array bound and the SumoId item bound are reached.
    DemandRevisionManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          demandRevisionId: 'demand-001',
          networkRevisionId: 'net-001',
          zoneSetRevisionId: 'zones-001',
          generator: { name: 'od2trips+duarouter', version: '1.20.0' },
          seed: 42,
          timeWindow: { startSeconds: 0, endSeconds: 3600 },
          tripCount: 8,
          assumptions: {
            method: 'ZONES_OD2TRIPS_DUAROUTER',
            zoneSetRevisionId: 'zones-001',
            odTotalsByVehicleClass: {
              passenger: 1,
              taxi: 1,
              motorcycle: 1,
              delivery: 1,
              truck: 1,
              trailer: 1,
              coach: 1,
              bicycle: 1,
            },
            vTypeDefaultsVersion: '1.0.0',
            timeProfile: {
              timeWindow: { startSeconds: 0, endSeconds: 3600 },
              sliceSeconds: 900,
              sliceShares: [1],
            },
            sumoVersion: '1.20.0',
            // D-15, DC-43: a DEFAULT manifest reaches the bounds inside `defaultProfile`.
            defaultProfile: {
              ratePerLaneVehiclesPerHour: {
                primary: 400,
                secondary: 300,
                tertiary: 200,
                other: 100,
              },
              gatewayEdgeCapVehiclesPerHour: 1200,
              vehicleClassSplit: { passenger: 0.92, truck: 0.08 },
              throughTrafficShare: 0.3,
              intrazonalShare: 0.15,
              tripBudget: 5000,
              gatewayEdgeCount: 1,
              excludedGatewayEdges: 0,
              budgetScale: 1,
              gatewayCapacities: [{ edgeId: 'edge-0', capacityVehiclesPerHour: 400 }],
            },
          },
          origin: 'DEFAULT',
          assumptionsVersion: 'default-demand-1.0.0',
          routability: {
            requestedTrips: 8,
            routedTrips: 8,
            unroutableTrips: 0,
            byVehicleClass: {
              passenger: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              taxi: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              motorcycle: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              delivery: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              truck: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              trailer: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              coach: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              bicycle: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
            },
            unroutableTripIds: ['trip-0'],
          },
          dataLabel: 'SYNTHETIC_DEMAND',
          provenance: {
            correlationId: CORRELATION_ID,
            inputFingerprint: `sha256:${'0'.repeat(64)}`,
          },
          synthetic: true,
          artifacts: [
            {
              role: 'odInputs',
              s3Key: 'projects/prj-001/demand/demand-001/od-inputs.json',
              checksum: `sha256:${'0'.repeat(64)}`,
              bytes: 1024,
            },
            {
              role: 'vtypes',
              s3Key: 'projects/prj-001/demand/demand-001/vtypes.add.xml',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 512,
            },
            {
              role: 'trips',
              s3Key: 'projects/prj-001/demand/demand-001/trips.trips.xml',
              checksum: `sha256:${'2'.repeat(64)}`,
              bytes: 2048,
            },
            {
              role: 'routes',
              s3Key: 'projects/prj-001/demand/demand-001/routes.rou.xml',
              checksum: `sha256:${'3'.repeat(64)}`,
              bytes: 4096,
            },
          ],
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A PatchSet with one operation of each kind that carries a bound, so the
    // generator reaches every nested bound: a REVERSE_DIRECTION (its `edgeId` is
    // the first SumoId in document order, reached for MAX_SUMO_ID_LENGTH), a
    // SET_SIGNAL_PHASE (`durationSeconds` for MAX_SIGNAL_PHASE_SECONDS), and an
    // UPSERT_TRANSIT_ROUTE (`name` for MAX_NAME_LENGTH, `stopIds` for
    // MAX_STOPS_PER_ROUTE, `headwayMinutes` for MAX_HEADWAY_MINUTES). The three
    // operations have distinct `opId` (RF-01) and distinct Operation_Target_Keys
    // (RF-02), so neither patch-set refinement is a second defect. Growing any
    // one bounded field fires the base max/length failure; the object
    // refinements see an out-of-range field and stay silent, so the bound is the
    // only defect. schemaVersion ends in a non-zero digit so padding keeps the
    // reader pattern matching. MAX_OPERATIONS_PER_PATCH_SET grows `/operations`;
    // `arrayItem` gives each appended operation a distinct `opId` and `edgeId`
    // (hence a distinct target key), so RF-01 and RF-02 are not second defects.
    PatchSet: [
      {
        document: {
          schemaVersion: '1.0.1',
          baseNetworkRevisionId: 'net-001',
          operations: [
            { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
            {
              opId: 'op-002',
              type: 'SET_SIGNAL_PHASE',
              junctionId: 'j1',
              phaseId: 'p1',
              durationSeconds: 30,
            },
            {
              opId: 'op-003',
              type: 'UPSERT_TRANSIT_ROUTE',
              routeId: 'r1',
              name: 'Route 1',
              mode: 'BUS',
              stopIds: ['s1', 's2'],
              headwayMinutes: 10,
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A Scenario: schemaVersion ends in a non-zero digit so padding keeps the
    // reader pattern matching, and `name` reaches MAX_NAME_LENGTH.
    Scenario: [
      {
        document: {
          schemaVersion: '1.0.1',
          scenarioId: 'scn-001',
          projectId: 'prj-001',
          areaId: 'area-001',
          networkRevisionId: 'net-001',
          name: 'Zona Rio scenario',
          headVersionId: 'v000003',
          createdBy: USER_SUB,
          createdAt: ADDED_AT,
        },
      },
    ],
    // A later ScenarioVersion (versionId v000002, parent v000001, so RF-04 holds)
    // created by a USER, with no demandSwitch (RF-24 vacuous). schemaVersion ends
    // in a non-zero digit. `interventionsS3Key` reaches MAX_S3_KEY_LENGTH and
    // `operationCount` MAX_OPERATIONS_PER_PATCH_SET. Growing any one bounded field
    // fires the base failure, which suppresses the object refinement, so the
    // bound stays the only defect.
    ScenarioVersion: [
      {
        document: {
          schemaVersion: '1.0.1',
          versionId: 'v000002',
          scenarioId: 'scn-001',
          projectId: 'prj-001',
          parentVersionId: 'v000001',
          networkRevisionId: 'net-001',
          demandRevisionId: 'demand-001',
          interventionsS3Key:
            'projects/prj-001/scenarios/scn-001/versions/v000002/interventions.json',
          interventionsChecksum: `sha256:${'0'.repeat(64)}`,
          operationCount: 1,
          createdBy: { kind: 'USER', userId: USER_SUB },
          createdAt: ADDED_AT,
          status: 'READY',
        },
      },
    ],
    // A CreateScenarioVersionRequest. Its only bounds are inside the nested
    // patchSet; the one REVERSE_DIRECTION operation reaches the nested SumoId
    // bound, and `/patchSet/operations` reaches MAX_OPERATIONS_PER_PATCH_SET.
    // Grown operations get a distinct opId and edgeId (RF-01, RF-02 not second
    // defects).
    CreateScenarioVersionRequest: [
      {
        document: {
          parentVersionId: 'v000001',
          expectedHeadVersionId: 'v000001',
          demandRevisionId: 'demand-001',
          patchSet: {
            schemaVersion: '1.0.1',
            baseNetworkRevisionId: 'net-001',
            operations: [
              { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
              {
                opId: 'op-002',
                type: 'SET_SIGNAL_PHASE',
                junctionId: 'j1',
                phaseId: 'p1',
                durationSeconds: 30,
              },
              {
                opId: 'op-003',
                type: 'UPSERT_TRANSIT_ROUTE',
                routeId: 'r1',
                name: 'Route 1',
                mode: 'BUS',
                stopIds: ['s1', 's2'],
                headwayMinutes: 10,
              },
            ],
          },
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/patchSet/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // --- Run, results, events, trajectories (Requirements 10, 11, 12) ------
    // A FAILED Run, so `failure` is present (RF-07) and its `message` bound is
    // reached. The optional `executionArn`, `ecsTaskArn`, `resultManifestS3Key`
    // and `runFingerprint` are present too — RF-07 forbids none of them on a
    // FAILED run — so the generator reaches MAX_ARN_LENGTH and MAX_S3_KEY_LENGTH.
    // Growing any one bounded field fires the base max/length failure, which
    // suppresses the object refinement, so the bound is the only defect.
    // schemaVersion ends in a non-zero digit so padding keeps the reader pattern
    // matching.
    Run: [
      {
        document: RUN_SEED_DOCUMENT,
      },
    ],
    // A CreateRunRequest with both optional fields present so seed/duration
    // bounds are reachable; its only string bounds are the IDs.
    CreateRunRequest: [
      {
        document: {
          projectId: 'prj-001',
          scenarioId: 'scn-001',
          scenarioVersionId: 'v000002',
          seed: 42,
          durationSeconds: 600,
          telemetry: true,
        },
      },
    ],
    // A SUCCEEDED ResultManifest (RF-08): `metricsKey` present, one trajectory
    // key, and an `artifactChecksums` entry for the metrics key and the
    // trajectory key; `labels` holds both data labels. Growing any one bounded
    // field fires the base max/length failure, which suppresses the object
    // refinement, so the bound stays the only defect. `trajectoryKeys` holds one
    // key so the MAX_TRAJECTORY_KEYS array bound and the S3-key item bound are
    // reached. The large MAX_TRAJECTORY_KEYS fixture is a recipe: the base
    // `maxItems` on the grown `trajectoryKeys` array is the single defect, so the
    // RF-08 refinement (which would otherwise flag the unchecksummed keys) is
    // skipped. `distinct-ids` keeps the keys unique.
    // A CANCELLED ResultManifest. For a non-SUCCEEDED status RF-08 checks only
    // the data labels and trajectory-key uniqueness, not the metrics/trajectory/
    // checksum coupling, so growing `metricsKey` or `trajectoryKeys` past a bound
    // leaves the base max/length failure as the only defect. The seed still
    // carries `metricsKey`, one `trajectoryKeys` entry and matching
    // `artifactChecksums`, so the generator reaches MAX_S3_KEY_LENGTH,
    // MAX_TRAJECTORY_KEYS and MAX_DATA_LABELS. `labels` holds both data labels so
    // the label check passes. schemaVersion ends in a non-zero digit.
    ResultManifest: [
      {
        document: RESULT_MANIFEST_SEED_DOCUMENT,
        arrayItem: (pointer, index, template) => {
          if (pointer === '/trajectoryKeys') {
            return `projects/prj-001/runs/run-001/trajectory-${String(index)}.json`;
          }
          if (pointer === '/artifactChecksums') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
        // The large MAX_TRAJECTORY_KEYS fixture is committed as a recipe grown
        // with distinct-ids so the keys stay unique (no DUPLICATE second defect);
        // the base maxItems is the single defect.
        growth: {
          '/trajectoryKeys': {
            rule: 'distinct-ids',
            params: { idPointer: '', prefix: 'projects/prj-001/runs/run-001/trajectory-' },
          },
        },
      },
      // Second seed: carries `trajectoryChunks` so the chunk time and index bounds are reached.
      { document: RESULT_MANIFEST_CHUNKS_SEED_DOCUMENT },
      // Third seed: carries the signal fields so their bounds are reached (DC-44). The keys
      // stay distinct so the bound is the only defect.
      {
        document: RESULT_MANIFEST_SIGNALS_SEED_DOCUMENT,
        arrayItem: (pointer, index, template) => {
          if (pointer === '/signalStateKeys') {
            return `projects/prj-001/runs/run-001/outputs/signal-states-${String(index + 1).padStart(4, '0')}.json.gz`;
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // simulation-lifecycle documents (gaps X-01, A-03, A-13; DC-30). schemaVersion ends in a
    // non-zero digit so padding keeps the reader pattern.
    RunInputManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          projectId: 'prj-001',
          scenarioId: 'scn-001',
          scenarioVersionId: 'v000002',
          networkRevisionId: 'net-001',
          demandRevisionId: 'demand-001',
          interventionsChecksum: `sha256:${'0'.repeat(64)}`,
          seed: 42,
          durationSeconds: 600,
          maxRuntimeSeconds: 3_000,
          maxUnroutableFraction: '0.05',
          telemetry: false,
          outputPrefix: 'projects/prj-001/runs/run-001/outputs/',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          artifacts: [
            'network',
            'networkManifest',
            'roads',
            'patchSet',
            'demandManifest',
            'vtypes',
            'routes',
          ].map((role, index) => ({
            role,
            s3Key: `projects/prj-001/inputs/${role}`,
            checksum: `sha256:${String(index).repeat(64)}`,
          })),
        },
        // The 32-item MAX_ARTIFACTS fixture keeps every S3 key distinct so the bound is the
        // only defect (RF-28 would otherwise add a DUPLICATE).
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            return { ...base, s3Key: `projects/prj-001/inputs/extra-${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    CandidateIdMap: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          networkRevisionId: 'net-001',
          scenarioVersionId: 'v000002',
          changes: [{ kind: 'EDGE', id: 'edge-1', change: 'REVERSED', opIds: ['op-1'] }],
        },
      },
    ],
    UnroutableTrips: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          unroutableTripIds: ['trip-1'],
        },
      },
    ],
    RunnerFailureReport: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          exitCode: 3,
          category: 'VALIDATION_FAILED',
          code: 'VALIDATION_ERROR',
          detailCode: 'UNKNOWN_REFERENCE',
          message: 'An operation names an edge that does not exist.',
          opId: 'op-1',
          routeId: 'route-1',
          ids: ['edge-1'],
          counts: { requestedTrips: 3, routedTrips: 2, unroutableTrips: 1 },
        },
      },
    ],
    RunResultsView: [
      {
        document: {
          run: RUN_SEED_DOCUMENT,
          manifest: RESULT_MANIFEST_SEED_DOCUMENT,
          urls: [
            {
              s3Key: 'projects/prj-001/runs/run-001/outputs/metrics.json',
              url: 'https://example.test/metrics',
              expiresAt: ADDED_AT,
            },
          ],
        },
        // Mirrors the ResultManifest seed, one level down: distinct keys, so the bound is the
        // only defect.
        arrayItem: (pointer, index, template) => {
          if (pointer === '/manifest/trajectoryKeys') {
            return `projects/prj-001/runs/run-001/trajectory-${String(index)}.json`;
          }
          if (pointer === '/manifest/artifactChecksums') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
        growth: {
          '/manifest/trajectoryKeys': {
            rule: 'distinct-ids',
            params: { idPointer: '', prefix: 'projects/prj-001/runs/run-001/trajectory-' },
          },
        },
      },
      {
        document: {
          run: RUN_SEED_DOCUMENT,
          manifest: RESULT_MANIFEST_CHUNKS_SEED_DOCUMENT,
          urls: [
            {
              s3Key: 'projects/prj-001/runs/run-001/outputs/metrics.json',
              url: 'https://example.test/metrics',
              expiresAt: ADDED_AT,
            },
          ],
        },
      },
      // The signal fields, one level down (DC-44).
      {
        document: {
          run: RUN_SEED_DOCUMENT,
          manifest: RESULT_MANIFEST_SIGNALS_SEED_DOCUMENT,
          urls: [
            {
              s3Key: 'projects/prj-001/runs/run-001/outputs/metrics.json',
              url: 'https://example.test/metrics',
              expiresAt: ADDED_AT,
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/manifest/signalStateKeys') {
            return `projects/prj-001/runs/run-001/outputs/signal-states-${String(index + 1).padStart(4, '0')}.json.gz`;
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    RunMetrics: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          meanTravelTimeSeconds: 120.5,
          meanWaitingTimeSeconds: 30.25,
          totalDelaySeconds: 500,
          throughputVehicles: 1000,
          meanStopCount: 2.5,
        },
      },
    ],
    // A `run.warning` RunEvent, so the generator reaches the `code` and `message`
    // bounds of that member and the common envelope bounds. The bound schema walk
    // collects each `x-simtj-bound` once across the union, so one member seed
    // suffices. schemaVersion ends in a non-zero digit.
    RunEvent: [
      // run.warning: covers the `code` and `message` bounds of that member.
      {
        document: {
          schemaVersion: '1.0.1',
          eventId: 'ev-001',
          runId: 'run-001',
          sequence: 1,
          type: 'run.warning',
          occurredAt: ADDED_AT,
          correlationId: CORRELATION_ID,
          code: 'SLOW_STEP',
          message: 'The step was slow.',
        },
      },
      // run.progress: covers MAX_PROGRESS_PERCENT and the optional simTimeSeconds
      // (MAX_SIM_TIME_SECONDS).
      {
        document: {
          schemaVersion: '1.0.1',
          eventId: 'ev-002',
          runId: 'run-001',
          sequence: 2,
          type: 'run.progress',
          occurredAt: ADDED_AT,
          correlationId: CORRELATION_ID,
          status: 'RUNNING',
          progressPercent: 50,
          simTimeSeconds: 120,
        },
      },
      // run.completed (SUCCEEDED): covers MAX_S3_KEY_LENGTH on resultManifestS3Key.
      {
        document: {
          schemaVersion: '1.0.1',
          eventId: 'ev-003',
          runId: 'run-001',
          sequence: 3,
          type: 'run.completed',
          occurredAt: ADDED_AT,
          correlationId: CORRELATION_ID,
          status: 'SUCCEEDED',
          resultManifestS3Key: 'projects/prj-001/runs/run-001/result-manifest.json',
        },
      },
      // run.telemetry: one vehicle so the telemetry SumoId, speed, heading and
      // position bounds and MAX_TELEMETRY_VEHICLES_PER_PART are reached. Grown vehicles get
      // a distinct vehicleId so no duplicate is a second defect.
      {
        document: {
          schemaVersion: '1.0.1',
          eventId: 'ev-004',
          runId: 'run-001',
          sequence: 4,
          type: 'run.telemetry',
          occurredAt: ADDED_AT,
          correlationId: CORRELATION_ID,
          sample: {
            simTimeSeconds: 120,
            part: 1,
            partCount: 1,
            vehicles: [
              {
                vehicleId: 'veh1',
                position: [-117.0, 32.5],
                speedMps: 12.5,
                headingDeg: 90,
                vehicleType: 'passenger',
              },
            ],
          },
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/sample/vehicles') {
            const base = template as Record<string, JsonValue>;
            return { ...base, vehicleId: `veh${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A TelemetrySample: `vehicles` holds one vehicle so the SumoId and numeric
    // item bounds and the MAX_TELEMETRY_VEHICLES_PER_PART array bound are reached; grown
    // vehicles get a distinct vehicleId.
    TelemetrySample: [
      {
        document: {
          simTimeSeconds: 120,
          part: 1,
          partCount: 1,
          vehicles: [
            {
              vehicleId: 'veh1',
              position: [-117.0, 32.5],
              speedMps: 12.5,
              headingDeg: 90,
              vehicleType: 'passenger',
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/vehicles') {
            const base = template as Record<string, JsonValue>;
            return { ...base, vehicleId: `veh${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A TrajectoryChunk. The window is [0, 3600]. One vehicle holds one frame so
    // the per-frame numeric bounds and the MAX_FRAMES_PER_TRAJECTORY_CHUNK frames
    // bound are reached, and the vehicle list reaches
    // MAX_VEHICLES_PER_TRAJECTORY_CHUNK. The large frames fixture is committed as
    // a recipe grown with `append-frames` at a 0.001s step, so 200,001
    // strictly-increasing frames stay within the window (RF-10 holds; the base
    // maxItems on the frames array is the single defect). The large vehicles
    // fixture grows with `distinct-ids` on `/vehicleId` so RF-10 uniqueness is
    // not a second defect.
    TrajectoryChunk: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          chunkIndex: 1,
          startSimTimeSeconds: 0,
          endSimTimeSeconds: 3600,
          sampleIntervalSeconds: 1,
          vehicles: [
            {
              vehicleId: 'veh1',
              vehicleType: 'passenger',
              frames: [[0, -117.0, 32.5, 12.5, 90]],
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/vehicles') {
            const base = template as Record<string, JsonValue>;
            return { ...base, vehicleId: `veh${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
        growth: {
          '/vehicles': {
            rule: 'distinct-ids',
            params: { idPointer: '/vehicleId', prefix: 'veh' },
          },
          '/vehicles/0/frames': {
            rule: 'append-frames',
            params: { stepSeconds: 0.001 },
          },
        },
      },
    ],
    // --- Comparison (Requirements 5, 13) -----------------------------------
    // A comparable STREET_CHANGE ComparisonResult with one candidate. The one
    // delta, one disclosure, one limitation, two provenance entries and the two
    // data labels let the generator reach every nested bound and the array
    // bounds (MAX_COMPARISON_RUNS, MAX_DELTAS, MAX_DISCLOSURES,
    // MAX_COMPARISON_LIMITATIONS, MAX_COMPARISON_PARTICIPANTS, MAX_DATA_LABELS).
    // No demandTotals, because RF-31 forbids it on a STREET_CHANGE. Growing any
    // one bounded field fires the base max/length failure, which suppresses the
    // object refinement, so the bound is the only defect. schemaVersion ends in a
    // non-zero digit so padding keeps the reader pattern matching. Grown
    // comparisonRunIds / provenance / deltas entries get distinct run IDs so no
    // refinement is a second defect.
    ComparisonResult: [
      {
        document: {
          schemaVersion: '1.0.1',
          comparisonId: 'cmp-001',
          projectId: 'prj-001',
          comparisonKind: 'STREET_CHANGE',
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          comparable: true,
          mismatches: [],
          deltas: [
            {
              candidateRunId: 'run-cand0',
              metric: 'meanTravelTimeSeconds',
              unit: 'seconds',
              baseline: 100,
              candidate: 90,
              delta: -10,
              deltaPercent: -10,
              betterDirection: 'LOWER',
              outcome: 'IMPROVED',
            },
          ],
          disclosures: [{ code: 'SAME_SCENARIO_VERSION', runId: 'run-cand0' }],
          limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
          provenance: [
            {
              runId: 'run-base',
              role: 'BASELINE',
              scenarioId: 'scn-001',
              scenarioVersionId: 'v000001',
              resultManifestS3Key: 'projects/prj-001/runs/run-base/result-manifest.json',
              metricsKey: 'projects/prj-001/runs/run-base/metrics.json',
              metricsChecksum: `sha256:${'0'.repeat(64)}`,
              runFingerprint: `sha256:${'1'.repeat(64)}`,
              networkRevisionId: 'net-001',
              demandRevisionId: 'demand-001',
              seed: 42,
              durationSeconds: 600,
              sumoVersion: '1.20.0',
            },
            {
              runId: 'run-cand0',
              role: 'CANDIDATE',
              scenarioId: 'scn-001',
              scenarioVersionId: 'v000002',
              resultManifestS3Key: 'projects/prj-001/runs/run-cand0/result-manifest.json',
              metricsKey: 'projects/prj-001/runs/run-cand0/metrics.json',
              metricsChecksum: `sha256:${'2'.repeat(64)}`,
              runFingerprint: `sha256:${'3'.repeat(64)}`,
              networkRevisionId: 'net-001',
              demandRevisionId: 'demand-001',
              seed: 42,
              durationSeconds: 600,
              sumoVersion: '1.20.0',
            },
          ],
          labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/comparisonRunIds') return `run-g${String(index)}`;
          if (pointer === '/deltas') {
            const base = template as Record<string, JsonValue>;
            return { ...base, candidateRunId: `run-g${String(index)}` };
          }
          if (pointer === '/provenance') {
            const base = template as Record<string, JsonValue>;
            return { ...base, runId: `run-g${String(index)}`, role: 'CANDIDATE' };
          }
          if (pointer === '/disclosures') {
            const base = template as Record<string, JsonValue>;
            return { ...base, runId: `run-g${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
      // An incomparable DEMAND ComparisonResult, so the generator reaches the
      // bounds the comparable seed cannot: MAX_MISMATCHES on `mismatches`,
      // MAX_SUMO_ID_LENGTH on the string mismatch values (a `sumoVersion`
      // mismatch), MAX_TRIP_COUNT on the `UNROUTABLE_TRIPS_DIFFER` routability
      // counts, and MAX_COMPARISON_PARTICIPANTS on `demandTotals`. An incomparable
      // result has no deltas (RF-05) and at least one mismatch; `demandTotals`
      // holds one entry per provenance run (RF-31). Grown entries keep run IDs
      // distinct so no refinement is a second defect.
      {
        document: {
          schemaVersion: '1.0.1',
          comparisonId: 'cmp-002',
          projectId: 'prj-001',
          comparisonKind: 'DEMAND',
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          comparable: false,
          mismatches: [
            {
              runId: 'run-cand0',
              field: 'sumoVersion',
              baselineValue: '1.20.0',
              candidateValue: '1.21.0',
            },
          ],
          deltas: [],
          disclosures: [
            {
              code: 'UNROUTABLE_TRIPS_DIFFER',
              runId: 'run-cand0',
              baseline: { requestedTrips: 100, routedTrips: 95, unroutableTrips: 5 },
              candidate: { requestedTrips: 100, routedTrips: 90, unroutableTrips: 10 },
            },
          ],
          limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
          provenance: [
            {
              runId: 'run-base',
              role: 'BASELINE',
              scenarioId: 'scn-001',
              scenarioVersionId: 'v000001',
              resultManifestS3Key: 'projects/prj-001/runs/run-base/result-manifest.json',
              metricsKey: 'projects/prj-001/runs/run-base/metrics.json',
              metricsChecksum: `sha256:${'0'.repeat(64)}`,
              runFingerprint: `sha256:${'1'.repeat(64)}`,
              networkRevisionId: 'net-001',
              demandRevisionId: 'demand-001',
              seed: 42,
              durationSeconds: 600,
              sumoVersion: '1.20.0',
            },
            {
              runId: 'run-cand0',
              role: 'CANDIDATE',
              scenarioId: 'scn-001',
              scenarioVersionId: 'v000002',
              resultManifestS3Key: 'projects/prj-001/runs/run-cand0/result-manifest.json',
              metricsKey: 'projects/prj-001/runs/run-cand0/metrics.json',
              metricsChecksum: `sha256:${'2'.repeat(64)}`,
              runFingerprint: `sha256:${'3'.repeat(64)}`,
              networkRevisionId: 'net-001',
              demandRevisionId: 'demand-001',
              seed: 42,
              durationSeconds: 600,
              sumoVersion: '1.20.0',
            },
          ],
          demandTotals: [
            {
              runId: 'run-base',
              demandRevisionId: 'demand-001',
              zoneSetRevisionId: 'zones-001',
              manifestS3Key: 'projects/prj-001/demand/demand-001/manifest-base.json',
              manifestChecksum: `sha256:${'4'.repeat(64)}`,
              odTotalsByVehicleClass: {
                passenger: 10,
                taxi: 10,
                motorcycle: 10,
                delivery: 10,
                truck: 10,
                trailer: 10,
                coach: 10,
                bicycle: 10,
              },
            },
            {
              runId: 'run-cand0',
              demandRevisionId: 'demand-001',
              zoneSetRevisionId: 'zones-001',
              manifestS3Key: 'projects/prj-001/demand/demand-001/manifest-cand.json',
              manifestChecksum: `sha256:${'5'.repeat(64)}`,
              odTotalsByVehicleClass: {
                passenger: 20,
                taxi: 20,
                motorcycle: 20,
                delivery: 20,
                truck: 20,
                trailer: 20,
                coach: 20,
                bicycle: 20,
              },
            },
          ],
          labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          // Grown mismatches keep referencing the one candidate run so RF-05
          // (every mismatch runId is a candidate) is not a second defect; a
          // mismatch runId need not be unique. The index is woven into the
          // string values so nothing else collides.
          if (pointer === '/mismatches') {
            const base = template as Record<string, JsonValue>;
            return { ...base, runId: 'run-cand0' };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // Embedded comparison entries. Each seed is a valid standalone entry so the
    // generator reaches its own bounds (SumoId lengths, S3-key lengths, seed and
    // duration ranges). They carry no array bounds of their own except through
    // the parent, which has its own seed above.
    DeltaEntry: [
      {
        document: {
          candidateRunId: 'run-cand0',
          metric: 'meanTravelTimeSeconds',
          unit: 'seconds',
          baseline: 100,
          candidate: 90,
          delta: -10,
          deltaPercent: -10,
          betterDirection: 'LOWER',
          outcome: 'IMPROVED',
        },
      },
    ],
    ComparisonDisclosure: [
      {
        document: {
          code: 'UNROUTABLE_TRIPS_DIFFER',
          runId: 'run-cand0',
          baseline: { requestedTrips: 100, routedTrips: 95, unroutableTrips: 5 },
          candidate: { requestedTrips: 100, routedTrips: 90, unroutableTrips: 10 },
        },
      },
    ],
    ComparisonLimitation: [
      {
        document: { code: 'SINGLE_SEED', seed: 42 },
      },
    ],
    ComparisonProvenanceEntry: [
      {
        document: {
          runId: 'run-cand0',
          role: 'CANDIDATE',
          scenarioId: 'scn-001',
          scenarioVersionId: 'v000002',
          resultManifestS3Key: 'projects/prj-001/runs/run-cand0/result-manifest.json',
          metricsKey: 'projects/prj-001/runs/run-cand0/metrics.json',
          metricsChecksum: `sha256:${'2'.repeat(64)}`,
          runFingerprint: `sha256:${'3'.repeat(64)}`,
          networkRevisionId: 'net-001',
          demandRevisionId: 'demand-001',
          seed: 42,
          durationSeconds: 600,
          sumoVersion: '1.20.0',
        },
      },
    ],
    DemandTotalsEntry: [
      {
        document: {
          runId: 'run-cand0',
          demandRevisionId: 'demand-001',
          zoneSetRevisionId: 'zones-001',
          manifestS3Key: 'projects/prj-001/demand/demand-001/manifest.json',
          manifestChecksum: `sha256:${'4'.repeat(64)}`,
          odTotalsByVehicleClass: {
            passenger: 10,
            taxi: 10,
            motorcycle: 10,
            delivery: 10,
            truck: 10,
            trailer: 10,
            coach: 10,
            bicycle: 10,
          },
        },
      },
    ],
    // --- Planning (Requirement 14) -----------------------------------------
    // A PlanningProposal with one candidate holding one operation of each kind
    // that carries a bound, so the generator reaches every nested bound: a
    // REVERSE_DIRECTION (`edgeId` for MAX_SUMO_ID_LENGTH), a SET_SIGNAL_PHASE
    // (`durationSeconds` for MAX_SIGNAL_PHASE_SECONDS), and an
    // UPSERT_TRANSIT_ROUTE (`name` for MAX_NAME_LENGTH, `stopIds` for
    // MAX_STOPS_PER_ROUTE, `headwayMinutes` for MAX_HEADWAY_MINUTES). The
    // candidate also reaches `rationale` (MAX_RATIONALE_LENGTH), `assumptions`
    // (MAX_ASSUMPTIONS) and an assumption item (MAX_TEXT_ITEM_LENGTH), and the
    // proposal reaches `candidates` (MAX_CANDIDATES_PER_PROPOSAL) and
    // `operations` (MAX_OPERATIONS_PER_PATCH_SET). The three operations have
    // distinct `opId` (RF-01) and distinct Operation_Target_Keys (RF-02), and the
    // single candidate has a unique `candidateId` (RF-14), so no refinement is a
    // second defect. Growing any one bounded field fires the base max/length
    // failure, which suppresses the refinements, so the bound is the only defect.
    // schemaVersion ends in a non-zero digit so padding keeps the reader pattern
    // matching. `arrayItem` gives each grown candidate a distinct `candidateId`
    // and each grown operation a distinct `opId` and target, so RF-14/RF-01/RF-02
    // stay satisfied past the bounds.
    PlanningProposal: [
      {
        document: {
          schemaVersion: '1.0.1',
          proposalId: 'prop-001',
          projectId: 'prj-001',
          sourceScenarioVersionId: 'v000001',
          baseNetworkRevisionId: 'net-001',
          goal: 'reduce_travel_time',
          candidates: [
            {
              candidateId: 'cand-001',
              operations: [
                { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
                {
                  opId: 'op-002',
                  type: 'SET_SIGNAL_PHASE',
                  junctionId: 'j1',
                  phaseId: 'p1',
                  durationSeconds: 30,
                },
                {
                  opId: 'op-003',
                  type: 'UPSERT_TRANSIT_ROUTE',
                  routeId: 'r1',
                  name: 'Route 1',
                  mode: 'BUS',
                  stopIds: ['s1', 's2'],
                  headwayMinutes: 10,
                },
              ],
              rationale: 'Reversing e1 shortens the main corridor.',
              assumptions: ['Demand holds steady during the peak hour.'],
              validated: true,
            },
          ],
          requiresUserApproval: true,
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/candidates') {
            return {
              candidateId: `cand-g${String(index)}`,
              operations: [
                {
                  opId: `op-g${String(index)}`,
                  type: 'REVERSE_DIRECTION',
                  edgeId: `eg${String(index)}`,
                },
              ],
              rationale: 'Generated candidate.',
              assumptions: [],
              validated: false,
            };
          }
          if (pointer === '/candidates/0/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          if (pointer === '/candidates/0/assumptions') {
            return `Generated assumption ${String(index)}.`;
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
      // DC-33: `locale`, candidate `risks` (MAX_RISKS) and `expectedDirection` set.
      {
        document: PLANNING_PROPOSAL_VIEW_DOCUMENT,
        arrayItem: (pointer, index, template) => {
          if (pointer === '/candidates/0/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          if (pointer === '/candidates/0/assumptions')
            return `Generated assumption ${String(index)}.`;
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A standalone PlanningCandidate (embedded): the same one-of-each-kind
    // operation list, a rationale, one assumption and the `validated` flag, so
    // the generator reaches every candidate-level and nested-operation bound.
    PlanningCandidate: [
      {
        document: {
          candidateId: 'cand-001',
          operations: [
            { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
            {
              opId: 'op-002',
              type: 'SET_SIGNAL_PHASE',
              junctionId: 'j1',
              phaseId: 'p1',
              durationSeconds: 30,
            },
            {
              opId: 'op-003',
              type: 'UPSERT_TRANSIT_ROUTE',
              routeId: 'r1',
              name: 'Route 1',
              mode: 'BUS',
              stopIds: ['s1', 's2'],
              headwayMinutes: 10,
            },
          ],
          rationale: 'Reversing e1 shortens the main corridor.',
          assumptions: ['Demand holds steady during the peak hour.'],
          validated: true,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          if (pointer === '/assumptions') {
            return `Generated assumption ${String(index)}.`;
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
      // DC-33: the candidate with `risks` (MAX_RISKS) and `expectedDirection` set.
      {
        document: PLANNING_PROPOSAL_VIEW_CANDIDATE,
        arrayItem: (pointer, index, template) => {
          if (pointer === '/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          if (pointer === '/assumptions') return `Generated assumption ${String(index)}.`;
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A CreatePlanningRequest. Its only bound is `note` (MAX_PLANNING_NOTE_LENGTH);
    // the IDs and goal/locale enums carry no numeric bound. `note` is present so
    // the generator reaches it.
    CreatePlanningRequest: [
      {
        document: {
          scenarioId: 'scn-001',
          areaId: 'area-001',
          sourceScenarioVersionId: 'v000001',
          goal: 'reduce_travel_time',
          locale: 'es-MX',
          note: 'Focus the proposal on the eastbound corridor.',
        },
      },
    ],
    // --- AI evaluation report (Requirement 15) -----------------------------
    // A comparable EvaluationReport with one candidate and one finding, so the
    // generator reaches every bound: `narrative` (MAX_NARRATIVE_LENGTH),
    // `findings` (MAX_FINDINGS), the finding's `evidenceRunIds`
    // (MAX_COMPARISON_PARTICIPANTS), `comparisonRunIds` (MAX_COMPARISON_RUNS),
    // `limitations` (MAX_LIMITATIONS) and a limitation item (MAX_TEXT_ITEM_LENGTH).
    // The one finding obeys RF-06 (delta = candidate - baseline, unit matches the
    // metric) and RF-13 (candidateRunId is a candidate, evidenceRunIds holds the
    // baseline and candidate runs), and the first limitation starts with
    // SYNTHETIC_DEMAND_LIMITATION. Growing any one bounded field fires the base
    // max/length failure, which makes the object invalid so the superRefine never
    // runs, leaving the bound as the only defect. schemaVersion ends in a non-zero
    // digit so padding keeps the reader pattern matching. `arrayItem` gives each
    // grown finding / evidence / comparison run a distinct run ID, and the
    // MAX_TEXT_ITEM_LENGTH limitation fixture pads the first (synthetic-demand)
    // entry, which keeps the prefix and only adds length.
    EvaluationReport: [
      {
        document: {
          schemaVersion: '1.0.1',
          reportId: 'rep-001',
          projectId: 'prj-001',
          comparisonId: 'cmp-001',
          comparisonKind: 'STREET_CHANGE',
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          comparable: true,
          findings: [
            {
              metric: 'meanTravelTimeSeconds',
              candidateRunId: 'run-cand0',
              baseline: 100,
              candidate: 90,
              delta: -10,
              unit: 'seconds',
              evidenceRunIds: ['run-base', 'run-cand0'],
            },
          ],
          numericDeltasSource: 'computed-tool',
          narrative: 'Travel time improves on the main corridor.',
          limitations: [
            'Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects.',
          ],
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/comparisonRunIds') return `run-g${String(index)}`;
          if (pointer === '/findings') {
            const base = template as Record<string, JsonValue>;
            return { ...base, candidateRunId: `run-g${String(index)}` };
          }
          if (pointer === '/findings/0/evidenceRunIds') return `run-g${String(index)}`;
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
      // DC-33: every optional addition set, so the generator reaches their bounds.
      {
        document: EVALUATION_REPORT_EXTRAS_DOCUMENT,
        arrayItem: evaluationReportArrayItem(''),
      },
    ],
    // A standalone EvaluationFinding (embedded): the baseline and candidate runs
    // differ, so `evidenceRunIds` holds two distinct run IDs and the generator
    // reaches its SumoId bounds and the MAX_COMPARISON_PARTICIPANTS array bound.
    EvaluationFinding: [
      {
        document: {
          metric: 'meanTravelTimeSeconds',
          candidateRunId: 'run-cand0',
          baseline: 100,
          candidate: 90,
          delta: -10,
          unit: 'seconds',
          evidenceRunIds: ['run-base', 'run-cand0'],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/evidenceRunIds') return `run-g${String(index)}`;
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // --- AI evaluation report list (Requirement 27) ------------------------
    // `EvaluationReportSummary` carries no numeric bound (IDs, the nullable
    // Planning_Goal, the locale enum and the timestamp), so the generator makes
    // no fixture for it and it needs no seed. `EvaluationReportList` holds one
    // summary so the generator reaches the MAX_EVALUATION_REPORTS_PAGE bound on
    // `/items`; `arrayItem` gives each grown item a distinct `requestId` so
    // RF-35 (unique requestId) is not a second defect past the bound.
    EvaluationReportList: [
      {
        document: {
          items: [
            {
              requestId: 'req-001',
              reportId: 'rep-001',
              goal: 'reduce_travel_time',
              locale: 'es-MX',
              createdAt: ADDED_AT,
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/items') {
            const base = template as Record<string, JsonValue>;
            return { ...base, requestId: `req-g${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // geospatial-persistence gaps X-03 and X-06 (DC-25). The study area polygon
    // reuses the box well inside the service region; growing a coordinate past
    // its bound is then the only defect at that position.
    CreateStudyAreaRequest: [
      {
        document: {
          name: 'Zona Rio study',
          boundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
        },
      },
    ],
    CreateScenarioRequest: [
      {
        document: { name: 'Zona Rio scenario', areaId: 'area-001', demandRevisionId: 'demand-001' },
      },
    ],
    CreateMembershipRequest: [{ document: { email: 'member@example.com' } }],
    ApproveCandidateRequest: [{ document: { expectedHeadVersionId: 'v000001' } }],
    FixtureBoundaryResponse: [
      {
        document: {
          fixtureBoundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
          maxStudyAreaKm2: 4,
          areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding keeps the reader pattern.
    ZoneSetPointer: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          areaId: 'area-001',
          zoneSetRevisionId: 'zones-001',
          parentZoneSetRevisionId: 'zones-000',
          networkRevisionId: 'net-001',
          manifestS3Key: 'projects/prj-001/areas/area-001/zone-sets/zones-001/manifest.json',
          manifestChecksum: `sha256:${'0'.repeat(64)}`,
          status: 'READY',
          createdBy: USER_SUB,
          createdAt: ADDED_AT,
        },
      },
    ],
    DemandPointerView: [
      {
        document: {
          demandRevisionId: 'demand-001',
          networkRevisionId: 'net-001',
          zoneSetRevisionId: 'zones-001',
          synthetic: true,
          dataLabel: 'SYNTHETIC_DEMAND',
          createdAt: ADDED_AT,
          origin: 'DEFAULT',
          assumptionsVersion: 'default-demand-1.0.0',
        },
      },
    ],
    // D-15, DC-43. READY carries both revision IDs; a FAILED `failure` has no bound of its own.
    DefaultDemand: [
      {
        document: {
          status: 'READY',
          assumptionsVersion: 'default-demand-1.0.0',
          zoneSetRevisionId: 'zones-001',
          demandRevisionId: 'demand-001',
        },
      },
    ],
    // One gateway edge reaches the array and item bounds; grown items get distinct edge IDs (RF-39).
    DefaultDemandInputs: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          zoneSetRevisionId: 'zones-001',
          assumptionsVersion: 'default-demand-1.0.0',
          internalZoneId: 'zone-internal',
          gatewayEdges: [{ edgeId: 'edge-0', zoneId: 'zone-gw-north-1', direction: 'IN' }],
        },
        growth: {
          '/gatewayEdges': {
            rule: 'distinct-ids',
            params: { idPointer: '/edgeId', prefix: 'edge-' },
          },
        },
      },
    ],
    PresignedArtifact: [
      {
        document: {
          role: 'roads',
          url: 'https://example.test/artifact?X-Amz-Expires=900',
          expiresAt: ADDED_AT,
        },
      },
    ],
    // scenario-comparison CR-03/CR-06 and 3d-playback A-01 (DC-31).
    CreateComparisonRequest: [
      {
        document: {
          projectId: 'prj-001',
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          requireComparable: true,
          comparisonKind: 'STREET_CHANGE',
        },
      },
    ],
    ComparisonSummary: [
      {
        document: {
          comparisonId: 'cmp-001',
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          comparisonKind: 'STREET_CHANGE',
          comparable: true,
          createdAt: ADDED_AT,
        },
      },
    ],
    ComparisonListResponse: [
      {
        document: {
          items: [
            {
              comparisonId: 'cmp-001',
              baselineRunId: 'run-base',
              comparisonRunIds: ['run-cand0'],
              comparisonKind: 'STREET_CHANGE',
              comparable: true,
              createdAt: ADDED_AT,
            },
          ],
          nextToken: 'token-0',
        },
      },
    ],
    EdgeMetricItem: [
      {
        document: {
          edgeId: 'edge-1',
          meanSpeedMps: 8.5,
          meanWaitingTimeSeconds: 12.25,
          occupancyPercent: 40,
        },
      },
    ],
    EdgeMetrics: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          items: [
            {
              edgeId: 'edge-1',
              meanSpeedMps: 8.5,
              meanWaitingTimeSeconds: 12.25,
              occupancyPercent: 40,
            },
          ],
        },
        // 50,001 items is a recipe, which cannot use `arrayItem`: `distinct-ids` keeps
        // each `edgeId` unique so the uniqueness refinement is not a second defect.
        growth: {
          '/items': { rule: 'distinct-ids', params: { idPointer: '/edgeId', prefix: 'edge-' } },
        },
      },
    ],
    // 3d-sumo-scene Requirement 5 (DC-44). The window is [0, MAX_SIM_TIME_SECONDS] so 20,001
    // changes at a 1 s step stay inside it; `append-signal-changes` keeps `t` strictly
    // increasing and every state different from the one before, and `distinct-ids` keeps each
    // `tlsId` unique, so each bound is the only defect.
    SignalStateChunk: [
      {
        document: {
          schemaVersion: '1.0.1',
          runId: 'run-001',
          networkRevisionId: 'net-001',
          chunkIndex: 1,
          startSeconds: 0,
          endSeconds: 86_400,
          signals: [
            {
              tlsId: 'J12',
              linkCount: 8,
              initial: 'GGggrrrr',
              changes: [
                { t: 32, state: 'yyyyrrrr' },
                { t: 35, state: 'rrrrGGgg' },
              ],
            },
          ],
        },
        growth: {
          '/signals': { rule: 'distinct-ids', params: { idPointer: '/tlsId', prefix: 'J' } },
          '/signals/0/changes': {
            rule: 'append-signal-changes',
            params: { stepSeconds: 1, states: ['GGggrrrr', 'rrrrGGgg'] },
          },
        },
      },
    ],
    // DC-48. schemaVersion ends in a non-zero digit so padding keeps the reader pattern matching.
    TransitStopCatalogManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          stopCatalogVersion: 'transit-stops-0123456789ab',
          routeCatalogVersion: 'transit-catalog-0123456789ab',
          spacingMeters: 500,
          method: 'ALONG_ORIGINAL_LINE',
          counts: { routes: 1, stops: 3 },
          files: [{ name: 'stops.geojson', checksum: `sha256:${'0'.repeat(64)}`, bytes: 10 }],
          dataLabel: 'SYNTHETIC_STOPS',
          source: { name: 'Ruta 664', attribution: 'Ruta 664 drawn map' },
          license: {
            drawnRoutes: 'publisher statement',
            osmDerived: 'ODbL',
            redistribution: 'NOT_CLEARED',
          },
          createdAt: ADDED_AT,
        },
      },
    ],
    TransitStopCatalogStops: [
      {
        document: {
          type: 'FeatureCollection',
          schemaVersion: '1.0.1',
          stopCatalogVersion: 'transit-stops-0123456789ab',
          dataLabel: 'SYNTHETIC_STOPS',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [-117.0, 32.4] },
              properties: {
                stopId: 'cstop-r1-000',
                routeId: 'r1',
                sequence: 0,
                distanceAlongMeters: 0,
                terminal: true,
              },
            },
          ],
        },
      },
    ],
    // One seed per feature shape, so every bounded field of every union member is reached.
    SidewalksFeatureCollection: [
      {
        document: {
          type: 'FeatureCollection',
          schemaVersion: '1.0.0',
          networkRevisionId: 'net-001',
          visualOnly: true,
          dataLabel: 'DECORATIVE_SIDEWALKS',
          features: [
            {
              type: 'Feature',
              id: 'sw:e1:R',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-117.0, 32.4],
                  [-116.9, 32.5],
                ],
              },
              properties: {
                kind: 'sidewalk',
                source: 'DERIVED_OFFSET',
                side: 'RIGHT',
                hostEdgeId: 'e1',
                osmWayIds: [101],
                offsetMeters: 5,
                highwayClass: 'secondary',
              },
            },
          ],
        },
      },
      {
        document: {
          type: 'FeatureCollection',
          schemaVersion: '1.0.0',
          networkRevisionId: 'net-001',
          visualOnly: true,
          dataLabel: 'DECORATIVE_SIDEWALKS',
          features: [
            {
              type: 'Feature',
              id: 'fw:202:0',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-117.0, 32.4],
                  [-116.9, 32.5],
                ],
              },
              properties: {
                kind: 'sidewalk',
                source: 'OSM_FOOTWAY',
                osmWayIds: [202],
                highwayClass: 'footway',
              },
            },
          ],
        },
      },
      {
        document: {
          type: 'FeatureCollection',
          schemaVersion: '1.0.0',
          networkRevisionId: 'net-001',
          visualOnly: true,
          dataLabel: 'DECORATIVE_SIDEWALKS',
          features: [
            {
              type: 'Feature',
              id: 'cr:303',
              geometry: { type: 'Point', coordinates: [-116.95, 32.45] },
              properties: {
                kind: 'crossing',
                source: 'OSM_NODE',
                osmNodeId: 303,
                crossing: 'marked',
              },
            },
          ],
        },
      },
    ],
    PageQuery: [{ document: { limit: 20, cursor: 'cursor-0' } }],
    ZoneSetQuery: [{ document: { limit: 20, cursor: 'cursor-0', zoneSetRevisionId: 'zones-001' } }],
    ConversionSettings: [
      {
        document: {
          schemaVersion: '1.1.1',
          settingsVersion: '1.0.0',
          projection: '+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs',
          bufferMeters: 300,
          highwayTypes: ['primary'],
          includeTransit: true,
          maxUnreachableEdgeShare: 0,
          vehiclePermittedClass: 'passenger',
          netconvertVersion: '1.20.0',
          netconvertOptions: [{ name: '--junctions.join', value: 'true' }],
          transitRouteTypes: ['bus'],
          defaultHeadwayMinutes: 15,
          transitRouteHeadwaySources: [{ routeId: 'osm-route-1', source: 'DEFAULT' }],
          excludedTransitRoutes: [{ osmRelationId: 2, reason: 'TOO_FEW_MAPPED_STOPS' }],
          excludedCatalogRoutes: [{ catalogRouteId: 'r1', reason: 'CATALOG_ROUTE_UNROUTABLE' }],
          transitCatalog: {
            catalogVersion: 'transit-catalog-0123456789ab',
            stopCatalogVersion: 'transit-stops-0123456789ab',
            spacingMeters: 500,
          },
          qualityGates: {
            maxVehicleComponents: 1,
            maxDeadEndShare: 0.15,
            minNameCoverage: 0.5,
            maxServiceEdgeShare: 0.1,
            maxExtentToBoxDiagonalRatio: 3,
          },
          extractRules: {
            clipWaysToBufferPlusNodes: true,
            excludedServiceValues: ['driveway'],
            roadGapBoundMeters: 60,
          },
        },
      },
    ],
    // One INHERITED and one GENERATED entry per list, so the generator reaches
    // the OSM id list bounds of both branches.
    IdMapping: [
      {
        document: {
          schemaVersion: '1.1.1',
          networkRevisionId: 'net-001',
          edges: [
            { edgeId: 'e1', provenance: 'INHERITED', osmWayIds: [10] },
            { edgeId: 'e1#1', provenance: 'GENERATED', reason: 'EDGE_SPLIT', osmWayIds: [10] },
          ],
          junctions: [
            { junctionId: 'j1', provenance: 'INHERITED', osmNodeIds: [20] },
            {
              junctionId: 'cluster_1',
              provenance: 'GENERATED',
              reason: 'JOINED_CLUSTER',
              osmNodeIds: [20],
            },
          ],
          transitStops: [
            {
              stopId: 's1',
              osmRefs: [{ type: 'node', id: 30 }],
              catalogRef: {
                stopCatalogVersion: 'transit-stops-0123456789ab',
                stopId: 'cstop-r1-000',
              },
            },
          ],
        },
      },
    ],
    // web-shell-auth gap G-1: one item per page so a seed reaches the item bounds.
    ProjectPage: [
      {
        document: {
          items: [
            {
              schemaVersion: '1.0.1',
              projectId: 'prj-001',
              createdBy: USER_SUB,
              name: 'Zona Rio study',
              createdAt: ADDED_AT,
              deleting: false,
            },
          ],
          nextCursor: 'cursor-0',
        },
      },
    ],
    AllowlistUserPage: [
      {
        document: {
          items: [
            {
              userSub: USER_SUB,
              email: 'user@example.com',
              role: 'simtj-scenario-admin',
              enabled: true,
              userStatus: 'CONFIRMED',
              createdAt: ADDED_AT,
              lastSignInAt: ADDED_AT,
            },
          ],
          nextCursor: 'cursor-0',
        },
      },
    ],
    // --- DC-33: AI request contracts and the G-08 page contracts ---------------
    // The second EvaluationReport seed sets every DC-33 addition so the generator
    // reaches their bounds (the first seed above leaves them absent).
    // CreateEvaluationRequest: the pair form reaches MAX_COMPARISON_RUNS.
    CreateEvaluationRequest: [
      {
        document: {
          baselineRunId: 'run-base',
          comparisonRunIds: ['run-cand0'],
          locale: 'en-US',
          goal: 'reduce_travel_time',
        },
      },
    ],
    // EvaluationRequestView: one seed per status that carries bounded optional fields.
    EvaluationRequestView: [
      {
        document: {
          requestId: 'req-001',
          projectId: 'prj-001',
          comparisonId: 'cmp-001',
          goal: 'reduce_travel_time',
          locale: 'en-US',
          status: 'SUCCEEDED',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          startedAt: ADDED_AT,
          finishedAt: ADDED_AT,
          report: EVALUATION_REPORT_EXTRAS_DOCUMENT,
          usage: AI_USAGE_DOCUMENT,
        },
        arrayItem: evaluationReportArrayItem('/report'),
      },
      {
        document: {
          requestId: 'req-002',
          projectId: 'prj-001',
          comparisonId: null,
          goal: null,
          locale: 'es-MX',
          status: 'FAILED',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          failure: FAILURE_ENVELOPE_DOCUMENT,
        },
      },
      {
        document: {
          requestId: 'req-003',
          projectId: 'prj-001',
          comparisonId: null,
          goal: null,
          locale: 'en-US',
          status: 'INSUFFICIENT_DATA',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          insufficientRuns: [
            { runId: 'run-base', reason: 'RUN_NOT_SUCCEEDED', status: 'RUNNING' },
            { runId: 'run-cand0', reason: 'METRIC_MISSING', metric: 'meanStopCount' },
          ],
          message: 'At least one run has no usable result yet.',
          suggestedAction: 'RERUN',
        },
      },
    ],
    // PlanningRequestView: the SUCCEEDED seed reaches the proposal and usage bounds.
    PlanningRequestView: [
      {
        document: {
          requestId: 'req-004',
          projectId: 'prj-001',
          scenarioId: 'scn-001',
          sourceScenarioVersionId: 'v000001',
          goal: 'reduce_travel_time',
          locale: 'en-US',
          status: 'SUCCEEDED',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          startedAt: ADDED_AT,
          finishedAt: ADDED_AT,
          proposal: PLANNING_PROPOSAL_VIEW_DOCUMENT,
          usage: AI_USAGE_DOCUMENT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/proposal/candidates/0/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
      {
        document: {
          requestId: 'req-005',
          projectId: 'prj-001',
          scenarioId: 'scn-001',
          sourceScenarioVersionId: 'v000001',
          goal: 'reduce_stops',
          locale: 'es-MX',
          status: 'FAILED',
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          failure: FAILURE_ENVELOPE_DOCUMENT,
        },
      },
    ],
    // G-08: one item per page so a seed reaches the item bounds.
    RunPage: [{ document: { items: [RUN_SEED_DOCUMENT], nextCursor: 'cursor-0' } }],
    ScenarioPage: [
      {
        document: {
          items: [
            {
              schemaVersion: '1.0.1',
              scenarioId: 'scn-001',
              projectId: 'prj-001',
              areaId: 'area-001',
              networkRevisionId: 'net-001',
              name: 'Zona Rio scenario',
              headVersionId: 'v000003',
              createdBy: USER_SUB,
              createdAt: ADDED_AT,
            },
          ],
          nextCursor: 'cursor-0',
        },
      },
    ],
    FeatureIndex: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          bboxWgs84: STUDY_AREA_BBOX,
          grid: {
            originLon: -117.0,
            originLat: 32.4,
            cellLonDeg: 0.0005,
            cellLatDeg: 0.00045,
            cols: 200,
            rows: 222,
            cellSizeMeters: 50,
          },
          edges: [
            {
              edgeId: 'e1',
              allowsVehicles: true,
              bbox: STUDY_AREA_BBOX,
              coordinates: [
                [-117.0, 32.4],
                [-116.9, 32.5],
              ],
            },
          ],
          junctions: [{ junctionId: 'j1', position: [-117.0, 32.4] }],
          cells: [{ col: 0, row: 0, edges: [0], junctions: [0] }],
        },
      },
    ],
    // contracts-network-geometry (DC-41). One of each item so a seed reaches every bound; every
    // grown array uses `distinct-ids`, so the uniqueness refinement is never a second defect.
    NetworkGeometry: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          sumoVersion: '1.20.0',
          generatedFrom: `sha256:${'0'.repeat(64)}`,
          bboxWgs84: STUDY_AREA_BBOX,
          lanes: [
            {
              laneId: 'e1_0',
              edgeId: 'e1',
              index: 0,
              shape: {
                type: 'LineString',
                coordinates: [
                  [-117.0, 32.4],
                  [-116.9, 32.5],
                ],
              },
              widthMeters: 3.2,
              speedMps: 13.89,
              allow: ['passenger'],
              lengthMeters: 100,
            },
          ],
          connections: [
            {
              id: ':j1_0_0',
              fromLaneId: 'e1_0',
              toLaneId: 'e2_0',
              viaLaneId: ':j1_0_0',
              junctionId: 'j1',
              shape: {
                type: 'LineString',
                coordinates: [
                  [-117.0, 32.4],
                  [-116.9, 32.5],
                ],
              },
              direction: 's',
              state: 'O',
              tlsLinkIndex: 0,
              tlsId: 'j1',
            },
          ],
          junctions: [
            {
              junctionId: 'j1',
              type: 'traffic_light',
              position: [-116.95, 32.45],
              shape: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-117.0, 32.4],
                    [-116.9, 32.4],
                    [-116.9, 32.5],
                    [-117.0, 32.4],
                  ],
                ],
              },
              signalized: true,
              tlsId: 'j1',
            },
          ],
          // Last on purpose: the generator grows the first field that carries a bound, so the
          // arrays (not `counts`) take the MAX_NETWORK_GEOMETRY_* bounds.
          counts: { edges: 1, lanes: 1, connections: 1, junctions: 1 },
        },
        growth: {
          '/lanes': { rule: 'distinct-ids', params: { idPointer: '/laneId', prefix: 'lane-' } },
          '/connections': { rule: 'distinct-ids', params: { idPointer: '/id', prefix: 'conn-' } },
          '/junctions': {
            rule: 'distinct-ids',
            params: { idPointer: '/junctionId', prefix: 'j-' },
          },
        },
      },
    ],
    // 2d-editor G-03 (DC-36): one item per page so a seed reaches the item bounds.
    CreateScenarioResponse: [
      {
        document: { scenario: EDITOR_SCENARIO_DOCUMENT, version: EDITOR_VERSION_DOCUMENT },
      },
    ],
    StudyAreaPage: [{ document: { items: [EDITOR_STUDY_AREA_DOCUMENT], nextCursor: 'cursor-0' } }],
    ZoneSetPage: [
      { document: { items: [EDITOR_ZONE_SET_POINTER_DOCUMENT], nextCursor: 'cursor-0' } },
    ],
    ZoneSetWithManifest: [
      {
        document: {
          pointer: EDITOR_ZONE_SET_POINTER_DOCUMENT,
          manifest: EDITOR_ZONE_SET_MANIFEST_DOCUMENT,
        },
        arrayItem: editorManifestArrayItem,
      },
    ],
    DemandRevisionPage: [
      { document: { items: [EDITOR_DEMAND_VIEW_DOCUMENT], nextCursor: 'cursor-0' } },
    ],
    // --- DC-49: AI Helper chat and memory ---------------------------------------
    // Every seed sets its optional fields and holds at least one item per array, so the
    // generator reaches each bound.
    HelperChatContext: [
      {
        document: {
          selectedEdgeIds: ['e1'],
          selectedJunctionIds: ['j1'],
          selectedSignalIds: ['tls1'],
          selectedTransitRouteIds: ['bus-01'],
          activeTool: 'TRANSIT',
          focus: {
            center: [-117.0178, 32.5296],
            zoom: 15.5,
            bearing: 30,
            pitch: 45,
            bounds: [-117.03, 32.52, -117.0, 32.54],
          },
          playback: {
            mode: 'REPLAY',
            view: '3D',
            simTimeSeconds: 120.5,
            durationSeconds: 900,
            playbackRate: 1,
            paused: false,
            layers: ['congestion'],
            followedVehicleId: 'veh-1',
          },
        },
        arrayItem: (pointer, index) =>
          pointer.endsWith('/layers') ? 'congestion' : `${pointer.slice(1, 10)}-${String(index)}`,
      },
    ],
    HelperChatRequest: [
      {
        document: {
          projectId: 'prj-001',
          areaId: 'area-001',
          scenarioId: 'scn-001',
          scenarioVersionId: 'v000001',
          runId: 'run-001',
          networkRevisionId: 'net-001',
          sessionId: 'session-0123456789abcdef',
          idempotencyKey: 'idem-helper-bound-seed',
          message: 'What does a junction mean in SUMO?',
          locale: 'en-US',
          context: {
            selectedEdgeIds: ['e1'],
            selectedJunctionIds: ['j1'],
            selectedSignalIds: ['tls1'],
            selectedTransitRouteIds: ['bus-01'],
            activeTool: 'SELECT',
            focus: {
              center: [-117.0178, 32.5296],
              zoom: 15.5,
              bearing: 30,
              pitch: 45,
              bounds: [-117.03, 32.52, -117.0, 32.54],
            },
            playback: {
              mode: 'REPLAY',
              view: '3D',
              simTimeSeconds: 120.5,
              durationSeconds: 900,
              playbackRate: 1,
              paused: false,
              layers: ['congestion'],
              followedVehicleId: 'veh-1',
            },
          },
        },
        arrayItem: (pointer, index) =>
          pointer.endsWith('/layers')
            ? 'congestion'
            : `${pointer.split('/').at(-1) ?? 'x'}-${String(index)}`,
      },
    ],
    HelperChatResponse: [
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'A junction is where edges meet.',
          citations: [
            {
              type: 'junction',
              junctionId: 'j1',
              networkRevisionId: 'net-001',
              source: 'NETWORK_REVISION',
            },
          ],
          uiActions: [{ type: 'highlightTransitRoutes', routeIds: ['bus-01'] }],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
          usage: AI_USAGE_DOCUMENT,
        },
        arrayItem: (pointer, index, template) =>
          pointer === '/uiActions/0/routeIds' ? `bus-${String(index)}` : template,
      },
      // DC-55: a `reviewScenarioProposal` action reaches the proposal bounds.
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I prepared a proposal for you to review.',
          citations: [],
          uiActions: [HELPER_REVIEW_ACTION_DOCUMENT],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
        arrayItem: helperProposalArrayItem,
      },
      // spin-agent-delegation: a `showDelegation` action and a `delegation` object, for each
      // target, reach the card payload bounds.
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I started a planning request. You can follow it on the card.',
          citations: [],
          uiActions: [{ type: 'showDelegation', target: 'planning', requestId: 'req-001' }],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
          delegation: HELPER_PLANNING_DELEGATION_DOCUMENT,
        },
        arrayItem: recommendationArrayItem,
      },
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I started an evaluation. You can follow it on the card.',
          citations: [],
          uiActions: [{ type: 'showDelegation', target: 'evaluation', requestId: 'req-002' }],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
          delegation: HELPER_EVALUATION_DELEGATION_DOCUMENT,
        },
        arrayItem: recommendationArrayItem,
      },
    ],
    // DC-55: the agent-to-API reply with a `proposeScenarioEdit` draft.
    HelperAgentChatResponse: [
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'A junction is where edges meet.',
          citations: [
            {
              type: 'junction',
              junctionId: 'j1',
              networkRevisionId: 'net-001',
              source: 'NETWORK_REVISION',
            },
          ],
          uiActions: [{ type: 'highlightTransitRoutes', routeIds: ['bus-01'] }],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
          usage: AI_USAGE_DOCUMENT,
        },
        arrayItem: (pointer, index, template) =>
          pointer === '/uiActions/0/routeIds' ? `bus-${String(index)}` : template,
      },
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I prepared a proposal for you to review.',
          citations: [],
          uiActions: [HELPER_PROPOSE_ACTION_DOCUMENT],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
        arrayItem: helperProposalArrayItem,
      },
      // spin-agent-delegation: the two delegation requests.
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I will start a planning request.',
          citations: [],
          uiActions: [HELPER_DELEGATE_PLANNING_ACTION_DOCUMENT],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
      },
      {
        document: {
          sessionId: 'session-0123456789abcdef',
          reply: 'I will start an evaluation.',
          citations: [],
          uiActions: [HELPER_DELEGATE_EVALUATION_ACTION_DOCUMENT],
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
        arrayItem: recommendationArrayItem,
      },
    ],
    HelperDelegateToPlanningAction: [{ document: HELPER_DELEGATE_PLANNING_ACTION_DOCUMENT }],
    HelperDelegateToEvaluationAction: [
      { document: HELPER_DELEGATE_EVALUATION_ACTION_DOCUMENT, arrayItem: recommendationArrayItem },
    ],
    HelperDelegation: [
      { document: HELPER_PLANNING_DELEGATION_DOCUMENT, arrayItem: recommendationArrayItem },
      { document: HELPER_EVALUATION_DELEGATION_DOCUMENT, arrayItem: recommendationArrayItem },
    ],
    RecommendationTarget: [{ document: RECOMMENDATION_TARGET_DOCUMENT }],
    RecommendationItem: [{ document: RECOMMENDATION_ITEM_DOCUMENT }],
    Recommendation: [{ document: RECOMMENDATION_DOCUMENT, arrayItem: recommendationArrayItem }],
    HelperReviewScenarioProposalAction: [
      { document: HELPER_REVIEW_ACTION_DOCUMENT, arrayItem: helperProposalArrayItem },
    ],
    HelperProposeScenarioEditAction: [
      { document: HELPER_PROPOSE_ACTION_DOCUMENT, arrayItem: helperProposalArrayItem },
    ],
    HelperMemoryRecord: [
      {
        document: {
          memoryId: 'mem-001',
          kind: 'preference',
          text: 'Prefers answers in Spanish.',
          createdAt: ADDED_AT,
        },
      },
    ],
    HelperMemoryListRequest: [
      {
        document: {
          projectId: 'prj-001',
          kind: 'summary',
          limit: 10,
          cursor: 'cursor-0',
        },
      },
    ],
    HelperMemoryListResponse: [
      {
        document: {
          projectId: 'prj-001',
          records: [
            {
              memoryId: 'mem-001',
              kind: 'semantic',
              text: 'The user studies Avenida Revolucion.',
              createdAt: ADDED_AT,
            },
          ],
          nextCursor: 'cursor-1',
          contextOnly: true,
          disclosure: 'AI',
          correlationId: CORRELATION_ID,
        },
        arrayItem: (_pointer, index) => ({
          memoryId: `mem-${String(index)}`,
          kind: 'summary',
          text: 'A summary.',
          createdAt: ADDED_AT,
        }),
      },
    ],
    HelperMemoryClearRequest: [
      {
        document: {
          projectId: 'prj-001',
          scope: 'SELECTED',
          recordIds: ['mem-001'],
          idempotencyKey: 'idem-0123456789abcdef',
        },
        arrayItem: (_pointer, index) => `mem-${String(index)}`,
      },
    ],
    HelperMemoryClearResponse: [
      {
        document: { projectId: 'prj-001', deletedCount: 1, correlationId: CORRELATION_ID },
      },
    ],
  });
