// InProgressIcon: the shared heartbeat for any in-progress state. The `activity` icon with the
// drawing pulse line and double beat, plus a soft ring that fades outward (`a11y/in-progress.css`).
// Decorative (aria-hidden); the status text next to it is the accessible signal. Static under
// `prefers-reduced-motion: reduce`. Inherits `currentColor`, so it works on a blue chip or button.
import type { ReactElement } from 'react';
import { Icon, type IconSize } from './Icon';
export interface InProgressIconProps {
  readonly size?: IconSize;
  /** Extra classes for the wrapper, e.g. a color. */
  readonly className?: string;
}
export function InProgressIcon({ size = 16, className }: InProgressIconProps): ReactElement {
  return (
    <span className={className === undefined ? 'hb-wrap' : `hb-wrap ${className}`} data-in-progress>
      <Icon name="activity" size={size} animate="heartbeat" />
    </span>
  );
}
