// Map key (scenario-setup-ux R9.7, R9.8): one collapsible control in the map's top-right stack that
// replaces the always-on zone legend and desire-line legend. Open on the first visit, closed after
// that. Every entry says in words what a shape means, so nothing relies on color alone. The short
// "Synthetic demand" line is NOT in here: DesireLineLayer keeps it on the map whenever desire lines
// are drawn, so closing the key never hides it (R9.9).
import { useId, useState, type ReactElement } from 'react';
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

const BUTTON =
  'flex size-9 items-center justify-center bg-raised text-on-surface hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';

export function MapKey(): ReactElement {
  const t = useEditorT();
  const panelId = useId();
  const [open, setOpen] = useState(() => firstVisit(browserStorage()));
  return (
    <div className="absolute right-3 top-44 z-10">
      <button
        type="button"
        className={`${BUTTON} rounded-md border border-line shadow-md`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t('editor.mapKey.button')}
        title={t('editor.mapKey.button')}
        data-control="mapKey"
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M5 6h2M10 6h9M5 12h2M10 12h9M5 18h2M10 18h9" />
        </svg>
      </button>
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
