// Requirement 17 criteria 9 to 14, 52 and 58 to 62: the Helper_Proposal_Persister over the
// in-memory ports. Nothing reaches AWS. The Zona Río fixture is not used: the world is the
// small approval world (a READY area, a Network_Id_Index, a scenario at v000001).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseContract, type Operation } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ExpressionBuilder, compileCondition, compileUpdate } from '../adapters/aws/expression.js';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import { ADMIN_SUB, USER_A_SUB, type Harness } from '../../test/support/harness.js';
import { PROJECT, edgeId, phase, reverse } from '../../test/support/approval-world.js';
import {
  KEY,
  counterOf,
  deps,
  draft,
  helperArtifactKeys,
  helperPointers,
  helperWorld,
  input,
  overrideDb,
  USER_MESSAGE,
} from '../../test/support/helper-world.js';
import {
  deriveHelperProposalIds,
  persistHelperProposal,
  type HelperProposalOutcome,
} from './helper-proposals.js';
import { HELPER_PROPOSAL_MESSAGES, proposalFailureMessage } from './helper-proposal-messages.js';
import { aiRateCounterKey, proposalPointerKey } from '../store/items.js';

const stored = (o: HelperProposalOutcome) => {
  if (o.kind !== 'STORED') throw new Error(`expected STORED, got ${o.failure}`);
  return o;
};
const refused = (o: HelperProposalOutcome) => {
  if (o.kind !== 'REFUSED') throw new Error('expected REFUSED');
  return o;
};
const writes = (h: Harness): string =>
  JSON.stringify({
    items: h.ports.db
      .items()
      .map((i) => JSON.stringify(i))
      .sort(),
    keys: h.ports.blob.currentKeys(),
  });

describe('persistHelperProposal (17.9 to 17.14)', () => {
  it('happy path: artifact first, then pointer and counter; validated, origin HELPER_CHAT, server IDs', async () => {
    const { h } = await helperWorld();
    const outcome = stored(await persistHelperProposal(deps(h), input()));
    const ids = deriveHelperProposalIds({
      projectId: PROJECT,
      sub: ADMIN_SUB,
      sessionId: input().request.sessionId,
      idempotencyKey: KEY,
    });
    expect(outcome.replay).toBe(false);
    expect(outcome.card).toMatchObject({
      type: 'reviewScenarioProposal',
      proposalId: ids.proposalId,
      candidateId: ids.candidateId,
      sourceScenarioVersionId: 'v000001',
      requiresUserApproval: true,
      validated: true,
      simulated: false,
      operations: [reverse('op-h1', 5)],
    });
    const [key] = helperArtifactKeys(h);
    const artifact = await h.ports.blob.get(String(key));
    const proposal = parseContract(
      'PlanningProposal',
      JSON.parse(Buffer.from(artifact?.bytes ?? []).toString('utf8')),
    );
    expect(proposal.ok && proposal.value).toMatchObject({
      origin: 'HELPER_CHAT',
      proposalId: ids.proposalId,
      requiresUserApproval: true,
      candidates: [{ candidateId: ids.candidateId, validated: true }],
    });
    expect(proposal.ok && 'goal' in proposal.value).toBe(false);
    const [pointer] = helperPointers(h);
    expect(pointer).toMatchObject({
      PK: `PROPOSAL#${ids.proposalId}`,
      projectId: PROJECT,
      origin: 'HELPER_CHAT',
      resultS3Key: key,
      ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
    });
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('stores no message text, prompt or reasoning in the artifact or the pointer (17.14)', async () => {
    const { h } = await helperWorld();
    stored(await persistHelperProposal(deps(h), input()));
    const [key] = helperArtifactKeys(h);
    const artifact = Buffer.from((await h.ports.blob.get(String(key)))?.bytes ?? []).toString();
    expect(artifact).not.toContain(USER_MESSAGE);
    expect(JSON.stringify(helperPointers(h))).not.toContain(USER_MESSAGE);
  });

  it('carries the computed change on the pointer and on the card, and a replay returns it', async () => {
    const { h } = await helperWorld();
    const op = phase('op-h1', 0, 0, 100);
    const computedChange = [
      { opId: 'op-h1', field: 'phaseDurationSeconds' as const, before: 35, after: 100, delta: 65 },
    ];
    const first = stored(
      await persistHelperProposal(deps(h), input({ draft: draft([op], { computedChange }) })),
    );
    expect(first.card.computedChange).toEqual(computedChange);
    const again = stored(await persistHelperProposal(deps(h), input({ draft: draft([op]) })));
    expect(again.replay).toBe(true);
    expect(again.card).toEqual(first.card);
  });

  it('a computed change for an operation the draft does not hold is PROPOSAL_INVALID', async () => {
    const { h } = await helperWorld();
    const before = writes(h);
    const out = refused(
      await persistHelperProposal(
        deps(h),
        input({
          draft: draft([reverse('op-h1', 5)], {
            computedChange: [
              { opId: 'op-zz', field: 'headwayMinutes', before: null, after: 10, delta: null },
            ],
          }),
        }),
      ),
    );
    expect(out.failure).toBe('PROPOSAL_INVALID');
    expect(writes(h)).toBe(before);
  });

  it.each(['simtj-scenario-runner', 'simtj-player'] as const)(
    'role %s is PROPOSAL_NOT_ALLOWED and nothing is written (17.9, 17.13)',
    async (role) => {
      const { h } = await helperWorld();
      const before = writes(h);
      expect(refused(await persistHelperProposal(deps(h), input({ role }))).failure).toBe(
        'PROPOSAL_NOT_ALLOWED',
      );
      expect(writes(h)).toBe(before);
    },
  );

  it('a request version that is not the head is PROPOSAL_STALE and nothing is written (17.9)', async () => {
    const { h } = await helperWorld();
    const before = writes(h);
    const out = await persistHelperProposal(
      deps(h),
      input({ request: { ...input().request, scenarioVersionId: 'v000002' } }),
    );
    expect(refused(out).failure).toBe('PROPOSAL_STALE');
    expect(writes(h)).toBe(before);
  });

  it('a request without the scenario scope is PROPOSAL_STALE', async () => {
    const { h } = await helperWorld();
    const { scenarioId, ...rest } = input().request;
    expect(scenarioId).toBeDefined();
    expect(refused(await persistHelperProposal(deps(h), input({ request: rest }))).failure).toBe(
      'PROPOSAL_STALE',
    );
  });

  it('an unresolved edge is PROPOSAL_INVALID naming it, and nothing is written (17.9, 17.13)', async () => {
    const { h } = await helperWorld();
    const before = writes(h);
    const out = refused(
      await persistHelperProposal(deps(h), input({ draft: draft([reverse('op-h1', 9999)]) })),
    );
    expect(out.failure).toBe('PROPOSAL_INVALID');
    expect(out.featureIds).toEqual([edgeId(9999)]);
    expect(proposalFailureMessage('en-US', out.failure, out.featureIds)).toContain(edgeId(9999));
    expect(writes(h)).toBe(before);
  });

  it('a Patch_Set_Validator error is PROPOSAL_INVALID with the affected IDs (17.9)', async () => {
    const { h } = await helperWorld();
    const before = writes(h);
    const out = refused(
      await persistHelperProposal(
        deps(h),
        input({
          draft: draft([phase('op-h1', 0, 0, 5)]),
          validator: () => [
            {
              code: 'PHASE_TOO_SHORT',
              severity: 'ERROR',
              message: 'm',
              opId: 'op-h1',
              affectedIds: ['j-0'],
            },
          ],
        }),
      ),
    );
    expect(out).toMatchObject({ failure: 'PROPOSAL_INVALID', featureIds: ['j-0'] });
    expect(writes(h)).toBe(before);
  });

  it('a WARNING-only validator result does not refuse the proposal', async () => {
    const { h } = await helperWorld();
    const out = stored(
      await persistHelperProposal(
        deps(h),
        input({
          validator: () => [
            { code: 'TRIPS_MAY_REROUTE', severity: 'WARNING', message: 'm', affectedIds: ['e-1'] },
            {
              code: 'CYCLE_ALREADY_OUT_OF_RANGE',
              severity: 'WARNING',
              message: 'm',
              affectedIds: [],
            },
          ],
        }),
      ),
    );
    expect(out.replay).toBe(false);
    expect(helperPointers(h)).toHaveLength(1);
  });
  it('an ERROR next to a WARNING refuses and reports only the ERROR code', async () => {
    const { h } = await helperWorld();
    const out = refused(
      await persistHelperProposal(
        deps(h),
        input({
          draft: draft([phase('op-h1', 0, 0, 5)]),
          validator: () => [
            { code: 'TRIPS_MAY_REROUTE', severity: 'WARNING', message: 'm', affectedIds: [] },
            {
              code: 'CONFLICTING_OPERATIONS',
              severity: 'ERROR',
              message: 'm',
              affectedIds: ['j-0'],
            },
          ],
        }),
      ),
    );
    expect(out.reasons).toEqual([{ code: 'CONFLICTING_OPERATIONS', ids: ['j-0'] }]);
  });
  it('an unresolved signal phase is an UNKNOWN_REFERENCE reason marked PHASE', async () => {
    const { h } = await helperWorld();
    const out = refused(
      await persistHelperProposal(deps(h), input({ draft: draft([phase('op-h1', 0, 9, 30)]) })),
    );
    expect(out.reasons).toEqual([{ code: 'UNKNOWN_REFERENCE', detail: 'PHASE', ids: ['phase-9'] }]);
    expect(proposalFailureMessage('es-MX', out.failure, out.featureIds, out.reasons)).toContain(
      'fase',
    );
  });
  it('a validator that fails closed is PROPOSAL_UNAVAILABLE, not a stored proposal', async () => {
    const { h } = await helperWorld();
    const before = writes(h);
    const out = await persistHelperProposal(
      deps(h),
      input({
        validator: () => {
          throw new Error('engine not available');
        },
      }),
    );
    expect(refused(out).failure).toBe('PROPOSAL_UNAVAILABLE');
    expect(writes(h)).toBe(before);
  });

  it('two operations on one target are PROPOSAL_INVALID (PlanningProposal refinement)', async () => {
    const { h } = await helperWorld();
    const ops: Operation[] = [reverse('op-h1', 5), reverse('op-h2', 5)];
    const out = refused(await persistHelperProposal(deps(h), input({ draft: draft(ops) })));
    expect(out.failure).toBe('PROPOSAL_INVALID');
    expect(helperPointers(h)).toHaveLength(0);
  });

  it('a retried turn returns the stored card and writes nothing more (17.12)', async () => {
    const { h } = await helperWorld();
    const first = stored(await persistHelperProposal(deps(h), input()));
    const snapshot = writes(h);
    const second = stored(
      await persistHelperProposal(deps(h), input({ draft: draft([reverse('op-h9', 7)]) })),
    );
    expect(second.replay).toBe(true);
    expect(second.card).toEqual(first.card);
    expect(writes(h)).toBe(snapshot);
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('a different idempotency key, session or caller derives a different proposal', async () => {
    const { h } = await helperWorld();
    const a = stored(await persistHelperProposal(deps(h), input()));
    const b = stored(await persistHelperProposal(deps(h), input({ key: 'idem-other-key-0001' })));
    const c = stored(
      await persistHelperProposal(deps(h), input({ session: 'session-other-0001-abc' })),
    );
    const d = stored(
      await persistHelperProposal(
        deps(h),
        input({ sub: USER_A_SUB, role: 'simtj-scenario-admin' }),
      ),
    );
    const idsSeen = new Set([a, b, c, d].map((o) => o.card.proposalId));
    expect(idsSeen.size).toBe(4);
    expect(helperPointers(h)).toHaveLength(4);
  });

  it('merges onto the source version: the stored card holds only the draft operations', async () => {
    const { h } = await helperWorld();
    const out = stored(await persistHelperProposal(deps(h), input()));
    expect(out.card.operations).toEqual([reverse('op-h1', 5)]);
  });
});

describe('failure injection (17.10, 17.52)', () => {
  it('an artifact write failure is PROPOSAL_UNAVAILABLE and writes nothing', async () => {
    const { h } = await helperWorld();
    const faults = new FaultInjector();
    faults.failNth('blob.putImmutable', 1);
    const before = writes(h);
    const out = await persistHelperProposal(
      { ...deps(h), blob: withFaults('blob', h.ports.blob, faults) },
      input(),
    );
    expect(refused(out).failure).toBe('PROPOSAL_UNAVAILABLE');
    expect(writes(h)).toBe(before);
  });

  it('a pointer transaction failure deletes the artifact this call wrote and counts nothing', async () => {
    const { h } = await helperWorld();
    const faults = new FaultInjector();
    faults.failNth('db.transact', 1, Object.assign(new Error('x'), { name: 'Boom' }));
    const out = await persistHelperProposal(
      { ...deps(h), db: withFaults('db', h.ports.db, faults) },
      input(),
    );
    expect(refused(out).failure).toBe('PROPOSAL_UNAVAILABLE');
    expect(helperArtifactKeys(h)).toEqual([]);
    expect(helperPointers(h)).toEqual([]);
    expect(await counterOf(h, ADMIN_SUB)).toBe(0);
  });

  it('an artifact left by an earlier attempt is reused, never overwritten, and then committed', async () => {
    const { h } = await helperWorld();
    const faults = new FaultInjector();
    faults.failNth('db.transact', 1);
    const flaky = { ...deps(h), db: withFaults('db', h.ports.db, faults) };
    // The cleanup delete fails too, so the artifact stays stranded.
    const failingDelete = new FaultInjector();
    failingDelete.failNth('blob.delete', 1);
    await persistHelperProposal(
      { ...flaky, blob: withFaults('blob', h.ports.blob, failingDelete) },
      input(),
    );
    expect(helperArtifactKeys(h)).toHaveLength(1);
    const [key] = helperArtifactKeys(h);
    const etag = (await h.ports.blob.head(String(key)))?.etag;
    const out = stored(await persistHelperProposal(deps(h), input()));
    expect(out.replay).toBe(false);
    expect((await h.ports.blob.head(String(key)))?.etag).toBe(etag);
    expect(helperPointers(h)).toHaveLength(1);
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('an unknown error after a commit is read back and answered with the card, artifact kept', async () => {
    const { h } = await helperWorld();
    const ambiguous = overrideDb(h.ports.db, {
      transact: async (ops) => {
        await h.ports.db.transact(ops);
        throw new Error('timeout after commit');
      },
    });
    const out = await persistHelperProposal({ ...deps(h), db: ambiguous }, input());
    expect(out.kind).toBe('STORED');
    expect(helperArtifactKeys(h)).toHaveLength(1);
    expect(helperPointers(h)).toHaveLength(1);
  });
});

describe('daily limit (17.58 to 17.62)', () => {
  it('counts one unit per newly stored proposal, in the Requirement 9 counter item', async () => {
    const { h } = await helperWorld();
    stored(await persistHelperProposal(deps(h), input()));
    stored(await persistHelperProposal(deps(h), input({ key: 'idem-second-turn-one' })));
    expect(await counterOf(h, ADMIN_SUB)).toBe(2);
    const item = await h.ports.db.get(aiRateCounterKey(ADMIN_SUB, '2026-01-01'));
    expect(item).toMatchObject({
      PK: `AIRATE#${ADMIN_SUB}`,
      SK: 'DAY#2026-01-01',
      requestCount: 2,
      expiresAt: Math.floor(h.ports.clock.now().getTime() / 1000) + 2 * 86_400,
    });
  });

  it('a replay counts nothing (17.58)', async () => {
    const { h } = await helperWorld();
    stored(await persistHelperProposal(deps(h), input()));
    stored(await persistHelperProposal(deps(h), input()));
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('refused turns count nothing (17.58)', async () => {
    const { h } = await helperWorld();
    await persistHelperProposal(deps(h), input({ role: 'simtj-player' }));
    await persistHelperProposal(deps(h), input({ draft: draft([reverse('op-h1', 9999)]) }));
    await persistHelperProposal(
      deps(h),
      input({ request: { ...input().request, scenarioVersionId: 'v000009' } }),
    );
    expect(await counterOf(h, ADMIN_SUB)).toBe(0);
  });

  it('an exhausted counter is PROPOSAL_RATE_LIMITED with no pointer and no artifact (17.60)', async () => {
    const { h } = await helperWorld();
    h.ports.params.set('maxAiRequestsPerUserPerDay', 1);
    stored(await persistHelperProposal(deps(h), input()));
    const artifacts = helperArtifactKeys(h);
    const out = refused(
      await persistHelperProposal(deps(h), input({ key: 'idem-second-turn-one' })),
    );
    expect(out.failure).toBe('PROPOSAL_RATE_LIMITED');
    expect(helperPointers(h)).toHaveLength(1);
    expect(helperArtifactKeys(h)).toEqual(artifacts);
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('a planning admission and a Helper proposal share the counter (17.62)', async () => {
    const { h } = await helperWorld();
    h.ports.params.set('maxAiRequestsPerUserPerDay', 2);
    // The Planning_API's admission: the same item, ADD requestCount, the same condition.
    await h.ports.db.put({
      ...aiRateCounterKey(ADMIN_SUB, '2026-01-01'),
      requestCount: 1,
      expiresAt: 4_102_444_800,
    });
    stored(await persistHelperProposal(deps(h), input()));
    expect(
      refused(await persistHelperProposal(deps(h), input({ key: 'idem-second-turn-one' }))).failure,
    ).toBe('PROPOSAL_RATE_LIMITED');
    expect(await counterOf(h, ADMIN_SUB)).toBe(2);
  });

  it('the counter is per subject and per UTC day', async () => {
    const { h } = await helperWorld();
    h.ports.params.set('maxAiRequestsPerUserPerDay', 1);
    stored(await persistHelperProposal(deps(h), input()));
    stored(
      await persistHelperProposal(
        deps(h),
        input({ sub: USER_A_SUB, role: 'simtj-scenario-admin', key: 'idem-user-a-turn-01' }),
      ),
    );
    h.ports.clock.set('2026-01-02T00:00:00.000Z');
    stored(await persistHelperProposal(deps(h), input({ key: 'idem-next-day-turn-1' })));
    expect(await counterOf(h, ADMIN_SUB, '2026-01-01')).toBe(1);
    expect(await counterOf(h, USER_A_SUB, '2026-01-01')).toBe(1);
    expect(await counterOf(h, ADMIN_SUB, '2026-01-02')).toBe(1);
  });

  it.each([
    ['rejects', undefined],
    ['is zero', 0],
    ['is fractional', 1.5],
    ['is not a number', Number.NaN],
  ])(
    'a limit that %s fails closed: PROPOSAL_UNAVAILABLE and nothing is written (17.61)',
    async (_name, value) => {
      const { h } = await helperWorld();
      const before = writes(h);
      const params =
        value === undefined
          ? { getNumber: () => Promise.reject(new Error('ParameterNotFound')) }
          : { getNumber: () => Promise.resolve(value) };
      const out = await persistHelperProposal({ ...deps(h), params }, input());
      expect(refused(out).failure).toBe('PROPOSAL_UNAVAILABLE');
      expect(writes(h)).toBe(before);
    },
  );

  it('a replay is answered even when the limit cannot be read (the replay needs no limit)', async () => {
    const { h } = await helperWorld();
    stored(await persistHelperProposal(deps(h), input()));
    const params = { getNumber: () => Promise.reject(new Error('down')) };
    const out = await persistHelperProposal({ ...deps(h), params }, input());
    expect(stored(out).replay).toBe(true);
  });
});

describe('parity with the Requirement 9 counter', () => {
  const python = readFileSync(
    fileURLToPath(
      new URL(
        '../../../agents/planning/src/simtj_planning_agent/api/rate_limit.py',
        import.meta.url,
      ),
    ),
    'utf8',
  );

  it('uses the same key, TTL, update expression and condition as the Planning_API', async () => {
    const { h } = await helperWorld();
    h.ports.params.set('maxAiRequestsPerUserPerDay', 30);
    const seen: { update?: unknown; cond?: unknown; key?: unknown }[] = [];
    const spy = overrideDb(h.ports.db, {
      transact: (ops) => {
        for (const op of ops) {
          if (op.kind === 'update') seen.push({ update: op.update, cond: op.cond, key: op.key });
        }
        return h.ports.db.transact(ops);
      },
    });
    stored(await persistHelperProposal({ ...deps(h), db: spy }, input()));
    const [op] = seen as [{ update: never; cond: never; key: { PK: string; SK: string } }];
    // Key: `AIRATE#<sub>` / `DAY#<yyyy-mm-dd>`.
    expect(python).toContain('f"AIRATE#{sub}"');
    expect(python).toContain('f"DAY#{utc_date(now)}"');
    expect(op.key).toEqual({ PK: `AIRATE#${ADMIN_SUB}`, SK: 'DAY#2026-01-01' });
    // TTL: two days.
    expect(python).toContain('COUNTER_TTL_SECONDS: Final = 2 * 86_400');
    // Update expression: `ADD requestCount :one SET expiresAt = :expiresAt`, as a clause set.
    const b = new ExpressionBuilder();
    const clauses = (text: string): string[] =>
      text
        .split(/\s(?=ADD |SET )/)
        .map((c) => c.replace(/#n\d+|:v\d+/g, (m) => resolve(b, m)))
        .map((c) => c.replace(/:one|:expiresAt/g, '<v>').replace(/:v\d/g, '<v>'))
        .sort();
    const update = op.update as { set: Record<string, unknown>; add: Record<string, number> };
    const ours = compileUpdate(update.set, undefined, b, update.add);
    const pyExpr = /COUNTER_UPDATE_EXPRESSION: Final = "([^"]+)"/.exec(python)?.[1] ?? '';
    expect(clauses(ours)).toEqual(clauses(pyExpr));
    expect(update.add).toEqual({ requestCount: 1 });
    // Condition: `attribute_not_exists(requestCount) OR requestCount < :max`.
    const cb = new ExpressionBuilder();
    const compiled = compileCondition(op.cond, cb);
    const attrs = cb.attributes();
    const resolved = compiled
      .replace(/#n\d+/g, (m) => attrs.ExpressionAttributeNames?.[m] ?? m)
      .replace(/:v\d+/g, ':max')
      .replace(/\) OR \(/, ' OR ')
      .replace(/^\(/, '')
      .replace(/\)$/, '');
    const pyCond =
      /COUNTER_CONDITION_EXPRESSION: Final = "([^"]+)"/.exec(python)?.[1] ?? '(missing)';
    expect(resolved).toBe(pyCond);
  });

  /** Resolves a placeholder to its attribute name inside a clause (name placeholders only). */
  function resolve(builder: ExpressionBuilder, placeholder: string): string {
    const names = builder.attributes().ExpressionAttributeNames ?? {};
    return names[placeholder] ?? placeholder;
  }
});

describe('fixed messages (17.13, 17.49, 17.60)', () => {
  it('en-US and es-MX hold the same keys and placeholders, and never say edge or junction', () => {
    const en = HELPER_PROPOSAL_MESSAGES['en-US'];
    const es = HELPER_PROPOSAL_MESSAGES['es-MX'];
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(es[key].match(/\{[a-z]+\}/g) ?? []).toEqual(en[key].match(/\{[a-z]+\}/g) ?? []);
      expect(`${en[key]} ${es[key]}`).not.toMatch(/\bedges?\b|\bjunctions?\b/i);
      // No message claims that a proposal exists.
      expect(en[key]).toMatch(/no proposal|none|not/i);
    }
  });

  it('names at most ten identifier-shaped IDs and ignores anything else', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `edge-${String(i)}`);
    const text = proposalFailureMessage('es-MX', 'PROPOSAL_INVALID', [...ids, 'bad id <script>']);
    expect(text).toContain('edge-9');
    expect(text).not.toContain('edge-10');
    expect(text).not.toContain('script');
    expect(proposalFailureMessage('en-US', 'PROPOSAL_INVALID', ['bad id'])).toBe(
      HELPER_PROPOSAL_MESSAGES['en-US'].PROPOSAL_INVALID,
    );
  });

  it('the pointer key helper is the one approval reads', () => {
    expect(proposalPointerKey('prop-x')).toEqual({ PK: 'PROPOSAL#prop-x', SK: 'META' });
  });
});
