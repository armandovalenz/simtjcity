// Pedestrian toggle, label and session tests (task 42.5; Requirements 23.9 to 23.12, 23.16, 23.19).
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as announceModule from '../../../shared/a11y/announce';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { parseRoads } from '../session/roads';
import { PedestrianAutoOffNotice, PedestrianLabel } from './PedestrianLabel';
import { PedestrianToggle } from './PedestrianToggle';
import { usePedestrianSession } from './use-pedestrian-session';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});
const withLocale =
  (locale: Locale) =>
  ({ children }: { children: React.ReactNode }) => (
    <I18nProvider environment={env(locale)}>{children}</I18nProvider>
  );

const roads = parseRoads({
  features: [
    {
      id: 'e1',
      properties: { kind: 'edge' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.02, 32.52],
          [-117.02, 32.5245],
        ],
      },
    },
  ],
});

describe('Pedestrian_Toggle (23.10, 23.11, 23.16)', () => {
  it('is a pressed-state button, announces once per user toggle, and calls onChange', () => {
    const spy = vi.spyOn(announceModule, 'announce');
    const onChange = vi.fn();
    render(<PedestrianToggle on={false} available onChange={onChange} />, {
      wrapper: withLocale('en-US'),
    });
    const button = screen.getByRole('button', { name: 'Ambient pedestrians (decorative)' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe('Ambient pedestrians on, decorative and not simulated.');
  });

  it('announces the off message when it turns off', () => {
    const spy = vi.spyOn(announceModule, 'announce');
    render(<PedestrianToggle on available onChange={vi.fn()} />, { wrapper: withLocale('en-US') });
    fireEvent.click(screen.getByRole('button'));
    expect(spy.mock.calls[0]?.[0]).toBe('Ambient pedestrians off.');
  });

  it('is disabled with the unavailable text when no figure fits, in both locales', () => {
    render(<PedestrianToggle on={false} available={false} onChange={vi.fn()} />, {
      wrapper: withLocale('en-US'),
    });
    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true);
    expect(screen.getByText('Ambient pedestrians are not available for this run.')).toBeTruthy();
    cleanup();
    render(<PedestrianToggle on={false} available={false} onChange={vi.fn()} />, {
      wrapper: withLocale('es-MX'),
    });
    expect(screen.getByRole('button', { name: 'Peatones ambientales (decorativos)' })).toBeTruthy();
  });
});

describe('Pedestrian_Label (23.9, 23.19)', () => {
  it('shows the exact label text in both locales', () => {
    render(<PedestrianLabel />, { wrapper: withLocale('en-US') });
    expect(screen.getByText('Ambient pedestrians and pets, not simulated')).toBeTruthy();
    cleanup();
    render(<PedestrianLabel />, { wrapper: withLocale('es-MX') });
    expect(screen.getByText('Peatones y mascotas ambientales, no simulados')).toBeTruthy();
  });

  it('shows the auto-off notice text', () => {
    render(<PedestrianAutoOffNotice />, { wrapper: withLocale('en-US') });
    expect(
      screen.getByText('Ambient pedestrians turned off to keep playback smooth.'),
    ).toBeTruthy();
  });
});

describe('usePedestrianSession (23.10, 23.11, 23.20)', () => {
  it('a fresh session is off and unavailable without roads', () => {
    const { result } = renderHook(() => usePedestrianSession('run-local-42-d6864ce0', null));
    expect(result.current).toMatchObject({ on: false, available: false, plan: null });
  });
  it('a fresh session starts on when roads give at least one figure, and keeps the user choice', () => {
    const { result } = renderHook(() => usePedestrianSession('run-local-42-d6864ce0', roads));
    expect(result.current.available).toBe(true);
    expect(result.current.plan?.count).toBeGreaterThan(0);
    expect(result.current.on).toBe(true);
    act(() => {
      result.current.setOn(false);
    });
    expect(result.current.on).toBe(false);
    act(() => {
      result.current.setOn(true);
    });
    expect(result.current.on).toBe(true);
  });
  it('turns on by itself once the roads arrive', () => {
    const { result, rerender } = renderHook(
      ({ r }: { r: typeof roads | null }) => usePedestrianSession('run-local-42-d6864ce0', r),
      { initialProps: { r: null as typeof roads | null } },
    );
    expect(result.current.on).toBe(false);
    rerender({ r: roads });
    expect(result.current.on).toBe(true);
  });
  it('after the fallback turns it off it stays off until the user toggles again, with no storage write', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => usePedestrianSession('run-local-42-d6864ce0', roads));
    act(() => {
      result.current.setOn(true);
    });
    act(() => {
      result.current.autoOff();
    });
    expect(result.current.on).toBe(false);
    expect(result.current.autoOffShown).toBe(true);
    act(() => {
      result.current.setOn(true);
    });
    expect(result.current.on).toBe(true);
    expect(result.current.autoOffShown).toBe(false);
    expect(set).not.toHaveBeenCalled();
  });

  it('gives the same plan for the same run and roads, and another for another run', () => {
    const a = renderHook(() => usePedestrianSession('run-local-42-d6864ce0', roads));
    const b = renderHook(() => usePedestrianSession('run-local-42-d6864ce0', roads));
    const c = renderHook(() => usePedestrianSession('run-local-43-aaaaaaaa', roads));
    expect(a.result.current.plan).toEqual(b.result.current.plan);
    expect(a.result.current.plan?.seed).not.toBe(c.result.current.plan?.seed);
  });
});
