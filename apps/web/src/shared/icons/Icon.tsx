// Icon: one inline SVG per name from the vendored Lucide subset (`icon-data.ts`). Decorative by
// default (`aria-hidden`, not focusable). Pass `aria-label` to make a standalone informative icon;
// icons next to text or inside an IconButton stay decorative.
import type { ReactElement, SVGProps } from 'react';
import { cx } from '../ui/cx';
import { ICON_DATA, type IconName } from './icon-data';
export type IconSize = 14 | 16 | 18 | 20 | 24;
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name' | 'size' | 'children'> {
  readonly name: IconName;
  /** Pixel size of the square icon. Default 16 (dense UI); 18 and 20 for toolbars and headers. */
  readonly size?: IconSize;
  /** Stroke width on the 24 grid. Default 2; Lucide recommends 1.5 to 2. */
  readonly strokeWidth?: number;
  /**
   * `heartbeat` draws the icon's lines left to right with a gentle double beat while something is
   * in progress (`a11y/in-progress.css`). Meant for the `activity` icon. Static under reduced
   * motion. Decorative: keep the status text next to it.
   */
  readonly animate?: 'heartbeat';
}
export function Icon({
  name,
  size = 16,
  strokeWidth = 2,
  animate,
  className,
  ...rest
}: IconProps): ReactElement {
  const labelled = rest['aria-label'] !== undefined;
  const shapes = ICON_DATA[name];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={name}
      className={cx('shrink-0', animate === 'heartbeat' && 'icon-heartbeat', className)}
      data-animate={animate}
      {...(labelled ? { role: 'img' } : { 'aria-hidden': true, focusable: 'false' })}
      {...rest}
    >
      {shapes.map(([tag, attrs], index) => {
        const Tag = tag;
        return (
          <Tag key={index} {...attrs} {...(animate === 'heartbeat' ? { pathLength: 1 } : {})} />
        );
      })}
    </svg>
  );
}
