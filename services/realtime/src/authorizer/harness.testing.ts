// Test harness shared by the authorizer property tests (Properties 1, 2, 28). Local JWKS, memory
// lookups that record reads, scripted faults. A LABELLED FAKE: no AWS service is contacted.
import { PERMISSION_MATRIX } from '@simtj/contracts';
import fc from 'fast-check';
import { createFailingJwksCache, createLocalJwks } from '../testing/local-jwks.js';
import { createMemoryLookups, type MemoryRead } from './memory-lookups.js';
import { createAuthorizerHandler, type AuthorizerResponse } from './handler.js';
import { loadAuthorizerConfig } from './config.js';
import { createTokenVerifier } from './token.js';

export const NOW_SECONDS = 1_800_000_000;
export const SUB = '123e4567-e89b-12d3-a456-426614174000';
export const CONTEXT = {
  invokedFunctionArn: 'arn:aws:lambda:us-west-2:123456789012:function:authorizer',
};
export const PROJECT_ID = 'prj-propproject';
export const RUN_ID = 'run-proprun';

export const TOKEN_STATES = [
  'valid',
  'expired',
  'wrongClient',
  'wrongUse',
  'wrongIssuer',
  'tampered',
  'malformed',
  'absent',
] as const;
export type TokenState = (typeof TOKEN_STATES)[number];

export type GroupsShape =
  | { kind: 'role'; role: string }
  | { kind: 'unknown' }
  | { kind: 'two' }
  | { kind: 'empty' }
  | { kind: 'nonArray' }
  | { kind: 'absent' };

export type FaultPoint = 'jwks' | 'run' | 'project' | 'member';
export type FaultKind = 'throw' | 'reject' | 'timeout';

export interface Scenario {
  token: TokenState;
  groups: GroupsShape;
  isMember: boolean;
  run: 'present' | 'missing' | 'invalid';
  project: 'active' | 'deleting' | 'missing';
  spoof: readonly (readonly [string, string])[];
  fault: { point: FaultPoint; kind: FaultKind } | null;
}

const ROLE_LIST = ['simtj-admin', 'simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'];

export const groupsArbitrary: fc.Arbitrary<GroupsShape> = fc.oneof(
  fc.constantFrom(...ROLE_LIST).map((role): GroupsShape => ({ kind: 'role', role })),
  fc.constant<GroupsShape>({ kind: 'unknown' }),
  fc.constant<GroupsShape>({ kind: 'two' }),
  fc.constant<GroupsShape>({ kind: 'empty' }),
  fc.constant<GroupsShape>({ kind: 'nonArray' }),
  fc.constant<GroupsShape>({ kind: 'absent' }),
);

export const spoofArbitrary = fc.array(
  fc.tuple(
    fc.constantFrom('role', 'projectId', 'groups', 'cognito:groups', 'sub', 'username'),
    fc.constantFrom('simtj-admin', 'prj-other', 'simtj-player', 'x'),
  ),
  { maxLength: 3 },
);

export const baseScenarioArbitrary: fc.Arbitrary<Omit<Scenario, 'fault' | 'project'>> = fc.record({
  token: fc.constantFrom(...TOKEN_STATES),
  groups: groupsArbitrary,
  isMember: fc.boolean(),
  run: fc.constantFrom('present', 'missing', 'invalid'),
  spoof: spoofArbitrary,
});

export const faultArbitrary: fc.Arbitrary<Scenario['fault']> = fc.option(
  fc.record({
    point: fc.constantFrom<FaultPoint>('jwks', 'run', 'project', 'member'),
    kind: fc.constantFrom<FaultKind>('throw', 'reject', 'timeout'),
  }),
  { nil: null },
);

export interface Outcome {
  allowed: boolean;
  reason: string;
  reads: readonly MemoryRead['kind'][];
}

function groupsValue(g: GroupsShape): unknown {
  switch (g.kind) {
    case 'role':
      return [g.role];
    case 'unknown':
      return ['not-a-role'];
    case 'two':
      return ['simtj-admin', 'simtj-player'];
    case 'empty':
      return [];
    case 'nonArray':
      return 'simtj-admin';
    case 'absent':
      return undefined;
  }
}

const faultError = (kind: FaultKind): Error => {
  const e = new Error(`scripted ${kind}`);
  if (kind === 'timeout') e.name = 'TimeoutError';
  return e;
};

/** The reference: which outcome the access model requires (independent of the handler). */
export function expectedOutcome(s: Scenario): Outcome {
  // aws-jwt-verify rejects a wrong `iss` from the unverified payload before it fetches the JWKS,
  // so only tokens that reach key lookup can hit a JWKS fault.
  const reachesJwks = !['malformed', 'absent', 'wrongIssuer'].includes(s.token);
  const jwksFault = s.fault?.point === 'jwks';
  if (reachesJwks && jwksFault) return { allowed: false, reason: 'AUTHORIZER_ERROR', reads: [] };
  if (s.token === 'absent' || s.token === 'malformed' || s.token === 'tampered') {
    return { allowed: false, reason: 'TOKEN_INVALID', reads: [] };
  }
  if (s.token === 'expired') return { allowed: false, reason: 'TOKEN_EXPIRED', reads: [] };
  if (s.token !== 'valid') return { allowed: false, reason: 'TOKEN_INVALID', reads: [] };
  const role = s.groups.kind === 'role' ? s.groups.role : null;
  const granted =
    role !== null &&
    PERMISSION_MATRIX[role as keyof typeof PERMISSION_MATRIX]['run.viewLive'] === 'ALLOW';
  if (!granted) return { allowed: false, reason: 'ROLE_DENIED', reads: [] };
  if (s.run === 'invalid') return { allowed: false, reason: 'RUN_NOT_FOUND', reads: [] };
  const reads: MemoryRead['kind'][] = ['run'];
  if (s.fault?.point === 'run') return { allowed: false, reason: 'AUTHORIZER_ERROR', reads };
  if (s.run === 'missing') return { allowed: false, reason: 'RUN_NOT_FOUND', reads };
  reads.push('project');
  const needsMember = role !== 'simtj-admin';
  if (needsMember) reads.push('member');
  if (s.fault?.point === 'project' || (needsMember && s.fault?.point === 'member')) {
    return { allowed: false, reason: 'AUTHORIZER_ERROR', reads };
  }
  if (s.project !== 'active') return { allowed: false, reason: 'RUN_NOT_FOUND', reads };
  if (needsMember && !s.isMember) return { allowed: false, reason: 'NOT_A_MEMBER', reads };
  return { allowed: true, reason: 'ALLOWED', reads };
}

export interface World {
  invoke(s: Scenario): Promise<{
    response: AuthorizerResponse;
    lines: string[];
    reads: MemoryRead['kind'][];
    token: string;
  }>;
}

export function createWorld(): World {
  const nowSeconds = (): number => NOW_SECONDS;
  const jwks = createLocalJwks({ nowSeconds });
  const verifierConfig = { userPoolId: jwks.userPoolId, clientIds: [jwks.clientId] };
  const good = createTokenVerifier(verifierConfig, {
    onVerifier: (v) => {
      jwks.preload(v);
    },
  });
  const failing = createTokenVerifier(verifierConfig, { jwksCache: createFailingJwksCache() });
  const config = loadAuthorizerConfig({
    USER_POOL_ID: jwks.userPoolId,
    ACCEPTED_CLIENT_IDS: jwks.clientId,
    SIMULATIONS_TABLE: 'sim',
    PROJECTS_TABLE: 'prj',
    TOPIC_PREFIX: 'simtj/dev/',
    AWS_REGION: 'us-west-2',
  });

  const tokenFor = (s: Scenario): string | null => {
    const groups = groupsValue(s.groups);
    const claims: Record<string, unknown> = { sub: SUB };
    if (groups === undefined) claims['cognito:groups'] = undefined;
    else claims['cognito:groups'] = groups;
    switch (s.token) {
      case 'valid':
        return jwks.signAccessToken(claims);
      case 'expired':
        return jwks.signAccessToken({ ...claims, exp: NOW_SECONDS - 60, iat: NOW_SECONDS - 3600 });
      case 'wrongClient':
        return jwks.signAccessToken({ ...claims, client_id: 'someoneelse' });
      case 'wrongUse':
        return jwks.signAccessToken({ ...claims, token_use: 'id' });
      case 'wrongIssuer':
        return jwks.signAccessToken({ ...claims, iss: 'https://evil.example/pool' });
      case 'tampered':
        return jwks.signAccessToken(claims, { tamper: true });
      case 'malformed':
        return 'not-a-jwt';
      case 'absent':
        return null;
    }
  };

  return {
    async invoke(s) {
      const fail = s.fault;
      const failMap: Partial<Record<'run' | 'project' | 'member', Error>> = {};
      if (fail !== null && fail.point !== 'jwks') failMap[fail.point] = faultError(fail.kind);
      const lookups = createMemoryLookups({
        runs: s.run === 'present' ? { [RUN_ID]: PROJECT_ID } : {},
        members: { [PROJECT_ID]: s.isMember ? [SUB] : [] },
        projects: s.project === 'missing' ? {} : { [PROJECT_ID]: s.project },
        fail: failMap,
      });
      const lines: string[] = [];
      const handler = createAuthorizerHandler({
        config,
        verifier: fail?.point === 'jwks' ? failing : good,
        runs: lookups.runs,
        projects: lookups.projects,
        members: lookups.members,
        clock: { nowMs: () => NOW_SECONDS * 1000 },
        log: (l) => lines.push(l),
      });
      const token = tokenFor(s);
      const params = new URLSearchParams();
      params.append('x-amz-customauthorizer-name', 'simtj-dev-authorizer');
      params.append(
        'runId',
        s.run === 'invalid' ? 'RUN/../x' : s.run === 'missing' ? 'run-nope' : RUN_ID,
      );
      if (token !== null) params.append('token', token);
      for (const [k, v] of s.spoof) params.append(k, v);
      const event = {
        protocolData: {
          http: { queryString: params.toString(), headers: { role: 'simtj-admin' } },
        },
        connectionMetadata: { id: '11111111-2222-3333-4444-555555555555' },
      };
      const response = await handler(event, CONTEXT);
      return { response, lines, reads: lookups.reads.map((r) => r.kind), token: token ?? '' };
    },
  };
}
