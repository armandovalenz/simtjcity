// The mechanical patch set validation behind createVersion (4.4, X-07). The
// Version_Service calls it through the `PatchSetValidator` port so the domain
// code never imports the engine, and a test can inject a deterministic fake.
//
// `enginePatchSetValidator` is the production adapter over
// `@simtj/scenario-engine` (`buildNetworkContext`, `validatePatchSet`, 2d-editor
// design "Validation pipeline"). Those exports are owned by the `2d-editor`
// spec and are not published yet, so the adapter resolves them at call time and
// FAILS CLOSED with `INTERNAL_ERROR` while they are missing. It never reports a
// patch set as valid without having validated it.
import type { NetworkIdIndex, PatchSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';
import * as scenarioEngine from '@simtj/scenario-engine';
import { DomainError } from '../http/errors.js';

/** One validation finding (2d-editor `ValidationIssue`, the fields this service reads). */
export interface PatchSetIssue {
  readonly code: string;
  readonly severity: 'ERROR' | 'WARNING';
  readonly message: string;
  readonly opId?: string;
  readonly affectedIds: readonly string[];
}

/** Returns every issue; the caller stops on any `ERROR`. */
export type PatchSetValidator = (
  patchSet: PatchSet,
  networkIdIndex: NetworkIdIndex,
  roads: RoadsFeatureCollection,
) => readonly PatchSetIssue[];

interface EngineExports {
  readonly buildNetworkContext?: (
    index: NetworkIdIndex,
    roads: RoadsFeatureCollection,
  ) => { ok: true; context: unknown } | { ok: false; errors: unknown };
  readonly validatePatchSet?: (
    patchSet: unknown,
    context: unknown,
  ) => { issues: readonly PatchSetIssue[] };
}

export const enginePatchSetValidator: PatchSetValidator = (patchSet, index, roads) => {
  const engine = scenarioEngine as unknown as EngineExports;
  if (
    typeof engine.buildNetworkContext !== 'function' ||
    typeof engine.validatePatchSet !== 'function'
  ) {
    throw new DomainError('INTERNAL_ERROR');
  }
  const built = engine.buildNetworkContext(index, roads);
  // A stored network whose two documents disagree is a server fault, not a bad request.
  if (!built.ok) throw new DomainError('INTERNAL_ERROR');
  return engine.validatePatchSet(patchSet, built.context).issues;
};
