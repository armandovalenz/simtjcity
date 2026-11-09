// ConfirmDialog (Requirements 10.4, 18.19, 18.20, 19.19, 19.20, 21.9, 21.10): a native <dialog>
// opened with showModal(), so the page behind is inert and focus stays inside.
import { useEffect, useId, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { useT } from '../i18n/i18n';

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
  readonly confirmDisabled?: boolean;
  /** Disables the Cancel button, for a dialog that must not close mid-operation (21.6). */
  readonly cancelDisabled?: boolean;
  /** Extra content between the body and the buttons, such as a name field. */
  readonly children?: ReactNode;
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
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
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      (initialFocusRef?.current ?? cancelRef.current)?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  // Every close path (Cancel, Escape, confirm, parent closing it) returns focus to the opener.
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
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Escape: keep the state owner in charge of closing.
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={bodyId}>{body}</p>
      {children}
      <div>
        <button type="button" ref={cancelRef} disabled={cancelDisabled} onClick={onCancel}>
          {cancelLabel ?? t('common.cancel')}
        </button>
        <button type="button" disabled={confirmDisabled} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
