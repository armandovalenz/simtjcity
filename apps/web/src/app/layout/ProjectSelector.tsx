// Project selector (design 01 app bar): shows the current project and links to the project list,
// which is the one place a project is chosen. A link, not a menu, so it needs no extra keyboard
// handling.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';

export function ProjectSelector({ name }: { readonly name: string | null }): ReactElement {
  const t = useT();
  return (
    <Link
      to="/projects"
      className="inline-flex min-h-9 max-w-xs items-center gap-2 rounded-md border border-line px-3 text-sm font-medium text-on-surface no-underline hover:bg-overlay"
    >
      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className="size-4 shrink-0">
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          d="M3 6h7l2 2h9v11H3V6Z"
          strokeLinejoin="round"
        />
      </svg>
      <span className="truncate">{name ?? t('projects.pickerHeading')}</span>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className="size-3 shrink-0">
        <path fill="none" stroke="currentColor" strokeWidth="2" d="M6 9l6 6 6-6" />
      </svg>
      <span className="sr-only">{t('nav.changeProject')}</span>
    </Link>
  );
}
