import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { describe, expect, it } from 'vitest';
import { createLocalJwks } from '../testing/local-jwks.js';
import { loadAuthorizerConfig } from './config.js';
import { decideConnection, readRole, type DecisionInput } from './decide.js';
import { parseConnectionParams } from './parse-event.js';
import { buildConnectionPolicy, connectionTtls, DENY_RESPONSE } from './policy.js';
import { createDynamoLookups } from './ports.js';
import { createTokenVerifier, classifyTokenError } from './token.js';
import { buildRunTopics } from '../topics.js';
import { JwtExpiredError } from 'aws-jwt-verify/error';

const ev = (qs: string): unknown => ({ protocolData: { http: { queryString: qs } } });

describe('parseConnectionParams', () => {
  it('reads one token and one runId', () => {
    expect(
      parseConnectionParams(ev('x-amz-customauthorizer-name=a&runId=run-1&token=abc')),
    ).toEqual({
      token: 'abc',
      runId: 'run-1',
    });
  });
  it('ignores spoofed role/projectId/groups parameters', () => {
    const p = parseConnectionParams(
      ev('token=t&runId=run-1&role=simtj-admin&projectId=prj-x&groups=a'),
    );
    expect(p).toEqual({ token: 't', runId: 'run-1' });
  });
  it('returns null for repeated, missing or oversized values', () => {
    expect(parseConnectionParams(ev('token=a&token=b&runId=run-1')).token).toBeNull();
    expect(parseConnectionParams({}).token).toBeNull();
    expect(parseConnectionParams(ev(`token=${'a'.repeat(8193)}`)).token).toBeNull();
    expect(parseConnectionParams({ protocolData: { http: {} } }).runId).toBeNull();
  });
  it('does not read headers', () => {
    const e = {
      protocolData: { http: { queryString: 'runId=run-1', headers: { token: 'h' } } },
      token: 'top',
    };
    expect(parseConnectionParams(e).token).toBeNull();
  });
});

describe('token verifier', () => {
  const jwks = createLocalJwks();
  const verifier = createTokenVerifier(
    { userPoolId: jwks.userPoolId, clientIds: [jwks.clientId] },
    {
      onVerifier: (v) => {
        jwks.preload(v);
      },
    },
  );
  it('accepts a valid access token', async () => {
    const t = jwks.signAccessToken({ sub: 'u1' });
    const r = await verifier.verify(t);
    expect(r).toMatchObject({ ok: true, sub: 'u1' });
  });
  it.each([
    ['expired', { exp: Math.floor(Date.now() / 1000) - 10, iat: 1 }, 'TOKEN_EXPIRED'],
    ['wrong client_id', { client_id: 'other' }, 'TOKEN_INVALID'],
    ['wrong token_use', { token_use: 'id' }, 'TOKEN_INVALID'],
    ['wrong iss', { iss: 'https://evil.example/pool' }, 'TOKEN_INVALID'],
  ])('rejects %s', async (_n, claims, reason) => {
    const r = await verifier.verify(jwks.signAccessToken(claims));
    expect(r).toEqual({ ok: false, reason });
  });
  it('rejects a tampered signature, malformed and absent tokens', async () => {
    expect(await verifier.verify(jwks.signAccessToken({}, { tamper: true }))).toEqual({
      ok: false,
      reason: 'TOKEN_INVALID',
    });
    expect(await verifier.verify('not.a.jwt')).toEqual({ ok: false, reason: 'TOKEN_INVALID' });
    expect(await verifier.verify(null)).toEqual({ ok: false, reason: 'TOKEN_INVALID' });
  });
  it('classifies errors', () => {
    expect(classifyTokenError(new JwtExpiredError('x', {}, {} as never))).toBe('TOKEN_EXPIRED');
    expect(classifyTokenError(new Error('x'))).toBe('TOKEN_INVALID');
  });
});

describe('decideConnection / readRole', () => {
  const ok = { ok: true as const, sub: 's', groups: [], exp: 1 };
  const base: DecisionInput = {
    token: ok,
    role: 'simtj-scenario-runner',
    run: { found: true, projectId: 'prj-1' },
    project: 'active',
    isMember: true,
  };
  it('allows a member Scenario Runner', () => {
    expect(decideConnection(base)).toMatchObject({ allowed: true, reason: 'ALLOWED' });
  });
  it('denies a Player member with ROLE_DENIED', () => {
    expect(decideConnection({ ...base, role: 'simtj-player' }).reason).toBe('ROLE_DENIED');
  });
  it('denies a non-member Scenario Runner', () => {
    expect(decideConnection({ ...base, isMember: false }).reason).toBe('NOT_A_MEMBER');
  });
  it('denies Admin on a deleting project with RUN_NOT_FOUND', () => {
    expect(
      decideConnection({ ...base, role: 'simtj-admin', project: 'deleting', isMember: null })
        .reason,
    ).toBe('RUN_NOT_FOUND');
  });
  it('allows Admin without a membership read', () => {
    expect(decideConnection({ ...base, role: 'simtj-admin', isMember: null }).allowed).toBe(true);
  });
  it('reads exactly one valid group', () => {
    expect(readRole(['simtj-admin', 'simtj-player'])).toBeNull();
    expect(readRole(['nope'])).toBeNull();
    expect(readRole('simtj-admin')).toBeNull();
    expect(readRole(['simtj-player'])).toBe('simtj-player');
  });
});

describe('policy', () => {
  const topics = buildRunTopics('demo', 'prj-' + 'a'.repeat(64), 'run-' + 'b'.repeat(64));
  const sub = '123e4567-e89b-12d3-a456-426614174000';
  it('stays under 2,048 characters per document at maximum ID length', () => {
    const docs = buildConnectionPolicy({
      region: 'ap-southeast-2',
      accountId: '123456789012',
      callerSub: sub,
      topics,
    });
    for (const d of docs) expect(JSON.stringify(d).length).toBeLessThan(2048);
  });
  it('clamps the TTL', () => {
    expect(connectionTtls(1010, 1000).disconnectAfterInSeconds).toBe(300);
    expect(connectionTtls(4600, 1000).disconnectAfterInSeconds).toBe(3600);
    expect(connectionTtls(101_000, 1000).disconnectAfterInSeconds).toBe(86_400);
    expect(connectionTtls(1, 1000).refreshAfterInSeconds).toBe(300);
  });
  it('has a frozen deny response', () => {
    expect(Object.isFrozen(DENY_RESPONSE)).toBe(true);
    expect(DENY_RESPONSE).toEqual({ isAuthenticated: false });
  });
});

describe('config and DynamoDB lookups', () => {
  const good = {
    USER_POOL_ID: 'us-west-2_AbC123',
    ACCEPTED_CLIENT_IDS: 'c1,c2',
    SIMULATIONS_TABLE: 'sim',
    PROJECTS_TABLE: 'prj',
    TOPIC_PREFIX: 'simtj/dev/',
    AWS_REGION: 'us-west-2',
  };
  it('loads a valid configuration and captures the environment', () => {
    expect(loadAuthorizerConfig(good)).toMatchObject({ env: 'dev', clientIds: ['c1', 'c2'] });
  });
  it.each([
    ['USER_POOL_ID', 'bad'],
    ['ACCEPTED_CLIENT_IDS', 'a,b,c,d,e,f'],
    ['ACCEPTED_CLIENT_IDS', ''],
    ['TOPIC_PREFIX', 'simtj/prod/'],
    ['TOPIC_PREFIX', 'simtj/dev'],
    ['SIMULATIONS_TABLE', ''],
  ])('throws on a bad %s', (k, v) => {
    expect(() => loadAuthorizerConfig({ ...good, [k]: v })).toThrow();
  });

  it('uses the documented key layout with consistent reads', async () => {
    const ddb = mockClient(DynamoDBClient);
    ddb.on(GetItemCommand).resolves({});
    ddb
      .on(GetItemCommand, { Key: { PK: { S: 'RUN#run-1' }, SK: { S: 'META' } } })
      .resolves({ Item: { projectId: { S: 'prj-1' } } });
    ddb
      .on(GetItemCommand, { Key: { PK: { S: 'PROJECT#prj-1' }, SK: { S: 'MEMBER#u1' } } })
      .resolves({ Item: { PK: { S: 'PROJECT#prj-1' } } });
    ddb
      .on(GetItemCommand, { Key: { PK: { S: 'PROJECT#prj-1' }, SK: { S: 'META' } } })
      .resolves({ Item: { PK: { S: 'PROJECT#prj-1' }, deleting: { BOOL: true } } });
    ddb.on(GetItemCommand, { Key: { PK: { S: 'PROJECT#prj-2' }, SK: { S: 'META' } } }).resolves({});
    const l = createDynamoLookups({
      client: new DynamoDBClient({ region: 'us-west-2' }),
      simulationsTable: 'sim',
      projectsTable: 'prj',
    });
    expect(await l.runs.getRunProjectId('run-1')).toBe('prj-1');
    expect(await l.members.isMember('prj-1', 'u1')).toBe(true);
    expect(await l.members.isMember('prj-1', 'u2')).toBe(false);
    expect(await l.projects.getProjectState('prj-1')).toBe('deleting');
    expect(await l.projects.getProjectState('prj-2')).toBe('missing');
    for (const c of ddb.commandCalls(GetItemCommand))
      expect(c.args[0].input.ConsistentRead).toBe(true);
    const before = ddb.commandCalls(GetItemCommand).length;
    expect(await l.runs.getRunProjectId('bad id')).toBeNull();
    expect(ddb.commandCalls(GetItemCommand).length).toBe(before);
    ddb.restore();
  });
});
