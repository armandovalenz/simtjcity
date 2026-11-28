import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpinLogo } from './SpinLogo';
afterEach(cleanup);
describe('SpinLogo', () => {
  it('is an image with an accessible name when a label is given', () => {
    render(<SpinLogo label="Spín logo" />);
    const img = screen.getByRole('img', { name: 'Spín logo' });
    expect(img.getAttribute('alt')).toBe('Spín logo');
    expect(img.getAttribute('aria-hidden')).toBeNull();
  });
  it('is hidden from assistive technology without a label', () => {
    render(<SpinLogo />);
    expect(screen.queryByRole('img')).toBeNull();
    const img = screen.getByTestId('spin-logo').querySelector('img');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('aria-hidden')).toBe('true');
  });
  it('renders the bundled WebP with 1x/2x sources and explicit dimensions', () => {
    render(<SpinLogo size={36} />);
    const img = screen.getByTestId('spin-logo').querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/spin-logo-512.*\.webp/);
    expect(img?.getAttribute('srcset')).toMatch(
      /spin-logo-128.*\.webp 128w, .*spin-logo-512.*\.webp 512w/,
    );
    expect(img?.getAttribute('width')).toBe('36');
    expect(img?.getAttribute('height')).toBe('36');
    expect(screen.getByTestId('spin-logo').style.width).toBe('36px');
  });
  it('clips to a rounded square only when framed', () => {
    const { rerender } = render(<SpinLogo />);
    expect(screen.getByTestId('spin-logo').style.borderRadius).toBe('22%');
    rerender(<SpinLogo framed={false} />);
    expect(screen.getByTestId('spin-logo').style.borderRadius).toBe('0px');
  });
  it('has no hand-drawn SVG', () => {
    render(<SpinLogo state="thinking" />);
    expect(screen.getByTestId('spin-logo').querySelector('svg')).toBeNull();
  });
  it('shows the heartbeat overlay only in the thinking state', () => {
    const { rerender } = render(<SpinLogo />);
    expect(screen.getByTestId('spin-logo').getAttribute('data-state')).toBe('idle');
    expect(screen.queryByTestId('spin-thinking')).toBeNull();
    rerender(<SpinLogo state="thinking" />);
    expect(screen.getByTestId('spin-logo').getAttribute('data-state')).toBe('thinking');
    const overlay = screen.getByTestId('spin-thinking');
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.style.pointerEvents).toBe('none');
    expect(overlay.querySelectorAll('.spin-ring')).toHaveLength(3);
    expect(overlay.querySelectorAll('.spin-glow-pulse')).toHaveLength(1);
    rerender(<SpinLogo state="idle" />);
    expect(screen.queryByTestId('spin-thinking')).toBeNull();
  });
  it('shows the idle hue drift only on request and the thinking shift only while thinking', () => {
    const { rerender } = render(<SpinLogo />);
    expect(document.querySelector('.spin-hue-idle')).toBeNull();
    expect(document.querySelector('.spin-hue-think')).toBeNull();
    rerender(<SpinLogo drift />);
    expect(document.querySelector('.spin-hue-idle')).not.toBeNull();
    expect(document.querySelector('.spin-hue-think')?.getAttribute('data-active')).toBe('false');
    rerender(<SpinLogo drift state="thinking" />);
    expect(document.querySelector('.spin-hue-think')?.getAttribute('data-active')).toBe('true');
    rerender(<SpinLogo state="thinking" />);
    expect(document.querySelector('.spin-hue-idle')).toBeNull();
    expect(document.querySelector('.spin-hue-think')?.getAttribute('data-active')).toBe('true');
  });
});

describe('Spín logo assets', () => {
  // A lossy WebP with transparency is a RIFF/WEBP file whose VP8X header sets the alpha flag
  // (0x10) and that carries an ALPH chunk; a corner pixel of the old artwork was opaque navy.
  it.each(['spin-logo-128.webp', 'spin-logo-512.webp'])('%s has an alpha channel', (file) => {
    const buf = readFileSync(resolve(process.cwd(), 'src/shared/helper/assets', file));
    expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
    expect(buf.toString('ascii', 8, 12)).toBe('WEBP');
    expect(buf.toString('ascii', 12, 16)).toBe('VP8X');
    expect((buf[20] ?? 0) & 0x10).toBe(0x10);
    expect(buf.includes(Buffer.from('ALPH'))).toBe(true);
    expect(buf.length).toBeLessThan(40_000);
  });
  it.each([
    ['spin-logo-128.webp', 128],
    ['spin-logo-512.webp', 512],
  ])('%s is a square of the stated size', (file, size) => {
    const buf = readFileSync(resolve(process.cwd(), 'src/shared/helper/assets', file));
    // VP8X canvas size: 24-bit little-endian (width - 1) at 24, (height - 1) at 27.
    const w = 1 + buf.readUIntLE(24, 3);
    const h = 1 + buf.readUIntLE(27, 3);
    expect([w, h]).toEqual([size, size]);
  });
});
