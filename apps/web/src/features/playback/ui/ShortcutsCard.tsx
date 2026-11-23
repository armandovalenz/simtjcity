// Shortcuts card: the four main camera keys, collapsed by default, with a "?" button that expands
// the full list (Camera_Key_Help). The keys shown are the ones `camera-keymap.ts` really maps.
import { useId, useState, type ReactElement } from 'react';
import { CameraKeyHelp } from '../camera/CameraKeyHelp';
import { Icon } from './icons';
import { useOverlayT } from './overlay-catalog';

export function ShortcutsCard(): ReactElement {
  const ot = useOverlayT();
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const label = ot(expanded ? 'ui.shortcuts.collapse' : 'ui.shortcuts.expand');
  return (
    <section aria-labelledby={titleId} data-testid="shortcuts-card" className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="m-0 text-sm font-medium">
          {ot('ui.shortcuts.title')}
        </h3>
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={label}
          title={label}
          className="inline-flex size-7 items-center justify-center rounded-md border border-line bg-surface text-primary hover:bg-primary-container"
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          <Icon name="help" size={16} />
        </button>
      </div>
      <ul className="m-0 list-none p-0 text-xs text-muted">
        <li>{ot('ui.shortcuts.move')}</li>
        <li>{ot('ui.shortcuts.rotate')}</li>
        <li>{ot('ui.shortcuts.zoom')}</li>
        <li>{ot('ui.shortcuts.reset')}</li>
      </ul>
      <CameraKeyHelp visible={expanded} />
    </section>
  );
}
