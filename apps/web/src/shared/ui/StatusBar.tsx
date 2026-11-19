// StatusBar (design 02/03/05 bottom bar): a slim strip for page-level facts such as the cursor
// position or a synthetic-data note. Not a live region; announce through the shell's one
// Live_Region. Place it as the last child of a full-height page (see `LayoutShell fullHeight`).
import type { HTMLAttributes, ReactElement } from 'react';
import { cx } from './cx';

export interface StatusBarProps extends HTMLAttributes<HTMLDivElement> {
  /** The translated accessible name of the group. */
  label: string;
}

export function StatusBar({ label, className, ...rest }: StatusBarProps): ReactElement {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        'flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-surface px-4 py-1 text-xs text-muted',
        className,
      )}
      {...rest}
    />
  );
}
