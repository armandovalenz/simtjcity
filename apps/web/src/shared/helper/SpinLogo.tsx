// The Spín logo: the "interlocking rainbow knot" emblem (four bands, cyan, azure, royal blue and
// violet, around a cyan four-point star), shipped as two transparent WebP files cropped to the
// emblem (the star sits at the exact image center) that Vite bundles and hashes. The browser picks the 128 px or 512 px
// file from `srcSet` for the rendered size and the screen density. The image is clipped to a
// rounded square. Pass `label` for a standalone image; omit it when text next to the logo already
// names it, and the image gets an empty alt and `aria-hidden`.
// In the `thinking` state a "search heartbeat" overlay sits on top of the image: a glow on the
// star (the star is at the exact image center) and rings that radiate out and fade. Its styles
// and reduced-motion handling are in `a11y/base.css`. Idle is still.
import type { CSSProperties, ReactElement } from 'react';
import logo128 from './assets/spin-logo-128.webp';
import logo512 from './assets/spin-logo-512.webp';
export interface SpinLogoProps {
  /** Accessible name. When absent the logo is decorative (`aria-hidden`). */
  readonly label?: string;
  /** Pixel size of the square image. Default 40. */
  readonly size?: number;
  /** Clip the image to a rounded square. Default true; false leaves square corners. */
  readonly framed?: boolean;
  readonly className?: string;
  /** `thinking` shows the heartbeat glow and radiating rings (a chat request is in flight). */
  readonly state?: 'idle' | 'thinking';
  /** Slow idle hue drift. For the floating launcher only; static text contexts leave it off. */
  readonly drift?: boolean;
}
const RING_COUNT = 3;
export function SpinLogo({
  label,
  size = 40,
  framed = true,
  className,
  state = 'idle',
  drift = false,
}: SpinLogoProps): ReactElement {
  const labelled = label !== undefined && label !== '';
  const style: CSSProperties = {
    position: 'relative',
    display: 'inline-block',
    flexShrink: 0,
    width: size,
    height: size,
    overflow: 'hidden',
    borderRadius: framed ? '22%' : 0,
    verticalAlign: 'middle',
  };
  const thinking = state === 'thinking';
  const image = (
    <img
      src={logo512}
      srcSet={`${logo128} 128w, ${logo512} 512w`}
      sizes={`${String(size)}px`}
      width={size}
      height={size}
      alt={labelled ? label : ''}
      {...(labelled ? {} : { 'aria-hidden': true })}
      draggable={false}
      style={{ display: 'block', width: '100%', height: '100%' }}
    />
  );
  const shifted =
    drift || thinking ? (
      <span className="spin-hue-think" data-active={thinking ? 'true' : 'false'}>
        {image}
      </span>
    ) : (
      image
    );
  return (
    <span className={className} style={style} data-testid="spin-logo" data-state={state}>
      {drift ? <span className="spin-hue-idle">{shifted}</span> : shifted}
      {state === 'thinking' ? (
        <span
          data-testid="spin-thinking"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
        >
          {Array.from({ length: RING_COUNT }, (_, i) => (
            <span
              key={i}
              className="spin-ring"
              style={{ pointerEvents: 'none', animationDelay: `${String(i * 0.4)}s` }}
            />
          ))}
          <span className="spin-glow-pulse" style={{ pointerEvents: 'none' }} />
        </span>
      ) : null}
    </span>
  );
}
