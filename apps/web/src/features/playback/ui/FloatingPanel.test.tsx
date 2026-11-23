import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import { FloatingPanel } from './FloatingPanel';

const env: LocaleEnvironment = {
  storage: null,
  languages: ['en-US'],
  document: { documentElement: document.documentElement },
};
const mount = (key = 'test.panel'): void => {
  render(
    <I18nProvider environment={env}>
      <FloatingPanel side="left" title="Analysis" icon="layers" storageKey={key} testId="panel">
        <button type="button">Inside</button>
      </FloatingPanel>
    </I18nProvider>,
  );
};
beforeEach(() => {
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('FloatingPanel', () => {
  it('is a labelled landmark with a keyboard-reachable toggle, open on a tall viewport', () => {
    mount();
    expect(screen.getByRole('complementary', { name: 'Analysis' })).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Analysis' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    act(() => {
      toggle.focus();
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Hide panel: Analysis');
    expect(screen.getByRole('button', { name: 'Inside' })).toBeTruthy();
  });
  it('collapses and expands, keeping the body mounted while collapsed', () => {
    mount();
    const toggle = screen.getByRole('button', { name: 'Analysis' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      toggle.blur();
      toggle.focus();
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Show panel: Analysis');
    // Hidden from sight and from the accessibility tree, still in the DOM.
    expect(screen.queryByRole('button', { name: 'Inside' })).toBeNull();
    expect(screen.getByTestId('panel').querySelector('[hidden]')).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Inside' })).toBeTruthy();
  });
  it('remembers the state for the session', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Analysis' }));
    cleanup();
    mount();
    expect(screen.getByRole('button', { name: 'Analysis' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });
  it('starts collapsed on a short viewport unless the session says otherwise', () => {
    const original = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 520, configurable: true });
    try {
      mount('test.short');
      expect(screen.getByRole('button', { name: 'Analysis' }).getAttribute('aria-expanded')).toBe(
        'false',
      );
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: original, configurable: true });
    }
  });
});
