// Report_Viewer (Requirement 17.1, 17.18): a native <dialog> opened with showModal(), so focus moves
// in and the rest of the page is inert. It is named by its title, has a scrolling body and a Close
// button. Escape and Close call `onClose`; Tab wraps inside (`wrapTab`). The opener returns focus
// once the dialog is gone. Sized min(960px, 95vw) by at most 90vh. Presentation only.
import { useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react';
import { Button, useT } from '../../../shared';
import { wrapTab } from './dialog-focus';

export interface ReportDialogProps {
  readonly title: string;
  /** Shown under the title, for example the comparison ID. */
  readonly subtitle?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function ReportDialog({
  title,
  subtitle,
  onClose,
  children,
}: ReportDialogProps): ReactElement {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    if (!dialog.open) dialog.showModal();
    titleRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
    // Only on mount: a re-render must not pull focus back to the title.
  }, []);
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-report-viewer=""
      // Tailwind preflight zeroes the margin that centers a modal <dialog>; `m-auto` restores it.
      // `open:flex` keeps a closed dialog hidden.
      className="m-auto max-h-[90vh] w-[min(960px,95vw)] flex-col overflow-hidden rounded-lg border border-line-strong bg-raised p-0 text-on-surface shadow-overlay open:flex backdrop:bg-black/40"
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
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-5 py-3">
        <div className="min-w-0 space-y-0.5">
          <h2
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className="m-0 font-headline text-lg font-semibold"
          >
            {title}
          </h2>
          {subtitle}
        </div>
        <Button onClick={onClose} icon="x">
          {t('evaluation.close')}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
    </dialog>
  );
}
