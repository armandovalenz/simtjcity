// LOCAL TEST FIXTURE, not a real identity provider: an RSA key pair, a JWKS document and a
// signer for Cognito-shaped access tokens. Lets the verifier run without network or AWS.
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { SimpleJwksCache, type JwksCache } from 'aws-jwt-verify/jwk';
import { FetchError } from 'aws-jwt-verify/error';
import type { CognitoVerifier } from '../authorizer/token.js';

export interface LocalJwks {
  readonly userPoolId: string;
  readonly clientId: string;
  readonly kid: string;
  readonly jwks: { keys: Record<string, unknown>[] };
  signAccessToken(
    claims?: Record<string, unknown>,
    opts?: { kid?: string; tamper?: boolean },
  ): string;
  preload(verifier: CognitoVerifier): void;
}

const b64url = (buf: Buffer | string): string => Buffer.from(buf).toString('base64url');

export function createLocalJwks(
  o: { userPoolId?: string; clientId?: string; region?: string; nowSeconds?: () => number } = {},
): LocalJwks {
  const region = o.region ?? 'us-west-2';
  const userPoolId = o.userPoolId ?? `${region}_LocalPool1`;
  const clientId = o.clientId ?? 'localclientid1234567890';
  const kid = 'local-key-1';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: 'RS256',
  };
  const jwks = { keys: [jwk as Record<string, unknown>] };
  const now = o.nowSeconds ?? ((): number => Math.floor(Date.now() / 1000));

  return {
    userPoolId,
    clientId,
    kid,
    jwks,
    signAccessToken(claims = {}, opts = {}) {
      const iat = now();
      const payload = {
        sub: randomUUID(),
        iss: `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`,
        client_id: clientId,
        token_use: 'access',
        iat,
        exp: iat + 3600,
        'cognito:groups': ['simtj-scenario-runner'],
        ...claims,
      };
      const header = { alg: 'RS256', typ: 'JWT', kid: opts.kid ?? kid };
      const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
      const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey);
      const sig =
        opts.tamper === true
          ? Buffer.from(signature.map((b, i) => (i === 0 ? b ^ 1 : b)))
          : signature;
      return `${signingInput}.${b64url(sig)}`;
    },
    preload(verifier) {
      verifier.cacheJwks(jwks as never, userPoolId);
    },
  };
}

/** A JWKS cache whose fetch always fails with a FetchError: simulates an unreachable JWKS. */
export function createFailingJwksCache(): JwksCache {
  return new SimpleJwksCache({
    fetcher: {
      fetch: (uri: string): Promise<ArrayBuffer> =>
        Promise.reject(new FetchError(uri, 'local fault')),
    },
  });
}
