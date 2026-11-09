import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { I18nProvider, useLocale, type LocaleEnvironment } from './i18n';
import { LOCALE_STORAGE_KEY, SUPPORTED_LOCALES } from './locale';

function fakeEnvironment(): {
  env: LocaleEnvironment;
  store: Map<string, string>;
  writes: string[];
  root: { lang: string };
} {
  const store = new Map<string, string>();
  const writes: string[] = [];
  const root = { lang: '' };
  const env: LocaleEnvironment = {
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        writes.push(key);
        store.set(key, value);
      },
    },
    languages: ['fr-CA'],
    document: { documentElement: root as HTMLElement },
  };
  return { env, store, writes, root };
}

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 31: Locale changes store only the Locale and set `<html lang>`
  it('Property 31: Locale changes store only the Locale and set <html lang> (Validates: Requirements 15.10)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...SUPPORTED_LOCALES), { minLength: 1, maxLength: 8 }),
        (selections) => {
          const { env, store, writes, root } = fakeEnvironment();
          const wrapper = ({ children }: { children: ReactNode }) => (
            <I18nProvider environment={env}>{children}</I18nProvider>
          );
          const { result, unmount } = renderHook(() => useLocale(), { wrapper });
          try {
            for (const selected of selections) {
              act(() => {
                result.current[1](selected);
              });
              expect(result.current[0]).toBe(selected);
              expect(store.get(LOCALE_STORAGE_KEY)).toBe(selected);
              expect(store.size).toBe(1);
              expect(root.lang).toBe(selected);
            }
            expect(new Set(writes)).toEqual(new Set([LOCALE_STORAGE_KEY]));
          } finally {
            unmount();
          }
        },
      ),
    );
  });
});
