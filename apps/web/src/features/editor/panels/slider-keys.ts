// Keyboard stepping for the visual sliders. Native range inputs step on arrow keys in browsers, but
// handling the keys here makes the step identical everywhere and testable: arrows move by 1,
// Page Up/Down by 10, Home/End jump to the bounds. Returns null for any other key.
export function sliderKeyValue(
  key: string,
  value: number,
  min: number,
  max: number,
): number | null {
  const clamp = (v: number): number => Math.min(max, Math.max(min, v));
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(value + 1);
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(value - 1);
    case 'PageUp':
      return clamp(value + 10);
    case 'PageDown':
      return clamp(value - 10);
    case 'Home':
      return min;
    case 'End':
      return max;
    default:
      return null;
  }
}
