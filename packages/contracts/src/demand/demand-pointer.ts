// DemandPointer (synthetic-demand gap X-01; geospatial-persistence X-03 assigns
// its ownership to `synthetic-demand`): the DynamoDB item
// `PROJECT#<projectId>` / `DEMAND#<demandRevisionId>` that points at an immutable
// demand revision manifest in S3. The index keys (`PK`, `SK`, `GSI1PK`, `GSI1SK`,
// `ProjectItemsPK`) are storage detail and are stripped before parsing; this
// contract is the document. `DemandPointerView` (api/views.ts) is the client view
// of the same item and stays separate.
//
// - `status` READY ⇔ `manifestS3Key` and `manifestChecksum` present (the manifest
//   was uploaded before the pointer, so a READY pointer always names it).
// - `status` FAILED ⇔ `failure` present. A FAILED pointer is written only for a
//   failure after the `demandRevisionId` was assigned (design SD-4), so it has no
//   manifest and carries only the stable error code.
// - `origin` is optional and absent means `USER`; `assumptionsVersion` is present exactly when `origin`
//   is `DEFAULT` (D-15, DC-43, RF-37).
// - `synthetic` is the literal `true` and `dataLabel` the literal
//   `SYNTHETIC_DEMAND`, so no pointer can describe demand as observed.
//
// Refinement (reported in field order, like RF-22): `/manifestS3Key`,
// `/manifestChecksum`, `/failure`, each `INVARIANT_VIOLATED`.

import { z } from 'zod';
import { SYNTHETIC_DEMAND } from '../constants/labels.js';
import { ErrorCodeSchema } from '../errors/envelope.js';
import { boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { originFields, refineOrigin } from './default-demand.js';

/** The two `DemandPointer` states: a published revision, or a failure after the ID was assigned. */
export const DEMAND_POINTER_STATUSES = ['READY', 'FAILED'] as const;

export type DemandPointerStatus = (typeof DEMAND_POINTER_STATUSES)[number];

export const DemandPointerStatusSchema = z.enum(DEMAND_POINTER_STATUSES);

/** `DemandPointer.failure`: the stable error code only; the detail lives in the `DemandBuild`. */
export const DemandPointerFailureSchema = z.strictObject({
  code: ErrorCodeSchema,
});

export type DemandPointerFailure = z.infer<typeof DemandPointerFailureSchema>;

const DemandPointerBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DemandPointer'),
  demandRevisionId: ID_SCHEMAS.demand,
  projectId: ID_SCHEMAS.prj,
  networkRevisionId: ID_SCHEMAS.net,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  demandBuildId: ID_SCHEMAS.dbuild,
  inputFingerprint: Sha256ChecksumSchema,
  status: DemandPointerStatusSchema,
  synthetic: z.literal(true),
  dataLabel: z.literal(SYNTHETIC_DEMAND),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  manifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
  manifestChecksum: Sha256ChecksumSchema.optional(),
  failure: DemandPointerFailureSchema.optional(),
  ...originFields,
});

export const DemandPointerSchema = DemandPointerBaseSchema.superRefine((value, ctx) => {
  const ready = value.status === 'READY';
  if (ready !== (value.manifestS3Key !== undefined)) {
    addRefinementIssue(
      ctx,
      ['manifestS3Key'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A manifest key is present exactly when the demand revision is ready.',
    );
  }
  if (ready !== (value.manifestChecksum !== undefined)) {
    addRefinementIssue(
      ctx,
      ['manifestChecksum'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A manifest checksum is present exactly when the demand revision is ready.',
    );
  }
  if ((value.status === 'FAILED') !== (value.failure !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the demand revision failed.',
    );
  }
  // RF-37 (D-15): `assumptionsVersion` follows `origin`.
  refineOrigin(value, ctx, false);
});

export type DemandPointer = z.infer<typeof DemandPointerSchema>;
