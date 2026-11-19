// Panel and PageHeader (ADR-012): raised card on the surface, and the page title block.
import type { HTMLAttributes, ReactElement, ReactNode } from 'react';
import { cx } from './cx';

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'article';
}

export function Panel({ as: Tag = 'section', className, ...rest }: PanelProps): ReactElement {
  return (
    <Tag
      className={cx('rounded-lg border border-line bg-raised p-5 hover:shadow-raised', className)}
      {...rest}
    />
  );
}

export interface PageHeaderProps {
  /** The page's <h1>. */
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned actions, e.g. a primary Button. */
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps): ReactElement {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="m-0 break-words">{title}</h1>
        {description === undefined ? null : <p className="mt-1 text-muted">{description}</p>}
      </div>
      {actions === undefined ? null : <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Width-limited, padded page body for app pages. Feature views that need the full width, such as
 *  the map, do not use it. */
export function PageContainer({
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement>): ReactElement {
  return <div className={cx('mx-auto w-full max-w-5xl px-6 py-8', className)} {...rest} />;
}
