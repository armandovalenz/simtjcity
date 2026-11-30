// TransitRouteEditor (Requirements 4.1 to 4.7, 4.10): bus routes over existing stops only. A new
// route stays a local draft until it has 2 stops, then it becomes an UPSERT_TRANSIT_ROUTE operation.
// There is no control that creates a stop.
import { BODY_TEXT, LIST, LIST_ITEM, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { TRANSIT_EDITOR_ID } from '../context-menu/focus-ids';
import { EditorDialog, useDialogHost } from '../shared-ui/EditorDialog';
import { MapLink } from '../shared-ui/MapLink';
import { MAX_HEADWAY_MINUTES } from '@simtj/contracts';
import { useId, useMemo, useState, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { sliderKeyValue } from './slider-keys';
import { useTool } from './tool-context';
import { DEFAULT_HEADWAY_MINUTES, useRouteActions } from './use-route-actions';
import { Icon, IconButton, useT, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { useEffectiveNetwork } from './use-effective';

const INLINE_STOPS = 3;
const CATALOG_ROUTE_PREFIX = 'catalog-route-';
export function parseHeadway(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= 1 && value <= MAX_HEADWAY_MINUTES ? value : null;
}

export function TransitRouteEditor(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const eff = useEffectiveNetwork();
  const te = useEditorT();
  const { tool, setActiveRouteId: setSelectedId } = useTool();
  const actions = useRouteActions();
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'stops',
    te('editor.transit.heading'),
    (rowKey) => ({ rowKey }),
  );
  const [headwayLive, setHeadwayLive] = useState<number | null>(null);
  const [stopChoice, setStopChoice] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  const [headwayDraft, setHeadwayDraft] = useState<string | null>(null);
  const [headwayInvalid, setHeadwayInvalid] = useState(false);
  const routeSelectId = useId();
  const stopSelectId = useId();
  const headwayId = useId();
  const headwayErrorId = useId();
  const sliderId = useId();
  const ctx = state.area?.context;
  const stopIds = useMemo(() => (ctx === undefined ? [] : [...ctx.stops.keys()].sort()), [ctx]);
  if (ctx === undefined || eff === null || state.working === null) return null;
  if (!availability['transit.edit'] && !availability['transit.new']) return null;
  if (state.preview !== null) return null;

  const draft = state.routeDraft;
  const routes = [...eff.transitRoutes.values()].sort((a, b) =>
    (a.name ?? a.routeId).localeCompare(b.name ?? b.routeId, 'es', { numeric: true }),
  );
  const selectedRoute = actions.active;
  const isDraft = actions.isDraft;
  const busy = state.save.kind === 'inFlight';
  const shownHeadway = headwayLive ?? selectedRoute?.headwayMinutes ?? DEFAULT_HEADWAY_MINUTES;
  const baseHeadway =
    selectedRoute === null
      ? null
      : (ctx.baseTransitRoutes.get(selectedRoute.routeId)?.headwayMinutes ?? null);
  const commitSlider = (): void => {
    const minutes = headwayLive;
    setHeadwayLive(null);
    if (selectedRoute !== null && minutes !== null && minutes !== selectedRoute.headwayMinutes) {
      save({ ...selectedRoute, headwayMinutes: minutes });
    }
  };

  const { save } = actions;
  const startRoute = (): void => {
    actions.start();
    setDuplicate(false);
  };
  const addStop = (): void => {
    if (selectedRoute === null || stopChoice === '') return;
    if (selectedRoute.stopIds.includes(stopChoice)) {
      setDuplicate(true);
      return;
    }
    setDuplicate(false);
    save({ ...selectedRoute, stopIds: [...selectedRoute.stopIds, stopChoice] });
  };

  const move = (index: number, by: -1 | 1): void => {
    if (selectedRoute === null) return;
    const next = [...selectedRoute.stopIds];
    const target = index + by;
    const [moved] = next.splice(index, 1);
    if (moved === undefined || target < 0 || target > next.length) return;
    next.splice(target, 0, moved);
    save({ ...selectedRoute, stopIds: next });
  };

  const removeStop = (index: number): void => {
    if (selectedRoute === null) return;
    save({ ...selectedRoute, stopIds: selectedRoute.stopIds.filter((_, i) => i !== index) });
  };

  const commitHeadway = (): void => {
    if (selectedRoute === null || headwayDraft === null) return;
    const minutes = parseHeadway(headwayDraft);
    if (minutes === null) {
      setHeadwayInvalid(true);
      return;
    }
    setHeadwayInvalid(false);
    setHeadwayDraft(null);
    if (minutes !== selectedRoute.headwayMinutes)
      save({ ...selectedRoute, headwayMinutes: minutes });
  };

  const removeRoute = (): void => {
    if (selectedRoute === null) return;
    if (isDraft) {
      dispatch({ type: 'routeDraftChanged', draft: null });
    } else {
      dispatch({ type: 'edit', action: { kind: 'removeRoute', routeId: selectedRoute.routeId } });
    }
    setSelectedId(null);
  };

  return (
    <section
      id={TRANSIT_EDITOR_ID}
      className={PANEL_SECTION}
      aria-labelledby={`${routeSelectId}-h`}
    >
      <h3 className={PANEL_HEADING} id={`${routeSelectId}-h`}>
        {t('editor.transit.heading')}
      </h3>
      {tool === 'routes' || tool === 'stops' ? (
        <p className={MUTED_TEXT}>
          {te(tool === 'routes' ? 'editor.v2.transit.hintRoutes' : 'editor.v2.transit.hintStops')}
        </p>
      ) : null}
      {availability['transit.new'] ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={busy || draft !== null}
          onClick={startRoute}
        >
          <Icon name="plus" />
          {t('editor.transit.newRoute')}
        </button>
      ) : null}
      <label htmlFor={routeSelectId} className="text-sm font-medium text-on-surface">
        {t('editor.transit.routeLabel')}
      </label>
      <select
        className={CONTROL_CLASS}
        id={routeSelectId}
        value={selectedRoute?.routeId ?? ''}
        onChange={(event) => {
          setSelectedId(event.target.value === '' ? null : event.target.value);
          setDuplicate(false);
          setHeadwayDraft(null);
          setHeadwayInvalid(false);
        }}
      >
        <option value="">{t('editor.transit.choose')}</option>
        {draft === null ? null : <option value={draft.routeId}>{draft.routeId}</option>}
        {routes.map((route) => (
          <option key={route.routeId} value={route.routeId}>
            {route.name ?? route.routeId}
          </option>
        ))}
      </select>
      {selectedRoute?.routeId.startsWith(CATALOG_ROUTE_PREFIX) === true ? (
        <p className={MUTED_TEXT} data-testid="catalog-route-disclosure">
          {te('editor.v2.transit.catalogRoute')}
        </p>
      ) : null}
      {selectedRoute === null ? null : (
        <div className="flex flex-col gap-3">
          {isDraft ? <p className={MUTED_TEXT}>{t('editor.transit.draftNote')}</p> : null}
          {selectedRoute.stopIds.length <= INLINE_STOPS ? (
            <ol aria-label={t('editor.transit.stopsLabel')} className={LIST}>
              {selectedRoute.stopIds.map((stopId, index) => (
                <li key={stopId} className={`${LIST_ITEM} flex flex-wrap items-center gap-2`}>
                  <span className="mr-auto">
                    <MapLink target={{ kind: 'stop', id: stopId }} label={stopId} rowKey={stopId} />
                  </span>
                  <IconButton
                    icon="chevron-up"
                    variant="secondary"
                    disabled={busy || index === 0}
                    label={t('editor.transit.moveUpStop', { stop: stopId })}
                    onClick={() => {
                      move(index, -1);
                    }}
                  />
                  <IconButton
                    icon="chevron-down"
                    variant="secondary"
                    disabled={busy || index === selectedRoute.stopIds.length - 1}
                    label={t('editor.transit.moveDownStop', { stop: stopId })}
                    onClick={() => {
                      move(index, 1);
                    }}
                  />
                  <IconButton
                    icon="trash-2"
                    variant="secondary"
                    disabled={busy}
                    label={t('editor.transit.removeStop', { stop: stopId })}
                    onClick={() => {
                      removeStop(index);
                    }}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex flex-col gap-2">
              <p className={BODY_TEXT} data-testid="stops-summary">
                {te('editor.transit.stopsSummary', {
                  count: String(selectedRoute.stopIds.length),
                })}
              </p>
              <ol aria-label={t('editor.transit.stopsLabel')} className={LIST}>
                {selectedRoute.stopIds.slice(0, INLINE_STOPS).map((stopId) => (
                  <li key={stopId}>
                    <MapLink target={{ kind: 'stop', id: stopId }} label={stopId} />
                  </li>
                ))}
              </ol>
              <p className={MUTED_TEXT}>
                {te('editor.transit.stopsMore', {
                  count: String(selectedRoute.stopIds.length - INLINE_STOPS),
                })}
              </p>
              <div>
                <button
                  ref={host.openerRef}
                  type="button"
                  className={buttonClass('primary')}
                  onClick={() => {
                    host.tryOpen({ rowKey: null });
                  }}
                >
                  {te('editor.transit.editStops')}
                </button>
              </div>
              {host.open === null ? null : (
                <EditorDialog
                  name="stops"
                  title={te('editor.transit.stopsDialogTitle', {
                    route: selectedRoute.name ?? selectedRoute.routeId,
                  })}
                  onClose={host.close}
                  onLeaveForMap={host.leaveForMap}
                  pickFocus={(body) => body.querySelector<HTMLElement>('button:not([disabled])')}
                >
                  <ol aria-label={t('editor.transit.stopsLabel')} className={LIST}>
                    {selectedRoute.stopIds.map((stopId, index) => (
                      <li key={stopId} className={`${LIST_ITEM} flex flex-wrap items-center gap-2`}>
                        <span className="mr-auto">
                          <MapLink
                            target={{ kind: 'stop', id: stopId }}
                            label={stopId}
                            rowKey={stopId}
                          />
                        </span>
                        <IconButton
                          icon="chevron-up"
                          variant="secondary"
                          disabled={busy || index === 0}
                          label={t('editor.transit.moveUpStop', { stop: stopId })}
                          onClick={() => {
                            move(index, -1);
                          }}
                        />
                        <IconButton
                          icon="chevron-down"
                          variant="secondary"
                          disabled={busy || index === selectedRoute.stopIds.length - 1}
                          label={t('editor.transit.moveDownStop', { stop: stopId })}
                          onClick={() => {
                            move(index, 1);
                          }}
                        />
                        <IconButton
                          icon="trash-2"
                          variant="secondary"
                          disabled={busy}
                          label={t('editor.transit.removeStop', { stop: stopId })}
                          onClick={() => {
                            removeStop(index);
                          }}
                        />
                      </li>
                    ))}
                  </ol>
                </EditorDialog>
              )}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={sliderId} className="text-sm font-medium text-on-surface">
              {te('editor.v2.transit.headwaySlider', { minutes: String(shownHeadway) })}
            </label>
            <input
              id={sliderId}
              type="range"
              min={1}
              max={MAX_HEADWAY_MINUTES}
              step={1}
              value={shownHeadway}
              disabled={busy}
              aria-valuetext={te('editor.v2.transit.headwaySlider', {
                minutes: String(shownHeadway),
              })}
              className="w-full accent-primary"
              onChange={(event) => {
                setHeadwayLive(Number(event.target.value));
              }}
              onKeyDown={(event) => {
                const next = sliderKeyValue(event.key, shownHeadway, 1, MAX_HEADWAY_MINUTES);
                if (next === null) return;
                event.preventDefault();
                setHeadwayLive(next);
              }}
              onPointerUp={commitSlider}
              onKeyUp={commitSlider}
              onBlur={commitSlider}
            />
            <span className={MUTED_TEXT} aria-live="polite">
              {baseHeadway === null
                ? te('editor.v2.transit.headwayNew')
                : shownHeadway === baseHeadway
                  ? te('editor.v2.transit.headwaySame', { base: String(baseHeadway) })
                  : te('editor.v2.transit.headwayChanged', {
                      base: String(baseHeadway),
                      minutes: String(shownHeadway),
                    })}
            </span>
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-on-surface">
              {te('editor.v2.advanced')}
            </summary>
            <div className="flex flex-col gap-2">
              <label htmlFor={stopSelectId} className="text-sm font-medium text-on-surface">
                {t('editor.transit.stopLabel')}
              </label>
              <select
                className={CONTROL_CLASS}
                id={stopSelectId}
                value={stopChoice}
                onChange={(event) => {
                  setStopChoice(event.target.value);
                  setDuplicate(false);
                }}
              >
                <option value="">{t('editor.transit.chooseStop')}</option>
                {stopIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={buttonClass()}
                disabled={busy || stopChoice === ''}
                onClick={addStop}
              >
                {t('editor.transit.addStop')}
              </button>
              {duplicate ? (
                <p role="alert" className="m-0 text-sm text-danger-text">
                  {t('editor.transit.duplicateStop')}
                </p>
              ) : null}
              <label htmlFor={headwayId} className="text-sm font-medium text-on-surface">
                {t('editor.transit.headwayLabel')}
              </label>
              <input
                className={CONTROL_CLASS}
                id={headwayId}
                type="text"
                inputMode="numeric"
                disabled={busy}
                value={headwayDraft ?? String(selectedRoute.headwayMinutes)}
                aria-invalid={headwayInvalid}
                aria-describedby={headwayInvalid ? headwayErrorId : undefined}
                onChange={(event) => {
                  setHeadwayDraft(event.target.value);
                  setHeadwayInvalid(false);
                }}
                onBlur={commitHeadway}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitHeadway();
                  }
                }}
              />
              {headwayInvalid ? (
                <span id={headwayErrorId} className="text-xs text-danger-text">
                  {t('editor.transit.invalidHeadway', { max: String(MAX_HEADWAY_MINUTES) })}
                </span>
              ) : null}
            </div>
          </details>
          <button type="button" className={buttonClass()} disabled={busy} onClick={removeRoute}>
            {t('editor.transit.removeRoute')}
          </button>
        </div>
      )}
    </section>
  );
}
