import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ClientError } from '../api/types';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { ErrorMessage, FieldErrorText } from './ErrorMessage';

const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

function wrapper(locale: Locale) {
  const env: LocaleEnvironment = {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
  return ({ children }: { children: ReactNode }) => (
    <I18nProvider environment={env}>{children}</I18nProvider>
  );
}

const retryable: ClientError = {
  envelope: {
    code: 'SERVICE_UNAVAILABLE',
    message: 'internal detail',
    correlationId: CORRELATION_ID,
    retryable: true,
  },
  status: 503,
  source: 'server',
};

const forbidden: ClientError = {
  envelope: { code: 'FORBIDDEN', message: 'nope', correlationId: CORRELATION_ID, retryable: false },
  status: 403,
  source: 'server',
};

describe('ErrorMessage', () => {
  it('shows "Try again" for a retryable error and calls onRetry', async () => {
    const onRetry = vi.fn();
    render(<ErrorMessage error={retryable} onRetry={onRetry} />, { wrapper: wrapper('en-US') });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('The service is not available right now. Try again.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows no retry action for a non-retryable FORBIDDEN', () => {
    render(<ErrorMessage error={forbidden} onRetry={() => undefined} />, {
      wrapper: wrapper('en-US'),
    });
    expect(screen.getByText("You don't have permission to do this.")).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows "Something went wrong." and the reference for an unknown code', () => {
    const unknown: ClientError = {
      envelope: { code: 'UNKNOWN', correlationId: CORRELATION_ID, retryable: false },
      status: 500,
      source: 'gateway',
    };
    render(<ErrorMessage error={unknown} />, { wrapper: wrapper('en-US') });
    expect(screen.getByText('Something went wrong.')).toBeTruthy();
    expect(screen.getByText(`Reference: ${CORRELATION_ID}`)).toBeTruthy();
  });

  it('renders field errors next to a matching input and in a list otherwise', () => {
    const invalid: ClientError = {
      envelope: {
        code: 'VALIDATION_ERROR',
        message: 'bad',
        correlationId: CORRELATION_ID,
        retryable: false,
        fieldErrors: [
          { path: '/name', code: 'REQUIRED', message: 'server text a' },
          { path: '/other', code: 'TOO_LONG', message: 'server text b' },
        ],
      },
      status: 400,
      source: 'server',
    };
    const known = new Set(['/name']);
    render(
      <div>
        <div data-testid="name-slot">
          <FieldErrorText error={invalid} path="/name" />
        </div>
        <ErrorMessage error={invalid} knownFieldPaths={known} />
      </div>,
      { wrapper: wrapper('en-US') },
    );
    expect(screen.getByTestId('name-slot').textContent).toBe('This field is required.');
    const list = screen.getByRole('list');
    expect(list.textContent).toBe('This value is too long.');
    expect(screen.queryByText('server text a')).toBeNull();
  });

  it('renders the es-MX reference text', () => {
    render(<ErrorMessage error={forbidden} />, { wrapper: wrapper('es-MX') });
    expect(screen.getByText(`Referencia: ${CORRELATION_ID}`)).toBeTruthy();
  });
});
