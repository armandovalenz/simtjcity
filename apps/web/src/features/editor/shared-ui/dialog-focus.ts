// Tab and Shift+Tab wrap inside a modal <dialog> so focus never leaves it (the pattern of
// Create_Scenario_Dialog 25.9, shared with the trips dialog).
import type { KeyboardEvent } from 'react';

export const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function wrapTab(event: KeyboardEvent<HTMLDialogElement>, dialog: HTMLDialogElement): void {
  if (event.key !== 'Tab') return;
  // A radio group is one tab stop: only the checked radio (or the first) counts.
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !(el instanceof HTMLInputElement && el.type === 'radio') ||
      el.checked ||
      dialog.querySelector(`input[type="radio"][name="${el.name}"]:checked`) === null,
  );
  const first = items.at(0);
  const last = items.at(-1);
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
