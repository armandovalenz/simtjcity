// Projects_Table item builders and the one read path (design "Projects_Table
// items", GP-21, Requirement 17, 26.26). Each builder spreads the document's
// contract fields next to the key and index attributes of its entity. `fromItem`
// strips every non-contract attribute and re-validates, so a corrupted item can
// never reach a response.
import {
  isProjectDeleting,
  parseContract,
  projectDeletionRecordKey,
  projectItemsPartitionValue,
  type ContractName,
  type ContractOf,
  type DemandBuild,
  type Project,
  type ProjectDeletionRecord,
  type ProjectMembership,
  type Recommendation,
  type Scenario,
  type ScenarioVersion,
  type StudyArea,
  type ZoneSetPointer,
} from '@simtj/contracts';
import type { IdemRecord } from '../idempotency/gate.js';
import type { Item, Key } from '../ports/types.js';

/** Attributes that belong to the table, not to a contract (stripped by `fromItem`). */
export const NON_CONTRACT_ATTRIBUTES = Object.freeze([
  'PK',
  'SK',
  'GSI1PK',
  'GSI1SK',
  'MemberPK',
  'MemberSK',
  'ProjectItemsPK',
  'workerAttemptId',
] as const);

/** The sort key of the Project item and of the deletion record. */
const META = 'META';

// --- Key values -------------------------------------------------------------

export const projectPk = (projectId: string): string => `PROJECT#${projectId}`;
export const scenarioPk = (scenarioId: string): string => `SCENARIO#${scenarioId}`;
export const memberPk = (userSub: string): string => `MEMBER#${userSub}`;
export const idempotencyPk = (sub: string): string => `IDEMP#${sub}`;

export const AREA_SK_PREFIX = 'AREA#';
export const SCENARIO_SK_PREFIX = 'SCENARIO#';
export const VERSION_SK_PREFIX = 'VERSION#';
export const MEMBER_SK_PREFIX = 'MEMBER#';

export const projectKey = (projectId: string): Key => ({ PK: projectPk(projectId), SK: META });
export const membershipKey = (projectId: string, userSub: string): Key => ({
  PK: projectPk(projectId),
  SK: `${MEMBER_SK_PREFIX}${userSub}`,
});
export const studyAreaKey = (projectId: string, areaId: string): Key => ({
  PK: projectPk(projectId),
  SK: `${AREA_SK_PREFIX}${areaId}`,
});
export const scenarioKey = (projectId: string, scenarioId: string): Key => ({
  PK: projectPk(projectId),
  SK: `${SCENARIO_SK_PREFIX}${scenarioId}`,
});
export const scenarioVersionKey = (scenarioId: string, versionId: string): Key => ({
  PK: scenarioPk(scenarioId),
  SK: `${VERSION_SK_PREFIX}${versionId}`,
});
export const zoneSetPointerKey = (projectId: string, zoneSetRevisionId: string): Key => ({
  PK: projectPk(projectId),
  SK: `ZONESET#${zoneSetRevisionId}`,
});
export const demandBuildKey = (projectId: string, demandBuildId: string): Key => ({
  PK: projectPk(projectId),
  SK: `DBUILD#${demandBuildId}`,
});
export const idempotencyRecordKey = (sub: string, idempotencyKey: string): Key => ({
  PK: idempotencyPk(sub),
  SK: `KEY#${idempotencyKey}`,
});
/** `PK = PROPOSAL#<proposalId>`, `SK = META` (GP-16). Owned by `ai-planning-agent`. */
export const proposalPointerKey = (proposalId: string): Key => ({
  PK: `PROPOSAL#${proposalId}`,
  SK: 'META',
});
/** The Decision_Record of a Helper proposal candidate (17.34, 17.36). */
export const proposalDecisionKey = (proposalId: string, candidateId: string): Key => ({
  PK: `PROPOSAL#${proposalId}`,
  SK: `DECISION#${candidateId}`,
});
/** `AIRATE#<sub>` / `DAY#<yyyy-mm-dd>`: the daily AI counter of Requirement 9 (17.59). */
export const aiRateCounterKey = (sub: string, utcDate: string): Key => ({
  PK: `AIRATE#${sub}`,
  SK: `DAY#${utcDate}`,
});
export { projectDeletionRecordKey };

export const RECOMMENDATION_SK_PREFIX = 'RECOMMENDATION#';
const RECOMMENDATION_SOURCE_SK_PREFIX = 'RECSRC#';
/** `PROJECT#<p>` / `RECOMMENDATION#<recommendationId>` (docs/DATA_MODEL.md). */
export const recommendationKey = (projectId: string, recommendationId: string): Key => ({
  PK: projectPk(projectId),
  SK: `${RECOMMENDATION_SK_PREFIX}${recommendationId}`,
});
/** The marker that makes capture idempotent: `PROJECT#<p>` / `RECSRC#<sourceRequestId>`. */
export const recommendationSourceKey = (projectId: string, sourceRequestId: string): Key => ({
  PK: projectPk(projectId),
  SK: `${RECOMMENDATION_SOURCE_SK_PREFIX}${sourceRequestId}`,
});

// --- Item builders ----------------------------------------------------------

/** The sparse-index attribute of every project-owned item (GP-21). */
function withProjectItems(projectId: string, attributes: Record<string, unknown>): Item {
  return { ...attributes, ProjectItemsPK: projectItemsPartitionValue({ projectId }) };
}

/**
 * Project item. `GSI1PK` and `GSI1SK` are present only while the project is not
 * being deleted, so the Admin list drops it with no filter (GP-22).
 */
export function projectToItem(project: Project): Item {
  const index = isProjectDeleting(project)
    ? {}
    : {
        GSI1PK: 'PROJECTS',
        GSI1SK: `PROJECT#${project.createdAt}#${project.projectId}`,
      };
  return withProjectItems(project.projectId, {
    ...project,
    ...projectKey(project.projectId),
    ...index,
  });
}

/**
 * Project_Membership item. The Member_Index sort key carries the project's
 * `createdAt`, which the membership document does not hold, so the caller
 * passes it.
 */
export function membershipToItem(membership: ProjectMembership, projectCreatedAt: string): Item {
  return withProjectItems(membership.projectId, {
    ...membership,
    ...membershipKey(membership.projectId, membership.userSub),
    MemberPK: memberPk(membership.userSub),
    MemberSK: `PROJECT#${projectCreatedAt}#${membership.projectId}`,
  });
}

export function studyAreaToItem(area: StudyArea): Item {
  return withProjectItems(area.projectId, {
    ...area,
    ...studyAreaKey(area.projectId, area.areaId),
  });
}

export function scenarioToItem(scenario: Scenario): Item {
  return withProjectItems(scenario.projectId, {
    ...scenario,
    ...scenarioKey(scenario.projectId, scenario.scenarioId),
  });
}

export function scenarioVersionToItem(version: ScenarioVersion): Item {
  return withProjectItems(version.projectId, {
    ...version,
    ...scenarioVersionKey(version.scenarioId, version.versionId),
  });
}

export function zoneSetPointerToItem(pointer: ZoneSetPointer): Item {
  return withProjectItems(pointer.projectId, {
    ...pointer,
    ...zoneSetPointerKey(pointer.projectId, pointer.zoneSetRevisionId),
    GSI1PK: zoneSetsByAreaPartition(pointer.areaId),
    GSI1SK: `${pointer.createdAt}#${pointer.zoneSetRevisionId}`,
  });
}

export function demandBuildToItem(build: DemandBuild): Item {
  return withProjectItems(build.projectId, {
    ...build,
    ...demandBuildKey(build.projectId, build.demandBuildId),
  });
}

/**
 * Project_Deletion_Record item. It lives outside the project's partition and
 * never carries `ProjectItemsPK` (GP-21), so the cascade cannot delete it.
 * `expiresAt` is part of the contract and doubles as the TTL attribute.
 * `workerAttemptId` is internal (GP-19).
 */
export function projectDeletionRecordToItem(
  record: ProjectDeletionRecord,
  workerAttemptId?: string,
): Item {
  return {
    ...record,
    ...projectDeletionRecordKey({ projectId: record.projectId }),
    ...(workerAttemptId === undefined ? {} : { workerAttemptId }),
  };
}

/**
 * Idempotency_Record item (internal, no contract). `fields` holds the gate's
 * record (state, hashes, reserved IDs, TTL `expiresAt`). It never carries
 * `ProjectItemsPK` (GP-21), because it is not part of the Project_Item_Set.
 */
export function idempotencyRecordToItem(
  sub: string,
  idempotencyKey: string,
  fields: IdemRecord,
): Item {
  return { ...fields, ...idempotencyRecordKey(sub, idempotencyKey) };
}

// --- GSI1 partitions --------------------------------------------------------

export function recommendationToItem(record: Recommendation): Item {
  return withProjectItems(record.projectId, {
    ...record,
    ...recommendationKey(record.projectId, record.recommendationId),
  });
}

export function recommendationSourceToItem(record: Recommendation): Item {
  return withProjectItems(record.projectId, {
    ...recommendationSourceKey(record.projectId, record.sourceRequestId),
    recommendationId: record.recommendationId,
    createdAt: record.createdAt,
  });
}

export const ADMIN_PROJECT_LIST_PARTITION = 'PROJECTS';
export const zoneSetsByAreaPartition = (areaId: string): string => `AREA#${areaId}#ZONESETS`;

// --- Read path --------------------------------------------------------------

/**
 * Thrown when a stored item no longer matches its contract. The message is
 * fixed and carries no item content (16.5); the handler maps it to
 * `500 INTERNAL_ERROR` and logs `errorCode: STORED_CONTRACT`.
 */
export class StoredContractError extends Error {
  override readonly name = 'StoredContractError';
  readonly errorCode = 'STORED_CONTRACT' as const;
  constructor(readonly contract: ContractName) {
    super('stored item does not match its contract');
  }
}

/** Removes every table-only attribute from a stored item. */
export function stripNonContractAttributes(item: Item): Record<string, unknown> {
  const excluded = new Set<string>(NON_CONTRACT_ATTRIBUTES);
  return Object.fromEntries(Object.entries(item).filter(([name]) => !excluded.has(name)));
}

/**
 * Strips key attributes, `ProjectItemsPK` and `workerAttemptId`, then runs
 * `parseContract`. A failure throws `StoredContractError`.
 */
export function fromItem<N extends ContractName>(contract: N, item: Item): ContractOf<N> {
  const parsed = parseContract(contract, stripNonContractAttributes(item));
  if (!parsed.ok) throw new StoredContractError(contract);
  return parsed.value;
}
