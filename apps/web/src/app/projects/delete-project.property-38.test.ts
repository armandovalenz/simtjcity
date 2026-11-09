// Feature: web-shell-auth, Property 38: Delete confirmation requires the exact project name
// Validates: Requirements 21.4
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { confirmEnabled } from './delete-project';

describe('Property 38: Delete confirmation requires the exact project name', () => {
  it('is enabled exactly when the typed text equals the name', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (typed, name) => {
        expect(confirmEnabled(typed, name)).toBe(typed === name);
      }),
    );
  });

  it('is always enabled for the identical text', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (name) => {
        expect(confirmEnabled(name, name)).toBe(true);
      }),
    );
  });

  it('rejects case changes, surrounding whitespace and a different Unicode normalization form', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (name) => {
        if (name.toUpperCase() !== name)
          expect(confirmEnabled(name.toUpperCase(), name)).toBe(false);
        expect(confirmEnabled(` ${name}`, name)).toBe(false);
        expect(confirmEnabled(`${name} `, name)).toBe(false);
        expect(confirmEnabled(name.slice(0, -1), name)).toBe(false);
      }),
    );
    expect(confirmEnabled('e\u0301', '\u00e9')).toBe(false);
    expect(confirmEnabled('\u00e9', 'e\u0301')).toBe(false);
  });
});
