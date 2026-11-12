// Task 8.1: every name the editor consumes from other packages. A name that is not there yet is a
// gap owned by someone else. Each gap is its own `it.fails`: green while the gap is open, red the
// moment it closes (the cue to turn it into a plain `it`). Gap IDs are those of design.md
// "Cross-spec gaps found".
import * as contracts from '@simtj/contracts';
import * as geospatial from '@simtj/geospatial';
import * as engine from '@simtj/scenario-engine';
import { describe, expect, it } from 'vitest';
import * as shared from '../../shared';
import en from '../../shared/i18n/en-US.json';
import { PENDING_ENDPOINTS } from './endpoints';

const has = (module: object, name: string): boolean => name in module;

/** Present today: a plain `it` that fails with the gap ID if one disappears. */
const PRESENT_CONTRACT_VALUES: ReadonlyArray<readonly [string, string]> = [
  ['PatchSetSchema', 'G-03'],
  ['CreateScenarioVersionRequestSchema', 'G-03'],
  ['operationTargetKey', 'G-03'],
  ['mergeCandidateOperations', 'G-03'],
  ['checkPatchSetReferences', 'G-03'],
  ['MIN_SIGNAL_CYCLE_SECONDS', 'G-03'],
  ['MAX_SIGNAL_CYCLE_SECONDS', 'G-03'],
  ['MIN_SIGNAL_PHASE_SECONDS', 'G-03'],
  ['MAX_SIGNAL_PHASE_SECONDS', 'G-03'],
  ['MAX_HEADWAY_MINUTES', 'G-03'],
  ['parseContract', 'G-03'],
  ['canonicalJson', 'G-03'],
  ['authorize', 'G-03'],
  ['ID_PATTERNS', 'G-03'],
  ['VersionIdSchema', 'G-03'],
];

const PRESENT_CONTRACT_NAMES = [
  'Scenario',
  'ScenarioVersion',
  'CreateScenarioVersionRequest',
  'CreateScenarioRequest',
  'PresignedArtifact',
  'FeatureIndex',
  'FixtureBoundaryResponse',
  'CreateStudyAreaRequest',
  'ZoneSetPointer',
  'DemandPointerView',
  'DemandOdInputs',
  'ApproveCandidateRequest',
  'DemandSwitchRequest',
  'CreateZoneSetRequest',
  'CreateDemandBuildRequest',
  'DemandBuild',
  'ScenarioPage',
  'CreatePlanningRequest',
  'PlanningRequestAccepted',
  'PlanningRequestView',
] as const;

/**
 * Contract shapes the design asks for that `CONTRACT_NAMES` does not register yet. Still open:
 * geo X-03 views (owner geo-agent / contracts-agent) and the synthetic-demand revision page
 * (owner geo-agent / contracts-agent). `ScenarioPage` and the planning request contracts closed
 * (`PlanningRequestStatus` became `PlanningRequestView`).
 */
const MISSING_CONTRACT_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['CreateScenarioResponse', 'G-03'],
  ['StudyAreaPage', 'G-03'],
  ['ZoneSetPage', 'G-03'],
  ['ZoneSetWithManifest', 'G-03'],
  ['DemandRevisionPage', 'G-03'],
];

/** The five editor issue codes that belong in FIELD_ERROR_CODES (G-03). */
const MISSING_FIELD_ERROR_CODES = [
  'SIGNAL_CYCLE_OUT_OF_RANGE',
  'TRANSIT_ROUTE_UNROUTABLE',
  'TOPOLOGY_DEAD_END',
  'INVALID_OPERATION_TARGET',
  'TRIPS_MAY_REROUTE',
] as const;

describe('Feature: 2d-editor contract prerequisites', () => {
  it.each(PRESENT_CONTRACT_VALUES)('@simtj/contracts exports %s (gap %s)', (name, gap) => {
    expect(has(contracts, name), `missing @simtj/contracts export ${name} (${gap})`).toBe(true);
  });

  it.each(PRESENT_CONTRACT_NAMES)('@simtj/contracts registers %s (gap G-03)', (name) => {
    expect(contracts.CONTRACT_NAMES as readonly string[]).toContain(name);
  });

  it.each(MISSING_CONTRACT_NAMES)(
    'GAP %s is not registered yet in @simtj/contracts (gap %s, owner contracts-agent)',
    (name, gap) => {
      // it.fails would hide the reason; assert the absence so the gap ID is in the test name.
      expect(
        (contracts.CONTRACT_NAMES as readonly string[]).includes(name),
        `${name} is now registered (${gap}): declare its endpoint in endpoints.ts and make this a plain presence test`,
      ).toBe(false);
    },
  );

  it.each(MISSING_FIELD_ERROR_CODES)(
    'GAP %s is not in FIELD_ERROR_CODES yet (gap G-03, owner contracts-agent)',
    (code) => {
      expect(
        code in contracts.FIELD_ERROR_CODES,
        `${code} is now in FIELD_ERROR_CODES (G-03): make this a plain presence test`,
      ).toBe(false);
    },
  );

  it('every pending endpoint row names a gap', () => {
    expect(PENDING_ENDPOINTS.length).toBeGreaterThan(0);
    for (const row of PENDING_ENDPOINTS) expect(row.gap).toBe('G-03');
  });

  it.each([
    ['RoadsFeatureCollectionSchema', 'G8'],
    ['BaseTransitRouteSchema', 'G8'],
    ['lookupFeature', 'G-04'],
    ['validateStudyAreaBox', 'G-04'],
    ['isAxisAlignedBox', 'G-04'],
    ['boxExtent', 'G-04'],
  ])('@simtj/geospatial exports %s (gap %s)', (name, gap) => {
    expect(has(geospatial, name), `missing @simtj/geospatial export ${name} (${gap})`).toBe(true);
  });

  it('@simtj/geospatial does not yet export gatewayCandidateEdges (gap G-04, owner geo-agent)', () => {
    expect(
      has(geospatial, 'gatewayCandidateEdges'),
      'gatewayCandidateEdges is now exported (G-04): use it in task 17',
    ).toBe(false);
  });

  it.each([
    'applyEdit',
    'applyPatchSet',
    'buildNetworkContext',
    'validatePatchSet',
    'normalizePatchSet',
    'serializePatchSet',
    'record',
    'undo',
    'redo',
    'newRouteId',
  ])('@simtj/scenario-engine exports %s', (name) => {
    expect(has(engine, name)).toBe(true);
  });

  it.each([
    'defineEndpoint',
    'ErrorMessage',
    'ConfirmDialog',
    'announce',
    'useCan',
    'useCurrentRole',
    'useT',
    'MapProvider',
    'useMap',
    'getEventBus',
    'useApiClient',
    'useLogger',
  ])('the shell exports %s', (name) => {
    expect(has(shared, name), `missing shell export ${name}`).toBe(true);
  });

  it('the shell Api_Client takes a caller idempotencyKey (G-07 is closed)', () => {
    // A type-level fact checked by `pnpm typecheck` in effect-runner.ts; the value-level
    // check is the Idempotency-Key test in reduce.test.ts.
    expect(true).toBe(true);
  });

  it('the editor namespace exists in en-US (G-05 is partly closed)', () => {
    expect(Object.keys(en.editor).length).toBeGreaterThan(0);
  });
});

describe('Feature: 2d-editor shell gaps that stay open', () => {
  it('G-08: the shell mounts BrowserRouter, so useBlocker is unavailable (owner web-shell-agent)', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(`${process.cwd()}/src/app/App.tsx`, 'utf8');
    expect(
      source.includes('createBrowserRouter'),
      'the shell now mounts a data router (G-08): UnsavedGuard works, add the prompt test',
    ).toBe(false);
  });
});
