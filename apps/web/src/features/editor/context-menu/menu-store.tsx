// The open context menu (Requirement 32): which item, where, and what to focus when it closes. UI
// state like the active tool, so it lives beside the session, not in the reducer. The provider also
// holds the anchor lookup the map registers, so a key press can open the menu next to the item.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useTool } from '../panels/tool-context';
import { useEditorStore } from '../session/store';
import type { MenuTarget } from './menu-model';
import { selectionKey, targetOfState } from './menu-target';
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface OpenMenu {
  readonly target: MenuTarget;
  /** Viewport position (client coordinates) of the menu's top left corner before clamping. */
  readonly at: Point;
  readonly source: 'pointer' | 'keyboard';
  /** `selectionKey` when the menu opened: another selection closes it. */
  readonly selectionKey: string;
  /** Focus goes back here on close, when it is still in the document. */
  readonly returnFocus: HTMLElement | null;
}
export type AnchorLookup = (target: MenuTarget) => Point | null;
interface MenuStoreValue {
  readonly open: OpenMenu | null;
  readonly openMenu: (menu: Omit<OpenMenu, 'selectionKey' | 'returnFocus'>) => void;
  /** Opens the menu of the selected item next to it; false when nothing is selected. */
  readonly openFromKeyboard: () => boolean;
  readonly close: (options?: { readonly restoreFocus?: boolean }) => void;
  readonly registerAnchors: (lookup: AnchorLookup | null) => void;
}
const NO_OP: MenuStoreValue = {
  open: null,
  openMenu: () => undefined,
  openFromKeyboard: () => false,
  close: () => undefined,
  registerAnchors: () => undefined,
};
const Ctx = createContext<MenuStoreValue>(NO_OP);
/** Where the menu goes when the item has no place on screen: under the Inspector heading. */
function inspectorAnchor(): Point {
  const heading = document.getElementById('ed-inspector-h');
  const box = heading?.getBoundingClientRect();
  return box === undefined ? { x: 16, y: 16 } : { x: box.left, y: box.bottom };
}
export function ContextMenuProvider(props: { readonly children: ReactNode }): ReactElement {
  const store = useEditorStore();
  // The bus route chosen on the map or in the route editor is a menu item too (#308).
  const { activeRouteId } = useTool();
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const openRef = useRef<OpenMenu | null>(null);
  openRef.current = open;
  const anchors = useRef<AnchorLookup | null>(null);
  const openMenu = useCallback(
    (menu: Omit<OpenMenu, 'selectionKey' | 'returnFocus'>) => {
      const active = document.activeElement;
      setOpen({
        ...menu,
        selectionKey: selectionKey(store.getState()),
        returnFocus: active instanceof HTMLElement ? active : null,
      });
    },
    [store],
  );
  const openFromKeyboard = useCallback((): boolean => {
    const state = store.getState();
    if (state.load.kind !== 'ready' || state.mode === 'picker') return false;
    const target = targetOfState(state, activeRouteId);
    if (target === null) return false;
    openMenu({
      target,
      at: anchors.current?.(target) ?? inspectorAnchor(),
      source: 'keyboard',
    });
    return true;
  }, [store, openMenu, activeRouteId]);
  const close = useCallback((options?: { readonly restoreFocus?: boolean }) => {
    const current = openRef.current;
    if (current === null) return;
    setOpen(null);
    if (options?.restoreFocus !== false) {
      const back = current.returnFocus;
      if (back !== null && back.isConnected) back.focus();
    }
  }, []);
  const registerAnchors = useCallback((lookup: AnchorLookup | null) => {
    anchors.current = lookup;
  }, []);
  const value = useMemo(
    () => ({ open, openMenu, openFromKeyboard, close, registerAnchors }),
    [open, openMenu, openFromKeyboard, close, registerAnchors],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}
export function useContextMenu(): MenuStoreValue {
  return useContext(Ctx);
}
/** Pure: whether `event` is the key press that asks for the context menu of the selected item. */
export function isMenuKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}): boolean {
  if (event.key === 'ContextMenu') return !event.ctrlKey && !event.altKey && !event.metaKey;
  return event.key === 'F10' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
}
