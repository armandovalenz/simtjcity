import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { countByIconClass, ICON_CLASSES, iconClassFor, legendEntries } from './icon-class.js';

describe('iconClassFor', () => {
  it('maps every rendered vehicle type as in 17.1', () => {
    const expected: Record<string, string> = {
      passenger: 'car',
      taxi: 'car',
      delivery: 'truck',
      truck: 'truck',
      trailer: 'truck',
      coach: 'bus',
      bus: 'bus',
      motorcycle: 'generic',
      bicycle: 'generic',
    };
    for (const type of RENDERED_VEHICLE_TYPES) expect(iconClassFor(type)).toBe(expected[type]);
  });
  it('maps a motorcycle and an unknown type to generic (17.2)', () => {
    expect(iconClassFor('motorcycle')).toBe('generic');
    expect(iconClassFor('hovercraft')).toBe('generic');
    expect(iconClassFor('constructor')).toBe('generic');
    expect(iconClassFor('__proto__')).toBe('generic');
  });
  it('has exactly four classes and no motorcycle', () => {
    expect([...ICON_CLASSES]).toEqual(['car', 'truck', 'bus', 'generic']);
    expect((ICON_CLASSES as readonly string[]).includes('motorcycle')).toBe(false);
  });
});

describe('legendEntries', () => {
  it('lists car and truck for a run of passenger and truck only (17.10)', () => {
    const counts = countByIconClass(['passenger', 'passenger', 'truck']);
    expect(legendEntries(counts)).toEqual([
      { iconClass: 'car', count: 2 },
      { iconClass: 'truck', count: 1 },
    ]);
  });
  it('omits generic when its count is 0 and lists it when present', () => {
    expect(legendEntries(countByIconClass(['bus'])).map((e) => e.iconClass)).toEqual(['bus']);
    expect(legendEntries(countByIconClass(['bus', 'motorcycle'])).map((e) => e.iconClass)).toEqual([
      'bus',
      'generic',
    ]);
  });
  it('is empty for no vehicles', () => {
    expect(legendEntries(countByIconClass([]))).toEqual([]);
  });
});
