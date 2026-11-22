// Zone_List (Requirements 19.3, 19.9 to 19.12, 19.16, 21.6): the text twin of the Zone_Layer, for every
// role, as a summary card. It states how many places there are (inside and outside the area), the
// first problems in words, the first three places as map links, and one button that opens the Places
// dialog ("Edit places", or "View places" when the role cannot draw). The table of every place, with
// its entrance and exit roads, is in PlacesDialog. A map link highlights the place, fits the camera to
// it and announces its name and kind.
import { ALERT_BOX, BODY_TEXT, LIST, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { useEffect, useState, type ReactElement } from 'react';
import { ErrorMessage, buttonClass } from '../../../shared';
import { dialogTargetFor } from '../demand/logic/od-open-target';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { useDialogHost } from '../shared-ui/EditorDialog';
import { MapLink } from '../shared-ui/MapLink';
import { useSetupFocus } from '../setup/focus/setup-focus';
import { PlacesDialog, useCanEditPlaces } from './PlacesDialog';
import { placeProblems, summarizePlaces } from './place-summary';
import { zoneCounts } from './zone-counts';

export const ZONE_LIST_ID = 'ed-zone-list';

export function ZoneList(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [choosing, setChoosing] = useState(false);
  const zones = state.zones;
  const canEdit = useCanEditPlaces();
  const { pendingFocus } = useSetupFocus();
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'places',
    t('editor.zones.heading'),
    (rowKey) => ({ rowKey }),
  );
  const target = dialogTargetFor(pendingFocus);
  const wantedRow = target?.dialog === 'places' ? (target.rowKey ?? '') : null;
  const { tryOpen } = host;
  useEffect(() => {
    if (wantedRow !== null) tryOpen({ rowKey: wantedRow === '' ? null : wantedRow });
    // `tryOpen` reads the latest state on each render this effect runs.
  }, [wantedRow]);
  if (state.load.kind !== 'ready') return null;

  const inputs = state.demand.draft?.trafficInputs ?? [];

  let body: ReactElement;
  if (zones.kind === 'loading' || zones.kind === 'notLoaded') {
    body = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.zones.loading')}
      </p>
    );
  } else if (zones.kind === 'failed' && zones.error !== null) {
    body = (
      <ErrorMessage
        error={zones.error}
        onRetry={() => {
          dispatch({ type: 'zoneReadRetry' });
        }}
      />
    );
  } else if (zones.kind === 'none') {
    body = <p className={BODY_TEXT}>{t('editor.zones.none')}</p>;
  } else if (zones.networkMismatch) {
    body = (
      <div role="alert" className={ALERT_BOX}>
        <p className={BODY_TEXT}>{t('editor.zones.networkMismatch')}</p>
        <p className={BODY_TEXT}>{t('errors.reference', { correlationId: state.correlationId })}</p>
      </div>
    );
  } else if (zones.zoneSet === null) {
    body = (
      <p role="status" className={BODY_TEXT}>
        {t('editor.zones.loading')}
      </p>
    );
  } else {
    const summary = summarizePlaces(zones.draft);
    const problems = placeProblems(zones.draft);
    const shown = zones.draft.zones.slice(0, 3);
    const selected = zones.draft.zones.find((z) => z.zoneId === zones.selectedZoneId) ?? null;
    body = (
      <div className="flex min-w-0 flex-col gap-2">
        <p className={BODY_TEXT} data-testid="places-summary">
          {t('editor.places.summary.count', {
            count: String(summary.count),
            inside: String(summary.inside),
            outside: String(summary.outside),
          })}
        </p>
        {problems.slice(0, 2).map((problem) => (
          <p key={`${problem.kind}:${problem.zoneId}`} role="note" className={BODY_TEXT}>
            <span aria-hidden="true">{t('editor.common.warningMark')}</span>{' '}
            {problem.kind === 'noName'
              ? t('editor.zones.nameRequired')
              : t('editor.setup.entrances.noRoads', { zoneName: problem.name })}
          </p>
        ))}
        {problems.length > 2 ? (
          <p className={MUTED_TEXT}>
            {t('editor.places.moreProblems', { count: String(problems.length - 2) })}
          </p>
        ) : null}
        <ul className={LIST} id={ZONE_LIST_ID} aria-label={t('editor.zones.listLabel')}>
          {shown.map((zone) => {
            const saved = zones.zoneSet?.features.find((f) => f.properties.zoneId === zone.zoneId);
            const counts = zoneCounts(
              {
                zoneId: zone.zoneId,
                kind: zone.kind,
                sourceEdgeIds: saved?.properties.sourceEdgeIds ?? [],
                sinkEdgeIds: saved?.properties.sinkEdgeIds ?? [],
              },
              inputs,
            );
            return (
              <li key={zone.zoneId} className="py-0.5">
                <MapLink
                  target={{ kind: 'place', id: zone.zoneId }}
                  label={zone.name === '' ? zone.zoneId : zone.name}
                />{' '}
                <span>
                  {t('editor.zones.listEntry', {
                    kind: t(`editor.zones.kind.${zone.kind}`),
                    counts: t('editor.zones.edgeCounts', {
                      sources: String(counts.entrances),
                      sinks: String(counts.exits),
                    }),
                  })}
                </span>
              </li>
            );
          })}
        </ul>
        {summary.count > shown.length ? (
          <p className={MUTED_TEXT}>
            {t('editor.places.moreItems', { count: String(summary.count - shown.length) })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            ref={host.openerRef}
            type="button"
            className={buttonClass(canEdit ? 'primary' : 'secondary')}
            onClick={() => {
              host.tryOpen({ rowKey: null });
            }}
          >
            {t(canEdit ? 'editor.places.edit' : 'editor.places.view')}
          </button>
          {selected === null ? null : (
            <button
              type="button"
              className={buttonClass()}
              onClick={() => {
                host.tryOpen({ rowKey: selected.zoneId });
              }}
            >
              {t(canEdit ? 'editor.places.editOne' : 'editor.places.viewOne', {
                name: selected.name === '' ? selected.zoneId : selected.name,
              })}
            </button>
          )}
        </div>
        {host.open === null ? null : (
          <PlacesDialog
            rowKey={host.open.rowKey}
            onClose={host.close}
            onLeaveForMap={host.leaveForMap}
          />
        )}
      </div>
    );
  }
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-zones-h">
      <h3 className={PANEL_HEADING} id="ed-zones-h" tabIndex={-1}>
        {t('editor.zones.heading')}
      </h3>
      {zones.activeId === null ? null : (
        <p className={BODY_TEXT}>
          {t('editor.zones.revision', { zoneSetRevisionId: zones.activeId })}{' '}
          {zones.pointers.length > 1 ? (
            <button
              type="button"
              className={buttonClass()}
              aria-expanded={choosing}
              onClick={() => {
                setChoosing(!choosing);
              }}
            >
              {t('editor.zones.choose')}
            </button>
          ) : null}
        </p>
      )}
      {choosing ? (
        <ul className={LIST} aria-label={t('editor.zones.choose')}>
          {zones.pointers.map((p) => (
            <li key={p.zoneSetRevisionId} className="py-0.5">
              <button
                type="button"
                className={buttonClass()}
                aria-current={p.zoneSetRevisionId === zones.activeId}
                onClick={() => {
                  setChoosing(false);
                  dispatch({ type: 'zoneSetChosen', zoneSetRevisionId: p.zoneSetRevisionId });
                }}
              >
                {t('editor.zones.pointerOption', {
                  zoneSetRevisionId: p.zoneSetRevisionId,
                  createdAt: p.createdAt,
                })}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {body}
    </section>
  );
}
