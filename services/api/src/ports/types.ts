// Supporting types for the ports. Shared contract shapes are imported from
// @simtj/contracts by the domain code; these are persistence-level shapes only.

export type TableName = 'projects' | 'simulations';

/** Primary key of an item: partition and sort key. */
export interface Key {
  readonly PK: string;
  readonly SK: string;
}

export type Item = Readonly<Record<string, unknown>>;

/** Condition for a conditional write. Adapters translate it to a ConditionExpression. */
export type Condition =
  | { readonly kind: 'attributeNotExists'; readonly attribute: string }
  | { readonly kind: 'attributeExists'; readonly attribute: string }
  | { readonly kind: 'equals'; readonly attribute: string; readonly value: unknown }
  | { readonly kind: 'in'; readonly attribute: string; readonly values: readonly unknown[] }
  | { readonly kind: 'and'; readonly conditions: readonly Condition[] }
  /** `c1 OR c2 …`; needed by the Idempotency_Record put (`attribute_not_exists(PK) OR expiresAt < :now`). */
  | { readonly kind: 'or'; readonly conditions: readonly Condition[] }
  /** `attribute < :value` for numbers; false when the attribute is absent or not a number. */
  | { readonly kind: 'lessThan'; readonly attribute: string; readonly value: number };

export interface UpdateSpec {
  readonly set?: Readonly<Record<string, unknown>>;
  readonly remove?: readonly string[];
  /** `ADD attribute :n` for a number: creates the attribute at `n` when it is absent. */
  readonly add?: Readonly<Record<string, number>>;
  readonly table?: TableName;
}

export type TransactOp =
  | {
      readonly kind: 'put';
      readonly item: Item;
      readonly cond?: Condition;
      readonly table?: TableName;
    }
  | {
      readonly kind: 'update';
      readonly key: Key;
      readonly update: UpdateSpec;
      readonly cond?: Condition;
    }
  | {
      readonly kind: 'delete';
      readonly key: Key;
      readonly cond?: Condition;
      readonly table?: TableName;
    }
  | {
      readonly kind: 'check';
      readonly key: Key;
      readonly cond: Condition;
      readonly table?: TableName;
    };

/** Names of the numeric limits read per request from SSM Parameter Store. */
export type LimitName = 'maxStudyAreaKm2' | 'maxAiRequestsPerUserPerDay';

export type { IdPrefix } from '@simtj/contracts';

/** Input handed to a Step Functions execution for a preparation or build job. */
export type JobInput = Readonly<Record<string, string>>;

export interface CognitoFilter {
  /** `sub = "<uuid>"` (22.2). */
  readonly sub?: string;
  readonly email?: string;
  readonly group?: string;
}

export interface CognitoUser {
  readonly username: string;
  readonly userSub: string;
  readonly email: string;
  /** The Cognito `name` attribute; absent when the user has none (22.13, 22.14). */
  readonly name?: string;
  readonly enabled: boolean;
  readonly userStatus: string;
  /** Cognito `UserCreateDate` as UTC ISO text; absent when the adapter does not know it (25.3). */
  readonly createdAt?: string;
}

export interface CognitoPage {
  readonly users: readonly CognitoUser[];
  readonly nextToken?: string;
}
