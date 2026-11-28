// Skip link (Requirement 10.2): the first focusable element, to `#main`.
import type { MouseEvent, ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';

export function SkipLink(): ReactElement {
  const t = useT();
  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    event.preventDefault();
    document.getElementById('main')?.focus();
  };
  return (
    <a
      href="#main"
      onClick={onClick}
      className="sr-only rounded-md bg-primary px-4 py-2 text-on-primary focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-(--z-toast) focus:text-on-primary"
    >
      {t('common.skipToMain')}
    </a>
  );
}
