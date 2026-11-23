// Tooltip and IconButton: hover and focus open it, Escape closes it, ARIA wiring, top-layer host.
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
