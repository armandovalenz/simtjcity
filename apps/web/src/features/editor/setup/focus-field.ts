// Finds the element a To do item or a "Go to" button points at. A target is an element id
// (`id:ed-od-h`) or a `data-setup-field` token (`field:entrance:zone-a`). Tokens are space separated
// on the element, so one control can answer several items. Returns false while it is not rendered,
// so the caller can try again after the step that owns it has opened.
const quote = (value: string): string => value.replace(/["\\]/g, '\\$&');
export function focusTarget(target: string): boolean {
  let el: Element | null = null;
  if (target.startsWith('id:')) el = document.getElementById(target.slice(3));
  else if (target.startsWith('field:')) {
    el = document.querySelector(`[data-setup-field~="${quote(target.slice(6))}"]`);
  }
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement && el.disabled) return false;
  el.focus({ preventScroll: false });
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  return true;
}
export const fieldTarget = (token: string): string => `field:${token}`;
export const idTarget = (id: string): string => `id:${id}`;
export const stepHeadId = (step: string): string => `ed-setup-head-${step}`;
