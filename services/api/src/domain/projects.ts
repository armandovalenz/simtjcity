// Projects (Requirement 8; design "Domain handlers > Projects"). Pure domain code
// over the ports: no HTTP, no event.
import {
  CURRENT_SCHEMA_VERSION,
  ID_PATTERNS,
  UTC_TIMESTAMP_PATTERN,
  isProjectDeleting,
  type Project,
  type Role,
} from '@simtj/contracts';
import { decodeCursor } from '../http/cursor.js';
import { DomainError } from '../http/errors.js';
import { asStartKey, nextCursorOf } from '../http/paging.js';
import { ConditionFailed } from '../ports/db.js';
import type { Clock, Ids } from '../ports/services.js';
import type { Db } from '../ports/db.js';
import {
  ADMIN_PROJECT_LIST_PARTITION,
  fromItem,
  memberPk,
  projectKey,
  projectToItem,
} from '../store/items.js';
import { listAllProjects, listMemberProjectRefs } from '../store/queries.js';

const bare = (pattern: RegExp): string => pattern.source.slice(1, -1);
const PRJ = bare(ID_PATTERNS.prj);
const TS = bare(UTC_TIMESTAMP_PATTERN);
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export interface ProjectPage {
  readonly items: Project[];
  readonly nextCursor: string | null;
}

export interface CreateProjectInput {
  readonly sub: string;
  readonly name: string;
  /** IDs a previous attempt reserved (12.6). */
  readonly reservedProjectId?: string;
  /** Stores the reserved ID before the write; `false` when the lock was lost. */
  readonly saveReserved?: (projectId: string) => Promise<boolean>;
}

/**
 * Admin-only creation is enforced by the route's Permission. Writes one
 * `PROJECT#p/META` item under `attribute_not_exists(PK)` with
 * `GSI1PK = PROJECTS`, `createdBy = sub` and no membership item (8.1, 8.2).
 * A retry that reuses the reserved ID and finds the item written by its own
 * earlier attempt returns that item (12.6).
 */
export async function createProject(
  deps: { db: Db; clock: Clock; ids: Ids },
  input: CreateProjectInput,
): Promise<Project> {
  const projectId = input.reservedProjectId ?? deps.ids.next('prj');
  if (input.saveReserved !== undefined && !(await input.saveReserved(projectId))) {
    throw new DomainError('SERVICE_UNAVAILABLE');
  }
  const project: Project = {
    schemaVersion: CURRENT_SCHEMA_VERSION.Project,
    projectId,
    createdBy: input.sub,
    name: input.name,
    createdAt: deps.clock.now().toISOString(),
  };
  try {
    await deps.db.put(projectToItem(project), { kind: 'attributeNotExists', attribute: 'PK' });
    return project;
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
  }
  // The ID was reserved by an earlier attempt of this same request, which wrote the item.
  const existing = await deps.db.get(projectKey(projectId), { consistent: true });
  if (existing === null) throw new DomainError('SERVICE_UNAVAILABLE');
  const stored = fromItem('Project', existing);
  if (stored.createdBy !== input.sub || stored.name !== input.name) {
    throw new DomainError('INTERNAL_ERROR');
  }
  return stored;
}

export interface ListProjectsInput {
  readonly sub: string;
  readonly role: Role;
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/**
 * Admin: `Query GSI1 PROJECTS`, newest first (8.3). Others: `Query MemberIndex`
 * newest first, then `BatchGetItem` of the listed projects, dropping a project
 * that vanished or is deleting (8.4, 29.10). A page can therefore hold fewer
 * items than `limit` and still carry a `nextCursor`.
 */
export async function listProjects(db: Db, input: ListProjectsInput): Promise<ProjectPage> {
  return input.role === 'simtj-admin' ? listForAdmin(db, input) : listForMember(db, input);
}

async function listForAdmin(db: Db, input: ListProjectsInput): Promise<ProjectPage> {
  const partition = ADMIN_PROJECT_LIST_PARTITION;
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^PROJECT#${PRJ}$`),
              SK: /^META$/,
              GSI1PK: /^PROJECTS$/,
              GSI1SK: new RegExp(`^PROJECT#${TS}#${PRJ}$`),
            },
          }),
        );
  const page = await listAllProjects(db, {
    limit: input.limit,
    forward: false,
    ...(startKey === undefined ? {} : { startKey }),
  });
  return {
    items: page.items.filter((p) => !isProjectDeleting(p)),
    nextCursor: nextCursorOf(page.lastKey, { sub: input.sub, partition }),
  };
}

async function listForMember(db: Db, input: ListProjectsInput): Promise<ProjectPage> {
  const partition = memberPk(input.sub);
  const startKey =
    input.cursor === undefined
      ? undefined
      : asStartKey(
          decodeCursor(input.cursor, {
            sub: input.sub,
            partition,
            lastKeyPatterns: {
              PK: new RegExp(`^PROJECT#${PRJ}$`),
              SK: new RegExp(`^MEMBER#${UUID}$`),
              MemberPK: new RegExp(`^MEMBER#${input.sub}$`),
              MemberSK: new RegExp(`^PROJECT#${TS}#${PRJ}$`),
            },
          }),
        );
  const refs = await listMemberProjectRefs(db, input.sub, {
    limit: input.limit,
    forward: false,
    ...(startKey === undefined ? {} : { startKey }),
  });
  const nextCursor = nextCursorOf(refs.lastKey, { sub: input.sub, partition });
  if (refs.items.length === 0) return { items: [], nextCursor };
  const stored = await db.batchGet(
    refs.items.map((r) => r.projectKey),
    { consistent: true },
  );
  const items: Project[] = [];
  for (const item of stored) {
    if (item === null || item['deleting'] === true) continue;
    items.push(fromItem('Project', item));
  }
  return { items, nextCursor };
}

/** The Project item, or `NOT_FOUND` when absent or deleting (6.7, 29.10). */
export async function getProject(db: Db, projectId: string): Promise<Project> {
  const item = await db.get(projectKey(projectId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  const project = fromItem('Project', item);
  if (isProjectDeleting(project)) throw new DomainError('NOT_FOUND');
  return project;
}
