// Map-overlay surfaces (Requirement 29.2): more see-through, still readable.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, type Rgb } from '../../../shared/a11y/contrast';
import { MAP_CARD, MAP_CARD_OPACITY, SURFACE } from './classes';
// Shell tokens (`shared/a11y/tokens.css`): --map-overlay-bg, --map-overlay-fg, --on-surface-muted.
const BG: Rgb = [255, 255, 255];
const FG = '#202124';
const MUTED = '#5f6368';
const over = (backdrop: Rgb, alpha: number): Rgb => [
  Math.round(BG[0] * alpha + backdrop[0] * (1 - alpha)),
  Math.round(BG[1] * alpha + backdrop[1] * (1 - alpha)),
  Math.round(BG[2] * alpha + backdrop[2] * (1 - alpha)),
];
describe('MAP_CARD and SURFACE (29.2)', () => {
  it('floats over the map at 75 % with a medium blur, keeping border, shadow and text token', () => {
    expect(MAP_CARD).toContain('bg-map-overlay/75');
    expect(MAP_CARD).toContain('backdrop-blur-md');
    expect(MAP_CARD).toContain('border-map-overlay-line');
    expect(MAP_CARD).toContain('shadow-overlay');
    expect(MAP_CARD).toContain('text-on-map-overlay');
    expect(MAP_CARD_OPACITY).toBe(0.75);
  });
  it('keeps the panels and the player bar on SURFACE, unchanged', () => {
    expect(SURFACE).toContain('bg-map-overlay/90');
    expect(SURFACE).toContain('backdrop-blur-sm');
  });
  it('keeps strong text at 4.5:1 or better over the darkest and lightest map behind the blur', () => {
    for (const backdrop of [
      [0, 0, 0],
      [255, 255, 255],
      [90, 90, 90],
    ] as Rgb[]) {
      expect(contrastRatio(FG, over(backdrop, MAP_CARD_OPACITY))).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('raises muted text inside a card to the strong token, because muted grey fails over a dark map', () => {
    expect(contrastRatio(MUTED, over([0, 0, 0], MAP_CARD_OPACITY))).toBeLessThan(4.5);
    expect(MAP_CARD).toContain('[&_.text-muted]:text-on-map-overlay');
  });
  it('carries the hook for the reduced-transparency fallback in overlay.css', () => {
    expect(MAP_CARD).toContain('simtj-map-card');
  });
  it('falls back to an opaque card under prefers-reduced-transparency', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'overlay.css'), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{\s*\.simtj-map-card/);
    expect(css).toMatch(/backdrop-filter: none/);
  });
});
