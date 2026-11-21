// ConflictDialog (Requirements 11.1 to 11.3) and the save failure message. The conflict dialog is
// the shell's ConfirmDialog: "Save as branch" confirms, "Keep editing" cancels, and "Reload latest
// version" asks "Discard your unsaved changes?" before it loads anything.
import { useState, type ReactElement } from 'react';
import { ConfirmDialog, ErrorMessage, useT } from '../../../shared';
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
        if (confirmingReload) setConfirmingReload(false);
        else dispatch({ type: 'conflictKeepEditing' });
      }}
    >
      {confirmingReload ? null : (
        <button
          type="button"
          onClick={() => {
            setConfirmingReload(true);
          }}
        >
          {t('editor.conflict.reload')}
        </button>
      )}
    </ConfirmDialog>
  );
}
