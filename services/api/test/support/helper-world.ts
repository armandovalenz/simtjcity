// Test support for Helper proposals (Requirement 17): the approval world plus builders for the
// chat request, the agent's draft and the persister input. Not part of the build.
import {
  type HelperChatRequest,
  type HelperProposeScenarioEditAction,
  type Operation,
} from '@simtj/contracts';
import type { Db } from '../../src/ports/db.js';
import {
  persistHelperProposal,
  type HelperProposalDeps,
  type HelperProposalInput,
} from '../../src/domain/helper-proposals.js';
import type { PatchSetValidator } from '../../src/domain/patch-set-validation.js';
import { aiRateCounterKey } from '../../src/store/items.js';
import {
  AREA,
  NET,
  PROJECT,
  REQUEST,
  SCENARIO,
  SOURCE_VERSION,
  buildWorld,
  reverse,
  type World,
} from './approval-world.js';
import { ADMIN_SUB, harness, type Harness } from './harness.js';

export const CORRELATION = '66666666-6666-4666-8666-666666666666';
export const SESSION = 'session-helper-chat-one';
export const KEY = 'idem-helper-chat-one';
export const USER_MESSAGE = 'USERMSG-reverse-the-road-segment-please';
export const noIssues: PatchSetValidator = () => [];

export interface HelperWorld {
  readonly h: Harness;
  readonly world: World;
}

/** A project, a READY study area, a scenario at `v000001` holding one operation. */
export async function helperWorld(): Promise<HelperWorld> {
  const h = harness();
  const world = await buildWorld(h, {
    sourceOps: [reverse('op-s1', 1)],
    candidates: [[reverse('op-c1', 2)]],
  });
  return { h, world };
}

export const deps = (h: Harness): HelperProposalDeps => ({
  db: h.ports.db,
  blob: h.ports.blob,
  params: h.ports.params,
  clock: h.ports.clock,
  logger: h.logger,
});

export const request = (over: Partial<HelperChatRequest> = {}): HelperChatRequest => ({
  projectId: PROJECT,
  areaId: AREA,
  scenarioId: SCENARIO,
  scenarioVersionId: SOURCE_VERSION,
  networkRevisionId: NET,
  sessionId: SESSION,
  idempotencyKey: KEY,
  message: USER_MESSAGE,
  locale: 'en-US',
  context: { selectedEdgeIds: [], selectedJunctionIds: [], selectedTransitRouteIds: [] },
  ...over,
});

export const draft = (
  operations: Operation[] = [reverse('op-h1', 5)],
  over: Partial<HelperProposeScenarioEditAction> = {},
): HelperProposeScenarioEditAction => ({
  type: 'proposeScenarioEdit',
  operations,
  rationale: 'Reversing this road segment is what you asked for.',
  assumptions: ['Demand is synthetic.'],
  ...over,
});

export const input = (
  over: Partial<HelperProposalInput> & { key?: string; session?: string } = {},
): HelperProposalInput => {
  const { key, session, ...rest } = over;
  return {
    projectId: PROJECT,
    sub: ADMIN_SUB,
    role: 'simtj-admin',
    request: request({
      ...(key === undefined ? {} : { idempotencyKey: key }),
      ...(session === undefined ? {} : { sessionId: session }),
    }),
    draft: draft(),
    correlationId: CORRELATION,
    requestId: 'req-test',
    validator: noIssues,
    ...rest,
  };
};

/** The artifact keys written by Helper turns: everything under `ai/` except the legacy fixture. */
export function helperArtifactKeys(h: Harness): string[] {
  return h.ports.blob
    .currentKeys()
    .filter((k) => k.startsWith(`projects/${PROJECT}/ai/`) && !k.includes(REQUEST));
}

/** Pointer items of Helper proposals, without the legacy fixture pointer. */
export function helperPointers(h: Harness) {
  return h.ports.db
    .items()
    .filter((i) => String(i['PK']).startsWith('PROPOSAL#') && i['SK'] === 'META')
    .filter((i) => i['origin'] === 'HELPER_CHAT');
}

export async function counterOf(h: Harness, sub: string, day = '2026-01-01'): Promise<number> {
  const item = await h.ports.db.get(aiRateCounterKey(sub, day), { consistent: true });
  return typeof item?.['requestCount'] === 'number' ? item['requestCount'] : 0;
}

/** Stores one Helper proposal through the persister and returns its IDs. */
export async function storeHelperProposal(
  h: Harness,
  over: Parameters<typeof input>[0] = {},
): Promise<{ proposalId: string; candidateId: string }> {
  const out = await persistHelperProposal(deps(h), input(over));
  if (out.kind !== 'STORED') throw new Error(`could not store a Helper proposal: ${out.failure}`);
  return { proposalId: out.card.proposalId, candidateId: out.card.candidateId };
}

/** Every stored item except Idempotency_Records, as sorted JSON lines. */
export function storeSnapshot(h: Harness): string[] {
  return h.ports.db
    .items()
    .filter((i) => !String(i['PK']).startsWith('IDEMP#'))
    .map((i) => JSON.stringify(i))
    .sort();
}

/** A `Db` whose listed methods are replaced; every other method is the original, bound. */
export function overrideDb(db: Db, overrides: Partial<Db>): Db {
  return new Proxy(db, {
    get(target, property) {
      if (property in overrides) return Reflect.get(overrides, property) as unknown;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
