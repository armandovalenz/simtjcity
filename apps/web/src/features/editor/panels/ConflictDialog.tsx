// ConflictDialog (Requirements 11.1 to 11.3) and the save failure message. The conflict dialog is
// the shell's ConfirmDialog: "Save as branch" confirms, "Keep editing" cancels, and "Reload latest
// version" asks "Discard your unsaved changes?" before it loads anything.
import { BODY_TEXT } from '../styles';
import { useState, type ReactElement } from 'react';
import { ConfirmDialog, ErrorMessage, useT, buttonClass } from '../../../shared';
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
      <div className="flex flex-col gap-2">
        <ErrorMessage
          error={save.error}
          onRetry={() => {
            dispatch({ type: 'saveRetry' });
          }}
        />
        {state.serverIssueCodes.length > 0 ? (
          <p className={BODY_TEXT}>{t('editor.save.serverIssues')}</p>
        ) : null}
        <button
          type="button"
          className={buttonClass()}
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
          className={buttonClass()}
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
