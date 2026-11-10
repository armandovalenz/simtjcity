import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  PARITY_FIXTURE_PATH,
  renderParityFile,
  type ParityCase,
} from '../../scripts/gen-publish-parity.js';

describe('Feature: realtime-mqtt', () => {
  test('Property 20: TypeScript and Python make the same publish decision with the same bytes (Validates: Requirements 8.9)', () => {
    // TypeScript side: the committed file is exactly what the generator produces (drift check).
    // The Python side (test_property_20_publish_parity.py) replays the same inputs.
    const committed = readFileSync(PARITY_FIXTURE_PATH, 'utf8');
    expect(
      committed,
      'publish-parity.json is stale: run `pnpm --filter @simtj/realtime gen:parity`',
    ).toBe(renderParityFile());
    const parsed = JSON.parse(committed) as { cases: ParityCase[] };
    expect(parsed.cases.length).toBeGreaterThanOrEqual(207);
    expect(parsed.cases.some((c) => c.ok)).toBe(true);
    expect(parsed.cases.some((c) => !c.ok && c.code === 'EVENT_INVALID')).toBe(true);
  });
});
