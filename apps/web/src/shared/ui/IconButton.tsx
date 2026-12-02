// IconButton: an icon-only <button>. `label` is both the tooltip text and the accessible name
// (`aria-label`), so the two cannot drift. Every icon-only control must use this or `Tooltip`.
import type { ComponentProps, ReactElement } from 'react';
import { Icon, type IconSize } from '../icons/Icon';
import type { IconName } from '../icons/icon-data';
import { cx } from './cx';
import { Tooltip, type TooltipSide } from './Tooltip';
export type IconButtonVariant = 'ghost' | 'secondary' | 'primary' | 'danger';
const VARIANT: Readonly<Record<IconButtonVariant, string>> = {
  ghost: 'border border-transparent text-on-surface hover:bg-hover',
  secondary: 'border border-line bg-surface text-primary hover:bg-primary-container',
  primary: 'border border-transparent bg-primary text-on-primary hover:bg-primary-hover',
  danger: 'border border-transparent bg-danger text-on-danger hover:bg-danger-hover',
};
export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'children'> {
  readonly icon: IconName;
  /** Action name, translated. Used as tooltip text and `aria-label`. */
  readonly label: string;
  readonly variant?: IconButtonVariant;
  readonly iconSize?: IconSize;
  readonly side?: TooltipSide;
}
export function IconButton({
  icon,
  label,
  variant = 'ghost',
  iconSize = 18,
  side,
  type = 'button',
  className,
  ...rest
}: IconButtonProps): ReactElement {
  return (
    <Tooltip label={label} {...(side === undefined ? {} : { side })}>
      <button
        type={type}
        aria-label={label}
        className={cx(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-60',
          VARIANT[variant],
          className,
        )}
        {...rest}
      >
        <Icon name={icon} size={iconSize} />
      </button>
    </Tooltip>
  );
}
