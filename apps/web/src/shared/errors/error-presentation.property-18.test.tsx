import { ERROR_CODE_TABLE, ERROR_CODES } from '@simtj/contracts';
import { render } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { ClientError } from '../api/types';
import { I18nProvider, SHIPPED_CATALOGS, translate, type LocaleEnvironment } from '../i18n/i18n';
import { SUPPORTED_LOCALES, type Locale } from '../i18n/locale';
import { ErrorMessage } from './ErrorMessage';
import { ERROR_MESSAGE_KEYS } from './error-messages';
import { presentError } from './present-error';

const uuid = fc.uuid({ version: 4 });
// Text the server might send; it must never appear in the output.
const serverText = fc.stringMatching(/^SRV-[a-z]{6,20}$/);

const envelope = fc.record({
  code: fc.constantFrom(...ERROR_CODES),
  message: serverText,
  correlationId: uuid,
});

function environment(locale: Locale): LocaleEnvironment {
  return {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}

function withLocale(locale: Locale) {
  return ({ children }: { children: ReactNode }) => (
    <I18nProvider environment={environment(locale)}>{children}</I18nProvider>
  );
}

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 18: Error presentation never shows server text and always shows the reference
  it('Property 18: Error presentation never shows server text and always shows the reference (Validates: Requirements 6.1, 6.2, 6.5, 6.6, 15.14)', () => {
    fc.assert(
      fc.property(
        envelope,
        fc.constantFrom(...SUPPORTED_LOCALES),
        fc.boolean(),
        (base, locale, unknownCode) => {
          const code: string = unknownCode ? 'NOT_A_REAL_CODE' : base.code;
          const known = !unknownCode;
          const retryable = known ? ERROR_CODE_TABLE[base.code].retryable : false;
          const error: ClientError = {
            envelope: known
              ? {
                  code: base.code,
                  message: base.message,
                  correlationId: base.correlationId,
                  retryable,
                }
              : { code: 'UNKNOWN', correlationId: base.correlationId, retryable: false },
            status: null,
            source: 'server',
          };
          // A server message is attached even to the unknown shape to prove it is never read.
          const withText = {
            ...error,
            envelope: { ...error.envelope, message: base.message },
          } as ClientError;

          const presented = presentError(withText.envelope, new Set());
          expect(presented.correlationId).toBe(base.correlationId);
          expect(presented.retry).toBe(retryable);
          expect(presented.messageKey).toBe(
            known ? ERROR_MESSAGE_KEYS[base.code] : 'errors.unknown',
          );
          expect(code === 'NOT_A_REAL_CODE' ? 'errors.unknown' : `errors.${code}`).toBe(
            presented.messageKey,
          );

          const { container, queryByRole, unmount } = render(
            <ErrorMessage error={withText} onRetry={() => undefined} />,
            { wrapper: withLocale(locale) },
          );
          try {
            const text = container.textContent;
            expect(text).not.toContain(base.message);
            const catalog = SHIPPED_CATALOGS[locale];
            expect(text).toContain(translate(catalog, presented.messageKey));
            expect(text).toContain(
              translate(catalog, 'errors.reference', { correlationId: base.correlationId }),
            );
            expect(queryByRole('alert')).not.toBeNull();
            expect(queryByRole('button') !== null).toBe(retryable);
          } finally {
            unmount();
          }
        },
      ),
    );
  });
});
