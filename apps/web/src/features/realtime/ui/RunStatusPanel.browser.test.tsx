// Accessibility of the Run_Status_Panel under Vitest browser mode (Requirement 10.6, WS-8):
// axe-core reports no serious or critical violation for the live, final, offline and stored
// views, and status, progress and connection text are reached in document (focus) order.
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Locale } from '../../../shared/i18n/locale';
import { RunStatusPanel } from './RunStatusPanel';
import {
  captureAnnouncements,
  makeRun,
  renderWithProviders,
  snapshotOf,
  TEST_PROJECT_ID,
  TEST_RUN_ID,
  type PanelRender,
} from './testing/render';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  cleanup();
  capture.restore();
});

const panel = <RunStatusPanel projectId={TEST_PROJECT_ID} runId={TEST_RUN_ID} />;

async function seriousOrCritical(): Promise<string[]> {
  const results = await axe.run(document.body, { runOnly: { type: 'tag', values: WCAG_TAGS } });
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) => `${v.id} (${v.impact ?? ''}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
}

const live = (view: PanelRender): void => {
  act(() => {
    view.publish(
      snapshotOf({
        progressPercent: 40,
        warnings: [{ sequence: 1, code: 'W', message: 'Slow edge' }],
      }),
    );
  });
};

describe.each<Locale>(['en-US', 'es-MX'])('Run_Status_Panel axe-core (%s)', (locale) => {
  it('live view has no serious or critical violations', async () => {
    const view = renderWithProviders(panel, { locale });
    await screen.findByRole('heading', { level: 1 });
    live(view);
    await screen.findByRole('progressbar');
    expect(await seriousOrCritical()).toEqual([]);
  });

  it('final view (replay ready) has no serious or critical violations', async () => {
    const view = renderWithProviders(panel, { locale });
    act(() => {
      view.publish(
        snapshotOf(
          {
            status: 'SUCCEEDED',
            phase: 'final',
            outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
          },
          null,
        ),
      );
    });
    await screen.findByRole('link');
    expect(await seriousOrCritical()).toEqual([]);
  });

  it('offline view has no serious or critical violations', async () => {
    const view = renderWithProviders(panel, { locale });
    act(() => {
      view.publish(snapshotOf({ progressPercent: 40 }, { kind: 'offline' }));
    });
    await screen.findByRole('button');
    expect(await seriousOrCritical()).toEqual([]);
  });

  it('stored view (Player, running) has no serious or critical violations', async () => {
    renderWithProviders(panel, { locale, role: 'simtj-player', stored: makeRun('RUNNING') });
    await screen.findByRole('definition');
    expect(await seriousOrCritical()).toEqual([]);
  });
});

describe('Run_Status_Panel keyboard and reading order', () => {
  it('status, progress and connection come in document order and the Reconnect button takes focus', async () => {
    const view = renderWithProviders(panel, {});
    act(() => {
      view.publish(snapshotOf({ progressPercent: 40 }, { kind: 'offline' }));
    });
    const status = await screen.findByText('Running');
    const bar = screen.getByRole('progressbar');
    const connection = screen.getByText('Offline');
    const before = (a: Element, b: Element): boolean =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(before(status, bar)).toBe(true);
    expect(before(bar, connection)).toBe(true);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reconnect' }));
  });

  it('the Open replay link is the first tab stop of the final view', async () => {
    const view = renderWithProviders(panel, {});
    act(() => {
      view.publish(
        snapshotOf(
          {
            status: 'SUCCEEDED',
            phase: 'final',
            outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
          },
          null,
        ),
      );
    });
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open replay' }));
  });
});
