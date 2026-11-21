import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { authorizerNameFor, ENV_NAMES, TopicIdError } from './index.js';

describe('authorizerNameFor (R-RT-1)', () => {
  it('returns simtj-<env>-authorizer, as RealtimeStack does', () => {
    expect(authorizerNameFor('dev')).toBe('simtj-dev-authorizer');
    expect(authorizerNameFor('demo')).toBe('simtj-demo-authorizer');
  });

  it('rejects an unknown environment with TOPIC_ID_INVALID on env', () => {
    expect(() => authorizerNameFor('prod')).toThrow(TopicIdError);
    try {
      authorizerNameFor('');
    } catch (e) {
      expect((e as TopicIdError).code).toBe('TOPIC_ID_INVALID');
      expect((e as TopicIdError).argument).toBe('env');
    }
  });

  it('Property: name matches the CDK lowerPrefix+authorizer form and is IoT-legal. Validates: R-RT-1', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ENV_NAMES), (env) => {
        const name = authorizerNameFor(env);
        expect(name).toBe(`simtj-${env}-authorizer`);
        expect(name).toMatch(/^[\w=,@-]+$/);
        expect(name).not.toContain('_');
      }),
    );
  });

  it('Property: every non-env string is rejected. Validates: R-RT-1', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 32 }).filter((s) => !(ENV_NAMES as readonly string[]).includes(s)),
        (s) => {
          expect(() => authorizerNameFor(s)).toThrow(TopicIdError);
        },
      ),
    );
  });
});
