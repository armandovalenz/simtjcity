import type {
  CognitoFilter,
  CognitoPage,
  CognitoUser,
  IdPrefix,
  JobInput,
  LimitName,
} from './types.js';

/** Thrown by `Jobs.start` when the execution cannot be started. */
export class JobStartFailed extends Error {
  override readonly name = 'JobStartFailed';
}

/**
 * Thrown by `CognitoPort` when Cognito throttles a call. The name matches the
 * SDK exception so a check on `error.name` works for both adapters (25.22).
 */
export class TooManyRequestsException extends Error {
  override readonly name = 'TooManyRequestsException';
}

/** Thrown by `CognitoPort` when the user does not exist (25.18). */
export class UserNotFoundException extends Error {
  override readonly name = 'UserNotFoundException';
}

export interface Jobs {
  /** Throws `JobStartFailed`. */
  start(machine: 'networkPrep' | 'demandBuild', name: string, input: JobInput): Promise<void>;
}

export interface Invoker {
  /** InvocationType Event. */
  invokeDeletionWorker(e: {
    projectId: string;
    correlationId: string;
    attemptId: string;
  }): Promise<void>;
}

export interface Params {
  /** No cache: read per request (1.3, 1.14). */
  getNumber(name: LimitName): Promise<number>;
}

export interface CognitoPort {
  listUsers(filter?: CognitoFilter, token?: string): Promise<CognitoPage>;
  adminGetUser(username: string): Promise<CognitoUser | null>;
  adminListGroupsForUser(username: string): Promise<string[]>;
  // Admin write operations of the allowlist (Requirement 25). Each throws
  // `TooManyRequestsException` on a throttle and `UserNotFoundException` for an unknown user.
  /** `MessageAction: SUPPRESS`, no temporary password, `email_verified` true (25.6). */
  adminCreateUser(email: string): Promise<CognitoUser>;
  adminAddUserToGroup(username: string, group: string): Promise<void>;
  adminRemoveUserFromGroup(username: string, group: string): Promise<void>;
  adminDisableUser(username: string): Promise<void>;
  adminEnableUser(username: string): Promise<void>;
  adminUserGlobalSignOut(username: string): Promise<void>;
}

export interface Clock {
  now(): Date;
}

/** ULID-based (GP-5). */
export interface Ids {
  next(prefix: IdPrefix): string;
}
