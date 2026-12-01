// SignalToggle (Requirement 31.9): the "Add traffic signal" and "Remove traffic signal" button of
// the Inspector, with the sentence that explains the state next to it. One button element serves
// all three labels, so keyboard focus stays on it when an add turns into a remove. A joined signal
// can be removed: the note under the button warns that the other intersections of the group get
// the default program. When those others already have timing edits the removal is blocked: the
// button is then `aria-disabled`, which keeps it focusable so a screen-reader user reaches the
// explanation it points to.
import { MUTED_TEXT } from '../styles';
import { groupPhaseEditJunctionIds } from '@simtj/scenario-engine';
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
  blocked: 'editor.signal.joinedBlockedNote',
  unknown: 'editor.signal.joinedUnknownNote',
} as const;

/**
 * Pure: the warning, block reason or unverified note of a removal, or null when it is plain.
 * `blocked` means the other intersections of the group already have timing edits.
 */
export function removalNoteKey(
  check: RemovalCheck,
  blocked = false,
): (typeof NOTE)[keyof typeof NOTE] | null {
  if (check === 'joined') return blocked ? NOTE.blocked : NOTE.joined;
  return check === 'unknown' ? NOTE.unknown : null;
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
  const working = state.working;
  const blocked =
    check === 'joined' &&
    state.area !== null &&
    working !== null &&
    groupPhaseEditJunctionIds(state.area.context, working, props.junctionId).length > 0;
  const noteKey = removalNoteKey(check, blocked);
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
