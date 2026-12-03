// Tooltip and IconButton: hover and focus open it, Escape closes it, ARIA wiring, top-layer host,
// and side placement (left/right, flips, viewport clamping).
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IconButton } from './IconButton';
import { TOOLTIP_DELAY_MS, Tooltip, tooltipContainer } from './Tooltip';
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('IconButton', () => {
  it('names the button with the tooltip text and keeps the icon decorative', () => {
    render(<IconButton icon="trash-2" label="Delete" />);
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button.getAttribute('aria-label')).toBe('Delete');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
describe('Tooltip', () => {
  it('opens on hover after the delay and closes on mouse leave', () => {
    render(<IconButton icon="play" label="Play" />);
    const button = screen.getByRole('button', { name: 'Play' });
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS);
    });
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toBe('Play');
    expect(button.getAttribute('aria-describedby')).toBe(tip.id);
    fireEvent.mouseLeave(button.parentElement as HTMLElement);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });
  it('shows at once under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query }));
    render(<IconButton icon="play" label="Play" />);
    fireEvent.mouseEnter(screen.getByRole('button').parentElement as HTMLElement);
    expect(screen.getByRole('tooltip')).toBeTruthy();
  });
  it('opens on keyboard focus, closes on Escape and on blur', () => {
    render(<IconButton icon="pause" label="Pause" />);
    const button = screen.getByRole('button', { name: 'Pause' });
    act(() => {
      button.focus();
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Pause');
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => {
      button.blur();
      button.focus();
    });
    expect(screen.getByRole('tooltip')).toBeTruthy();
    act(() => {
      button.blur();
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
  it('works with a text trigger and keeps an existing aria-describedby', () => {
    render(
      <Tooltip label="Opens the list">
        <a href="/x" aria-describedby="hint">
          Projects
        </a>
      </Tooltip>,
    );
    const link = screen.getByRole('link', { name: 'Projects' });
    act(() => {
      link.focus();
    });
    expect(link.getAttribute('aria-describedby')?.split(' ')[0]).toBe('hint');
    expect(link.getAttribute('aria-describedby')).toContain(screen.getByRole('tooltip').id);
  });
  it('renders inside the nearest open dialog instead of the body', () => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    const host = document.createElement('div');
    dialog.append(host);
    expect(tooltipContainer(host)).toBe(dialog);
    const { unmount } = render(<IconButton icon="x" label="Close" />, { container: host });
    act(() => {
      screen.getByRole('button', { name: 'Close' }).focus();
    });
    expect(dialog.contains(screen.getByRole('tooltip'))).toBe(true);
    unmount();
    dialog.remove();
  });
  it('falls back to the body outside dialogs and fullscreen', () => {
    const div = document.createElement('div');
    document.body.append(div);
    expect(tooltipContainer(div)).toBe(document.body);
    div.remove();
  });
  it('keeps keyboard users working with real user-event focus', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    render(<IconButton icon="plus" label="Add" />);
    await user.tab();
    expect(screen.getByRole('tooltip').textContent).toBe('Add');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

// jsdom has no layout: stub the trigger wrapper and bubble rects and the viewport size.
const VIEWPORT = { width: 1000, height: 600 };
const BUBBLE = { width: 80, height: 24 };
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}
function openAt(
  side: 'left' | 'right',
  trigger: { left: number; top: number; width?: number; height?: number },
): HTMLElement {
  vi.stubGlobal('innerWidth', VIEWPORT.width);
  vi.stubGlobal('innerHeight', VIEWPORT.height);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.getAttribute('role') === 'tooltip'
      ? rect(0, 0, BUBBLE.width, BUBBLE.height)
      : rect(trigger.left, trigger.top, trigger.width ?? 36, trigger.height ?? 36);
  });
  render(<IconButton icon="plus" label="Add" side={side} />);
  act(() => {
    screen.getByRole('button', { name: 'Add' }).focus();
  });
  return screen.getByRole('tooltip');
}
describe('Tooltip side placement', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('places right of the trigger, centred vertically', () => {
    const tip = openAt('right', { left: 100, top: 200 });
    // left = 136 + 8; top = 200 + 18 - 12.
    expect(tip.style.left).toBe('144px');
    expect(tip.style.top).toBe('206px');
  });
  it('places left of the trigger, centred vertically', () => {
    const tip = openAt('left', { left: 500, top: 200 });
    // left = 500 - 8 - 80.
    expect(tip.style.left).toBe('412px');
    expect(tip.style.top).toBe('206px');
  });
  it('flips right to left near the right viewport edge', () => {
    const tip = openAt('right', { left: 920, top: 200 });
    // Right would end at 956 + 8 + 80 + 8 > 1000, so left = 920 - 8 - 80.
    expect(tip.style.left).toBe('832px');
    expect(tip.style.top).toBe('206px');
  });
  it('clamps vertically into the viewport and stays beside the trigger', () => {
    const top = openAt('right', { left: 100, top: 0, height: 10 });
    expect(top.style.left).toBe('144px');
    expect(top.style.top).toBe('8px');
  });
  it('clamps to the bottom edge of the viewport', () => {
    const tip = openAt('left', { left: 500, top: 590, height: 10 });
    // 600 - 24 - 8.
    expect(tip.style.top).toBe('568px');
    expect(tip.style.left).toBe('412px');
  });
  it('falls back to below the trigger when neither horizontal side fits', () => {
    const tip = openAt('right', { left: 40, top: 200, width: 900 });
    // Right ends past 1000 and left starts before 8, so below: top = 236 + 8.
    expect(tip.style.top).toBe('244px');
  });
});
describe('Tooltip suppressed', () => {
  function MenuButton({ expanded }: { readonly expanded: boolean }) {
    return (
      <Tooltip label="Account menu" suppressed={expanded}>
        <button type="button" aria-expanded={expanded}>
          {'AE'}
        </button>
      </Tooltip>
    );
  }
  it('closes and stays closed while suppressed, and opens again after', () => {
    const { rerender } = render(<MenuButton expanded={false} />);
    const button = screen.getByRole('button');
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS);
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Account menu');
    rerender(<MenuButton expanded />);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
    act(() => {
      button.focus();
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    rerender(<MenuButton expanded={false} />);
    act(() => {
      button.blur();
      button.focus();
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Account menu');
  });
});
