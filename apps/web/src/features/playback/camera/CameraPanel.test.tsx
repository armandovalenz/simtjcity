// Camera_Panel icons and tooltips: every icon-only button carries a tooltip equal to its action
// name, in both languages, and drives the controller.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { CameraController } from './camera-controller';
import { CameraPanel } from './CameraPanel';

afterEach(cleanup);

function stubController(perform = vi.fn()): CameraController {
  return {
    subscribe: () => () => undefined,
    version: () => 0,
    state: () => ({ mode: 'free', resumeVehicleId: null }),
    hasVisibleVehicle: () => false,
    perform,
  } as unknown as CameraController;
}

function mount(locale: Locale, controller: CameraController): void {
  render(
    <I18nProvider
      environment={{
        storage: null,
        languages: [locale],
        document: { documentElement: document.documentElement },
      }}
    >
      <CameraPanel
        controller={controller}
        motion={{ system: false, user: false, effective: false, setUser: () => undefined }}
      />
    </I18nProvider>,
  );
}

const EXPECTED: Readonly<Record<Locale, readonly string[]>> = {
  'en-US': [
    'Pan up',
    'Pan left',
    'Pan down',
    'Pan right',
    'Rotate left',
    'Rotate right',
    'Tilt up',
    'Tilt down',
    'Zoom in',
    'Zoom out',
    'Reset view',
  ],
  'es-MX': [],
};

describe('CameraPanel icon buttons', () => {
  it('draws every operation with a shared icon and shows its name as a tooltip (en-US)', () => {
    const controller = stubController();
    mount('en-US', controller);
    for (const name of EXPECTED['en-US']) {
      const button = screen.getByRole('button', { name });
      expect(button.querySelector('svg[data-icon]')).not.toBeNull();
      act(() => {
        button.focus();
      });
      expect(screen.getByRole('tooltip').textContent).toBe(name);
      act(() => {
        button.blur();
      });
    }
  });
  it('keeps the tooltip equal to the accessible name in es-MX, and clicking performs the operation', () => {
    const perform = vi.fn();
    mount('es-MX', stubController(perform));
    const buttons = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-label'));
    expect(buttons).toHaveLength(11);
    for (const button of buttons) {
      const name = button.getAttribute('aria-label') ?? '';
      expect(name).not.toBe('');
      act(() => {
        button.focus();
      });
      expect(screen.getByRole('tooltip').textContent).toBe(name);
      act(() => {
        button.blur();
      });
    }
    fireEvent.click(buttons[0] as HTMLElement);
    expect(perform).toHaveBeenCalledTimes(1);
  });
});
