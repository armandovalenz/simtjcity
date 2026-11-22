// Zone_List (Requirements 19.3, 19.9 to 19.12, 19.16, 21.6): the text twin of the Zone_Layer, for every
// role. Each zone with its kind as text, its source and sink road segment counts, and each gateway
// road segment with its Traffic_Input state. Enter or a click highlights the zone, fits the camera to
// it and announces its name and kind.
import { ALERT_BOX, BODY_TEXT, LIST, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { useState, type ReactElement } from 'react';
import { ErrorMessage, buttonClass } from '../../../shared';
import { trafficInputState } from '../demand/logic/traffic-inputs';
import { useEdgeName } from '../map/edge-name';
import { setFocusedGateway } from '../map/gateway-focus';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { zoneCounts } from './zone-counts';

export const ZONE_LIST_ID = 'ed-zone-list';

export function ZoneList(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const [choosing, setChoosing] = useState(false);
  const edgeName = useEdgeName();
  const zones = state.zones;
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
    body = (
      <ul className={LIST} id={ZONE_LIST_ID} aria-label={t('editor.zones.listLabel')}>
        {zones.zoneSet.features.map((zone) => {
          const p = zone.properties;
          const { entrances: sources, exits: sinks } = zoneCounts(p, inputs);
          const selected = zones.selectedZoneId === p.zoneId;
          return (
            <li key={p.zoneId} className="py-0.5">
              <button
                type="button"
                className={buttonClass()}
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
                <ul
                  className={LIST}
                  aria-label={t('editor.zones.gatewaysOf', { zoneName: p.name })}
                >
                  {p.gatewayEdgeIds.map((edgeId) => (
                    <li
                      key={edgeId}
                      className="py-0.5"
                      tabIndex={0}
                      onFocus={() => {
                        setFocusedGateway({ edgeId, zoneId: p.zoneId });
                      }}
                      onBlur={() => {
                        setFocusedGateway(null);
                      }}
                      onMouseEnter={() => {
                        setFocusedGateway({ edgeId, zoneId: p.zoneId });
                      }}
                      onMouseLeave={() => {
                        setFocusedGateway(null);
                      }}
                    >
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
