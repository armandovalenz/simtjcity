import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { selectInitialLocale, SUPPORTED_LOCALES, type Locale } from './locale';

const saved = fc.oneof(
  fc.constant(null),
  fc.constantFrom(...SUPPORTED_LOCALES),
  fc.constantFrom('es', 'es-mx', 'en', 'en-GB', 'EN-US', 'es_MX', ''),
  fc.string(),
);

const tag = fc.oneof(
  fc.constantFrom('es', 'es-ES', 'ES-mx', 'EN', 'en-GB', 'fr-CA', 'de', 'pt-BR', 'zh-Hans-CN'),
  fc.stringMatching(/^[a-zA-Z]{2,3}(-[A-Za-z0-9]{2,4}){0,2}$/),
);

function expected(savedValue: string | null, languages: readonly string[]): Locale {
  if (savedValue === 'es-MX' || savedValue === 'en-US') return savedValue;
  for (const language of languages) {
    const primary = /^[a-zA-Z]+/.exec(language)?.[0]?.toLowerCase();
    if (primary === 'es') return 'es-MX';
    if (primary === 'en') return 'en-US';
  }
  return 'es-MX';
}

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 30: The initial Locale follows the stated precedence
  it('Property 30: The initial Locale follows the stated precedence (Validates: Requirements 15.7)', () => {
    fc.assert(
      fc.property(saved, fc.array(tag, { maxLength: 6 }), (savedValue, languages) => {
        expect(selectInitialLocale(savedValue, languages)).toBe(expected(savedValue, languages));
      }),
    );
  });

  it('prefers the saved Locale, then the first es/en browser language, then es-MX', () => {
    expect(selectInitialLocale('en-US', ['es-MX'])).toBe('en-US');
    expect(selectInitialLocale('es', ['fr-CA', 'en-GB', 'es-ES'])).toBe('en-US');
    expect(selectInitialLocale(null, ['fr-CA'])).toBe('es-MX');
    expect(selectInitialLocale(null, [])).toBe('es-MX');
  });
});
