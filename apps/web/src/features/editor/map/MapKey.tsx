// Map key (scenario-setup-ux R9.7, R9.8): one collapsible control in the map's top-right stack that
// replaces the always-on zone legend and desire-line legend. Open on the first visit, closed after
// that. Every entry says in words what a shape means, so nothing relies on color alone. The short
// "Synthetic demand" line is NOT in here: DesireLineLayer keeps it on the map whenever desire lines
// are drawn, so closing the key never hides it (R9.9).
import { useId, useState, type ReactElement } from 'react';
import { IconButton } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';

export const MAP_KEY_SEEN = 'simtj.editor.mapKeySeen';

const ENTRIES = [
  'editor.mapKey.solid',
  'editor.mapKey.dashed',
  'editor.mapKey.gateway',
  'editor.mapKey.width',
  'editor.mapKey.arrow',
  'editor.mapKey.through',
] as const;

/** Reads and records the "seen" flag; storage that throws (private mode) counts as "not seen". */
export function firstVisit(storage: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  try {
    if (storage === null) return true;
    const seen = storage.getItem(MAP_KEY_SEEN) !== null;
    if (!seen) storage.setItem(MAP_KEY_SEEN, '1');
    return !seen;
  } catch {
    return true;
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function MapKey(): ReactElement {
  const t = useEditorT();
  const panelId = useId();
  const [open, setOpen] = useState(() => firstVisit(browserStorage()));
  return (
    <div className="absolute right-3 top-44 z-10">
      <IconButton
        icon="list"
        label={t('editor.mapKey.button')}
        className="size-9 rounded-md bg-raised shadow-md hover:bg-sunken"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-control="mapKey"
        onClick={() => {
          setOpen((v) => !v);
        }}
      />
      {open ? (
        <div
          id={panelId}
          className="absolute right-12 top-0 z-10 w-64 rounded-md border border-line bg-raised p-2 text-xs text-on-surface shadow-md"
        >
          <p className="m-0 font-semibold">{t('editor.mapKey.heading')}</p>
          <ul className="m-0 mt-1 list-disc pl-4">
            {ENTRIES.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
