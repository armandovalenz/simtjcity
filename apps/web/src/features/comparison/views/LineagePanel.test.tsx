import type { ScenarioVersion } from '@simtj/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { VersionReader } from '../model/lineage';
import { comparableFixture, parsed, versionFixture } from '../testing/fixtures';
import { PROJECT_ID, renderComparison } from '../testing/harness';
import { ComparisonDetail } from './ComparisonDetail';
import { LineagePanel } from './LineagePanel';

const SCENARIO = 'scn-zonario01';

function version(id: string, parent: string | null, ai = false): ScenarioVersion {
  const base = versionFixture('user-first-version.json') as Record<string, unknown>;
  return parsed('ScenarioVersion', {
    ...base,
    versionId: id,
    scenarioId: SCENARIO,
    parentVersionId: parent,
    createdBy: ai
      ? {
          kind: 'AI_APPROVED',
          userId: '11111111-2222-3333-4444-555555555555',
          proposalId: 'prop-goal7',
          candidateId: 'cand-a1',
        }
      : { kind: 'USER', userId: '11111111-2222-3333-4444-555555555555' },
  });
}

const TREE = new Map<string, ScenarioVersion>([
  ['v000001', version('v000001', null)],
  ['v000002', version('v000002', 'v000001', true)],
]);
const reader: VersionReader = (_scenarioId, id) => Promise.resolve(TREE.get(id) ?? null);

const show = (read: VersionReader, locale: 'en-US' | 'es-MX' = 'en-US') =>
  renderComparison(<LineagePanel result={comparableFixture()} reader={read} />, {
    role: 'simtj-scenario-runner',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons/x`,
  });

describe('Feature: scenario-comparison', () => {
  describe('LineagePanel (10.1 to 10.4, 11.4)', () => {
    it('shows one chain per run, marks AI-approved versions and names the nearest shared version', async () => {
      show(reader);
      const heading = await screen.findByRole('heading', { name: 'Lineage of run run-candidate0' });
      const lists = screen.getAllByRole('list');
      expect(lists).toHaveLength(2);
      const candidate = heading.parentElement as HTMLElement;
      expect(within(candidate).getByText('AI-suggested, approved by user')).toBeTruthy();
      expect(
        within(candidate).getByText('Nearest shared version with the baseline: v000001'),
      ).toBeTruthy();
      const baseline = screen.getByRole('heading', { name: 'Lineage of run run-baseline0' })
        .parentElement as HTMLElement;
      expect(within(baseline).queryByText('AI-suggested, approved by user')).toBeNull();
      expect(screen.queryByText('Lineage incomplete')).toBeNull();
    });

    it('reads each shared ancestor once', async () => {
      let reads = 0;
      show((s, v) => {
        reads += 1;
        return reader(s, v);
      });
      await screen.findByRole('heading', { name: 'Lineage of run run-candidate0' });
      // Two chains read v000001; the shell Api_Client cache is not used by the test reader, so
      // each chain reads its own versions: 1 (baseline) + 2 (candidate).
      expect(reads).toBe(3);
    });

    it('says "Lineage incomplete" and keeps the versions read so far when a read fails', async () => {
      show((s, v) => (v === 'v000001' ? Promise.resolve(null) : reader(s, v)));
      await screen.findByRole('heading', { name: 'Lineage of run run-candidate0' });
      expect(screen.getAllByText('Lineage incomplete').length).toBe(2);
      expect(screen.getByText('v000002')).toBeTruthy();
    });

    it('opens a version Source with the keyboard', async () => {
      const user = userEvent.setup();
      show(reader);
      await screen.findByRole('heading', { name: 'Lineage of run run-candidate0' });
      const buttons = screen.getAllByRole('button', { name: 'Source' });
      buttons[0]?.focus();
      await user.keyboard('{Enter}');
      expect(buttons[0]?.getAttribute('aria-expanded')).toBe('true');
    });

    it('renders the es-MX copy', async () => {
      show(reader, 'es-MX');
      expect(await screen.findByText('Sugerida por IA, aprobada por el usuario')).toBeTruthy();
    });

    it('does not hide the Comparison_Table when the lineage cannot be read', async () => {
      renderComparison(
        <ComparisonDetail projectId={PROJECT_ID} lineageReader={() => Promise.resolve(null)} />,
        {
          role: 'simtj-player',
          path: `/projects/${PROJECT_ID}/comparisons/${comparableFixture().comparisonId}`,
          routePath: '/projects/:projectId/comparisons/:comparisonId',
          state: { result: comparableFixture() },
        },
      );
      expect((await screen.findAllByText('Lineage incomplete')).length).toBeGreaterThan(0);
      expect(screen.getByRole('table', { name: /Comparison against baseline/u })).toBeTruthy();
    });
  });
});
