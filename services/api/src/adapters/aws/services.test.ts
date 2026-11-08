import {
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  JobStartFailed,
  TooManyRequestsException,
  UserNotFoundException,
} from '../../ports/services.js';
import { AwsCognito } from './cognito.js';
import { requireEnv } from './index.js';
import { AwsInvoker } from './invoker.js';
import { AwsJobs } from './jobs.js';
import { AwsParams } from './params.js';

// aws-sdk-client-mock only: no credentials, no network, nothing runs against AWS.
const sfn = mockClient(SFNClient);
const lambda = mockClient(LambdaClient);
const ssm = mockClient(SSMClient);
const cognito = mockClient(CognitoIdentityProviderClient);

const named = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  sfn.reset();
  lambda.reset();
  ssm.reset();
  cognito.reset();
});

describe('AwsJobs', () => {
  const jobs = () =>
    new AwsJobs({
      client: new SFNClient({ region: 'us-west-2' }),
      stateMachineArns: {
        networkPrep: 'arn:aws:states:us-west-2:111111111111:stateMachine:prep',
        demandBuild: 'arn:aws:states:us-west-2:111111111111:stateMachine:demand',
      },
    });

  it('starts the chosen machine with the execution name and JSON input', async () => {
    sfn.on(StartExecutionCommand).resolves({});
    await jobs().start('demandBuild', 'dbuild-01', { projectId: 'prj-1' });
    expect(sfn.commandCalls(StartExecutionCommand)[0]?.args[0].input).toEqual({
      stateMachineArn: 'arn:aws:states:us-west-2:111111111111:stateMachine:demand',
      name: 'dbuild-01',
      input: '{"projectId":"prj-1"}',
    });
    await jobs().start('networkPrep', 'area-01', {});
    expect(sfn.commandCalls(StartExecutionCommand)[1]?.args[0].input.stateMachineArn).toContain(
      ':prep',
    );
  });

  it('turns any failure into JobStartFailed carrying only the error name', async () => {
    sfn.on(StartExecutionCommand).rejects(named('ExecutionAlreadyExists'));
    const error = await jobs()
      .start('networkPrep', 'n', {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobStartFailed);
    expect((error as Error).message).toBe('ExecutionAlreadyExists');
  });
});

describe('AwsInvoker', () => {
  const invoker = () =>
    new AwsInvoker({
      client: new LambdaClient({ region: 'us-west-2' }),
      deletionWorkerFunction: 'SimTJ-Dev-project-delete-worker',
    });
  const event = { projectId: 'prj-1', correlationId: 'c-1', attemptId: 'a-1' };

  it('invokes asynchronously (InvocationType Event) with the three fields as the payload', async () => {
    lambda.on(InvokeCommand).resolves({ StatusCode: 202 });
    await invoker().invokeDeletionWorker(event);
    const input = lambda.commandCalls(InvokeCommand)[0]?.args[0].input;
    expect(input?.FunctionName).toBe('SimTJ-Dev-project-delete-worker');
    expect(input?.InvocationType).toBe('Event');
    expect(JSON.parse(new TextDecoder().decode(input?.Payload as Uint8Array))).toEqual(event);
  });

  it('fails when the invoke is not accepted', async () => {
    lambda.on(InvokeCommand).resolves({ StatusCode: 200 });
    await expect(invoker().invokeDeletionWorker(event)).rejects.toThrow(/not accepted/);
    lambda.on(InvokeCommand).resolves({ StatusCode: 202, FunctionError: 'Unhandled' });
    await expect(invoker().invokeDeletionWorker(event)).rejects.toThrow(/not accepted/);
    lambda.on(InvokeCommand).rejects(named('TooManyRequestsException'));
    await expect(invoker().invokeDeletionWorker(event)).rejects.toThrow('TooManyRequestsException');
  });
});

describe('AwsParams', () => {
  const params = () =>
    new AwsParams({
      client: new SSMClient({ region: 'us-west-2' }),
      parameterNames: { maxStudyAreaKm2: '/simtj/dev/limits/maxStudyAreaKm2' },
    });

  it('reads the parameter path on every call (no cache) and parses the number', async () => {
    ssm
      .on(GetParameterCommand)
      .resolvesOnce({ Parameter: { Value: '4' } })
      .resolvesOnce({ Parameter: { Value: '2.5' } });
    const p = params();
    expect(await p.getNumber('maxStudyAreaKm2')).toBe(4);
    expect(await p.getNumber('maxStudyAreaKm2')).toBe(2.5);
    const calls = ssm.commandCalls(GetParameterCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args[0].input).toEqual({ Name: '/simtj/dev/limits/maxStudyAreaKm2' });
  });

  it('fails for a missing parameter, an empty value and a non-number', async () => {
    ssm.on(GetParameterCommand).rejects(named('ParameterNotFound'));
    await expect(params().getNumber('maxStudyAreaKm2')).rejects.toThrow('ParameterNotFound');
    for (const Value of ['', 'abc', 'Infinity']) {
      ssm.on(GetParameterCommand).resolves({ Parameter: { Value } });
      await expect(params().getNumber('maxStudyAreaKm2')).rejects.toThrow(/InvalidParameter/);
    }
    ssm.on(GetParameterCommand).resolves({});
    await expect(params().getNumber('maxStudyAreaKm2')).rejects.toThrow(/InvalidParameter/);
  });
});

describe('AwsCognito', () => {
  const port = () =>
    new AwsCognito({
      client: new CognitoIdentityProviderClient({ region: 'us-west-2' }),
      userPoolId: 'pool-1',
    });
  const raw = (sub: string, email: string) => ({
    Username: sub,
    Attributes: [
      { Name: 'sub', Value: sub },
      { Name: 'email', Value: email },
    ],
    Enabled: true,
    UserStatus: 'CONFIRMED' as const,
  });

  it('adminGetUser sends Username = the given sub and maps the user', async () => {
    cognito.on(AdminGetUserCommand).resolves({
      Username: 'sub-1',
      UserAttributes: [
        { Name: 'sub', Value: 'sub-1' },
        { Name: 'email', Value: 'a@example.com' },
      ],
      Enabled: true,
      UserStatus: 'CONFIRMED',
    });
    expect(await port().adminGetUser('sub-1')).toEqual({
      username: 'sub-1',
      userSub: 'sub-1',
      email: 'a@example.com',
      enabled: true,
      userStatus: 'CONFIRMED',
    });
    expect(cognito.commandCalls(AdminGetUserCommand)[0]?.args[0].input).toEqual({
      UserPoolId: 'pool-1',
      Username: 'sub-1',
    });
  });

  it('adminGetUser returns null for an unknown user and maps throttling to the port exception', async () => {
    cognito.on(AdminGetUserCommand).rejects(named('UserNotFoundException'));
    expect(await port().adminGetUser('x')).toBeNull();
    cognito.on(AdminGetUserCommand).rejects(named('TooManyRequestsException'));
    await expect(port().adminGetUser('x')).rejects.toBeInstanceOf(TooManyRequestsException);
  });

  it('adminListGroupsForUser sends Username = userSub, follows NextToken, and maps unknown user', async () => {
    cognito
      .on(AdminListGroupsForUserCommand)
      .resolvesOnce({ Groups: [{ GroupName: 'Admin' }], NextToken: 't1' })
      .resolvesOnce({ Groups: [{ GroupName: 'Planner' }] });
    expect(await port().adminListGroupsForUser('sub-1')).toEqual(['Admin', 'Planner']);
    const calls = cognito.commandCalls(AdminListGroupsForUserCommand).map((c) => c.args[0].input);
    expect(calls[0]).toEqual({ UserPoolId: 'pool-1', Username: 'sub-1' });
    expect(calls[1]).toEqual({ UserPoolId: 'pool-1', Username: 'sub-1', NextToken: 't1' });

    cognito.on(AdminListGroupsForUserCommand).rejects(named('UserNotFoundException'));
    await expect(port().adminListGroupsForUser('gone')).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
    cognito.on(AdminListGroupsForUserCommand).rejects(named('TooManyRequestsException'));
    await expect(port().adminListGroupsForUser('x')).rejects.toBeInstanceOf(
      TooManyRequestsException,
    );
  });

  it('listUsers filters by email with a quoted filter and pages with PaginationToken', async () => {
    cognito.on(ListUsersCommand).resolves({
      Users: [raw('sub-1', 'a@example.com')],
      PaginationToken: 'next',
    });
    const page = await port().listUsers({ email: 'a"b@example.com' }, 'tok');
    expect(page.nextToken).toBe('next');
    expect(page.users[0]?.userSub).toBe('sub-1');
    expect(cognito.commandCalls(ListUsersCommand)[0]?.args[0].input).toEqual({
      UserPoolId: 'pool-1',
      Filter: 'email = "a\\"b@example.com"',
      PaginationToken: 'tok',
    });
  });

  it('listUsers by group uses ListUsersInGroup, and applies an email filter client-side', async () => {
    cognito.on(ListUsersInGroupCommand).resolves({
      Users: [raw('sub-1', 'a@example.com'), raw('sub-2', 'b@example.com')],
    });
    const page = await port().listUsers({ group: 'Admin', email: 'b@example.com' });
    expect(page.users.map((u) => u.userSub)).toEqual(['sub-2']);
    expect(page.nextToken).toBeUndefined();
    expect(cognito.commandCalls(ListUsersInGroupCommand)[0]?.args[0].input).toEqual({
      UserPoolId: 'pool-1',
      GroupName: 'Admin',
    });
    expect(cognito.commandCalls(ListUsersCommand)).toHaveLength(0);
  });

  it('listUsers without a filter sends no Filter and maps throttling', async () => {
    cognito.on(ListUsersCommand).resolves({ Users: [] });
    expect(await port().listUsers()).toEqual({ users: [] });
    expect(cognito.commandCalls(ListUsersCommand)[0]?.args[0].input).toEqual({
      UserPoolId: 'pool-1',
    });
    cognito.on(ListUsersCommand).rejects(named('TooManyRequestsException'));
    await expect(port().listUsers()).rejects.toBeInstanceOf(TooManyRequestsException);
  });
});

describe('requireEnv', () => {
  it('returns a set variable and names a missing one without printing values', () => {
    expect(requireEnv({ A: 'x' }, 'A')).toBe('x');
    expect(() => requireEnv({ A: '' }, 'A')).toThrow('missing environment variable A');
    expect(() => requireEnv({}, 'B')).toThrow('missing environment variable B');
  });
});
