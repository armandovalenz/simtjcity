// Managed_Login URLs (Requirements 1.2, 1.12, 13.5). No client secret exists anywhere.
import type { Locale } from '../../shared/i18n/locale';

export const MANAGED_LOGIN_LANG: Readonly<Record<Locale, 'es' | 'en'>> = {
  'es-MX': 'es',
  'en-US': 'en',
};

export const AUTH_SCOPE = 'openid email profile';

export interface AuthorizeUrlInput {
  cognitoDomain: string;
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  locale: Locale;
}

export function buildAuthorizeUrl(i: AuthorizeUrlInput): string {
  const url = new URL('/oauth2/authorize', i.cognitoDomain);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: i.clientId,
    redirect_uri: i.redirectUri,
    scope: AUTH_SCOPE,
    state: i.state,
    code_challenge: i.challenge,
    code_challenge_method: 'S256',
    lang: MANAGED_LOGIN_LANG[i.locale],
  }).toString();
  return url.toString();
}

export interface LogoutUrlInput {
  cognitoDomain: string;
  clientId: string;
  logoutUri: string;
}

export function buildLogoutUrl(i: LogoutUrlInput): string {
  const url = new URL('/logout', i.cognitoDomain);
  url.search = new URLSearchParams({ client_id: i.clientId, logout_uri: i.logoutUri }).toString();
  return url.toString();
}
