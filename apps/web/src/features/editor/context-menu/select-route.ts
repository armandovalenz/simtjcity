// Choosing a bus route from the map (#308): the route becomes the tool context's `activeRouteId`,
// which the route editor shows and the Helper context publishes as `selectedTransitRouteIds`.
// The choice is announced, like any other map selection.
import { useCallback } from 'react';
import { announce } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useTool } from '../panels/tool-context';
import { useEditorStore } from '../session/store';
import { targetLabel } from './menu-target';
export function useSelectRoute(): (routeId: string) => void {
  const { setActiveRouteId } = useTool();
  const store = useEditorStore();
  const te = useEditorT();
  return useCallback(
    (routeId: string): void => {
      setActiveRouteId(routeId);
      const name = targetLabel(store.getState(), { kind: 'route', id: routeId }, te);
      announce(te('editor.menu.announce.routeSelected', { name }));
    },
    [setActiveRouteId, store, te],
  );
}
