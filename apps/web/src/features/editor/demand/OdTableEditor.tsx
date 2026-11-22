// OD_Table_Editor, as a summary (Requirements 22.2 to 22.8, 22.17, 22.18, 22.28, 22.29). The side
// column is too narrow for a table with three selects per row, so inline it shows only what the
// draft holds (rows, vehicles per hour, trips in the window, the first problem) and a button that
// opens the full editor in OdTripsDialog. Roles without `od.cells`, and any role while a demand
// build runs, get "View trips": the same dialog, read-only. Only one modal at a time: the dialog
// does not open over another open modal.
import { BODY_TEXT, LIST, MUTED_TEXT, PANEL_SECTION, PANEL_SUBHEADING } from '../styles';
import { buttonClass } from '../../../shared';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useEditorState } from '../session/store';
import type { EditorState } from '../session/editor-state';
import { useSetupFocus } from '../setup/focus/setup-focus';
import { dialogFocusFor, type DialogFocus } from './logic/od-open-target';
import { summarizeOd } from './logic/od-summary';
import { OdTripsDialog } from './OdTripsDialog';

export { OFFERED_CLASSES } from './OdTripsDialog';

/** True while another modal owns the screen: the create dialog, a save conflict or any open <dialog>. */
function anotherModalOpen(state: EditorState): boolean {
  const create = state.createScenario;
  if (create?.open === true && !create.quick) return true;
  if (state.save.kind === 'conflict') return true;
  return document.querySelector('dialog[open]') !== null;
}

export function OdTableEditor(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const availability = useAvailability();
  const { pendingFocus } = useSetupFocus();
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [open, setOpen] = useState<DialogFocus | null>(null);
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  const draft = state.demand.draft;
  const present = zoneSet !== null && draft !== null;

  const tryOpen = (focus: DialogFocus): void => {
    if (open !== null || anotherModalOpen(state)) return;
    setOpen(focus);
  };

  // A To do item or "Go to" button aimed at a trips field opens the dialog and focuses the field.
  const wanted = dialogFocusFor(pendingFocus);
  useEffect(() => {
    if (present && wanted !== null) tryOpen(wanted);
    // `tryOpen` reads the latest state on each render this effect runs.
  }, [present, wanted]);

  // Focus returns to the opening button once the dialog has closed.
  useEffect(() => {
    if (wasOpen.current && open === null) openerRef.current?.focus();
    wasOpen.current = open !== null;
  }, [open]);

  // Never stack: if the create dialog or a save conflict appears while this is open, step aside.
  const blocked =
    (state.createScenario?.open === true && !state.createScenario.quick) ||
    state.save.kind === 'conflict';
  useEffect(() => {
    if (blocked) setOpen(null);
  }, [blocked]);

  if (!present) return null;
  const canEdit = availability['od.cells'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;
  const summary = summarizeOd(draft.rows, draft.timeProfile);
  const issues = state.demand.issues;
  const first = issues.at(0);

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-od-h">
      <h4
        className={PANEL_SUBHEADING}
        id="ed-od-h"
        tabIndex={-1}
        data-setup-field="tripVolume tripErrors"
      >
        {t('editor.od.title')}
      </h4>
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {canEdit && busy ? <p className={BODY_TEXT}>{t('editor.od.dialog.locked')}</p> : null}
      {summary.rowCount === 0 ? (
        <p className={BODY_TEXT}>{t('editor.od.summary.empty')}</p>
      ) : (
        <ul className={LIST} aria-label={t('editor.od.summary.label')}>
          <li>{t('editor.od.summary.rows', { count: String(summary.rowCount) })}</li>
          <li>
            {t('editor.od.summary.rate', { vehiclesPerHour: String(summary.vehiclesPerHour) })}
          </li>
          <li>
            {t('editor.od.summary.trips', {
              trips: String(summary.trips),
              hours: String(summary.hours),
            })}
          </li>
        </ul>
      )}
      {first === undefined ? (
        summary.rowCount === 0 ? null : (
          <p className={MUTED_TEXT}>{t('editor.od.summary.noIssues')}</p>
        )
      ) : (
        <p className={BODY_TEXT}>
          {t('editor.od.summary.issues', {
            count: String(issues.length),
            message: t(first.messageKey, first.params),
          })}
        </p>
      )}
      <div>
        <button
          ref={openerRef}
          type="button"
          className={buttonClass(editable ? 'primary' : 'secondary')}
          onClick={() => {
            tryOpen('first');
          }}
        >
          {t(editable ? 'editor.od.edit' : 'editor.od.view')}
        </button>
      </div>
      {open === null ? null : (
        <OdTripsDialog
          initialFocus={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </section>
  );
}
