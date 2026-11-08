// API request bodies required by geospatial-persistence (gap X-03, DC-25). None
// carries `schemaVersion` (DC-9) and none carries an identity field: the caller,
// the creator and the role come from the verified token, so the strict objects
// reject `createdBy`, `userId` and `role` as undeclared properties (6.17).
//
// - `CreateStudyAreaRequest.boundary` is a general `Polygon`, not an
//   Axis_Aligned_Box, so a non-rectangle is reported by the Area_Service at
//   `/boundary` with `NOT_A_BOX` (1.8) instead of at `/boundary/coordinates/0`.
// - `CreateMembershipRequest` names the member by exactly one of `userSub` or
//   `email` (22.2). Both keys are optional in the shape and RF-36 requires
//   exactly one, with INVARIANT_VIOLATED at `/userSub` and `/email` when both are
//   missing and at `/email` when both are present. (A union of two strict objects
//   would give one root INVALID_TYPE in TypeScript but one issue per branch in
//   Pydantic, so the paths would differ between the languages.)

import { z } from 'zod';
import { EmailSchema } from '../primitives/email.js';
import { PolygonSchema } from '../primitives/geo.js';
import { ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { boundedString } from '../primitives/bounded.js';
import { addRefinementIssue } from '../primitives/refinement.js';

export const CreateStudyAreaRequestSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  boundary: PolygonSchema,
});

export type CreateStudyAreaRequest = z.infer<typeof CreateStudyAreaRequestSchema>;

export const CreateScenarioRequestSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  areaId: ID_SCHEMAS.area,
  demandRevisionId: ID_SCHEMAS.demand,
});

export type CreateScenarioRequest = z.infer<typeof CreateScenarioRequestSchema>;

export const CreateMembershipRequestSchema = z
  .strictObject({
    userSub: UuidSchema.optional(),
    email: EmailSchema.optional(),
  })
  .superRefine((value, ctx) => {
    // RF-36 (22.2): exactly one of userSub and email.
    const hasUserSub = value.userSub !== undefined;
    const hasEmail = value.email !== undefined;
    if (!hasUserSub && !hasEmail) {
      addRefinementIssue(
        ctx,
        ['userSub'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Name the member by userSub or email.',
      );
      addRefinementIssue(
        ctx,
        ['email'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Name the member by userSub or email.',
      );
    } else if (hasUserSub && hasEmail) {
      addRefinementIssue(
        ctx,
        ['email'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Name the member by userSub or email, not both.',
      );
    }
  });

export type CreateMembershipRequest = z.infer<typeof CreateMembershipRequestSchema>;

/**
 * Exactly `{ expectedHeadVersionId }` (23.4): `patchSet`, `operations` and
 * `parentVersionId` are undeclared, so an approval cannot smuggle in changes.
 */
export const ApproveCandidateRequestSchema = z.strictObject({
  expectedHeadVersionId: VersionIdSchema,
});

export type ApproveCandidateRequest = z.infer<typeof ApproveCandidateRequestSchema>;
