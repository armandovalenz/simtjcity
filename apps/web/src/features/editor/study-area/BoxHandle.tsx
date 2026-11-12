// BoxHandle (Requirements 18.6 to 18.8): the keyboard handle of the Box_Draft drawn on the map. A
// focusable group named "Study area box" whose description lists the four corners. Arrow keys move
// the box, Shift+arrow resizes it from the east or north edge, and Ctrl or Cmd uses the large step.
// Every handled key calls preventDefault, so the map never pans while the handle has focus.
import { useId, type KeyboardEvent, type ReactElement } from 'react';
import { announce } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useMapPort } from '../map/use-layer-group';
import { useDispatch, useEditorState } from '../session/store';
import {
  NUDGE_STEP,
  NUDGE_STEP_LARGE,
  formatCorner,
  nudgeBox,
  resizeBox,
  type BoxDirection,
} from './box-draft';

const KEYS: Readonly<Record<string, BoxDirection>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

export function BoxHandle(): ReactElement | null {
  const t = useEditorT();
  const dispatch = useDispatch();
  const port = useMapPort();
  const selector = useEditorState().studyArea;
  const descriptionId = useId();
  const draft = selector?.draft ?? null;
  if (selector === null || draft === null) return null;
  const busy = selector.create.kind === 'inFlight' || selector.create.kind === 'polling';

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const dir = KEYS[event.key];
    if (dir === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const step = event.ctrlKey || event.metaKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
    const next = event.shiftKey ? resizeBox(draft, dir, step) : nudgeBox(draft, dir, step);
    dispatch({ type: 'studyAreaBox', draft: next });
  };

  // Over the box's screen bounds when the map can project; otherwise in the map's top-left corner.
  let style: React.CSSProperties = {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 120,
    height: 80,
  };
  if (port?.project !== undefined) {
    const sw = port.project([draft.west, draft.south]);
    const ne = port.project([draft.east, draft.north]);
    style = {
      position: 'absolute',
      left: Math.min(sw.x, ne.x),
      top: Math.min(sw.y, ne.y),
      width: Math.max(8, Math.abs(ne.x - sw.x)),
      height: Math.max(8, Math.abs(sw.y - ne.y)),
    };
  }

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={t('editor.studyArea.boxHandle')}
      aria-describedby={descriptionId}
      onKeyDown={onKeyDown}
      onFocus={() => {
        announce(t('editor.studyArea.keyboardHelp'));
      }}
      style={{ ...style, outlineOffset: 2, pointerEvents: 'none' }}
      className="ed-box-handle"
    >
      <span
        id={descriptionId}
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
        }}
      >
        {t('editor.studyArea.boxCorners', {
          west: formatCorner(draft.west),
          south: formatCorner(draft.south),
          east: formatCorner(draft.east),
          north: formatCorner(draft.north),
        })}
      </span>
    </div>
  );
}
