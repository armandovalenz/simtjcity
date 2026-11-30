// Icon and flag unit tests: decorative by default, labelled on request, every name renders.
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Flag, FlagMX, FlagUS, ICON_NAMES, Icon, InProgressIcon } from './index';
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
describe('Icon animate="heartbeat"', () => {
  it('adds the heartbeat class, a data marker and pathLength=1 on every shape, still aria-hidden', () => {
    const { container } = render(<Icon name="activity" animate="heartbeat" className="x" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('class')).toBe('shrink-0 icon-heartbeat x');
    expect(svg?.getAttribute('data-animate')).toBe('heartbeat');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.querySelector('path')?.getAttribute('pathLength')).toBe('1');
  });
  it('is unchanged without the prop', () => {
    const { container } = render(<Icon name="activity" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('class')).toBe('shrink-0');
    expect(svg?.hasAttribute('data-animate')).toBe(false);
    expect(svg?.querySelector('path')?.hasAttribute('pathLength')).toBe(false);
  });
  it('InProgressIcon wraps it with the ring class and stays decorative', () => {
    const { container } = render(<InProgressIcon size={20} />);
    const wrap = container.querySelector('span.hb-wrap');
    expect(wrap?.querySelector('svg.icon-heartbeat')?.getAttribute('width')).toBe('20');
    expect(wrap?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(wrap?.textContent).toBe('');
  });
  it('in-progress.css animates only inside no-preference and is imported by the theme', () => {
    const css = readFileSync(resolve(__dirname, '../a11y/in-progress.css'), 'utf8');
    const theme = readFileSync(resolve(__dirname, '../theme/theme.css'), 'utf8');
    expect(theme).toContain("in-progress.css' layer(components)");
    // Every `animation:` declaration sits inside the no-preference media block.
    const head = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
    expect(head).not.toMatch(/animation\s*:/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
    const allowed = /^(transform|opacity|stroke-dashoffset)$/;
    for (const block of css.match(/@keyframes[^{]+\{[\s\S]*?\n {2}\}/g) ?? []) {
      for (const m of block.matchAll(/^\s{6}([a-z-]+):/gm)) expect(m[1]).toMatch(allowed);
    }
    for (const m of css.matchAll(/opacity:\s*([\d.]+)/g))
      expect(Number(m[1])).toBeLessThanOrEqual(0.25);
    const beat = css.slice(css.indexOf('@keyframes hb-beat'), css.indexOf('@keyframes hb-ring'));
    for (const m of beat.matchAll(/scale\(([\d.]+)\)/g))
      expect(Number(m[1])).toBeLessThanOrEqual(1.06);
  });
});
