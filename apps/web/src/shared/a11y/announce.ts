// `announce` writes into the single Live_Region (Requirement 10.4). It clears the text, then sets
// it on the next animation frame, so the same message twice is read twice.
import type { Translated } from '../i18n/i18n';

type Writer = (text: string) => void;

let writer: Writer | null = null;
let pendingFrame: number | null = null;

/** Called by `LiveRegion` on mount and unmount. */
export function registerLiveRegion(next: Writer | null): void {
  writer = next;
  if (next === null && pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
  }
}

/** Only `t()` returns `Translated`, so every announcement comes from the Message_Catalog (15.4). */
export function announce(message: Translated): void {
  const write = writer;
  if (write === null) return;
  write('');
  if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    write(message);
  });
}
