import { describe, expect, it } from 'vitest';
import { decidePedestrians } from './pedestrian-fallback.js';

const frames = (stepMs: number, n = 120): number[] =>
  Array.from({ length: n }, (_, i) => 1000 + i * stepMs);

describe('decidePedestrians', () => {
  it('turns the layer off at 15 fps and keeps it at 60 fps', () => {
    expect(decidePedestrians({ layerOn: true, frameTimesMs: frames(1000 / 15) })).toBe('turnOff');
    expect(decidePedestrians({ layerOn: true, frameTimesMs: frames(1000 / 60) })).toBe('keep');
  });
  it('never acts on an off layer, and keeps with too few frames', () => {
    expect(decidePedestrians({ layerOn: false, frameTimesMs: frames(1000 / 15) })).toBe('keep');
    expect(decidePedestrians({ layerOn: true, frameTimesMs: [5] })).toBe('keep');
    expect(decidePedestrians({ layerOn: true, frameTimesMs: [] })).toBe('keep');
  });
});
