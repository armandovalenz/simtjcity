// The inline entrances and exits summary (Setup step 3 and Advanced): one status line, the first two
// problems in words and one button that opens EntrancesDialog. The full list of roads is never laid
// out in the side column. Roles without `trafficInput.*`, and any role while the traffic builds, get
// "View entrances and exits": the same dialog, read-only.
import { useEffect, type ReactElement } from 'react';
import { buttonClass } from '../../../../shared';
import { dialogTargetFor } from '../../demand/logic/od-open-target';
import { useEditorT } from '../../i18n/editor-messages';
import { useAvailability, useEditorState } from '../../session/store';
import { useDialogHost } from '../../shared-ui/EditorDialog';
import { BODY_TEXT, LIST, MUTED_TEXT } from '../../styles';
import { useSetupFocus } from '../focus/setup-focus';
import { placesOf } from '../model/places';
import { EntrancesDialog } from './EntrancesDialog';
import { summarizeEntrances } from './summary';

export function EntrancesCard(props: { readonly inStep?: boolean }): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const availability = useAvailability();
  const { pendingFocus } = useSetupFocus();
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'entrances',
    t('editor.setup.step.entrances'),
    (rowKey) => ({ rowKey }),
  );
  const { open, openerRef, tryOpen } = host;

  const draft = state.demand.draft;
  const places = placesOf(state);
  const summary = summarizeEntrances(places, draft?.rows.map((r) => r.cell) ?? []);
  const canEdit =
    availability['trafficInput.source'] && availability['trafficInput.sink'] && !state.projectGone;
  const busy = state.demand.build.kind === 'inFlight' || state.demand.build.kind === 'polling';
  const editable = canEdit && !busy;

  // A To do item or "Go to" button aimed at an entrance or exit opens the dialog on that place.
  const target = dialogTargetFor(pendingFocus);
  const wantedRow = target?.dialog === 'entrances' ? (target.rowKey ?? '') : null;
  useEffect(() => {
    if (wantedRow !== null && draft !== null)
      tryOpen({ rowKey: wantedRow === '' ? null : wantedRow });
    // `tryOpen` reads the latest state on each render this effect runs.
  }, [wantedRow, draft !== null]);

  const shownProblems = summary.problems.slice(0, 2);
  const hidden = summary.problems.length - shownProblems.length;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {canEdit ? null : <p className={BODY_TEXT}>{t('editor.demand.readOnly')}</p>}
      {canEdit && busy ? <p className={BODY_TEXT}>{t('editor.entrances.locked')}</p> : null}
      {summary.places === 0 ? (
        <p className={BODY_TEXT}>{t('editor.setup.entrances.noPlaces')}</p>
      ) : (
        <p
          className={BODY_TEXT}
          data-testid={props.inStep === true ? 'entrances-summary' : undefined}
          tabIndex={-1}
          data-setup-field={props.inStep === true ? entranceFieldTokens(state) : undefined}
        >
          {t('editor.entrances.summary.count', {
            marked: String(summary.marked),
            total: String(summary.total),
            enters: String(summary.enters),
            leaves: String(summary.leaves),
          })}
        </p>
      )}
      {shownProblems.length > 0 ? (
        <ul className={LIST} aria-label={t('editor.entrances.problemsLabel')}>
          {shownProblems.map((p) => (
            <li key={p.zoneId}>
              <span aria-hidden="true">{t('editor.common.warningMark')}</span>{' '}
              {p.noEntrance ? t('editor.setup.entrances.warnEnter', { zoneName: p.name }) : null}
              {p.noEntrance && p.noExit ? ' ' : null}
              {p.noExit ? t('editor.setup.entrances.warnLeave', { zoneName: p.name }) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {hidden > 0 ? (
        <p className={MUTED_TEXT}>
          {t('editor.entrances.moreProblems', { count: String(hidden) })}
        </p>
      ) : null}
      {summary.places === 0 ? null : (
        <div>
          <button
            ref={openerRef}
            type="button"
            className={buttonClass(editable ? 'primary' : 'secondary')}
            onClick={() => {
              tryOpen({ rowKey: null });
            }}
          >
            {t(editable ? 'editor.entrances.edit' : 'editor.entrances.view')}
          </button>
        </div>
      )}
      {open === null ? null : (
        <EntrancesDialog
          rowKey={open.rowKey}
          onClose={host.close}
          onLeaveForMap={host.leaveForMap}
        />
      )}
    </div>
  );
}

/** The `data-setup-field` tokens of every outside place, so a To do item can focus the card. */
function entranceFieldTokens(state: Parameters<typeof placesOf>[0]): string {
  return placesOf(state)
    .filter((p) => p.kind === 'SURROUNDING')
    .map((p) => `entrance:${p.zoneId} exit:${p.zoneId}`)
    .join(' ');
}
