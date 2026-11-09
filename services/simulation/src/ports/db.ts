// Db port: the DynamoDB operations the run lifecycle uses. There is deliberately no
// scan method (design "Package layout"); every read is a key or index query.
export type DbKey = Readonly<{ PK: string; SK: string }>;
export type DbItem = Readonly<Record<string, unknown>>;

export interface DbUpdate {
  readonly key: DbKey;
  readonly set?: Readonly<Record<string, unknown>>;
  readonly add?: Readonly<Record<string, number>>;
  readonly remove?: readonly string[];
  /** Equality conditions on top-level attributes (for example `{ status: 'QUEUED' }`). */
  readonly ifEquals?: Readonly<Record<string, unknown>>;
  readonly ifAttributeNotExists?: boolean;
  /** Counter guard: the attribute is absent or below `limit` (`attribute_not_exists OR <`). */
  readonly ifBelow?: Readonly<{ attribute: string; limit: number }>;
  /** The item exists and the attribute is none of `values` (for example `status` not terminal). */
  readonly ifNotIn?: Readonly<{ attribute: string; values: readonly string[] }>;
}

export type DbWrite =
  | {
      readonly kind: 'put';
      readonly item: DbItem;
      readonly ifNotExists?: boolean;
      /** Put only when no item exists or its numeric `expiresAt` is below this epoch second. */
      readonly ifExpiredBefore?: number;
    }
  | { readonly kind: 'update'; readonly update: DbUpdate }
  | {
      readonly kind: 'check';
      readonly key: DbKey;
      /** Each named attribute equals the value. The item must exist. */
      readonly ifEquals: Readonly<Record<string, unknown>>;
      /** Each named attribute is absent or different from the value. */
      readonly unlessEquals?: Readonly<Record<string, unknown>>;
    };

export type DbWriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'CONDITION_FAILED'; readonly old?: DbItem };

export interface DbQuery {
  readonly index?: string;
  readonly pk: string;
  readonly skPrefix?: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly forward?: boolean;
}

export interface Db {
  getItem(key: DbKey, opts?: { consistent?: boolean }): Promise<DbItem | undefined>;
  /** Conditional `PutItem`; resolves `false` when the condition fails. */
  putItem(item: DbItem, opts?: { ifNotExists?: boolean }): Promise<boolean>;
  /** Single `UpdateItem`; a failed condition returns the old image (`ALL_OLD`). */
  updateItem(update: DbUpdate): Promise<DbWriteResult>;
  /** `TransactWriteItems`; a cancelled transaction reports one reason per write. */
  transactWrite(
    writes: readonly DbWrite[],
  ): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reasons: readonly ('NONE' | 'CONDITION_FAILED' | 'OTHER')[] }
  >;
  query(q: DbQuery): Promise<{ readonly items: readonly DbItem[]; readonly cursor?: string }>;
}
