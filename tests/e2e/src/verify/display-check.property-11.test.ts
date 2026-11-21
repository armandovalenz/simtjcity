import { D02_METRICS, METRIC_UNITS, type MetricUnit } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAtUnitPrecision, precisionFor } from './display-check.js';

describe('Feature: integrated-e2e', () => {
  it('Property 11: Display at unit precision (Validates: Requirements 4.4)', () => {
    // Feature: integrated-e2e, Property 11: Display at unit precision
    // @req REQ-INTEGRATED-E2E-04
    const units = [...new Set(D02_METRICS.map((m) => METRIC_UNITS[m]))] as MetricUnit[];
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.constantFrom(...units), fc.constantFrom('en-US', 'es-MX'), (v, unit, locale) => {
        const s = formatAtUnitPrecision(v, unit, locale);
        const p = precisionFor(unit);
        const dec = '.';
        const frac = s.split(dec)[1] ?? '';
        expect(frac.length).toBe(p);
        const parsed = Number(s.replace(/,/g, ''));
        expect(Math.abs(parsed - v)).toBeLessThanOrEqual(0.5 * 10 ** -p + 1e-9);
        if (parsed === 0) expect(/^[+\-\u2212]/.test(s)).toBe(false);
      }),
    );
  });
  it('examples', () => {
    expect(formatAtUnitPrecision(-0.04, 'seconds', 'en-US')).toBe('0.0');
    expect(formatAtUnitPrecision(1.5, 'stops', 'es-MX')).toBe('+1.50');
  });
});
