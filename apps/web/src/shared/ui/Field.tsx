// TextField and SelectField (ADR-012): a visible <label> bound to its control with `htmlFor`,
// so every control has an accessible name. Error text goes in `error`; pass its `errorId` and set
// `aria-describedby` yourself when the control has one.
import {
  useId,
  type InputHTMLAttributes,
  type Ref,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { cx } from './cx';

export const CONTROL_CLASS =
  'block min-h-9 w-full rounded-md border border-line-strong bg-surface px-3 py-1.5 text-sm text-on-surface hover:border-on-surface placeholder:text-muted aria-[invalid=true]:border-danger-text disabled:opacity-60';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: ReactNode;
  hint?: ReactNode;
  /** Rendered after the control, e.g. `FieldErrorText`. */
  error?: ReactNode;
  containerClassName?: string;
  /** React 19 passes `ref` as a prop. */
  ref?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  hint,
  error,
  id,
  className,
  containerClassName,
  ...rest
}: TextFieldProps): ReactElement {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <div className={cx('flex flex-col gap-1', containerClassName)}>
      <label htmlFor={inputId} className="text-sm font-medium text-on-surface">
        {label}
      </label>
      {hint === undefined ? null : <span className="text-xs text-muted">{hint}</span>}
      <input id={inputId} className={cx(CONTROL_CLASS, className)} {...rest} />
      {error === undefined || error === null ? null : (
        <span className="text-xs text-danger-text">{error}</span>
      )}
    </div>
  );
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  error?: ReactNode;
  /** Lays the label beside the control (header language switcher). */
  inline?: boolean;
  containerClassName?: string;
}

export function SelectField({
  label,
  error,
  inline = false,
  id,
  className,
  containerClassName,
  children,
  ...rest
}: SelectFieldProps): ReactElement {
  const generated = useId();
  const selectId = id ?? generated;
  return (
    <div
      className={cx(inline ? 'flex items-center gap-2' : 'flex flex-col gap-1', containerClassName)}
    >
      <label htmlFor={selectId} className="text-sm font-medium text-on-surface">
        {label}
      </label>
      <select id={selectId} className={cx(CONTROL_CLASS, inline && 'w-auto', className)} {...rest}>
        {children}
      </select>
      {error === undefined || error === null ? null : (
        <span className="text-xs text-danger-text">{error}</span>
      )}
    </div>
  );
}
