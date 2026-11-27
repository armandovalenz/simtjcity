// Color tokens: light Google Cloud console style (design/screens palette, primary #1a73e8). `tokens.css` carries the same values; the unit tests keep the two in step.
export const COLOR_TOKENS = {
  '--surface': '#ffffff',
  '--surface-raised': '#ffffff',
  '--surface-sunken': '#f8f9fa',
  '--surface-overlay': '#f1f3f4',
  '--surface-hover': '#f1f3f4',
  '--on-surface': '#202124',
  '--on-surface-muted': '#5f6368',
  '--border': '#dadce0',
  '--border-strong': '#80868b',
  '--primary': '#1a73e8',
  '--primary-hover': '#1557b0',
  '--on-primary': '#ffffff',
  '--primary-container': '#e8f0fe',
  '--on-primary-container': '#174ea6',
  '--danger': '#d93025',
  '--danger-hover': '#b31412',
  '--on-danger': '#ffffff',
  '--danger-text': '#c5221f',
  '--danger-container': '#fce8e6',
  '--on-danger-container': '#a50e0e',
  '--warning-container': '#fcecb5',
  '--on-warning-container': '#5c3c00',
  '--success-container': '#e6f4ea',
  '--on-success-container': '#137333',
  '--focus-ring': '#1a73e8',
  '--label-fg': '#174ea6',
  '--label-bg': '#e8f0fe',
  '--live-fg': '#0d652d',
  '--live-bg': '#e6f4ea',
  '--replay-fg': '#5b2a9e',
  '--replay-bg': '#f3e8fd',
  '--synthetic-fg': '#5c3c00',
  '--synthetic-bg': '#fcecb5',
  '--simulated-fg': '#174ea6',
  '--simulated-bg': '#e8f0fe',
  '--spin-navy': '#0b1437',
  '--spin-cyan': '#22d3ee',
  '--spin-sky': '#0ea5e9',
  '--spin-blue': '#2563eb',
  '--spin-indigo': '#4338ca',
  '--spin-lane': '#e0f2fe',
  '--spin-star': '#ffffff',
  '--spin-star-edge': '#c4b5fd',
  '--spin-glow': '#60a5fa',
  '--map-overlay-bg': '#ffffff',
  '--map-overlay-fg': '#202124',
  '--map-overlay-border': '#dadce0',
} as const;
export type ColorTokenName = keyof typeof COLOR_TOKENS;
export const FOCUS_OUTLINE_WIDTH_PX = 2;
export const FOCUS_OUTLINE_OFFSET_PX = 2;

/** Minimum WCAG 2.2 contrast per kind of pair: 1.4.3 for text, 1.4.11 for UI components. */
export const TEXT_MIN_CONTRAST = 4.5;
export const UI_MIN_CONTRAST = 3;

/** Every foreground/background pair the design system renders as text. */
export const TEXT_PAIRS: readonly (readonly [ColorTokenName, ColorTokenName])[] = [
  ...(
    [
      '--surface',
      '--surface-raised',
      '--surface-sunken',
      '--surface-overlay',
      '--surface-hover',
    ] as const
  ).map((bg) => ['--on-surface', bg] as const),
  ...(['--surface', '--surface-raised', '--surface-sunken', '--surface-overlay'] as const).map(
    (bg) => ['--on-surface-muted', bg] as const,
  ),
  ...(['--surface', '--surface-raised', '--surface-sunken'] as const).map(
    (bg) => ['--danger-text', bg] as const,
  ),
  ...(['--surface', '--surface-raised'] as const).map((bg) => ['--primary', bg] as const),
  ...(['--surface', '--surface-raised', '--surface-sunken', '--surface-overlay'] as const).map(
    (bg) => ['--on-primary-container', bg] as const,
  ),
  ['--on-primary', '--primary'],
  ['--on-primary', '--primary-hover'],
  ['--on-primary-container', '--primary-container'],
  ['--on-danger', '--danger'],
  ['--on-danger', '--danger-hover'],
  ['--on-danger-container', '--danger-container'],
  ['--on-warning-container', '--warning-container'],
  ['--on-success-container', '--success-container'],
  ['--label-fg', '--label-bg'],
  ['--live-fg', '--live-bg'],
  ['--replay-fg', '--replay-bg'],
  ['--synthetic-fg', '--synthetic-bg'],
  ['--simulated-fg', '--simulated-bg'],
  ['--map-overlay-fg', '--map-overlay-bg'],
  ['--on-surface-muted', '--map-overlay-bg'],
];
/** Pairs that are not text: the focus ring and form-control borders against their surfaces. */
export const UI_PAIRS: readonly (readonly [ColorTokenName, ColorTokenName])[] = [
  ...(['--surface', '--surface-raised', '--surface-sunken', '--map-overlay-bg'] as const).map(
    (bg) => ['--focus-ring', bg] as const,
  ),
  ...(['--surface', '--surface-raised', '--surface-sunken'] as const).map(
    (bg) => ['--border-strong', bg] as const,
  ),
  // Spín logo: every drawn part against the navy square it sits on. --spin-indigo is the dark end
  // of the blue tile gradients and is not listed: the tile edge is carried by the road-edge strokes.
  ...(
    [
      '--spin-cyan',
      '--spin-sky',
      '--spin-blue',
      '--spin-lane',
      '--spin-star',
      '--spin-star-edge',
    ] as const
  ).map((fg) => [fg, '--spin-navy'] as const),
];
