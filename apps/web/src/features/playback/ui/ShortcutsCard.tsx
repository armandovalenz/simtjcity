// Shortcuts card: the four main camera keys, collapsed by default, with a "?" button that expands
// the full list (Camera_Key_Help). The keys shown are the ones `camera-keymap.ts` really maps.
import { useId, useState, type ReactElement } from 'react';
import { CameraKeyHelp } from '../camera/CameraKeyHelp';
import { Icon, IconButton } from '../../../shared';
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
          <Icon name="keyboard" className="me-1.5 inline align-text-bottom" />
          {ot('ui.shortcuts.title')}
        </h3>
        <IconButton
          icon="help-circle"
          iconSize={16}
          label={label}
          variant="secondary"
          className="size-7"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
          }}
        />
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
