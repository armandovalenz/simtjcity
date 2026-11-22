// Which To do and "Go to" focus targets live inside a dialog, which dialog that is, and where the
// dialog then puts focus. Generic over the editor's dialogs: trips, entrances and exits, places.
// Pure: no React, no DOM, no network (ED-7).
export type DialogFocus = 'first' | 'issue';
export type DialogName = 'trips' | 'entrances' | 'places';
export interface DialogTarget {
  readonly dialog: DialogName;
  /** `issue` focuses the first problem's field, `first` the first editable control (or the row). */
  readonly focus: DialogFocus;
  /** The row to focus (a place id for entrances and places), or null for the first row. */
  readonly rowKey: string | null;
}

const ROW_TOKEN = /^field:(entrance|exit):(.+)$/;
const PLACE_TOKEN = /^field:place:(.+)$/;

/** `field:tripVolume` and `field:tripErrors` open trips; `field:entrance:{id}` entrances; `field:place:{id}` places. */
export function dialogTargetFor(target: string | null): DialogTarget | null {
  if (target === null) return null;
  if (target === 'field:tripVolume') return { dialog: 'trips', focus: 'first', rowKey: null };
  if (target === 'field:tripErrors') return { dialog: 'trips', focus: 'issue', rowKey: null };
  const row = ROW_TOKEN.exec(target);
  if (row !== null) return { dialog: 'entrances', focus: 'first', rowKey: row[2] ?? null };
  const place = PLACE_TOKEN.exec(target);
  if (place !== null) return { dialog: 'places', focus: 'first', rowKey: place[1] ?? null };
  return null;
}

/** The trips-only view of the mapping, kept for callers that only care about the trips dialog. */
export function dialogFocusFor(target: string | null): DialogFocus | null {
  const found = dialogTargetFor(target);
  return found?.dialog === 'trips' ? found.focus : null;
}
