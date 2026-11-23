// useTransitRoutes: the one state holder for the transit reference layer. It joins the UI state
// (on/off, hidden operators, selection) with the lazy catalog loader, and makes the screen reader
// announcements for the toggle and for a selection.
import { useCallback, useReducer } from 'react';
import { announce } from '../a11y/announce';
import { useT } from '../i18n/i18n';
import {
  INITIAL_TRANSIT_UI_STATE,
  transitUiReducer,
  type TransitSelection,
  type TransitUiState,
} from './transit-visibility';
import {
  useTransitCatalog,
  type UseTransitCatalog,
  type UseTransitCatalogOptions,
} from './use-transit-catalog';

export interface TransitRoutesController {
  ui: TransitUiState;
  catalog: UseTransitCatalog;
  setEnabled: (enabled: boolean) => void;
  setOperatorVisible: (operator: string, visible: boolean) => void;
  showAllOperators: () => void;
  /** `name` is announced to screen readers. */
  select: (selection: TransitSelection | null, name?: string) => void;
}

export function useTransitRoutes(
  options: Omit<UseTransitCatalogOptions, 'enabled'> = {},
): TransitRoutesController {
  const t = useT();
  const [ui, dispatch] = useReducer(transitUiReducer, INITIAL_TRANSIT_UI_STATE);
  const catalog = useTransitCatalog({ ...options, enabled: ui.enabled });

  const setEnabled = useCallback(
    (enabled: boolean) => {
      dispatch({ type: 'setEnabled', enabled });
      announce(t(enabled ? 'map.transit.on' : 'map.transit.off'));
    },
    [t],
  );
  const setOperatorVisible = useCallback((operator: string, visible: boolean) => {
    dispatch({ type: 'setOperatorVisible', operator, visible });
  }, []);
  const showAllOperators = useCallback(() => {
    dispatch({ type: 'showAllOperators' });
  }, []);
  const select = useCallback(
    (selection: TransitSelection | null, name?: string) => {
      dispatch({ type: 'select', selection });
      if (selection !== null && name !== undefined) {
        announce(t('map.transit.selected', { name }));
      }
    },
    [t],
  );

  return { ui, catalog, setEnabled, setOperatorVisible, showAllOperators, select };
}
