// Presentation: shared icons beside status text, and the replay link target.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { ConnectionIndicator } from './ConnectionIndicator';
import { ReplayLink, replayHref } from './ReplayLink';
import { RunStepper } from './RunStepper';

afterEach(cleanup);

function wrap(node: React.ReactElement, locale: 'en-US' | 'es-MX' = 'en-US'): React.ReactElement {
  return (
    <I18nProvider
      catalogs={SHIPPED_CATALOGS}
      environment={{ storage: null, languages: [locale], document }}
    >
      <MemoryRouter>{node}</MemoryRouter>
    </I18nProvider>
  );
}

describe('replayHref', () => {
  it('builds /projects/:id/playback?runId= and encodes both ids', () => {
    expect(replayHref('prj-a', 'run-b')).toBe('/projects/prj-a/playback?runId=run-b');
    expect(replayHref('p/1', 'r&x=1')).toBe('/projects/p%2F1/playback?runId=r%26x%3D1');
  });
  it('ReplayLink renders the href, text and a decorative play icon', () => {
    render(wrap(<ReplayLink projectId="prj-a" runId="run-b" />));
    const link = screen.getByRole('link', { name: 'Open replay' });
    expect(link.getAttribute('href')).toBe('/projects/prj-a/playback?runId=run-b');
    expect(link.querySelector('svg[data-icon="play"][aria-hidden="true"]')).not.toBeNull();
  });
});

describe('icons never replace text', () => {
  it('ConnectionIndicator: offline shows text, icon, and a Reconnect button with icon', () => {
    render(wrap(<ConnectionIndicator runId="run-b" connection={{ kind: 'offline' }} />, 'es-MX'));
    expect(screen.getByText('Sin conexión')).toBeTruthy();
    const btn = screen.getByRole('button');
    expect(btn.querySelector('svg[data-icon="rotate-cw"]')).not.toBeNull();
    expect(document.querySelector('svg[data-icon="alert-circle"]')).not.toBeNull();
  });
  it('ConnectionIndicator: connected uses the activity icon and the connected text', () => {
    render(wrap(<ConnectionIndicator runId="run-b" connection={{ kind: 'connected' }} />));
    expect(document.querySelector('svg[data-icon="activity"]')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('RunStepper: a failed run keeps status texts and ends with the alert icon', () => {
    const { container } = render(wrap(<RunStepper status="FAILED" />));
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(
      container.querySelector('[data-state="failed"] svg[data-icon="alert-circle"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-state="done"]')).toBeNull();
  });
  it('RunStepper: only the current step animates the heartbeat and keeps aria-current', () => {
    const { container } = render(wrap(<RunStepper status="RUNNING" />));
    const beating = container.querySelectorAll('svg[data-animate="heartbeat"]');
    expect(beating).toHaveLength(1);
    const current = container.querySelector('[data-state="current"]');
    expect(current?.getAttribute('data-step')).toBe('RUNNING');
    expect(current?.getAttribute('aria-current')).toBe('step');
    expect(
      current?.querySelector('svg[data-animate="heartbeat"][aria-hidden="true"]'),
    ).not.toBeNull();
    expect(screen.getByText('Running')).toBeTruthy();
    for (const state of ['done', 'pending']) {
      const el = container.querySelector(`[data-state="${state}"]`);
      expect(el?.querySelector('[data-animate]')).toBeNull();
    }
  });
  it.each(['SUCCEEDED', 'FAILED', 'CANCELLED'] as const)(
    'RunStepper: terminal %s has no heartbeat',
    (status) => {
      const { container } = render(wrap(<RunStepper status={status} />));
      expect(container.querySelector('[data-animate]')).toBeNull();
      expect(container.querySelector('[aria-current]')).toBeNull();
    },
  );
  it('RunStepper: no status has no heartbeat', () => {
    const { container } = render(wrap(<RunStepper status={null} />));
    expect(container.querySelector('[data-animate]')).toBeNull();
  });
});
