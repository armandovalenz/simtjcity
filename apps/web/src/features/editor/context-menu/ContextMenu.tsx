// ContextMenu view (Requirement 32): the WAI-ARIA menu pattern with one submenu ("Ask Spín").
// Focus moves into the menu and stays on one item at a time (roving, `tabIndex={-1}` everywhere):
// Up and Down move, Home and End jump, Right opens the Spín submenu, Left and Escape step back,
// Enter and Space run the item. A disabled item is `aria-disabled`, still focusable, and names its
// reason through `aria-describedby`. The menu is positioned in client coordinates and kept inside
// the viewport. It owns no editing logic: it shows a `MenuModel` and reports what was chosen.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../../shared';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import type { ActionId, DisabledReason, MenuItem, MenuModel } from './menu-model';
import type { Point } from './menu-store';
export const ACTION_LABEL: Readonly<Record<ActionId, EditorMessageKey>> = {
  reverse: 'editor.direction.reverse',
  makeOneWay: 'editor.menu.makeOneWay',
  makeTwoWay: 'editor.menu.makeTwoWay',
  addSignal: 'editor.signal.add',
  restoreSignal: 'editor.signal.restore',
  editTiming: 'editor.menu.editTiming',
  removeSignal: 'editor.signal.remove',
  undoAddSignal: 'editor.menu.undoAdd',
  editStop: 'editor.menu.editStop',
  removeFromRoute: 'editor.menu.removeFromRoute',
  editZone: 'editor.menu.edit',
  editLine: 'editor.menu.edit',
  showTrips: 'editor.menu.showTrips',
  askSpin: 'editor.menu.askSpin',
  zoomTo: 'editor.menu.zoomTo',
};
export const REASON_TEXT: Readonly<Record<DisabledReason, EditorMessageKey>> = {
  permission: 'editor.menu.reason.permission',
  noScenario: 'editor.menu.reason.noScenario',
  previewOpen: 'editor.menu.reason.previewOpen',
  saveInFlight: 'editor.menu.reason.saveInFlight',
  outsideStudyArea: 'editor.menu.reason.outsideStudyArea',
  twoWay: 'editor.menu.reason.twoWay',
  joinedSignal: 'editor.menu.reason.joinedSignal',
  signalReset: 'editor.menu.reason.signalReset',
  tooFewStops: 'editor.menu.reason.tooFewStops',
  notOnRoute: 'editor.menu.reason.notOnRoute',
  zonesUnavailable: 'editor.menu.reason.zonesUnavailable',
  demandUnavailable: 'editor.menu.reason.demandUnavailable',
};
const MENU =
  'fixed z-50 min-w-56 max-w-80 rounded-md border border-line bg-raised py-1 text-sm text-on-surface shadow-lg';
const ITEM =
  'flex w-full cursor-pointer items-start border-0 bg-transparent px-3 py-2 text-left text-sm text-on-surface hover:bg-sunken focus:bg-sunken focus:outline focus:outline-2 focus:-outline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:text-muted';
const SUBMENU =
  'absolute top-0 z-50 w-72 rounded-md border border-line bg-raised py-1 text-sm shadow-lg';
export interface MenuPrompt {
  readonly key: string;
  readonly text: string;
}
export interface ContextMenuProps {
  readonly model: MenuModel;
  readonly at: Point;
  readonly prompts: readonly MenuPrompt[];
  readonly onRun: (id: ActionId, prompt?: string) => void;
  readonly onClose: () => void;
}
function items(root: HTMLElement | null): HTMLElement[] {
  return root === null
    ? []
    : Array.from(root.querySelectorAll<HTMLElement>(':scope > [role="none"] > [role="menuitem"]'));
}
function move(list: readonly HTMLElement[], from: HTMLElement | null, delta: number): void {
  if (list.length === 0) return;
  const at = from === null ? -1 : list.indexOf(from);
  const next =
    at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length;
  list[next]?.focus();
}
export function ContextMenu(props: ContextMenuProps): ReactElement {
  const te = useEditorT();
  const { model, onClose, onRun } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState(false);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const reasonBase = useId();
  // Position, then keep inside the viewport: the menu shifts left or up by what overflows.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el === null) return;
    const box = el.getBoundingClientRect();
    const left = Math.max(0, Math.min(props.at.x, window.innerWidth - box.width));
    const top = Math.max(0, Math.min(props.at.y, window.innerHeight - box.height));
    el.style.setProperty('left', `${String(left)}px`);
    el.style.setProperty('top', `${String(top)}px`);
  }, [props.at.x, props.at.y, model.items.length]);
  // Focus the first enabled item (the first item when none is enabled).
  useEffect(() => {
    const list = items(rootRef.current);
    (list.find((el) => el.getAttribute('aria-disabled') !== 'true') ?? list[0])?.focus();
  }, []);
  // The submenu opens to the left when it would leave the viewport.
  useLayoutEffect(() => {
    if (!submenu) return;
    const sub = subRef.current?.getBoundingClientRect();
    const root = rootRef.current?.getBoundingClientRect();
    if (sub === undefined || root === undefined) return;
    setFlipX(root.right + sub.width > window.innerWidth);
    setFlipY(sub.bottom > window.innerHeight);
  }, [submenu]);
  // A press outside the menu (a right-press included) and a resize close it.
  useEffect(() => {
    const outside = (event: Event): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  // Keyboard and click open the submenu and move focus into it once it is rendered; hover does not.
  const focusSubmenu = useRef(false);
  useEffect(() => {
    if (!submenu || !focusSubmenu.current) return;
    focusSubmenu.current = false;
    subRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [submenu]);
  const openSubmenu = (): void => {
    if (submenu) {
      subRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      return;
    }
    focusSubmenu.current = true;
    setSubmenu(true);
  };
  const closeSubmenu = (): void => {
    setSubmenu(false);
    rootRef.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = event.target instanceof HTMLElement ? event.target : null;
    const inSub = subRef.current?.contains(current) === true;
    const list = inSub ? items(subRef.current) : items(rootRef.current);
    const stop = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case 'ArrowDown':
        stop();
        move(list, current, 1);
        break;
      case 'ArrowUp':
        stop();
        move(list, current, -1);
        break;
      case 'Home':
        stop();
        list[0]?.focus();
        break;
      case 'End':
        stop();
        list[list.length - 1]?.focus();
        break;
      case 'ArrowRight':
        if (!inSub && current?.getAttribute('aria-haspopup') === 'menu') {
          stop();
          openSubmenu();
        }
        break;
      case 'ArrowLeft':
        if (inSub) {
          stop();
          closeSubmenu();
        }
        break;
      case 'Escape':
        stop();
        if (inSub) closeSubmenu();
        else onClose();
        break;
      case 'Tab':
        stop();
        onClose();
        break;
      default:
        // Other keys keep their meaning (a shortcut is not swallowed by an open menu).
        event.stopPropagation();
    }
  };
  const run = (item: MenuItem): void => {
    if (!item.enabled) return;
    if (item.id === 'askSpin') {
      openSubmenu();
      return;
    }
    onRun(item.id);
  };
  const askSpin = model.items.find((item) => item.id === 'askSpin');
  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={te('editor.menu.label')}
      data-testid="editor-context-menu"
      className={MENU}
      onKeyDown={onKeyDown}
    >
      {model.items.map((item) => {
        const reasonId = `${reasonBase}-${item.id}`;
        const popup = item.id === 'askSpin';
        return (
          <div key={item.id} role="none" className="relative">
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={ITEM}
              data-action={item.id}
              aria-disabled={item.enabled ? undefined : true}
              aria-describedby={item.reason === null ? undefined : reasonId}
              {...(popup ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': submenu } : {})}
              onClick={() => {
                run(item);
              }}
              onMouseEnter={(event) => {
                if (popup) setSubmenu(true);
                else if (submenu) setSubmenu(false);
                event.currentTarget.focus({ preventScroll: true });
              }}
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span>{te(ACTION_LABEL[item.id])}</span>
                {popup ? <Icon name="chevron-right" size={14} /> : null}
              </span>
            </button>
            {item.reason === null ? null : (
              <span id={reasonId} className="-mt-1 block px-3 pb-2 text-xs text-muted">
                {te(REASON_TEXT[item.reason])}
              </span>
            )}
            {popup && askSpin?.enabled === true && submenu ? (
              <div
                ref={subRef}
                role="menu"
                aria-label={te('editor.menu.spinLabel')}
                data-testid="editor-context-submenu"
                className={`${SUBMENU} ${flipX ? 'right-full' : 'left-full'} ${flipY ? 'bottom-0 top-auto' : ''}`}
              >
                {props.prompts.map((prompt) => (
                  <div key={prompt.key} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className={ITEM}
                      data-prompt={prompt.key}
                      onClick={() => {
                        onRun('askSpin', prompt.text);
                      }}
                    >
                      {prompt.text}
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
