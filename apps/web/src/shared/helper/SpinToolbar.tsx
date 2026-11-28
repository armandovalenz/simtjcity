// The Spín help menu: a pill of icon buttons with tooltips. One tab stop (roving tabindex);
// arrow keys move between items, Home and End jump to the ends, Escape is handled by the widget.
import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { useT } from '../i18n/i18n';
import { Icon } from '../icons/Icon';
import { cx } from '../ui/cx';
import { Tooltip } from '../ui/Tooltip';
export type SpinSection = 'help' | 'glossary' | 'shortcuts' | 'memory';
export type SpinMenuItemId = 'chat' | SpinSection;
export interface SpinToolbarProps {
  readonly orientation: 'vertical' | 'horizontal';
  /** The section currently expanded, so its item shows `aria-pressed`. */
  readonly active: SpinSection | null;
  readonly onSelect: (item: SpinMenuItemId) => void;
  /** Compact in-panel variant: a segmented control with a tonal selected state. */
  readonly compact?: boolean;
  /** When set, the chat item also shows `aria-pressed` (true while no section is expanded). */
  readonly chatActive?: boolean;
  readonly className?: string;
}
function SparkleCheckIcon(): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9.9 3.4 11 6.7a2 2 0 0 0 1.3 1.3l3.3 1.1-3.3 1.1A2 2 0 0 0 11 11.5L9.9 14.8 8.8 11.5A2 2 0 0 0 7.5 10.2L4.2 9.1 7.5 8A2 2 0 0 0 8.8 6.7z" />
      <path d="m14 18 2.5 2.5L21 15.5" />
    </svg>
  );
}
function ChatIcon(): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M21 12a8 8 0 0 1-11.7 7.1L3 20.5l1.4-4.9A8 8 0 1 1 21 12z" />
    </svg>
  );
}
export function SpinToolbar({
  orientation,
  active,
  onSelect,
  compact = false,
  chatActive,
  className,
}: SpinToolbarProps): ReactElement {
  const t = useT();
  const [current, setCurrent] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const items: readonly {
    readonly id: SpinMenuItemId;
    readonly label: string;
    readonly icon: ReactElement;
  }[] = [
    { id: 'chat', label: t('helper.menuChat'), icon: <ChatIcon /> },
    { id: 'help', label: t('helper.menuHelp'), icon: <Icon name="info" size={18} /> },
    { id: 'glossary', label: t('helper.menuGlossary'), icon: <Icon name="list" size={18} /> },
    { id: 'shortcuts', label: t('helper.menuShortcuts'), icon: <Icon name="keyboard" size={18} /> },
    { id: 'memory', label: t('helper.menuMemory'), icon: <SparkleCheckIcon /> },
  ];
  const vertical = orientation === 'vertical';
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const prev = vertical ? 'ArrowUp' : 'ArrowLeft';
    const next = vertical ? 'ArrowDown' : 'ArrowRight';
    let target: number | null = null;
    if (event.key === next) target = (current + 1) % items.length;
    else if (event.key === prev) target = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = items.length - 1;
    if (target === null) return;
    event.preventDefault();
    setCurrent(target);
    barRef.current?.querySelectorAll<HTMLElement>('button')[target]?.focus();
  };
  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t('helper.menuLabel')}
      aria-orientation={orientation}
      data-spin-toolbar=""
      onKeyDown={onKeyDown}
      className={cx(
        compact
          ? 'spin-seg'
          : 'flex gap-1 rounded-full border border-line-strong bg-surface p-1 text-on-surface shadow-overlay',
        !compact && (vertical ? 'flex-col' : 'flex-row justify-center'),
        className,
      )}
    >
      {items.map((item, index) => (
        <Tooltip
          key={item.id}
          label={item.label}
          side={vertical ? 'top' : 'bottom'}
          {...(compact ? { className: 'flex-1' } : {})}
        >
          <button
            type="button"
            aria-label={item.label}
            aria-pressed={item.id === 'chat' ? chatActive : active === item.id}
            tabIndex={index === current ? 0 : -1}
            data-spin-item={item.id}
            className={cx(
              compact
                ? 'spin-seg-item'
                : 'inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-transparent hover:bg-hover aria-pressed:bg-primary-container aria-pressed:text-on-primary-container',
              'motion-safe:transition-colors',
            )}
            onFocus={() => {
              setCurrent(index);
            }}
            onClick={() => {
              onSelect(item.id);
            }}
          >
            {item.icon}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
