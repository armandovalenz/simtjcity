import {
  TooManyRequestsException,
  UserNotFoundException,
  type CognitoPort,
} from '../../ports/services.js';
import type { CognitoFilter, CognitoPage, CognitoUser } from '../../ports/types.js';

export type CognitoMethod =
  | 'listUsers'
  | 'adminGetUser'
  | 'adminListGroupsForUser'
  | 'adminCreateUser'
  | 'adminAddUserToGroup'
  | 'adminRemoveUserFromGroup'
  | 'adminDisableUser'
  | 'adminEnableUser'
  | 'adminUserGlobalSignOut';

export interface FakeCognitoUser extends CognitoUser {
  readonly groups: readonly string[];
}

interface Injection {
  readonly method: CognitoMethod;
  readonly error: Error;
  readonly username: string | undefined;
  remaining: number;
}

const DEFAULT_PAGE_SIZE = 60;

/**
 * Cognito user pool fake. The username of a user is its `sub` (GP-18). Failures
 * are injected per method, optionally for one username.
 */
export class FakeCognito implements CognitoPort {
  private readonly users = new Map<string, FakeCognitoUser>();
  private readonly injections: Injection[] = [];
  private readonly pageSize: number;
  readonly calls: { method: CognitoMethod; username?: string }[] = [];
  /** Usernames passed to `adminUserGlobalSignOut`, in call order (25.13, 25.15). */
  readonly signedOut: string[] = [];
  private created = 0;

  constructor(options: { pageSize?: number } = {}) {
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  }

  addUser(
    user: Omit<FakeCognitoUser, 'groups' | 'enabled' | 'userStatus'> & Partial<FakeCognitoUser>,
  ): void {
    this.users.set(user.username, {
      enabled: true,
      userStatus: 'CONFIRMED',
      groups: [],
      ...user,
    });
  }

  setGroups(username: string, groups: readonly string[]): void {
    const user = this.users.get(username);
    if (user === undefined) throw new UserNotFoundException();
    this.users.set(username, { ...user, groups });
  }

  setEnabled(username: string, enabled: boolean): void {
    const user = this.users.get(username);
    if (user === undefined) throw new UserNotFoundException();
    this.users.set(username, { ...user, enabled });
  }

  /** Fails the next `times` calls of `method` (all users, or only `username`) with `error`. */
  injectFailure(
    method: CognitoMethod,
    error: Error,
    options: { times?: number; username?: string } = {},
  ): void {
    this.injections.push({
      method,
      error,
      username: options.username,
      remaining: options.times ?? 1,
    });
  }

  /** Drops every injected failure that has not fired. */
  clearInjections(): void {
    this.injections.length = 0;
  }

  throttle(method: CognitoMethod, options: { times?: number; username?: string } = {}): void {
    this.injectFailure(method, new TooManyRequestsException(), options);
  }

  listUsers(filter?: CognitoFilter, token?: string): Promise<CognitoPage> {
    return this.run('listUsers', undefined, () => {
      const all = [...this.users.values()]
        .filter((u) => filter?.sub === undefined || u.userSub === filter.sub)
        .filter((u) => filter?.email === undefined || u.email === filter.email)
        .filter((u) => filter?.group === undefined || u.groups.includes(filter.group))
        .sort((a, b) => a.username.localeCompare(b.username));
      const start = token === undefined ? 0 : Number.parseInt(token, 10);
      if (!Number.isInteger(start) || start < 0)
        throw new TypeError('InvalidParameterException: token');
      const users = all.slice(start, start + this.pageSize).map(toUser);
      const next = start + this.pageSize;
      return next < all.length ? { users, nextToken: String(next) } : { users };
    });
  }

  adminGetUser(username: string): Promise<CognitoUser | null> {
    return this.run('adminGetUser', username, () => {
      const user = this.users.get(username);
      return user === undefined ? null : toUser(user);
    });
  }

  adminListGroupsForUser(username: string): Promise<string[]> {
    return this.run('adminListGroupsForUser', username, () => {
      const user = this.users.get(username);
      if (user === undefined) throw new UserNotFoundException();
      return [...user.groups];
    });
  }

  /** Deterministic `sub` and creation time per created user; the username is the sub (GP-18). */
  adminCreateUser(email: string): Promise<CognitoUser> {
    return this.run('adminCreateUser', undefined, () => {
      if ([...this.users.values()].some((u) => u.email === email)) {
        throw new Error('UsernameExistsException');
      }
      this.created += 1;
      const sub = `00000000-0000-4000-8000-${String(this.created).padStart(12, '0')}`;
      const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, this.created)).toISOString();
      const user: FakeCognitoUser = {
        username: sub,
        userSub: sub,
        email,
        enabled: true,
        userStatus: 'FORCE_CHANGE_PASSWORD',
        createdAt,
        groups: [],
      };
      this.users.set(sub, user);
      return toUser(user);
    });
  }

  adminAddUserToGroup(username: string, group: string): Promise<void> {
    return this.run('adminAddUserToGroup', username, () => {
      const user = this.requireUser(username);
      if (!user.groups.includes(group))
        this.users.set(username, { ...user, groups: [...user.groups, group] });
    });
  }

  adminRemoveUserFromGroup(username: string, group: string): Promise<void> {
    return this.run('adminRemoveUserFromGroup', username, () => {
      const user = this.requireUser(username);
      this.users.set(username, { ...user, groups: user.groups.filter((g) => g !== group) });
    });
  }

  adminDisableUser(username: string): Promise<void> {
    return this.run('adminDisableUser', username, () => {
      this.users.set(username, { ...this.requireUser(username), enabled: false });
    });
  }

  adminEnableUser(username: string): Promise<void> {
    return this.run('adminEnableUser', username, () => {
      this.users.set(username, { ...this.requireUser(username), enabled: true });
    });
  }

  adminUserGlobalSignOut(username: string): Promise<void> {
    return this.run('adminUserGlobalSignOut', username, () => {
      this.requireUser(username);
      this.signedOut.push(username);
    });
  }

  private requireUser(username: string): FakeCognitoUser {
    const user = this.users.get(username);
    if (user === undefined) throw new UserNotFoundException();
    return user;
  }

  private run<T>(method: CognitoMethod, username: string | undefined, body: () => T): Promise<T> {
    this.calls.push(username === undefined ? { method } : { method, username });
    const injection = this.injections.find(
      (i) =>
        i.method === method &&
        i.remaining > 0 &&
        (i.username === undefined || i.username === username),
    );
    if (injection !== undefined) {
      injection.remaining -= 1;
      return Promise.reject(injection.error);
    }
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

function toUser(user: FakeCognitoUser): CognitoUser {
  return {
    username: user.username,
    userSub: user.userSub,
    email: user.email,
    ...(user.name === undefined ? {} : { name: user.name }),
    enabled: user.enabled,
    userStatus: user.userStatus,
    ...(user.createdAt === undefined ? {} : { createdAt: user.createdAt }),
  };
}
