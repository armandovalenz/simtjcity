// Cursor for the study area box (scenario-setup-ux R13.1, R13.3, R13.4, R13.18). Pure map from the
// hovered target, the active tool and the drag in progress to a CSS `cursor` value. It never
// returns an open-hand or grabbing cursor, and returns the empty string (leave the map's own
// cursor) wherever the box tool does not own the pointer.
import type { DragState, Handle } from './box-interaction';
export type BoxTool = 'draw' | 'pan';
export type HoverTarget =
  | { readonly kind: 'outside' }
  | { readonly kind: 'inside' }
  | { readonly kind: 'handle'; readonly handle: Handle };
export interface CursorInputs {
  /** The user holds `studyArea.prepare`. Without it the area is read-only: no box cursors at all. */
  readonly canPrepare: boolean;
  readonly tool: BoxTool;
  readonly target: HoverTarget;
  readonly drag: DragState | null;
}
export const RESIZE_CURSOR: Readonly<Record<Handle, string>> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};
export function cursorFor(input: CursorInputs): string {
  if (!input.canPrepare) return '';
  if (input.drag !== null) {
    switch (input.drag.kind) {
      case 'draw':
        return 'crosshair';
      case 'move':
        return 'move';
      case 'resize':
        return RESIZE_CURSOR[input.drag.handle];
    }
  }
  if (input.tool === 'pan') return '';
  switch (input.target.kind) {
    case 'outside':
      return 'crosshair';
    case 'inside':
      return 'move';
    case 'handle':
      return RESIZE_CURSOR[input.target.handle];
  }
}
