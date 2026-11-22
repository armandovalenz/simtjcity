// "Source" disclosure (Requirements 7.3, 11.4, 16.19; design R-04). A button toggles a details
// region. Enter and Space toggle (native button), Escape closes and returns focus to the button.
// It is a disclosure, not a popover, so it needs no focus trap.
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { buttonClass, useT, type MessageKey } from '../../../shared';

export interface SourceDetail {
  readonly labelKey: MessageKey;
  readonly value: string;
}

export interface SourceDisclosureProps {
  /** One list per source run (or per demand revision). */
  readonly groups: readonly (readonly SourceDetail[])[];
}

export function SourceDisclosure({ groups }: SourceDisclosureProps): ReactElement {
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
  return (
    <span onKeyDown={onKeyDown} className="mt-1 block text-left font-normal">
      <button
        ref={button}
        type="button"
        className={buttonClass('secondary', 'min-h-0 px-2 py-0.5 text-xs')}
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        {t('comparison.source.button')}
      </button>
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
