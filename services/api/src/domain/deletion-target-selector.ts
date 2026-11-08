// Deletion_Target_Selector (Requirement 29.11, 29.19, 29.20). The one filter the
// project-delete-worker applies between listing and deleting: it returns exactly
// the S3 keys and item keys of the target project and nothing else. Pure.
import type { TableName } from '../ports/types.js';

/** An item found by a listing, with the project the listing attributes it to. */
export interface DeletionItemRef {
  readonly table: TableName;
  readonly PK: string;
  readonly SK: string;
  /** The project whose Project_Item_Set the item belongs to (`ProjectItemsPK` or `PROJECT#` partition). */
  readonly ownerProjectId: string;
}

export interface DeletionTargets {
  readonly s3Keys: string[];
  readonly items: DeletionItemRef[];
}

/** Reported when an item claims the target but sits in another project's partition. */
export interface DeletionAnomaly {
  readonly kind: 'ANOMALY';
  readonly table: TableName;
  readonly PK: string;
  readonly SK: string;
}

const PROJECT_PK_PREFIX = 'PROJECT#';
const EXCLUDED_PARTITION_PREFIXES = ['PROJECTDELETION#', 'IDEMP#'] as const;

/** The S3 prefix of a project, with the trailing slash (29.12). */
export const projectS3Prefix = (projectId: string): string => `projects/${projectId}/`;

/**
 * S3 keys under `projects/<projectId>/` that are longer than the prefix itself,
 * and items whose `ownerProjectId` is the target. The Project_Deletion_Record
 * and Idempotency_Record partitions are never returned. An item in a `PROJECT#`
 * partition of another project is reported through `onAnomaly` and skipped.
 * Input order is kept and duplicates are dropped, so the output is a fixed
 * point of the function (29.20).
 */
export function selectDeletionTargets(
  projectId: string,
  s3Keys: readonly string[],
  items: readonly DeletionItemRef[],
  onAnomaly?: (anomaly: DeletionAnomaly) => void,
): DeletionTargets {
  const prefix = projectS3Prefix(projectId);
  const seenKeys = new Set<string>();
  const selectedKeys: string[] = [];
  for (const key of s3Keys) {
    if (!key.startsWith(prefix) || key.length <= prefix.length || seenKeys.has(key)) continue;
    seenKeys.add(key);
    selectedKeys.push(key);
  }

  const ownPartition = `${PROJECT_PK_PREFIX}${projectId}`;
  const seenItems = new Set<string>();
  const selectedItems: DeletionItemRef[] = [];
  for (const item of items) {
    if (item.ownerProjectId !== projectId) continue;
    if (EXCLUDED_PARTITION_PREFIXES.some((p) => item.PK.startsWith(p))) continue;
    if (item.PK.startsWith(PROJECT_PK_PREFIX) && item.PK !== ownPartition) {
      onAnomaly?.({ kind: 'ANOMALY', table: item.table, PK: item.PK, SK: item.SK });
      continue;
    }
    const id = `${item.table}\u0000${item.PK}\u0000${item.SK}`;
    if (seenItems.has(id)) continue;
    seenItems.add(id);
    selectedItems.push({
      table: item.table,
      PK: item.PK,
      SK: item.SK,
      ownerProjectId: item.ownerProjectId,
    });
  }
  return { s3Keys: selectedKeys, items: selectedItems };
}
