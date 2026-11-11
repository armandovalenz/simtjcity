import type { Run } from '@simtj/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
import type { RunSource } from '../api/run-source';
import { contractFixture, g4Response, parsed } from '../testing/fixtures';
import { CORRELATION_ID, PROJECT_ID, errorBody, renderComparison } from '../testing/harness';
import { RunPicker } from './RunPicker';

const SCENARIO = 'scn-zonario';

function run(id: string, version: string, status: 'SUCCEEDED' | 'FAILED'): Run {
  const file = status === 'SUCCEEDED' ? 'succeeded.json' : 'failed.json';
  const base = contractFixture('run', file) as Record<string, unknown>;
  return parsed('Run', {
    ...base,
    runId: id,
    scenarioId: SCENARIO,
    scenarioVersionId: version,
    ...(status === 'SUCCEEDED'
      ? { resultManifestS3Key: `projects/p/runs/${id}/manifest.json` }
      : {}),
  });
}

const RUNS = [
  run('run-baseline0', 'v000001', 'SUCCEEDED'),
  run('run-candidate0', 'v000002', 'SUCCEEDED'),
  run('run-failed0001', 'v000002', 'FAILED'),
];

const scenario = parsed('Scenario', contractFixture('scenario', 'basic.json'));

function source(): RunSource {
  const ok = <T,>(data: T) =>
    Promise.resolve({ ok: true as const, status: 200, data, correlationId: CORRELATION_ID });
  return {
    listScenarios: () => ok({ items: [{ ...scenario, scenarioId: SCENARIO }], nextCursor: null }),
    listRuns: () => ok({ items: RUNS, nextCursor: null }),
  };
}

const RESULT = g4Response('comparable-201.json');

function show(o: {
  role: 'simtj-scenario-runner' | 'simtj-player';
  src: RunSource | null;
  locale?: 'en-US' | 'es-MX';
  post?: () => Response;
}) {
  return renderComparison(<RunPicker projectId={PROJECT_ID} source={o.src} />, {
    role: o.role,
    ...(o.locale === undefined ? {} : { locale: o.locale }),
    path: `/projects/${PROJECT_ID}/comparisons`,
    responder: (call) =>
      call.method === 'POST' && o.post !== undefined
        ? o.post()
        : jsonResponse(404, errorBody('NOT_FOUND')),
  });
}

async function chooseRuns(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await screen.findByRole('option', { name: scenario.name });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Scenario' }), SCENARIO);
  await screen.findByRole('table', { name: 'Runs of the chosen scenario' });
}

describe('Feature: scenario-comparison', () => {
  describe('RunPicker (9.1, 9.2, 9.8, 14.1, 14.2, 14.5, 16.22)', () => {
    it('shows only the role notice to a role without comparison.create, and no control', () => {
      show({ role: 'simtj-player', src: source() });
      expect(
        screen.getByText(
          "Your role can't create comparisons. You can open existing comparisons below.",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(document.querySelector('button, input, select')).toBeNull();
    });

    it('says run selection is unavailable when no source exists (G-08 blocker)', () => {
      show({ role: 'simtj-scenario-runner', src: null });
      expect(screen.getByText('Run selection is not available in this build.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull();
    });

    it('preselects the newest succeeded v000001 run as baseline and disables a failed run', async () => {
      const user = userEvent.setup();
      show({ role: 'simtj-scenario-runner', src: source() });
      await chooseRuns(user);
      expect(
        screen.getByRole<HTMLInputElement>('radio', { name: 'Baseline run-baseline0' }).checked,
      ).toBe(true);
      expect(
        screen.getByRole<HTMLInputElement>('radio', { name: 'Baseline run-failed0001' }).disabled,
      ).toBe(true);
      expect(
        screen.getByRole<HTMLInputElement>('checkbox', { name: 'Candidate run-failed0001' })
          .disabled,
      ).toBe(true);
      expect(
        screen.getByRole<HTMLInputElement>('checkbox', { name: 'Candidate run-baseline0' })
          .disabled,
      ).toBe(true);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Compare' }).disabled).toBe(
        true,
      );
    });

    it('sends STREET_CHANGE for "Compare" and navigates to the detail with the result', async () => {
      const user = userEvent.setup();
      const h = show({
        role: 'simtj-scenario-runner',
        src: source(),
        post: () => jsonResponse(201, RESULT),
      });
      await chooseRuns(user);
      await user.click(screen.getByRole('checkbox', { name: 'Candidate run-candidate0' }));
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      await waitFor(() => {
        expect(h.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
      });
      const post = h.calls.find((c) => c.method === 'POST');
      expect(JSON.parse(post?.body ?? '{}')).toEqual({
        projectId: PROJECT_ID,
        baselineRunId: 'run-baseline0',
        comparisonRunIds: ['run-candidate0'],
        comparisonKind: 'STREET_CHANGE',
      });
      expect(new URL(post?.url ?? '').pathname).toBe('/comparisons');
      await waitFor(() => {
        expect(h.location()).toBe(`/projects/${PROJECT_ID}/comparisons/${RESULT.comparisonId}`);
      });
    });

    it('sends DEMAND for "Compare demand revisions"', async () => {
      const user = userEvent.setup();
      const h = show({
        role: 'simtj-scenario-runner',
        src: source(),
        post: () => jsonResponse(201, RESULT),
      });
      await chooseRuns(user);
      await user.click(screen.getByRole('checkbox', { name: 'Candidate run-candidate0' }));
      await user.click(screen.getByRole('button', { name: 'Compare demand revisions' }));
      await waitFor(() => {
        expect(h.calls.some((c) => c.method === 'POST')).toBe(true);
      });
      const body = JSON.parse(h.calls.find((c) => c.method === 'POST')?.body ?? '{}') as {
        comparisonKind: string;
      };
      expect(body.comparisonKind).toBe('DEMAND');
    });

    it('FORBIDDEN shows the Error_Presenter copy with the reference, stays on the picker and shows no result', async () => {
      const user = userEvent.setup();
      const h = show({
        role: 'simtj-scenario-runner',
        src: source(),
        post: () => jsonResponse(403, errorBody('FORBIDDEN')),
      });
      await chooseRuns(user);
      await user.click(screen.getByRole('checkbox', { name: 'Candidate run-candidate0' }));
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(CORRELATION_ID);
      expect(alert.textContent).not.toContain('Server text that must never be shown.');
      expect(h.location()).toBe(`/projects/${PROJECT_ID}/comparisons`);
      // The selection is kept (9.8).
      expect(
        screen.getByRole<HTMLInputElement>('checkbox', { name: 'Candidate run-candidate0' })
          .checked,
      ).toBe(true);
    });

    it('INCOMPARABLE_RUNS shows one line per candidate named by the field error', async () => {
      const user = userEvent.setup();
      show({
        role: 'simtj-scenario-runner',
        src: source(),
        post: () =>
          jsonResponse(409, {
            ...errorBody('INCOMPARABLE_RUNS'),
            fieldErrors: [
              {
                path: '/comparisonRunIds/0',
                code: 'COMPARABILITY_MISMATCH',
                message: 'seed differs from the baseline.',
              },
            ],
          }),
      });
      await chooseRuns(user);
      await user.click(screen.getByRole('checkbox', { name: 'Candidate run-candidate0' }));
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      expect(
        await screen.findByText(
          'Candidate run-candidate0 has inputs that differ from the baseline.',
        ),
      ).toBeTruthy();
    });

    it('renders the es-MX copy', async () => {
      show({ role: 'simtj-scenario-runner', src: source(), locale: 'es-MX' });
      expect(await screen.findByRole('heading', { name: 'Nueva comparación' })).toBeTruthy();
      expect(screen.getByRole('combobox', { name: 'Escenario' })).toBeTruthy();
    });
  });
});
