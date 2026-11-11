// ConflictDialog (Requirements 11.1 to 11.3) and the save failure message. The conflict dialog is
// the shell's ConfirmDialog: "Save as branch" confirms, "Keep editing" cancels, and "Reload latest
// version" asks "Discard your unsaved changes?" before it loads anything.
import { useState, type ReactElement } from 'react';
import { ConfirmDialog, ErrorMessage, useT } from '../../../shared';
import { useAvailability, useDispatch, useEditorState } from '../session/store';

export function ConflictDialog(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const [confirmingReload, setConfirmingReload] = useState(false);
  const save = state.save;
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
  if (save.kind !== 'conflict') return null;
  return (
    <>
      <ConfirmDialog
        open={!confirmingReload}
        title={t('editor.conflict.title')}
        body={t('editor.conflict.body')}
        confirmLabel={t('editor.conflict.saveAsBranch')}
        cancelLabel={t('editor.conflict.keepEditing')}
        confirmDisabled={!availability.saveAsBranch}
        onConfirm={() => {
          dispatch({ type: 'conflictSaveAsBranch' });
        }}
        onCancel={() => {
          dispatch({ type: 'conflictKeepEditing' });
        }}
      >
        <button
          type="button"
          onClick={() => {
            setConfirmingReload(true);
          }}
        >
          {t('editor.conflict.reload')}
        </button>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmingReload}
        title={t('editor.conflict.discardTitle')}
        body={t('editor.conflict.discard')}
        confirmLabel={t('editor.conflict.reload')}
        cancelLabel={t('editor.conflict.keepEditing')}
        onConfirm={() => {
          setConfirmingReload(false);
          dispatch({ type: 'conflictReloadConfirmed' });
        }}
        onCancel={() => {
          setConfirmingReload(false);
        }}
      />
    </>
  );
}
