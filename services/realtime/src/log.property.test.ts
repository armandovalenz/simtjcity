import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AUTHORIZER_LOG_FIELDS,
  PUBLISH_LOG_FIELDS,
  buildAuthorizerLogLine,
  buildPublishFailureLogLine,
} from './log.js';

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
        fc.string({ maxLength: 400 }),
        fc.constantFrom(...AUTHORIZER_LOG_FIELDS, ...PUBLISH_LOG_FIELDS, 'unknownField'),
        fc.constantFrom('token', 'sub', 'email', 'embedded', 'plain'),
        (token, sub, mail, text, field, which) => {
          const value =
            which === 'token'
              ? token
              : which === 'sub'
                ? sub
                : which === 'email'
                  ? mail
                  : which === 'embedded'
                    ? `user ${mail} failed with ${sub}`
                    : text;
          const secrets = [token, sub];
          const authorizer = buildAuthorizerLogLine({ [field]: value, durationMs: 7 }, secrets);
          const publish = buildPublishFailureLogLine({ [field]: value, attempts: 3 });

          for (const line of [authorizer, publish]) {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            // One line, closed field list.
            expect(line).not.toContain('\n');
            const allowed = [...AUTHORIZER_LOG_FIELDS, ...PUBLISH_LOG_FIELDS] as string[];
            expect(Object.keys(parsed).every((k) => allowed.includes(k))).toBe(true);
            // No JWT, email address or subject UUID survives, in any field.
            expect(line).not.toContain(token);
            expect(line).not.toContain(mail);
            if (which === 'sub' || which === 'embedded') {
              const key = Object.keys(parsed).find((k) => k === field);
              // A subject may only appear as a correlationId or connectionId (UUID fields), and
              // the authorizer redacts it there too because it is a known secret.
              if (line === authorizer) expect(line).not.toContain(sub);
              else if (key !== undefined && key !== 'correlationId')
                expect(line).not.toContain(sub);
            }
            for (const v of Object.values(parsed)) {
              if (typeof v === 'string') expect(v.length).toBeLessThanOrEqual(256);
            }
          }
        },
      ),
    );
  });
});
