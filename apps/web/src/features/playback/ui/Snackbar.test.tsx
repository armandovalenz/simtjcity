// Snackbars: four kinds with icon and text, roles, auto-dismiss, persistence of critical errors,
// optional action, pause on hover, no duplicate stacking, reduced motion.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import {
  SNACKBAR_ERROR_MS,
  SNACKBAR_MAX_VISIBLE,
  SNACKBAR_MS,
  SnackbarHost,
  snackbarDurationMs,
  useSnackbars,
  type SnackbarApi,
  type SnackbarInput,
} from './Snackbar';

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

let api: SnackbarApi;
function Harness({ reducedMotion = false }: { reducedMotion?: boolean }): ReactElement {
  api = useSnackbars();
  return <SnackbarHost api={api} reducedMotion={reducedMotion} />;
}
function mount(locale: Locale = 'en-US', reducedMotion = false): void {
  render(
    <I18nProvider environment={env(locale)}>
      <Harness reducedMotion={reducedMotion} />
    </I18nProvider>,
  );
}
const show = (input: SnackbarInput): void => {
  act(() => {
    api.show(input);
  });
};
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('snackbar kinds and roles', () => {
  it.each([
    ['info', 'status', 'Information'],
    ['success', 'status', 'Done'],
    ['warning', 'status', 'Warning'],
    ['error', 'alert', 'Error'],
  ] as const)('%s uses role %s, an icon and a type word, not color alone', (kind, role, word) => {
    mount();
    show({ kind, text: 'Something happened.' });
    const item = screen.getByRole(role);
    expect(item.getAttribute('data-kind')).toBe(kind);
    expect(item.querySelector('svg')).not.toBeNull();
    expect(item.textContent).toContain(`${word}: Something happened.`);
  });
  it('renders in es-MX', () => {
    mount('es-MX');
    show({ kind: 'warning', text: 'Aviso.' });
    expect(screen.getByRole('status').textContent).toContain('Advertencia: Aviso.');
    expect(screen.getByRole('button', { name: 'Cerrar notificación' })).toBeTruthy();
  });
  it('a silent item keeps its role but is not a second live announcement', () => {
    mount();
    show({ kind: 'info', text: 'View reset.', silent: true });
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('off');
    show({ kind: 'info', text: 'Other.' });
    expect(screen.getAllByRole('status')[1]?.getAttribute('aria-live')).toBeNull();
  });
  it('has no entrance animation class under reduced motion', () => {
    mount('en-US', true);
    show({ kind: 'info', text: 'x' });
    expect(screen.getByRole('status').className).not.toContain('simtj-snack-in');
    cleanup();
    mount('en-US', false);
    show({ kind: 'info', text: 'x' });
    expect(screen.getByRole('status').className).toContain('simtj-snack-in');
  });
});

describe('snackbar timing', () => {
  it('defines the durations: 5 s, errors 10 s, critical errors stay', () => {
    expect(SNACKBAR_MS).toBe(5000);
    expect(snackbarDurationMs({ kind: 'info', text: '' })).toBe(5000);
    expect(snackbarDurationMs({ kind: 'warning', text: '' })).toBe(5000);
    expect(snackbarDurationMs({ kind: 'error', text: '' })).toBe(SNACKBAR_ERROR_MS);
    expect(snackbarDurationMs({ kind: 'error', text: '', critical: true })).toBeNull();
  });
  it('closes an info message after 5 s and not before', () => {
    mount();
    show({ kind: 'info', text: 'Hello.' });
    advance(4999);
    expect(screen.queryByText(/Hello\./)).not.toBeNull();
    advance(1);
    expect(screen.queryByText(/Hello\./)).toBeNull();
  });
  it('closes a non-critical error after 10 s; a critical error stays until dismissed', () => {
    mount();
    show({ kind: 'error', text: 'Soft failure.' });
    show({ kind: 'error', text: 'Hard failure.', critical: true });
    advance(9999);
    expect(screen.queryByText(/Soft failure\./)).not.toBeNull();
    advance(1);
    expect(screen.queryByText(/Soft failure\./)).toBeNull();
    advance(120_000);
    expect(screen.queryByText(/Hard failure\./)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText(/Hard failure\./)).toBeNull();
  });
  it('pauses on hover and restarts the full time on leave', () => {
    mount();
    show({ kind: 'info', text: 'Hover me.' });
    const item = screen.getByRole('status');
    advance(3000);
    fireEvent.mouseEnter(item);
    advance(60_000);
    expect(screen.queryByText(/Hover me\./)).not.toBeNull();
    fireEvent.mouseLeave(item);
    advance(4999);
    expect(screen.queryByText(/Hover me\./)).not.toBeNull();
    advance(1);
    expect(screen.queryByText(/Hover me\./)).toBeNull();
  });
  it('the same message again restarts its timer instead of stacking a copy', () => {
    mount();
    show({ kind: 'info', text: 'Same.' });
    advance(4000);
    show({ kind: 'info', text: 'Same.' });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    advance(4000);
    expect(screen.queryByText(/Same\./)).not.toBeNull();
    advance(1000);
    expect(screen.queryByText(/Same\./)).toBeNull();
  });
  it('keeps at most three visible, dropping the oldest', () => {
    mount();
    for (let i = 0; i < SNACKBAR_MAX_VISIBLE + 2; i += 1)
      show({ kind: 'info', text: `Msg ${String(i)}.` });
    const items = screen.getAllByRole('status');
    expect(items).toHaveLength(SNACKBAR_MAX_VISIBLE);
    expect(items[0]?.textContent).toContain('Msg 2.');
  });
});

describe('snackbar action', () => {
  it('runs the action once and closes the message', () => {
    mount();
    const onAction = vi.fn();
    show({ kind: 'error', text: 'Could not load.', action: { label: 'Retry', onAction } });
    const alert = screen.getByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('lives in a named region so it can be found and does not sit in the tab order when empty', () => {
    mount();
    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(region.querySelectorAll('button')).toHaveLength(0);
  });
});
