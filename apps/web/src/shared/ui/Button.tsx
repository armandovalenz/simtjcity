// Button (ADR-012). Native <button>; the visible focus ring comes from `:focus-visible` in the
// base tokens, so keyboard focus is never hidden.
import type { ComponentProps, ReactElement } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger';

const BASE =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-4 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60';

const VARIANT: Readonly<Record<ButtonVariant, string>> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover border border-transparent',
  secondary: 'bg-overlay text-on-surface border border-line-strong hover:bg-line',
  danger: 'bg-danger text-on-danger hover:bg-danger-hover border border-transparent',
};

export function buttonClass(variant: ButtonVariant = 'secondary', extra?: string): string {
  return cx(BASE, VARIANT[variant], extra);
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
}

export function Button({
  variant = 'secondary',
  type = 'button',
  className,
  ...rest
}: ButtonProps): ReactElement {
  return <button type={type} className={buttonClass(variant, className)} {...rest} />;
}
