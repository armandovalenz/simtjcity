// Small inline SVG icons for the overlay controls. Decorative: every button that uses one carries
// its own accessible name, so the icon is `aria-hidden` and never the only cue.
import type { ReactElement } from 'react';

const PATHS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  stepBack: 'M6 6h2v12H6zM9.5 12 18 6v12z',
  stepForward: 'M16 6h2v12h-2zM6 18V6l8.5 6z',
  restart: 'M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2zM17 17H7v-3l-4 4 4 4v-3h12v-6h-2z',
  fullscreen: 'M5 5h5v2H7v3H5zM14 5h5v5h-2V7h-3zM5 14h2v3h3v2H5zM17 14h2v5h-5v-2h3z',
  exitFullscreen: 'M8 5h2v5H5V8h3zM14 5h2v3h3v2h-5zM5 14h5v5H8v-3H5zM14 14h5v2h-3v3h-2z',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronRight: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronUp: 'M6 15l6-6 6 6',
  arrowUp: 'M12 5l-6 7h4v7h4v-7h4z',
  arrowDown: 'M12 19l6-7h-4V5h-4v7H6z',
  arrowLeft: 'M5 12l7-6v4h7v4h-7v4z',
  arrowRight: 'M19 12l-7 6v-4H5v-4h7V6z',
  rotateLeft: 'M12 5a7 7 0 1 1-7 7H3l3.5-4L10 12H7a5 5 0 1 0 5-5z',
  rotateRight: 'M12 5a7 7 0 1 0 7 7h2l-3.5-4L14 12h3a5 5 0 1 1-5-5z',
  tiltUp: 'M12 7l-7 8h14zM5 18h14v2H5z',
  tiltDown: 'M12 17l7-8H5zM5 4h14v2H5z',
  zoomIn: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  zoomOut: 'M5 11h14v2H5z',
  reset: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 2h2v4h-2zM11 18h2v4h-2zM2 11h4v2H2zM18 11h4v2h-4z',
  help: 'M11 18h2v-2h-2zm1-16a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-14a4 4 0 0 0-4 4h2a2 2 0 1 1 4 0c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5a4 4 0 0 0-4-4z',
  info: 'M11 7h2v2h-2zM11 11h2v6h-2zM12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
  success: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  warning: 'M1 21h22L12 2zM13 18h-2v-2h2zm0-4h-2v-4h2z',
  error: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-2h2zm0-4h-2V7h2z',
  close: 'M6 6l12 12M18 6 6 18',
  layers:
    'M12 3 2 8l10 5 10-5zM4.6 12 2 13.3l10 5 10-5L19.4 12 12 15.7zM4.6 16.5 2 17.8l10 5 10-5-2.6-1.3L12 20.2z',
  camera:
    'M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4zM12 17a4 4 0 1 1 0-8 4 4 0 0 1 0 8z',
} as const;

export type IconName = keyof typeof PATHS;

const STROKE_ONLY: ReadonlySet<IconName> = new Set<IconName>([
  'chevronLeft',
  'chevronRight',
  'chevronDown',
  'chevronUp',
  'close',
]);

export function Icon({ name, size = 18 }: { name: IconName; size?: number }): ReactElement {
  const stroke = STROKE_ONLY.has(name);
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={stroke ? 'none' : 'currentColor'}
      stroke={stroke ? 'currentColor' : 'none'}
      strokeWidth={stroke ? 2 : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
