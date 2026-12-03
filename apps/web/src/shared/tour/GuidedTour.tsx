// The guided tour overlay (coach marks). A dimmed backdrop with a spotlight cut around the current
// step's anchor, and a card with the title, the body, "Step N of M", progress dots and Back /
// Next / Skip tour (Finish on the last step).
//
// Accessibility: the card is `role="dialog"` with `aria-modal`, labelled by its title and
// described by its body. Focus moves into the card on open and stays there (Tab wraps, and focus
// that lands outside is pulled back). Escape closes it (counted as a skip), the arrow keys move
// between steps, and each step change is announced by a polite live region inside the dialog, so
// it is read even though the page behind is modal-hidden. Focus returns to the trigger on close.
//
// CSP: no `style` attribute in the markup. The spotlight is an SVG mask whose geometry is set
// through SVG attributes, and the card position goes through two CSS custom properties written
// with `style.setProperty` (CSSOM, allowed by `style-src 'self'`; the same pattern as the
// playback Vehicle_Card), read by the `left-(--tour-x) top-(--tour-y)` classes.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { SpinLogo } from '../helper/SpinLogo';
import { useT } from '../i18n/i18n';
import { Button } from '../ui/Button';
import { cx } from '../ui/cx';
import { placeTourCard, spotlightRect, type TourRect, type TourSize } from './tour-placement';
import {
  anchorSelector,
  availableSteps,
  stepAfter,
  type TourAnchor,
  type TourStep,
  type TourStepId,
} from './tour-steps';

export type TourCloseReason = 'finish' | 'skip';

export interface GuidedTourProps {
  readonly steps: readonly TourStep[];
  readonly onClose: (reason: TourCloseReason) => void;
  /** Focus goes back here on close; `#main` when it is gone. */
  readonly returnFocusTo: HTMLElement | null;
}

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const SPOTLIGHT_RADIUS = 10;

/** The anchor element when it is in the document and not inside a `hidden` subtree. */
export function findTourAnchor(anchor: TourAnchor): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(anchorSelector(anchor));
  if (el === null || el.closest('[hidden]') !== null) return null;
  return el;
}

const hasAnchor = (anchor: TourAnchor): boolean => findTourAnchor(anchor) !== null;

function viewportSize(): TourSize {
  return {
    width: document.documentElement.clientWidth || window.innerWidth,
    height: document.documentElement.clientHeight || window.innerHeight,
  };
}

/** `scrollIntoView` is missing in some test DOMs. */
function revealAnchor(el: HTMLElement): void {
  const scroll = (el as Partial<Pick<HTMLElement, 'scrollIntoView'>>).scrollIntoView;
  if (scroll !== undefined) scroll.call(el, { block: 'nearest', inline: 'nearest' });
}

/** Ids from `useId` may hold characters that are awkward inside `url(#...)`. */
function svgId(raw: string): string {
  return `tour-mask-${raw.replace(/[^a-zA-Z0-9_-]/gu, '')}`;
}

export function GuidedTour({ steps, onClose, returnFocusTo }: GuidedTourProps): ReactElement {
  const t = useT();
  const titleId = useId();
  const bodyId = useId();
  const exampleId = useId();
  const maskId = svgId(useId());
  const cardRef = useRef<HTMLDivElement>(null);
  const [currentId, setCurrentId] = useState<TourStepId | null>(
    () => availableSteps(steps, hasAnchor)[0]?.id ?? null,
  );
  const [hole, setHole] = useState<TourRect | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [, setDomVersion] = useState(0);
  const moved = useRef(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Anchors are read from the document during render, so re-render when the page around the tour
  // changes (the Spín launcher unmounts when its panel opens, a nav item appears with a role).
  useEffect(() => {
    const observer = new MutationObserver((records) => {
      const overlay = overlayRef.current;
      if (records.every((r) => overlay !== null && overlay.contains(r.target))) return;
      setDomVersion((n) => n + 1);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'data-tour'],
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  const visible = availableSteps(steps, hasAnchor);
  const index = visible.findIndex((s) => s.id === currentId);
  const step = index >= 0 ? visible[index] : undefined;
  const total = visible.length;
  const isLast = index === total - 1;

  const go = useCallback(
    (direction: 1 | -1): void => {
      if (currentId === null) return;
      const next = stepAfter(steps, hasAnchor, currentId, direction);
      if (next === null) {
        onClose('finish');
        return;
      }
      if (next.id === currentId) return;
      moved.current = true;
      setCurrentId(next.id);
    },
    [currentId, steps, onClose],
  );

  // A step whose anchor went away while it was showing: move on to the next one that exists.
  useEffect(() => {
    if (currentId === null) {
      onClose('finish');
      return;
    }
    if (step === undefined) go(1);
  }, [currentId, step, go, onClose]);

  // Announce every step change after the first (the first is read from the dialog's name).
  useEffect(() => {
    if (!moved.current || step === undefined) return;
    setAnnouncement(
      t('tour.stepAnnouncement', {
        current: String(index + 1),
        total: String(total),
        title: t(step.titleKey),
      }),
    );
  }, [step, index, total, t]);

  // Measure the anchor and the card before paint, and again on scroll and resize.
  useLayoutEffect(() => {
    if (step === undefined) return;
    const anchorEl = step.anchor === null ? null : findTourAnchor(step.anchor);
    if (anchorEl !== null) revealAnchor(anchorEl);
    const measure = (): void => {
      const card = cardRef.current;
      if (card === null) return;
      const viewport = viewportSize();
      const box = anchorEl?.getBoundingClientRect();
      const anchorRect: TourRect | null =
        box === undefined
          ? null
          : { left: box.left, top: box.top, width: box.width, height: box.height };
      const size = card.getBoundingClientRect();
      const at = placeTourCard(anchorRect, { width: size.width, height: size.height }, viewport);
      card.style.setProperty('--tour-x', `${String(Math.round(at.left))}px`);
      card.style.setProperty('--tour-y', `${String(Math.round(at.top))}px`);
      card.dataset['tourSide'] = at.side;
      setHole(anchorRect === null ? null : spotlightRect(anchorRect, viewport));
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, { capture: true });
      window.removeEventListener('resize', measure);
    };
  }, [step]);

  // Focus into the card on open and whenever the focused control disappears (Back on step 1).
  useEffect(() => {
    const card = cardRef.current;
    if (card !== null && !card.contains(document.activeElement)) card.focus();
  }, [step]);

  // Keep focus inside the card, and give it back to the trigger on close.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const card = cardRef.current;
      if (card !== null && !card.contains(event.target as Node)) card.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      if (returnFocusTo?.isConnected === true) returnFocusTo.focus();
      else document.getElementById('main')?.focus();
    };
  }, [returnFocusTo]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        onClose('skip');
        return;
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        go(1);
        return;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        go(-1);
        return;
      case 'Tab': {
        const card = cardRef.current;
        if (card === null) return;
        const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE));
        const first = items.at(0);
        const last = items.at(-1);
        if (first === undefined || last === undefined) {
          event.preventDefault();
          return;
        }
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === card)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      default:
        return;
    }
  };

  const featured = step?.featured === true;
  const describedBy = step?.exampleKey === undefined ? bodyId : `${bodyId} ${exampleId}`;

  return createPortal(
    <div ref={overlayRef} data-guided-tour="" className="fixed inset-0 z-(--z-modal)">
      <svg aria-hidden="true" width="100%" height="100%" className="absolute inset-0 size-full">
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {hole === null ? null : (
              <rect
                x={hole.left}
                y={hole.top}
                width={hole.width}
                height={hole.height}
                rx={SPOTLIGHT_RADIUS}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" mask={`url(#${maskId})`} className="fill-on-surface/60" />
        {hole === null ? null : (
          <rect
            data-tour-spotlight={featured ? 'featured' : 'default'}
            x={hole.left}
            y={hole.top}
            width={hole.width}
            height={hole.height}
            rx={SPOTLIGHT_RADIUS}
            fill="none"
            strokeWidth={featured ? 3 : 2}
            className={cx('stroke-primary', featured ? 'motion-safe:animate-pulse' : undefined)}
          />
        )}
      </svg>
      {step === undefined ? null : (
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={describedBy}
          tabIndex={-1}
          data-tour-step={step.id}
          onKeyDown={onKeyDown}
          className={cx(
            'absolute left-(--tour-x) top-(--tour-y) flex w-[22rem] max-w-[calc(100vw-1rem)] flex-col gap-3 whitespace-normal rounded-lg border bg-raised p-4 text-on-surface shadow-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-safe:transition-[left,top] motion-safe:duration-200',
            featured ? 'border-primary border-t-4' : 'border-line',
          )}
        >
          <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {announcement}
          </p>
          <div className="flex items-center gap-3">
            {featured ? <SpinLogo size={36} /> : null}
            <h2 id={titleId} className="m-0 text-base font-semibold leading-6">
              {t(step.titleKey)}
            </h2>
          </div>
          <p id={bodyId} className="m-0 text-sm leading-relaxed">
            {t(step.bodyKey)}
          </p>
          {step.exampleKey === undefined ? null : (
            <div
              id={exampleId}
              className="rounded-md bg-primary-container px-3 py-2 text-sm text-on-primary-container"
            >
              <p className="m-0 text-xs font-semibold">{t('tour.tryAsking')}</p>
              <p className="m-0 mt-1 italic">{t(step.exampleKey)}</p>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 text-xs text-muted">
              {t('tour.progress', { current: String(index + 1), total: String(total) })}
            </p>
            <ol aria-hidden="true" className="m-0 flex list-none items-center gap-1.5 p-0">
              {visible.map((s, i) => (
                <li
                  key={s.id}
                  className={cx(
                    'size-2 rounded-full motion-safe:transition-colors',
                    i === index ? 'bg-primary' : 'bg-line-strong',
                  )}
                />
              ))}
            </ol>
          </div>
          <p className="m-0 text-xs text-muted">{t('tour.keysHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose('skip');
              }}
              className="mr-auto rounded-md px-2 py-1.5 text-sm font-medium text-muted hover:bg-hover hover:text-on-surface motion-safe:transition-colors"
            >
              {t('tour.skip')}
            </button>
            {index > 0 ? (
              <Button
                className="px-4"
                onClick={() => {
                  go(-1);
                }}
              >
                {t('tour.back')}
              </Button>
            ) : null}
            <Button
              variant="primary"
              className="px-4"
              onClick={() => {
                if (isLast) onClose('finish');
                else go(1);
              }}
            >
              {t(isLast ? 'tour.finish' : 'tour.next')}
            </Button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
