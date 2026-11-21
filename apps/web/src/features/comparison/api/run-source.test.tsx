// The production RunSource over the two list routes, against a scripted fake `fetch` (no server).
import type { Run } from '@simtj/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
import ComparisonFeature from '../index';
import { contractFixture, parsed } from '../testing/fixtures';
import { PROJECT_ID, errorBody, renderComparison } from '../testing/harness';
import { createApiRunSource } from './run-source';

const SCENARIO = 'scn-zonario';
const scenario = {
  ...parsed('Scenario', contractFixture('scenario', 'basic.json')),
  scenarioId: SCENARIO,
};
const run: Run = parsed('Run', {
  ...(contractFixture('run', 'succeeded.json') as Record<string, unknown>),
  scenarioId: SCENARIO,
});
const urlOf = (u: string): URL => new URL(u);

describe('Feature: scenario-comparison', () => {
  describe('createApiRunSource (12.2, 15.3)', () => {
    it('reads scenarios and runs from the list routes with the cursor, validating the pages', async () => {
      const h = renderComparison(<p>source</p>, {
        role: 'simtj-scenario-runner',
        path: `/projects/${PROJECT_ID}/comparisons`,
        responder: (call) => {
          const { pathname } = urlOf(call.url);
          if (pathname === `/projects/${PROJECT_ID}/scenarios`)
            return jsonResponse(200, { items: [scenario], nextCursor: 'next-1' });
          if (pathname === `/scenarios/${SCENARIO}/runs`)
            return jsonResponse(200, { items: [run], nextCursor: null });
          return jsonResponse(404, errorBody('NOT_FOUND'));
        },
      });
      const source = createApiRunSource(h.api, PROJECT_ID);
      const first = await source.listScenarios(null);
      expect(first.ok && first.data.nextCursor).toBe('next-1');
      await source.listScenarios('next-1');
      const runs = await source.listRuns(SCENARIO, 'c-9');
      expect(runs.ok && runs.data.items[0]?.runId).toBe(run.runId);
      const [a, b, c] = h.calls;
      expect(urlOf(a?.url ?? 'x:').search).toBe('');
      expect(urlOf(b?.url ?? 'x:').searchParams.get('cursor')).toBe('next-1');
      expect(urlOf(c?.url ?? 'x:').pathname).toBe(`/scenarios/${SCENARIO}/runs`);
      expect(urlOf(c?.url ?? 'x:').searchParams.get('cursor')).toBe('c-9');
      expect(h.calls.every((call) => call.method === 'GET')).toBe(true);
    });

    it('refuses a page that does not match the contract', async () => {
      const h = renderComparison(<p>source</p>, {
        role: 'simtj-scenario-runner',
        path: `/projects/${PROJECT_ID}/comparisons`,
        responder: () => jsonResponse(200, { items: [], nextToken: null }),
      });
      const result = await createApiRunSource(h.api, PROJECT_ID).listScenarios(null);
      expect(result.ok).toBe(false);
    });

    it('the entry wires the real source: the picker lists the scenarios and loads its runs', async () => {
      const user = userEvent.setup();
      const h = renderComparison(<ComparisonFeature projectId={PROJECT_ID} />, {
        role: 'simtj-scenario-runner',
        path: `/projects/${PROJECT_ID}/comparisons`,
        routePath: '/projects/:projectId/comparisons/*',
        responder: (call) => {
          const { pathname } = urlOf(call.url);
          if (pathname === `/projects/${PROJECT_ID}/scenarios`)
            return jsonResponse(200, { items: [scenario], nextCursor: null });
          if (pathname === `/scenarios/${SCENARIO}/runs`)
            return jsonResponse(200, { items: [run], nextCursor: null });
          return jsonResponse(200, { items: [], nextToken: null });
        },
      });
      await screen.findByRole('option', { name: scenario.name });
      expect(screen.queryByText(/unavailable/iu)).toBeNull();
      await user.selectOptions(screen.getByRole('combobox', { name: 'Scenario' }), SCENARIO);
      await screen.findByRole('table', { name: 'Runs of the chosen scenario' });
      expect(h.calls.some((c) => urlOf(c.url).pathname === `/scenarios/${SCENARIO}/runs`)).toBe(
        true,
      );
    });
  });
});
