import { CONNECTION_STATES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ASPHALT_COLOR } from './constants.js';
import { APPEARANCES, APPEARANCE_STYLES, appearanceOf, contrastRatio } from './signal-color.js';

describe('Signal_Color_Map', () => {
  it('maps characters to appearances (9.3)', () => {
    expect(appearanceOf('G')).toBe('green');
    expect(appearanceOf('g')).toBe('green');
    expect(appearanceOf('r')).toBe('red');
    expect(appearanceOf('y')).toBe('yellow');
    expect(appearanceOf('Y')).toBe('yellow');
    expect(appearanceOf('u')).toBe('yellow');
    expect(appearanceOf('o')).toBe('off');
    expect(appearanceOf('O')).toBe('off');
  });

  it('gives unknown for any other character and for a string that is not one character', () => {
    expect(appearanceOf('?')).toBe('unknown');
    expect(appearanceOf('M')).toBe('unknown');
    expect(appearanceOf('')).toBe('unknown');
    expect(appearanceOf('GG')).toBe('unknown');
  });

  it('uses the specified colors and shapes (9.3, 9.4)', () => {
    expect(APPEARANCE_STYLES.red).toEqual({ color: '#E53935', shape: 'square' });
    expect(APPEARANCE_STYLES.yellow).toEqual({ color: '#FDD835', shape: 'triangle' });
    expect(APPEARANCE_STYLES.green).toEqual({ color: '#43A047', shape: 'circle' });
    expect(APPEARANCE_STYLES.off).toEqual({ color: '#9E9E9E', shape: 'ring' });
    expect(APPEARANCE_STYLES.unknown).toEqual({ color: '#BDBDBD', shape: 'diamond' });
  });

  it('keeps every color at least 3:1 against the asphalt (17.6)', () => {
    for (const a of APPEARANCES) {
      expect(contrastRatio(APPEARANCE_STYLES[a].color, ASPHALT_COLOR), a).toBeGreaterThanOrEqual(3);
    }
  });

  it('covers every SUMO link-state character', () => {
    for (const c of CONNECTION_STATES) expect(APPEARANCES).toContain(appearanceOf(c));
  });
});
