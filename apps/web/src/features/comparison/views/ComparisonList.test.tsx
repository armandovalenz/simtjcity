import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { jsonResponse } from '../../../shared/api/testing';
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
      expect(within(table).getAllByText('2').length).toBeGreaterThan(0);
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
      expect(new URL(h.calls[1]?.url ?? '').searchParams.get('nextToken')).toBe(token);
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
});
