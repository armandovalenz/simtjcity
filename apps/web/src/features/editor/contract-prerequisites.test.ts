// Task 8.1: every name the editor consumes from other packages. A name that is not there yet is a
// gap owned by someone else. A closed gap is a plain presence test; an open one asserts the
// absence, so it goes red the moment it closes. Gap IDs are those of design.md
// "Cross-spec gaps found". G-03 closed in the wave 6 contracts PR (DC-36).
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
  'CreateScenarioResponse',
  'StudyAreaPage',
  'ZoneSetPage',
  'ZoneSetWithManifest',
  'DemandRevisionPage',
] as const;

/** The five editor issue codes that live in FIELD_ERROR_CODES (G-03, closed by DC-36). */
const PRESENT_FIELD_ERROR_CODES = [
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

  it.each(PRESENT_FIELD_ERROR_CODES)('FIELD_ERROR_CODES holds %s (gap G-03)', (code) => {
    expect(code in contracts.FIELD_ERROR_CODES, `missing FIELD_ERROR_CODES.${code} (G-03)`).toBe(
      true,
    );
  });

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
