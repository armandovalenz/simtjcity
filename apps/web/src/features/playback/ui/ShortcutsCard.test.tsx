import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { CAMERA_KEY_HELP_ID } from '../camera/CameraKeyHelp';
import { ShortcutsCard } from './ShortcutsCard';

afterEach(cleanup);
const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});
const mount = (locale: Locale = 'en-US'): void => {
  render(
    <I18nProvider environment={env(locale)}>
      <ShortcutsCard />
    </I18nProvider>,
  );
};

describe('ShortcutsCard', () => {
  it('is collapsed by default and lists only the four main shortcuts', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['W A S D: move', 'Q / E: rotate', '+ / -: zoom', '0: reset view']);
    const toggle = screen.getByRole('button', { name: 'Show all shortcuts' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // The full list is in the DOM as the scene description, but hidden from sight.
    const full = document.getElementById(CAMERA_KEY_HELP_ID);
    expect(full?.className).toContain('sr-only');
    expect(full?.textContent).toMatch(/Escape/);
  });
  it('expands to the full list with the ? button and collapses again', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Show all shortcuts' }));
    const toggle = screen.getByRole('button', { name: 'Hide all shortcuts' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(CAMERA_KEY_HELP_ID)?.className).not.toContain('sr-only');
    fireEvent.click(toggle);
    expect(document.getElementById(CAMERA_KEY_HELP_ID)?.className).toContain('sr-only');
  });
  it('is in es-MX too', () => {
    mount('es-MX');
    expect(screen.getByRole('heading', { name: 'Atajos' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mostrar todos los atajos' })).toBeTruthy();
  });
});
