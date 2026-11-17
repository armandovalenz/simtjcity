// Color tokens from design/DESIGN.md (dark chrome, blue-violet primary #4F46E5, no red/amber/green
// in chrome). `tokens.css` carries the same values; the unit tests keep the two in step.
export const COLOR_TOKENS = {
  '--surface': '#121826',
  '--surface-raised': '#1b2335',
  '--surface-sunken': '#0d1220',
  '--surface-overlay': '#26314a',
  '--on-surface': '#e6e9f2',
  '--on-surface-muted': '#a8b3cc',
  '--border': '#2d3852',
  '--border-strong': '#7f8cab',
  '--primary': '#4f46e5',
  '--primary-hover': '#4338ca',
  '--on-primary': '#ffffff',
  '--danger': '#9f1239',
  '--danger-hover': '#881337',
  '--on-danger': '#ffffff',
  '--danger-text': '#fda4af',
  '--focus-ring': '#a5b4fc',
  '--label-fg': '#e0e7ff',
  '--label-bg': '#1e1b4b',
  '--live-fg': '#a5f3fc',
  '--live-bg': '#164e63',
  '--replay-fg': '#ddd6fe',
  '--replay-bg': '#4c1d95',
  '--synthetic-fg': '#f5d0fe',
  '--synthetic-bg': '#701a75',
  '--simulated-fg': '#bfdbfe',
  '--simulated-bg': '#1e3a8a',
} as const;
export type ColorTokenName = keyof typeof COLOR_TOKENS;
export const FOCUS_OUTLINE_WIDTH_PX = 2;
export const FOCUS_OUTLINE_OFFSET_PX = 2;

/** Minimum WCAG 2.2 contrast per kind of pair: 1.4.3 for text, 1.4.11 for UI components. */
export const TEXT_MIN_CONTRAST = 4.5;
export const UI_MIN_CONTRAST = 3;

/** Every foreground/background pair the design system renders as text. */
export const TEXT_PAIRS: readonly (readonly [ColorTokenName, ColorTokenName])[] = [
  ['--on-surface', '--surface'],
  ['--on-surface', '--surface-raised'],
  ['--on-surface', '--surface-sunken'],
  ['--on-surface', '--surface-overlay'],
  ['--on-surface-muted', '--surface'],
  ['--on-surface-muted', '--surface-raised'],
  ['--on-surface-muted', '--surface-sunken'],
  ['--on-primary', '--primary'],
  ['--on-primary', '--primary-hover'],
  ['--on-danger', '--danger'],
  ['--on-danger', '--danger-hover'],
  ['--danger-text', '--surface'],
  ['--danger-text', '--surface-raised'],
  ['--focus-ring', '--surface'],
  ['--focus-ring', '--surface-raised'],
  ['--focus-ring', '--surface-sunken'],
  ['--label-fg', '--label-bg'],
  ['--live-fg', '--live-bg'],
  ['--replay-fg', '--replay-bg'],
  ['--synthetic-fg', '--synthetic-bg'],
  ['--simulated-fg', '--simulated-bg'],
];

/** Pairs that are not text: the focus ring and form-control borders against their surfaces. */
export const UI_PAIRS: readonly (readonly [ColorTokenName, ColorTokenName])[] = [
  ['--focus-ring', '--surface'],
  ['--focus-ring', '--surface-raised'],
  ['--focus-ring', '--surface-sunken'],
  ['--border-strong', '--surface'],
  ['--border-strong', '--surface-raised'],
  ['--border-strong', '--surface-sunken'],
];
