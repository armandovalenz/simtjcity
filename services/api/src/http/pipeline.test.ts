import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ERROR_CODE_TABLE,
  ID_SCHEMAS,
  MAX_REQUEST_BODY_BYTES,
  PERMISSIONS,
  PERMISSION_MATRIX,
  ROLES,
  type ErrorCode,
  type Permission,
  type Role,
} from '@simtj/contracts';
import { createMemoryPorts } from '../adapters/memory/index.js';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import { IDEMPOTENCY_LOCK_SECONDS } from '../idempotency/gate.js';
import { createCapturingLogger } from '../log/logger.js';
import type { Db } from '../ports/db.js';
import type { Key } from '../ports/types.js';
import { fromItem, membershipKey, projectKey, projectToItem } from '../store/items.js';
import { encodeCursor } from './cursor.js';
import { decodeCursor } from './cursor.js';
import { DomainError, ERROR_MESSAGES } from './errors.js';
import {
  route,
  type ApiEvent,
  type Deps,
  type HandlerResult,
  type PathParamSpec,
  type RequestContext,
} from './pipeline.js';

const ADMIN_SUB = '11111111-1111-4111-8111-111111111111';
const USER_SUB = '22222222-2222-4222-8222-222222222222';
const OTHER_SUB = '33333333-3333-4333-8333-333333333333';
const CID = '44444444-4444-4444-8444-444444444444';
const IDEM_KEY = 'idem-0123456789abcdef';
const CREATED_AT = '2026-01-01T00:00:00.000Z';

interface Harness {
  readonly ports: ReturnType<typeof createMemoryPorts>;
  readonly injector: FaultInjector;
  readonly deps: Deps;
  readonly logger: ReturnType<typeof createCapturingLogger>;
  readonly batchGetKeys: Key[];
  /** Every call that could write an item or an object, and every Cognito call. */
  readonly writes: () => number;
}

function harness(): Harness {
  const ports = createMemoryPorts();
  const injector = new FaultInjector();
  const logger = createCapturingLogger();
  const batchGetKeys: Key[] = [];
  const faulted: Db = withFaults('db', ports.db, injector);
  const db = new Proxy(faulted, {
    get(target, prop, receiver) {
      if (prop === 'batchGet') {
        return (keys: Key[], opts: { consistent: true }) => {
          batchGetKeys.push(...keys);
          return target.batchGet(keys, opts);
        };
      }
      const v: unknown = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  const deps: Deps = {
    db,
    blob: withFaults('blob', ports.blob, injector),
    jobs: withFaults('jobs', ports.jobs, injector),
    invoker: withFaults('invoker', ports.invoker, injector),
    params: withFaults('params', ports.params, injector),
    cognito: withFaults('cognito', ports.cognito, injector),
    clock: ports.clock,
    ids: ports.ids,
    logger,
  };
  const writes = (): number =>
    ['db.put', 'db.update', 'db.delete', 'db.batchDelete', 'db.transact'].reduce(
      (n, t) => n + injector.count(t),
      0,
    ) +
    injector.count('blob') +
    injector.count('jobs') +
    injector.count('invoker') +
    injector.count('cognito');
  return { ports, injector, deps, logger, batchGetKeys, writes };
}

const projectItem = (projectId: string, extra: Record<string, unknown> = {}) =>
  projectToItem({
    schemaVersion: '1.0.0',
    projectId,
    createdBy: ADMIN_SUB,
    name: 'Zona',
    createdAt: CREATED_AT,
    ...extra,
  });

function event(opts: {
  sub?: string | undefined;
  groups?: unknown;
  headers?: Record<string, string>;
  path?: Record<string, string>;
  query?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
}): ApiEvent {
  const claims: Record<string, unknown> = {};
  if (opts.sub !== undefined) claims['sub'] = opts.sub;
  if (opts.groups !== undefined) claims['cognito:groups'] = opts.groups;
  return {
    headers: opts.headers ?? {},
    pathParameters: opts.path ?? {},
    queryStringParameters: opts.query ?? {},
    ...(opts.body === undefined ? {} : { body: opts.body }),
    ...(opts.isBase64Encoded === undefined ? {} : { isBase64Encoded: opts.isBase64Encoded }),
    requestContext: { requestId: 'req-1', authorizer: { jwt: { claims } } },
  };
}

const asAdmin = (rest: Parameters<typeof event>[0] = {}): ApiEvent =>
  event({ sub: ADMIN_SUB, groups: ['simtj-admin'], ...rest });

const projectPath: PathParamSpec<{ projectId: string }> = { projectId: ID_SCHEMAS.prj };

/** `GET /projects/{projectId}`: project-scoped read of the Project item. */
function getProjectRoute(permission: Permission = 'project.view') {
  return route<undefined, undefined, { projectId: string }>(
    {
      routeKey: 'GET /projects/{projectId}',
      permission,
      projectScoped: true,
      idempotent: false,
      path: projectPath,
      response: 'Project',
    },
    async ({ path, deps }) => {
      const item = await deps.db.get(projectKey(path.projectId), { consistent: true });
      if (item === null) throw new DomainError('NOT_FOUND');
      const project = fromItem('Project', item);
      return { status: 200, body: project };
    },
  );
}

/** `POST /projects` (non-project, idempotent): writes one Project item. */
function createProjectRoute(
  onCall?: (ctx: RequestContext<{ name: string }, undefined, Record<string, never>>) => void,
  fail?: () => Error | undefined,
) {
  return route<{ name: string }, undefined>(
    {
      routeKey: 'POST /projects',
      permission: 'ROLE_ONLY',
      projectScoped: false,
      idempotent: true,
      body: 'CreateProjectRequest',
      path: {},
      response: 'Project',
    },
    async (ctx) => {
      onCall?.(ctx);
      const error = fail?.();
      if (error !== undefined) throw error;
      const idem = ctx.idempotency;
      if (idem === null) throw new TypeError('idempotent route');
      const projectId = idem.reserved['projectId'] ?? ctx.deps.ids.next('prj');
      if (!(await idem.saveReserved({ projectId }))) throw new DomainError('SERVICE_UNAVAILABLE');
      const item = projectItem(projectId, { name: ctx.body.name, createdBy: ctx.caller.sub });
      await ctx.deps.db.put(item, { kind: 'attributeNotExists', attribute: 'PK' }).catch(() => {
        // Converged on an earlier attempt: the item is already there.
      });
      const project = fromItem('Project', item);
      return { status: 201, body: project };
    },
  );
}

const parse = (body: string | undefined): Record<string, unknown> =>
  JSON.parse(body ?? '{}') as Record<string, unknown>;

describe('stage 1 and 10: correlation ID and the log line (Requirements 18.1, 18.2, 18.4)', () => {
  it('echoes a valid inbound X-Correlation-Id in the header and the error body', async () => {
    const h = harness();
    const res = await getProjectRoute()(event({ headers: { 'x-correlation-id': CID } }), h.deps);
    expect(res.statusCode).toBe(401);
    expect(res.headers['X-Correlation-Id']).toBe(CID);
    expect(parse(res.body)['correlationId']).toBe(CID);
  });

  it('replaces an invalid inbound X-Correlation-Id with a new one', async () => {
    const h = harness();
    const res = await getProjectRoute()(
      event({ headers: { 'X-Correlation-Id': 'not a uuid\n' } }),
      h.deps,
    );
    const header = res.headers['X-Correlation-Id'];
    expect(header).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(header).not.toBe('not a uuid\n');
    expect(parse(res.body)['correlationId']).toBe(header);
  });

  it('writes exactly one sanitized JSON line per request', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    await h.ports.db.put(projectItem(pid));
    const res = await getProjectRoute()(
      asAdmin({
        path: { projectId: pid },
        headers: { authorization: 'Bearer eyJhbGciOi.abc.def' },
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    expect(h.logger.lines).toHaveLength(1);
    const line = parse(h.logger.lines[0]);
    expect(line).toMatchObject({
      level: 'info',
      message: 'request.completed',
      routeKey: 'GET /projects/{projectId}',
      projectId: pid,
      outcome: '200',
    });
    const text = h.logger.lines[0] ?? '';
    expect(text).not.toContain(ADMIN_SUB);
    expect(text).not.toContain('Bearer');
    expect(text).not.toContain('eyJ');
  });

  it('logs a rejected request with its error code and the matching level', async () => {
    const h = harness();
    await getProjectRoute()(event({}), h.deps);
    expect(parse(h.logger.lines[0])).toMatchObject({
      level: 'warn',
      message: 'request.rejected',
      errorCode: 'UNAUTHENTICATED',
      outcome: '401',
    });
  });
});

describe('stage 2: caller, before any read (Requirements 6.1 to 6.3)', () => {
  it('no sub gives 401 with zero port calls', async () => {
    const h = harness();
    const res = await getProjectRoute()(
      event({ groups: ['simtj-admin'], path: { projectId: 'prj-01' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(401);
    expect(parse(res.body)['code']).toBe('UNAUTHENTICATED');
    expect(h.injector.count('*')).toBe(0);
  });

  it.each([
    ['missing', undefined],
    ['empty array', []],
    ['empty string', ''],
    ['unknown group', ['some-other-group']],
    ['not a string or array', 42],
  ])('a %s groups claim gives 403 with zero port calls', async (_label, groups) => {
    const h = harness();
    const res = await getProjectRoute()(event({ sub: USER_SUB, groups }), h.deps);
    expect(res.statusCode).toBe(403);
    expect(parse(res.body)['code']).toBe('FORBIDDEN');
    expect(h.injector.count('*')).toBe(0);
  });

  it('takes identity from the claims only, never from a header', async () => {
    const h = harness();
    const res = await getProjectRoute()(
      event({ headers: { 'x-amzn-sub': ADMIN_SUB, 'cognito:groups': 'simtj-admin' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(401);
    expect(h.injector.count('*')).toBe(0);
  });
});

describe('stage 3: body size (Requirement 16.3)', () => {
  it('a body one byte over the bound gives 413 before parsing, with zero port calls', async () => {
    const h = harness();
    const res = await createProjectRoute()(
      asAdmin({
        headers: { 'idempotency-key': IDEM_KEY },
        body: '{'.padEnd(MAX_REQUEST_BODY_BYTES + 1, 'x'),
      }),
      h.deps,
    );
    // Not 400: the body is invalid JSON, so a 413 proves the size check ran first.
    expect(res.statusCode).toBe(413);
    expect(parse(res.body)['code']).toBe('PAYLOAD_TOO_LARGE');
    expect(h.injector.count('*')).toBe(0);
  });

  it('a body of exactly the bound passes the size stage', async () => {
    const h = harness();
    const res = await createProjectRoute()(
      asAdmin({
        headers: { 'idempotency-key': IDEM_KEY },
        body: '{'.padEnd(MAX_REQUEST_BODY_BYTES, 'x'),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
  });
});

describe('stage 4: Idempotency-Key format (Requirement 12.1)', () => {
  it('a missing key gives 400 at /headers/idempotency-key with zero port calls', async () => {
    const h = harness();
    const res = await createProjectRoute()(asAdmin({ body: '{"name":"A"}' }), h.deps);
    expect(res.statusCode).toBe(400);
    const body = parse(res.body);
    expect(body['code']).toBe('VALIDATION_ERROR');
    expect(body['fieldErrors']).toMatchObject([{ path: '/headers/idempotency-key' }]);
    expect(h.injector.count('*')).toBe(0);
  });

  it.each(['short', 'has spaces in it 12345', 'a'.repeat(129), 'bad/char/in/key-1234'])(
    'a malformed key %j gives 400 with zero port calls',
    async (key) => {
      const h = harness();
      const res = await createProjectRoute()(
        asAdmin({ headers: { 'Idempotency-Key': key }, body: '{"name":"A"}' }),
        h.deps,
      );
      expect(res.statusCode).toBe(400);
      expect(parse(res.body)['fieldErrors']).toMatchObject([{ path: '/headers/idempotency-key' }]);
      expect(h.injector.count('*')).toBe(0);
    },
  );
});

describe('stage 5: contracts and identity fields (Requirements 6.17, 16.1)', () => {
  it('a malformed path ID gives 400 at /path/projectId with zero port calls', async () => {
    const h = harness();
    const res = await getProjectRoute()(asAdmin({ path: { projectId: 'nope' } }), h.deps);
    expect(res.statusCode).toBe(400);
    expect(parse(res.body)['fieldErrors']).toMatchObject([{ path: '/path/projectId' }]);
    expect(h.injector.count('*')).toBe(0);
  });

  it('an identity field in the body gives 400 UNDECLARED_PROPERTY before any read', async () => {
    const h = harness();
    const res = await createProjectRoute()(
      asAdmin({
        headers: { 'idempotency-key': IDEM_KEY },
        body: '{"name":"A","createdBy":"someone"}',
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(parse(res.body)['fieldErrors']).toMatchObject([
      { path: '/createdBy', code: 'UNDECLARED_PROPERTY' },
    ]);
    expect(h.injector.count('*')).toBe(0);
  });

  it('an identity header gives 400 at /headers/<name>', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    const res = await getProjectRoute()(
      asAdmin({ path: { projectId: pid }, headers: { 'X-Role': 'x', userId: 'u' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(parse(res.body)['fieldErrors']).toMatchObject([{ path: '/headers/userid' }]);
    expect(h.injector.count('*')).toBe(0);
  });

  it('invalid JSON and a body contract violation give 400 with no input echoed', async () => {
    const h = harness();
    const bad = await createProjectRoute()(
      asAdmin({ headers: { 'idempotency-key': IDEM_KEY }, body: '{"name": SECRET' }),
      h.deps,
    );
    const wrong = await createProjectRoute()(
      asAdmin({ headers: { 'idempotency-key': IDEM_KEY }, body: '{"name":""}' }),
      h.deps,
    );
    expect([bad.statusCode, wrong.statusCode]).toEqual([400, 400]);
    expect(bad.body).not.toContain('SECRET');
    expect(h.injector.count('*')).toBe(0);
  });

  it('turns limit=20 into the number 20 and rejects an unknown query key', async () => {
    const h = harness();
    let seen: unknown;
    const list = route<undefined, { limit?: number; cursor?: string }>(
      {
        routeKey: 'GET /projects',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        query: 'PageQuery',
        path: {},
        response: { empty: true },
      },
      ({ query }) => {
        seen = query;
        return Promise.resolve({ status: 204 });
      },
    );
    expect((await list(asAdmin({ query: { limit: '20' } }), h.deps)).statusCode).toBe(204);
    expect(seen).toEqual({ limit: 20 });
    expect((await list(asAdmin({ query: { limit: '20', extra: '1' } }), h.deps)).statusCode).toBe(
      400,
    );
  });
});

describe('cursor errors through the pipeline (Requirement 8.5)', () => {
  const PARTITION = 'PROJECTS';
  const expectation = (sub: string, partition = PARTITION) => ({
    sub,
    partition,
    lastKeyPatterns: { PK: /^PROJECT#prj-/ },
  });
  const listRoute = (partition: string) =>
    route<undefined, { cursor?: string }>(
      {
        routeKey: 'GET /projects',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        query: 'PageQuery',
        path: {},
        response: { empty: true },
      },
      ({ query, caller }) => {
        if (query.cursor !== undefined)
          decodeCursor(query.cursor, expectation(caller.sub, partition));
        return Promise.resolve({ status: 204 });
      },
    );
  const cursorFor = (sub: string, partition: string, pk = 'PROJECT#prj-1') =>
    encodeCursor({ sub, partition, lastKey: { PK: pk } });

  it('accepts a good cursor', async () => {
    const h = harness();
    const res = await listRoute(PARTITION)(
      asAdmin({ query: { cursor: cursorFor(ADMIN_SUB, PARTITION) } }),
      h.deps,
    );
    expect(res.statusCode).toBe(204);
  });

  it.each([
    ['tampered', () => `${cursorFor(ADMIN_SUB, PARTITION)}A`],
    ['foreign sub', () => cursorFor(OTHER_SUB, PARTITION)],
    ['wrong partition', () => cursorFor(ADMIN_SUB, 'MEMBER#x')],
    ['wrong lastKey shape', () => cursorFor(ADMIN_SUB, PARTITION, 'EVIL#1')],
  ])('a %s cursor gives 400 at /cursor', async (_label, make) => {
    const h = harness();
    const res = await listRoute(PARTITION)(asAdmin({ query: { cursor: make() } }), h.deps);
    expect(res.statusCode).toBe(400);
    const body = parse(res.body);
    expect(body['code']).toBe('VALIDATION_ERROR');
    expect(body['fieldErrors']).toMatchObject([{ path: '/cursor' }]);
  });
});

describe('stage 6: project access (Requirements 6.4 to 6.9, 29.10)', () => {
  it('an unknown project gives the single 404 message', async () => {
    const h = harness();
    const res = await getProjectRoute()(
      asAdmin({ path: { projectId: h.ports.ids.next('prj') } }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
    expect(parse(res.body)['message']).toBe(ERROR_MESSAGES.NOT_FOUND);
  });

  it('a deleting project gives the same 404 message as an unknown one', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    await h.ports.db.put(projectItem(pid, { deleting: true }));
    const res = await getProjectRoute()(asAdmin({ path: { projectId: pid } }), h.deps);
    const unknown = await getProjectRoute()(
      asAdmin({ path: { projectId: h.ports.ids.next('prj') } }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
    expect(parse(res.body)['message']).toBe('The requested resource was not found.');
    expect(parse(res.body)['code']).toBe(parse(unknown.body)['code']);
    expect(parse(res.body)['message']).toBe(parse(unknown.body)['message']);
  });

  it('a non-member gets 404 even for a permission the role lacks, a member without it gets 403', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    await h.ports.db.put(projectItem(pid));
    const denied = PERMISSIONS.find((p) => PERMISSION_MATRIX['simtj-player'][p] === 'DENY');
    if (denied === undefined) throw new Error('fixture: player has a denied permission');
    const handler = getProjectRoute(denied);
    const player = (sub: string) =>
      event({ sub, groups: ['simtj-player'], path: { projectId: pid } });
    expect((await handler(player(USER_SUB), h.deps)).statusCode).toBe(404);
    await h.ports.db.put({ ...membershipKey(pid, USER_SUB) });
    expect((await handler(player(USER_SUB), h.deps)).statusCode).toBe(403);
  });

  it('an Admin request reads no MEMBER# key (6.5)', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    await h.ports.db.put(projectItem(pid));
    const res = await getProjectRoute()(asAdmin({ path: { projectId: pid } }), h.deps);
    expect(res.statusCode).toBe(200);
    expect(h.batchGetKeys).toEqual([projectKey(pid)]);
  });

  it('a member reads the project and the membership in one consistent batch', async () => {
    const h = harness();
    const pid = h.ports.ids.next('prj');
    await h.ports.db.put(projectItem(pid));
    await h.ports.db.put({ ...membershipKey(pid, USER_SUB) });
    const res = await getProjectRoute()(
      event({ sub: USER_SUB, groups: ['simtj-player'], path: { projectId: pid } }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    expect(h.injector.count('db.batchGet')).toBe(1);
    expect(h.batchGetKeys).toEqual([projectKey(pid), membershipKey(pid, USER_SUB)]);
  });

  it('a denied request writes no item and no object, whatever the role', async () => {
    const roleArb = fc.constantFrom<Role>(...ROLES);
    const permArb = fc.constantFrom<Permission>(...PERMISSIONS);
    await fc.assert(
      fc.asyncProperty(
        roleArb,
        permArb,
        fc.boolean(),
        fc.boolean(),
        async (role, perm, exists, member) => {
          const h = harness();
          const pid = h.ports.ids.next('prj');
          if (exists) await h.ports.db.put(projectItem(pid));
          if (member) await h.ports.db.put({ ...membershipKey(pid, USER_SUB) });
          const res = await getProjectRoute(perm)(
            event({ sub: USER_SUB, groups: [role], path: { projectId: pid } }),
            h.deps,
          );
          if (res.statusCode === 404 || res.statusCode === 403) expect(h.writes()).toBe(0);
          expect(h.injector.count('blob')).toBe(0);
        },
      ),
    );
  });
});

describe('non-project routes (Requirements 1.14, 25.1, 25.2)', () => {
  const adminUsers = (onCall: () => void) =>
    route<undefined, undefined>(
      {
        routeKey: 'GET /admin/users',
        permission: 'admin.users.manage',
        projectScoped: false,
        idempotent: false,
        path: {},
        response: { empty: true },
      },
      async ({ deps }) => {
        onCall();
        await deps.cognito.listUsers();
        return { status: 204 };
      },
    );

  it('a non-Admin gets 403 and no Cognito or Db call', async () => {
    for (const role of ROLES.filter((r) => r !== 'simtj-admin')) {
      const h = harness();
      let called = 0;
      const res = await adminUsers(() => (called += 1))(
        event({ sub: USER_SUB, groups: [role] }),
        h.deps,
      );
      expect(res.statusCode).toBe(403);
      expect(called).toBe(0);
      expect(h.injector.count('*')).toBe(0);
    }
  });

  it('an Admin reaches the handler without reading any project item', async () => {
    const h = harness();
    let called = 0;
    const res = await adminUsers(() => (called += 1))(asAdmin(), h.deps);
    expect(res.statusCode).toBe(204);
    expect(called).toBe(1);
    expect(h.injector.count('db')).toBe(0);
  });

  it('a ROLE_ONLY route passes any resolved role with no project read', async () => {
    const h = harness();
    const fixture = route<undefined, undefined>(
      {
        routeKey: 'GET /fixture-boundary',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        path: {},
        response: { empty: true },
      },
      () => Promise.resolve({ status: 204 }),
    );
    for (const role of ROLES) {
      const res = await fixture(event({ sub: USER_SUB, groups: [role] }), h.deps);
      expect(res.statusCode).toBe(204);
    }
    expect(h.injector.count('*')).toBe(0);
  });
});

describe('stage 7: idempotency (Requirements 12.2 to 12.5)', () => {
  const body = '{"name":"Zona Rio"}';
  const post = (extra: Parameters<typeof event>[0] = {}) =>
    asAdmin({ headers: { 'idempotency-key': IDEM_KEY }, body, ...extra });

  it('creates once and replays the stored status and body for the same key and body', async () => {
    const h = harness();
    let calls = 0;
    const handler = createProjectRoute(() => (calls += 1));
    const first = await handler(post(), h.deps);
    const second = await handler(post(), h.deps);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.body).toBe(first.body);
    expect(calls).toBe(1);
    expect(h.injector.count('db.put')).toBe(2); // the lock record, the project item
  });

  it('the same key with another body gives 409 IDEMPOTENCY_CONFLICT and runs nothing', async () => {
    const h = harness();
    let calls = 0;
    const handler = createProjectRoute(() => (calls += 1));
    await handler(post(), h.deps);
    const res = await handler(post({ body: '{"name":"Other"}' }), h.deps);
    expect(res.statusCode).toBe(409);
    expect(parse(res.body)['code']).toBe('IDEMPOTENCY_CONFLICT');
    expect(calls).toBe(1);
  });

  it('a non-retryable 4xx from the handler is stored and replayed', async () => {
    const h = harness();
    let calls = 0;
    const handler = createProjectRoute(
      () => (calls += 1),
      () => new DomainError('LAST_ADMIN'),
    );
    const first = await handler(post(), h.deps);
    const second = await handler(post(), h.deps);
    expect(first.statusCode).toBe(ERROR_CODE_TABLE.LAST_ADMIN.http);
    expect(second.statusCode).toBe(first.statusCode);
    expect(second.body).toBe(first.body);
    expect(calls).toBe(1);
  });

  it('a retryable failure becomes RETRYABLE: the retry runs again and reuses the reserved ID', async () => {
    const h = harness();
    const seen: (string | undefined)[] = [];
    let failOnce = true;
    const handler = createProjectRoute(
      (ctx) => seen.push(ctx.idempotency?.reserved['projectId']),
      () => {
        if (!failOnce) return undefined;
        failOnce = false;
        return new DomainError('SERVICE_UNAVAILABLE');
      },
    );
    const first = await handler(post(), h.deps);
    expect(first.statusCode).toBe(503);
    const second = await handler(post(), h.deps);
    expect(second.statusCode).toBe(201);
    expect(seen).toEqual([undefined, undefined]);
    // The first attempt failed before reserving; a third call replays the success.
    const third = await handler(post(), h.deps);
    expect(third.body).toBe(second.body);
  });

  it('an unexpected exception gives a clean 500 and leaves the key retryable, without leaking', async () => {
    const h = harness();
    let boom = true;
    const handler = createProjectRoute(undefined, () => {
      if (!boom) return undefined;
      boom = false;
      return new Error('table SimTJ-Projects key projects/secret exploded');
    });
    const first = await handler(post(), h.deps);
    expect(first.statusCode).toBe(500);
    expect(first.body).not.toContain('SimTJ-Projects');
    expect(first.body).not.toContain('secret');
    expect(parse(first.body)['message']).toBe(ERROR_MESSAGES.INTERNAL_ERROR);
    expect((await handler(post(), h.deps)).statusCode).toBe(201);
  });

  it('a live lock on the same request gives 503 SERVICE_UNAVAILABLE and runs nothing (GP-9)', async () => {
    const h = harness();
    let calls = 0;
    const handler = createProjectRoute(() => (calls += 1));
    // First request stalls inside the handler while a duplicate arrives.
    const stalled = createProjectRoute(() => {
      // Inside the handler the lock is held: the duplicate must be told to retry.
      void handler(post(), h.deps).then((res) => {
        inner = res;
      });
    });
    let inner: Awaited<ReturnType<typeof handler>> | undefined;
    await stalled(post(), h.deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(inner?.statusCode).toBe(503);
    expect(parse(inner?.body)['code']).toBe('SERVICE_UNAVAILABLE');
    expect(calls).toBe(0);
  });

  it('takes over after the lock expires', async () => {
    const h = harness();
    const handler = createProjectRoute();
    let inner: Awaited<ReturnType<typeof handler>> | undefined;
    const stalled = createProjectRoute(() => {
      h.ports.clock.advanceSeconds(IDEMPOTENCY_LOCK_SECONDS + 1);
      void handler(post(), h.deps).then((res) => {
        inner = res;
      });
    });
    await stalled(post(), h.deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(inner?.statusCode).toBe(201);
  });

  it('keys are scoped to the caller: another sub with the same key is not a replay', async () => {
    const h = harness();
    let calls = 0;
    const handler = createProjectRoute(() => (calls += 1));
    await handler(post(), h.deps);
    await handler(
      event({
        sub: OTHER_SUB,
        groups: ['simtj-admin'],
        headers: { 'idempotency-key': IDEM_KEY },
        body,
      }),
      h.deps,
    );
    expect(calls).toBe(2);
  });
});

describe('stage 9: response contract (Requirements 16.2, 16.5)', () => {
  const badRoute = (result: HandlerResult) =>
    route<undefined, undefined>(
      {
        routeKey: 'GET /projects',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        path: {},
        response: 'Project',
      },
      () => Promise.resolve(result),
    );

  it('a body that fails its Contract gives 500 INTERNAL_ERROR and logs RESPONSE_CONTRACT', async () => {
    const h = harness();
    const res = await badRoute({ status: 200, body: { projectId: 'prj-leak', secret: 'S3CRET' } })(
      asAdmin(),
      h.deps,
    );
    expect(res.statusCode).toBe(500);
    expect(parse(res.body)['code']).toBe('INTERNAL_ERROR');
    expect(res.body).not.toContain('S3CRET');
    const lines = h.logger.lines.map((l) => parse(l));
    expect(
      lines.some(
        (l) =>
          l['message'] === 'response_contract.invalid' && l['errorCode'] === 'RESPONSE_CONTRACT',
      ),
    ).toBe(true);
    expect(h.logger.lines.join('\n')).not.toContain('S3CRET');
  });

  it('a non-2xx handler result and a body on an empty response are also 500', async () => {
    const h = harness();
    expect((await badRoute({ status: 404 })(asAdmin(), h.deps)).statusCode).toBe(500);
    const empty = route<undefined, undefined>(
      {
        routeKey: 'DELETE /x',
        permission: 'ROLE_ONLY',
        projectScoped: false,
        idempotent: false,
        path: {},
        response: { empty: true },
      },
      () => Promise.resolve({ status: 204, body: { a: 1 } }),
    );
    expect((await empty(asAdmin(), h.deps)).statusCode).toBe(500);
  });

  it('every error response has a catalogue message, the table status and the header ID', async () => {
    const h = harness();
    const codes: ErrorCode[] = ['VALIDATION_ERROR', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED'];
    for (const code of codes) {
      const r = route<undefined, undefined>(
        {
          routeKey: 'GET /x',
          permission: 'ROLE_ONLY',
          projectScoped: false,
          idempotent: false,
          path: {},
          response: { empty: true },
        },
        () => Promise.reject(new DomainError(code)),
      );
      const res = await r(asAdmin({ headers: { 'X-Correlation-Id': CID } }), h.deps);
      const body = parse(res.body);
      expect(res.statusCode).toBe(ERROR_CODE_TABLE[code].http);
      expect(body['message']).toBe(ERROR_MESSAGES[code]);
      expect(body['retryable']).toBe(ERROR_CODE_TABLE[code].retryable);
      expect(body['correlationId']).toBe(res.headers['X-Correlation-Id']);
    }
  });
});
