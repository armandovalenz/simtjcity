// Visible, dismissible statement that the map is showing routes the AI Helper named. Text, not
// color: it lists the route names and has a "Clear" button. Escape anywhere also clears it.
import { useEffect, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useRouteHighlight } from './route-highlight-store';

export function RouteHighlightNotice(): ReactElement | null {
  const t = useEditorT();
  const { routeIds, names, clear } = useRouteHighlight();
  const active = routeIds.length > 0;

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [active, clear]);

  if (!active) return null;
  return (
    <div
      role="status"
      data-testid="route-highlight-notice"
      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-sm"
    >
      <span>{t('editor.helper.routesShown', { names: names.join(', ') })}</span>
      <button type="button" className="rounded border border-line px-2 py-1" onClick={clear}>
        {t('editor.helper.routesClear')}
      </button>
    </div>
  );
}
