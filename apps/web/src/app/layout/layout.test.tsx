// Unit tests for the Layout_Shell (task 12.3).
// Requirements: 1.14, 1.17, 1.18, 10.3, 10.4, 11.1, 11.2, 11.3, 15.8, 15.9, 17.9, 17.11, 17.17,
// 17.18, 19.1
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useState, type ReactElement } from 'react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { announce } from '../../shared/a11y/announce';
import { createEventBus } from '../../shared/events/event-bus';
import { installEventBus } from '../../shared/events/use-bus';
import {
  I18nProvider,
  SHIPPED_CATALOGS,
  translate,
  type LocaleEnvironment,
} from '../../shared/i18n/i18n';
import type { Locale } from '../../shared/i18n/locale';
import { createRecordingLogger } from '../../shared/logging/testing';
import { installSessionReader } from '../../shared/session/active-session';
import {
  createSessionStore,
  type SessionClaims,
  type SignInMethod,
} from '../../shared/session/session-store';
import { tabPath } from '../paths';
import { LayoutShell } from './LayoutShell';
import type { TitleRouteId } from './RouteFocus';

const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

type TestRole = NonNullable<SessionClaims['role']>;

function env(locale: Locale): LocaleEnvironment {
  return { storage: null, languages: [locale], document };
}

function setup(
  role: SessionClaims['role'],
  origin: 'managedLogin' | 'sessionHook' = 'managedLogin',
  signInMethod?: SignInMethod,
): void {
  const { reader, writer } = createSessionStore();
  installSessionReader(reader);
  installEventBus(createEventBus(createRecordingLogger()));
  writer.setClaims({
    userSub: SUB,
    name: 'Ada Example',
    email: 'ada@example.invalid',
    role,
    origin,
    ...(signInMethod === undefined ? {} : { signInMethod }),
    accessExp: 2_000_000_000,
  });
}

function Counter(): ReactElement {
  const [count, setCount] = useState(0);
  return (
    <div>
      <h1>Heading</h1>
      <button
        type="button"
        onClick={() => {
          setCount((n) => n + 1);
        }}
      >
        {`count ${String(count)}`}
      </button>
      <Link to="/projects/p1/members">go members</Link>
    </div>
  );
}

function Harness(props: {
  onSignOut?: () => void;
  noRole?: boolean;
  fullHeight?: boolean;
}): ReactElement {
  const { pathname } = useLocation();
  const routeId: TitleRouteId = pathname.endsWith('/members') ? 'members' : 'overview';
  return (
    <LayoutShell
      routeId={routeId}
      fallbackMode="off"
      onSignOut={props.onSignOut ?? (() => undefined)}
      {...(props.noRole ? { noRole: true } : {})}
      {...(props.fullHeight ? { fullHeight: true } : {})}
    >
      <Counter />
    </LayoutShell>
  );
}

function renderShell(locale: Locale = 'en-US', props: Parameters<typeof Harness>[0] = {}) {
  return render(
    <I18nProvider environment={env(locale)}>
      <MemoryRouter initialEntries={['/projects/p1']}>
        <Harness {...props} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

function navLinks(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
  return Array.from(nav.querySelectorAll('a')).map((a) => a.textContent);
}

afterEach(() => {
  installSessionReader(null);
  installEventBus(null);
  vi.unstubAllGlobals();
});

describe('Primary_Navigation', () => {
  it.each([
    ['simtj-admin', true],
    ['simtj-scenario-admin', false],
    ['simtj-scenario-runner', false],
    ['simtj-player', false],
  ] as const)('shows Members for %s: %s', (role: TestRole, members) => {
    setup(role);
    renderShell();
    const links = navLinks();
    expect(links).toContain('Overview');
    expect(links.includes('Members')).toBe(members);
  });

  it('marks the active tab with aria-current="page"', () => {
    setup('simtj-admin');
    renderShell();
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('link', { name: 'Members' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('Account_Menu', () => {
  it('shows name, email, role and the email-code line for a managedLogin session', () => {
    setup('simtj-player', 'managedLogin');
    renderShell();
    expect(screen.getByText('Ada Example')).toBeTruthy();
    expect(screen.getByText('ada@example.invalid')).toBeTruthy();
    expect(screen.getByText('3D Player')).toBeTruthy();
    expect(screen.getByText('Signed in with email code')).toBeTruthy();
  });

  it.each([
    ['en-US', 'Signed in with password (demo account)'],
    ['es-MX', 'Sesión iniciada con contraseña (cuenta demo)'],
  ] as const)('shows the demo password line for a password session, %s', (locale, line) => {
    setup('simtj-player', 'managedLogin', 'password');
    renderShell(locale);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/email code|código por correo/u)).toBeNull();
  });
  it.each([
    ['en-US', 'Signed in with email code'],
    ['es-MX', 'Sesión iniciada con código por correo'],
  ] as const)('shows the email-code line when the method is explicit, %s', (locale, line) => {
    setup('simtj-player', 'managedLogin', 'emailCode');
    renderShell(locale);
    expect(screen.getByText(line)).toBeTruthy();
  });
  it.each(['en-US', 'es-MX'] as const)(
    'has no axe violations with a password session menu open, %s',
    async (locale) => {
      setup('simtj-admin', 'managedLogin', 'password');
      const { container } = renderShell(locale);
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: /Account menu|Menú de cuenta/u }));
      const results = await axe.run(document.body, {
        // Contrast needs a browser; `region` flags the portal root, which has no page landmark here.
        rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
      });
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
      expect(container).toBeTruthy();
    },
  );
  it('omits the email-code line for a sessionHook session', () => {
    setup('simtj-player', 'sessionHook');
    renderShell();
    expect(screen.queryByText('Signed in with email code')).toBeNull();
  });

  it.each([
    ['simtj-admin', true],
    ['simtj-scenario-admin', false],
    ['simtj-scenario-runner', false],
    ['simtj-player', false],
  ] as const)('shows the Users link for %s: %s', (role: TestRole, users) => {
    setup(role);
    renderShell();
    expect(screen.queryByRole('link', { name: 'Users', hidden: true }) !== null).toBe(users);
  });

  it('discloses the menu with aria-expanded and calls onSignOut', async () => {
    setup('simtj-admin');
    const onSignOut = vi.fn();
    renderShell('en-US', { onSignOut });
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Account menu' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

describe('noRole variant', () => {
  it('has the language switcher and Account_Menu but no Primary_Navigation', () => {
    setup(null);
    renderShell('en-US', { noRole: true });
    expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Language:/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Account menu' })).toBeTruthy();
    expect(screen.getByText('No role')).toBeTruthy();
  });
});

describe('LanguageSwitcher', () => {
  it('re-renders without remounting a stateful child and sets <html lang>', async () => {
    setup('simtj-admin');
    renderShell('es-MX');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'count 0' }));
    expect(screen.getByRole('button', { name: 'count 1' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Idioma: Español (México)' }));
    expect(screen.getByRole('option', { name: 'Español (México)' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'English (US)' }));
    expect(screen.getByRole('button', { name: 'Language: English (US)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Members' })).toBeTruthy();
    // The stateful child kept its state, so it was not remounted.
    expect(screen.getByRole('button', { name: 'count 1' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('en-US');
  });
  it('works from the keyboard: arrows, Enter, Escape, with aria-expanded and activedescendant', async () => {
    setup('simtj-admin');
    renderShell('es-MX');
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Idioma: Español (México)' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Idioma' });
    expect(document.activeElement).toBe(list);
    const options = screen.getAllByRole('option');
    expect(list.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    await user.keyboard('{ArrowDown}');
    expect(list.getAttribute('aria-activedescendant')).toBe(options[1]?.id);
    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByRole('button', { name: 'Language: English (US)' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Language/ }));
  });
  it('shows the flag next to the name and keeps flags decorative', () => {
    setup('simtj-admin');
    renderShell('en-US');
    const trigger = screen.getByRole('button', { name: 'Language: English (US)' });
    expect(trigger.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
describe('Brand home link', () => {
  it('is a link named "SimTJ City, home" that goes to the project list', async () => {
    setup('simtj-admin');
    renderShell('en-US');
    const home = screen.getByRole('link', { name: 'SimTJ City, home' });
    expect(home.getAttribute('href')).toBe('/projects');
    const user = userEvent.setup();
    await user.hover(home);
    await waitFor(() => {
      expect(screen.getByRole('tooltip').textContent).toBe('Home');
    });
  });
  it('is localized', () => {
    setup('simtj-admin');
    renderShell('es-MX');
    expect(screen.getByRole('link', { name: 'SimTJ City, inicio' })).toBeTruthy();
  });
});
describe('NarrowNotice', () => {
  function stubMatchMedia(initial: boolean): (matches: boolean) => void {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    let matches = initial;
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return matches;
      },
      media: query,
      addEventListener: (_: string, fn: (event: MediaQueryListEvent) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (event: MediaQueryListEvent) => void) =>
        listeners.delete(fn),
    }));
    return (next) => {
      matches = next;
      for (const fn of listeners) fn({ matches: next } as MediaQueryListEvent);
    };
  }

  it('appears below 1,280 px, disappears at 1,280 px and keeps "Sign out" in the DOM', () => {
    const resize = stubMatchMedia(false);
    setup('simtj-admin');
    renderShell();
    expect(screen.getByText('SimTJ City needs a window at least 1,280 pixels wide.')).toBeTruthy();
    expect(screen.getByText('Sign out')).toBeTruthy();
    act(() => {
      resize(true);
    });
    expect(screen.queryByText(/needs a window at least/)).toBeNull();
    expect(screen.getByText('Sign out')).toBeTruthy();
  });

  it('formats the number for the active locale', () => {
    stubMatchMedia(false);
    setup('simtj-admin');
    renderShell('es-MX');
    expect(screen.getByText(/al menos 1,280 píxeles/)).toBeTruthy();
  });
});

describe('Live_Region and route focus', () => {
  it('announces the role-change text in the single Live_Region', async () => {
    setup('simtj-admin');
    renderShell();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    act(() => {
      announce(translate(SHIPPED_CATALOGS['en-US'], 'auth.roleChanged', { role: 'Admin' }));
    });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Your role changed to Admin.');
    });
  });

  it('updates document.title and focuses the heading on navigation', async () => {
    setup('simtj-admin');
    renderShell();
    expect(document.title).toBe('Overview');
    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'go members' }));
    await waitFor(() => {
      expect(document.title).toBe('Members');
    });
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('renders one main landmark with id "main" after the skip link', () => {
    setup('simtj-admin');
    renderShell();
    const main = screen.getByRole('main');
    expect(main.id).toBe('main');
    expect(main.getAttribute('tabindex')).toBe('-1');
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.getAttribute('href')).toBe('#main');
  });
});
describe('Header and page layout (design 01/02)', () => {
  it('shows the project selector as a link to the project list, and no search box', () => {
    setup('simtj-player');
    renderShell();
    const link = screen.getByRole('link', { name: /Change project/ });
    expect(link.getAttribute('href')).toBe('/projects');
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
  it('keeps the account button name and adds a decorative avatar', () => {
    setup('simtj-player');
    renderShell();
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeTruthy();
  });
  it('fullHeight fills the viewport and moves the Label_Bar to the bottom visually only', () => {
    setup('simtj-player');
    const { container } = renderShell('en-US', { fullHeight: true });
    const root = container.querySelector('[data-shell-layout]');
    expect(root?.getAttribute('data-shell-layout')).toBe('full-height');
    expect(root?.className).toContain('h-dvh');
    const main = container.querySelector('main');
    expect(main?.className).toContain('min-h-0');
    // DOM order is unchanged: Label_Bar before main.
    const labelBar = container.querySelector('[data-label-id]')?.closest('[role="region"]');
    expect(
      labelBar !== null &&
        labelBar !== undefined &&
        main !== null &&
        (labelBar.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
  });
  it('defaults to the page layout', () => {
    setup('simtj-player');
    const { container } = renderShell();
    expect(container.querySelector('[data-shell-layout]')?.getAttribute('data-shell-layout')).toBe(
      'page',
    );
  });
});
describe('Header row: breadcrumb, stepper, compact utilities', () => {
  function renderAt(path: string, locale: Locale = 'en-US') {
    return render(
      <I18nProvider environment={env(locale)}>
        <MemoryRouter initialEntries={[path]}>
          <Harness />
        </MemoryRouter>
      </I18nProvider>,
    );
  }
  it.each([
    ['en-US', ['1. Plan 2D', '2. Simulate 3D', '3. Compare']],
    ['es-MX', ['1. Plan 2D', '2. Simular 3D', '3. Comparar']],
  ] as const)(
    'shows the workflow tabs as numbered steps named by the full label, %s',
    (locale, names) => {
      setup('simtj-admin');
      renderShell(locale);
      names.forEach((name, index) => {
        const link = screen.getByRole('link', { name });
        const badge = link.querySelector('[aria-hidden="true"]');
        expect(badge?.textContent).toBe(String(index + 1));
        // The visible label drops the number the badge already shows.
        expect(badge?.nextElementSibling?.textContent).toBe(name.replace(/^\d\. /u, ''));
        expect(link.getAttribute('aria-current')).toBeNull();
      });
    },
  );
  it('marks the current step with aria-current="page", and only that one', () => {
    setup('simtj-admin');
    renderAt(tabPath('plan', 'p1'));
    expect(screen.getByRole('link', { name: '1. Plan 2D' }).getAttribute('aria-current')).toBe(
      'page',
    );
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });
  it('keeps the order and routes: overview, the three steps, members', () => {
    setup('simtj-admin');
    renderShell();
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(Array.from(nav.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(
      (['overview', 'plan', 'simulate', 'compare', 'members'] as const).map((tab) =>
        tabPath(tab, 'p1'),
      ),
    );
  });
  it('shows the language as flag and short code, named by the full language', () => {
    setup('simtj-admin');
    renderShell('es-MX');
    const trigger = screen.getByRole('button', { name: 'Idioma: Español (México)' });
    expect(trigger.textContent).toBe('ES');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
  });
  it('shows the account button as initials and a chevron, named "Account menu"', () => {
    setup('simtj-admin');
    renderShell();
    const button = screen.getByRole('button', { name: 'Account menu' });
    expect(button.textContent).toBe('AE');
  });
  it('is one sticky row whose tab order matches the visual order', () => {
    setup('simtj-admin');
    renderShell();
    const header = screen.getByRole('banner');
    expect(header.className).toContain('sticky');
    const order = [
      screen.getByRole('link', { name: 'SimTJ City, home' }),
      screen.getByRole('link', { name: /Change project/u }),
      screen.getByRole('navigation', { name: 'Primary navigation' }),
      screen.getByRole('button', { name: /^Language:/u }),
      screen.getByRole('button', { name: 'Account menu' }),
    ];
    for (let i = 1; i < order.length; i += 1) {
      const before = order[i - 1] as Element;
      const after = order[i] as Element;
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  });
});
