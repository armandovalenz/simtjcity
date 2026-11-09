import { describe, expect, it } from 'vitest';
import { formatDateTime, formatNumber, formatPercent, formatSimClock } from './format';

describe('formatNumber', () => {
  it('uses the locale separators for es-MX and en-US', () => {
    expect(formatNumber('es-MX', 1280)).toBe(new Intl.NumberFormat('es-MX').format(1280));
    expect(formatNumber('en-US', 1280)).toBe('1,280');
    expect(formatNumber('en-US', 1234567.5)).toBe('1,234,567.5');
    expect(formatNumber('es-MX', 1234567.5)).toBe(new Intl.NumberFormat('es-MX').format(1234567.5));
  });

  it('formats a percentage with the requested digits', () => {
    expect(formatPercent('en-US', 0.256, 1)).toBe('25.6%');
  });
});

describe('formatDateTime', () => {
  // America/Tijuana (US rules) moves to daylight time at 10:00 UTC on 2025-03-09.
  const before = '2025-03-09T09:59:00Z';
  const after = '2025-03-09T10:00:00Z';
  const opts = { hourCycle: 'h23' } as const;

  it('formats a fixed UTC instant in America/Tijuana in en-US across a DST change', () => {
    const a = formatDateTime('en-US', before, opts);
    const b = formatDateTime('en-US', after, opts);
    expect(a).toContain('01:59');
    expect(a).toContain('PST');
    expect(b).toContain('03:00');
    expect(b).toContain('PDT');
  });

  it('formats the same instants in es-MX with the same local time', () => {
    expect(formatDateTime('es-MX', before, opts)).toContain('01:59');
    expect(formatDateTime('es-MX', after, opts)).toContain('03:00');
  });

  it('labels a simulated clock in America/Tijuana', () => {
    expect(formatSimClock('en-US', Date.parse(before))).toContain('PST');
    expect(formatSimClock('es-MX', Date.parse('2025-01-15T20:30:15Z'))).toContain('12:30:15');
  });
});
