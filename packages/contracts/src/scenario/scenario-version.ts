// Scenario, scenario version and the version creation request (Requirements
// 1.1, 1.8, 4.1–4.4, 4.9, 4.10, 9.7, 19.2, 24.32; design "Scenario, patch set,
// version", DC-6, RF-04, RF-24). A `Scenario` is a named line of versions over
// one study area; a `ScenarioVersion` is one immutable saved state of that
// scenario, pointing at an exact network revision, demand revision and patch set
// (`interventions.json`). Both are documents, so they carry `schemaVersion`.
//
// `createdBy` is a union on `kind`: a `USER` version names the user who saved it,
// an `AI_APPROVED` version additionally names the proposal and candidate it came
// from, so an AI-originated version always names the approving user (4.3).
//
// Refinements on `ScenarioVersion`:
// - RF-04 (4.2): `parentVersionId` is null exactly when `versionId` is `v000001`;
//   otherwise it must be lower than `versionId` in numeric order. Reported at
//   `/parentVersionId` with field code INVARIANT_VIOLATED.
// - RF-24 (24.32): when a `demandSwitch` is present, its `toDemandRevisionId`
//   equals the version's `demandRevisionId`. Reported at
//   `/demandSwitch/toDemandRevisionId`.
//
// `checkVersionMatchesPatchSet(version, patchSet)` (4.9, 4.10) is a pure helper,
// not a schema: it checks a network mismatch first (path `/networkRevisionId`),
// then an `operationCount` mismatch (path `/operationCount`). It is kept pure so
// the approval endpoint and the version service can call it without I/O.

import { z } from 'zod';
import { boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import {
  CandidateIdSchema,
  ID_SCHEMAS,
  UuidSchema,
  VersionIdSchema,
  compareVersionIds,
} from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { DemandSwitchSchema } from '../demand/demand-inputs.js';
import { PatchSetSchema } from './patch-set.js';
import type { PatchSet } from './patch-set.js';

/** The two kinds of version origin (4.3). */
export const CREATED_BY_KINDS = ['USER', 'AI_APPROVED'] as const;

export type CreatedByKind = (typeof CREATED_BY_KINDS)[number];

/** A version saved directly by a user: `{ kind: "USER", userId }` (4.3). */
export const CreatedByUserSchema = z.strictObject({
  kind: z.literal('USER'),
  userId: UuidSchema,
});

/**
 * A version saved by approving an AI proposal candidate:
 * `{ kind: "AI_APPROVED", userId, proposalId, candidateId }`. `userId` is the
 * approving user, so an AI-originated version always names a human (4.3).
 */
export const CreatedByAiApprovedSchema = z.strictObject({
  kind: z.literal('AI_APPROVED'),
  userId: UuidSchema,
  proposalId: ID_SCHEMAS.prop,
  candidateId: CandidateIdSchema,
});

/**
 * `createdBy` (4.3): a `USER` or an `AI_APPROVED` origin, discriminated on
 * `kind`. An unknown `kind` fails the discriminator; the adapter reports
 * INVALID_ENUM at `/createdBy/kind`. The generator emits
 * `discriminator: { propertyName: "kind" }`.
 */
export const CreatedBySchema = z.discriminatedUnion('kind', [
  CreatedByUserSchema,
  CreatedByAiApprovedSchema,
]);

export type CreatedBy = z.infer<typeof CreatedBySchema>;

/**
 * A `Scenario` (design): a named line of versions over one study area, with its
 * current head version. It carries `schemaVersion`.
 */
export const ScenarioSchema = z.strictObject({
  schemaVersion: schemaVersionField('Scenario'),
  scenarioId: ID_SCHEMAS.scn,
  projectId: ID_SCHEMAS.prj,
  areaId: ID_SCHEMAS.area,
  /** The network revision every version of this scenario is built on (X-02). */
  networkRevisionId: ID_SCHEMAS.net,
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  headVersionId: VersionIdSchema,
  /** Cognito `sub` of the creator; an audit field only, never an access check (X-02). */
  createdBy: UuidSchema,
  createdAt: UtcTimestampSchema,
});

export type Scenario = z.infer<typeof ScenarioSchema>;

const ScenarioVersionBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ScenarioVersion'),
  versionId: VersionIdSchema,
  scenarioId: ID_SCHEMAS.scn,
  projectId: ID_SCHEMAS.prj,
  /** `null` exactly for the first version `v000001`; otherwise a lower version (RF-04). */
  parentVersionId: VersionIdSchema.nullable(),
  networkRevisionId: ID_SCHEMAS.net,
  demandRevisionId: ID_SCHEMAS.demand,
  interventionsS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  /** `sha256:` plus 64 lowercase hex characters, over the stored `interventions.json` (4.4). */
  interventionsChecksum: Sha256ChecksumSchema,
  operationCount: boundedInt(0, 'MAX_OPERATIONS_PER_PATCH_SET'),
  createdBy: CreatedBySchema,
  createdAt: UtcTimestampSchema,
  /** One value, `READY`: a version is written only after mechanical validation (DC-6). */
  status: z.literal('READY'),
  /** Present only when this version switched its parent's demand revision (RF-24). */
  demandSwitch: DemandSwitchSchema.optional(),
});

/** `v000001`, the only version whose `parentVersionId` is `null` (RF-04). */
const FIRST_VERSION_ID = 'v000001';

/**
 * The `ScenarioVersion` Contract (4.1): the full field set with RF-04 and RF-24
 * applied in that order.
 *
 * - RF-04 (4.2): `parentVersionId` is null exactly for `v000001`; otherwise it is
 *   present and numerically lower than `versionId`. A null parent on a later
 *   version, a non-null parent on `v000001`, or a parent not lower than the
 *   version, is one INVARIANT_VIOLATED at `/parentVersionId`.
 * - RF-24 (24.32): a present `demandSwitch` has `toDemandRevisionId` equal to the
 *   version's `demandRevisionId`, else INVARIANT_VIOLATED at
 *   `/demandSwitch/toDemandRevisionId`.
 */
export const ScenarioVersionSchema = ScenarioVersionBaseSchema.superRefine((value, ctx) => {
  // RF-04 (4.2): parentVersionId null iff versionId is v000001; else parent < version.
  const isFirstVersion = value.versionId === FIRST_VERSION_ID;
  if (value.parentVersionId === null) {
    if (!isFirstVersion) {
      addRefinementIssue(
        ctx,
        ['parentVersionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Only the first version (v000001) may have a null parent.',
      );
    }
  } else if (isFirstVersion) {
    addRefinementIssue(
      ctx,
      ['parentVersionId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The first version (v000001) must have a null parent.',
    );
  } else if (compareVersionIds(value.parentVersionId, value.versionId) >= 0) {
    addRefinementIssue(
      ctx,
      ['parentVersionId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The parent version must be lower than this version.',
    );
  }

  // RF-24 (24.32): demandSwitch.toDemandRevisionId equals demandRevisionId.
  if (value.demandSwitch !== undefined) {
    if (value.demandSwitch.toDemandRevisionId !== value.demandRevisionId) {
      addRefinementIssue(
        ctx,
        ['demandSwitch', 'toDemandRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        "The demand switch target must equal this version's demand revision.",
      );
    }
  }
});

export type ScenarioVersion = z.infer<typeof ScenarioVersionSchema>;

/**
 * `CreateScenarioVersionRequest` (design; geospatial-persistence Requirement 4
 * criterion 1): the body of `POST …/scenarios/{scenarioId}/versions`. It holds
 * `parentVersionId`, `expectedHeadVersionId`, `demandRevisionId` and the
 * `patchSet`, and no `createdBy`, `role` or `status` field — the creator, the
 * caller's role and the lifecycle state are set server-side, so the strict
 * object rejects them as undeclared properties (1.8).
 */
export const CreateScenarioVersionRequestSchema = z.strictObject({
  parentVersionId: VersionIdSchema,
  expectedHeadVersionId: VersionIdSchema,
  demandRevisionId: ID_SCHEMAS.demand,
  patchSet: PatchSetSchema,
});

export type CreateScenarioVersionRequest = z.infer<typeof CreateScenarioVersionRequestSchema>;

/** A version/patch-set mismatch (4.9, 4.10): a stable code and the JSON Pointer path. */
export interface VersionPatchSetError {
  readonly code: 'NETWORK_REVISION_MISMATCH' | 'PATCH_SET_MISMATCH';
  readonly path: string;
}

/**
 * Checks that a `ScenarioVersion` and the `PatchSet` it points at agree (4.9,
 * 4.10). The network revision is checked first: when the version's
 * `networkRevisionId` differs from the patch set's `baseNetworkRevisionId`, the
 * result is `NETWORK_REVISION_MISMATCH` at `/networkRevisionId` and nothing else.
 * Otherwise, when `operationCount` differs from the number of operations in the
 * patch set, the result is `PATCH_SET_MISMATCH` at `/operationCount`. An empty
 * array means the version and patch set agree.
 *
 * Pure: no I/O, no clock, no environment.
 */
export function checkVersionMatchesPatchSet(
  version: ScenarioVersion,
  patchSet: PatchSet,
): VersionPatchSetError[] {
  if (version.networkRevisionId !== patchSet.baseNetworkRevisionId) {
    return [{ code: 'NETWORK_REVISION_MISMATCH', path: '/networkRevisionId' }];
  }
  if (version.operationCount !== patchSet.operations.length) {
    return [{ code: 'PATCH_SET_MISMATCH', path: '/operationCount' }];
  }
  return [];
}
