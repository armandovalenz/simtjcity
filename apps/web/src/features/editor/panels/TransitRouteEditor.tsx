// TransitRouteEditor (Requirements 4.1 to 4.7, 4.10): bus routes over existing stops only. A new
// route stays a local draft until it has 2 stops, then it becomes an UPSERT_TRANSIT_ROUTE operation.
// There is no control that creates a stop.
import { LIST, LIST_ITEM, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { MAX_HEADWAY_MINUTES } from '@simtj/contracts';
import { newRouteId, type TransitRouteDef } from '@simtj/scenario-engine';
import { useId, useMemo, useState, type ReactElement } from 'react';
import { useT, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { useEffectiveNetwork } from './use-effective';

const DEFAULT_HEADWAY_MINUTES = 10;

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stopChoice, setStopChoice] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  const [headwayDraft, setHeadwayDraft] = useState<string | null>(null);
  const [headwayInvalid, setHeadwayInvalid] = useState(false);
  const routeSelectId = useId();
  const stopSelectId = useId();
  const headwayId = useId();
  const headwayErrorId = useId();
  const ctx = state.area?.context;
  const stopIds = useMemo(() => (ctx === undefined ? [] : [...ctx.stops.keys()].sort()), [ctx]);
  if (ctx === undefined || eff === null || state.working === null) return null;
  if (!availability['transit.edit'] && !availability['transit.new']) return null;
  if (state.preview !== null) return null;

  const draft = state.routeDraft;
  const routes = [...eff.transitRoutes.values()];
  const selectedRoute: TransitRouteDef | null =
    draft !== null && selectedId === draft.routeId
      ? {
          routeId: draft.routeId,
          stopIds: [...draft.stopIds],
          headwayMinutes: draft.headwayMinutes,
        }
      : (eff.transitRoutes.get(selectedId ?? '') ?? null);
  const isDraft = draft !== null && selectedRoute?.routeId === draft.routeId;
  const busy = state.save.kind === 'inFlight';

  const save = (next: TransitRouteDef): void => {
    if (isDraft && next.stopIds.length < 2) {
      dispatch({
        type: 'routeDraftChanged',
        draft: {
          routeId: next.routeId,
          stopIds: next.stopIds,
          headwayMinutes: next.headwayMinutes,
        },
      });
      return;
    }
    dispatch({ type: 'edit', action: { kind: 'upsertRoute', route: next } });
  };

  const startRoute = (): void => {
    const taken = new Set<string>([
      ...ctx.baseTransitRoutes.keys(),
      ...eff.transitRoutes.keys(),
      ...(draft === null ? [] : [draft.routeId]),
    ]);
    const routeId = newRouteId(taken, Math.random);
    dispatch({
      type: 'routeDraftChanged',
      draft: { routeId, stopIds: [], headwayMinutes: DEFAULT_HEADWAY_MINUTES },
    });
    setSelectedId(routeId);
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
    <section className={PANEL_SECTION} aria-labelledby={`${routeSelectId}-h`}>
      <h3 className={PANEL_HEADING} id={`${routeSelectId}-h`}>
        {t('editor.transit.heading')}
      </h3>
      {availability['transit.new'] ? (
        <button
          type="button"
          className={buttonClass()}
          disabled={busy || draft !== null}
          onClick={startRoute}
        >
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
      {selectedRoute === null ? null : (
        <div className="flex flex-col gap-3">
          {isDraft ? <p className={MUTED_TEXT}>{t('editor.transit.draftNote')}</p> : null}
          <ol aria-label={t('editor.transit.stopsLabel')} className={LIST}>
            {selectedRoute.stopIds.map((stopId, index) => (
              <li key={stopId} className={`${LIST_ITEM} flex flex-wrap items-center gap-2`}>
                <span className="mr-auto font-mono">{stopId}</span>
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={busy || index === 0}
                  aria-label={t('editor.transit.moveUpStop', { stop: stopId })}
                  onClick={() => {
                    move(index, -1);
                  }}
                >
                  {t('editor.transit.moveUp')}
                </button>
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={busy || index === selectedRoute.stopIds.length - 1}
                  aria-label={t('editor.transit.moveDownStop', { stop: stopId })}
                  onClick={() => {
                    move(index, 1);
                  }}
                >
                  {t('editor.transit.moveDown')}
                </button>
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={busy}
                  aria-label={t('editor.transit.removeStop', { stop: stopId })}
                  onClick={() => {
                    removeStop(index);
                  }}
                >
                  {t('editor.transit.remove')}
                </button>
              </li>
            ))}
          </ol>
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
          <button type="button" className={buttonClass()} disabled={busy} onClick={removeRoute}>
            {t('editor.transit.removeRoute')}
          </button>
        </div>
      )}
    </section>
  );
}
