// The guided tour inside the real Layout_Shell: the header anchors resolve, "Take the tour" in the
// Account_Menu restarts it, missing anchors (Members for non-admins, the Spín launcher when the
// helper is not mounted) are skipped, focus returns to the menu button, and the first-visit
// auto-start depends on `AppServices.tourStorage`.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus } from '../../shared/events/event-bus';
import { installEventBus } from '../../shared/events/use-bus';
import { I18nProvider } from '../../shared/i18n/i18n';
import type { Locale } from '../../shared/i18n/locale';
import { createRecordingLogger } from '../../shared/logging/testing';
import { installSessionReader } from '../../shared/session/active-session';
import { createSessionStore, type SessionClaims } from '../../shared/session/session-store';
import { TOUR_SEEN_KEY, type TourStorage } from '../../shared/tour/tour-storage';
import { AppServicesProvider, type AppServices } from '../app-context';
import { LayoutShell } from './LayoutShell';

function setup(role: SessionClaims['role']): void {
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  installEventBus(createEventBus(createRecordingLogger()));
  writer.setClaims({
    userSub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
    name: 'Ada Example',
    email: 'ada@example.invalid',
    role,
    origin: 'managedLogin',
    accessExp: 2_000_000_000,
  });
}

/** Only `tourStorage` is read by the shell in these tests; the other services are inert fakes. */
function fakeServices(tourStorage: TourStorage): AppServices {
  return {
    auth: {} as AppServices['auth'],
    session: {} as AppServices['session'],
    bus: { setProjectActive: () => true },
    tourStorage,
  };
}

function renderShell(
  options: { locale?: Locale; path?: string; services?: AppServices } = {},
): void {
  const { locale = 'en-US', path = '/projects/p1', services } = options;
  const shell = (
    <MemoryRouter initialEntries={[path]}>
      <LayoutShell routeId="overview" fallbackMode="off" onSignOut={() => undefined}>
        <h1>Page</h1>
      </LayoutShell>
    </MemoryRouter>
  );
  render(
    <I18nProvider environment={{ storage: null, languages: [locale], document }}>
      {services === undefined ? (
        shell
      ) : (
        <AppServicesProvider services={services}>{shell}</AppServicesProvider>
      )}
    </I18nProvider>,
  );
}

async function walkTitles(next: string): Promise<string[]> {
  const user = userEvent.setup();
  const titles: string[] = [];
  for (;;) {
    const d = screen.getByRole('dialog', { name: /./u });
    titles.push(within(d).getByRole('heading', { level: 2 }).textContent);
    const button = within(d).queryByRole('button', { name: next });
    if (button === null) return titles;
    await user.click(button);
  }
}

afterEach(() => {
  installSessionReader(null);
  installEventBus(null);
  localStorage.clear();
});

describe('guided tour in the Layout_Shell', () => {
  it('does not auto-start without a tour storage (screen tests, test builds)', () => {
    setup('simtj-admin');
    renderShell();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('auto-starts once on a project screen when the storage has no seen flag', async () => {
    const user = userEvent.setup();
    setup('simtj-admin');
    const values = new Map<string, string>();
    const storage: TourStorage = {
      getItem: (k) => values.get(k) ?? null,
      setItem: (k, v) => {
        values.set(k, v);
      },
    };
    renderShell({ services: fakeServices(storage) });
    const d = screen.getByRole('dialog', { name: 'Welcome to SimTJ City' });
    await user.click(within(d).getByRole('button', { name: 'Skip tour' }));
    expect(values.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('restarts from "Take the tour", anchors the header and skips the missing Spín launcher', async () => {
    const user = userEvent.setup();
    setup('simtj-admin');
    renderShell();
    const menuButton = screen.getByRole('button', { name: 'Account menu' });
    await user.click(menuButton);
    await user.click(screen.getByRole('button', { name: 'Take the tour' }));
    for (const anchor of [
      'project-selector',
      'nav-overview',
      'nav-plan',
      'nav-simulate',
      'nav-compare',
      'nav-members',
      'account',
    ]) {
      expect(document.querySelector(`[data-tour="${anchor}"]`)).not.toBeNull();
    }
    expect(document.querySelector('[data-tour="spin"]')).toBeNull();
    expect(await walkTitles('Next')).toEqual([
      'Welcome to SimTJ City',
      'Project selector',
      'Overview',
      '1. Plan 2D',
      '2. Simulate 3D',
      '3. Compare',
      'Members',
      'Language and account',
    ]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(menuButton);
  });

  it('skips Members for a role without it, in Spanish', async () => {
    const user = userEvent.setup();
    setup('simtj-scenario-admin');
    renderShell({ locale: 'es-MX' });
    await user.click(screen.getByRole('button', { name: 'Menú de cuenta' }));
    await user.click(screen.getByRole('button', { name: 'Ver recorrido' }));
    const titles = await walkTitles('Siguiente');
    expect(titles).not.toContain('Miembros');
    expect(titles[0]).toBe('Te damos la bienvenida a SimTJ City');
    expect(titles.at(-1)).toBe('Idioma y cuenta');
  });

  it('offers "Take the tour" only on a project screen', async () => {
    const user = userEvent.setup();
    setup('simtj-admin');
    renderShell({ path: '/projects' });
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.queryByRole('button', { name: 'Take the tour' })).toBeNull();
  });
});
