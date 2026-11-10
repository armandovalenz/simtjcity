import { describe, expect, it } from 'vitest';
import { createLocalJwks } from '../testing/local-jwks.js';
import { createMemoryLookups } from './memory-lookups.js';
import { createAuthorizerHandler } from './handler.js';
import { createTokenVerifier } from './token.js';
import { loadAuthorizerConfig } from './config.js';

const SUB = '123e4567-e89b-12d3-a456-426614174000';
const CONTEXT = { invokedFunctionArn: 'arn:aws:lambda:us-west-2:123456789012:function:authorizer' };

function setup(
  lookups = createMemoryLookups({
    runs: { 'run-1': 'prj-1' },
    members: { 'prj-1': [SUB] },
    projects: { 'prj-1': 'active' },
  }),
  now = () => Date.now(),
) {
  const jwks = createLocalJwks({ nowSeconds: () => Math.floor(now() / 1000) });
  const lines: string[] = [];
  const handler = createAuthorizerHandler({
    config: loadAuthorizerConfig({
      USER_POOL_ID: jwks.userPoolId,
      ACCEPTED_CLIENT_IDS: jwks.clientId,
      SIMULATIONS_TABLE: 's',
      PROJECTS_TABLE: 'p',
      TOPIC_PREFIX: 'simtj/dev/',
      AWS_REGION: 'us-west-2',
    }),
    verifier: createTokenVerifier(
      { userPoolId: jwks.userPoolId, clientIds: [jwks.clientId] },
      {
        onVerifier: (v) => {
          jwks.preload(v);
        },
      },
    ),
    runs: lookups.runs,
    projects: lookups.projects,
    members: lookups.members,
    clock: { nowMs: now },
    log: (l) => lines.push(l),
  });
  const event = (token: string, runId = 'run-1'): unknown => ({
    protocolData: {
      http: {
        queryString: `x-amz-customauthorizer-name=simtj-dev-authorizer&runId=${runId}&token=${token}`,
      },
    },
    connectionMetadata: { id: '11111111-2222-3333-4444-555555555555' },
  });
  return { jwks, handler, lines, event, lookups };
}

describe('Iot_Authorizer handler (boundary)', () => {
  it('allows a Scenario Runner member with the run-scoped policy', async () => {
    const s = setup();
    const token = s.jwks.signAccessToken({ sub: SUB, 'cognito:groups': ['simtj-scenario-runner'] });
    const res = await s.handler(s.event(token), CONTEXT);
    expect(res).toMatchObject({ isAuthenticated: true, refreshAfterInSeconds: 300 });
    if (!res.isAuthenticated) throw new Error('expected allow');
    expect(res.principalId).toMatch(/^[0-9a-f]{32}$/);
    const text = JSON.stringify(res.policyDocuments);
    expect(text).toContain('simtj/dev/projects/prj-1/runs/run-1/events');
    expect(text).toContain(`client/${SUB}-*`);
    const log = JSON.parse(s.lines[0] ?? '{}') as Record<string, unknown>;
    expect(log['reason']).toBe('ALLOWED');
    expect(s.lines.join('\n')).not.toContain(SUB);
    expect(s.lines.join('\n')).not.toContain(token);
  });

  it('denies an expired token uniformly and logs TOKEN_EXPIRED', async () => {
    const s = setup();
    const token = s.jwks.signAccessToken({
      sub: SUB,
      exp: Math.floor(Date.now() / 1000) - 60,
      iat: 1,
    });
    const res = await s.handler(s.event(token), CONTEXT);
    expect(res).toEqual({ isAuthenticated: false });
    expect(JSON.parse(s.lines[0] ?? '{}')).toMatchObject({
      reason: 'TOKEN_EXPIRED',
      decision: 'deny',
    });
    expect(s.lookups.reads).toEqual([]);
  });

  it('denies with AUTHORIZER_ERROR when a lookup rejects', async () => {
    const s = setup(
      createMemoryLookups({
        runs: { 'run-1': 'prj-1' },
        projects: { 'prj-1': 'active' },
        fail: { project: new Error('boom') },
      }),
    );
    const token = s.jwks.signAccessToken({ sub: SUB });
    expect(await s.handler(s.event(token), CONTEXT)).toEqual({ isAuthenticated: false });
    expect(JSON.parse(s.lines[0] ?? '{}')).toMatchObject({ reason: 'AUTHORIZER_ERROR' });
  });

  it('logs "invalid" for a run id that fails the topic pattern', async () => {
    const s = setup();
    const token = s.jwks.signAccessToken({ sub: SUB });
    await s.handler(s.event(token, 'RUN/../x'), CONTEXT);
    expect(JSON.parse(s.lines[0] ?? '{}')).toMatchObject({
      runId: 'invalid',
      reason: 'RUN_NOT_FOUND',
    });
  });
});
