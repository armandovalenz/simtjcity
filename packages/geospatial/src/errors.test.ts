import { expect, it } from 'vitest';
import { GeoValidationError } from './errors.js';

it('GeoValidationError carries the stable code and path', () => {
  const e = new GeoValidationError('bad point', '/point');
  expect(e).toBeInstanceOf(Error);
  expect(e.code).toBe('VALIDATION_ERROR');
  expect(e.path).toBe('/point');
});
