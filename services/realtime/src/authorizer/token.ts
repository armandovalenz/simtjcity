// Token verification with aws-jwt-verify (Requirements 1.1, 1.2, 12.10).
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { JwksCache } from 'aws-jwt-verify/jwk';
import {
  FetchError,
  JwksNotAvailableInCacheError,
  JwtExpiredError,
  NonRetryableFetchError,
} from 'aws-jwt-verify/error';

export type TokenCheck =
  | { ok: true; sub: string; groups: unknown; exp: number }
  | { ok: false; reason: 'TOKEN_INVALID' | 'TOKEN_EXPIRED' };

export interface TokenVerifier {
  verify(token: string | null): Promise<TokenCheck>;
}

/** Pure. `JwtExpiredError` is expired; every other verification error is invalid. */
export function classifyTokenError(e: unknown): 'TOKEN_INVALID' | 'TOKEN_EXPIRED' {
  return e instanceof JwtExpiredError ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
}

/** A failure to reach the JWKS is a dependency error (`AUTHORIZER_ERROR`), not a bad token. */
export function isJwksDependencyError(e: unknown): boolean {
  return (
    e instanceof FetchError ||
    e instanceof NonRetryableFetchError ||
    e instanceof JwksNotAvailableInCacheError
  );
}

export interface TokenVerifierConfig {
  userPoolId: string;
  clientIds: readonly string[];
}

export type CognitoVerifier = ReturnType<typeof createCognitoVerifier>;

function createCognitoVerifier(c: TokenVerifierConfig, jwksCache?: JwksCache) {
  return CognitoJwtVerifier.create(
    {
      userPoolId: c.userPoolId,
      tokenUse: 'access',
      clientId: [...c.clientIds],
    },
    jwksCache === undefined ? undefined : { jwksCache },
  );
}

/** `hydrate()` runs at init; a fetch failure there does not fail init (the first verify retries). */
export function createTokenVerifier(
  c: TokenVerifierConfig,
  hooks?: { onVerifier?: (v: CognitoVerifier) => void; jwksCache?: JwksCache },
): TokenVerifier {
  const verifier = createCognitoVerifier(c, hooks?.jwksCache);
  hooks?.onVerifier?.(verifier);
  void verifier.hydrate().catch(() => undefined);
  return {
    async verify(token: string | null): Promise<TokenCheck> {
      if (token === null) return { ok: false, reason: 'TOKEN_INVALID' };
      try {
        const payload = await verifier.verify(token);
        return {
          ok: true,
          sub: payload.sub,
          groups: (payload as Record<string, unknown>)['cognito:groups'],
          exp: payload.exp,
        };
      } catch (e) {
        if (isJwksDependencyError(e)) throw e;
        return { ok: false, reason: classifyTokenError(e) };
      }
    },
  };
}
