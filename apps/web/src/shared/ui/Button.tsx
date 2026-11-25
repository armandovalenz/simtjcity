// Button (ADR-012). Native <button>; the visible focus ring comes from `:focus-visible` in the
// base tokens, so keyboard focus is never hidden.
import type { ComponentProps, ReactElement } from 'react';
import { Icon } from '../icons/Icon';
import type { IconName } from '../icons/icon-data';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger';

const BASE =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-6 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60';

const VARIANT: Readonly<Record<ButtonVariant, string>> = {
  primary:
    'bg-primary text-on-primary hover:bg-primary-hover hover:shadow-raised border border-transparent',
  secondary: 'bg-surface text-primary border border-line hover:bg-primary-container',
  danger:
    'bg-danger text-on-danger hover:bg-danger-hover hover:shadow-raised border border-transparent',
};

export function buttonClass(variant: ButtonVariant = 'secondary', extra?: string): string {
  return cx(BASE, VARIANT[variant], extra);
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  /** Optional leading icon, decorative: the text label stays the accessible name. */
  icon?: IconName;
}

export function Button({
  variant = 'secondary',
  type = 'button',
  className,
  icon,
  children,
  ...rest
}: ButtonProps): ReactElement {
  return (
    <button type={type} className={buttonClass(variant, className)} {...rest}>
      {icon === undefined ? null : <Icon name={icon} />}
      {children}
    </button>
  );
}
