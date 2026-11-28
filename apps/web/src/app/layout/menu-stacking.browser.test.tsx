// Menu stacking in a real browser (Vitest browser mode, Chromium): with the Spín panel docked, the
// account menu and the language menu must be the topmost element where they overlap the panel
// (`document.elementFromPoint`) and must receive clicks. The z-index scale is in
// `shared/a11y/tokens.css`. The page content includes a feature-style overlay with a high local
// z-index, to show the shell contains it.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import type { Locale } from '../../shared/i18n/locale';
import { installSessionReader } from '../../shared/session/active-session';
import '../../shared/theme/theme.css';
import { createRouter, polyfillDialog, renderScreen } from '../testing';
import { LayoutShell } from './LayoutShell';

const PROJECT = 'prj-1';
const SHOTS3 = '.vitest/spin-shots3';

beforeEach(polyfillDialog);
afterEach(async () => {
  cleanup();
  installSessionReader(null);
  installEventBus(null);
  await page.viewport(1280, 800);
});

const NAMES: Record<Locale, { spin: string; account: string; signOut: string; language: RegExp }> =
  {
    'en-US': {
      spin: 'Spín',
      account: 'Account menu',
      signOut: 'Sign out',
      language: /^Language: /,
    },
    'es-MX': {
      spin: 'Spín',
      account: 'Menú de cuenta',
      signOut: 'Cerrar sesión',
      language: /^Idioma: /,
    },
  };

function mount(locale: Locale, onSignOut: () => void) {
  const s = renderScreen(
    <LayoutShell routeId="overview" fallbackMode="off" onSignOut={onSignOut} fullHeight>
      {/* A feature-style overlay: absolutely positioned with a high local z-index, covering the page. */}
      <div style={{ position: 'relative', height: '100%' }}>
        <div
          data-testid="feature-overlay"
          style={{ position: 'absolute', inset: 0, zIndex: 50, background: 'rgb(200 220 200)' }}
        >
          Map area
        </div>
      </div>
    </LayoutShell>,
    {
      responder: createRouter({}),
      role: 'simtj-scenario-admin',
      locale,
      path: `/projects/${PROJECT}`,
      routePath: '/projects/:projectId/*',
    },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
  return s;
}

function topAt(rect: DOMRect): Element | null {
  return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

describe.each(['en-US', 'es-MX'] as const)('menus over the docked Spín panel, %s', (locale) => {
  const n = NAMES[locale];

  it('puts the account menu above the panel, and it stays clickable', async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    mount(locale, onSignOut);
    await user.click(screen.getByRole('button', { name: n.spin }));
    const panel = screen.getByRole('dialog');
    expect(panel.dataset['spinLayout']).toBe('docked');
    await user.click(screen.getByRole('button', { name: new RegExp(n.account) }));
    const menu = document.getElementById(
      screen.getByRole('button', { name: new RegExp(n.account) }).getAttribute('aria-controls') ??
        '',
    ) as HTMLElement;
    expect(menu.hidden).toBe(false);
    // The menu is in a portal on <body>, so no ancestor clips it or traps its z-index.
    expect(menu.parentElement).toBe(document.body);
    // It overlaps the panel's top edge: the menu is wider than the space left of the panel? Make
    // sure of the overlap before testing the stacking.
    const mb = menu.getBoundingClientRect();
    const pb = panel.getBoundingClientRect();
    expect(mb.right).toBeGreaterThan(pb.left);
    expect(mb.bottom).toBeGreaterThan(pb.top);
    const signOut = within(menu).getByRole('button', { name: n.signOut });
    const hit = topAt(signOut.getBoundingClientRect());
    expect(hit !== null && signOut.contains(hit)).toBe(true);
    // Every point of the menu that is over the panel hits the menu, not the panel.
    for (const [fx, fy] of [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.5],
      [0.9, 0.9],
    ] as const) {
      const el = document.elementFromPoint(mb.left + mb.width * fx, mb.top + mb.height * fy);
      expect(el !== null && menu.contains(el), `point ${String(fx)},${String(fy)}`).toBe(true);
    }
    // Computed layering: header 30 < dropdown 40, panel 20 < header, main 10.
    expect(getComputedStyle(menu).zIndex).toBe('40');
    expect(getComputedStyle(panel).zIndex).toBe('20');
    expect(getComputedStyle(document.querySelector('[data-app-header]') as Element).zIndex).toBe(
      '30',
    );
    expect(getComputedStyle(screen.getByRole('main')).zIndex).toBe('10');
    // The feature overlay (z-index 50 inside main) is below the panel and the menu.
    expect(topAt(pb)).not.toBe(screen.getByTestId('feature-overlay'));
    await page.screenshot({ path: `${SHOTS3}/account-menu-over-panel-${locale}.png` });
    await user.click(signOut);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('puts the language menu above the panel and lets an option be chosen', async () => {
    const user = userEvent.setup();
    mount(locale, vi.fn());
    await user.click(screen.getByRole('button', { name: n.spin }));
    await user.click(screen.getByRole('button', { name: n.language }));
    const list = screen.getByRole('listbox');
    expect(list.parentElement).toBe(document.body);
    expect(getComputedStyle(list).zIndex).toBe('40');
    for (const option of within(list).getAllByRole('option')) {
      const hit = topAt(option.getBoundingClientRect());
      expect(hit !== null && option.contains(hit)).toBe(true);
    }
    const other = within(list)
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-selected') === 'false') as HTMLElement;
    await user.click(other);
    await waitFor(() => {
      expect(screen.getByRole('listbox', { hidden: true }).hidden).toBe(true);
    });
  });

  it('keeps the menu usable by keyboard: Tab enters it, Escape closes it and returns to the button', async () => {
    const user = userEvent.setup();
    mount(locale, vi.fn());
    const button = screen.getByRole('button', { name: new RegExp(n.account) });
    await user.click(button);
    button.focus();
    await user.tab();
    const menu = document.getElementById(button.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(menu.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('sits the panel below the header, with no overlap, and the page content below the panel layer', async () => {
    const user = userEvent.setup();
    mount(locale, vi.fn());
    await user.click(screen.getByRole('button', { name: n.spin }));
    const panel = screen.getByRole('dialog');
    const header = document.querySelector('[data-app-header]') as HTMLElement;
    expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      header.getBoundingClientRect().bottom,
    );
    // Narrow: a sheet that also starts below the header, and the account menu still wins.
    await page.viewport(800, 700);
    await waitFor(() => {
      expect(screen.getByRole('dialog').dataset['spinLayout']).toBe('overlay');
    });
    const sheet = screen.getByRole('dialog');
    expect(sheet.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      header.getBoundingClientRect().bottom - 1,
    );
    const button = screen.getByRole('button', { name: new RegExp(n.account) });
    await user.click(button);
    const menu = document.getElementById(button.getAttribute('aria-controls') ?? '') as HTMLElement;
    const signOut = within(menu).getByRole('button', { name: n.signOut });
    const hit = topAt(signOut.getBoundingClientRect());
    expect(hit !== null && signOut.contains(hit)).toBe(true);
    await page.screenshot({ path: `${SHOTS3}/narrow-sheet-below-header-${locale}.png` });
  });
});
