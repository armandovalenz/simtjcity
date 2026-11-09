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
    <a href="#main" onClick={onClick}>
      {t('common.skipToMain')}
    </a>
  );
}
