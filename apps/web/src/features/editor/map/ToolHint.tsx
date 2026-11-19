// Short hint of the active tool, and the last status message of a map click, in one live region.
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useTool } from '../panels/tool-context';
import { useEditorState } from '../session/store';
export function ToolHint(): ReactElement | null {
  const te = useEditorT();
  const { tool, notice } = useTool();
  const drawing = useEditorState().zones.drawing;
  const hint = drawing
    ? te('editor.v2.zones.hint')
    : tool === 'directions'
      ? te('editor.v2.hint.directions')
      : tool === 'signals'
        ? te('editor.v2.hint.signals')
        : tool === 'routes'
          ? te('editor.v2.transit.hintRoutes')
          : tool === 'stops'
            ? te('editor.v2.transit.hintStops')
            : null;
  if (hint === null && notice === null) return null;
  return (
    <div
      role="status"
      data-testid="tool-hint"
      className="pointer-events-none absolute left-3 top-16 z-10 max-w-[70%] rounded-md border border-line bg-raised px-3 py-1 text-xs text-on-surface shadow-md"
    >
      {notice ?? hint}
      {hint !== null && notice !== null ? <span className="sr-only"> {hint}</span> : null}{' '}
      <span className="text-muted">{te('editor.v2.hint.escape')}</span>
    </div>
  );
}
