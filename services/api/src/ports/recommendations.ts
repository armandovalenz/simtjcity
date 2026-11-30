import type { Recommendation } from '@simtj/contracts';
import type { Key } from './types.js';

/** `CREATED` stored a new record; `EXISTS` means the source request already had one. */
export type RecommendationCreateResult =
  { readonly kind: 'CREATED' } | { readonly kind: 'EXISTS'; readonly recommendationId: string };

export interface RecommendationPage {
  readonly items: readonly Recommendation[];
  /** The key to resume from; absent on the last page. */
  readonly lastKey?: Key;
}

/**
 * Durable `Recommendation` records (docs/DATA_MODEL.md "Recommendation record"). Only the
 * Helper_API writes them. Records are immutable: there is no update. Every method is scoped
 * to one project, and a record of another project is simply absent.
 */
export interface RecommendationStore {
  /** Newest first, one page. */
  list(
    projectId: string,
    page: { readonly limit: number; readonly startKey?: Key },
  ): Promise<RecommendationPage>;
  get(projectId: string, recommendationId: string): Promise<Recommendation | null>;
  /**
   * The id recorded for a source request, whether or not the record still exists (the
   * marker outlives a deleted record), or null when the request was never captured.
   */
  findBySource(projectId: string, sourceRequestId: string): Promise<string | null>;
  /**
   * Stores the record and the marker for its source request together. When the source
   * request already has a marker nothing is written and the marker's id is returned.
   */
  create(record: Recommendation): Promise<RecommendationCreateResult>;
  /** Removes the record and keeps the marker. A missing record is not an error. */
  delete(projectId: string, recommendationId: string): Promise<void>;
}
