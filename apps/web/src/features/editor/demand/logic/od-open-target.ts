// Which To do and "Go to" focus targets mean "edit the trips", and where the dialog then puts focus.
// Pure: no React, no DOM, no network (ED-7).

export type DialogFocus = 'first' | 'issue';

/** `field:tripVolume` opens on the first field; `field:tripErrors` on the first problem's field. */
export function dialogFocusFor(target: string | null): DialogFocus | null {
  if (target === 'field:tripVolume') return 'first';
  if (target === 'field:tripErrors') return 'issue';
  return null;
}
