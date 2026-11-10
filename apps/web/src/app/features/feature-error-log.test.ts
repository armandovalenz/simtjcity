// classifyFeatureError separates a failed import() from an error thrown while rendering (4.6, 12.2).
import { describe, expect, it } from 'vitest';
import { classifyFeatureError } from './feature-error-log';

describe('classifyFeatureError', () => {
  it.each([
    ['Chrome', new TypeError('Failed to fetch dynamically imported module: /assets/x.js')],
    ['Firefox', new TypeError('error loading dynamically imported module: /assets/x.js')],
    ['Safari', new TypeError('Importing a module script failed.')],
    ['Vite preload', new Error('Unable to preload CSS for /assets/x.css')],
    [
      'webpack-style',
      Object.assign(new Error('Loading chunk 3 failed.'), { name: 'ChunkLoadError' }),
    ],
  ])('treats a %s import failure as CHUNK_LOAD_FAILED', (_browser, error) => {
    expect(classifyFeatureError(error)).toBe('CHUNK_LOAD_FAILED');
  });

  it.each([
    ['a render-time TypeError', new TypeError("Cannot read properties of undefined (reading 'x')")],
    ['an Error', new Error('boom')],
    ['a thrown string', 'boom'],
    ['null', null],
  ])('treats %s as RENDER_ERROR', (_name, error) => {
    expect(classifyFeatureError(error)).toBe('RENDER_ERROR');
  });
});
