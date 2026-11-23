// Breadcrumb trail (design 01/02 headers). The last item is the current page.
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon } from '../icons/Icon';

export interface BreadcrumbItem {
  label: ReactNode;
  /** Omitted on the current page. */
  to?: string;
}

export function Breadcrumb({
  label,
  items,
}: {
  /** The translated accessible name of the <nav>. */
  label: string;
  items: readonly BreadcrumbItem[];
}): ReactElement {
  return (
    <nav aria-label={label} className="mb-1 text-sm text-muted">
      <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        {items.map((item, index) => (
          <li key={index} className="flex min-w-0 items-center gap-1">
            {index === 0 ? null : <Icon name="chevron-right" size={14} />}
            {item.to === undefined ? (
              <span aria-current="page" className="min-w-0 break-words text-on-surface">
                {item.label}
              </span>
            ) : (
              <Link to={item.to}>{item.label}</Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
