// Zone_List (Requirements 19.3, 19.9 to 19.12, 19.16, 21.6): the text twin of the Zone_Layer, for every
// role. Each zone with its kind as text, its source and sink road segment counts, and each gateway
// road segment with its Traffic_Input state. Enter or a click highlights the zone, fits the camera to
// it and announces its name and kind.
import { useState, type ReactElement } from 'react';
import { ErrorMessage } from '../../../shared';
import { trafficInputState } from '../demand/logic/traffic-inputs';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';

export const ZONE_LIST_ID = 'ed-zone-list';

export function ZoneList(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [choosing, setChoosing] = useState(false);
  const zones = state.zones;
  if (state.load.kind !== 'ready') return null;

  const edgeName = (id: string): string => state.area?.context.edges.get(id)?.name ?? id;
  const inputs = state.demand.draft?.trafficInputs ?? [];

  let body: ReactElement;
  if (zones.kind === 'loading' || zones.kind === 'notLoaded') {
    body = <p role="status">{t('editor.zones.loading')}</p>;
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
    body = <p>{t('editor.zones.none')}</p>;
  } else if (zones.networkMismatch) {
    body = (
      <div role="alert">
        <p>{t('editor.zones.networkMismatch')}</p>
        <p>{t('errors.reference', { correlationId: state.correlationId })}</p>
      </div>
    );
  } else if (zones.zoneSet === null) {
    body = <p role="status">{t('editor.zones.loading')}</p>;
  } else {
    body = (
      <ul id={ZONE_LIST_ID} aria-label={t('editor.zones.listLabel')}>
        {zones.zoneSet.features.map((zone) => {
          const p = zone.properties;
          const sources =
            p.kind === 'INTERNAL'
              ? p.sourceEdgeIds.length
              : inputs.filter((i) => i.zoneId === p.zoneId && i.direction !== 'SINK').length;
          const sinks =
            p.kind === 'INTERNAL'
              ? p.sinkEdgeIds.length
              : inputs.filter((i) => i.zoneId === p.zoneId && i.direction !== 'SOURCE').length;
          const selected = zones.selectedZoneId === p.zoneId;
          return (
            <li key={p.zoneId}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  dispatch({ type: 'zoneHighlighted', zoneId: p.zoneId });
                }}
              >
                {p.name}
              </button>{' '}
              <span>
                {t('editor.zones.listEntry', {
                  kind: t(`editor.zones.kind.${p.kind}`),
                  counts: t('editor.zones.edgeCounts', {
                    sources: String(sources),
                    sinks: String(sinks),
                  }),
                })}
              </span>
              {p.kind === 'SURROUNDING' && p.gatewayEdgeIds.length > 0 ? (
                <ul aria-label={t('editor.zones.gatewaysOf', { zoneName: p.name })}>
                  {p.gatewayEdgeIds.map((edgeId) => (
                    <li key={edgeId}>
                      {t('editor.zones.gatewayEntry', {
                        gateway: t('editor.zones.gatewayLabel', { zoneName: p.name }),
                        edgeName: edgeName(edgeId),
                        state: t(`editor.trafficInput.state.${trafficInputState(inputs, edgeId)}`),
                      })}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section aria-labelledby="ed-zones-h">
      <h3 id="ed-zones-h">{t('editor.zones.heading')}</h3>
      {zones.activeId === null ? null : (
        <p>
          {t('editor.zones.revision', { zoneSetRevisionId: zones.activeId })}{' '}
          {zones.pointers.length > 1 ? (
            <button
              type="button"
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
        <ul aria-label={t('editor.zones.choose')}>
          {zones.pointers.map((p) => (
            <li key={p.zoneSetRevisionId}>
              <button
                type="button"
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
