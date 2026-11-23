// A collapsible panel floating over the map. The header is one native button (keyboard and
// screen-reader reachable, `aria-expanded`, visible focus ring from the shell). The body stays
// mounted while collapsed, only hidden, so what lives inside (portal targets, timers, rankings)
// keeps running. Open or closed is remembered for the browser session.
import { useId, type ReactElement, type ReactNode } from 'react';
import { Icon, Tooltip, cx, type IconName } from '../../../shared';
import { SURFACE } from './classes';
import { useOverlayT } from './overlay-catalog';
import { panelsOpenByDefault, useSessionFlag } from './use-session-flag';

export interface FloatingPanelProps {
  side: 'left' | 'right';
  title: string;
  icon: IconName;
  /** Session storage key of the open flag. */
  storageKey: string;
  children: ReactNode;
  testId?: string;
}

export function FloatingPanel({
  side,
  title,
  icon,
  storageKey,
  children,
  testId,
}: FloatingPanelProps): ReactElement {
  const ot = useOverlayT();
  const bodyId = useId();
  const [open, setOpen] = useSessionFlag(storageKey, panelsOpenByDefault);
  const left = side === 'left';
  const chevron: IconName = open ? (left ? 'chevron-left' : 'chevron-right') : icon;
  const hint = open ? ot('ui.panel.hide', { panel: title }) : ot('ui.panel.show', { panel: title });
  return (
    <aside
      aria-label={title}
      data-testid={testId}
      data-open={open}
      data-card-avoid={side}
      className={cx(
        'pointer-events-none absolute top-12 bottom-28 z-10 flex min-h-0 max-w-[calc(50%-1rem)] flex-col gap-2',
        left ? 'left-3 items-start' : 'right-3 items-end',
      )}
    >
      <Tooltip label={hint} side="bottom">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => {
            setOpen(!open);
          }}
          className={cx(
            SURFACE,
            'pointer-events-auto inline-flex min-h-9 shrink-0 items-center gap-2 px-3 py-1 text-sm font-medium hover:bg-primary-container',
            !left && 'flex-row-reverse',
          )}
        >
          <Icon name={chevron} />
          <span>{title}</span>
        </button>
      </Tooltip>
      <div
        id={bodyId}
        hidden={!open}
        className={cx(
          SURFACE,
          'pointer-events-auto min-h-0 w-64 overflow-y-auto overscroll-contain p-3 text-sm',
        )}
      >
        <div className="flex flex-col gap-3">{children}</div>
      </div>
    </aside>
  );
}
