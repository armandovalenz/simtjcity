// ENVIRONMENT-DEPENDENT. One real Helper proposal turn against a deployed dev Environment
// (ai-planning-agent task 21.2; Requirements 17.20 to 17.24 and 17.51). It records the measured
// turn latency and the grounding outcome. It is skipped everywhere else, with the reason stated.
//
// This test calls the deployed Helper_API with a real model behind it. It spends one unit of the
// caller's daily AI limit (17.58) and leaves one stored, unaccepted Helper_Proposal (17.63). It does
// not accept or reject anything, so it creates no scenario version.
//
// Required environment (all of it, else the test is skipped):
//   SIMTJ_E2E_MODE=cloud  SIMTJ_E2E_ENV=dev  SIMTJ_E2E_APPROVED_BY=<human handle>
//   SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud                      (resolveMode: the cloud approval gate)
//   SIMTJ_E2E_HELPER_LIVE_API_URL=<apiBaseUrl output of the dev stack>
//   SIMTJ_E2E_HELPER_LIVE_ACCESS_TOKEN=<Cognito access token of a user whose role holds
//                                       proposal.request and proposal.approve: Admin or Scenario Admin>
//   SIMTJ_E2E_HELPER_LIVE_PROJECT_ID, _AREA_ID, _SCENARIO_ID, _VERSION_ID (the scenario's CURRENT
//   head), _NETWORK_REVISION_ID, and _EDGE_ID (a road segment of that revision that carries vehicles)
// Run: pnpm --filter @simtj/e2e test:helper-proposals --project live
import { randomUUID } from 'node:crypto';
import { expect, test } from '../src/base-test.js';
import { parseContract, type ContractOf } from '@simtj/contracts';
import { resolveMode } from '../src/mode/resolve-mode.js';

const VARS = [
  'API_URL',
  'ACCESS_TOKEN',
  'PROJECT_ID',
  'AREA_ID',
  'SCENARIO_ID',
  'VERSION_ID',
  'NETWORK_REVISION_ID',
  'EDGE_ID',
] as const;
const env = (name: (typeof VARS)[number]): string =>
  (process.env[`SIMTJ_E2E_HELPER_LIVE_${name}`] ?? '').trim();
const missing = VARS.filter((v) => env(v) === '');
const resolution = resolveMode(process.env);
const approved = resolution.kind === 'run' && resolution.mode === 'cloud';

/** Every number written in a text, as the digit strings it contains. */
const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)?/g) ?? [];

test.describe('Spín proposal against a deployed Environment (environment-dependent)', () => {
  test.skip(
    !approved,
    'environment-dependent: needs the cloud approval variables (SIMTJ_E2E_MODE=cloud, SIMTJ_E2E_ENV=dev, SIMTJ_E2E_APPROVED_BY, SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud)',
  );
  test.skip(
    missing.length > 0,
    'environment-dependent: needs the SIMTJ_E2E_HELPER_LIVE_* variables listed at the top of this file',
  );

  test('a real chat turn returns a validated proposal card with grounded numbers; latency is recorded', async ({
    request,
  }, testInfo) => {
    const message = `Please reverse the direction of road segment ${env('EDGE_ID')}.`;
    const body = {
      projectId: env('PROJECT_ID'),
      areaId: env('AREA_ID'),
      scenarioId: env('SCENARIO_ID'),
      scenarioVersionId: env('VERSION_ID'),
      networkRevisionId: env('NETWORK_REVISION_ID'),
      sessionId: `session-${randomUUID()}`,
      idempotencyKey: `e2e-live-${randomUUID()}`,
      message,
      locale: 'en-US',
      context: { selectedEdgeIds: [], selectedJunctionIds: [], selectedTransitRouteIds: [] },
    };
    const started = performance.now();
    const response = await request.post(
      `${env('API_URL').replace(/\/$/, '')}/projects/${env('PROJECT_ID')}/ai/helper/chat`,
      {
        headers: {
          authorization: `Bearer ${env('ACCESS_TOKEN')}`,
          'idempotency-key': body.idempotencyKey,
          'x-correlation-id': randomUUID(),
        },
        data: body,
        timeout: 120_000,
      },
    );
    const turnMs = Math.round(performance.now() - started);
    // Recorded as observed, not asserted against a target (testing.md: measure, do not assume).
    testInfo.annotations.push({ type: 'helper-turn-latency-ms', description: String(turnMs) });
    await testInfo.attach('helper-turn.json', {
      body: JSON.stringify({ turnMs, status: response.status() }, null, 2),
      contentType: 'application/json',
    });
    expect(response.status(), 'the chat turn did not return 200').toBe(200);

    const json: unknown = await response.json();
    const parsed = parseContract('HelperChatResponse', json);
    expect(parsed.ok, 'the reply does not parse as HelperChatResponse').toBe(true);
    const reply = json as ContractOf<'HelperChatResponse'>;
    const cards = reply.uiActions.filter((a) => a.type === 'reviewScenarioProposal');
    // A reply without a card is a failed run, not a pass: its text says why.
    expect(cards, `no proposal card. Reply text: ${reply.reply}`).toHaveLength(1);
    const card = cards[0];
    if (card?.type !== 'reviewScenarioProposal') throw new Error('unreachable');

    // The literal flags and the persisted identity.
    expect(card.requiresUserApproval).toBe(true);
    expect(card.validated).toBe(true);
    expect(card.simulated).toBe(false);
    expect(card.sourceScenarioVersionId).toBe(env('VERSION_ID'));
    expect(card.networkRevisionId).toBe(env('NETWORK_REVISION_ID'));
    expect(JSON.stringify(reply)).not.toContain('proposeScenarioEdit');

    // Grounding (17.20, 17.22): every number in the card text is in the user message, an operation
    // parameter or ID, or a computed change. No metric word, no percentage.
    const allowed = new Set<string>([
      ...numbersIn(message),
      ...numbersIn(JSON.stringify(card.operations)),
      ...(card.computedChange ?? []).flatMap((c) =>
        [c.before, c.after, c.delta].filter((n) => n !== null).map(String),
      ),
    ]);
    const text = [card.rationale, ...card.assumptions, ...(card.risks ?? []), reply.reply].join(
      '\n',
    );
    const ungrounded = numbersIn(text).filter((n) => !allowed.has(n));
    expect(ungrounded, 'numbers in the card text that no operation or tool result carries').toEqual(
      [],
    );
    expect(text).not.toMatch(/%|travel time|waiting time|total delay|throughput|stop count/i);
    await testInfo.attach('grounding.json', {
      body: JSON.stringify(
        {
          proposalId: card.proposalId,
          operations: card.operations.length,
          ungroundedTokens: ungrounded.length,
        },
        null,
        2,
      ),
      contentType: 'application/json',
    });
  });
});
