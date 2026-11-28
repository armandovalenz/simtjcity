// WCAG 2.2 AA contrast of every text/background and UI pair the design system defines (ADR-012),
// and parity between the token source, the TypeScript mirror, the Tailwind mapping and the fonts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../a11y/contrast';
import {
  COLOR_TOKENS,
  TEXT_MIN_CONTRAST,
  TEXT_PAIRS,
  UI_MIN_CONTRAST,
  UI_PAIRS,
  Z_INDEX,
} from '../a11y/tokens';

const dir = import.meta.dirname;
const themeCss = readFileSync(join(dir, 'theme.css'), 'utf8');
const fontsCss = readFileSync(join(dir, 'fonts.css'), 'utf8');

describe('design tokens: contrast', () => {
  it.each(TEXT_PAIRS)('text %s on %s is at least 4.5:1', (fg, bg) => {
    expect(contrastRatio(COLOR_TOKENS[fg], COLOR_TOKENS[bg])).toBeGreaterThanOrEqual(
      TEXT_MIN_CONTRAST,
    );
  });
  it.each(UI_PAIRS)('UI color %s against %s is at least 3:1', (fg, bg) => {
    expect(contrastRatio(COLOR_TOKENS[fg], COLOR_TOKENS[bg])).toBeGreaterThanOrEqual(
      UI_MIN_CONTRAST,
    );
  });
});

describe('z-index scale', () => {
  const tokensCss = readFileSync(join(dir, '../a11y/tokens.css'), 'utf8');
  it('matches tokens.css value for value', () => {
    for (const [name, value] of Object.entries(Z_INDEX)) {
      expect(tokensCss).toContain(`${name}: ${String(value)};`);
    }
  });
  it('orders base < map controls < docked < header < dropdown < tooltip < toast < modal', () => {
    const values = Object.values(Z_INDEX);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(new Set(values).size).toBe(values.length);
    expect(Object.keys(Z_INDEX)).toEqual([
      '--z-base',
      '--z-map-controls',
      '--z-docked',
      '--z-header',
      '--z-dropdown',
      '--z-tooltip',
      '--z-toast',
      '--z-modal',
    ]);
  });
});
describe('theme.css', () => {
  it('maps every semantic color token into the Tailwind theme', () => {
    for (const name of [
      '--surface',
      '--surface-raised',
      '--on-surface',
      '--primary',
      '--focus-ring',
      '--live-fg',
      '--replay-fg',
      '--synthetic-fg',
      '--simulated-fg',
    ]) {
      expect(themeCss).toContain(`var(${name})`);
    }
    expect(themeCss).toContain('@theme inline');
  });
  it('declares no color of its own, so tokens.css stays the single source', () => {
    expect(themeCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('self-hosted fonts', () => {
  it('declares font-display: swap and a local WOFF2 for every @font-face', () => {
    const faces = fontsCss.match(/@font-face\s*{[^}]*}/g) ?? [];
    expect(faces.length).toBeGreaterThanOrEqual(4);
    for (const face of faces) {
      expect(face).toContain('font-display: swap');
      const url = /url\('\.\/(fonts\/[^']+\.woff2)'\)/.exec(face)?.[1];
      expect(url).toBeDefined();
      expect(existsSync(join(dir, url ?? ''))).toBe(true);
    }
  });
  it('requests nothing from another origin', () => {
    expect(fontsCss).not.toMatch(/https?:\/\//);
    expect(themeCss).not.toMatch(/https?:\/\//);
  });
  it('ships an OFL license for each family', () => {
    expect(existsSync(join(dir, 'fonts/Inter-OFL.txt'))).toBe(true);
    expect(existsSync(join(dir, 'fonts/SpaceGrotesk-OFL.txt'))).toBe(true);
  });
});
