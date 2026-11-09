// Key-condition queries (Requirement 17.3 to 17.5) and the guarded status
// updates of design "Job status guards". Nothing here scans: every read names a
// partition key (17.1, 17.2).
import {
  projectDeletionExpiresAt,
  type DemandBuild,
  type Project,
  type ProjectDeletionRecord,
  type ProjectMembership,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
  type UtcTimestamp,
  type ZoneSetPointer,
} from '@simtj/contracts';
import type { Db } from '../ports/db.js';
import type { Condition, Item, Key, UpdateSpec } from '../ports/types.js';
import {
  ADMIN_PROJECT_LIST_PARTITION,
  AREA_SK_PREFIX,
  MEMBER_SK_PREFIX,
  SCENARIO_SK_PREFIX,
  VERSION_SK_PREFIX,
  fromItem,
  memberPk,
  projectDeletionRecordKey,
  projectKey,
  projectPk,
  scenarioPk,
  studyAreaKey,
  demandBuildKey,
  zoneSetsByAreaPartition,
} from './items.js';

export interface ListOptions {
  /** Page size; the caller has already bounded it. */
  readonly limit: number;
  /** `lastKey` of the previous page. */
  readonly startKey?: Key;
  /** Sort-key order; default ascending, which is `createdAt` order for ULIDs (GP-5). */
  readonly forward?: boolean;
}

export interface ListPage<T> {
  readonly items: T[];
  readonly lastKey?: Key;
}

function page<T>(raw: { items: Item[]; lastKey?: Key }, parse: (item: Item) => T): ListPage<T> {
  const items = raw.items.map(parse);
  return raw.lastKey === undefined ? { items } : { items, lastKey: raw.lastKey };
}

function queryArgs(opts: ListOptions): {
  forward: boolean;
  limit: number;
  startKey?: Key;
} {
  return {
    forward: opts.forward ?? true,
    limit: opts.limit,
    ...(opts.startKey === undefined ? {} : { startKey: opts.startKey }),
  };
}

/** 17.3: `PK = PROJECT#<projectId>` and `begins_with(SK, AREA#)`. */
export async function listStudyAreas(
  db: Db,
  projectId: string,
  opts: ListOptions,
): Promise<ListPage<StudyArea>> {
  const raw = await db.query({
    pk: projectPk(projectId),
    skBeginsWith: AREA_SK_PREFIX,
    consistent: true,
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('StudyArea', item));
}

/** 17.3: `PK = PROJECT#<projectId>` and `begins_with(SK, SCENARIO#)`. */
export async function listScenarios(
  db: Db,
  projectId: string,
  opts: ListOptions,
): Promise<ListPage<Scenario>> {
  const raw = await db.query({
    pk: projectPk(projectId),
    skBeginsWith: SCENARIO_SK_PREFIX,
    consistent: true,
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('Scenario', item));
}

/** 17.4: `PK = SCENARIO#<scenarioId>` and `begins_with(SK, VERSION#)`. */
export async function listScenarioVersions(
  db: Db,
  scenarioId: string,
  opts: ListOptions,
): Promise<ListPage<ScenarioVersion>> {
  const raw = await db.query({
    pk: scenarioPk(scenarioId),
    skBeginsWith: VERSION_SK_PREFIX,
    consistent: true,
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('ScenarioVersion', item));
}

/** 17.5: `PK = PROJECT#<projectId>` and `begins_with(SK, MEMBER#)`. */
export async function listProjectMemberships(
  db: Db,
  projectId: string,
  opts: ListOptions,
): Promise<ListPage<ProjectMembership>> {
  const raw = await db.query({
    pk: projectPk(projectId),
    skBeginsWith: MEMBER_SK_PREFIX,
    consistent: true,
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('ProjectMembership', item));
}

/** One entry of a user's project list: the Project item to read next (GP-22). */
export interface MemberProjectRef {
  readonly projectId: string;
  readonly projectKey: Key;
}

const PROJECT_PK_PREFIX = 'PROJECT#';

/**
 * 17.5: `MemberIndex` partition `MEMBER#<userSub>`. The index projects the table
 * keys, so the Project item key follows from each entry's `PK`. The caller reads
 * the Projects with `BatchGetItem` and drops those that are deleting (GP-22).
 */
export async function listMemberProjectRefs(
  db: Db,
  userSub: string,
  opts: ListOptions,
): Promise<ListPage<MemberProjectRef>> {
  const raw = await db.query({
    index: 'MemberIndex',
    pk: memberPk(userSub),
    ...queryArgs(opts),
  });
  return page(raw, (item) => {
    const pk = item['PK'];
    if (typeof pk !== 'string' || !pk.startsWith(PROJECT_PK_PREFIX)) {
      throw new TypeError('member index item without a project partition');
    }
    const projectId = pk.slice(PROJECT_PK_PREFIX.length);
    return { projectId, projectKey: projectKey(projectId) };
  });
}

/**
 * The Admin project list: `GSI1` partition `PROJECTS`, ordered by `createdAt`.
 * A deleting project has no `GSI1` keys and so never appears (GP-22).
 */
export async function listAllProjects(db: Db, opts: ListOptions): Promise<ListPage<Project>> {
  const raw = await db.query({
    index: 'GSI1',
    pk: ADMIN_PROJECT_LIST_PARTITION,
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('Project', item));
}

/** `GSI1` partition `AREA#<areaId>#ZONESETS`, ordered by `createdAt`. */
export async function listZoneSetPointers(
  db: Db,
  areaId: string,
  opts: ListOptions,
): Promise<ListPage<ZoneSetPointer>> {
  const raw = await db.query({
    index: 'GSI1',
    pk: zoneSetsByAreaPartition(areaId),
    ...queryArgs(opts),
  });
  return page(raw, (item) => fromItem('ZoneSetPointer', item));
}

// --- Job status guards ------------------------------------------------------

/**
 * The allowed source states of every status transition (design "Job status
 * guards"). `READY` and `FAILED` are terminal for study areas and builds; a
 * deletion record leaves `FAILED` only by a restart.
 */
export const JOB_STATUS_GUARDS = Object.freeze({
  studyArea: Object.freeze({
    PREPARING: Object.freeze(['PENDING']),
    VALIDATING: Object.freeze(['PREPARING']),
    READY: Object.freeze(['VALIDATING']),
    FAILED: Object.freeze(['PENDING', 'PREPARING', 'VALIDATING']),
  }),
  demandBuild: Object.freeze({
    BUILDING: Object.freeze(['PENDING']),
    READY: Object.freeze(['PENDING', 'BUILDING']),
    FAILED: Object.freeze(['PENDING', 'BUILDING']),
  }),
  projectDeletion: Object.freeze({
    /** Restart of a failed deletion (29.7). A new deletion uses `attribute_not_exists`. */
    DELETING: Object.freeze(['FAILED']),
    DELETED: Object.freeze(['DELETING']),
    FAILED: Object.freeze(['DELETING']),
  }),
});

/** A guarded status write: pass the fields to `Db.update`. */
export interface GuardedUpdate {
  readonly key: Key;
  readonly update: UpdateSpec;
  readonly cond: Condition;
}

function statusIn(sources: readonly string[]): Condition {
  return { kind: 'in', attribute: 'status', values: sources };
}

function equalsAttr(attribute: string, value: unknown): Condition {
  return { kind: 'equals', attribute, value };
}

function and(...conditions: Condition[]): Condition {
  return { kind: 'and', conditions };
}

type StudyAreaFailure = NonNullable<StudyArea['failure']>;

/** StudyArea guarded updates; the key is `PROJECT#p` / `AREA#a`. */
export const studyAreaUpdates = {
  toPreparing(projectId: string, areaId: string): GuardedUpdate {
    return {
      key: studyAreaKey(projectId, areaId),
      update: { set: { status: 'PREPARING' } },
      cond: statusIn(JOB_STATUS_GUARDS.studyArea.PREPARING),
    };
  },
  toValidating(projectId: string, areaId: string): GuardedUpdate {
    return {
      key: studyAreaKey(projectId, areaId),
      update: { set: { status: 'VALIDATING' } },
      cond: statusIn(JOB_STATUS_GUARDS.studyArea.VALIDATING),
    };
  },
  toReady(projectId: string, areaId: string, networkRevisionId: string): GuardedUpdate {
    return {
      key: studyAreaKey(projectId, areaId),
      update: { set: { status: 'READY', networkRevisionId } },
      cond: statusIn(JOB_STATUS_GUARDS.studyArea.READY),
    };
  },
  toFailed(projectId: string, areaId: string, failure: StudyAreaFailure): GuardedUpdate {
    return {
      key: studyAreaKey(projectId, areaId),
      update: { set: { status: 'FAILED', failure }, remove: ['networkRevisionId'] },
      cond: statusIn(JOB_STATUS_GUARDS.studyArea.FAILED),
    };
  },
} as const;

type DemandBuildFailure = NonNullable<DemandBuild['failure']>;

/** Demand_Build guarded updates; the key is `PROJECT#p` / `DBUILD#d`. */
export const demandBuildUpdates = {
  toBuilding(projectId: string, demandBuildId: string): GuardedUpdate {
    return {
      key: demandBuildKey(projectId, demandBuildId),
      update: { set: { status: 'BUILDING' } },
      cond: statusIn(JOB_STATUS_GUARDS.demandBuild.BUILDING),
    };
  },
  toReady(projectId: string, demandBuildId: string, demandRevisionId: string): GuardedUpdate {
    return {
      key: demandBuildKey(projectId, demandBuildId),
      update: { set: { status: 'READY', demandRevisionId } },
      cond: statusIn(JOB_STATUS_GUARDS.demandBuild.READY),
    };
  },
  toFailed(projectId: string, demandBuildId: string, failure: DemandBuildFailure): GuardedUpdate {
    return {
      key: demandBuildKey(projectId, demandBuildId),
      update: { set: { status: 'FAILED', failure } },
      cond: statusIn(JOB_STATUS_GUARDS.demandBuild.FAILED),
    };
  },
} as const;

type DeletionFailure = NonNullable<ProjectDeletionRecord['failure']>;

/** Project_Deletion_Record guarded updates (29.7, 29.15, 29.17, 29.23). */
export const projectDeletionUpdates = {
  /** `FAILED` → `DELETING` (29.7): a new attempt clears the old outcome. */
  restartFailed(
    projectId: string,
    restart: {
      readonly requestedBy: string;
      readonly startedAt: string;
      readonly correlationId: string;
      readonly workerAttemptId: string;
    },
  ): GuardedUpdate {
    return {
      key: projectDeletionRecordKey({ projectId }),
      update: {
        set: { status: 'DELETING', ...restart },
        remove: ['finishedAt', 'failure'],
      },
      cond: statusIn(JOB_STATUS_GUARDS.projectDeletion.DELETING),
    };
  },
  /**
   * `DELETING` → `DELETING` for a stale record (29.23): only the caller that
   * read this `startedAt` and `workerAttemptId` wins (29.24).
   */
  restartStale(
    projectId: string,
    stored: { readonly startedAt: string; readonly workerAttemptId: string },
    restart: {
      readonly startedAt: string;
      readonly correlationId: string;
      readonly workerAttemptId: string;
    },
  ): GuardedUpdate {
    return {
      key: projectDeletionRecordKey({ projectId }),
      update: { set: { status: 'DELETING', ...restart } },
      cond: and(
        equalsAttr('status', 'DELETING'),
        equalsAttr('startedAt', stored.startedAt),
        equalsAttr('workerAttemptId', stored.workerAttemptId),
      ),
    };
  },
  /** `DELETING` → `DELETED` by the worker that owns the attempt (29.15). */
  toDeleted(
    projectId: string,
    workerAttemptId: string,
    result: {
      readonly finishedAt: UtcTimestamp;
      readonly deletedObjectCount: number;
      readonly deletedItemCount: number;
    },
  ): GuardedUpdate {
    return {
      key: projectDeletionRecordKey({ projectId }),
      update: {
        set: {
          status: 'DELETED',
          ...result,
          expiresAt: projectDeletionExpiresAt(result.finishedAt),
        },
      },
      cond: and(
        statusIn(JOB_STATUS_GUARDS.projectDeletion.DELETED),
        equalsAttr('workerAttemptId', workerAttemptId),
      ),
    };
  },
  /** `DELETING` → `FAILED` by the worker, or by the API when the invoke fails (29.17). */
  toFailed(
    projectId: string,
    workerAttemptId: string,
    result: { readonly finishedAt: string; readonly failure: DeletionFailure },
  ): GuardedUpdate {
    return {
      key: projectDeletionRecordKey({ projectId }),
      update: { set: { status: 'FAILED', ...result } },
      cond: and(
        statusIn(JOB_STATUS_GUARDS.projectDeletion.FAILED),
        equalsAttr('workerAttemptId', workerAttemptId),
      ),
    };
  },
} as const;
