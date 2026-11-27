// The Spín logo: a four-way road intersection. Four gradient tiles are rounded on their outer
// corners and cut by a concave quarter circle at their inner corners, so the gaps between them
// form two crossing roads with curved corners. Bright edge strokes (with a soft glow) run along
// the road edges, dashed lane marks run down the middle of both roads, and a large four-point star
// with a radial glow sits at the crossing. Below 28 px the lane dashes are dropped so the mark
// stays legible. A plain, self-contained SVG with no external assets. Pass `label` for a
// standalone image; omit it when text next to the logo already names it, and the SVG is hidden
// from assistive technology. Colors come from the `--spin-*` tokens in `a11y/tokens.css`; `var()`
// does not work in an SVG presentation attribute, so they are applied through `style`. The glow
// pulses only under `prefers-reduced-motion: no-preference` (see `a11y/base.css`).
import { useId, type ReactElement } from 'react';
export interface SpinLogoProps {
  /** Accessible name. When absent the logo is decorative (`aria-hidden`). */
  readonly label?: string;
  /** Pixel size of the square drawing. Default 40. */
  readonly size?: number;
  /** Draw the dark navy rounded square behind the intersection. Default true. */
  readonly framed?: boolean;
  readonly className?: string;
  /** `thinking` shows the heartbeat star and radiating rings (a chat request is in flight). */
  readonly state?: 'idle' | 'thinking';
}
/** Below this pixel size the lane dashes are left out. */
export const LANE_MIN_SIZE = 28;
// Top-left tile in a 64-unit box: x and y from 4 to 28. Outer corner radius 8, road-mouth corners
// radius 2.5, and a quarter-circle cut of radius 6 centered on the inner corner (28, 28). The
// other three tiles are mirrors of it across x = 32 and y = 32.
const TILE =
  'M12 4H25.5A2.5 2.5 0 0 1 28 6.5V22A6 6 0 0 1 22 28H6.5A2.5 2.5 0 0 1 4 25.5V12A8 8 0 0 1 12 4Z';
// The road-edge side of the same tile: down the vertical road, around the cut, along the horizontal one.
const EDGE = 'M28 5V22A6 6 0 0 1 22 28H5';
const TILES = [
  { key: 'tl', kind: 'cyan', transform: undefined },
  { key: 'tr', kind: 'blue', transform: 'translate(64 0) scale(-1 1)' },
  { key: 'bl', kind: 'blue', transform: 'translate(0 64) scale(1 -1)' },
  { key: 'br', kind: 'cyan', transform: 'translate(64 64) scale(-1 -1)' },
] as const;
// Large four-point star, 19.2 units wide (30% of the logo), with concave sides.
const STAR = 'M32 22.4Q33.6 30.4 41.6 32Q33.6 33.6 32 41.6Q30.4 33.6 22.4 32Q30.4 30.4 32 22.4Z';
export function SpinLogo({
  label,
  size = 40,
  framed = true,
  className,
  state = 'idle',
}: SpinLogoProps): ReactElement {
  const raw = useId().replace(/:/g, '');
  const cyanId = `spin-cyan-${raw}`;
  const blueId = `spin-blue-${raw}`;
  const starId = `spin-star-${raw}`;
  const glowId = `spin-glow-${raw}`;
  const blurId = `spin-blur-${raw}`;
  const labelled = label !== undefined && label !== '';
  const lanes = size >= LANE_MIN_SIZE;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      data-testid="spin-logo"
      data-state={state}
      {...(labelled
        ? { role: 'img', 'aria-label': label }
        : { 'aria-hidden': true, focusable: 'false' })}
    >
      <defs>
        <linearGradient id={cyanId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--spin-cyan)' }} />
          <stop offset="1" style={{ stopColor: 'var(--spin-sky)' }} />
        </linearGradient>
        <linearGradient id={blueId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--spin-blue)' }} />
          <stop offset="1" style={{ stopColor: 'var(--spin-indigo)' }} />
        </linearGradient>
        <radialGradient id={starId} cx="50%" cy="50%" r="50%">
          <stop offset="0" style={{ stopColor: 'var(--spin-star)' }} />
          <stop offset="0.45" style={{ stopColor: 'var(--spin-star)' }} />
          <stop offset="1" style={{ stopColor: 'var(--spin-star-edge)' }} />
        </radialGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0" style={{ stopColor: 'var(--spin-glow)', stopOpacity: 0.95 }} />
          <stop offset="1" style={{ stopColor: 'var(--spin-glow)', stopOpacity: 0 }} />
        </radialGradient>
        <filter id={blurId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
      </defs>
      {framed ? <rect width="64" height="64" rx="14" style={{ fill: 'var(--spin-navy)' }} /> : null}
      {TILES.map((tile) => (
        <g key={tile.key} data-tile={tile.key} transform={tile.transform}>
          <path d={TILE} fill={`url(#${tile.kind === 'cyan' ? cyanId : blueId})`} />
        </g>
      ))}
      {/* Road edges: a blurred copy for the glow, then the crisp stroke */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {TILES.map((tile) => (
          <g key={tile.key} transform={tile.transform} data-edge={tile.key}>
            <path
              d={EDGE}
              strokeWidth="2.4"
              opacity="0.7"
              filter={`url(#${blurId})`}
              style={{ stroke: tile.kind === 'cyan' ? 'var(--spin-cyan)' : 'var(--spin-glow)' }}
            />
            <path
              d={EDGE}
              strokeWidth="1.1"
              style={{ stroke: tile.kind === 'cyan' ? 'var(--spin-cyan)' : 'var(--spin-glow)' }}
            />
          </g>
        ))}
      </g>
      {/* Dashed lane marks down the middle of both roads (dropped at small sizes) */}
      {lanes ? (
        <g
          data-testid="spin-lanes"
          style={{ stroke: 'var(--spin-lane)' }}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeDasharray="2.4 3.4"
        >
          <line x1="32" y1="4.5" x2="32" y2="59.5" />
          <line x1="4.5" y1="32" x2="59.5" y2="32" />
        </g>
      ) : null}
      {state === 'thinking' ? (
        <g data-testid="spin-rings" fill="none" strokeWidth="1.2">
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              className="spin-ring"
              cx="32"
              cy="32"
              r="10"
              style={{ stroke: 'var(--spin-glow)', animationDelay: `${String(i * 0.4)}s` }}
            />
          ))}
        </g>
      ) : null}
      <circle className="spin-glow-pulse" cx="32" cy="32" r="19" fill={`url(#${glowId})`} />
      <g className="spin-star">
        <path d={STAR} fill={`url(#${starId})`} filter={`url(#${blurId})`} opacity="0.6" />
        <path d={STAR} fill={`url(#${starId})`} />
      </g>
    </svg>
  );
}
