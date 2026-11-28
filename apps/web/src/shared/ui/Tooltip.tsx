// Tooltip: a short text label for a control, shown on hover and on keyboard focus.
//   - Opens after ~300 ms of hover (immediately under prefers-reduced-motion); keyboard focus
//     (`:focus-visible`) opens it at once. Closes on Escape, blur and mouse leave. The pointer can
//     move onto the tooltip without closing it (WCAG 1.4.13: dismissible, hoverable, persistent).
//   - `role="tooltip"`; while open the trigger carries `aria-describedby` pointing at it.
//   - Placed below the trigger and flipped above when it would leave the viewport; never over the
//     trigger. Rendered into the nearest open <dialog> or fullscreen element so it stays visible in
//     the top layer, and into <body> otherwise.
// The single child is the trigger (a button, link or input). The wrapper is an inline-flex <span>
// that only listens; it adds no semantics.
import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
export const TOOLTIP_DELAY_MS = 300;
const HIDE_GRACE_MS = 120;
const GAP_PX = 8;
const EDGE_PX = 8;
export interface TooltipProps {
  /** The action name. Already translated. */
  readonly label: string;
  /** The trigger element. It must accept `aria-describedby`. */
  readonly children: ReactElement<{ 'aria-describedby'?: string }>;
  /** Preferred side; flips when it does not fit. Default `bottom`. */
  readonly side?: 'top' | 'bottom';
  /** Classes for the wrapper, for example `w-full`. */
  readonly className?: string;
}
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}
/** The nearest open dialog or the fullscreen element that contains `node`, else `document.body`. */
export function tooltipContainer(node: Element): HTMLElement {
  const fullscreen = document.fullscreenElement;
  for (let el: Element | null = node.parentElement; el !== null; el = el.parentElement) {
    if (el === fullscreen) return el as HTMLElement;
    if (el instanceof HTMLDialogElement && el.open) return el;
  }
  return document.body;
}
function focusVisible(target: EventTarget): boolean {
  try {
    return (target as Element).matches(':focus-visible');
  } catch {
    return true;
  }
}
interface Position {
  readonly left: number;
  readonly top: number;
}
export function Tooltip({
  label,
  children,
  side = 'bottom',
  className,
}: TooltipProps): ReactElement {
  const id = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const clearTimers = useCallback((): void => {
    if (showTimer.current !== null) clearTimeout(showTimer.current);
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    showTimer.current = null;
    hideTimer.current = null;
  }, []);
  const hide = useCallback((): void => {
    clearTimers();
    setOpen(false);
    setPosition(null);
  }, [clearTimers]);
  const showNow = (): void => {
    clearTimers();
    setOpen(true);
  };
  const scheduleShow = (): void => {
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    hideTimer.current = null;
    if (open) return;
    if (prefersReducedMotion()) {
      showNow();
      return;
    }
    if (showTimer.current === null) showTimer.current = setTimeout(showNow, TOOLTIP_DELAY_MS);
  };
  const scheduleHide = (): void => {
    if (showTimer.current !== null) clearTimeout(showTimer.current);
    showTimer.current = null;
    if (hideTimer.current === null) hideTimer.current = setTimeout(hide, HIDE_GRACE_MS);
  };
  useEffect(() => clearTimers, [clearTimers]);
  // Escape dismisses wherever focus is, including when only the pointer is on the trigger.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') hide();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [open, hide]);
  // Measure after the bubble mounts, before paint, and clamp into the viewport.
  useLayoutEffect(() => {
    if (!open || wrapper.current === null || bubble.current === null) return;
    const trigger = wrapper.current.getBoundingClientRect();
    const size = bubble.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const below = trigger.bottom + GAP_PX;
    const above = trigger.top - GAP_PX - size.height;
    const fitsBelow = below + size.height + EDGE_PX <= vh;
    const fitsAbove = above >= EDGE_PX;
    const placeBelow = side === 'bottom' ? fitsBelow || !fitsAbove : !fitsAbove && fitsBelow;
    const top = placeBelow ? below : above;
    const centered = trigger.left + trigger.width / 2 - size.width / 2;
    const left = Math.max(EDGE_PX, Math.min(centered, vw - size.width - EDGE_PX));
    setPosition({ left, top });
  }, [open, side, label]);
  const existing = children.props['aria-describedby'];
  const describedBy = open ? [existing, id].filter(Boolean).join(' ') : existing;
  const trigger =
    describedBy === undefined
      ? children
      : cloneElement(children, { 'aria-describedby': describedBy });
  return (
    <span
      ref={wrapper}
      className={cx('inline-flex', className)}
      onMouseEnter={scheduleShow}
      onMouseLeave={scheduleHide}
      onFocus={(event) => {
        if (focusVisible(event.target)) showNow();
      }}
      onBlur={hide}
    >
      {trigger}
      {open && wrapper.current !== null
        ? createPortal(
            <span
              ref={bubble}
              id={id}
              role="tooltip"
              onMouseEnter={scheduleShow}
              onMouseLeave={scheduleHide}
              style={{
                position: 'fixed',
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                visibility: position === null ? 'hidden' : 'visible',
                zIndex: 'var(--z-tooltip)',
              }}
              className="pointer-events-auto w-max max-w-64 rounded-md bg-on-surface px-2 py-1 text-xs font-medium leading-4 text-surface shadow-overlay"
            >
              {label}
            </span>,
            tooltipContainer(wrapper.current),
          )
        : null}
    </span>
  );
}
