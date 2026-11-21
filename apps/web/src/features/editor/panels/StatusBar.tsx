// Status bar under the editor (mockup 02, bottom): cursor position in WGS84, the number of pending
// changes against the saved version, the engine the network was converted with (read from the
// network geometry artifact, never a fixed label) and the synthetic/simulated disclosure.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { formatCursor, useCursor } from '../map/cursor-store';
import { useEditorState } from '../session/store';

/** Pure: operations added, removed or changed since the saved version, by `opId`. */
export function pendingChangeCount(
  saved: ReadonlyArray<{ readonly opId: string }>,
  working: ReadonlyArray<{ readonly opId: string }>,
): number {
  const before = new Set(saved.map((o) => o.opId));
  const after = new Set(working.map((o) => o.opId));
  let count = 0;
  for (const id of after) if (!before.has(id)) count += 1;
  for (const id of before) if (!after.has(id)) count += 1;
  return count;
}

export function StatusBar(): ReactElement | null {
  const te = useEditorT();
  const state = useEditorState();
  const cursor = useCursor();
  if (state.load.kind !== 'ready') return null;
  const pending =
    state.working === null || state.version === null
      ? null
      : pendingChangeCount(state.version.loadedPatchSet.operations, state.working.operations);
  const sumo = state.area?.geometry?.sumoVersion;
  const position = cursor === null ? null : formatCursor(cursor);
  return (
    <footer
      aria-label={te('editor.v3.status.label')}
      data-testid="editor-status-bar"
      className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-on-surface"
    >
      <span className="font-mono" data-testid="status-cursor">
        {position === null
          ? te('editor.v3.status.cursorNone')
          : te('editor.v3.status.cursor', { lat: position.lat, lon: position.lon })}
      </span>
      {pending === null ? null : (
        <span role="status" data-testid="status-pending">
          {pending === 0
            ? te('editor.v3.status.pendingNone')
            : te('editor.v3.status.pending', { count: String(pending) })}
        </span>
      )}
      {sumo === undefined ? null : <span>{te('editor.v3.status.engine', { version: sumo })}</span>}
      <span className="ml-auto text-muted">{te('editor.v3.status.synthetic')}</span>
    </footer>
  );
}
