// ConfirmDialog (Requirements 10.4, 18.19, 18.20, 19.19, 19.20, 21.9, 21.10): a native <dialog>
// opened with showModal(), so the page behind is inert. Tab and Shift+Tab also wrap at the ends of
// the dialog: with the page inert, the browser would otherwise move focus out to its own chrome.
import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { useT } from '../i18n/i18n';
import { Button, type ButtonVariant } from '../ui/Button';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly body: ReactNode;
  readonly confirmLabel: ReactNode;
  /** Defaults to `common.cancel`. */
  readonly cancelLabel?: ReactNode;
  readonly onConfirm: () => void;
  /** Called for the Cancel button, Escape and any other close path. */
  readonly onCancel: () => void;
  /** Initial focus; defaults to the Cancel button (21.10 lets a caller name a field). */
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  /** Styling of the confirm button; use `danger` for destructive actions. Defaults to `primary`. */
  readonly confirmVariant?: ButtonVariant;
  readonly confirmDisabled?: boolean;
  /** Disables the Cancel button, for a dialog that must not close mid-operation (21.6). */
  readonly cancelDisabled?: boolean;
  /** Extra content between the body and the buttons, such as a name field. */
  readonly children?: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Wraps Tab and Shift+Tab inside `dialog` so focus never leaves it. */
function wrapTab(event: KeyboardEvent<HTMLDialogElement>, dialog: HTMLDialogElement): void {
  if (event.key !== 'Tab') return;
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  const first = items.at(0);
  const last = items.at(-1);
  if (first === undefined || last === undefined) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  confirmVariant = 'primary',
  cancelLabel,
  onConfirm,
  onCancel,
  initialFocusRef,
  confirmDisabled = false,
  cancelDisabled = false,
  children,
}: ConfirmDialogProps): ReactElement {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) {
      openerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      (initialFocusRef?.current ?? cancelRef.current)?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  // Every close path (Cancel, Escape, confirm, parent closing or unmounting it) returns focus to the opener.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const restore = (): void => {
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener !== null && opener.isConnected) opener.focus();
    };
    dialog.addEventListener('close', restore);
    return () => {
      dialog.removeEventListener('close', restore);
      // A caller that mounts the dialog only while it is open removes it without a `close`
      // event; restore focus here so that path behaves like Cancel and Escape (21.9, 21.10).
      restore();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className="m-auto w-full max-w-md rounded-lg border border-line-strong bg-raised p-6 text-on-surface shadow-xl backdrop:bg-black/70"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // Handled here so that Escape behaves the same whether the browser raises `cancel`
          // itself or a synthetic key event does not; the state owner decides what closes.
          event.preventDefault();
          onCancel();
          return;
        }
        if (dialogRef.current !== null) wrapTab(event, dialogRef.current);
      }}
      onCancel={(event) => {
        // Escape: keep the state owner in charge of closing.
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId} className="m-0 mb-2">
        {title}
      </h2>
      <p id={bodyId} className="mt-0 text-muted">
        {body}
      </p>
      {children}
      <div className="mt-5 flex justify-end gap-2">
        <Button ref={cancelRef} disabled={cancelDisabled} onClick={onCancel}>
          {cancelLabel ?? t('common.cancel')}
        </Button>
        <Button variant={confirmVariant} disabled={confirmDisabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
