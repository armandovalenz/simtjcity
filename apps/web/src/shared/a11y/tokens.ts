// Color tokens from design/DESIGN.md (dark chrome, blue-violet primary #4F46E5, no red/amber/green).
// `tokens.css` carries the same values; the unit test keeps the two in step.
export const COLOR_TOKENS = {
  '--surface': '#121826',
  '--surface-raised': '#1b2335',
  '--primary': '#4f46e5',
  '--on-surface': '#e6e9f2',
  '--focus-ring': '#a5b4fc',
  '--label-fg': '#e0e7ff',
  '--label-bg': '#1e1b4b',
} as const;

export type ColorTokenName = keyof typeof COLOR_TOKENS;

export const FOCUS_OUTLINE_WIDTH_PX = 2;
export const FOCUS_OUTLINE_OFFSET_PX = 2;
