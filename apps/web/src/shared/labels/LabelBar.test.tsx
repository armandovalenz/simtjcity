// Label_Bar locale test (Requirements 9.5, 9.7, 15.15, 15.16).
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { LabelBarView } from './LabelBar';

const APPROVED: Readonly<Record<Locale, readonly string[]>> = {
  'en-US': ['SYNTHETIC DEMAND', 'PRECOMPUTED', 'SIMULATED', 'LIVE'],
  'es-MX': ['DEMANDA SINTÉTICA', 'PRECALCULADO', 'SIMULADO', 'EN VIVO'],
};
const REPLAY_LABEL: Readonly<Record<Locale, string>> = { 'en-US': 'REPLAY', 'es-MX': 'REPETICIÓN' };

function env(locale: Locale): LocaleEnvironment {
  return {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}

describe.each(['en-US', 'es-MX'] as const)('LabelBar in %s', (locale) => {
  it('renders every approved label literal and no button', () => {
    render(
      <I18nProvider environment={env(locale)}>
        <LabelBarView
          inputs={{
            authenticated: true,
            fallbackMode: 'precomputed',
            simulatedClaims: ['playback'],
            dataMode: { playback: null, realtime: 'LIVE' },
          }}
        />
      </I18nProvider>,
    );
    const region = screen.getByRole('region');
    expect(region.getAttribute('aria-label')).not.toBe('');
    for (const literal of APPROVED[locale]) {
      expect(within(region).getByText(literal)).toBeTruthy();
    }
    expect(within(region).queryAllByRole('button')).toHaveLength(0);
  });

  it('renders the replay label', () => {
    render(
      <I18nProvider environment={env(locale)}>
        <LabelBarView
          inputs={{
            authenticated: true,
            fallbackMode: 'off',
            simulatedClaims: [],
            dataMode: { playback: 'REPLAY', realtime: null },
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByText(REPLAY_LABEL[locale])).toBeTruthy();
  });

  it('renders nothing but the empty region when signed out', () => {
    render(
      <I18nProvider environment={env(locale)}>
        <LabelBarView
          inputs={{
            authenticated: false,
            fallbackMode: 'precomputed',
            simulatedClaims: [],
            dataMode: { playback: null, realtime: null },
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole('region').textContent).toBe('');
  });
});
