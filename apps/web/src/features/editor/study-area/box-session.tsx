// Box session (scenario-setup-ux R13): the interaction state of the study area box that the session
// reducer does not hold, shared by the map layer, the keyboard handle and the selector panel.
//
// The Box_Draft itself stays where main keeps it (`EditorState.studyArea.draft`, set by the
// `studyAreaBox` event, validated by the reducer). This provider owns only what is transient and
// presentational: the drag in progress, the clamp/cap note, Undo of the previous boxes, and the
// Draw area / Pan map tool. Every box it produces is sent through `studyAreaBox`, so a drawn, a
// typed and a whole-area box take the same path to "Prepare network" (R13.19).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { boundsFrom, type BoxBounds, type BoxDraft } from './box-draft';
import { EMPTY_BOX_STATE, reduceBox, type BoxEvent, type BoxState } from './box-interaction';
import type { BoxTool } from './cursor-for';

export interface BoxSession {
  /** Render state: drag, note, undo depth. `box` mirrors the draft except while a draw has no box yet. */
  readonly state: BoxState;
  /** Latest state, readable between renders (pointer handlers). */
  readonly getState: () => BoxState;
  readonly bounds: BoxBounds | null;
  readonly tool: BoxTool;
  readonly setTool: (tool: BoxTool) => void;
  /** The user holds `studyArea.draw` and no request is in flight. */
  readonly canEdit: boolean;
  readonly send: (event: BoxEvent) => void;
}

const Context = createContext<BoxSession | null>(null);

function same(a: BoxDraft | null, b: BoxDraft | null): boolean {
  if (a === null || b === null) return a === b;
  return a.west === b.west && a.south === b.south && a.east === b.east && a.north === b.north;
}

export function BoxSessionProvider(props: { readonly children: ReactNode }): ReactElement {
  const dispatch = useDispatch();
  const availability = useAvailability();
  const selector = useEditorState().studyArea;
  const fixture = selector?.fixture;
  const bounds = useMemo(() => (fixture?.kind === 'ready' ? boundsFrom(fixture) : null), [fixture]);
  const draft = selector?.draft ?? null;
  const busy = selector?.create.kind === 'inFlight' || selector?.create.kind === 'polling';
  const canEdit = availability['studyArea.draw'] && selector !== null && !busy;

  const ref = useRef<BoxState>(EMPTY_BOX_STATE);
  const known = useRef<BoxDraft | null>(draft);
  const [state, setState] = useState<BoxState>(EMPTY_BOX_STATE);
  const [tool, setTool] = useState<BoxTool>('draw');

  // A draft that changed outside this provider (the default box, a read) becomes the current box
  // without an Undo entry.
  useEffect(() => {
    known.current = draft;
    if (ref.current.drag !== null || draft === null || same(ref.current.box, draft)) return;
    ref.current = { ...ref.current, box: draft };
    setState(ref.current);
  }, [draft]);

  const send = useCallback(
    (event: BoxEvent): void => {
      if (bounds === null || !canEdit) return;
      const prev = ref.current;
      const next = reduceBox(prev, event, bounds);
      if (next === prev) return;
      ref.current = next;
      setState(next);
      if (next.box !== null && !same(next.box, known.current)) {
        known.current = next.box;
        dispatch({ type: 'studyAreaBox', draft: next.box });
      }
    },
    [bounds, canEdit, dispatch],
  );

  const value = useMemo<BoxSession>(
    () => ({ state, getState: () => ref.current, bounds, tool, setTool, canEdit, send }),
    [state, bounds, tool, canEdit, send],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

/** The session, or `null` outside the provider (the selector then falls back to plain dispatch). */
export function useBoxSession(): BoxSession | null {
  return useContext(Context);
}
