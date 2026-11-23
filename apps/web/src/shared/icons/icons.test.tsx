// Icon and flag unit tests: decorative by default, labelled on request, every name renders.
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Flag, FlagMX, FlagUS, ICON_NAMES, Icon } from './index';
describe('Icon', () => {
  it('is decorative by default: aria-hidden, not focusable, stroke follows currentColor', () => {
    const { container } = render(<Icon name="home" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.getAttribute('role')).toBeNull();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg?.getAttribute('stroke')).toBe('currentColor');
    expect(svg?.getAttribute('stroke-width')).toBe('2');
    expect(svg?.getAttribute('width')).toBe('16');
  });
  it('honours size and becomes an image when given an aria-label', () => {
    const { container } = render(<Icon name="info" size={20} aria-label="Information" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-hidden')).toBeNull();
  });
  it('draws at least one shape for every exported name', () => {
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(80);
    for (const name of ICON_NAMES) {
      const { container, unmount } = render(<Icon name={name} />);
      expect(container.querySelectorAll('svg > *').length, name).toBeGreaterThan(0);
      unmount();
    }
  });
});
describe('Flags', () => {
  it('are decorative next to text', () => {
    const { container } = render(<FlagUS />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('expose an image role and name when used alone', () => {
    const { getByRole } = render(<FlagMX label="México" />);
    expect(getByRole('img', { name: 'México' })).toBeTruthy();
  });
  it('picks the flag by locale', () => {
    const us = render(<Flag locale="en-US" />).container.innerHTML;
    const mx = render(<Flag locale="es-MX" />).container.innerHTML;
    expect(us).toContain('#B22234');
    expect(mx).toContain('#006847');
  });
});
