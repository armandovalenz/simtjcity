// List service (Requirements 13.1, 13.2, 13.5, 13.6).
import {
  MAX_COMPARISON_LIST_PAGE,
  parseContract,
  type ComparisonListResponse,
} from '@simtj/contracts';
import { toErrorEnvelope } from '../http/envelope.js';
import type { ProjectId } from '../ids.js';
import {
  comparisonsPartition,
  decodePageToken,
  encodePageToken,
  type Gsi1Key,
} from '../listing/page-token.js';
import type { ServiceOutcome } from './outcome.js';
import { parsePointer, toSummary } from './pointer.js';
import type { MetaStore } from './ports.js';

export async function listComparisons(
  deps: { meta: MetaStore },
  i: { projectId: ProjectId; nextToken?: string | undefined; correlationId: string },
): Promise<ServiceOutcome<ComparisonListResponse>> {
  let startKey: Gsi1Key | undefined;
  if (i.nextToken !== undefined) {
    const decoded = decodePageToken(i.nextToken, i.projectId);
    if ('error' in decoded) {
      return {
        status: 400,
        envelope: toErrorEnvelope('VALIDATION_ERROR', undefined, i.correlationId, [
          { path: '/nextToken', code: 'INVALID_FORMAT', message: 'The page token is not valid.' },
        ]),
        log: { failureCategory: 'REQUEST_INVALID' },
      };
    }
    startKey = decoded;
  }
  const page = await deps.meta.queryGsi1('projects', {
    pk: comparisonsPartition(i.projectId),
    forward: false,
    limit: MAX_COMPARISON_LIST_PAGE,
    ...(startKey === undefined ? {} : { startKey }),
  });
  const items = page.items.map((item) => toSummary(parsePointer(item)));
  const lastKey = page.lastKey;
  const nextToken =
    lastKey?.GSI1PK === undefined || lastKey.GSI1SK === undefined
      ? null
      : encodePageToken({
          projectId: i.projectId,
          lastKey: {
            PK: lastKey.PK,
            SK: lastKey.SK,
            GSI1PK: lastKey.GSI1PK,
            GSI1SK: lastKey.GSI1SK,
          },
        });
  const parsed = parseContract('ComparisonListResponse', { items, nextToken });
  if (!parsed.ok) {
    return {
      status: 500,
      envelope: toErrorEnvelope('INTERNAL_ERROR', undefined, i.correlationId),
      log: { failureCategory: 'RESULT_CONTRACT_INVALID' },
    };
  }
  return { status: 200, body: parsed.value, log: {} };
}
