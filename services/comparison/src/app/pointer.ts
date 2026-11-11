// The Comparison_Pointer item (Projects_Table, SC-3). A service-internal storage shape:
// only this module reads or writes it and it is never returned. Its public projection is
// the `ComparisonSummary` contract. `buildPointerItem` is the only code that creates the
// item, and it sets `ProjectItemsPK` so the Project_Deletion_Worker finds it (geo X-16).
import {
  COMPARISON_KINDS,
  ID_SCHEMAS,
  PROJECT_ITEMS_PK_ATTRIBUTE,
  Sha256ChecksumSchema,
  UtcTimestampSchema,
  UuidSchema,
  MAX_COMPARISON_RUNS,
  projectItemsPartitionValue,
  type ComparisonResult,
  type ComparisonSummary,
} from '@simtj/contracts';
import { z } from 'zod';
import type { ComparisonId } from '../ids.js';
import { pointerSortKey } from '../listing/sort-key.js';
import { comparisonsPartition } from '../listing/page-token.js';
import type { Item } from './ports.js';
import { StoredContractError } from './stored.js';

export const POINTER_SORT_KEY = 'META' as const;

export const ComparisonPointerItemSchema = z.strictObject({
  PK: z.string(),
  SK: z.literal(POINTER_SORT_KEY),
  GSI1PK: z.string(),
  GSI1SK: z.string(),
  [PROJECT_ITEMS_PK_ATTRIBUTE]: z.string(),
  comparisonId: ID_SCHEMAS.cmp,
  projectId: ID_SCHEMAS.prj,
  baselineRunId: ID_SCHEMAS.run,
  comparisonRunIds: z.array(ID_SCHEMAS.run).min(1).max(MAX_COMPARISON_RUNS),
  comparisonKind: z.enum(COMPARISON_KINDS),
  comparable: z.boolean(),
  createdAt: UtcTimestampSchema,
  resultS3Key: z.string().min(1),
  resultChecksum: Sha256ChecksumSchema,
  createdBy: UuidSchema,
});
export type ComparisonPointerItem = z.infer<typeof ComparisonPointerItemSchema>;

export function pointerKey(comparisonId: ComparisonId): { PK: string; SK: 'META' } {
  return { PK: `COMPARISON#${comparisonId}`, SK: POINTER_SORT_KEY };
}

/** The only builder of the pointer item. `createdBy` is audit only (6.14). */
export function buildPointerItem(i: {
  result: Pick<
    ComparisonResult,
    | 'comparisonId'
    | 'projectId'
    | 'baselineRunId'
    | 'comparisonRunIds'
    | 'comparisonKind'
    | 'comparable'
    | 'createdAt'
  >;
  resultS3Key: string;
  resultChecksum: string;
  createdBy: string;
}): ComparisonPointerItem {
  const r = i.result;
  return {
    ...pointerKey(r.comparisonId),
    GSI1PK: comparisonsPartition(r.projectId),
    GSI1SK: pointerSortKey(r.createdAt, r.comparisonId),
    [PROJECT_ITEMS_PK_ATTRIBUTE]: projectItemsPartitionValue({ projectId: r.projectId }),
    comparisonId: r.comparisonId,
    projectId: r.projectId,
    baselineRunId: r.baselineRunId,
    comparisonRunIds: [...r.comparisonRunIds],
    comparisonKind: r.comparisonKind,
    comparable: r.comparable,
    createdAt: r.createdAt,
    resultS3Key: i.resultS3Key,
    resultChecksum: i.resultChecksum,
    createdBy: i.createdBy,
  };
}

/** Every pointer read goes through the schema; a corrupted item never reaches a response. */
export function parsePointer(item: Item): ComparisonPointerItem {
  const parsed = ComparisonPointerItemSchema.safeParse(item);
  if (!parsed.success) throw new StoredContractError('ComparisonPointerItem');
  return parsed.data;
}

/** Exactly the `ComparisonSummary` keys; `createdBy` and `resultS3Key` are dropped. */
export function toSummary(p: ComparisonPointerItem): ComparisonSummary {
  return {
    comparisonId: p.comparisonId,
    baselineRunId: p.baselineRunId,
    comparisonRunIds: [...p.comparisonRunIds],
    comparisonKind: p.comparisonKind,
    comparable: p.comparable,
    createdAt: p.createdAt,
  };
}
