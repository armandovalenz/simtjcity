// WebGL2 detection (Requirement 11, PB-3). Three.js (>= r163) and MapLibre v6 need WebGL2, so a
// browser with only WebGL 1 is treated as unavailable.
export function detectWebGL2(
  create: () => HTMLCanvasElement = () => document.createElement('canvas'),
): boolean {
  try {
    return create().getContext('webgl2') !== null;
  } catch {
    return false;
  }
}
