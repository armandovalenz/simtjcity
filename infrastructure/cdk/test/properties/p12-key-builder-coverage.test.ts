// Feature: infrastructure-security, Property 12: Key_Builder keys are covered by exactly the owning roles
//
// Property 12 (design "Correctness Properties"; Requirements 2.11, 3.4, 3.14,
// 3.16, 22.6): for every S3 key a `@simtj/contracts` Key_Builder can produce,
// the rendered S3 object-ARN patterns of `PERMISSIONS` must cover it with
// exactly the roles that own it:
//
//   - `GetObject`: every role the design permission table declares to read that
//     key kind matches the key (readers may legitimately overlap and some read
//     with broad area patterns, so this half is a subset check — every declared
//     reader matches).
//   - `PutObject`: the set of roles whose `PutObject` patterns match the key is
//     exactly the set declared to write that key kind — no more, no fewer.
//   - `DeleteObject`: the set of roles whose `DeleteObject` patterns match the
//     key is exactly { Project_Delete_Worker } ∪ { orphan-sweeper for its three
//     area/scenario kinds } ∪ { the one Self_Cleanup writer of that key kind }.
//
// The reference ownership below is written independently, straight from the
// design "Permission table" (design.md "Permission table" and the Property 12
// text), and is NOT derived from `PERMISSIONS`. The "actual" matching-role set
// is computed by rendering `PERMISSIONS` through `toPolicyStatements` for a
// fixture `ArnContext`, pulling each role's S3 object-ARN resource patterns off
// the rendered statements, and testing them against the generated key with
// `iamGlobMatch`. A divergence between the two is a real permission-table defect
// (that is the whole point of Property 12 — design "Zone set key prefix").
//

import {
  type S3KeyKind,
  networkBoundaryKey,
  networkSourceOsmKey,
  networkRoadsKey,
  networkSidewalksKey,
  networkNetXmlKey,
  networkManifestKey,
  networkConversionSettingsKey,
  networkIdMappingKey,
  networkIdIndexKey,
  networkFeatureIndexKey,
  networkGeometryKey,
  scenarioInterventionsKey,
  scenarioManifestKey,
  runInputKey,
  runMetricsKey,
  runResultManifestKey,
  runTrajectoryKey,
  signalStateChunkKey,
  runOutputKey,
  aiResultKey,
  evaluationReportKey,
  demandManifestKey,
  demandOdInputsKey,
  demandVtypesKey,
  demandTripsKey,
  demandRoutesKey,
  demandBuildInputsKey,
  zoneSetGeojsonKey,
  zoneSetTazKey,
  zoneSetManifestKey,
  comparisonResultKey,
  transitCatalogManifestKey,
  transitCatalogRoutesDisplayKey,
  transitCatalogTerminalsDisplayKey,
  transitCatalogOriginalRoutesKey,
  transitStopCatalogManifestKey,
  transitStopCatalogStopsKey,
} from '@simtj/contracts';
import {
  areaIdArbitrary,
  comparisonIdArbitrary,
  demandBuildIdArbitrary,
  demandRevisionIdArbitrary,
  evaluationRequestIdArbitrary,
  networkRevisionIdArbitrary,
  projectIdArbitrary,
  reportIdArbitrary,
  runIdArbitrary,
  scenarioIdArbitrary,
  versionIdArbitrary,
  zoneSetRevisionIdArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { iamGlobMatch } from '../../lib/iam-match.js';
import type { ArnContext, ArnResourceNames, RoleId } from '../../lib/permissions.js';
import { PERMISSIONS, toPolicyStatements } from '../../lib/permissions.js';

// --- Fixture ArnContext -----------------------------------------------------
//
// Literal (non-token) names for `dev`, so a rendered S3 resource is a concrete
// ARN whose object-key suffix is the IAM glob we match against. The actual
// physical names do not matter to this property (it is about key coverage, not
// Environment scoping — that is Property 13); the fixture only needs the bucket
// name to peel the ARN prefix off.
const ARTIFACT_BUCKET = 'simtj-dev-artifacts';

function fixtureCtx(): ArnContext {
  const names: ArnResourceNames = {
    artifactBucket: ARTIFACT_BUCKET,
    projectsTable: 'SimTJ-Dev-Projects',
    simulationsTable: 'SimTJ-Dev-Simulations',
    userPoolId: 'dev-pool',
    functionName: (id) => `simtj-dev-${id}`,
    roleName: (id) => `simtj-dev-${id}-role`,
    stateMachineName: (name) => `SimTJ-dev-${name}`,
    agentRuntimeId: (agent) => `simtj_dev_${agent}`,
    ecrRepoName: (repo) => `simtj-dev-${repo}`,
    taskDefinitionFamily: (job) => `simtj-dev-${job}`,
    simClusterName: 'simtj-dev-sim',
    ownLogGroupArn: 'arn:aws:logs:us-west-2:111111111111:log-group:/aws/lambda/x:*',
    bedrockModelArns: ['arn:aws:bedrock:us-west-2:111111111111:inference-profile/claude'],
    helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
    helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    helperGuardrailArn: 'UNUSED_HELPER_GUARDRAIL',
    helperGuardrailVersionArn: 'UNUSED_HELPER_GUARDRAIL:1',
  };
  return { partition: 'aws', region: 'us-west-2', account: '111111111111', env: 'dev', names };
}

// The S3 object-ARN prefix the renderer produces for the artifact bucket:
// `arn:<partition>:s3:::<bucket>/`. Everything after it is the IAM glob.
const S3_ARN_PREFIX = `arn:aws:s3:::${ARTIFACT_BUCKET}/`;

// --- Rendered S3 patterns per role, per S3 action ---------------------------
//
// Build, once, the map role -> action -> rendered S3 object-key globs from the
// real `PERMISSIONS`. `toPolicyStatements` is run per role so each statement's
// resources can be attributed to its owning role.
type S3Action = 's3:GetObject' | 's3:PutObject' | 's3:DeleteObject';

interface StatementJson {
  readonly Action: string | string[];
  readonly Resource: string | string[];
}

function s3PatternsByRole(action: S3Action): Map<RoleId, string[]> {
  const ctx = fixtureCtx();
  const roles = [...new Set(PERMISSIONS.map((e) => e.component))];
  const out = new Map<RoleId, string[]>();
  for (const role of roles) {
    const statements = toPolicyStatements(
      PERMISSIONS.filter((e) => e.component === role),
      ctx,
    );
    const globs: string[] = [];
    for (const statement of statements) {
      const json = statement.toStatementJson() as StatementJson;
      const actions = Array.isArray(json.Action) ? json.Action : [json.Action];
      if (!actions.includes(action)) continue;
      const resources = Array.isArray(json.Resource) ? json.Resource : [json.Resource];
      for (const resource of resources) {
        if (resource.startsWith(S3_ARN_PREFIX)) globs.push(resource.slice(S3_ARN_PREFIX.length));
      }
    }
    if (globs.length > 0) out.set(role, globs);
  }
  return out;
}

const GET_BY_ROLE = s3PatternsByRole('s3:GetObject');
const PUT_BY_ROLE = s3PatternsByRole('s3:PutObject');
const DELETE_BY_ROLE = s3PatternsByRole('s3:DeleteObject');

/** The set of roles whose patterns for one action match `key`, sorted. */
function matchingRoles(byRole: Map<RoleId, string[]>, key: string): RoleId[] {
  const matched: RoleId[] = [];
  for (const [role, globs] of byRole) {
    if (globs.some((glob) => iamGlobMatch(glob, key))) matched.push(role);
  }
  return matched.sort();
}

// --- Independent reference ownership (from the design permission table) -----
//
// These sets are written from design.md, not read from `PERMISSIONS`. For each
// S3 key kind: the roles the design declares to READ it, to WRITE it, and to
// DELETE it. The delete reference encodes Property 12's exact delete rule
// directly: the Project_Delete_Worker on every key; `orphan-sweeper` on the
// three network/zone/scenario kinds; each Self_Cleanup writer on its one kind.

const PROJECT_DELETE_WORKER: RoleId = 'project-delete-worker';

/** The three key kinds `orphan-sweeper` may delete (A-47; design table). */
const ORPHAN_SWEEPER_KINDS = new Set<S3KeyKind>([
  'networkBoundary',
  'networkSourceOsm',
  'networkRoads',
  'networkSidewalks',
  'networkNetXml',
  'networkManifest',
  'networkConversionSettings',
  'networkIdMapping',
  'networkIdIndex',
  'networkFeatureIndex',
  'networkGeometry',
  'zoneSetGeojson',
  'zoneSetTaz',
  'zoneSetManifest',
  'scenarioInterventions',
  'scenarioManifest',
]);

/** The Self_Cleanup writer that may delete each key kind (3.16); none for the rest. */
const SELF_CLEANUP_DELETER: Partial<Record<S3KeyKind, readonly RoleId[]>> = {
  comparisonResult: ['comparison'],
  aiResult: ['planning-worker', 'helper'], // planningResult === aiResultKey (G-01); helper: IR-046
  evaluationReport: ['evaluation-worker'],
  // SR-02 (simulation-lifecycle 1.11): run-create removes a start-failed run's input bundle.
  runInput: ['run-create'],
  // X-02 (synthetic-demand): the demand builder removes its own partial objects.
  demandManifest: ['demand-build-task'],
  demandOdInputs: ['demand-build-task'],
  demandVtypes: ['demand-build-task'],
  demandTrips: ['demand-build-task'],
  demandRoutes: ['demand-build-task'],
};

interface Ownership {
  readonly readers: readonly RoleId[];
  readonly writers: readonly RoleId[];
}

// Reader and writer sets per key kind, read off the design "Permission table".
const OWNERSHIP: Record<S3KeyKind, Ownership> = {
  // Network revision artifacts: read by artifact-access / zone-set / run-validator
  // / sumo-task / network-prep-task / demand-build-task over the whole-revision
  // pattern; written only by network-prep-task.
  networkBoundary: {
    // Also written by `area` via `networkRevision/*/boundary.geojson`.
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['area', 'network-prep-task'],
  },
  networkSourceOsm: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkRoads: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkSidewalks: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkNetXml: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkManifest: {
    // Also read by run-create via `networkRevision/*/manifest.json`.
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
      'run-create',
    ],
    writers: ['network-prep-task'],
  },
  networkConversionSettings: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkIdMapping: {
    readers: [
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },
  networkIdIndex: {
    // Also read by version and approval via `networkRevision/*/network-id-index.json`.
    readers: [
      'default-demand',
      'default-demand-trigger',
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
      'version',
      'approval',
    ],
    writers: ['network-prep-task'],
  },
  networkFeatureIndex: {
    readers: [
      'default-demand',
      'default-demand-trigger',
      'artifact-access',
      'zone-set',
      'run-validator',
      'sumo-task',
      'network-prep-task',
      'demand-build-task',
    ],
    writers: ['network-prep-task'],
  },

  // DC-41 display geometry: presigned to the editor via artifact-access; written by the Fargate job.
  networkGeometry: {
    readers: ['artifact-access', 'run-finalizer', 'network-prep-task'],
    writers: ['network-prep-task'],
  },
  // Scenario version patch set and manifest: read by version / approval /
  // run-create / run-validator / sumo-task; written by version and approval.
  scenarioInterventions: {
    readers: ['version', 'approval', 'run-create', 'run-validator', 'sumo-task'],
    writers: ['version', 'approval'],
  },
  scenarioManifest: {
    readers: ['version', 'approval', 'run-create', 'run-validator', 'sumo-task'],
    writers: ['version', 'approval'],
  },

  // Run input bundle: read by run-validator / run-finalizer / sumo-task; written
  // by run-create.
  runInput: {
    readers: ['run-validator', 'run-finalizer', 'sumo-task'],
    writers: ['run-create'],
  },

  // Run outputs: read by run-read / run-finalizer over the whole outputs/
  // pattern; comparison additionally reads the metrics and result-manifest files;
  // written by sumo-task.
  runMetrics: {
    readers: ['run-read', 'run-finalizer', 'comparison'],
    writers: ['sumo-task'],
  },
  runResultManifest: {
    readers: ['run-read', 'run-finalizer', 'comparison'],
    writers: ['sumo-task'],
  },
  runTrajectory: {
    readers: ['run-read', 'run-finalizer'],
    writers: ['sumo-task'],
  },
  // Signal-state chunks sit under the same `outputs/` pattern as trajectories.
  runSignalState: {
    readers: ['run-read', 'run-finalizer'],
    writers: ['sumo-task'],
  },

  // AI proposal/result artifact: read by approval; written by both AI workers.
  // Any other run output object (runOutputKey): same outputs/ pattern as the
  // kinds above; read by run-read / run-finalizer, written by sumo-task.
  runOutput: {
    readers: ['run-read', 'run-finalizer'],
    writers: ['sumo-task'],
  },
  aiResult: {
    readers: ['approval'],
    writers: ['planning-worker', 'evaluation-worker', 'helper'],
  },
  // Evaluation report (evaluationReportKey): read by approval; only evaluation-worker writes it.
  evaluationReport: {
    readers: ['approval'],
    writers: ['evaluation-worker'],
  },

  // Demand revision artifacts: read by run-validator / sumo-task over the whole
  // demand/ pattern; version / run-create / comparison additionally read the
  // manifest; artifact-access additionally reads od-inputs; written by
  // demand-build-task.
  demandManifest: {
    readers: ['run-validator', 'sumo-task', 'version', 'run-create', 'comparison'],
    writers: ['demand-build-task'],
  },
  demandOdInputs: {
    readers: ['run-validator', 'sumo-task', 'artifact-access'],
    writers: ['demand-build-task'],
  },
  demandVtypes: {
    readers: ['run-validator', 'sumo-task'],
    writers: ['demand-build-task'],
  },
  demandTrips: {
    readers: ['run-validator', 'sumo-task'],
    writers: ['demand-build-task'],
  },
  demandRoutes: {
    readers: ['run-validator', 'sumo-task'],
    writers: ['demand-build-task'],
  },

  // Demand-build inputs: read and written by the demand pipeline.
  demandBuildInputs: {
    readers: ['demand-build-task'],
    writers: ['default-demand', 'default-demand-trigger', 'demand-input'],
  },

  // Zone set artifacts: read by artifact-access / zone-set / demand-build-task;
  // demand-input additionally reads the manifest; written by zone-set.
  zoneSetGeojson: {
    readers: [
      'artifact-access',
      'zone-set',
      'demand-build-task',
      'default-demand',
      'default-demand-trigger',
    ],
    writers: ['zone-set', 'default-demand', 'default-demand-trigger'],
  },
  zoneSetTaz: {
    readers: [
      'artifact-access',
      'zone-set',
      'demand-build-task',
      'default-demand',
      'default-demand-trigger',
    ],
    writers: ['zone-set', 'default-demand', 'default-demand-trigger'],
  },
  zoneSetManifest: {
    readers: [
      'artifact-access',
      'zone-set',
      'demand-build-task',
      'demand-input',
      'default-demand',
      'default-demand-trigger',
    ],
    writers: ['zone-set', 'default-demand', 'default-demand-trigger'],
  },

  // Comparison result: read by comparison and evaluation-worker; written by
  // comparison.
  comparisonResult: {
    readers: ['comparison', 'evaluation-worker'],
    writers: ['comparison'],
  },
  // Citywide transit catalog (DC-47, IR-043): read-only presign by artifact-access;
  // published offline, so no role writes it, and it is not under `projects/`.
  transitCatalogManifest: { readers: ['artifact-access'], writers: [] },
  transitCatalogRoutesDisplay: { readers: ['artifact-access'], writers: [] },
  transitCatalogTerminalsDisplay: { readers: ['artifact-access'], writers: [] },
  // IR-044: read by network prep only (catalog route injection); published offline.
  transitCatalogOriginalRoutes: { readers: ['network-prep-task'], writers: [] },
  transitStopCatalogManifest: { readers: ['network-prep-task'], writers: [] },
  transitStopCatalogStops: { readers: ['network-prep-task'], writers: [] },
};
const TRANSIT_KINDS = new Set<S3KeyKind>([
  'transitCatalogManifest',
  'transitCatalogRoutesDisplay',
  'transitCatalogTerminalsDisplay',
  'transitCatalogOriginalRoutes',
  'transitStopCatalogManifest',
  'transitStopCatalogStops',
]);

/** The expected delete-owner set for a key kind (Property 12 delete rule). */
function expectedDeleters(kind: S3KeyKind): RoleId[] {
  // Transit catalog keys are outside `projects/*`: no role may delete them.
  if (TRANSIT_KINDS.has(kind)) return [];
  const roles = new Set<RoleId>([PROJECT_DELETE_WORKER]);
  if (ORPHAN_SWEEPER_KINDS.has(kind)) roles.add('orphan-sweeper');
  for (const role of SELF_CLEANUP_DELETER[kind] ?? []) roles.add(role);
  return [...roles].sort();
}

// --- Key builders driven by the contracts arbitraries ----------------------
//
// One entry per S3 key kind: an arbitrary that generates a concrete key via the
// public `@simtj/contracts` Key_Builder, using the `@simtj/contracts/testing`
// ID arbitraries for the builder arguments (the run-input `name` and trajectory
// `chunkIndex` are not ID-shaped, so small valid arbitraries are used for them).

const networkArgsArb = fc.record({
  projectId: projectIdArbitrary,
  areaId: areaIdArbitrary,
  networkRevisionId: networkRevisionIdArbitrary,
});
const scenarioArgsArb = fc.record({
  projectId: projectIdArbitrary,
  scenarioId: scenarioIdArbitrary,
  scenarioVersionId: versionIdArbitrary,
});
const runArgsArb = fc.record({ projectId: projectIdArbitrary, runId: runIdArbitrary });
const demandArgsArb = fc.record({
  projectId: projectIdArbitrary,
  demandRevisionId: demandRevisionIdArbitrary,
});
const zoneSetArgsArb = fc.record({
  projectId: projectIdArbitrary,
  areaId: areaIdArbitrary,
  zoneSetRevisionId: zoneSetRevisionIdArbitrary,
});

/** A valid run-input object name: `^[a-z0-9][a-z0-9._-]{0,127}$`, no `..`. */
const runInputNameArb = fc
  .stringMatching(/^[a-z0-9][a-z0-9._-]{0,16}$/)
  .filter((name) => !name.includes('..'));

/** A valid run output name: the input name rule, minus the reserved output names. */
const runOutputNameArb = runInputNameArb.filter(
  (name) =>
    name !== 'manifest.json' && name !== 'metrics.json' && !name.startsWith('trajectories-'),
);
const catalogArgsArb = fc.record({
  catalogVersion: fc.stringMatching(/^[0-9a-f]{12}$/).map((hex) => `transit-catalog-${hex}`),
});
const stopCatalogArgsArb = fc.record({
  stopCatalogVersion: fc.stringMatching(/^[0-9a-f]{12}$/).map((hex) => `transit-stops-${hex}`),
});
const KEY_ARBS: Record<S3KeyKind, fc.Arbitrary<string>> = {
  networkBoundary: networkArgsArb.map(networkBoundaryKey),
  networkSourceOsm: networkArgsArb.map(networkSourceOsmKey),
  networkRoads: networkArgsArb.map(networkRoadsKey),
  networkSidewalks: networkArgsArb.map(networkSidewalksKey),
  networkNetXml: networkArgsArb.map(networkNetXmlKey),
  networkManifest: networkArgsArb.map(networkManifestKey),
  networkConversionSettings: networkArgsArb.map(networkConversionSettingsKey),
  networkIdMapping: networkArgsArb.map(networkIdMappingKey),
  networkIdIndex: networkArgsArb.map(networkIdIndexKey),
  networkFeatureIndex: networkArgsArb.map(networkFeatureIndexKey),
  networkGeometry: networkArgsArb.map(networkGeometryKey),
  scenarioInterventions: scenarioArgsArb.map(scenarioInterventionsKey),
  scenarioManifest: scenarioArgsArb.map(scenarioManifestKey),
  runInput: fc
    .tuple(runArgsArb, runInputNameArb)
    .map(([args, name]) => runInputKey({ ...args, name })),
  runMetrics: runArgsArb.map(runMetricsKey),
  runResultManifest: runArgsArb.map(runResultManifestKey),
  runTrajectory: fc
    .tuple(runArgsArb, fc.integer({ min: 1, max: 9999 }))
    .map(([args, chunkIndex]) => runTrajectoryKey({ ...args, chunkIndex })),
  runSignalState: fc
    .tuple(runArgsArb, fc.integer({ min: 1, max: 9999 }))
    .map(([args, chunkIndex]) => signalStateChunkKey({ ...args, chunkIndex })),
  runOutput: fc
    .tuple(runArgsArb, runOutputNameArb)
    .map(([args, name]) => runOutputKey({ ...args, name })),
  aiResult: fc
    .record({ projectId: projectIdArbitrary, requestId: evaluationRequestIdArbitrary })
    .map(aiResultKey),
  evaluationReport: fc
    .record({ projectId: projectIdArbitrary, reportId: reportIdArbitrary })
    .map(evaluationReportKey),
  demandManifest: demandArgsArb.map(demandManifestKey),
  demandOdInputs: demandArgsArb.map(demandOdInputsKey),
  demandVtypes: demandArgsArb.map(demandVtypesKey),
  demandTrips: demandArgsArb.map(demandTripsKey),
  demandRoutes: demandArgsArb.map(demandRoutesKey),
  demandBuildInputs: fc
    .record({ projectId: projectIdArbitrary, demandBuildId: demandBuildIdArbitrary })
    .map(demandBuildInputsKey),
  zoneSetGeojson: zoneSetArgsArb.map(zoneSetGeojsonKey),
  zoneSetTaz: zoneSetArgsArb.map(zoneSetTazKey),
  zoneSetManifest: zoneSetArgsArb.map(zoneSetManifestKey),
  comparisonResult: fc
    .record({ projectId: projectIdArbitrary, comparisonId: comparisonIdArbitrary })
    .map(comparisonResultKey),
  transitCatalogManifest: catalogArgsArb.map(transitCatalogManifestKey),
  transitCatalogRoutesDisplay: catalogArgsArb.map(transitCatalogRoutesDisplayKey),
  transitCatalogTerminalsDisplay: catalogArgsArb.map(transitCatalogTerminalsDisplayKey),
  transitCatalogOriginalRoutes: catalogArgsArb.map(transitCatalogOriginalRoutesKey),
  transitStopCatalogManifest: stopCatalogArgsArb.map(transitStopCatalogManifestKey),
  transitStopCatalogStops: stopCatalogArgsArb.map(transitStopCatalogStopsKey),
};

/**
 * One arbitrary over every S3 key kind, each yielding the kind alongside a
 * concrete key built by its `@simtj/contracts` Key_Builder. Picking the kind
 * inside a single arbitrary keeps the property flat (no nested `fc.assert`), so
 * the run budget and shrinking apply across all kinds at once.
 */
const kindAndKeyArb: fc.Arbitrary<{ kind: S3KeyKind; key: string }> = fc.oneof(
  ...(Object.keys(KEY_ARBS) as S3KeyKind[]).map((kind) =>
    KEY_ARBS[kind].map((key) => ({ kind, key })),
  ),
);

describe('Feature: infrastructure-security', () => {
  it('Property 12: Key_Builder keys are covered by exactly the owning roles (Validates: Requirements 2.11, 3.4, 3.14, 3.16, 22.6)', () => {
    fc.assert(
      fc.property(kindAndKeyArb, ({ kind, key }) => {
        const own = OWNERSHIP[kind];

        // GetObject: every declared reader's patterns match the key (subset).
        const getters = new Set(matchingRoles(GET_BY_ROLE, key));
        for (const reader of own.readers) {
          expect(
            getters.has(reader),
            `${kind}: declared reader ${reader} does not match key ${key}`,
          ).toBe(true);
        }

        // PutObject: the matching-role set equals the declared writer set exactly.
        expect(matchingRoles(PUT_BY_ROLE, key)).toEqual([...own.writers].sort());

        // DeleteObject: the matching-role set equals the exact delete-owner set.
        expect(matchingRoles(DELETE_BY_ROLE, key)).toEqual(expectedDeleters(kind));
      }),
    );
  });
});
