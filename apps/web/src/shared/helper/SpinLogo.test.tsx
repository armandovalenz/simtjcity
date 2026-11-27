import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpinLogo } from './SpinLogo';
afterEach(cleanup);
describe('SpinLogo', () => {
  it('is an image with an accessible name when a label is given', () => {
    render(<SpinLogo label="Spín logo" />);
    expect(screen.getByRole('img', { name: 'Spín logo' })).toBeTruthy();
  });
  it('is hidden from assistive technology without a label', () => {
    render(<SpinLogo />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByTestId('spin-logo').getAttribute('aria-hidden')).toBe('true');
  });
  it('draws four tiles with concave inner cuts, two lane lines and a star, using --spin tokens only', () => {
    render(<SpinLogo />);
    const svg = screen.getByTestId('spin-logo');
    expect(svg.querySelectorAll('[data-tile] path')).toHaveLength(4);
    // Every tile has the quarter-circle arc cut (radius 6) at its inner corner.
    for (const d of Array.from(svg.querySelectorAll('[data-tile] path'), (p) =>
      p.getAttribute('d'),
    ))
      expect(d).toContain('A6 6 0 0 1 22 28');
    expect(svg.querySelectorAll('[data-testid="spin-lanes"] line')).toHaveLength(2);
    expect(svg.querySelectorAll('[data-edge]')).toHaveLength(4);
    expect(svg.querySelectorAll('linearGradient, lineargradient')).toHaveLength(2);
    expect(svg.querySelectorAll('radialGradient, radialgradient')).toHaveLength(2);
    expect(svg.querySelector('feGaussianBlur, fegaussianblur')).toBeTruthy();
    const html = svg.outerHTML.toLowerCase();
    for (const token of ['cyan', 'sky', 'blue', 'indigo', 'navy', 'star', 'glow', 'lane'])
      expect(html).toContain(`var(--spin-${token})`);
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/);
  });
  it('makes the star about 30% of the logo width', () => {
    render(<SpinLogo />);
    const star = screen.getByTestId('spin-logo').querySelector('.spin-star path');
    const xs = (star?.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    const evenXs = xs.filter((_, i) => i % 2 === 0);
    expect((Math.max(...evenXs) - Math.min(...evenXs)) / 64).toBeCloseTo(0.3, 1);
  });
  it('drops the lane dashes below 28 px and keeps them from 28 px', () => {
    const { rerender } = render(<SpinLogo size={20} />);
    expect(screen.queryByTestId('spin-lanes')).toBeNull();
    rerender(<SpinLogo size={27} />);
    expect(screen.queryByTestId('spin-lanes')).toBeNull();
    rerender(<SpinLogo size={28} />);
    expect(screen.getByTestId('spin-lanes')).toBeTruthy();
  });
  it('omits the navy square when not framed', () => {
    render(<SpinLogo framed={false} />);
    expect(screen.getByTestId('spin-logo').outerHTML).not.toContain('var(--spin-navy)');
  });
  it('pulses the glow only through a class that base.css gates on reduced motion', () => {
    render(<SpinLogo />);
    expect(screen.getByTestId('spin-logo').querySelector('.spin-glow-pulse')).toBeTruthy();
  });
  it('shows rings and the thinking marker only in the thinking state', () => {
    const { rerender } = render(<SpinLogo />);
    expect(screen.getByTestId('spin-logo').getAttribute('data-state')).toBe('idle');
    expect(screen.queryByTestId('spin-rings')).toBeNull();
    rerender(<SpinLogo state="thinking" />);
    expect(screen.getByTestId('spin-logo').getAttribute('data-state')).toBe('thinking');
    expect(screen.getByTestId('spin-rings').querySelectorAll('circle')).toHaveLength(3);
    rerender(<SpinLogo state="idle" />);
    expect(screen.queryByTestId('spin-rings')).toBeNull();
  });
});
