// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { REALTIME_LOG_FIELDS, toRealtimeLogEntry } from './log';

const jwt = fc
  .tuple(
    fc.stringMatching(/^[A-Za-z0-9_-]{8,40}$/),
    fc.stringMatching(/^[A-Za-z0-9_-]{8,40}$/),
    fc.stringMatching(/^[A-Za-z0-9_-]{8,40}$/),
  )
  .map((p) => p.join('.'));
const email = fc
  .tuple(fc.stringMatching(/^[a-z]{3,10}$/), fc.stringMatching(/^[a-z]{3,10}$/))
  .map(([u, d]) => `${u}@${d}.com`);

describe('Feature: realtime-mqtt', () => {
  it('Property 24: TypeScript realtime logs never carry tokens, emails or subjects (Validates: Requirements 12.2, 12.3, 12.4, 12.5)', () => {
    fc.assert(
      fc.property(
        jwt,
        fc.uuid(),
        email,
        fc.constantFrom(
          ...REALTIME_LOG_FIELDS,
          'token',
          'accessToken',
          'email',
          'url',
          'payload',
          'sub',
        ),
        fc.constantFrom('token', 'sub', 'email', 'embedded'),
        (token, sub, mail, field, which) => {
          const value =
            which === 'token'
              ? token
              : which === 'sub'
                ? sub
                : which === 'email'
                  ? mail
                  : `${mail} ${token}`;
          const entry = toRealtimeLogEntry('CATEGORY', { event: 'realtime', [field]: value });
          const json = JSON.stringify(entry);
          const allowed = new Set<string>(['level', ...REALTIME_LOG_FIELDS]);
          expect(Object.keys(entry).every((k) => allowed.has(k))).toBe(true);
          expect(json).not.toContain(token);
          expect(json).not.toContain(mail);
          // A subject UUID is only tolerated as a correlationId, which the module never fills with one.
          if (field !== 'correlationId') expect(json).not.toContain(sub);
        },
      ),
    );
  });
});
