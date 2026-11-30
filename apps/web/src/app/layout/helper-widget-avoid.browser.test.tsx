// The Spín launcher keeps clear of `data-spin-avoid` elements (a fake bottom-right player bar here)
// in a real browser: no overlap, the bar's last button stays clickable, reduced motion is instant,
// and axe finds no violation.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { cdp } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHelperBridge, HelperBridgeProvider } from '../../shared/helper/helper-bridge';
import { HelperDockProvider } from '../../shared/helper/helper-dock';
import { HelperWidgetMount } from '../../shared/helper/HelperWidgetMount';
import { SPIN_AVOID_ATTRIBUTE } from '../../shared/helper';
import '../../shared/theme/theme.css';
import { createRouter, polyfillDialog, renderScreen } from '../testing';

const PROJECT = 'prj-1';

async function setReducedMotion(reduce: boolean): Promise<void> {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
  });
}

function Bar({ avoid = true }: { readonly avoid?: boolean }) {
  const attrs = avoid ? { [SPIN_AVOID_ATTRIBUTE]: '' } : {};
  return (
    <div
      {...attrs}
      data-testid="bar"
      className="absolute right-4 bottom-8 flex gap-2 rounded bg-white p-2 text-black"
    >
      <button type="button">Play</button>
      <button type="button">Full screen</button>
    </div>
  );
}

function mount(avoid = true): void {
  const s = renderScreen(
    <HelperDockProvider>
      <HelperBridgeProvider bridge={createHelperBridge()}>
        <main>
          <h1>Replay</h1>
          <Bar avoid={avoid} />
        </main>
        <HelperWidgetMount projectId={PROJECT} routeId="editor" />
      </HelperBridgeProvider>
    </HelperDockProvider>,
    { responder: createRouter({}), locale: 'en-US', role: 'simtj-scenario-admin' },
  );
  act(() => {
    s.writer.addVisibleProjects([PROJECT]);
    s.writer.setActiveProject(PROJECT);
  });
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

async function settle(): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // Only the lift transition: the logo drift animation never finishes.
  await Promise.all(
    document
      .getAnimations()
      .filter((a) => a instanceof CSSTransition)
      .map((a) => a.finished.catch(() => undefined)),
  );
}

beforeEach(polyfillDialog);
afterEach(async () => {
  cleanup();
  await setReducedMotion(false);
});

describe('Spín launcher avoids data-spin-avoid elements', () => {
  it.each([
    ['normal motion', false],
    ['reduced motion', true],
  ])('does not cover the bar and leaves its last button clickable, %s', async (_n, reduce) => {
    await setReducedMotion(reduce);
    mount();
    const launcher = screen.getByRole('button', { name: 'Spín' });
    const bar = screen.getByTestId('bar');
    const full = screen.getByRole('button', { name: 'Full screen' });
    await waitFor(() => {
      expect(launcher.parentElement?.style.transform).not.toBe('');
    });
    if (reduce) {
      expect(
        parseFloat(getComputedStyle(launcher.closest('.fixed') as Element).transitionDuration),
      ).toBe(0);
    }
    await settle();
    const l = launcher.getBoundingClientRect();
    expect(overlaps(l, bar.getBoundingClientRect())).toBe(false);
    expect(bar.getBoundingClientRect().top - l.bottom).toBeGreaterThanOrEqual(11.5);
    expect(l.top).toBeGreaterThanOrEqual(0);
    const f = full.getBoundingClientRect();
    expect(document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2)).toBe(full);
  });

  it('stays put without the attribute, and returns when the bar is removed', async () => {
    mount(false);
    const launcher = screen.getByRole('button', { name: 'Spín' });
    await settle();
    expect(launcher.parentElement?.style.transform).toBe('');
    const bar = screen.getByTestId('bar');
    bar.setAttribute(SPIN_AVOID_ATTRIBUTE, '');
    await waitFor(() => {
      expect(launcher.parentElement?.style.transform).not.toBe('');
    });
    bar.remove();
    await waitFor(() => {
      expect(launcher.parentElement?.style.transform).toBe('');
    });
  });

  it('has no axe violation while lifted', async () => {
    mount();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Spín' }).parentElement?.style.transform).not.toBe(
        '',
      );
    });
    await settle();
    const results = await axe.run(document.body, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      rules: { 'color-contrast': { enabled: true } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
