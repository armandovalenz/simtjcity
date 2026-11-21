// ConflictDialog (Requirements 11.1 to 11.3) and the save failure message. The conflict dialog is
// the shell's ConfirmDialog: "Save as branch" confirms, "Keep editing" cancels, and "Reload latest
// version" asks "Discard your unsaved changes?" before it loads anything. That question replaces
// the content of the same dialog (one modal at a time, scenario-setup-ux R3.1). Because the button
// the user pressed unmounts, focus moves to the dialog's Cancel button and the new title and body
// are announced, as a freshly opened dialog would be.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ConfirmDialog, ErrorMessage, announce, useT } from '../../../shared';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { useModalSlot } from '../setup/modal-slot';

export function ConflictDialog(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const [confirmingReload, setConfirmingReload] = useState(false);
  const save = state.save;
  const granted = useModalSlot('conflict', save.kind === 'conflict');
  const anchorRef = useRef<HTMLSpanElement>(null);
  const swapped = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;
  // After an in-place switch between the two steps, focus the dialog's Cancel button (the first
  // button of its button row) and announce the step that is now shown.
  useEffect(() => {
    if (!swapped.current) return;
    swapped.current = false;
    const dialog = anchorRef.current?.closest('dialog');
    const cancel = dialog?.querySelector<HTMLButtonElement>(':scope > div > button');
    cancel?.focus();
    const tr = tRef.current;
    announce(
      tr('editor.conflict.stepAnnounce', {
        title: tr(confirmingReload ? 'editor.conflict.discardTitle' : 'editor.conflict.title'),
        body: tr(confirmingReload ? 'editor.conflict.discard' : 'editor.conflict.body'),
      }),
    );
  }, [confirmingReload]);
  const switchTo = (next: boolean): void => {
    swapped.current = true;
    setConfirmingReload(next);
  };
  if (save.kind === 'failed') {
    return (
      <div>
        <ErrorMessage
          error={save.error}
          onRetry={() => {
            dispatch({ type: 'saveRetry' });
          }}
        />
        {state.serverIssueCodes.length > 0 ? <p>{t('editor.save.serverIssues')}</p> : null}
        <button
          type="button"
          onClick={() => {
            dispatch({ type: 'saveErrorDismissed' });
          }}
        >
          {t('editor.save.dismiss')}
        </button>
      </div>
    );
  }
  if (!granted) return null;
  // One dialog, two steps: "discard your unsaved changes?" replaces the content inline instead of
  // opening a second modal (scenario-setup-ux R3.1).
  return (
    <ConfirmDialog
      open
      title={confirmingReload ? t('editor.conflict.discardTitle') : t('editor.conflict.title')}
      body={confirmingReload ? t('editor.conflict.discard') : t('editor.conflict.body')}
      confirmLabel={
        confirmingReload ? t('editor.conflict.reload') : t('editor.conflict.saveAsBranch')
      }
      cancelLabel={t('editor.conflict.keepEditing')}
      confirmDisabled={confirmingReload ? false : !availability.saveAsBranch}
      onConfirm={() => {
        if (confirmingReload) {
          setConfirmingReload(false);
          dispatch({ type: 'conflictReloadConfirmed' });
        } else {
          dispatch({ type: 'conflictSaveAsBranch' });
        }
      }}
      onCancel={() => {
        if (confirmingReload) switchTo(false);
        else dispatch({ type: 'conflictKeepEditing' });
      }}
    >
      <span ref={anchorRef} hidden />
      {confirmingReload ? null : (
        <button
          type="button"
          onClick={() => {
            switchTo(true);
          }}
        >
          {t('editor.conflict.reload')}
        </button>
      )}
    </ConfirmDialog>
  );
}
