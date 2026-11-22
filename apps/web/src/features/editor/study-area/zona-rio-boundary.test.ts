import { describe, expect, it } from 'vitest';
import { ZONA_RIO_BOUNDARY_COPY } from './zona-rio-boundary';
import { zonaRioBoundary } from './testing';
describe('ZONA_RIO_BOUNDARY_COPY', () => {
  it('equals the committed Zona Río fixture boundary', () => {
    expect(ZONA_RIO_BOUNDARY_COPY).toEqual(zonaRioBoundary());
  });
});
