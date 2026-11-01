// ProjectMembership (Requirements 23.8, 23.9, 23.33; design "Access control",
// DC-9). The stored item recording that one user is a member of one project. It
// is a document, so it carries `schemaVersion` (DC-9). It deliberately holds no
// `role`, `email` or `displayName`: a role is never stored per project (23.9),
// and the member view reads personal data from Cognito at read time (23.33). As
// a Strict_Object it rejects any undeclared property, so a stray `role` is
// rejected rather than silently stored.

import { z } from 'zod';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';

export const ProjectMembershipSchema = z.strictObject({
  schemaVersion: schemaVersionField('ProjectMembership'),
  projectId: ID_SCHEMAS.prj,
  /** Cognito `sub` of the member (19.5). */
  userSub: UuidSchema,
  /** Cognito `sub` of the Admin or Scenario Admin who added the member (19.5). */
  addedBy: UuidSchema,
  addedAt: UtcTimestampSchema,
});

export type ProjectMembership = z.infer<typeof ProjectMembershipSchema>;
