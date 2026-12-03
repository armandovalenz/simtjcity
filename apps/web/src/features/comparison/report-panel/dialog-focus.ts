// Tab and Shift+Tab wrap inside the modal Report_Viewer so focus never leaves it. The same pattern
// as the editor's dialogs, kept here because a feature never imports a sibling feature. Links count,
// because the evidence run IDs are links.
import type { KeyboardEvent } from 'react';

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function wrapTab(event: KeyboardEvent<HTMLDialogElement>, dialog: HTMLDialogElement): void {
  if (event.key !== 'Tab') return;
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
  const first = items.at(0);
  const last = items.at(-1);
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  // The title (tabindex -1) sits before every item: Shift+Tab from it wraps to the last item.
  const before = active === null || active === first || !items.includes(active as HTMLElement);
  if (event.shiftKey && before) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}
