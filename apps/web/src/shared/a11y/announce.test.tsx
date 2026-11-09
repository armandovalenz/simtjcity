// Live_Region and announce (Requirement 10.4).
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Translated } from '../i18n/i18n';
import { announce } from './announce';
import { LiveRegion } from './LiveRegion';

const msg = (text: string): Translated => text as Translated;

describe('LiveRegion and announce', () => {
  let frames: FrameRequestCallback[];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames.length = 0;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders one polite, atomic status element', () => {
    render(<LiveRegion />);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');
  });

  it('clears the text and sets the message on the next animation frame, twice for a repeat', () => {
    render(<LiveRegion />);
    const region = screen.getByRole('status');
    announce(msg('Saved'));
    expect(region.textContent).toBe('');
    frames.shift()?.(0);
    expect(region.textContent).toBe('Saved');
    announce(msg('Saved'));
    expect(region.textContent).toBe('');
    frames.shift()?.(0);
    expect(region.textContent).toBe('Saved');
  });

  it('does nothing when no Live_Region is mounted', () => {
    expect(() => {
      announce(msg('Lost'));
    }).not.toThrow();
  });
});
