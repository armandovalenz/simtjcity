// SignalToggle (Requirement 31.9): the "Add traffic signal" and "Remove traffic signal" button of
// the Inspector, with the sentence that explains the state next to it. One button element serves
// all three labels, so keyboard focus stays on it when an add turns into a remove. A joined signal
// cannot be removed (the simulation rejects it): the button is then `aria-disabled`, which keeps
// it focusable so a screen-reader user reaches the explanation it points to.
import { MUTED_TEXT } from '../styles';
import { useId, useMemo, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useGeometryIndex } from '../map/use-geometry-index';
import { joinedSignalJunctionIds, removalCheck, type RemovalCheck } from '../map/signal-sharing';
import { useDispatch, useEditorState } from '../session/store';

export type SignalToggleKind = 'add' | 'remove' | 'restore';

const LABEL = {
  add: 'editor.signal.add',
  remove: 'editor.signal.remove',
  restore: 'editor.signal.restore',
} as const;

const NOTE = {
  joined: 'editor.signal.joinedNote',
  unknown: 'editor.signal.joinedUnknownNote',
} as const;

/** Pure: why a removal is blocked or unverified, or null when it is plain. */
export function removalNoteKey(check: RemovalCheck): (typeof NOTE)[keyof typeof NOTE] | null {
  return check === 'joined' ? NOTE.joined : check === 'unknown' ? NOTE.unknown : null;
}

export function SignalToggle(props: {
  readonly junctionId: string;
  readonly kind: SignalToggleKind;
}): ReactElement {
  const te = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const geometry = useGeometryIndex();
  const noteId = useId();
  const joined = useMemo(
    () => (geometry === null ? null : joinedSignalJunctionIds(geometry)),
    [geometry],
  );
  const baseSignalized = state.area?.context.junctions.get(props.junctionId)?.signalized === true;
  const check: RemovalCheck =
    props.kind === 'remove' ? removalCheck(props.junctionId, baseSignalized, joined) : 'ok';
  const noteKey = removalNoteKey(check);
  const blocked = check === 'joined';
  const busy = state.save.kind === 'inFlight';
  return (
    <div className="flex flex-col gap-1">
      <div>
        <button
          type="button"
          className={buttonClass(props.kind === 'remove' ? undefined : 'primary')}
          disabled={busy}
          aria-disabled={blocked ? true : undefined}
          aria-describedby={noteKey === null ? undefined : noteId}
          onClick={() => {
            if (blocked) return;
            dispatch({
              type: 'edit',
              action: {
                kind: props.kind === 'remove' ? 'removeSignal' : 'addSignal',
                junctionId: props.junctionId,
              },
            });
          }}
        >
          {te(LABEL[props.kind])}
        </button>
      </div>
      {noteKey === null ? null : (
        <p id={noteId} className={MUTED_TEXT}>
          {te(noteKey)}
        </p>
      )}
    </div>
  );
}
