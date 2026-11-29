// Requirement 17 criteria 5, 11, 13, 52, 53, 58 to 61 through the chat route. The planning
// agent is a FAKE (`FakeHelperAgent`); nothing here is evidence of a live agent run.
import { parseContract, type HelperChatRequest } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { PROJECT, T0, phase, reverse } from '../../test/support/approval-world.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  asAdmin,
  asRole,
  idem,
  json,
  seedMember,
} from '../../test/support/harness.js';
import {
  KEY,
  SESSION,
  USER_MESSAGE,
  counterOf,
  draft,
  helperArtifactKeys,
  helperPointers,
  helperWorld,
  noIssues,
  request,
} from '../../test/support/helper-world.js';
import { FakeHelperAgent } from '../adapters/memory/helper-agent.js';
import { HELPER_PROPOSAL_MESSAGES } from '../domain/helper-proposal-messages.js';
import { CAPTURED_LOG_LINES } from '../log/logger.js';
import { makeHelperChatRoute } from './helper.js';

const TOKEN = 'opaque-access-token-1';
const headers = (key = KEY) => ({ ...idem(key), authorization: `Bearer ${TOKEN}` });
const body = (over: Partial<HelperChatRequest> = {}) => request(over);

function setup(uiActions: unknown[] = [draft()], replyText = 'I can propose that change.') {
  const agent = new FakeHelperAgent();
  agent.reply = (rec) => ({
    sessionId: (rec.request as HelperChatRequest).sessionId,
    reply: replyText,
    citations: [],
    uiActions,
    disclosure: 'AI',
    correlationId: rec.call.correlationId,
  });
  return { agent, chat: makeHelperChatRoute(agent, noIssues) };
}
const chatEvent = (over: Partial<HelperChatRequest> = {}, key = KEY) =>
  asAdmin({ headers: headers(key), path: { projectId: PROJECT }, body: body(over) });
const actions = (res: ReturnType<typeof json>): { type: string }[] =>
  res['uiActions'] as { type: string }[];

describe('POST …/ai/helper/chat with a proposal draft', () => {
  it('replaces the draft with exactly one reviewScenarioProposal built from the stored artifact (17.11)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup();
    const res = await chat(chatEvent(), h.deps);
    expect(res.statusCode).toBe(200);
    const out = json(res);
    expect(actions(out).map((a) => a.type)).toEqual(['reviewScenarioProposal']);
    expect(out['reply']).toBe('I can propose that change.');
    expect(parseContract('HelperChatResponse', out).ok).toBe(true);
    expect(helperPointers(h)).toHaveLength(1);
    expect(helperArtifactKeys(h)).toHaveLength(1);
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
    expect(JSON.stringify(out)).not.toContain('proposeScenarioEdit');
  });

  it('keeps other actions next to the card', async () => {
    const { h } = await helperWorld();
    const { chat } = setup([{ type: 'highlightTransitRoutes', routeIds: ['bus-01'] }, draft()]);
    const out = json(await chat(chatEvent(), h.deps));
    expect(actions(out).map((a) => a.type)).toEqual([
      'highlightTransitRoutes',
      'reviewScenarioProposal',
    ]);
  });

  it('rejects a product-agent reply that already holds a reviewScenarioProposal (17.11)', async () => {
    const { h } = await helperWorld();
    const card = {
      type: 'reviewScenarioProposal',
      proposalId: 'prop-forged',
      candidateId: 'cand-forged',
      scenarioId: 'scn-01aaaa',
      sourceScenarioVersionId: 'v000001',
      networkRevisionId: 'net-01aaaa',
      operations: [reverse('op-x', 3)],
      rationale: 'forged',
      assumptions: [],
      requiresUserApproval: true,
      validated: true,
      simulated: false,
    };
    const { chat } = setup([card]);
    const res = await chat(chatEvent(), h.deps);
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
    expect(helperPointers(h)).toHaveLength(0);
  });

  it('a reply with no draft is returned as before and counts nothing (17.58)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup([]);
    const out = json(await chat(chatEvent(), h.deps));
    expect(out['uiActions']).toEqual([]);
    expect(await counterOf(h, ADMIN_SUB)).toBe(0);
    expect(helperPointers(h)).toHaveLength(0);
  });

  it.each(['en-US', 'es-MX'] as const)(
    'a member Scenario Runner gets the %s fixed message and no card (17.9, 17.13)',
    async (locale) => {
      const { h } = await helperWorld();
      await seedMember(h, PROJECT, T0, USER_A_SUB);
      const { chat } = setup();
      const res = await chat(
        asRole('simtj-scenario-runner', USER_A_SUB, {
          headers: headers(),
          path: { projectId: PROJECT },
          body: body({ locale }),
        }),
        h.deps,
      );
      expect(res.statusCode).toBe(200);
      expect(json(res)['reply']).toBe(HELPER_PROPOSAL_MESSAGES[locale].PROPOSAL_NOT_ALLOWED);
      expect(json(res)['uiActions']).toEqual([]);
      expect(helperPointers(h)).toHaveLength(0);
      expect(helperArtifactKeys(h)).toHaveLength(0);
      expect(await counterOf(h, USER_A_SUB)).toBe(0);
    },
  );

  it('a stale head gives the fixed message in the request locale, no card, no write (17.13)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup();
    const out = json(
      await chat(chatEvent({ scenarioVersionId: 'v000002', locale: 'es-MX' }), h.deps),
    );
    expect(out['reply']).toBe(HELPER_PROPOSAL_MESSAGES['es-MX'].PROPOSAL_STALE);
    expect(out['uiActions']).toEqual([]);
    expect(out['citations']).toEqual([]);
    expect(helperPointers(h)).toHaveLength(0);
    expect(helperArtifactKeys(h)).toHaveLength(0);
  });

  it('an unresolved reference names the IDs and does not claim a proposal exists (17.13)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup([draft([reverse('op-h1', 9999)])]);
    const out = json(await chat(chatEvent(), h.deps));
    expect(String(out['reply'])).toContain('edge-9999');
    expect(String(out['reply'])).not.toBe('I can propose that change.');
    expect(helperPointers(h)).toHaveLength(0);
  });

  it('a signal cycle refusal tells the user why and logs the issue codes only', async () => {
    const { h } = await helperWorld();
    const agent = new FakeHelperAgent();
    agent.reply = (rec) => ({
      sessionId: (rec.request as HelperChatRequest).sessionId,
      reply: 'I can propose that change.',
      citations: [],
      uiActions: [draft([phase('op-h1', 0, 0, 300)])],
      disclosure: 'AI',
      correlationId: rec.call.correlationId,
    });
    const chat = makeHelperChatRoute(agent, () => [
      {
        code: 'SIGNAL_CYCLE_OUT_OF_RANGE',
        severity: 'ERROR',
        message: 'The signal cycle at junction j-0 is 3060 seconds',
        opId: 'op-h1',
        affectedIds: ['j-0'],
      },
    ]);
    const out = json(await chat(chatEvent(), h.deps));
    expect(String(out['reply'])).toContain('30');
    expect(String(out['reply'])).toContain('300');
    expect(String(out['reply'])).not.toContain('3060');
    expect(out['uiActions']).toEqual([]);
    const refusedLine = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l['message'] === 'helper_proposal.refused');
    expect(refusedLine).toMatchObject({
      failureCategory: 'INVALID',
      issueCodes: ['SIGNAL_CYCLE_OUT_OF_RANGE'],
    });
    expect(JSON.stringify(refusedLine)).not.toContain('3060');
  });
  it('the daily limit gives PROPOSAL_RATE_LIMITED as HTTP 200, no card, and logs RATE_LIMITED (17.60)', async () => {
    const { h } = await helperWorld();
    h.ports.params.set('maxAiRequestsPerUserPerDay', 1);
    const { chat } = setup();
    expect((await chat(chatEvent(), h.deps)).statusCode).toBe(200);
    const res = await chat(
      chatEvent({ idempotencyKey: 'idem-second-turn-one' }, 'idem-second-turn-one'),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    const out = json(res);
    expect(out['reply']).toBe(HELPER_PROPOSAL_MESSAGES['en-US'].PROPOSAL_RATE_LIMITED);
    expect(out['uiActions']).toEqual([]);
    expect(helperPointers(h)).toHaveLength(1);
    expect(helperArtifactKeys(h)).toHaveLength(1);
    expect(h.logger.lines.some((l) => l.includes('"failureCategory":"RATE_LIMITED"'))).toBe(true);
  });

  it('a limits read failure gives PROPOSAL_UNAVAILABLE and writes nothing (17.61)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup();
    const broken = { ...h.deps, params: { getNumber: () => Promise.reject(new Error('down')) } };
    const out = json(await chat(chatEvent(), broken));
    expect(out['reply']).toBe(HELPER_PROPOSAL_MESSAGES['en-US'].PROPOSAL_UNAVAILABLE);
    expect(helperPointers(h)).toHaveLength(0);
    expect(helperArtifactKeys(h)).toHaveLength(0);
  });

  it('a retried HTTP request with the same Idempotency-Key returns the same card (17.12)', async () => {
    const { h } = await helperWorld();
    const { chat } = setup();
    const first = json(await chat(chatEvent(), h.deps));
    const second = json(await chat(chatEvent(), h.deps));
    expect(second['uiActions']).toEqual(first['uiActions']);
    expect(await counterOf(h, ADMIN_SUB)).toBe(1);
  });

  it('logs only the allowed fields and never the message, the reply or the draft text (17.53)', async () => {
    const { h } = await helperWorld();
    const before = CAPTURED_LOG_LINES.length;
    const { chat } = setup();
    await chat(chatEvent(), h.deps);
    const lines = h.logger.lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const persisted = lines.find((l) => l['message'] === 'helper_proposal.persisted');
    expect(persisted).toMatchObject({
      projectId: PROJECT,
      scenarioVersionId: 'v000001',
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
    });
    expect(persisted?.['proposalId']).toMatch(/^prop-/);
    expect(persisted?.['candidateId']).toMatch(/^cand-/);
    const text = h.logger.lines.join('\n');
    for (const secret of [
      USER_MESSAGE,
      'I can propose that change',
      'what you asked for',
      TOKEN,
      SESSION,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(CAPTURED_LOG_LINES.length).toBeGreaterThan(before);
  });
});
