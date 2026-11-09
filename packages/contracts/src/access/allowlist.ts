// Allowlist contracts (Requirements 23.24, 23.25, 23.26, 23.27, 23.28, 23.29;
// design "Access control", RF-26, DC-9). `AllowlistUser` is the view of one user
// an Admin has admitted to the Cognito passwordless email OTP sign-in (D-03).
// `CreateAllowlistUserRequest` and `ChangeRoleRequest` are API request bodies.
// None carries `schemaVersion` (DC-9): the allowlist item lives behind the
// allowlist API, not as an S3 or DynamoDB document this package reads.
//
// `email` is the `Email` primitive (RF-26): lowercase, at most MAX_EMAIL_LENGTH
// characters with a local part of at most MAX_EMAIL_LOCAL_PART_LENGTH, so an
// uppercase, over-long or over-long-local-part address is rejected at `/email`
// (23.28). `role` is a Role enum, so a value that is not a Role is rejected at
// `/role` (23.29).

import { z } from 'zod';
import { EmailSchema } from '../primitives/email.js';
import { UuidSchema } from '../primitives/ids.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { ROLES } from './roles.js';

/** A Role value (23.1); a non-Role value is rejected as an invalid enum (23.29). */
export const RoleSchema = z.enum(ROLES);

/**
 * Cognito `UserStatusType` values (X-05, 25.3). The Admin sees the status the
 * user pool reports, for example `FORCE_CHANGE_PASSWORD` for a user who has not
 * signed in yet.
 */
export const USER_STATUSES = [
  'UNCONFIRMED',
  'CONFIRMED',
  'ARCHIVED',
  'COMPROMISED',
  'UNKNOWN',
  'RESET_REQUIRED',
  'FORCE_CHANGE_PASSWORD',
  'EXTERNAL_PROVIDER',
] as const;

export type UserStatus = (typeof USER_STATUSES)[number];

export const UserStatusSchema = z.enum(USER_STATUSES);

export const AllowlistUserSchema = z.strictObject({
  /** Cognito `sub` of the user (19.5). */
  userSub: UuidSchema,
  email: EmailSchema,
  role: RoleSchema,
  enabled: z.boolean(),
  userStatus: UserStatusSchema,
  createdAt: UtcTimestampSchema,
  lastSignInAt: UtcTimestampSchema.optional(),
});

export type AllowlistUser = z.infer<typeof AllowlistUserSchema>;

export const CreateAllowlistUserRequestSchema = z.strictObject({
  email: EmailSchema,
  role: RoleSchema,
});

export type CreateAllowlistUserRequest = z.infer<typeof CreateAllowlistUserRequestSchema>;

export const ChangeRoleRequestSchema = z.strictObject({
  role: RoleSchema,
});

export type ChangeRoleRequest = z.infer<typeof ChangeRoleRequestSchema>;
