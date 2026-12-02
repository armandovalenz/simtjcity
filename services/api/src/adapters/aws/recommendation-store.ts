import type { Recommendation } from '@simtj/contracts';
import { TransactionCanceled, type Db } from '../../ports/db.js';
import type {
  RecommendationCreateResult,
  RecommendationPage,
  RecommendationStore,
} from '../../ports/recommendations.js';
import type { Key } from '../../ports/types.js';
import {
  RECOMMENDATION_SK_PREFIX,
  fromItem,
  projectPk,
  recommendationKey,
  recommendationSourceKey,
  recommendationSourceToItem,
  recommendationToItem,
} from '../../store/items.js';

/**
 * `RecommendationStore` over the Projects_Table through the `Db` port (docs/DATA_MODEL.md
 * "Recommendation record"). It works with `AwsDb` in production and with the memory `Db` in
 * tests. Every read is a key read or a Query on the project's partition.
 */
export class DbRecommendationStore implements RecommendationStore {
  constructor(private readonly db: Db) {}

  async list(
    projectId: string,
    page: { readonly limit: number; readonly startKey?: Key },
  ): Promise<RecommendationPage> {
    const out = await this.db.query({
      pk: projectPk(projectId),
      skBeginsWith: RECOMMENDATION_SK_PREFIX,
      forward: false,
      limit: page.limit,
      ...(page.startKey === undefined ? {} : { startKey: page.startKey }),
    });
    const items = out.items
      .map((item) => fromItem('Recommendation', item))
      .filter((record) => record.projectId === projectId);
    return out.lastKey === undefined ? { items } : { items, lastKey: out.lastKey };
  }

  async get(projectId: string, recommendationId: string): Promise<Recommendation | null> {
    const item = await this.db.get(recommendationKey(projectId, recommendationId), {
      consistent: true,
    });
    if (item === null) return null;
    const record = fromItem('Recommendation', item);
    return record.projectId === projectId ? record : null;
  }

  async findBySource(projectId: string, sourceRequestId: string): Promise<string | null> {
    const item = await this.db.get(recommendationSourceKey(projectId, sourceRequestId), {
      consistent: true,
    });
    const id: unknown = item?.['recommendationId'];
    return typeof id === 'string' ? id : null;
  }

  async create(record: Recommendation): Promise<RecommendationCreateResult> {
    try {
      await this.db.transact([
        {
          kind: 'put',
          item: recommendationSourceToItem(record),
          cond: { kind: 'attributeNotExists', attribute: 'PK' },
        },
        {
          kind: 'put',
          item: recommendationToItem(record),
          cond: { kind: 'attributeNotExists', attribute: 'PK' },
        },
      ]);
      return { kind: 'CREATED' };
    } catch (error) {
      if (!(error instanceof TransactionCanceled)) throw error;
      const existing = await this.findBySource(record.projectId, record.sourceRequestId);
      if (existing === null) throw error;
      return { kind: 'EXISTS', recommendationId: existing };
    }
  }

  async delete(projectId: string, recommendationId: string): Promise<void> {
    await this.db.delete(recommendationKey(projectId, recommendationId));
  }
}
