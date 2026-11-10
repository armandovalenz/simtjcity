import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  I18nProvider,
  SHIPPED_CATALOGS,
  translate,
  useLocale,
  useT,
  type LocaleEnvironment,
} from './i18n';
import { LOCALE_STORAGE_KEY } from './locale';

afterEach(cleanup);

function environment(saved: string | null): LocaleEnvironment {
  return {
    storage: {
      getItem: (key) => (key === LOCALE_STORAGE_KEY ? saved : null),
      setItem: () => undefined,
    },
    languages: [],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}

describe('translate', () => {
  it('returns the key value in each locale', () => {
    expect(translate(SHIPPED_CATALOGS['en-US'], 'auth.signInButton')).toBe('Sign in with email');
    expect(translate(SHIPPED_CATALOGS['es-MX'], 'auth.signInButton')).toBe(
      'Iniciar sesión con correo electrónico',
    );
  });

  it('fills {name} placeholders', () => {
    expect(translate(SHIPPED_CATALOGS['en-US'], 'errors.reference', { correlationId: 'abc' })).toBe(
      'Reference: abc',
    );
    expect(
      translate(SHIPPED_CATALOGS['es-MX'], 'projects.deleteBody', { name: 'Zona Río' }),
    ).toContain('Zona Río');
  });

  it('returns the key for an unknown message', () => {
    // @ts-expect-error an unknown key fails typecheck
    expect(translate(SHIPPED_CATALOGS['en-US'], 'nope.key')).toBe('nope.key');
  });
});

function Probe() {
  const t = useT();
  const [locale, setLocale] = useLocale();
  return (
    <div>
      <input aria-label="draft" defaultValue="" />
      <p data-testid="text">{t('common.cancel')}</p>
      <p data-testid="locale">{locale}</p>
      <button
        onClick={() => {
          setLocale(locale === 'es-MX' ? 'en-US' : 'es-MX');
        }}
      >
        switch
      </button>
    </div>
  );
}

describe('I18nProvider', () => {
  it('re-renders translated text without remounting a stateful sibling', async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider environment={environment('es-MX')}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('text').textContent).toBe('Cancelar');
    const input = screen.getByLabelText('draft');
    await user.type(input, 'unsaved');
    await user.click(screen.getByRole('button', { name: 'switch' }));
    expect(screen.getByTestId('text').textContent).toBe('Cancel');
    expect(screen.getByTestId('locale').textContent).toBe('en-US');
    expect(screen.getByLabelText('draft')).toBe(input);
    expect((input as HTMLInputElement).value).toBe('unsaved');
  });
});
