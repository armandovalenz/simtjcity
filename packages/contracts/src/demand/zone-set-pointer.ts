// ZoneSetPointer (geospatial-persistence gap X-03, DC-25): the DynamoDB item
// `PROJECT#<projectId>` / `ZONESET#<zoneSetRevisionId>` that points at an
// immutable zone set manifest in S3. A pointer exists only for a zone set that
// is `READY` (the S3 artifacts are written first, then this pointer), so
// `status` is the single value `READY`, as for `ScenarioVersion` (DC-6). It is a
// stored document, so it carries `schemaVersion`.
//
// `parentZoneSetRevisionId` is null for the first revision of an area's zones.

import { z } from 'zod';
import { boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { originFields, refineOrigin } from './default-demand.js';

const ZoneSetPointerBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ZoneSetPointer'),
  projectId: ID_SCHEMAS.prj,
  areaId: ID_SCHEMAS.area,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  parentZoneSetRevisionId: ID_SCHEMAS.zones.nullable(),
  networkRevisionId: ID_SCHEMAS.net,
  manifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  manifestChecksum: Sha256ChecksumSchema,
  status: z.literal('READY'),
  createdBy: UuidSchema,
  createdAt: UtcTimestampSchema,
  ...originFields,
});

/** RF-37 (D-15): `origin` absent means `USER`; a `DEFAULT` pointer has the version and the system actor. */
export const ZoneSetPointerSchema = ZoneSetPointerBaseSchema.superRefine((value, ctx) => {
  refineOrigin(value, ctx, true);
});

export type ZoneSetPointer = z.infer<typeof ZoneSetPointerSchema>;
