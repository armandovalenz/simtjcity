// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildWsUrl } from './ws-url';

const ENDPOINT = 'abc123-ats.iot.us-west-2.amazonaws.com';

describe('Feature: realtime-mqtt', () => {
  it('Property 23: The token travels only in its WSS query parameter (Validates: Requirements 11.4)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 200 }),
        fc.stringMatching(/^[A-Za-z0-9_-]{24,80}$/),
        fc.constantFrom('dev' as const, 'demo' as const),
        fc.stringMatching(/^run-[a-z0-9-]{1,64}$/),
        (anyToken, jwtLike, envName, runId) => {
          // Any token text round-trips through exactly one query parameter and cannot add parameters.
          const url = new URL(
            buildWsUrl({ iotEndpoint: ENDPOINT, envName, runId, token: anyToken }),
          );
          expect(url.protocol).toBe('wss:');
          expect(url.host).toBe(ENDPOINT);
          expect(url.pathname).toBe('/mqtt');
          expect(url.hash).toBe('');
          expect([...url.searchParams.keys()]).toEqual([
            'x-amz-customauthorizer-name',
            'runId',
            'token',
          ]);
          expect(url.searchParams.get('token')).toBe(anyToken);
          expect(url.searchParams.get('runId')).toBe(runId);
          expect(url.searchParams.get('x-amz-customauthorizer-name')).toBe(
            `simtj-${envName}-authorizer`,
          );

          // A JWT-shaped token appears in no other part of the URL.
          const raw = buildWsUrl({ iotEndpoint: ENDPOINT, envName, runId, token: jwtLike });
          const withoutToken = raw.slice(0, raw.indexOf('&token='));
          expect(withoutToken.includes(jwtLike)).toBe(false);
          expect(raw.split(jwtLike)).toHaveLength(2);
        },
      ),
    );
  });
});
