// Language switcher (Requirement 15.8): a compact menu button (flag and two-letter code, e.g.
// "ES") that opens a listbox of locales, each with its flag and full name. The button's accessible
// name is "Language: <current name>", and the tooltip shows the full name. Keyboard: Enter, Space or ArrowDown opens; ArrowUp/ArrowDown/Home/End move;
// Enter or Space picks; Escape closes and returns focus to the button; Tab closes. Focus stays on
// the listbox and `aria-activedescendant` names the active option.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useLocale, useT, type MessageKey } from '../../shared/i18n/i18n';
import { isSupportedLocale, type Locale } from '../../shared/i18n/locale';
import { Flag, Icon } from '../../shared/icons';
import { Tooltip, cx, useAnchoredPosition } from '../../shared/ui';
import { HEADER_GHOST } from './header-classes';
const NAME_KEY: Readonly<Record<Locale, MessageKey>> = {
  'es-MX': 'locale.esMX',
  'en-US': 'locale.enUS',
};
const ORDER: readonly Locale[] = ['es-MX', 'en-US'];
/** The language subtag, upper-cased: "ES", "EN". A code, not translated text. */
function shortCode(locale: Locale): string {
  return locale.slice(0, 2).toUpperCase();
}
export function LanguageSwitcher(): ReactElement {
  const t = useT();
  const [locale, setLocale] = useLocale();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listbox = useRef<HTMLUListElement>(null);
  const baseId = useId();
  const position = useAnchoredPosition(open, button);
  const optionId = (index: number): string => `${baseId}-opt-${String(index)}`;
  const options = ORDER;
  const openList = (): void => {
    setActive(Math.max(0, options.indexOf(locale)));
    setOpen(true);
  };
  const close = (refocus: boolean): void => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const choose = (index: number): void => {
    const next = options[index];
    if (next !== undefined && isSupportedLocale(next)) setLocale(next);
    close(true);
  };
  useEffect(() => {
    if (open) listbox.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      // The list is in a portal, so it is not inside `root`.
      const target = event.target as Node;
      if (root.current?.contains(target) === true || listbox.current?.contains(target) === true)
        return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);
  const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openList();
    }
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    const last = options.length - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        event.preventDefault();
        setActive(last);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(active);
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
      default:
        break;
    }
  };
  const language = t('nav.language');
  const currentName = t(NAME_KEY[locale]);
  return (
    <div ref={root} className="relative">
      <Tooltip label={currentName} suppressed={open}>
        <button
          ref={button}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${baseId}-list`}
          aria-label={t('nav.languageCurrent', { name: currentName })}
          onClick={() => {
            if (open) close(false);
            else openList();
          }}
          onKeyDown={onButtonKeyDown}
          className={cx(HEADER_GHOST, 'gap-1.5 px-2')}
        >
          <Flag locale={locale} />
          <span aria-hidden="true" className="text-xs font-semibold tracking-wide">
            {shortCode(locale)}
          </span>
          <Icon name="chevron-down" size={14} className="text-muted" />
        </button>
      </Tooltip>
      {createPortal(
        <ul
          ref={listbox}
          id={`${baseId}-list`}
          role="listbox"
          tabIndex={-1}
          aria-label={language}
          aria-activedescendant={open ? optionId(active) : undefined}
          hidden={!open}
          style={position}
          onKeyDown={onListKeyDown}
          className="m-0 min-w-48 list-none rounded-lg border border-line bg-raised p-1 shadow-overlay"
        >
          {options.map((value, index) => (
            <li
              key={value}
              id={optionId(index)}
              role="option"
              lang={value}
              aria-selected={value === locale}
              onClick={() => {
                choose(index);
              }}
              onMouseMove={() => {
                setActive(index);
              }}
              className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm text-on-surface ${index === active ? 'bg-hover' : ''}`}
            >
              <Flag locale={value} />
              <span className="flex-1">{t(NAME_KEY[value])}</span>
              {value === locale ? <Icon name="check" size={16} /> : null}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}
