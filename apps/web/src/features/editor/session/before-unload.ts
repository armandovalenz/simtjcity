// The one `beforeunload` listener of the editor (Requirements 11.7, 15.8).
let listener: ((event: BeforeUnloadEvent) => void) | null = null;

/** Registers or removes the one `beforeunload` listener of the editor (11.7). */
export function setBeforeUnloadListener(register: boolean): void {
  if (register) {
    if (listener !== null) return;
    listener = (event) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', listener);
    return;
  }
  if (listener === null) return;
  window.removeEventListener('beforeunload', listener);
  listener = null;
}
