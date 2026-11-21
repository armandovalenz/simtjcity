import { APPEARANCES } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { arrowImageId, buildSceneIcons, headImageId, ICON_SIZE, rasterizeSdf } from './sdf-icons';

describe('SDF icons', () => {
  const icons = buildSceneIcons();

  it('builds four arrow variants and five head shapes', () => {
    expect([...icons.keys()].sort()).toEqual(
      [
        ...['straight', 'left', 'right', 'mixed'].map((v) => arrowImageId(v as 'straight')),
        ...APPEARANCES.map(headImageId),
      ].sort(),
    );
    for (const icon of icons.values()) {
      expect(icon.width).toBe(ICON_SIZE);
      expect(icon.data.length).toBe(ICON_SIZE * ICON_SIZE * 4);
    }
  });

  it('puts the SDF edge (alpha about 0.75) inside the icon and an empty field far from it', () => {
    const square = rasterizeSdf((x, y) => x > 0.3 && x < 0.7 && y > 0.3 && y < 0.7);
    const alphaAt = (x: number, y: number): number =>
      square.data[(y * ICON_SIZE + x) * 4 + 3] as number;
    expect(alphaAt(16, 16)).toBeGreaterThan(200);
    expect(alphaAt(0, 0)).toBe(0);
    // The edge of the square is near x = 0.3 * 32 = 9.6.
    expect(alphaAt(10, 16)).toBeGreaterThan(150);
    expect(alphaAt(9, 16)).toBeLessThan(220);
  });

  it('gives the five head shapes different pixel patterns, so state is readable without color', () => {
    const patterns = new Set(
      APPEARANCES.map((a) =>
        Buffer.from(icons.get(headImageId(a))?.data ?? new Uint8Array()).toString('base64'),
      ),
    );
    expect(patterns.size).toBe(APPEARANCES.length);
  });
});
