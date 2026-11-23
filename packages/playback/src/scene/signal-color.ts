// Signal_Color_Map and Head_Appearance table (Requirements 9.3, 9.4, 9.8, 17.6). Every color is at
// least 3:1 against the asphalt `#202124`; every appearance also has its own shape, so the state
// is readable without color. `unknown` is `#BDBDBD` (not the requirement's `#757575`, which is
// below 3:1: tasks.md 7.8 and design "Signal_Head_Builder" set the contrast-checked value).
export type Appearance = 'red' | 'yellow' | 'green' | 'off' | 'unknown';

export interface AppearanceStyle {
  readonly color: `#${string}`;
  readonly shape: 'square' | 'triangle' | 'circle' | 'ring' | 'diamond';
}

export const APPEARANCES: readonly Appearance[] = ['red', 'yellow', 'green', 'off', 'unknown'];

export const APPEARANCE_STYLES: Readonly<Record<Appearance, AppearanceStyle>> = Object.freeze({
  red: { color: '#E53935', shape: 'square' },
  yellow: { color: '#FDD835', shape: 'triangle' },
  green: { color: '#43A047', shape: 'circle' },
  off: { color: '#9E9E9E', shape: 'ring' },
  unknown: { color: '#BDBDBD', shape: 'diamond' },
});

/** `r` red, `y` `Y` `u` yellow, `g` `G` green, `o` `O` off, anything else (or not one char) unknown. */
export function appearanceOf(stateChar: string): Appearance {
  if (stateChar.length !== 1) return 'unknown';
  switch (stateChar) {
    case 'r':
      return 'red';
    case 'y':
    case 'Y':
    case 'u':
      return 'yellow';
    case 'g':
    case 'G':
      return 'green';
    case 'o':
    case 'O':
      return 'off';
    default:
      return 'unknown';
  }
}

/** WCAG relative luminance of `#RRGGBB`. */
function luminance(hex: string): number {
  const channel = (i: number): number => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** WCAG contrast ratio between two `#RRGGBB` colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
