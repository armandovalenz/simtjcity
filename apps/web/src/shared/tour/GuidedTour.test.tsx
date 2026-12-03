// Guided tour overlay: auto-start and persistence, step navigation, skip and Escape, arrow keys,
// skipped missing anchors, focus trap and return, the step announcement and both locales.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { TourProvider, useOptionalTour } from './tour-context';
import { TOUR_SEEN_KEY, type TourStorage } from './tour-storage';

function memoryStorage(initial: Record<string, string> = {}): TourStorage & {
  readonly setItem: ReturnType<typeof vi.fn>;
  readonly values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
}

interface PageOptions {
  readonly spin?: boolean;
  readonly members?: boolean;
  /** Puts the Spín anchor inside a `hidden` subtree. */
  readonly spinHidden?: boolean;
}

function StartButton(): ReactElement {
  const tour = useOptionalTour();
  return (
    <button
      type="button"
      onClick={(event) => {
        tour?.start(event.currentTarget);
      }}
    >
      start tour
    </button>
  );
}

function Page({ spin = true, members = false, spinHidden = false }: PageOptions): ReactElement {
  return (
    <>
      <header>
        <a href="#p" data-tour="project-selector">
          project
        </a>
        <a href="#o" data-tour="nav-overview">
          overview
        </a>
        <a href="#1" data-tour="nav-plan">
          plan
        </a>
        <a href="#2" data-tour="nav-simulate">
          simulate
        </a>
        <a href="#3" data-tour="nav-compare">
          compare
        </a>
        {members ? (
          <a href="#m" data-tour="nav-members">
            members
          </a>
        ) : null}
        <div data-tour="account">
          <StartButton />
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <button type="button">outside</button>
      </main>
      {spin ? (
        <div hidden={spinHidden}>
          <button type="button" data-tour="spin">
            Spín
          </button>
        </div>
      ) : null}
    </>
  );
}

function renderTour(
  options: {
    locale?: Locale;
    storage?: TourStorage | null;
    enabled?: boolean;
  } & PageOptions = {},
) {
  const { locale = 'en-US', storage = memoryStorage(), enabled = true, ...page } = options;
  const ui = (p: PageOptions) => (
    <I18nProvider environment={{ storage: null, languages: [locale], document }}>
      <TourProvider enabled={enabled} storage={storage}>
        <Page {...p} />
      </TourProvider>
    </I18nProvider>
  );
  const result = render(ui(page));
  return {
    ...result,
    rerenderPage: (p: PageOptions) => {
      result.rerender(ui(p));
    },
  };
}

const dialog = (): HTMLElement => screen.getByRole('dialog');
const title = (): string => within(dialog()).getByRole('heading', { level: 2 }).textContent;

const EN_TITLES = [
  'Welcome to SimTJ City',
  'Project selector',
  'Overview',
  '1. Plan 2D',
  '2. Simulate 3D',
  '3. Compare',
  'Meet Spín, your AI helper',
  'Language and account',
];

describe('GuidedTour: start and persistence', () => {
  it('starts on the first visit as a labelled, described modal dialog', () => {
    renderTour();
    const d = dialog();
    expect(d.getAttribute('aria-modal')).toBe('true');
    const labelledBy = d.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Welcome to SimTJ City');
    const describedBy = d.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toMatch(
      /sandbox for exploring traffic interventions on real streets in Zona Río, Tijuana/u,
    );
    expect(within(d).getByText('Step 1 of 8')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('does not start when the seen flag is set, without storage, or off a project screen', () => {
    const { unmount } = renderTour({ storage: memoryStorage({ [TOUR_SEEN_KEY]: '1' }) });
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    const second = renderTour({ storage: null });
    expect(screen.queryByRole('dialog')).toBeNull();
    second.unmount();
    renderTour({ enabled: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('walks every step with Next and Back, then Finish records the seen flag', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    renderTour({ storage });
    const seen: string[] = [title()];
    for (let i = 1; i < EN_TITLES.length; i += 1) {
      await user.click(within(dialog()).getByRole('button', { name: 'Next' }));
      seen.push(title());
    }
    expect(seen).toEqual(EN_TITLES);
    expect(within(dialog()).getByText('Step 8 of 8')).toBeTruthy();
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    await user.click(within(dialog()).getByRole('button', { name: 'Back' }));
    expect(title()).toBe('Meet Spín, your AI helper');
    await user.click(within(dialog()).getByRole('button', { name: 'Next' }));
    expect(storage.setItem).not.toHaveBeenCalled();
    await user.click(within(dialog()).getByRole('button', { name: 'Finish' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(storage.setItem).toHaveBeenCalledWith('simtj.tour.v1.seen', '1');
  });

  it('Skip tour closes it and records the seen flag', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    renderTour({ storage });
    await user.click(within(dialog()).getByRole('button', { name: 'Skip tour' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(storage.values.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('Escape closes it as a skip and records the seen flag', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    renderTour({ storage });
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(storage.values.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('restarts from a trigger after it was seen, and returns focus to that trigger', async () => {
    const user = userEvent.setup();
    renderTour({ storage: memoryStorage({ [TOUR_SEEN_KEY]: '1' }) });
    const trigger = screen.getByRole('button', { name: 'start tour' });
    await user.click(trigger);
    expect(title()).toBe('Welcome to SimTJ City');
    expect(dialog().contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('GuidedTour: keyboard and focus', () => {
  it('moves with the arrow keys and announces each step change', async () => {
    const user = userEvent.setup();
    renderTour();
    const status = within(dialog()).getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
    await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Project selector');
    expect(within(dialog()).getByRole('status').textContent).toBe('Step 2 of 8: Project selector');
    await user.keyboard('{ArrowDown}');
    expect(title()).toBe('Overview');
    await user.keyboard('{ArrowLeft}');
    await user.keyboard('{ArrowUp}');
    expect(title()).toBe('Welcome to SimTJ City');
    await user.keyboard('{ArrowLeft}');
    expect(title()).toBe('Welcome to SimTJ City');
  });

  it('traps Tab inside the card and pulls focus back when it lands outside', async () => {
    const user = userEvent.setup();
    renderTour();
    await user.keyboard('{ArrowRight}');
    const d = dialog();
    expect(d.contains(document.activeElement)).toBe(true);
    const buttons = within(d).getAllByRole('button');
    const first = buttons[0];
    const last = buttons.at(-1);
    expect(first?.textContent).toBe('Skip tour');
    expect(last?.textContent).toBe('Next');
    last?.focus();
    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    act(() => {
      screen.getByRole('button', { name: 'outside', hidden: true }).focus();
    });
    expect(d.contains(document.activeElement)).toBe(true);
  });

  it('returns focus to the page main landmark when the auto-started tour closes', async () => {
    const user = userEvent.setup();
    renderTour();
    await user.click(within(dialog()).getByRole('button', { name: 'Skip tour' }));
    expect(document.activeElement).toBe(document.getElementById('main'));
  });
});

describe('GuidedTour: anchors', () => {
  it('skips a step whose anchor is missing and counts only the shown steps', async () => {
    const user = userEvent.setup();
    renderTour({ spin: false });
    expect(within(dialog()).getByText('Step 1 of 7')).toBeTruthy();
    for (let i = 0; i < 5; i += 1) await user.keyboard('{ArrowRight}');
    expect(title()).toBe('3. Compare');
    await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Language and account');
  });

  it('treats an anchor inside a hidden subtree as missing', () => {
    renderTour({ spinHidden: true });
    expect(within(dialog()).getByText('Step 1 of 7')).toBeTruthy();
  });

  it('includes the Members step when its anchor exists (admins)', async () => {
    const user = userEvent.setup();
    renderTour({ members: true });
    expect(within(dialog()).getByText('Step 1 of 9')).toBeTruthy();
    for (let i = 0; i < 6; i += 1) await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Members');
  });

  it('moves on when the current anchor unmounts mid-tour', async () => {
    const user = userEvent.setup();
    const { rerenderPage } = renderTour();
    for (let i = 0; i < 6; i += 1) await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Meet Spín, your AI helper');
    rerenderPage({ spin: false });
    await waitFor(() => {
      expect(title()).toBe('Language and account');
    });
  });

  it('features the Spín step: example prompt and a stronger spotlight ring', async () => {
    const user = userEvent.setup();
    const { baseElement } = renderTour();
    expect(baseElement.querySelector('[data-tour-spotlight]')).toBeNull();
    for (let i = 0; i < 6; i += 1) await user.keyboard('{ArrowRight}');
    const d = dialog();
    expect(within(d).getByText('Try asking:')).toBeTruthy();
    expect(
      within(d).getByText(
        'Which intersections in this scenario have traffic signals, and how long are their cycles?',
      ),
    ).toBeTruthy();
    expect(
      within(d).getByText(/Nothing is applied without your explicit approval\./u),
    ).toBeTruthy();
    expect((d.getAttribute('aria-describedby') ?? '').split(' ')).toHaveLength(2);
    expect(
      baseElement.querySelector('[data-tour-spotlight]')?.getAttribute('data-tour-spotlight'),
    ).toBe('featured');
  });

  it('writes no style attribute: the card position goes through CSS custom properties', async () => {
    const user = userEvent.setup();
    const { baseElement } = renderTour();
    await user.keyboard('{ArrowRight}');
    const overlay = baseElement.querySelector('[data-guided-tour]');
    expect(overlay?.querySelector('[style]:not([role="dialog"])')).toBeNull();
    expect(dialog().style.getPropertyValue('--tour-x')).toMatch(/^\d+px$/u);
    expect(dialog().style.getPropertyValue('--tour-y')).toMatch(/^\d+px$/u);
    expect(baseElement.querySelector('mask rect[fill="black"]')).not.toBeNull();
  });
});

describe('GuidedTour: es-MX', () => {
  it('renders the steps and controls in Spanish', async () => {
    const user = userEvent.setup();
    renderTour({ locale: 'es-MX' });
    expect(title()).toBe('Te damos la bienvenida a SimTJ City');
    expect(within(dialog()).getByText('Paso 1 de 8')).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: 'Omitir recorrido' })).toBeTruthy();
    await user.click(within(dialog()).getByRole('button', { name: 'Siguiente' }));
    expect(title()).toBe('Selector de proyecto');
    expect(within(dialog()).getByRole('status').textContent).toBe(
      'Paso 2 de 8: Selector de proyecto',
    );
    expect(within(dialog()).getByRole('button', { name: 'Atrás' })).toBeTruthy();
    for (let i = 0; i < 5; i += 1) await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Conoce a Spín, tu asistente de IA');
    expect(within(dialog()).getByText('Por ejemplo, pregúntale:')).toBeTruthy();
    await user.keyboard('{ArrowRight}');
    expect(title()).toBe('Idioma y cuenta');
    expect(within(dialog()).getByRole('button', { name: 'Terminar' })).toBeTruthy();
  });
});
