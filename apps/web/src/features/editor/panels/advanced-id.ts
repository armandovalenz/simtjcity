export const ADVANCED_ID = 'ed-advanced';

/** Opens the "Advanced" section so a control inside it can take focus. */
export function revealAdvanced(): void {
  const el = document.getElementById(ADVANCED_ID);
  if (el instanceof HTMLDetailsElement) el.open = true;
}
