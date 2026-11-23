// Toolbar (Requirements 5.2, 5.3, 5.9, 6.4, 11.5): Undo, Redo, the "Unsaved changes" text and
// "Save as new version". Denied controls are not rendered at all (15.7). Keyboard shortcuts live on
// the editor root: Ctrl+Z / Cmd+Z undo, Ctrl+Shift+Z / Cmd+Shift+Z redo, ignored inside text fields.
import type { KeyboardEvent, ReactElement } from 'react';
import { Icon, useT, buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { hasUnsavedChanges } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { useId } from 'react';

const TEXT_TARGET = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** Pure: which history action a key event asks for, or null (ED-11). */
export function shortcutFor(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly target: EventTarget | null;
}): 'undo' | 'redo' | null {
  if (!(event.ctrlKey || event.metaKey)) return null;
  if (event.key.toLowerCase() !== 'z') return null;
  const target = event.target;
  if (target instanceof Element && target.closest(TEXT_TARGET) !== null) return null;
  return event.shiftKey ? 'redo' : 'undo';
}

export function useEditorShortcuts(): (event: KeyboardEvent<HTMLElement>) => void {
  const dispatch = useDispatch();
  return (event) => {
    const action = shortcutFor(event);
    if (action === null) return;
    event.preventDefault();
    dispatch({ type: action });
  };
}

export function Toolbar(): ReactElement | null {
  const t = useT();
  const te = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const noteId = useId();
  // No "Save as new version" and no editing control while a Proposal_Preview is open (17.10).
  if (state.load.kind !== 'ready' || state.version === null || state.preview !== null) return null;
  const inFlight = state.save.kind === 'inFlight';
  const errors = (state.validation?.issues ?? []).filter((i) => i.severity === 'ERROR').length;
  const dirty = hasUnsavedChanges(state);
  const invalid = errors > 0;
  return (
    <div
      role="toolbar"
      aria-label={t('editor.toolbar.label')}
      className="flex flex-wrap items-center gap-2"
    >
      {availability.undo ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={inFlight || state.history.past.length === 0}
          onClick={() => {
            dispatch({ type: 'undo' });
          }}
        >
          <Icon name="undo-2" />
          {t('editor.toolbar.undo')}
        </button>
      ) : null}
      {availability.redo ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={inFlight || state.history.future.length === 0}
          onClick={() => {
            dispatch({ type: 'redo' });
          }}
        >
          <Icon name="redo-2" />
          {t('editor.toolbar.redo')}
        </button>
      ) : null}
      {dirty ? (
        <span className="text-sm text-on-surface">{t('editor.toolbar.unsaved')}</span>
      ) : null}
      {availability.save ? (
        <>
          <button
            type="button"
            className={buttonClass('primary')}
            disabled={inFlight || invalid || !dirty}
            aria-describedby={invalid ? noteId : undefined}
            onClick={() => {
              dispatch({ type: 'saveRequested' });
            }}
          >
            <Icon name="save" />
            {te('editor.shell.apply')}
          </button>
          {invalid ? (
            <span id={noteId} className="text-xs text-danger-text">
              {t('editor.save.fixErrors', { count: String(errors) })}
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
