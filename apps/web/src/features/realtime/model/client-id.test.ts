import { describe, expect, it } from 'vitest';
import { buildClientId } from './client-id';

describe('buildClientId', () => {
  it('is the subject, a hyphen and 16 lowercase hex characters', () => {
    const id = buildClientId('0b1c2d3e-0000-4000-8000-000000000001', () =>
      Uint8Array.from([0, 1, 2, 254, 255, 16, 171, 205]),
    );
    expect(id).toBe('0b1c2d3e-0000-4000-8000-000000000001-000102feff10abcd');
  });
});
