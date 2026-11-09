// Project access loader (Requirements 6.4 to 6.9, 29.3, 29.9, 29.10; GP-22).
// One consistent `BatchGetItem`, no membership cache (6.6).
import { projectDeletionRecordKey } from '@simtj/contracts';
import type { Role } from '@simtj/contracts';
import type { Db } from '../ports/db.js';
import type { Key } from '../ports/types.js';
import { membershipKey, projectKey } from '../store/items.js';

export interface ProjectAccess {
  readonly projectExists: boolean;
  readonly isMember: boolean;
}

export interface LoadProjectAccessInput {
  readonly projectId: string;
  readonly sub: string;
  readonly role: Role;
  /**
   * The two deletion routes (29.3, 29.9): also read the Project_Deletion_Record,
   * treat either item as existing and ignore the `deleting` flag.
   */
  readonly deletionVariant?: boolean;
}

/**
 * Reads `PROJECT#p/META`, then `MEMBER#sub` for a non-Admin (an Admin never
 * reads a `MEMBER#` key, 6.5), and with the deletion variant the deletion
 * record. A `Project` with `deleting = true` counts as absent (GP-22) except in
 * the deletion variant.
 */
export async function loadProjectAccess(
  db: Db,
  input: LoadProjectAccessInput,
): Promise<ProjectAccess> {
  const isAdmin = input.role === 'simtj-admin';
  const deletion = input.deletionVariant === true;

  const keys: Key[] = [projectKey(input.projectId)];
  if (deletion) keys.push(projectDeletionRecordKey({ projectId: input.projectId }));
  if (!isAdmin) keys.push(membershipKey(input.projectId, input.sub));

  const items = await db.batchGet(keys, { consistent: true });
  let next = 0;
  const project = items[next++] ?? null;
  const record = deletion ? (items[next++] ?? null) : null;
  const member = isAdmin ? null : (items[next++] ?? null);

  const projectExists = deletion
    ? project !== null || record !== null
    : project !== null && project['deleting'] !== true;
  return { projectExists, isMember: member !== null };
}
