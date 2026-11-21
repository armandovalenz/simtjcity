// Pedestrian fallback (Requirements 18.19, 18.20, 18.24). The decorative layer goes first
// when the frame rate is low: it is turned off, never on. It reads only the frame rate.
import { FPS_FALLBACK_THRESHOLD } from './constants.js';
import { fpsOverWindow } from './detail.js';

export type PedestrianDecision = 'keep' | 'turnOff';

/** `turnOff` exactly when the layer is on and the window's fps is defined and below the threshold. */
export function decidePedestrians(i: {
  layerOn: boolean;
  frameTimesMs: readonly number[];
}): PedestrianDecision {
  if (!i.layerOn) return 'keep';
  const fps = fpsOverWindow(i.frameTimesMs);
  return fps !== undefined && fps < FPS_FALLBACK_THRESHOLD ? 'turnOff' : 'keep';
}
