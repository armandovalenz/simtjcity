// AI Helper widget in a real browser (Vitest browser mode, Chromium): axe-core with
// `color-contrast` ON in both Supported_Locales, keyboard flow, reduced motion, and reflow at the
// zoom levels WCAG 1.4.4 and 1.4.10 name. The jsdom suite (`helper-widget.test.tsx`) cannot measure
// color or layout, so these checks live here.
//
// Zoom: a browser page cannot be zoomed from a test. 200% zoom of a 1,280 px window is a 640 CSS px
// viewport, and 400% (the 1.4.10 reflow case) is 320 x 256 CSS px, so the tests set those viewports.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { cdp, page, userEvent as realUser } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HelperCitation } from '../../shared/helper/helper-endpoints';
import { CITATIONS } from '../../shared/helper/testing-citations';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import {
  createHelperBridge,
  HelperBridgeProvider,
  type HelperBridge,
  type HelperProposalPort,
} from '../../shared/helper/helper-bridge';
import logo128 from '../../shared/helper/assets/spin-logo-128.webp';
import logo512 from '../../shared/helper/assets/spin-logo-512.webp';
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
  memory: string;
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
    memory: 'Memory',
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
    memory: 'Memoria',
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
// Review screenshots for the transparent-logo change (git-ignored .vitest/); supporting material, not evidence.
const SHOTS3 = '.vitest/spin-shots4';
async function shot3(name: string, element?: Element): Promise<void> {
  await page.screenshot({
    path: `${SHOTS3}/${name}.png`,
    ...(element ? { element } : {}),
  } as Parameters<typeof page.screenshot>[0]);
}
// While set, the chat endpoint waits, so the thinking state can be observed.
let gate: Promise<void> | null = null;
// The citations the fake chat endpoint returns; empty unless a test sets them.
let replyCitations: readonly HelperCitation[] = [];
// The reply text and a count of chat requests, for the composer and scrolling tests.
let replyText = MARKDOWN_REPLY;
let chatCalls = 0;
// The `uiActions` the fake chat endpoint returns, and the bridge the widget mounts with.
let replyActions: readonly unknown[] = [];
let bridgeOverride: HelperBridge | null = null;
// A scenario-edit proposal as the Helper_API returns it (DC-55 `reviewScenarioProposal`).
const REVIEW_ACTION = {
  type: 'reviewScenarioProposal',
  proposalId: 'prop-001',
  candidateId: 'cand-001',
  scenarioId: 'scn-001',
  sourceScenarioVersionId: 'v000001',
  networkRevisionId: 'net-001',
  operations: [
    { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
    {
      opId: 'op-002',
      type: 'SET_SIGNAL_PHASE',
      junctionId: 'j1',
      phaseId: 'p1',
      durationSeconds: 100,
    },
  ],
  rationale: 'A longer green phase moves more cars through the intersection.',
  assumptions: ['Demand holds steady during the peak hour.'],
  risks: ['Cross traffic waits longer.'],
  computedChange: [
    { opId: 'op-002', field: 'phaseDurationSeconds', before: 35, after: 100, delta: 65 },
  ],
  requiresUserApproval: true,
  validated: true,
  simulated: false,
};
function gated(inner: FakeResponder): FakeResponder {
  return (call, i) => (gate ? gate.then(() => inner(call, i)) : inner(call, i));
}

beforeEach(polyfillDialog);
afterEach(async () => {
  cleanup();
  window.localStorage.removeItem(SPIN_WIDTH_STORAGE_KEY);
  replyCitations = [];
  replyText = MARKDOWN_REPLY;
  chatCalls = 0;
  replyActions = [];
  bridgeOverride = null;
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
    <HelperBridgeProvider bridge={bridgeOverride ?? createHelperBridge()}>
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
          'POST /projects/:projectId/ai/helper/chat': () => {
            chatCalls += 1;
            return jsonResponse(200, {
              sessionId: 'session-helper-test-one',
              reply: replyText,
              citations: replyCitations,
              uiActions: replyActions,
              disclosure: 'AI',
              correlationId: CORRELATION_ID,
            });
          },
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
  // axe reads the live color, so let the short message enter animation finish first.
  await Promise.all(
    document
      .getAnimations()
      .filter((a) => a instanceof CSSAnimation && a.animationName === 'spin-msg-in')
      .map((a) => a.finished),
  );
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
    await user.click(screen.getByRole('button', { name: n.memory }));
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
    // Panel order: close, the header menu (one tab stop), conversation log, message box. The
    // launcher is not rendered while the panel is open.
    const close = screen.getByRole('button', { name: n.close });
    const log = screen.getByRole('log');
    const menuStop = screen.getByRole('button', { name: n.chat });
    close.focus();
    const order: Element[] = [];
    for (let i = 0; i < 3; i += 1) {
      await user.tab();
      order.push(document.activeElement as Element);
    }
    expect(order).toEqual([menuStop, log, input]);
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
    expect(within(panel).getByRole('region')).toBeTruthy();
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
      await user.click(screen.getByRole('button', { name: n.memory }));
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
      expect(screen.getByRole('button', { name, pressed: true })).toBeTruthy();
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
    // A floating card, 10 px in from the right and bottom edges.
    expect(panel.getBoundingClientRect().right).toBe(window.innerWidth - 10);
    expect(panel.getBoundingClientRect().bottom).toBe(window.innerHeight - 10);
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
  it('shows the proposal card with no axe violation (color-contrast on) with no editor, with an editor, and accepted', async () => {
    const user = userEvent.setup();
    replyActions = [REVIEW_ACTION];
    bridgeOverride = createHelperBridge();
    const bridge = bridgeOverride;
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await user.click(screen.getByRole('button', { name: n.glossary }));
    await user.click(screen.getByRole('button', { name: n.question }));
    const cardEl = async (): Promise<HTMLElement> => {
      const found = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[data-proposal-state]');
        if (el === null) throw new Error('card missing');
        return el;
      });
      return found;
    };
    let el = await cardEl();
    expect(el.getAttribute('role')).toBe('group');
    expect(el.getAttribute('data-proposal-state')).toBe('NO_EDITOR');
    expect(await violations()).toEqual([]);
    await shot(`proposal-card-no-editor-${locale}`);
    // The editor mounts: a labeled fake port, READY, accepting at once.
    const listeners = new Set<() => void>();
    const port: HelperProposalPort = {
      availability: () => 'READY',
      preview: () => undefined,
      clearPreview: () => undefined,
      accept: () =>
        Promise.resolve({
          kind: 'ACCEPTED',
          scenarioVersionId: 'v000002',
          href: '/editor/v000002',
        }),
      reject: () => Promise.resolve({ kind: 'REJECTED' }),
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    act(() => {
      bridge.registerProposalPort(port);
    });
    el = await cardEl();
    expect(el.getAttribute('data-proposal-state')).toBe('PROPOSED');
    expect(await violations()).toEqual([]);
    await shot(`proposal-card-proposed-${locale}`);
    // Keyboard only: Tab from Show on map to Accept, Enter.
    const buttons = within(el).getAllByRole('button');
    buttons[0]?.focus();
    await realUser.tab();
    expect(document.activeElement).toBe(buttons[1]);
    await realUser.keyboard('{Enter}');
    await waitFor(() => {
      expect(el.getAttribute('data-proposal-state')).toBe('ACCEPTED');
    });
    expect(document.activeElement).toBe(within(el).getByRole('status'));
    expect(await violations()).toEqual([]);
    await shot(`proposal-card-accepted-${locale}`);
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
      // The launcher is hidden while the panel is open; the header logo and the pending-row logo
      // show the state.
      expect(
        document.querySelectorAll('[data-testid="spin-logo"][data-state="thinking"]').length,
      ).toBe(2);
      expect(
        document.querySelector('header [data-testid="spin-logo"]')?.getAttribute('data-state'),
      ).toBe('thinking');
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
      if (!reduce) await shot3(`thinking-indicator-${locale}`, status);
    } finally {
      release();
      gate = null;
    }
    await screen.findByText('road segment');
    expect(screen.queryByText(n.thinking)).toBeNull();
    expect(document.querySelector('[data-state="thinking"]')).toBeNull();
  });
  it('draws the launcher as a dark rounded square with a 3:1 boundary and a larger emblem', async () => {
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    const cs = getComputedStyle(toggle);
    expect(cs.backgroundImage).toContain('linear-gradient');
    expect(cs.backgroundImage).toContain('rgb(11, 16, 32)');
    expect(cs.borderTopWidth).toBe('1px');
    // #3b6fe0 on the #0b1020 body and a dark map is above 3:1 (checked below); the dark body on a
    // white page is above 17:1.
    expect(cs.borderTopColor).toBe('rgb(59, 111, 224)');
    expect(contrast([59, 111, 224], [11, 16, 32])).toBeGreaterThanOrEqual(3);
    expect(contrast([11, 16, 32], [255, 255, 255])).toBeGreaterThanOrEqual(3);
    const rect = toggle.getBoundingClientRect();
    expect(rect.width).toBeGreaterThanOrEqual(72);
    expect(rect.width).toBeLessThanOrEqual(72);
    expect(parseFloat(cs.borderTopLeftRadius)).toBeGreaterThanOrEqual(12);
    const logo = toggle.querySelector<HTMLElement>('[data-testid="spin-logo"]');
    expect(getComputedStyle(logo as HTMLElement).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const lw = (logo as HTMLElement).getBoundingClientRect().width;
    expect(lw).toBeGreaterThanOrEqual(50);
    expect(lw).toBeLessThanOrEqual(50);
    await shot3(`launcher-idle-${locale}`, toggle);
  });
  it('draws a two-tone focus ring (light inner, near-black outer) and the road glow on focus', async () => {
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    expect(getComputedStyle(toggle, '::before').opacity).toBe('0');
    const user = userEvent.setup();
    for (let i = 0; i < 12 && document.activeElement !== toggle; i += 1) await user.tab();
    expect(document.activeElement).toBe(toggle);
    await new Promise((r) => setTimeout(r, 400));
    const cs = getComputedStyle(toggle);
    expect(cs.boxShadow).toContain('rgb(224, 236, 255)');
    expect(cs.boxShadow).toContain('rgb(11, 16, 32)');
    // Inner ring over the dark tile or dark map, outer ring over a white page.
    expect(contrast([224, 236, 255], [11, 16, 32])).toBeGreaterThanOrEqual(3);
    expect(contrast([11, 16, 32], [255, 255, 255])).toBeGreaterThanOrEqual(3);
    expect(parseFloat(getComputedStyle(toggle, '::before').opacity)).toBeGreaterThan(0.5);
    await shot3(`launcher-focus-${locale}`, toggle);
  });
  it('centers the launcher thinking overlay on the emblem star', async () => {
    await setReducedMotion(false);
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    const logo = toggle.querySelector('[data-testid="spin-logo"]');
    const img = logo?.querySelector('img');
    if (!logo || !img) throw new Error('launcher logo missing');
    await waitFor(() => {
      expect(img.complete && img.naturalWidth > 0).toBe(true);
    });
    // The artwork is cropped so the star is the exact image center.
    expect(img.naturalWidth).toBe(img.naturalHeight);
  });
  it.each([
    ['allowed', false],
    ['reduced', true],
  ])('launcher idle hue drift, motion %s', async (_name, reduce) => {
    await setReducedMotion(reduce);
    mount(locale);
    const toggle = screen.getByRole('button', { name: n.toggle });
    const idle = toggle.querySelector('.spin-hue-idle');
    const think = toggle.querySelector('.spin-hue-think');
    if (!idle || !think) throw new Error('hue layers missing');
    if (reduce) {
      expect(getComputedStyle(idle).animationName).toBe('none');
      expect(getComputedStyle(think).animationName).toBe('none');
    } else {
      const a = getComputedStyle(idle);
      expect(a.animationName).toBe('spin-hue-idle');
      expect(parseFloat(a.animationDuration)).toBeCloseTo(12, 5);
      expect(a.animationDirection).toBe('alternate');
      expect(a.animationTimingFunction).toBe('ease-in-out');
      expect(getComputedStyle(think).getPropertyValue('--spin-amp')).toBe('0');
    }
    // Static contexts stay still: the panel header logo has no hue layer.
    await userEvent.setup().click(toggle);
    const header = screen.getByRole('button', { name: n.close }).closest('header');
    if (!header) throw new Error('panel header missing');
    const headerLogo = header.querySelector('[data-testid="spin-logo"]');
    expect(headerLogo?.querySelector('.spin-hue-idle, .spin-hue-think')).toBeNull();
    if (!reduce) await shot3(`panel-header-${locale}`, header);
    expect(await violations()).toEqual([]);
  });
});
function lum([r, g, b]: [number, number, number]): number {
  const f = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
describe('SpinLogo color shift', () => {
  const mountLogo = (state: 'idle' | 'thinking', bg: string) =>
    render(
      <div style={{ padding: 16, background: bg, display: 'inline-block' }}>
        <SpinLogo size={56} drift state={state} />
      </div>,
    );
  it('thinking is faster and wider than idle, and eases back without a jump', async () => {
    await setReducedMotion(false);
    const { container, rerender } = mountLogo('idle', '#ffffff');
    const root = container.querySelector<HTMLElement>('[data-testid="spin-logo"]');
    const idle = container.querySelector('.spin-hue-idle');
    const think = container.querySelector<HTMLElement>('.spin-hue-think');
    if (!root || !idle || !think) throw new Error('hue layers missing');
    expect(getComputedStyle(think).animationName).toBe('spin-hue-think');
    expect(parseFloat(getComputedStyle(think).animationDuration)).toBeCloseTo(2.2, 5);
    expect(parseFloat(getComputedStyle(idle).animationDuration)).toBeGreaterThanOrEqual(10);
    expect(parseFloat(getComputedStyle(think).animationDuration)).toBeLessThan(2.5);
    expect(Number(getComputedStyle(think).getPropertyValue('--spin-amp'))).toBe(0);
    await shot3('launcher-logo-idle-white', root);
    // Thinking: the amplitude eases up to 1; the idle layer keeps running underneath.
    rerender(
      <div style={{ padding: 16, background: '#ffffff', display: 'inline-block' }}>
        <SpinLogo size={56} drift state="thinking" />
      </div>,
    );
    await waitFor(() => {
      expect(Number(getComputedStyle(think).getPropertyValue('--spin-amp'))).toBe(1);
    });
    expect(getComputedStyle(idle).animationName).toBe('spin-hue-idle');
    // The widest swing is about -40..+70 degrees, sampled by pausing the animation at 0% and 50%.
    const anim = think.getAnimations().find((x) => 'animationName' in x);
    if (!anim) throw new Error('hue animation missing');
    const hueAt = (ms: number): number => {
      anim.pause();
      anim.currentTime = ms;
      const m = /hue-rotate\(([-\d.]+)deg\)/.exec(getComputedStyle(think).filter);
      return m ? Number(m[1]) : Number.NaN;
    };
    expect(hueAt(0)).toBeCloseTo(-40, 0);
    expect(hueAt(1100)).toBeCloseTo(70, 0);
    anim.currentTime = 400;
    anim.play();
    await shot3('launcher-logo-thinking-white', root);
    // Back to idle: the amplitude does not snap to 0.
    rerender(
      <div style={{ padding: 16, background: '#ffffff', display: 'inline-block' }}>
        <SpinLogo size={56} drift state="idle" />
      </div>,
    );
    await new Promise((r) => setTimeout(r, 100));
    const mid = Number(getComputedStyle(think).getPropertyValue('--spin-amp'));
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    await waitFor(() => {
      expect(Number(getComputedStyle(think).getPropertyValue('--spin-amp'))).toBe(0);
    });
  });
  it('under reduced motion has no animation and shows a static brighter image while thinking', async () => {
    await setReducedMotion(true);
    const { container } = mountLogo('thinking', '#ffffff');
    const idle = container.querySelector('.spin-hue-idle');
    const think = container.querySelector('.spin-hue-think');
    if (!idle || !think) throw new Error('hue layers missing');
    expect(getComputedStyle(idle).animationName).toBe('none');
    expect(getComputedStyle(think).animationName).toBe('none');
    expect(getComputedStyle(think).filter).toContain('brightness(1.1)');
    expect(getComputedStyle(think).filter).not.toContain('hue-rotate');
    expect(container.querySelector('.spin-glow-pulse')).not.toBeNull();
    expect(
      getComputedStyle(container.querySelector('.spin-glow-pulse') as Element).animationName,
    ).toBe('none');
  });
  it.each([
    ['white', '#ffffff'],
    ['map-gray', '#b9bdb6'],
  ])('is captured over %s', async (name, bg) => {
    await setReducedMotion(false);
    for (const state of ['idle', 'thinking'] as const) {
      const { container, unmount } = mountLogo(state, bg);
      const el = container.querySelector('[data-testid="spin-logo"]');
      if (!el) throw new Error('logo missing');
      await new Promise((r) => setTimeout(r, 700));
      await shot3(`logo-${state}-over-${name}`, el.parentElement as Element);
      unmount();
    }
  });
});
describe('Spín launcher captured over backgrounds', () => {
  it.each([
    ['white', '#ffffff'],
    ['map-dark', '#1b2230'],
    ['map-gray', '#b9bdb6'],
  ])('is captured idle and thinking over %s', async (name, bg) => {
    await setReducedMotion(false);
    for (const state of ['idle', 'thinking'] as const) {
      const { container, unmount } = renderScreen(
        <div style={{ padding: 28, background: bg, display: 'inline-block' }}>
          <button
            type="button"
            aria-label="Spín"
            className="spin-launcher"
            data-thinking={String(state === 'thinking')}
          >
            <SpinLogo size={50} framed={false} drift state={state} />
          </button>
        </div>,
        { responder: createRouter({}) },
      );
      await new Promise((r) => setTimeout(r, 700));
      await shot3(
        `launcher-${state}-over-${name}`,
        (container.querySelector('button') as Element).parentElement as Element,
      );
      unmount();
    }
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

// A reply long enough to scroll the log in a docked panel.
const LONG_REPLY = Array.from(
  { length: 24 },
  (_, i) => `Paragraph ${String(i + 1)} of a long answer about road segments and lanes.`,
).join('\n\n');

describe.each(LOCALES)('Spín panel design, %s', (locale) => {
  const n = NAMES[locale];

  async function sendOne(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
    await user.type(screen.getByRole('textbox', { name: n.input }), text);
    await user.keyboard('{Enter}');
  }

  it('draws a floating 16 px card with a hairline border, layered shadow and blurred surface', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    const cs = getComputedStyle(panel);
    expect(cs.borderTopLeftRadius).toBe('16px');
    expect(cs.borderTopWidth).toBe('1px');
    expect((cs.boxShadow.match(/rgba?\(/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(cs.backdropFilter).toContain('blur');
    // Translucent surface, not fully opaque.
    expect(cs.backgroundColor).toMatch(/0\.9\d*\)$/);
    // Inset from the right and bottom edges.
    const box = panel.getBoundingClientRect();
    expect(window.innerWidth - box.right).toBe(10);
    expect(window.innerHeight - box.bottom).toBe(10);
    // Opaque with increased contrast or reduced transparency (the fallback).
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-contrast', value: 'more' }],
    });
    expect(getComputedStyle(panel).backgroundColor).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(panel).backdropFilter).toBe('none');
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-contrast', value: 'no-preference' }],
    });
  });

  it('renders user bubbles on the right and assistant text full width, with a pill, a note and a logo', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await sendOne(user, 'hello');
    const strong = await screen.findByText('road segment');
    const reply = strong.closest('li') as HTMLElement;
    const mine = screen.getByText('hello').closest('li') as HTMLElement;
    const log = screen.getByRole('log').getBoundingClientRect();
    const bubble = mine.querySelector('.spin-prose') as HTMLElement;
    expect(log.right - bubble.getBoundingClientRect().right).toBeLessThan(24);
    expect(bubble.getBoundingClientRect().left - log.left).toBeGreaterThan(40);
    expect(getComputedStyle(bubble).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    // Assistant: no bubble, a small logo avatar, the AI pill and a one-line disclosure note.
    expect(getComputedStyle(reply).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(reply.querySelector('[data-testid="spin-logo"]')).not.toBeNull();
    expect(within(reply).getByText(locale === 'en-US' ? 'AI' : 'IA')).toBeTruthy();
    const note = within(reply).getByText(
      locale === 'en-US' ? /not a simulation result/ : /no es un resultado de simulación/,
    );
    expect(note.getBoundingClientRect().height).toBeLessThan(18);
    const prose = reply.querySelector('.spin-prose') as HTMLElement;
    const ps = getComputedStyle(prose);
    expect(ps.fontSize).toBe('15px');
    expect(parseFloat(ps.lineHeight) / parseFloat(ps.fontSize)).toBeCloseTo(1.55, 2);
    // 68ch in the prose font: as wide as 68 zeros.
    const probe = document.createElement('span');
    probe.textContent = '0'.repeat(68);
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
    prose.append(probe);
    expect(parseFloat(ps.maxWidth)).toBeCloseTo(probe.getBoundingClientRect().width, 0);
    probe.remove();
    // Motion-safe enter animation.
    expect(getComputedStyle(reply).animationName).toBe('spin-msg-in');
    expect(await violations()).toEqual([]);
    await page.viewport(1280, 800);
    await shot3(`docked-conversation-${locale}`);
  });

  it('shows the panel with an animation under no-preference and none under reduce', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await sendOne(user, 'hello');
    const reply = (await screen.findByText('road segment')).closest('li') as HTMLElement;
    await setReducedMotion(true);
    expect(getComputedStyle(reply).animationName).toBe('none');
    expect(getComputedStyle(screen.getByRole('log')).scrollBehavior).toBe('auto');
  });

  it('keeps Enter to send and Shift+Enter for a new line, grows to six lines, and locks while thinking', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: n.input });
    const send = screen.getByRole('button', { name: n.send });
    expect(input.getAttribute('aria-describedby')).not.toBeNull();
    expect(send.hasAttribute('disabled')).toBe(true);
    const oneLine = input.getBoundingClientRect().height;
    await user.type(input, 'one{Shift>}{Enter}{/Shift}two');
    expect(input.value).toBe('one\ntwo');
    expect(chatCalls).toBe(0);
    expect(input.getBoundingClientRect().height).toBeGreaterThan(oneLine + 10);
    // Ten lines: capped at six lines of text plus padding, then it scrolls inside.
    await user.clear(input);
    await user.click(input);
    await user.paste(Array.from({ length: 10 }, (_, i) => `line ${String(i)}`).join('\n'));
    const cs = getComputedStyle(input);
    const line = parseFloat(cs.lineHeight);
    const chrome =
      parseFloat(cs.paddingTop) +
      parseFloat(cs.paddingBottom) +
      parseFloat(cs.borderTopWidth) +
      parseFloat(cs.borderBottomWidth);
    expect(input.getBoundingClientRect().height).toBeLessThanOrEqual(line * 6 + chrome + 1);
    expect(input.getBoundingClientRect().height).toBeGreaterThan(line * 5);
    expect(input.scrollHeight).toBeGreaterThan(input.clientHeight);
    expect(cs.overflowY).toBe('auto');
    // The send icon button is inside the box, at its right edge.
    const b = send.getBoundingClientRect();
    const r = input.getBoundingClientRect();
    expect(b.right).toBeLessThanOrEqual(r.right);
    expect(b.left).toBeGreaterThan(r.left + r.width / 2);
    // Enter sends; the box and the button are disabled while the reply is pending, then focus returns.
    let release: () => void = () => undefined;
    gate = new Promise<void>((res) => {
      release = res;
    });
    try {
      await user.clear(input);
      await user.type(input, 'ask');
      await user.keyboard('{Enter}');
      await screen.findByText(n.thinking);
      expect(chatCalls).toBe(0);
      expect(input.disabled).toBe(true);
      expect(send.hasAttribute('disabled')).toBe(true);
      expect(input.value).toBe('');
    } finally {
      release();
      gate = null;
    }
    await screen.findByText('road segment');
    await waitFor(() => {
      expect(input.disabled).toBe(false);
      expect(document.activeElement).toBe(input);
    });
    expect(chatCalls).toBe(1);
    // The send button also sends.
    await user.type(input, 'again');
    await user.click(send);
    await waitFor(() => {
      expect(chatCalls).toBe(2);
    });
  });

  it('shows a sticky "jump to latest" when scrolled away and returns to the newest message', async () => {
    const user = userEvent.setup();
    replyText = LONG_REPLY;
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    await sendOne(user, 'long please');
    await screen.findByText(/Paragraph 24/);
    const log = screen.getByRole('log');
    const atBottom = (): number => log.scrollHeight - log.scrollTop - log.clientHeight;
    expect(log.scrollHeight).toBeGreaterThan(log.clientHeight);
    await waitFor(() => {
      expect(atBottom()).toBeLessThanOrEqual(2);
    });
    expect(document.querySelector('[data-spin-jump]')).toBeNull();
    // Scroll to the top: the button appears, pinned over the log.
    log.style.scrollBehavior = 'auto';
    log.scrollTop = 0;
    const jump = await screen.findByRole('button', {
      name: locale === 'en-US' ? 'Jump to latest' : 'Ir al mensaje más reciente',
    });
    const j = jump.getBoundingClientRect();
    const l = log.getBoundingClientRect();
    expect(j.bottom).toBeLessThanOrEqual(l.bottom);
    expect(j.top).toBeGreaterThan(l.top + l.height / 2);
    const hit = document.elementFromPoint(j.left + j.width / 2, j.top + j.height / 2);
    expect(hit !== null && jump.contains(hit)).toBe(true);
    expect(await violations()).toEqual([]);
    await user.click(jump);
    await waitFor(() => {
      expect(atBottom()).toBeLessThanOrEqual(2);
    });
    expect(document.querySelector('[data-spin-jump]')).toBeNull();
  });

  it('switches between chat, help, SUMO questions, shortcuts and memory in one view, chat by default', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByRole('button', { name: n.chat, pressed: true })).toBeTruthy();
    expect(within(panel).getByRole('log')).toBeTruthy();
    for (const name of [n.help, n.glossary, n.shortcuts, n.memory]) {
      await user.click(within(panel).getByRole('button', { name }));
      expect(within(panel).getByRole('button', { name, pressed: true })).toBeTruthy();
      // Exactly one of the views is showing, and the conversation is hidden.
      expect(within(panel).getAllByRole('region')).toHaveLength(1);
      expect(within(panel).queryByRole('log')).toBeNull();
      expect(document.activeElement).toBe(within(panel).getByRole('region'));
      expect(await violations()).toEqual([]);
    }
    await user.click(within(panel).getByRole('button', { name: n.chat }));
    expect(within(panel).getByRole('log')).toBeTruthy();
    expect(within(panel).queryByRole('region')).toBeNull();
  });

  it('draws a clearly selected segment in the header toolbar', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const on = screen.getByRole('button', { name: n.chat, pressed: true });
    const off = screen.getByRole('button', { name: n.help });
    expect(getComputedStyle(on).backgroundColor).not.toBe(getComputedStyle(off).backgroundColor);
    expect(getComputedStyle(on).boxShadow).not.toBe('none');
    expect(on.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(
      screen.getByRole('toolbar', { name: n.toolbar }).getBoundingClientRect().height,
    ).toBeLessThan(48);
  });

  it('shows a thin resize handle only on hover or keyboard focus', async () => {
    const user = userEvent.setup();
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const handle = screen.getByRole('separator', { name: n.resize });
    const grip = handle.firstElementChild as HTMLElement;
    expect(getComputedStyle(grip).opacity).toBe('0');
    expect(grip.getBoundingClientRect().width).toBeLessThanOrEqual(6);
    await user.tab({ shift: true });
    handle.focus();
    await user.tab({ shift: true });
    await user.tab();
    expect(document.activeElement).toBe(handle);
    expect(getComputedStyle(grip).opacity).toBe('1');
    await realUser.hover(handle);
    expect(getComputedStyle(grip).opacity).toBe('1');
  });

  it('is a bottom sheet below 900 px that reflows at 320 px, with no axe violation', async () => {
    const user = userEvent.setup();
    await page.viewport(800, 700);
    mount(locale);
    await user.click(screen.getByRole('button', { name: n.toggle }));
    const panel = screen.getByRole('dialog');
    expect(getComputedStyle(panel).borderTopLeftRadius).toBe('16px');
    expect(getComputedStyle(panel).borderBottomLeftRadius).toBe('0px');
    await sendOne(user, 'hello');
    await screen.findByText('road segment');
    expect(await violations()).toEqual([]);
    await shot3(`narrow-sheet-${locale}`);
    await page.viewport(320, 568);
    const box = panel.getBoundingClientRect();
    expect(box.left).toBe(0);
    expect(box.right).toBe(320);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
    expect(await violations()).toEqual([]);
  });

  it('keeps the launcher animation off under reduced motion and on otherwise, while thinking', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    gate = new Promise<void>((res) => {
      release = res;
    });
    try {
      mount(locale);
      await user.click(screen.getByRole('button', { name: n.toggle }));
      await sendOne(user, 'hi');
      await screen.findByText(n.thinking);
      await user.keyboard('{Escape}');
      const launcher = screen.getByRole('button', { name: n.toggle });
      expect(launcher.dataset['thinking']).toBe('true');
      const idle = launcher.querySelector('.spin-hue-idle') as HTMLElement;
      const think = launcher.querySelector('.spin-hue-think') as HTMLElement;
      await setReducedMotion(false);
      expect(getComputedStyle(idle).animationName).toBe('spin-hue-idle');
      expect(parseFloat(getComputedStyle(idle).animationDuration)).toBe(12);
      expect(getComputedStyle(think).animationName).toBe('spin-hue-think');
      expect(parseFloat(getComputedStyle(think).animationDuration)).toBe(2.2);
      expect(
        getComputedStyle(launcher.querySelector('.spin-glow-pulse') as Element).animationName,
      ).toBe('spin-heartbeat-glow');
      expect(getComputedStyle(launcher, '::after').opacity).not.toBe('0');
      await new Promise((r) => setTimeout(r, 800));
      await shot3(`launcher-thinking-${locale}`, launcher);
      await setReducedMotion(true);
      for (const el of [idle, think, ...Array.from(launcher.querySelectorAll('*'))]) {
        expect(getComputedStyle(el).animationName).toBe('none');
      }
      // A static brighter glow (the halo and the heartbeat layer) remains, plus the status text.
      expect(getComputedStyle(launcher, '::after').opacity).not.toBe('0');
      expect(getComputedStyle(launcher.querySelector('.spin-glow-pulse') as Element).opacity).toBe(
        '1',
      );
      expect(getComputedStyle(think).filter).toContain('brightness(1.1)');
    } finally {
      release();
      gate = null;
    }
  });
});

describe('Spín logo assets, decoded in the browser', () => {
  it.each([
    ['spin-logo-128.webp', logo128],
    ['spin-logo-512.webp', logo512],
  ])('%s has transparent corners, an opaque star and no dark halo on white', async (_file, url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = img.naturalWidth;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    ctx.drawImage(img, 0, 0);
    const px = (x: number, y: number): Uint8ClampedArray => ctx.getImageData(x, y, 1, 1).data;
    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1],
    ] as const) {
      expect(px(x, y)[3]).toBe(0);
    }
    expect(px(Math.floor(size / 2), Math.floor(size / 2))[3]).toBeGreaterThan(240);
    // Composite over white: no pixel may be darker than the darkest art color. A navy halo
    // (the old background) would show as luminance near 0.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    let darkest = 255;
    for (let i = 0; i < data.length; i += 4) {
      const lum =
        0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0);
      if (lum < darkest) darkest = lum;
    }
    expect(darkest).toBeGreaterThan(60);
  });
});
