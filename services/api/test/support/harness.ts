// Shared test harness: in-memory ports, a capturing logger and API event
// builders. Not part of the build (the build covers `src` only).
import type { Role } from '@simtj/contracts';
import { createMemoryPorts } from '../../src/adapters/memory/index.js';
import type { ApiEvent, ApiResult, Deps } from '../../src/http/pipeline.js';
import { createCapturingLogger } from '../../src/log/logger.js';
import { membershipToItem, projectToItem } from '../../src/store/items.js';

export const ADMIN_SUB = '11111111-1111-4111-8111-111111111111';
export const USER_A_SUB = '22222222-2222-4222-8222-222222222222';
export const USER_B_SUB = '33333333-3333-4333-8333-333333333333';
export const USER_C_SUB = '44444444-4444-4444-8444-444444444444';
export const IDEM_KEY = 'idem-0123456789abcdef';

export type Ports = ReturnType<typeof createMemoryPorts>;

export interface Harness {
  readonly ports: Ports;
  readonly deps: Deps;
  readonly logger: ReturnType<typeof createCapturingLogger>;
}

export function harness(): Harness {
  const ports = createMemoryPorts();
  const logger = createCapturingLogger();
  const deps: Deps = {
    db: ports.db,
    blob: ports.blob,
    jobs: ports.jobs,
    invoker: ports.invoker,
    params: ports.params,
    cognito: ports.cognito,
    clock: ports.clock,
    ids: ports.ids,
    logger,
  };
  return { ports, deps, logger };
}

export interface EventOptions {
  readonly sub?: string;
  readonly groups?: readonly string[];
  readonly headers?: Record<string, string>;
  readonly path?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
}

export function event(opts: EventOptions): ApiEvent {
  const claims: Record<string, unknown> = {};
  if (opts.sub !== undefined) claims['sub'] = opts.sub;
  if (opts.groups !== undefined) claims['cognito:groups'] = [...opts.groups];
  return {
    headers: opts.headers ?? {},
    pathParameters: opts.path ?? {},
    queryStringParameters: opts.query ?? {},
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    requestContext: { requestId: 'req-test', authorizer: { jwt: { claims } } },
  };
}

export const asRole = (role: Role, sub: string, rest: Omit<EventOptions, 'sub' | 'groups'> = {}) =>
  event({ ...rest, sub, groups: [role] });

export const asAdmin = (rest: Omit<EventOptions, 'sub' | 'groups'> = {}) =>
  asRole('simtj-admin', ADMIN_SUB, rest);

export const idem = (key = IDEM_KEY): Record<string, string> => ({ 'idempotency-key': key });

export function json(result: ApiResult): Record<string, unknown> {
  return JSON.parse(result.body ?? 'null') as Record<string, unknown>;
}

export async function seedProject(
  h: Harness,
  projectId: string,
  createdAt: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await h.ports.db.put(
    projectToItem({
      schemaVersion: '1.0.0',
      projectId,
      createdBy: ADMIN_SUB,
      name: `Project ${projectId}`,
      createdAt,
      ...extra,
    }),
  );
}

export async function seedMember(
  h: Harness,
  projectId: string,
  projectCreatedAt: string,
  userSub: string,
  addedAt = '2026-01-02T00:00:00.000Z',
): Promise<void> {
  await h.ports.db.put(
    membershipToItem(
      { schemaVersion: '1.0.0', projectId, userSub, addedBy: ADMIN_SUB, addedAt },
      projectCreatedAt,
    ),
  );
}
