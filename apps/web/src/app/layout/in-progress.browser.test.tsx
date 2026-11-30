// In-progress heartbeat in a real browser: the animation runs under no-preference, is absent under
// reduce (icon still drawn), and axe finds nothing on the icon next to its status text.
import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import { cdp } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { InProgressIcon } from '../../shared/icons/InProgressIcon';
import '../../shared/theme/theme.css';
async function emulate(value: 'reduce' | 'no-preference'): Promise<void> {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });
}
function Subject(): React.ReactElement {
  return (
    <main>
      <p>
        <InProgressIcon size={20} /> Running
      </p>
    </main>
  );
}
afterEach(async () => {
  cleanup();
  await emulate('no-preference');
});
describe('in-progress heartbeat', () => {
  it('animates the svg, its path and the ring under no-preference', async () => {
    await emulate('no-preference');
    const { container } = render(<Subject />);
    const svg = container.querySelector('svg') as SVGSVGElement;
    const path = svg.querySelector('path') as SVGPathElement;
    const wrap = container.querySelector('.hb-wrap') as HTMLElement;
    expect(getComputedStyle(svg).animationName).toBe('hb-beat');
    expect(getComputedStyle(path).animationName).toBe('hb-draw');
    expect(getComputedStyle(wrap, '::after').animationName).toBe('hb-ring');
    expect(getComputedStyle(svg).animationDuration).toBe('1.8s');
  });
  it('is static but still drawn under reduce', async () => {
    await emulate('reduce');
    const { container } = render(<Subject />);
    const svg = container.querySelector('svg') as SVGSVGElement;
    const path = svg.querySelector('path') as SVGPathElement;
    const wrap = container.querySelector('.hb-wrap') as HTMLElement;
    expect(getComputedStyle(svg).animationName).toBe('none');
    expect(getComputedStyle(path).animationName).toBe('none');
    expect(getComputedStyle(wrap, '::after').animationName).toBe('none');
    expect(getComputedStyle(path).strokeDasharray).toBe('none');
    expect(getComputedStyle(svg).visibility).toBe('visible');
    expect(path.getTotalLength()).toBeGreaterThan(0);
  });
  it('has no axe violations in either motion mode', async () => {
    for (const mode of ['no-preference', 'reduce'] as const) {
      await emulate(mode);
      const { container, unmount } = render(<Subject />);
      const result = await axe.run(container, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
      });
      expect(result.violations.map((v) => v.id)).toEqual([]);
      unmount();
    }
  });
});
