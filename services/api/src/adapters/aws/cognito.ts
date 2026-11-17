import { tagAwsErrors } from '../../log/failure.js';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminUserGlobalSignOutCommand,
  ListUsersCommand,
  ListUsersInGroupCommand,
  type AttributeType,
  type CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  TooManyRequestsException,
  UserNotFoundException,
  type CognitoPort,
} from '../../ports/services.js';
import type { CognitoFilter, CognitoPage, CognitoUser } from '../../ports/types.js';

const MAX_GROUP_PAGES = 10;

export interface AwsCognitoOptions {
  readonly client: CognitoIdentityProviderClient;
  /** `USER_POOL_ID` */
  readonly userPoolId: string;
}

interface RawUser {
  Username?: string | undefined;
  Attributes?: AttributeType[] | undefined;
  UserAttributes?: AttributeType[] | undefined;
  Enabled?: boolean | undefined;
  UserStatus?: string | undefined;
  UserCreateDate?: Date | undefined;
}

function attribute(attributes: AttributeType[] | undefined, name: string): string | undefined {
  return attributes?.find((a) => a.Name === name)?.Value;
}

function toUser(raw: RawUser): CognitoUser {
  const attributes = raw.Attributes ?? raw.UserAttributes;
  const username = raw.Username ?? '';
  const name = attribute(attributes, 'name');
  return {
    username,
    userSub: attribute(attributes, 'sub') ?? username,
    email: attribute(attributes, 'email') ?? '',
    ...(name === undefined ? {} : { name }),
    enabled: raw.Enabled ?? false,
    userStatus: raw.UserStatus ?? '',
    ...(raw.UserCreateDate === undefined ? {} : { createdAt: raw.UserCreateDate.toISOString() }),
  };
}

/** A throttle becomes the port exception, so `error.name` checks work for both adapters (25.22). */
function mapError(error: unknown): unknown {
  if (error instanceof Error && error.name === 'TooManyRequestsException') {
    return new TooManyRequestsException();
  }
  if (error instanceof Error && error.name === 'UserNotFoundException') {
    return new UserNotFoundException();
  }
  return error;
}

/** Quotes a value for a `ListUsers` filter string. */
function quoteFilterValue(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** Cognito adapter. The username of a user is its `sub` (GP-18). */
export class AwsCognito implements CognitoPort {
  private readonly client: CognitoIdentityProviderClient;
  private readonly userPoolId: string;

  constructor(options: AwsCognitoOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.userPoolId = options.userPoolId;
  }

  async listUsers(filter?: CognitoFilter, token?: string): Promise<CognitoPage> {
    try {
      if (filter?.group !== undefined) {
        // `ListUsers` cannot filter by group.
        const out = await this.client.send(
          new ListUsersInGroupCommand({
            UserPoolId: this.userPoolId,
            GroupName: filter.group,
            ...(token === undefined ? {} : { NextToken: token }),
          }),
        );
        const users = (out.Users ?? [])
          .map(toUser)
          .filter((u) => filter.email === undefined || u.email === filter.email)
          .filter((u) => filter.sub === undefined || u.userSub === filter.sub);
        return out.NextToken === undefined ? { users } : { users, nextToken: out.NextToken };
      }
      const out = await this.client.send(
        new ListUsersCommand({
          UserPoolId: this.userPoolId,
          ...(filter?.sub !== undefined
            ? { Filter: `sub = ${quoteFilterValue(filter.sub)}` }
            : filter?.email === undefined
              ? {}
              : { Filter: `email = ${quoteFilterValue(filter.email)}` }),
          ...(token === undefined ? {} : { PaginationToken: token }),
        }),
      );
      const users = (out.Users ?? []).map(toUser);
      return out.PaginationToken === undefined
        ? { users }
        : { users, nextToken: out.PaginationToken };
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminGetUser(username: string): Promise<CognitoUser | null> {
    try {
      const out = await this.client.send(
        new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
      return toUser(out);
    } catch (error) {
      if (error instanceof Error && error.name === 'UserNotFoundException') return null;
      throw mapError(error);
    }
  }

  async adminListGroupsForUser(username: string): Promise<string[]> {
    const groups: string[] = [];
    let token: string | undefined;
    try {
      for (let page = 0; page < MAX_GROUP_PAGES; page += 1) {
        const out = await this.client.send(
          new AdminListGroupsForUserCommand({
            UserPoolId: this.userPoolId,
            Username: username,
            ...(token === undefined ? {} : { NextToken: token }),
          }),
        );
        for (const g of out.Groups ?? []) if (g.GroupName !== undefined) groups.push(g.GroupName);
        token = out.NextToken;
        if (token === undefined) return groups;
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'UserNotFoundException') {
        throw new UserNotFoundException();
      }
      throw mapError(error);
    }
    throw new Error('AdminListGroupsForUser returned too many pages');
  }

  /** `MessageAction: SUPPRESS`, no `TemporaryPassword` (25.6). */
  async adminCreateUser(email: string): Promise<CognitoUser> {
    try {
      const out = await this.client.send(
        new AdminCreateUserCommand({
          UserPoolId: this.userPoolId,
          Username: email,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
        }),
      );
      if (out.User === undefined) throw new Error('AdminCreateUser returned no user');
      return toUser(out.User);
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminAddUserToGroup(username: string, group: string): Promise<void> {
    try {
      await this.client.send(
        new AdminAddUserToGroupCommand({
          UserPoolId: this.userPoolId,
          Username: username,
          GroupName: group,
        }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminRemoveUserFromGroup(username: string, group: string): Promise<void> {
    try {
      await this.client.send(
        new AdminRemoveUserFromGroupCommand({
          UserPoolId: this.userPoolId,
          Username: username,
          GroupName: group,
        }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminDisableUser(username: string): Promise<void> {
    try {
      await this.client.send(
        new AdminDisableUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminEnableUser(username: string): Promise<void> {
    try {
      await this.client.send(
        new AdminEnableUserCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }

  async adminUserGlobalSignOut(username: string): Promise<void> {
    try {
      await this.client.send(
        new AdminUserGlobalSignOutCommand({ UserPoolId: this.userPoolId, Username: username }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }
}
