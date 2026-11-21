// Feature: web-shell-auth, Property 23: Contrast ratio is a well-formed WCAG measure
// Validates: Requirements 9.5, 10.5
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, type Rgb } from './contrast';
import { COLOR_TOKENS } from './tokens';

const channel = fc.integer({ min: 0, max: 255 });
const color: fc.Arbitrary<Rgb> = fc.tuple(channel, channel, channel);

describe('Property 23: contrastRatio', () => {
  it('is in [1, 21], symmetric, and 1 for equal colors', () => {
    fc.assert(
      fc.property(color, color, (a, b) => {
        const ratio = contrastRatio(a, b);
        expect(ratio).toBeGreaterThanOrEqual(1);
        expect(ratio).toBeLessThanOrEqual(21 + 1e-9);
        expect(ratio).toBe(contrastRatio(b, a));
        expect(contrastRatio(a, a)).toBe(1);
      }),
    );
  });

  it('is 21 for black and white', () => {
    expect(Math.abs(contrastRatio([0, 0, 0], [255, 255, 255]) - 21)).toBeLessThan(1e-9);
  });
});

describe('shipped color tokens', () => {
  it('keeps --label-fg on --label-bg at 4.5:1 or more', () => {
    expect(
      contrastRatio(COLOR_TOKENS['--label-fg'], COLOR_TOKENS['--label-bg']),
    ).toBeGreaterThanOrEqual(4.5);
  });
  it('keeps --focus-ring on each surface at 3:1 or more', () => {
    for (const surface of ['--surface', '--surface-raised'] as const) {
      expect(
        contrastRatio(COLOR_TOKENS['--focus-ring'], COLOR_TOKENS[surface]),
      ).toBeGreaterThanOrEqual(3);
    }
  });
  it('keeps tokens.css in step with tokens.ts and declares the 2 px focus outline', () => {
    const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
    for (const [name, value] of Object.entries(COLOR_TOKENS)) {
      expect(css).toContain(`${name}: ${value};`);
    }
    expect(css).toMatch(/outline:\s*var\(--focus-ring-width\) solid var\(--focus-ring\)/);
    expect(css).toMatch(/--focus-ring-width:\s*2px/);
    expect(css).toMatch(/--focus-ring-offset:\s*2px/);
  });
});
