// The message box of the Spín panel: a rounded input that grows with its text up to six lines, with
// the send button inside it. Enter sends and Shift+Enter adds a line (not while an IME is
// composing). While a reply is pending the box and the button are disabled. The label is
// visually hidden but is the accessible name; the hint is the accessible description.
import {
  forwardRef,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import { MAX_HELPER_MESSAGE_LENGTH } from '@simtj/contracts';
import { useT } from '../i18n/i18n';
import { Icon } from '../icons/Icon';

export const COMPOSER_MAX_LINES = 6;
const FALLBACK_LINE_PX = 22;

export interface SpinComposerProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly pending: boolean;
}

export const SpinComposer = forwardRef<HTMLTextAreaElement, SpinComposerProps>(
  function SpinComposer({ value, onChange, onSubmit, pending }, forwarded): ReactElement {
    const t = useT();
    const inputId = useId();
    const hintId = useId();
    const own = useRef<HTMLTextAreaElement | null>(null);

    // Grow to the content, up to COMPOSER_MAX_LINES lines, then scroll inside the box.
    useLayoutEffect(() => {
      const el = own.current;
      if (el === null) return;
      const style = getComputedStyle(el);
      const parsed = parseFloat(style.lineHeight);
      const line = Number.isFinite(parsed) ? parsed : FALLBACK_LINE_PX;
      const chrome =
        parseFloat(style.paddingTop || '0') +
        parseFloat(style.paddingBottom || '0') +
        parseFloat(style.borderTopWidth || '0') +
        parseFloat(style.borderBottomWidth || '0');
      const max = line * COMPOSER_MAX_LINES + (Number.isFinite(chrome) ? chrome : 0);
      el.style.height = 'auto';
      const next = Math.min(el.scrollHeight + (el.offsetHeight - el.clientHeight), max);
      el.style.height = `${String(Math.ceil(next))}px`;
      el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    }, [value]);

    const setRefs = (el: HTMLTextAreaElement | null): void => {
      own.current = el;
      if (typeof forwarded === 'function') forwarded(el);
      else if (forwarded !== null) forwarded.current = el;
    };
    const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        onSubmit();
      }
    };
    const submit = (event: SyntheticEvent): void => {
      event.preventDefault();
      onSubmit();
    };
    const empty = value.trim() === '';
    return (
      <form
        onSubmit={submit}
        className="sticky bottom-0 flex flex-col gap-1.5 bg-transparent px-3 pt-2 pb-3"
      >
        <label htmlFor={inputId} className="sr-only">
          {t('helper.inputLabel')}
        </label>
        <div className="relative">
          <textarea
            id={inputId}
            ref={setRefs}
            rows={1}
            value={value}
            disabled={pending}
            maxLength={MAX_HELPER_MESSAGE_LENGTH}
            aria-describedby={hintId}
            data-spin-input=""
            className="block max-h-none min-h-11 w-full resize-none rounded-2xl border border-line-strong bg-surface py-2.5 pr-12 pl-3.5 text-[0.9375rem] leading-[1.55] text-on-surface disabled:cursor-not-allowed disabled:bg-sunken"
            onChange={(e) => {
              onChange(e.target.value);
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="submit"
            aria-label={t('helper.send')}
            disabled={pending || empty}
            className="absolute right-2 bottom-2 inline-flex size-8 items-center justify-center rounded-full bg-primary text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60 motion-safe:transition-colors"
          >
            <Icon name="arrow-up" size={18} />
          </button>
        </div>
        <p id={hintId} className="m-0 px-1 text-xs text-muted">
          {t('helper.inputHint')}
        </p>
      </form>
    );
  },
);
