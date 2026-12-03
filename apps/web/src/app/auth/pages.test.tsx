// Unit tests for the Sign_In_Page, Callback page and Signed_Out_Page (task 15.1).
// Requirements: 1.1, 1.3, 1.4, 1.6, 1.7, 1.8, 1.19, 1.20, 3.1
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installSessionReader } from '../../shared/session/active-session';
import { createRouter, CORRELATION_ID, renderScreen } from '../testing';
import { CallbackPage } from './CallbackPage';
import { SignedOutPage } from './SignedOutPage';
import { SignInPage } from './SignInPage';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

const responder = createRouter({});
const noStorage = { getItem: () => null };

afterEach(() => {
  cleanup();
  installSessionReader(null);
});

describe('SignInPage', () => {
  it('renders one native button and no input element (1.1, 1.3, 1.19)', () => {
    const { container } = renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      responder,
    });
    expect(container.querySelectorAll('input, textarea')).toHaveLength(0);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.tagName).toBe('BUTTON');
    expect(screen.getByRole('button', { name: 'Sign in with email' })).toBeTruthy();
    expect(screen.queryByText(/password|sign up|reset/i)).toBeNull();
  });

  it('activates with Enter and with Space (1.4)', async () => {
    const user = userEvent.setup();
    const screenUnderTest = renderScreen(
      <SignInPage storage={{ getItem: () => '/projects/prj-a' }} />,
      {
        userSub: null,
        path: '/sign-in',
        responder,
      },
    );
    const button = screen.getByRole('button', { name: 'Sign in with email' });
    button.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(screenUnderTest.services.auth.signIn).toHaveBeenCalledTimes(2);
    expect(screenUnderTest.services.auth.signIn).toHaveBeenCalledWith('/projects/prj-a');
  });

  it('falls back to /projects when no return target is stored', async () => {
    const user = userEvent.setup();
    const s = renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      responder,
    });
    await user.click(screen.getByRole('button'));
    expect(s.services.auth.signIn).toHaveBeenCalledWith('/projects');
  });

  it('labels the button in es-MX', () => {
    renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      locale: 'es-MX',
      responder,
    });
    expect(
      screen.getByRole('button', { name: 'Iniciar sesión con correo electrónico' }),
    ).toBeTruthy();
  });

  it.each([
    ['failed', 'Sign-in was cancelled or failed. Try again.'],
    ['accessDenied', "We couldn't sign you in."],
  ] as const)('shows the %s message with its Correlation_Id (1.6, 1.7)', (kind, text) => {
    renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      state: { failure: { kind, correlationId: CORRELATION_ID } },
      responder,
    });
    expect(screen.getByRole('alert').textContent).toContain(text);
    expect(screen.getByText(`Reference: ${CORRELATION_ID}`)).toBeTruthy();
  });

  it('shows no failure text on a plain visit', () => {
    renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      responder,
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SignInPage demo password form (dev only, ADR-016)', () => {
  const on = { demoPasswordLogin: true };
  it('renders only the email button and no input when demoPasswordLogin is false or unset', () => {
    for (const config of [{}, { demoPasswordLogin: false }]) {
      const { container, unmount } = renderScreen(<SignInPage storage={noStorage} />, {
        userSub: null,
        path: '/sign-in',
        responder,
        config,
      });
      expect(container.querySelectorAll('input, textarea')).toHaveLength(0);
      expect(container.querySelector('input[type=password]')).toBeNull();
      expect(screen.queryByRole('form')).toBeNull();
      const buttons = screen.getAllByRole('button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0]?.textContent).toBe('Sign in with email');
      expect(screen.queryByRole('button', { name: 'Sign in with email code instead' })).toBeNull();
      unmount();
    }
  });
  it('opens on the labeled form with Sign in primary and the email code button below', () => {
    renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      responder,
      config: on,
    });
    expect(screen.getByRole('form', { name: 'Demo account sign-in' })).toBeTruthy();
    const username = screen.getByLabelText<HTMLInputElement>('Username');
    const password = screen.getByLabelText<HTMLInputElement>('Password');
    expect(username.autocomplete).toBe('username');
    expect(password.autocomplete).toBe('current-password');
    expect(password.type).toBe('password');
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Sign in',
      'Sign in with email code instead',
    ]);
    expect(buttons[0]?.getAttribute('type')).toBe('submit');
    expect(buttons[1]?.getAttribute('type')).toBe('button');
    expect(screen.queryByRole('button', { name: 'Sign in with email' })).toBeNull();
  });
  it('the email code button calls signIn with the return target and not the password flow', async () => {
    const user = userEvent.setup();
    const s = renderScreen(<SignInPage storage={{ getItem: () => '/projects/prj-a' }} />, {
      userSub: null,
      path: '/sign-in',
      responder,
      config: on,
    });
    await user.click(screen.getByRole('button', { name: 'Sign in with email code instead' }));
    expect(s.services.auth.signIn).toHaveBeenCalledTimes(1);
    expect(s.services.auth.signIn).toHaveBeenCalledWith('/projects/prj-a');
    expect(s.services.auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it.each([
    ['en-US', 'Demo account sign-in', 'Sign in', 'Sign in with email code instead'],
    [
      'es-MX',
      'Inicio de sesión de cuenta demo',
      'Iniciar sesión',
      'Iniciar sesión con código por correo',
    ],
  ] as const)('renders the form in %s', (locale, heading, submit, emailCode) => {
    renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      locale,
      responder,
      config: on,
    });
    expect(screen.getByRole('form', { name: heading })).toBeTruthy();
    expect(screen.getByRole('button', { name: submit })).toBeTruthy();
    expect(screen.getByRole('button', { name: emailCode })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });
  it('signs in with the typed credentials and navigates to the return target', async () => {
    const user = userEvent.setup();
    const s = renderScreen(<SignInPage storage={{ getItem: () => '/projects/prj-a' }} />, {
      userSub: null,
      path: '/sign-in',
      responder,
      config: on,
    });
    s.services.auth.signInWithPassword.mockResolvedValue({
      kind: 'signedIn',
      returnTo: '/projects/prj-a',
    });
    await user.type(screen.getByLabelText('Username'), 'demo.runner.01@demo.simtj.invalid');
    await user.type(screen.getByLabelText('Password'), 'pw-123');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(s.location()).toBe('/projects/prj-a');
    });
    expect(s.services.auth.signInWithPassword).toHaveBeenCalledWith(
      'demo.runner.01@demo.simtj.invalid',
      'pw-123',
      '/projects/prj-a',
    );
    expect(s.services.auth.signIn).not.toHaveBeenCalled();
    expect(s.location()).not.toContain('pw-123');
  });
  it.each([
    ['en-US', "We couldn't sign you in with those details."],
    ['es-MX', 'No pudimos iniciar tu sesión con esos datos.'],
  ] as const)(
    'shows one generic linked error and refocuses the password in %s',
    async (locale, text) => {
      const user = userEvent.setup();
      const s = renderScreen(<SignInPage storage={noStorage} />, {
        userSub: null,
        path: '/sign-in',
        locale,
        responder,
        config: on,
      });
      s.services.auth.signInWithPassword.mockResolvedValue({ kind: 'failed' });
      const typed = async (name: string, value: string): Promise<void> => {
        const el = document.querySelector<HTMLInputElement>(`input[name=${name}]`);
        if (el === null) throw new Error(`missing ${name}`);
        await user.type(el, value);
      };
      await typed('username', 'someone');
      await typed('password', 'wrong');
      await user.keyboard('{Enter}');
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(text);
      const pw = document.querySelector<HTMLInputElement>('input[type=password]');
      expect(pw?.value).toBe('');
      await waitFor(() => {
        expect(document.activeElement).toBe(pw);
      });
      const describedBy = pw?.getAttribute('aria-describedby') ?? '';
      expect(describedBy.split(' ')).toContain(alert.querySelector('p')?.id);
      expect(pw?.getAttribute('aria-invalid')).toBe('true');
      expect(JSON.stringify(s.logger)).not.toContain('wrong');
    },
  );
  it('a rejected password call is treated as a failure and refocuses the password', async () => {
    const user = userEvent.setup();
    const s = renderScreen(<SignInPage storage={noStorage} />, {
      userSub: null,
      path: '/sign-in',
      responder,
      config: on,
    });
    s.services.auth.signInWithPassword.mockRejectedValue(new Error('network'));
    await user.type(screen.getByLabelText('Username'), 'someone');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Password'));
    });
    expect(s.location()).toBe('/sign-in');
  });
});
describe('CallbackPage', () => {
  function renderCallback(completeCallback: ReturnType<typeof vi.fn>) {
    return renderScreen(
      <Routes>
        <Route path="/auth/callback" element={<CallbackPage />} />
        <Route path="/sign-in" element={<SignInPage storage={noStorage} />} />
        <Route path="/projects/:id" element={<p data-testid="landed" />} />
      </Routes>,
      { userSub: null, path: '/auth/callback', completeCallback, responder },
    );
  }

  it('renders the loading state while the exchange runs (1.20)', () => {
    const s = renderCallback(vi.fn(() => new Promise(() => undefined)));
    expect(screen.getByText('Signing you in…')).toBeTruthy();
    expect(s.services.auth.completeCallback).toHaveBeenCalledTimes(1);
  });

  it('goes to the return target after a successful sign-in (1.8)', async () => {
    const s = renderCallback(
      vi.fn(() => Promise.resolve({ kind: 'signedIn', returnTo: '/projects/prj-a' })),
    );
    await waitFor(() => {
      expect(screen.getByTestId('landed')).toBeTruthy();
    });
    expect(s.location()).toBe('/projects/prj-a');
  });

  it.each([
    [
      { kind: 'failed', reason: 'STATE_MISMATCH', correlationId: CORRELATION_ID },
      'Sign-in was cancelled or failed. Try again.',
    ],
    [{ kind: 'accessDenied', correlationId: CORRELATION_ID }, "We couldn't sign you in."],
  ])(
    'shows the sign-in page with the outcome message and Correlation_Id (1.6, 1.7)',
    async (outcome, text) => {
      const s = renderCallback(vi.fn(() => Promise.resolve(outcome)));
      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toContain(text);
      });
      expect(s.location()).toBe('/sign-in');
      expect(screen.getByText(`Reference: ${CORRELATION_ID}`)).toBeTruthy();
    },
  );
});

describe('SignedOutPage', () => {
  it('is public and links to /sign-in (3.1)', () => {
    renderScreen(<SignedOutPage />, { userSub: null, path: '/signed-out', responder });
    expect(screen.getByRole('heading', { name: 'Signed out' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
  });
});
