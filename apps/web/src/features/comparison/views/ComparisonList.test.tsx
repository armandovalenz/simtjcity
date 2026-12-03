import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { jsonResponse, type FetchCall } from '../../../shared/api/testing';
import { contractFixture } from '../testing/fixtures';
import { CORRELATION_ID, PROJECT_ID, errorBody, renderComparison } from '../testing/harness';
import { ComparisonList } from './ComparisonList';

const summary = (n: number, o: Record<string, unknown> = {}): Record<string, unknown> => ({
  comparisonId: `cmp-list000${String(n)}`,
  baselineRunId: 'run-baseline0',
  comparisonRunIds: ['run-candidate0', 'run-candidate1'],
  comparisonKind: 'STREET_CHANGE',
  comparable: true,
  createdAt: '2026-11-02T10:00:00.000Z',
  ...o,
});

const show = (
  responder: Parameters<typeof renderComparison>[1]['responder'],
  locale: 'en-US' | 'es-MX' = 'en-US',
) =>
  renderComparison(<ComparisonList projectId={PROJECT_ID} />, {
    role: 'simtj-player',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons`,
    responder,
  });

const LIST_PATH = `/projects/${PROJECT_ID}/comparisons`;

/** A `Run` for `GET /runs/{runId}`, from the committed contract fixture. */
const run = (runId: string, scenarioId: string, scenarioVersionId: string): unknown => ({
  ...(contractFixture('run', 'created.json') as Record<string, unknown>),
  runId,
  scenarioId,
  scenarioVersionId,
});

/** A `Scenario` for `GET /projects/{projectId}/scenarios/{scenarioId}`. */
const scenario = (scenarioId: string, name: string): unknown => ({
  ...(contractFixture('scenario', 'basic.json') as Record<string, unknown>),
  scenarioId,
  name,
});

const pathOf = (call: FetchCall): string => new URL(call.url).pathname;

describe('Feature: scenario-comparison', () => {
  describe('ComparisonList (13.7, 13.8, 16.21)', () => {
    it('lists the stored summaries with links, counts and Compared / Not compared / Demand comparison', async () => {
      const h = show(() =>
        jsonResponse(200, {
          items: [
            summary(1),
            summary(2, { comparable: false }),
            summary(3, { comparisonKind: 'DEMAND' }),
          ],
          nextToken: null,
        }),
      );
      const table = await screen.findByRole('table', { name: 'Comparisons in this project' });
      const link = within(table).getByRole('link', { name: 'cmp-list0001' });
      expect(link.getAttribute('href')).toBe(`/projects/${PROJECT_ID}/comparisons/cmp-list0001`);
      expect(within(table).getAllByText('Compared')).toHaveLength(2);
      expect(within(table).getByText('Not compared')).toBeTruthy();
      expect(within(table).getByText('Demand comparison')).toBeTruthy();
      // The run reads answer with a non-Run body here, so every run keeps its ID (18.9).
      expect(within(table).getAllByText('run-baseline0')).toHaveLength(3);
      expect(within(table).getAllByText('run-candidate0 and 1 more')).toHaveLength(3);
      expect(new URL(h.calls[0]?.url ?? '').pathname).toBe(`/projects/${PROJECT_ID}/comparisons`);
    });

    it('percent-encodes ids in the detail link and keeps the Load more icon decorative', async () => {
      show(() => jsonResponse(200, { items: [summary(1)], nextToken: 'ZXhhbXBsZS10b2tlbi0w' }));
      const link = await screen.findByRole('link', { name: 'cmp-list0001' });
      expect(link.getAttribute('href')).toBe(`/projects/${PROJECT_ID}/comparisons/cmp-list0001`);
      const more = screen.getByRole('button', { name: 'Load more' });
      expect(more.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });
    it('says there are no comparisons yet for an empty first page', async () => {
      show(() => jsonResponse(200, { items: [], nextToken: null }));
      expect(await screen.findByText('No comparisons yet in this project.')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
    });

    it('sends nextToken for "Load more" and appends the next page', async () => {
      const user = userEvent.setup();
      const token = 'ZXhhbXBsZS10b2tlbi0w';
      const h = show((call) =>
        new URL(call.url).searchParams.has('nextToken')
          ? jsonResponse(200, { items: [summary(2)], nextToken: null })
          : jsonResponse(200, { items: [summary(1)], nextToken: token }),
      );
      await user.click(await screen.findByRole('button', { name: 'Load more' }));
      expect(await screen.findByRole('link', { name: 'cmp-list0002' })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'cmp-list0001' })).toBeTruthy();
      const pages = h.calls.filter((c) => new URL(c.url).pathname.endsWith('/comparisons'));
      expect(pages).toHaveLength(2);
      expect(new URL(pages[1]?.url ?? '').searchParams.get('nextToken')).toBe(token);
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    });

    it('shows the Error_Presenter copy with the reference and no rows on an error', async () => {
      show(() => jsonResponse(403, errorBody('FORBIDDEN')));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(CORRELATION_ID);
      expect(screen.queryByRole('table')).toBeNull();
    });

    it('renders the es-MX copy', async () => {
      show(() => jsonResponse(200, { items: [summary(1)], nextToken: null }), 'es-MX');
      expect(
        await screen.findByRole('table', { name: 'Comparaciones de este proyecto' }),
      ).toBeTruthy();
      expect(screen.getByText('Comparadas')).toBeTruthy();
    });
  });

  describe('ComparisonList run labels (18.9)', () => {
    it('shows the run IDs first, then replaces them with "{scenarioName} · v{n}", reading each run once', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const runs: Record<string, unknown> = {
        '/runs/run-baseline0': run('run-baseline0', 'scn-base', 'v000002'),
        '/runs/run-candidate0': run('run-candidate0', 'scn-cand', 'v000003'),
      };
      const h = show(async (call) => {
        const path = pathOf(call);
        if (path === LIST_PATH) {
          return jsonResponse(200, {
            items: [summary(1), summary(2, { comparisonRunIds: ['run-candidate0'] })],
            nextToken: null,
          });
        }
        const body = runs[path];
        if (body !== undefined) return jsonResponse(200, body);
        // Scenario reads wait for the gate, so the ID fallback is observable first.
        await gate;
        if (path === `/projects/${PROJECT_ID}/scenarios/scn-base`) {
          return jsonResponse(200, scenario('scn-base', 'Zona Río baseline'));
        }
        if (path === `/projects/${PROJECT_ID}/scenarios/scn-cand`) {
          return jsonResponse(200, scenario('scn-cand', 'Paseo one-way'));
        }
        return jsonResponse(404, errorBody('NOT_FOUND'));
      });
      const table = await screen.findByRole('table', { name: 'Comparisons in this project' });
      expect(within(table).getAllByText('run-baseline0')).toHaveLength(2);
      expect(within(table).getByText('run-candidate0 and 1 more')).toBeTruthy();
      release();
      expect(await within(table).findAllByText('Zona Río baseline · v2')).toHaveLength(2);
      expect(within(table).getByText('Paseo one-way · v3 and 1 more')).toBeTruthy();
      expect(within(table).getByText('Paseo one-way · v3')).toBeTruthy();
      expect(within(table).queryByText('run-baseline0')).toBeNull();
      // One read per run and per scenario, however many rows show it. The second candidate of the
      // first row is not shown, so it is not read.
      const reads = h.calls.map(pathOf).filter((p) => p !== LIST_PATH);
      expect([...reads].sort()).toEqual([
        `/projects/${PROJECT_ID}/scenarios/scn-base`,
        `/projects/${PROJECT_ID}/scenarios/scn-cand`,
        '/runs/run-baseline0',
        '/runs/run-candidate0',
      ]);
    });

    it('keeps the run ID when the run read or the scenario read fails', async () => {
      const h = show((call) => {
        const path = pathOf(call);
        if (path === LIST_PATH) {
          return jsonResponse(200, {
            items: [summary(1, { comparisonRunIds: ['run-candidate0'] })],
            nextToken: null,
          });
        }
        // The baseline run resolves but its scenario read fails; the candidate run read fails.
        if (path === '/runs/run-baseline0') {
          return jsonResponse(200, run('run-baseline0', 'scn-gone', 'v000002'));
        }
        return jsonResponse(404, errorBody('NOT_FOUND'));
      });
      const table = await screen.findByRole('table', { name: 'Comparisons in this project' });
      const row = within(table).getByRole('row', { name: /cmp-list0001/u });
      // Wait until the failed scenario read has been answered and settled.
      await waitFor(() => {
        expect(h.calls.map(pathOf)).toContain(`/projects/${PROJECT_ID}/scenarios/scn-gone`);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(within(row).getByText('run-baseline0')).toBeTruthy();
      expect(within(row).getByText('run-candidate0')).toBeTruthy();
      expect(row.textContent).not.toContain('·');
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
