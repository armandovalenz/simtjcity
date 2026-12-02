import type { Recommendation } from '@simtj/contracts';
import type {
  RecommendationCreateResult,
  RecommendationPage,
  RecommendationStore,
} from '../../ports/recommendations.js';
import type { Key } from '../../ports/types.js';
import { recommendationKey, recommendationSourceKey } from '../../store/items.js';

/** In-memory `RecommendationStore` for tests. It keeps the marker after a delete, like the real one. */
export class InMemoryRecommendationStore implements RecommendationStore {
  private readonly records = new Map<string, Recommendation>();
  private readonly sources = new Map<string, string>();
  /** When set, every call throws, as a failing store would. */
  failure: Error | undefined;

  private check(): void {
    if (this.failure !== undefined) throw this.failure;
  }

  list(
    projectId: string,
    page: { readonly limit: number; readonly startKey?: Key },
  ): Promise<RecommendationPage> {
    this.check();
    const sorted = [...this.records.values()]
      .filter((r) => r.projectId === projectId)
      .map((r) => ({ r, sk: recommendationKey(projectId, r.recommendationId).SK }))
      .sort((a, b) => (a.sk < b.sk ? 1 : a.sk > b.sk ? -1 : 0))
      .filter(({ sk }) => page.startKey === undefined || sk < page.startKey.SK);
    const slice = sorted.slice(0, page.limit);
    const last = slice.at(-1);
    return Promise.resolve({
      items: slice.map(({ r }) => r),
      ...(sorted.length > page.limit && last !== undefined
        ? { lastKey: recommendationKey(projectId, last.r.recommendationId) }
        : {}),
    });
  }

  get(projectId: string, recommendationId: string): Promise<Recommendation | null> {
    this.check();
    const record = this.records.get(recommendationKey(projectId, recommendationId).SK);
    return Promise.resolve(record?.projectId === projectId ? record : null);
  }

  findBySource(projectId: string, sourceRequestId: string): Promise<string | null> {
    this.check();
    return Promise.resolve(
      this.sources.get(recommendationSourceKey(projectId, sourceRequestId).SK) ?? null,
    );
  }

  create(record: Recommendation): Promise<RecommendationCreateResult> {
    this.check();
    const marker = recommendationSourceKey(record.projectId, record.sourceRequestId).SK;
    const existing = this.sources.get(marker);
    if (existing !== undefined) {
      return Promise.resolve({ kind: 'EXISTS', recommendationId: existing });
    }
    this.sources.set(marker, record.recommendationId);
    this.records.set(
      recommendationKey(record.projectId, record.recommendationId).SK,
      structuredClone(record),
    );
    return Promise.resolve({ kind: 'CREATED' });
  }

  delete(projectId: string, recommendationId: string): Promise<void> {
    this.check();
    this.records.delete(recommendationKey(projectId, recommendationId).SK);
    return Promise.resolve();
  }
}
