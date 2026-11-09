// PatchValidator port: the Patch_Set_Validator of `@simtj/scenario-engine` seen from the
// run-validator. The handler depends on this interface only; the adapter in
// `adapters/scenario-engine.ts` wraps `buildNetworkContext` and `validatePatchSet`.
import type { NetworkIdIndex, PatchSet } from '@simtj/contracts';
import type { RoadsFeatureCollection } from '@simtj/geospatial';

export interface PatchValidationIssue {
  readonly code: string;
  readonly severity: 'ERROR' | 'WARNING';
  readonly opId?: string;
  readonly affectedIds: readonly string[];
}

export type PatchValidationOutcome =
  /** The Network_Id_Index and the roads document disagree: a stored defect, not a user error. */
  | { readonly kind: 'CONTEXT_INVALID' }
  | { readonly kind: 'ISSUES'; readonly issues: readonly PatchValidationIssue[] };

export interface PatchValidator {
  validate(input: {
    readonly patchSet: PatchSet;
    readonly index: NetworkIdIndex;
    readonly roads: RoadsFeatureCollection;
  }): PatchValidationOutcome;
}
