// Keeps the floating launcher clear of `data-spin-avoid` elements. The lift is a transform on the
// container, so layout never changes; CSS animates it unless the user prefers reduced motion.
import { useEffect, type RefObject } from 'react';
import { computeLauncherLift, SPIN_AVOID_ATTRIBUTE, type AvoidRect } from './launcher-avoid';

const SELECTOR = `[${SPIN_AVOID_ATTRIBUTE}]`;

function toRect(r: DOMRect): AvoidRect {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

export function useLauncherAvoid(
  containerRef: RefObject<HTMLElement | null>,
  buttonRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const container = containerRef.current;
    const button = buttonRef.current;
    if (!enabled || container === null || button === null) return undefined;
    let frame = 0;
    let applied = 0;
    const observed = new Set<Element>();
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            schedule();
          });

    function measure(): void {
      frame = 0;
      if (container === null || button === null) return;
      // `undefined` where the Fullscreen API is missing (some browsers, jsdom); treat as not fullscreen.
      const fullscreen = document.fullscreenElement ?? null;
      if (fullscreen !== null && !fullscreen.contains(container)) return;
      const root: ParentNode = fullscreen ?? document;
      const elements = Array.from(root.querySelectorAll(SELECTOR)).filter(
        (el) => !container.contains(el),
      );
      if (resizeObserver !== null) {
        for (const el of elements) {
          if (!observed.has(el)) {
            resizeObserver.observe(el);
            observed.add(el);
          }
        }
        for (const el of Array.from(observed)) {
          if (!elements.includes(el)) {
            resizeObserver.unobserve(el);
            observed.delete(el);
          }
        }
      }
      // Resting geometry from layout values, which a running transform animation does not change.
      const viewport = {
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      };
      const css = getComputedStyle(container);
      const bottomGap = Number.parseFloat(css.bottom) || 0;
      const rightGap = Number.parseFloat(css.right) || 0;
      const restBottom = viewport.height - bottomGap;
      const restRight = viewport.width - rightGap;
      const box: AvoidRect = {
        left: restRight - container.offsetWidth,
        right: restRight,
        top: restBottom - container.offsetHeight,
        bottom: restBottom,
      };
      const buttonTop = box.top + button.offsetTop;
      const buttonRect: AvoidRect = {
        left: restRight - container.offsetWidth + button.offsetLeft,
        right: restRight - container.offsetWidth + button.offsetLeft + button.offsetWidth,
        top: buttonTop,
        bottom: buttonTop + button.offsetHeight,
      };
      const lift = computeLauncherLift({
        container: box,
        button: buttonRect,
        avoid: elements.map((el) => toRect(el.getBoundingClientRect())),
        viewport,
      });
      if (lift !== applied) {
        applied = lift;
        container.style.transform = lift === 0 ? '' : `translateY(${String(-lift)}px)`;
      }
    }
    function schedule(): void {
      if (frame === 0) frame = requestAnimationFrame(measure);
    }

    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [SPIN_AVOID_ATTRIBUTE],
    });
    resizeObserver?.observe(document.documentElement);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    document.addEventListener('fullscreenchange', schedule);
    schedule();
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      document.removeEventListener('fullscreenchange', schedule);
      container.style.transform = '';
    };
  }, [containerRef, buttonRef, enabled]);
}
