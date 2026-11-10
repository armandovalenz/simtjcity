import { describe, expect, it } from 'vitest';
import { addMissingTileKey, withTileKey } from './tile-url';

describe('tile URLs', () => {
  it('sets the key on api.maptiler.com only', () => {
    expect(withTileKey('https://api.maptiler.com/maps/streets/style.json', 'K1')).toBe(
      'https://api.maptiler.com/maps/streets/style.json?key=K1',
    );
    const other = 'https://tiles.example.invalid/style.json?x=1';
    expect(withTileKey(other, 'K1')).toBe(other);
    expect(withTileKey('not a url', 'K1')).toBe('not a url');
  });

  it('leaves an existing key alone when adding a missing one', () => {
    const keyed = 'https://api.maptiler.com/tiles/1.pbf?key=OTHER';
    expect(addMissingTileKey(keyed, 'K1')).toBe(keyed);
    expect(addMissingTileKey('https://api.maptiler.com/tiles/1.pbf', 'K1')).toContain('key=K1');
  });
});
