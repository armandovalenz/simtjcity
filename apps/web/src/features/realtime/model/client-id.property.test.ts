// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildClientId } from './client-id';

/** IoT policy wildcard matching: `*` matches any run of characters, everything else is literal. */
const iotMatches = (pattern: string, value: string): boolean =>
  new RegExp(
    `^${pattern
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  ).test(value);

describe('Feature: realtime-mqtt', () => {
  it('Property 4: Generated client IDs match the connect grant (Validates: Requirements 11.5)', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.uuid(),
        fc.uint8Array({ minLength: 8, maxLength: 8 }),
        fc.uint8Array({ minLength: 8, maxLength: 8 }),
        (sub, otherSub, bytesA, bytesB) => {
          const a = buildClientId(sub, () => bytesA);
          const b = buildClientId(sub, () => bytesB);
          const grant = `client/${sub}-*`;
          expect(iotMatches(grant, `client/${a}`)).toBe(true);
          expect(a).toMatch(new RegExp(`^${sub}-[0-9a-f]{16}$`));
          expect(a.length).toBeLessThanOrEqual(128);
          // A different user's grant never matches.
          if (otherSub !== sub)
            expect(iotMatches(`client/${otherSub}-*`, `client/${a}`)).toBe(false);
          // Different random bytes give different IDs.
          expect(a === b).toBe(Buffer.from(bytesA).equals(Buffer.from(bytesB)));
        },
      ),
    );
  });
});
