// The map cursor of the active tool (Requirement 31, product owner 2026-11-30). One pure function
// decides the CSS cursor from the tool and what is under the pointer, so the cursor says what a
// click would do: `copy` adds, `pointer` selects, `not-allowed` cannot apply, empty is the default.
import type { EditorTool } from '../panels/tool-context';
export type MapCursor = '' | 'pointer' | 'copy' | 'not-allowed';
export type HoverTarget =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'junction';
      readonly signalized: boolean;
      readonly inStudyArea: boolean;
      /** Another intersection of the joined signal has timing edits, so removal is blocked. */
      readonly removalBlocked: boolean;
    }
  | {
      readonly kind: 'edge';
      readonly inStudyArea: boolean;
      /** Routes and Stops tools: a click would add at least one stop. */
      readonly addsStop: boolean;
    };
export interface CursorCapabilities {
  /** The user may add a signal right now (permission, mode, no preview, no save in flight). */
  readonly addSignal: boolean;
  /** The user may add stops to a route right now. */
  readonly editTransit: boolean;
}
export function cursorFor(
  tool: EditorTool,
  target: HoverTarget,
  can: CursorCapabilities,
): MapCursor {
  if (target.kind === 'none') return '';
  if (tool === 'signals') {
    if (target.kind !== 'junction') return '';
    if (!target.inStudyArea) return 'not-allowed';
    if (!target.signalized) return can.addSignal ? 'copy' : 'not-allowed';
    return target.removalBlocked ? 'not-allowed' : 'pointer';
  }
  if (target.kind !== 'edge') return '';
  if (tool === 'directions') return target.inStudyArea ? 'pointer' : 'not-allowed';
  if (tool === 'routes' || tool === 'stops') {
    return can.editTransit && target.addsStop ? 'copy' : 'not-allowed';
  }
  return 'pointer';
}
/**
 * Applies a cursor to the canvas only when it changed, so a pointer moving over the same target
 * does not rewrite the style on every mouse move.
 */
export function createCursorWriter(canvas: { style: { cursor: string } }): {
  readonly set: (next: MapCursor) => void;
  readonly reset: () => void;
} {
  let applied: MapCursor = '';
  return {
    set(next) {
      if (next === applied) return;
      applied = next;
      canvas.style.cursor = next;
    },
    reset() {
      applied = '';
      canvas.style.cursor = '';
    },
  };
}
