// WorkingIndicator: stages, elapsed clock, single announcement per stage, reduced motion.
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { WorkingIndicator, formatElapsed, type WorkingIndicatorProps } from './WorkingIndicator';

const STEPS = [
  { id: 'a', label: 'Send' },
  { id: 'b', label: 'Wait' },
  { id: 'c', label: 'Build' },
];

function view(props: WorkingIndicatorProps): ReactElement {
  return (
    <I18nProvider
      environment={{ storage: null, languages: ['en-US'], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <WorkingIndicator {...props} />
    </I18nProvider>
  );
}

function mockMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string): Partial<MediaQueryList> => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  mockMotion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Feature: WorkingIndicator', () => {
  it('formats elapsed seconds as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(42)).toBe('0:42');
    expect(formatElapsed(125)).toBe('2:05');
    expect(formatElapsed(-3)).toBe('0:00');
  });

  it('marks earlier steps done, the current step in progress and later steps not started, in words', () => {
    render(view({ label: 'Waiting', steps: STEPS, currentIndex: 1 }));
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('data-state'))).toEqual([
      'done',
      'current',
      'pending',
    ]);
    expect(items[0]?.textContent).toContain('(done)');
    expect(items[1]?.textContent).toContain('(in progress)');
    expect(items[2]?.textContent).toContain('(not started)');
  });

  it('shows no percentage and no progress bar', () => {
    render(view({ label: 'Waiting', steps: STEPS, currentIndex: 1, showElapsed: true }));
    expect(document.body.textContent).not.toMatch(/%/);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('updates the elapsed time every second, outside the live region', () => {
    let now = 1_000_000;
    render(view({ label: 'Waiting', showElapsed: true, now: () => now, testId: 'w' }));
    const elapsed = screen.getByTestId('w-elapsed');
    expect(elapsed.textContent).toBe('Elapsed 0:00');
    now += 42_000;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(elapsed.textContent).toBe('Elapsed 0:42');
    expect(screen.getByRole('status').contains(elapsed)).toBe(false);
  });

  it('stops the clock once the work is no longer in progress', () => {
    let now = 0;
    const { rerender } = render(
      view({ label: 'Waiting', showElapsed: true, now: () => now, testId: 'w' }),
    );
    now = 5000;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    rerender(
      view({ label: 'Ready', tone: 'success', showElapsed: true, now: () => now, testId: 'w' }),
    );
    now = 90_000;
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('w-elapsed').textContent).toBe('Elapsed 0:05');
  });

  it('changes the live region text only when the stage changes (one announcement per stage)', () => {
    let now = 0;
    const { rerender } = render(
      view({ label: 'Waiting to start', showElapsed: true, now: () => now }),
    );
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(region.textContent);
    });
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 5; i += 1) {
      now += 1000;
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    // Five seconds pass: nothing inside the live region changed.
    expect(observer.takeRecords()).toHaveLength(0);
    rerender(view({ label: 'Preparing the road network', showElapsed: true, now: () => now }));
    expect(region.textContent).toBe('Preparing the road network');
    observer.disconnect();
    expect(seen.length).toBeLessThanOrEqual(1);
  });

  it('shows the shared heartbeat icon on the current step and animates the text', () => {
    render(view({ label: 'Working', steps: STEPS, currentIndex: 1 }));
    expect(screen.getByText('Working').className).toContain('simtj-shimmer');
    const mark = document.querySelector('[data-mark="current"]');
    expect(mark?.querySelector('[data-in-progress]')).not.toBeNull();
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
  });

  it('applies no animation class and no inline style when the user prefers reduced motion', () => {
    mockMotion(true);
    const { container } = render(view({ label: 'Working', steps: STEPS, currentIndex: 1 }));
    expect(screen.getByText('Working').className).not.toContain('simtj-shimmer');
    // The heartbeat is CSS-driven and static under reduced motion; the mark is still present.
    expect(container.querySelector('[data-mark="current"] [data-in-progress]')).not.toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
    expect(container.querySelector('style')).toBeNull();
    // The text is still there, and the current step is still marked in words.
    expect(screen.getByRole('status').textContent).toBe('Working');
    expect(screen.getAllByRole('listitem')[1]?.textContent).toContain('(in progress)');
  });

  it('does not animate a finished result', () => {
    render(view({ label: 'Network ready', tone: 'success', steps: STEPS, currentIndex: 2 }));
    expect(screen.getByText('Network ready').className).not.toContain('simtj-shimmer');
    expect(document.querySelector('[data-in-progress]')).toBeNull();
    expect(
      screen.getAllByRole('listitem').every((li) => li.getAttribute('data-state') === 'done'),
    ).toBe(true);
  });

  it('marks the step that failed, in words, not only by color', () => {
    render(view({ label: 'Failed', tone: 'failed', steps: STEPS, currentIndex: 1 }));
    const items = screen.getAllByRole('listitem');
    expect(document.querySelector('[data-in-progress]')).toBeNull();
    expect(items.map((li) => li.getAttribute('data-state'))).toEqual(['done', 'failed', 'pending']);
    expect(items[1]?.textContent).toContain('(failed)');
  });

  it('the chip variant is hidden from assistive technology and has no live region', () => {
    render(view({ label: 'Waiting…', variant: 'chip', testId: 'chip' }));
    expect(screen.getByTestId('chip').getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
