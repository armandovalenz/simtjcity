// EditorDialog: the one modal shell of the editor side column (scenario-setup-ux, modal lists).
// A native <dialog> opened with showModal() (focus moves in, the rest of the page is inert), named by
// its title, with a sticky header (title and an optional note such as SYNTHETIC DEMAND), a scrolling
// body and a sticky footer with "Done". Escape and Done close it, Tab wraps (`wrapTab`), and
// `useDialogHost` returns focus to the opener. Sized min(1100px, 95vw) by at most 90vh. It is
// presentation only: the content edits the session through its own events.
//
// One modal at a time: `useModalOpen` answers "is something else already modal?" (the create
// scenario dialog, a save conflict, any open <dialog>), and a host never opens over it.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { wrapTab } from './dialog-focus';
import { consumeReopen, setBackTarget, useReopenRequest } from './dialog-bridge';

let openingNow = false;

export interface ModalOpen {
  /** True while the create dialog or a save conflict owns the screen (state only). */
  readonly blocked: boolean;
  /** True now if anything modal is open, including any open <dialog> in the document. */
  readonly anotherOpen: () => boolean;
}
/** The one-modal-at-a-time guard. The create dialog and the conflict dialog keep priority. */
export function useModalOpen(): ModalOpen {
  const state = useEditorState();
  const create = state.createScenario;
  const blocked = (create?.open === true && !create.quick) || state.save.kind === 'conflict';
  const anotherOpen = useCallback(
    () => blocked || document.querySelector('dialog[open]') !== null,
    [blocked],
  );
  return { blocked, anotherOpen };
}

interface DialogContextValue {
  readonly leaveForMap: (rowKey: string | null) => void;
}
const DialogContext = createContext<DialogContextValue | null>(null);
/** Non-null inside an EditorDialog: a map link there closes the dialog and leaves a Back chip. */
export function useDialogContext(): DialogContextValue | null {
  return useContext(DialogContext);
}

export interface DialogHost<F> {
  /** What the open dialog was asked to focus; null while closed. */
  readonly open: F | null;
  readonly openerRef: RefObject<HTMLButtonElement | null>;
  readonly tryOpen: (focus: F) => void;
  readonly close: () => void;
  readonly leaveForMap: (rowKey: string | null) => void;
}
/**
 * Open state, focus return to the opener, the one-modal guard and the Back chip reopen of one
 * dialog. `name` identifies it to the chip; `label` is the words of "Back to {label}".
 */
export function useDialogHost<F>(
  name: string,
  label: string,
  focusForRow: (rowKey: string | null) => F,
): DialogHost<F> {
  const { blocked, anotherOpen } = useModalOpen();
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const leaving = useRef(false);
  const [open, setOpen] = useState<F | null>(null);
  const tryOpen = (focus: F): void => {
    if (open !== null || openingNow || anotherOpen()) return;
    // A host inside a closed <details> (Advanced) is not on screen: leave the request to a visible one.
    if (openerRef.current?.closest('details:not([open])') != null) return;
    // Two cards can answer one To do item; the first one in the same tick wins.
    openingNow = true;
    queueMicrotask(() => {
      openingNow = false;
    });
    setOpen(focus);
  };
  // Focus returns to the opening button once the dialog has closed, unless it left for the map.
  useEffect(() => {
    if (wasOpen.current && open === null) {
      if (leaving.current) leaving.current = false;
      else openerRef.current?.focus();
    }
    wasOpen.current = open !== null;
  }, [open]);
  // Never stack: the create dialog or a save conflict takes priority.
  useEffect(() => {
    if (blocked) setOpen(null);
  }, [blocked]);
  const request = useReopenRequest(name);
  useEffect(() => {
    if (request === null) return;
    consumeReopen();
    tryOpen(focusForRow(request.rowKey));
    // `focusForRow` is stable per host; the nonce makes each request a new dependency.
  }, [request?.nonce]);
  return {
    open,
    openerRef,
    tryOpen,
    close: () => {
      setOpen(null);
    },
    leaveForMap: (rowKey) => {
      leaving.current = true;
      setBackTarget({ dialog: name, label, rowKey });
      setOpen(null);
    },
  };
}

export function EditorDialog(props: {
  /** Names the dialog for tests and the Back chip, for example `entrances`. */
  readonly name: string;
  readonly title: string;
  /** Shown under the title in the sticky header (for example the SYNTHETIC DEMAND banner). */
  readonly note?: ReactNode;
  readonly onClose: () => void;
  /** Hands the screen to the map: closes the dialog and leaves a Back chip for `rowKey`. */
  readonly onLeaveForMap?: (rowKey: string | null) => void;
  /** Picks the element to focus on open; null or absent focuses the title. */
  readonly pickFocus?: (body: HTMLElement) => HTMLElement | null;
  /** Extra footer controls, shown before Done. */
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const t = useEditorT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const { onClose, pickFocus } = props;

  // Open as a modal once, and focus the first useful element.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    if (!dialog.open) dialog.showModal();
    const body = bodyRef.current;
    const target = body === null || pickFocus === undefined ? null : pickFocus(body);
    (target ?? titleRef.current)?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
    // Only on mount: later edits must not pull focus back.
  }, []);

  const context: DialogContextValue = {
    leaveForMap: (rowKey) => {
      props.onLeaveForMap?.(rowKey);
    },
  };
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-editor-dialog={props.name}
      // Tailwind preflight zeroes margin and padding, which removes the browser's own centering of a
      // modal <dialog>; the classes restore it and style the ::backdrop. `open:flex` keeps a closed
      // dialog hidden.
      className="m-auto max-h-[90vh] w-[min(1100px,95vw)] flex-col overflow-hidden rounded-lg border border-line-strong bg-raised p-0 text-on-surface shadow-overlay open:flex backdrop:bg-black/40"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (dialogRef.current !== null) wrapTab(event, dialogRef.current);
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-line px-5 py-3">
        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className="m-0 font-headline text-lg font-semibold"
        >
          {props.title}
        </h2>
        {props.note}
      </header>
      <DialogContext.Provider value={context}>
        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {props.children}
        </div>
      </DialogContext.Provider>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-line bg-raised px-5 py-3">
        {props.footer}
        <button type="button" className={buttonClass('primary')} onClick={onClose}>
          {t('editor.od.dialog.done')}
        </button>
      </footer>
    </dialog>
  );
}
