// "Source" disclosure (Requirements 7.3, 11.4, 16.19; design R-04). A button toggles a details
// region. Enter and Space toggle (native button), Escape closes and returns focus to the button.
// It is a disclosure, not a popover, so it needs no focus trap.
//
// With `label`, the trigger is a compact info-icon button whose accessible name (and tooltip) is
// that label, for example "Source: Mean travel time, Baseline: Zona Río · v1" in a table cell.
// Without it, the trigger is the text button "Source". The details region is the same in both.
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button, Icon, Tooltip, useT, type MessageKey } from '../../../shared';

export interface SourceDetail {
  readonly labelKey: MessageKey;
  readonly value: string;
}

export interface SourceDisclosureProps {
  /** One list per source run (or per demand revision). */
  readonly groups: readonly (readonly SourceDetail[])[];
  /** Accessible name of a compact icon trigger (`comparison.source.buttonFor`). */
  readonly label?: string;
}

const COMPACT_CLASS =
  'ml-1 inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-transparent align-middle text-muted transition-colors hover:border-line hover:bg-hover hover:text-primary aria-expanded:border-line aria-expanded:text-primary';

export function SourceDisclosure({ groups, label }: SourceDisclosureProps): ReactElement {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const regionId = useId();
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };
  const toggle = (): void => {
    setOpen((v) => !v);
  };
  return (
    <span
      onKeyDown={onKeyDown}
      className={
        label === undefined ? 'mt-1 block text-left font-normal' : 'inline text-left font-normal'
      }
    >
      {label === undefined ? (
        <Button
          ref={button}
          icon="info"
          className="min-h-0 gap-1 px-2 py-0.5 text-xs"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={toggle}
        >
          {t('comparison.source.button')}
        </Button>
      ) : (
        <Tooltip label={label}>
          <button
            ref={button}
            type="button"
            aria-label={label}
            aria-expanded={open}
            aria-controls={regionId}
            className={COMPACT_CLASS}
            onClick={toggle}
          >
            <Icon name="info" size={14} />
          </button>
        </Tooltip>
      )}
      <div
        id={regionId}
        hidden={!open}
        className={open ? 'mt-2 rounded-md border border-line bg-sunken p-2 text-xs' : undefined}
      >
        {open
          ? groups.map((details, i) => (
              <dl key={i} className="m-0">
                {details.map((d) => (
                  <div key={d.labelKey} className="mb-1">
                    <dt className="font-semibold text-muted">{t(d.labelKey)}</dt>
                    <dd className="m-0 break-all font-mono">{d.value}</dd>
                  </div>
                ))}
              </dl>
            ))
          : null}
      </div>
    </span>
  );
}
