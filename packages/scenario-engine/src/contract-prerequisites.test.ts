// Feature: 2d-editor, task 1.1: every name the engine consumes from other packages exists.
// A missing name fails with its gap ID, so an unmet request to another owner is visible
// instead of surfacing later as a type error (G-03, G8).
import * as contracts from '@simtj/contracts';
import * as geospatial from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';

const CONTRACT_VALUES: ReadonlyArray<readonly [string, string]> = [
  ['PatchSetSchema', 'G-03'],
  ['OperationSchema', 'G-03'],
  ['ReverseDirectionSchema', 'G-03'],
  ['SetEdgeDirectionSchema', 'G-03'],
  ['SetSignalPhaseSchema', 'G-03'],
  ['UpsertTransitRouteSchema', 'G-03'],
  ['RemoveTransitRouteSchema', 'G-03'],
  ['NetworkIdIndexSchema', 'G-03'],
  ['checkPatchSetReferences', 'G-03'],
  ['operationTargetKey', 'G-03'],
  ['canonicalJson', 'G-03'],
  ['parseContract', 'G-03'],
  ['MAX_FIELD_ERRORS', 'G-03'],
  ['MAX_MESSAGE_LENGTH', 'G-03'],
  ['MIN_SIGNAL_CYCLE_SECONDS', 'G-03'],
  ['MAX_SIGNAL_CYCLE_SECONDS', 'G-03'],
];
const GEOSPATIAL_VALUES: ReadonlyArray<readonly [string, string]> = [
  ['RoadsFeatureCollectionSchema', 'G8'],
  ['BaseTransitRouteSchema', 'G8'],
];

describe('Feature: 2d-editor contract prerequisites', () => {
  it.each(CONTRACT_VALUES)('@simtj/contracts exports %s (gap %s)', (name, gap) => {
    expect(contracts, `missing @simtj/contracts export ${name} (${gap})`).toHaveProperty(name);
  });

  it.each(GEOSPATIAL_VALUES)('@simtj/geospatial exports %s (gap %s)', (name, gap) => {
    expect(geospatial, `missing @simtj/geospatial export ${name} (${gap})`).toHaveProperty(name);
  });

  it('exports the signal cycle bounds the engine checks (ED-3)', () => {
    expect([contracts.MIN_SIGNAL_CYCLE_SECONDS, contracts.MAX_SIGNAL_CYCLE_SECONDS]).toEqual([
      30, 300,
    ]);
  });
});
