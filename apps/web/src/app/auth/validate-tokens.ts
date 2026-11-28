// Token checks (Requirements 1.5, 13.6, 16.4). Pure; the signature is not verified (see jwt.ts).
import { UUID_PATTERN } from '@simtj/contracts';
import type { SessionClaims, SignInMethod } from '../../shared/session/session-store';
import { decodeJwtPayload } from './jwt';
import { deriveCurrentRole } from './current-role';
import type { TokenSet } from './token-store';

export type TokenRejectReason =
  'MALFORMED' | 'ISSUER' | 'AUDIENCE' | 'TOKEN_USE' | 'EXPIRED' | 'SUB_MISMATCH';

export type TokenOrigin = 'managedLogin' | 'sessionHook';

export interface TokenExpectations {
  issuer: string;
  clientId: string;
  nowSeconds: number;
  /** Defaults to `managedLogin`. */
  origin?: TokenOrigin;
  /** Defaults to `emailCode`. */
  signInMethod?: SignInMethod;
}

export type TokenCheck =
  { ok: true; claims: SessionClaims } | { ok: false; reason: TokenRejectReason };

/** The issuer built from `cognitoRegion` and `cognitoUserPoolId` (13.6). */
export function buildIssuer(config: { cognitoRegion: string; cognitoUserPoolId: string }): string {
  return `https://cognito-idp.${config.cognitoRegion}.amazonaws.com/${config.cognitoUserPoolId}`;
}

const reject = (reason: TokenRejectReason): TokenCheck => ({ ok: false, reason });

/** Fixed order: malformed, issuer, audience, token use, expiry, subject. */
export function validateTokens(
  tokens: Pick<TokenSet, 'idToken' | 'accessToken'>,
  e: TokenExpectations,
): TokenCheck {
  if (typeof tokens.idToken !== 'string' || typeof tokens.accessToken !== 'string') {
    return reject('MALFORMED');
  }
  const id = decodeJwtPayload(tokens.idToken);
  const access = decodeJwtPayload(tokens.accessToken);
  if (id === null || access === null) return reject('MALFORMED');
  if (id['iss'] !== e.issuer || access['iss'] !== e.issuer) return reject('ISSUER');
  if (id['aud'] !== e.clientId || access['client_id'] !== e.clientId) return reject('AUDIENCE');
  if (id['token_use'] !== 'id' || access['token_use'] !== 'access') return reject('TOKEN_USE');
  const idExp = id['exp'];
  const accessExp = access['exp'];
  if (
    typeof idExp !== 'number' ||
    typeof accessExp !== 'number' ||
    !(idExp > e.nowSeconds) ||
    !(accessExp > e.nowSeconds)
  ) {
    return reject('EXPIRED');
  }
  const sub = id['sub'];
  if (typeof sub !== 'string' || !UUID_PATTERN.test(sub) || access['sub'] !== sub) {
    return reject('SUB_MISMATCH');
  }
  const name = id['name'];
  const email = id['email'];
  return {
    ok: true,
    claims: {
      userSub: sub,
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof email === 'string' ? { email } : {}),
      role: deriveCurrentRole(id['cognito:groups']),
      origin: e.origin ?? 'managedLogin',
      signInMethod: e.signInMethod ?? 'emailCode',
      accessExp,
    },
  };
}
