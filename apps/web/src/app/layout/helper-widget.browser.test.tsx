// AI Helper widget in a real browser (Vitest browser mode, Chromium): axe-core with
// `color-contrast` ON in both Supported_Locales, keyboard flow, reduced motion, and reflow at the
// zoom levels WCAG 1.4.4 and 1.4.10 name. The jsdom suite (`helper-widget.test.tsx`) cannot measure
// color or layout, so these checks live here.
//
// Zoom: a browser page cannot be zoomed from a test. 200% zoom of a 1,280 px window is a 640 CSS px
// viewport, and 400% (the 1.4.10 reflow case) is 320 x 256 CSS px, so the tests set those viewports.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { cdp, page, userEvent as realUser } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HelperCitation } from '../../shared/helper/helper-endpoints';
import { CITATIONS } from '../../shared/helper/testing-citations';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { createHelperBridge, HelperBridgeProvider } from '../../shared/helper/helper-bridge';
import { SpinLogo } from '../../shared/helper/SpinLogo';
import { HelperDockBody, HelperDockProvider } from '../../shared/helper/helper-dock';
import { SPIN_WIDTH_STORAGE_KEY } from '../../shared/helper/use-panel-width';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import type { Locale } from '../../shared/i18n/locale';
import { installSessionReader } from '../../shared/session/active-session';
import '../../shared/theme/theme.css';
import type { FakeResponder } from '../../shared/api/testing';
import { CORRELATION_ID, createRouter, polyfillDialog, renderScreen } from '../testing';

const PROJECT = 'prj-1';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
interface Names {
  toggle: string;
  close: string;
  thinking: string;
  input: string;
  send: string;
  memorySection: RegExp;
  toolbar: string;
  chat: string;
  help: string;
  glossary: string;
  shortcuts: string;
  resize: string;
  question: string;
}
const NAMES: Record<Locale, Names> = {
  'en-US': {
    toggle: 'Spín',
    close: 'Close Spín',
    thinking: 'Spín is thinking…',
    input: 'Message to Spín',
    send: 'Send',
    memorySection: /^Memory \(/,
    toolbar: 'Spín help menu',
    chat: 'Chat with Spín',
    help: 'Help for this page',
    glossary: 'SUMO glossary questions',
    shortcuts: 'Keyboard shortcuts',
    resize: 'Resize Spín panel',
    question: 'What is a road segment?',
  },
  'es-MX': {
    toggle: 'Spín',
    close: 'Cerrar Spín',
    thinking: 'Spín está pensando…',
    input: 'Mensaje a Spín',
    send: 'Enviar',
    memorySection: /^Memoria \(/,
    toolbar: 'Menú de ayuda de Spín',
    chat: 'Chatear con Spín',
    help: 'Ayuda para esta página',
    glossary: 'Preguntas del glosario de SUMO',
    shortcuts: 'Atajos de teclado',
    resize: 'Cambiar el tamaño del panel de Spín',
    question: '¿Qué es un tramo de calle?',
  },
};
const MARKDOWN_REPLY =
  'A **road segment** is one directed piece of street.\n\n- It has *lanes*\n- It ends at an `intersection`\n\n1. Select it\n2. Edit it';
// Supporting screenshots, written under the git-ignored `.vitest/` folder. They are not evidence.
async function shot(name: string): Promise<void> {
  await page.screenshot({ path: `.vitest/spin-shots/${name}.png` });
}
// While set, the chat endpoint waits, so the thinking state can be observed.
let gate: Promise<void> | null = null;
// The citations the fake chat endpoint returns; empty unless a test sets them.
let replyCitations: readonly HelperCitation[] = [];
function gated(inner: FakeResponder): FakeResponder {
  return (call, i) => (gate ? gate.then(() => inner(call, i)) : inner(call, i));
}

beforeEach(polyfillDialog);
afterEach(async () => {
  cleanup();
  window.localStorage.removeItem(SPIN_WIDTH_STORAGE_KEY);
  replyCitations = [];
  installSessionReader(null);
  installEventBus(null);
  await page.viewport(1280, 800);
  await setReducedMotion(false);
});

async function setReducedMotion(reduce: boolean): Promise<void> {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
  });
}

function memoryPage(): Response {
  return jsonResponse(200, {
    projectId: PROJECT,
    records: [
      {
        memoryId: 'mem-1',
        kind: 'preference',
        text: 'Prefers short answers',
        createdAt: '2026-10-30T20:00:00Z',
      },
    ],
    nextCursor: null,
    contextOnly: true,
    disclosure: 'AI',
    correlationId: CORRELATION_ID,
  });
}

function mount(locale: Locale): void {
  const s = renderScreen(
    <HelperBridgeProvider bridge={createHelperBridge()}>
      <HelperDockProvider>
        <HelperDockBody>
          <main>
            <h1>SimTJ City</h1>
            <p>Map area</p>
          </main>
        </HelperDockBody>
        <HelperWidgetMount projectId={PROJECT} routeId="editor" />
      </HelperDockProvider>
    </HelperBridgeProvider>,
    {
      responder: gated(
        createRouter({
          'GET /projects/:projectId/ai/helper/memory': () => memoryPage(),
          'POST /projects/:projectId/ai/helper/chat': () =>
            jsonResponse(200, {
              sessionId: 'session-helper-test-one',
              reply: MARKDOWN_REPLY,
              citations: replyCitations,
              uiActions: [],
              disclosure: 'AI',
              correlationId: CORRELATION_ID,
            }),
        }),
      ),
      locale,
      role: 'simtj-scenario-admin',
    },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
}

async function violations(): Promise<string[]> {
  const results = await axe.run(document.body, {
    runOnly: { type: 'tag', values: WCAG_TAGS },
    rules: { 'color-contrast': { enabled: true } },
  });
  return results.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes
        .slice(0, 3)
        .map((n) => `${n.target.join(' ')} ${n.failureSummary ?? ''}`)
        .join(' | ')}`,
  );
}

describe.each(LOCALES)('Helper widget in a real browser, %s', (locale) => {
  const n = NAMES[locale];

  it('has no axe violation with color-contrast on: closed, open, memory expanded', async () => {
    const user = userEvent.setup();
    mount(locale);
    expect(await violations()).toEqual([]);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    expect(await violations()).toEqual([]);
    await user.click(screen.getByRole('button', { name: n.memorySection }));
    await screen.findByText('Prefers short answers');
    expect(await violations()).toEqual([]);
  });

  it('keeps Tab order, closes on Escape and returns focus to the toggle', async () => {
    const user = userEvent.setup();
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    await user.click(toggle);
    const input = screen.getByRole('textbox', { name: n.input });
    expect(document.activeElement).toBe(input);
    // Panel order: close, the header menu (one tab stop), memory section, conversation log,
    // message box. The launcher is not rendered while the panel is open.
    const close = screen.getByRole('button', { name: n.close });
    const memory = screen.getByRole('button', { name: n.memorySection });
    const log = screen.getByRole('log');
    const menuStop = screen.getByRole('button', { name: n.chat });
    close.focus();
    const order: Element[] = [];
    for (let i = 0; i < 4; i += 1) {
      await user.tab();
      order.push(document.activeElement as Element);
    }
    expect(order).toEqual([menuStop, memory, log, input]);
    expect(screen.queryByRole('button', { name: n.toggle })).toBeNull();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(log);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.toggle }));
  });
  it('shows no floating launcher or menu beside the open panel and returns focus on close', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    expect(screen.queryByRole('button', { name: n.toggle })).toBeNull();
    const bars = screen.getAllByRole('toolbar', { name: n.toolbar });
    expect(bars).toHaveLength(1);
    const p = panel.getBoundingClientRect();
    const bar = (bars[0] as HTMLElement).getBoundingClientRect();
    expect(bar.left).toBeGreaterThanOrEqual(p.left);
    expect(bar.right).toBeLessThanOrEqual(p.right);
    expect(bar.height).toBeLessThan(60);
    // Nothing fixed-position sits over the page to the left of the panel.
    for (const el of document.querySelectorAll<HTMLElement>('button, [role="toolbar"]')) {
      if (panel.contains(el)) continue;
      const r = el.getBoundingClientRect();
      expect(r.width === 0 || r.right <= p.left || getComputedStyle(el).position !== 'fixed').toBe(
        true,
      );
    }
    // The header items are pressed/unpressed and reachable by keyboard.
    expect(within(panel).getByRole('button', { name: n.chat }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await user.click(within(panel).getByRole('button', { name: n.shortcuts }));
    expect(within(panel).getByRole('button', { name: n.shortcuts, pressed: true })).toBeTruthy();
    expect(await violations()).toEqual([]);
    await shot(`panel-header-menu-${locale}`);
    await user.click(within(panel).getByRole('button', { name: n.close }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.toggle }));
  });

  it('shows a visible focus ring of at least 2 px on the toggle and the message box', async () => {
    const user = userEvent.setup();
    mount(locale);
    // The closed help menu is one tab stop before the launcher.
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.chat }));
    await user.tab();
    const toggle = screen.getByRole('button', { name: n.toggle });
    expect(document.activeElement).toBe(toggle);
    expect(parseFloat(getComputedStyle(toggle).outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(getComputedStyle(toggle).outlineStyle).not.toBe('none');
    await user.click(toggle);
    const input = screen.getByRole('textbox', { name: n.input });
    input.focus();
    await user.tab({ shift: true });
    await user.tab();
    expect(parseFloat(getComputedStyle(input).outlineWidth)).toBeGreaterThanOrEqual(2);
    for (const el of [
      screen.getByRole('separator', { name: n.resize }),
      screen.getByRole('button', { name: n.chat }),
    ]) {
      el.focus();
      await user.tab({ shift: true });
      await user.tab();
      expect(
        parseFloat(getComputedStyle(el).outlineWidth),
        el.outerHTML.slice(0, 60),
      ).toBeGreaterThanOrEqual(2);
      expect(getComputedStyle(el).outlineStyle).not.toBe('none');
    }
  });

  it('drops the color transition under prefers-reduced-motion', async () => {
    const user = userEvent.setup();
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    await setReducedMotion(false);
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false);
    expect(parseFloat(getComputedStyle(toggle).transitionDuration)).toBeGreaterThan(0);
    await setReducedMotion(true);
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
    await user.click(toggle);
    for (const el of [
      screen.getByRole('button', { name: n.chat }),
      screen.getByRole('button', { name: n.close }),
    ]) {
      expect(parseFloat(getComputedStyle(el).transitionDuration)).toBe(0);
    }
    const panel = screen.getByRole('dialog');
    for (const el of [panel, ...Array.from(panel.querySelectorAll('*'))]) {
      expect(getComputedStyle(el).animationName).toBe('none');
    }
  });

  it.each([
    ['200% zoom', 640, 400],
    ['400% zoom (320 CSS px reflow)', 320, 256],
  ] as const)(
    'reflows at %s without clipped controls or horizontal scroll',
    async (_label, width, height) => {
      const user = userEvent.setup();
      await page.viewport(width, height);
      mount(locale);
      await user.click(screen.getByRole('button', { name: n.toggle }));
      await user.click(screen.getByRole('button', { name: n.memorySection }));
      const panel = screen.getByRole('dialog');
      const box = panel.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(window.innerWidth);
      expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      // Every visible control can be scrolled fully into the panel (the panel and the log scroll
      // when the viewport is short) and the panel itself stays on screen.
      const controls = panel.querySelectorAll<HTMLElement>(
        'button, textarea, input, [role="log"][tabindex]',
      );
      expect(controls.length).toBeGreaterThan(3);
      for (const el of controls) {
        if (!el.checkVisibility()) continue;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        const where = el.outerHTML.slice(0, 70);
        expect(r.width, `${where} width`).toBeGreaterThan(0);
        expect(r.height, `${where} height`).toBeGreaterThan(0);
        const p = panel.getBoundingClientRect();
        expect(r.left, `${where} left`).toBeGreaterThanOrEqual(p.left - 0.5);
        expect(r.right, `${where} right`).toBeLessThanOrEqual(p.right + 0.5);
        expect(r.top, `${where} top`).toBeGreaterThanOrEqual(p.top - 0.5);
        expect(r.bottom, `${where} bottom`).toBeLessThanOrEqual(p.bottom + 0.5);
      }
      // The text-bearing controls are not truncated horizontally.
      for (const el of panel.querySelectorAll<HTMLElement>('button, label')) {
        expect(el.scrollWidth, el.textContent).toBeLessThanOrEqual(el.clientWidth + 1);
      }
      expect(await violations()).toEqual([]);
    },
  );
  it('shows the help menu on hover with no axe violation, then names and opens each item', async () => {
    const user = userEvent.setup();
    mount(locale);
    const bar = screen.getByRole('toolbar', { name: n.toolbar });
    expect(getComputedStyle(bar.parentElement as Element).opacity).toBe('0');
    // A real pointer: CSS :hover is not triggered by synthetic events.
    await realUser.hover(screen.getByRole('button', { name: n.toggle }));
    await waitFor(() => {
      expect(getComputedStyle(bar.parentElement as Element).opacity).toBe('1');
    });
    expect(await violations()).toEqual([]);
    await shot(`launcher-menu-${locale}`);
    for (const name of [n.help, n.glossary, n.shortcuts]) {
      await user.click(screen.getByRole('button', { name }));
      expect(screen.getByRole('button', { name, expanded: true })).toBeTruthy();
      expect(await violations()).toEqual([]);
    }
  });
  it('moves through the help menu with arrow keys and leaves it with Escape', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.chat }));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.help }));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.toggle }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('docks on the right at 420 px, shrinks the page, and resizes by keyboard with persistence', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    expect(panel.dataset['spinLayout']).toBe('docked');
    expect(panel.getBoundingClientRect().width).toBe(420);
    expect(panel.getBoundingClientRect().right).toBe(window.innerWidth);
    expect(panel.getBoundingClientRect().bottom).toBe(window.innerHeight);
    const main = screen.getByRole('main');
    expect(main.getBoundingClientRect().right).toBeLessThanOrEqual(
      panel.getBoundingClientRect().left,
    );
    const handle = screen.getByRole('separator', { name: n.resize });
    expect(handle.getAttribute('aria-valuenow')).toBe('420');
    expect(handle.getAttribute('aria-valuemin')).toBe('360');
    expect(handle.getAttribute('aria-valuemax')).toBe('640');
    handle.focus();
    await user.keyboard('{ArrowLeft}');
    expect(panel.getBoundingClientRect().width).toBe(436);
    await user.keyboard('{End}');
    expect(panel.getBoundingClientRect().width).toBe(640);
    await user.keyboard('{Home}');
    expect(panel.getBoundingClientRect().width).toBe(360);
    expect(main.getBoundingClientRect().right).toBeLessThanOrEqual(
      panel.getBoundingClientRect().left,
    );
    expect(window.localStorage.getItem(SPIN_WIDTH_STORAGE_KEY)).toBe('360');
    // Dragging the handle left widens the panel.
    const box = handle.getBoundingClientRect();
    await userEvent.setup().pointer([
      {
        keys: '[MouseLeft>]',
        target: handle,
        coords: { clientX: box.x + 4, clientY: box.y + 50 },
      },
      { target: handle, coords: { clientX: box.x - 96, clientY: box.y + 50 } },
      { keys: '[/MouseLeft]' },
    ]);
    expect(panel.getBoundingClientRect().width).toBe(460);
  });
  it('uses the persisted width on the next open', async () => {
    window.localStorage.setItem(SPIN_WIDTH_STORAGE_KEY, '500');
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    expect(screen.getByRole('dialog').getBoundingClientRect().width).toBe(500);
  });
  it('renders a Markdown reply, with the AI label, and has no axe violation docked', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await user.click(screen.getByRole('button', { name: n.glossary }));
    await user.click(screen.getByRole('button', { name: n.question }));
    const strong = await screen.findByText('road segment');
    expect(strong.tagName).toBe('STRONG');
    const item = strong.closest('li') as HTMLElement;
    expect(item.querySelectorAll('ul > li')).toHaveLength(2);
    expect(item.querySelectorAll('ol > li')).toHaveLength(2);
    expect(item.textContent).not.toContain('**');
    expect(within(item).getByText(locale === 'en-US' ? 'AI' : 'IA')).toBeTruthy();
    const prose = item.querySelector<HTMLElement>('[data-markdown]');
    if (!prose?.parentElement) throw new Error('markdown container missing');
    expect(prose.getBoundingClientRect().width).toBeLessThanOrEqual(
      prose.parentElement.clientWidth,
    );
    expect(await violations()).toEqual([]);
    await shot(`docked-markdown-${locale}`);
  });
  it('lists every citation type, says the demand is synthetic, and has no axe violation', async () => {
    const user = userEvent.setup();
    replyCitations = CITATIONS;
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await user.click(screen.getByRole('button', { name: n.glossary }));
    await user.click(screen.getByRole('button', { name: n.question }));
    const strong = await screen.findByText('road segment');
    const item = strong.closest('li') as HTMLElement;
    const cited = Array.from(item.querySelectorAll('ul')).at(-1);
    if (!cited) throw new Error('citation list missing');
    const labels = within(cited)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(labels).toHaveLength(CITATIONS.length);
    expect(
      labels.some((l) =>
        l.includes(locale === 'en-US' ? 'Demand (synthetic)' : 'Demanda (sintética)'),
      ),
    ).toBe(true);
    expect(labels.some((l) => l.includes('v000001'))).toBe(true);
    expect(labels.some((l) => l.includes('meanTravelTimeSeconds') && l.includes('run-1'))).toBe(
      true,
    );
    expect(await violations()).toEqual([]);
  });
  it('becomes a full-width overlay sheet under 900 px, with the menu inside and no axe violation', async () => {
    const user = userEvent.setup();
    await page.viewport(800, 700);
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    expect(panel.dataset['spinLayout']).toBe('overlay');
    const box = panel.getBoundingClientRect();
    expect([box.left, box.top, box.right, box.bottom]).toEqual([0, 0, 800, 700]);
    expect(screen.queryByRole('separator')).toBeNull();
    const bar = within(panel).getByRole('toolbar', { name: n.toolbar });
    expect(bar.getAttribute('aria-orientation')).toBe('horizontal');
    await user.click(within(panel).getByRole('button', { name: n.glossary }));
    await user.click(screen.getByRole('button', { name: n.question }));
    await screen.findByText('road segment');
    expect(await violations()).toEqual([]);
    await shot(`narrow-overlay-${locale}`);
    // Closing restores focus to the launcher, which is visible again.
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: n.toggle }));
  });
  it.each([
    ['allowed', false],
    ['reduced', true],
  ])('thinking state on and off, motion %s, no axe violation', async (_name, reduce) => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    gate = new Promise<void>((r) => {
      release = r;
    });
    try {
      await setReducedMotion(reduce);
      mount(locale);
      const toggle = screen.getByRole('button', { name: n.toggle });
      expect(toggle.querySelector('[data-state="idle"]')).toBeTruthy();
      await user.click(toggle);
      await user.click(screen.getByRole('button', { name: n.glossary }));
      await user.click(screen.getByRole('button', { name: n.question }));
      const status = (await screen.findByText(n.thinking)).closest('[role="status"]');
      if (!status) throw new Error('thinking status missing');
      expect(status.textContent).toContain(n.thinking);
      // The launcher is hidden while the panel is open; the in-panel logo shows the state.
      expect(
        document.querySelectorAll('[data-testid="spin-logo"][data-state="thinking"]').length,
      ).toBe(1);
      const glow = status.querySelector('.spin-glow-pulse');
      const ring = status.querySelector('.spin-ring');
      if (!glow || !ring) throw new Error('thinking logo parts missing');
      // The overlay glow is centered on the image center, where the star is.
      const logo = glow.closest('[data-testid="spin-logo"]')?.querySelector('img');
      if (!logo) throw new Error('logo image missing');
      const c = (r: DOMRect): [number, number] => [r.left + r.width / 2, r.top + r.height / 2];
      const [gx, gy] = c(ring.getBoundingClientRect());
      const [ix, iy] = c(logo.getBoundingClientRect());
      expect(Math.abs(gx - ix)).toBeLessThan(0.75);
      expect(Math.abs(gy - iy)).toBeLessThan(0.75);
      if (reduce) {
        expect(getComputedStyle(glow).animationName).toBe('none');
        expect(getComputedStyle(ring).animationName).toBe('none');
        expect(getComputedStyle(ring).opacity).toBe('0');
        expect(getComputedStyle(glow).opacity).toBe('1');
      } else {
        expect(getComputedStyle(glow).animationName).toBe('spin-heartbeat-glow');
        expect(parseFloat(getComputedStyle(glow).animationDuration)).toBeCloseTo(1.2, 5);
        expect(getComputedStyle(ring).animationName).toBe('spin-ring');
      }
      expect(await violations()).toEqual([]);
      if (!reduce) await shot(`thinking-${locale}`);
    } finally {
      release();
      gate = null;
    }
    await screen.findByText('road segment');
    expect(screen.queryByText(n.thinking)).toBeNull();
    expect(document.querySelector('[data-state="thinking"]')).toBeNull();
  });
  it('draws the launcher on the navy token color', () => {
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    expect(getComputedStyle(toggle).backgroundColor).toBe('rgb(11, 20, 55)');
  });
});

describe('SpinLogo renders', () => {
  it.each([20, 40, 96])('draws at %i px and is captured for review', async (size) => {
    const { container } = renderScreen(
      <div style={{ padding: 16, background: '#ffffff', display: 'inline-block' }}>
        <SpinLogo size={size} label="Spín" />
      </div>,
      { responder: createRouter({}) },
    );
    const svg = container.querySelector<HTMLElement>('[data-testid="spin-logo"]');
    if (!svg) throw new Error('logo missing');
    const img = svg.querySelector('img');
    if (!img) throw new Error('logo image missing');
    await waitFor(() => {
      expect(img.complete && img.naturalWidth > 0).toBe(true);
    });
    expect(svg.getBoundingClientRect().width).toBe(size);
    await page.screenshot({
      path: `.vitest/spin-shots/logo-${String(size)}.png`,
      element: svg,
    } as Parameters<typeof page.screenshot>[0]);
  });
});
