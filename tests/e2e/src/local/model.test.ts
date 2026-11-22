import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LocalConfigSchema, SliceConfigSchema, SubstituteManifestSchema, boxAreaKm2 } from './model.js';

const read = (f: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../config/${f}`, import.meta.url)), 'utf8'));

// @req REQ-INTEGRATED-E2E-01
describe('local configuration models', () => {
  it('parses the committed config files', () => {
    expect(SliceConfigSchema.safeParse(read('slice.json')).success).toBe(true);
    expect(SubstituteManifestSchema.safeParse(read('substitutes.json')).success).toBe(true);
    expect(LocalConfigSchema.safeParse(read('local.json')).success).toBe(true);
  });
  it('rejects a manifest naming Mosquitto or omitting one of the ten names', () => {
    const m = read('substitutes.json') as { substitutes: { name: string }[] };
    const mosq = { ...m, substitutes: m.substitutes.map((s) => (s.name === 'iot-fake' ? { ...s, name: 'mosquitto' } : s)) };
    expect(SubstituteManifestSchema.safeParse(mosq).success).toBe(false);
    const missing = { ...m, substitutes: m.substitutes.slice(1) };
    expect(SubstituteManifestSchema.safeParse(missing).success).toBe(false);
  });
  it('rejects a generated seed field or a box over 4 km²', () => {
    const s = read('slice.json') as Record<string, unknown>;
    expect(SliceConfigSchema.safeParse({ ...s, seed: 'random' }).success).toBe(false);
    const big = { ...s, studyArea: { name: 'x', box: [[-117.05, 32.5], [-117.0, 32.5], [-117.0, 32.55], [-117.05, 32.55], [-117.05, 32.5]] } };
    expect(boxAreaKm2(big.studyArea.box as [number, number][])).toBeGreaterThan(4);
    expect(SliceConfigSchema.safeParse(big).success).toBe(false);
  });
  it('the committed box is under 4 km²', () => {
    const s = SliceConfigSchema.parse(read('slice.json'));
    expect(boxAreaKm2(s.studyArea.box)).toBeLessThan(4);
  });
});
