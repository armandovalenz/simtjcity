// jsdom has no `scrollIntoView`; browsers always do. One guarded call keeps both happy.
export function scrollIntoViewIfAble(el: HTMLElement | null | undefined): void {
  if (el === null || el === undefined) return;
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
}
