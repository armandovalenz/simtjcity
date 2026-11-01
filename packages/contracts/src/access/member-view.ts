// Project member view contracts (Requirements 23.30, 23.31, 23.32; design
// "Access control", DC-9). `ProjectMemberView` is one item of the
// `GET /projects/{projectId}/members` response, assembled server-side by joining
// a stored `ProjectMembership` (which carries no personal data, 23.33) with the
// member's Cognito attributes. `email`, `displayName` and `role` are required
// keys that may each be `null`, so the API reports a missing Cognito attribute or
// a user in no Role group as `null` instead of inventing a value (23.31).
// `ProjectMemberListResponse` is the paginated list. Neither carries
// `schemaVersion` (DC-9): both are response views.

import { z } from 'zod';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { EmailSchema } from '../primitives/email.js';
import { UuidSchema } from '../primitives/ids.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { RoleSchema } from './allowlist.js';

/** A Cognito display name: 1 to MAX_NAME_LENGTH characters (23.30). */
export const DisplayNameSchema = boundedString('MAX_NAME_LENGTH', { min: 1 });

export const ProjectMemberViewSchema = z.strictObject({
  /** Cognito `sub` of the member (19.5, 23.8). */
  userSub: UuidSchema,
  /** The member's Cognito email, or `null` when Cognito has none (23.31). */
  email: EmailSchema.nullable(),
  /** The member's Cognito display name, or `null` when Cognito has none (23.31). */
  displayName: DisplayNameSchema.nullable(),
  /** The member's resolved Role, or `null` when the user is in no Role group (23.31). */
  role: RoleSchema.nullable(),
  /** Cognito `sub` of whoever added the member (19.5, 23.8). */
  addedBy: UuidSchema,
  addedAt: UtcTimestampSchema,
});

export type ProjectMemberView = z.infer<typeof ProjectMemberViewSchema>;

/** An opaque pagination cursor: at most MAX_CURSOR_LENGTH characters (23.32). */
export const CursorSchema = boundedString('MAX_CURSOR_LENGTH');

export const ProjectMemberListResponseSchema = z.strictObject({
  items: boundedArray(ProjectMemberViewSchema, 'MAX_MEMBERS_PAGE'),
  nextCursor: CursorSchema.nullable(),
});

export type ProjectMemberListResponse = z.infer<typeof ProjectMemberListResponseSchema>;
