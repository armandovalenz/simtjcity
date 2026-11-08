import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { TooManyRequestsException, UserNotFoundException } from '../../ports/services.js';
import { AwsCognito } from './cognito.js';

// aws-sdk-client-mock only: no credentials, no network, nothing runs against AWS.
const mock = mockClient(CognitoIdentityProviderClient);
const named = (name: string) => Object.assign(new Error(name), { name });
const adapter = () =>
  new AwsCognito({
    client: new CognitoIdentityProviderClient({ region: 'us-west-2' }),
    userPoolId: 'us-west-2_TEST',
  });

beforeEach(() => mock.reset());

describe('AwsCognito allowlist writes (25.6)', () => {
  it('creates with MessageAction SUPPRESS, no password, a verified email, and returns createdAt', async () => {
    mock.on(AdminCreateUserCommand).resolves({
      User: {
        Username: 'sub-1',
        Enabled: true,
        UserStatus: 'FORCE_CHANGE_PASSWORD',
        UserCreateDate: new Date('2026-01-02T03:04:05.000Z'),
        Attributes: [
          { Name: 'sub', Value: 'sub-1' },
          { Name: 'email', Value: 'a@example.test' },
        ],
      },
    });
    const user = await adapter().adminCreateUser('a@example.test');
    const input = mock.commandCalls(AdminCreateUserCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      UserPoolId: 'us-west-2_TEST',
      MessageAction: 'SUPPRESS',
      UserAttributes: [
        { Name: 'email', Value: 'a@example.test' },
        { Name: 'email_verified', Value: 'true' },
      ],
    });
    expect(input).not.toHaveProperty('TemporaryPassword');
    expect(user).toMatchObject({
      userSub: 'sub-1',
      createdAt: '2026-01-02T03:04:05.000Z',
      userStatus: 'FORCE_CHANGE_PASSWORD',
    });
  });

  it('sends the group, disable and sign-out commands for the username', async () => {
    mock.on(AdminAddUserToGroupCommand).resolves({});
    mock.on(AdminDisableUserCommand).resolves({});
    mock.on(AdminUserGlobalSignOutCommand).resolves({});
    await adapter().adminAddUserToGroup('u1', 'simtj-player');
    await adapter().adminDisableUser('u1');
    await adapter().adminUserGlobalSignOut('u1');
    expect(mock.commandCalls(AdminAddUserToGroupCommand)[0]?.args[0].input).toEqual({
      UserPoolId: 'us-west-2_TEST',
      Username: 'u1',
      GroupName: 'simtj-player',
    });
    expect(mock.commandCalls(AdminDisableUserCommand)).toHaveLength(1);
    expect(mock.commandCalls(AdminUserGlobalSignOutCommand)).toHaveLength(1);
  });

  it('maps throttling and unknown users to the port exceptions', async () => {
    mock.on(AdminDisableUserCommand).rejects(named('TooManyRequestsException'));
    mock.on(AdminAddUserToGroupCommand).rejects(named('UserNotFoundException'));
    await expect(adapter().adminDisableUser('u1')).rejects.toBeInstanceOf(TooManyRequestsException);
    await expect(adapter().adminAddUserToGroup('u1', 'g')).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
  });
});
