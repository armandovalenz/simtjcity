// Ports of the application layer (design "Ports"). `app/` depends only on these
// interfaces; only `handler.ts` builds adapters. There is no scan, update or delete
// method on MetaStore, and `deleteWritten` exists for SC-12 cleanup only.
import type { ProjectId } from '../ids.js';
import type { RequestLog } from './log.js';

export type Item = Record<string, unknown>;
export interface Key {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
}

export interface MetaStore {
  get(
    table: 'projects' | 'simulations',
    key: { PK: string; SK: string },
    opts?: { consistent?: boolean },
  ): Promise<Item | null>;
  /**
   * TransactWriteItems: Put pointer `attribute_not_exists(PK)` plus a ConditionCheck that
   * `PROJECT#<projectId>/META` exists and is not deleting (SC-12). Cancellation reasons are
   * read in item order: [pointer, project].
   */
  putPointerIfProjectActive(
    item: Item,
    projectId: ProjectId,
  ): Promise<'written' | 'exists' | 'projectGone' | 'existsAndProjectGone'>;
  queryGsi1(
    table: 'projects',
    q: { pk: string; forward: false; limit: number; startKey?: Key },
  ): Promise<{ items: Item[]; lastKey?: Key }>;
}

export interface BlobStore {
  /** `null` on NoSuchKey. */
  get(key: string): Promise<Uint8Array | null>;
  /** `If-None-Match: *`; a 412 or 409 from the store is reported as `'exists'`. */
  putIfAbsent(
    key: string,
    body: Uint8Array,
    meta: { correlationId: string },
  ): Promise<'written' | 'exists'>;
  /** SC-12 cleanup only; comparison key pattern only. */
  deleteWritten(key: string): Promise<void>;
}

/** `nowIso` is fixed width: `YYYY-MM-DDTHH:mm:ss.sssZ`. */
export interface Clock {
  nowIso(): string;
}
export interface IdSource {
  uuid(): string;
}
export interface Logger {
  info(line: RequestLog): void;
  error(line: RequestLog): void;
}

/** Any store error that is not a modelled outcome; maps to `SERVICE_UNAVAILABLE`. */
export class StoreUnavailableError extends Error {
  constructor(message = 'store unavailable') {
    super(message);
    this.name = 'StoreUnavailableError';
  }
}
