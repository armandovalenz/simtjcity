// AI Helper widget in a real browser (Vitest browser mode, Chromium): axe-core with
// `color-contrast` ON in both Supported_Locales, keyboard flow, reduced motion, and reflow at the
// zoom levels WCAG 1.4.4 and 1.4.10 name. The jsdom suite (`helper-widget.test.tsx`) cannot measure
// color or layout, so these checks live here.
//
// Zoom: a browser page cannot be zoomed from a test. 200% zoom of a 1,280 px window is a 640 CSS px
// viewport, and 400% (the 1.4.10 reflow case) is 320 x 256 CSS px, so the tests set those viewports.
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { cdp, page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jsonResponse } from '../../shared/api/testing';
import { installEventBus } from '../../shared/events/use-bus';
import { createHelperBridge, HelperBridgeProvider } from '../../shared/helper/helper-bridge';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import type { Locale } from '../../shared/i18n/locale';
import { installSessionReader } from '../../shared/session/active-session';
import '../../shared/theme/theme.css';
import { CORRELATION_ID, createRouter, polyfillDialog, renderScreen } from '../testing';

const PROJECT = 'prj-1';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
const NAMES: Record<Locale, { toggle: string; close: string; input: string; send: string }> = {
  'en-US': {
    toggle: 'AI Helper',
    close: 'Close AI Helper',
    input: 'Message to AI Helper',
    send: 'Send',
  },
  'es-MX': {
    toggle: 'Asistente de IA',
    close: 'Cerrar asistente de IA',
    input: 'Mensaje al asistente de IA',
    send: 'Enviar',
  },
};

beforeEach(polyfillDialog);
afterEach(async () => {
  cleanup();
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
      <main>
        <h1>SimTJ City</h1>
      </main>
      <HelperWidgetMount projectId={PROJECT} />
    </HelperBridgeProvider>,
    {
      responder: createRouter({ 'GET /projects/:projectId/ai/helper/memory': () => memoryPage() }),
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
    await user.click(screen.getByRole('button', { name: /^(Memory|Memoria)/ }));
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
    // Panel order: close, conversation log, message box, memory toggle; the toggle follows the panel.
    const close = screen.getByRole('button', { name: n.close });
    const log = screen.getByRole('log');
    const memory = screen.getByRole('button', { name: /^(Memory|Memoria)/ });
    close.focus();
    const order: Element[] = [];
    for (let i = 0; i < 4; i += 1) {
      await user.tab();
      order.push(document.activeElement as Element);
    }
    expect(order).toEqual([log, input, memory, toggle]);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(memory);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('shows a visible focus ring of at least 2 px on the toggle and the message box', async () => {
    const user = userEvent.setup();
    mount(locale);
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
      screen.getByRole('button', { name: n.toggle }),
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
      await user.click(screen.getByRole('button', { name: /^(Memory|Memoria)/ }));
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
});
