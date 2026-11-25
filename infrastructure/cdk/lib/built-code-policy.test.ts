import { describe, expect, it } from 'vitest';
import { withBuiltCodePolicy } from './built-code-policy.js';

const reader = (ctx: Record<string, unknown>) => ({
  tryGetContext: (key: string): unknown => ctx[key],
});

describe('withBuiltCodePolicy', () => {
  it('requires built code by default (deploy-safe)', () => {
    expect(withBuiltCodePolicy(reader({})).tryGetContext('requireBuiltCode')).toBe(true);
  });
  it('allows placeholders only with allowPlaceholderCode=true (boolean or string)', () => {
    for (const v of [true, 'true']) {
      const ctx = withBuiltCodePolicy(reader({ allowPlaceholderCode: v }));
      expect(ctx.tryGetContext('requireBuiltCode')).toBe(false);
    }
  });
  it('does not treat other allowPlaceholderCode values as an opt-in', () => {
    const ctx = withBuiltCodePolicy(reader({ allowPlaceholderCode: 'false' }));
    expect(ctx.tryGetContext('requireBuiltCode')).toBe(true);
  });
  it('lets an explicit requireBuiltCode win', () => {
    const ctx = withBuiltCodePolicy(
      reader({ allowPlaceholderCode: 'true', requireBuiltCode: 'true' }),
    );
    expect(ctx.tryGetContext('requireBuiltCode')).toBe('true');
  });
  it('passes other keys through', () => {
    expect(withBuiltCodePolicy(reader({ env: 'dev' })).tryGetContext('env')).toBe('dev');
  });
});
