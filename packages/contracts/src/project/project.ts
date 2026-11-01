// Project contracts (Requirements 1.1, 1.8, 9.1, 9.2, 26.12, 26.13; design
// "Project, study area, network", DC-18). `Project` is the stored metadata item
// for one project; it is a document, so it carries `schemaVersion`.
//
// `createdBy` is an audit field only (9.2): project access is decided by
// Project_Membership and Role through the Authorizer, never by `createdBy`.
//
// `deleting` is an optional boolean with NO schema default (DC-18, 26.12):
// `geospatial-persistence` sets it to `true` when a deletion starts, and an
// absent `deleting` means `false`. Because there is no `.default(false)`, a
// stored project without `deleting` round-trips without it (1.6, 17.5). Readers
// call `isProjectDeleting` instead of reading the field directly.
//
// `CreateProjectRequest` holds only `name` (1.8, 26.13): the creator, the
// caller's role and lifecycle state are set server-side, and because the request
// is a Strict_Object a client-supplied `deleting`, `createdBy`, `role` or
// `status` is rejected as an undeclared property.

import { z } from 'zod';
import { boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';

/** A project name: 1 to MAX_NAME_LENGTH characters (9.1). */
export const ProjectNameSchema = boundedString('MAX_NAME_LENGTH', { min: 1 });

export const ProjectSchema = z.strictObject({
  schemaVersion: schemaVersionField('Project'),
  projectId: ID_SCHEMAS.prj,
  /** Cognito `sub` of the creating Admin; audit only, never an access check (9.1, 9.2). */
  createdBy: UuidSchema,
  name: ProjectNameSchema,
  createdAt: UtcTimestampSchema,
  /** `true` once a deletion starts; absent means `false`. No schema default (26.12, DC-18). */
  deleting: z.boolean().optional(),
});

export type Project = z.infer<typeof ProjectSchema>;

/**
 * Whether a project is being deleted (26.12, DC-18). Returns `true` only for
 * `deleting === true`; an absent `deleting` is `false`. This is the one way
 * readers should test the flag, so an absent field is never confused with
 * `false` stored explicitly.
 */
export function isProjectDeleting(project: Pick<Project, 'deleting'>): boolean {
  return project.deleting === true;
}

/** `POST /projects` body: only `name` (1.8, 26.13). */
export const CreateProjectRequestSchema = z.strictObject({
  name: ProjectNameSchema,
});

export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
