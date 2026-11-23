// The failed-save report of the zone set: one line per field error, the generic error with its retry,
// and "Dismiss". Shared by the Zone_Drawing_Tool and the Places dialog so both show the same words.
import type { ReactElement } from 'react';
import { ErrorMessage, buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { zoneSetErrorRows } from './zone-errors';

export function ZoneSaveFailure(): ReactElement | null {
  const t = useEditorT();
  const dispatch = useDispatch();
  const zones = useEditorState().zones;
  if (zones.save.kind !== 'failed') return null;
  const rows = zoneSetErrorRows(zones.saveFieldErrors, zones.draft);
  return (
    <div>
      {rows.length > 0 ? (
        <ul role="alert">
          {rows.map((row, i) => (
            <li key={`${row.path}:${String(i)}`}>
              {row.key === null
                ? t('editor.zones.error.generic', { zoneName: row.zoneName ?? '', code: row.code })
                : t(row.key, {
                    zoneName: row.zoneName ?? '',
                    edgeId: row.params['edgeId'] ?? '',
                    maxZones: row.params['maxZones'] ?? '',
                  })}
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorMessage
        error={zones.save.error}
        knownFieldPaths={new Set(zones.saveFieldErrors.map((f) => f.path))}
        onRetry={() => {
          dispatch({ type: 'zoneSaveRetry' });
        }}
      />
      <button
        type="button"
        className={buttonClass()}
        onClick={() => {
          dispatch({ type: 'zoneSaveDismissed' });
        }}
      >
        {t('editor.save.dismiss')}
      </button>
    </div>
  );
}
