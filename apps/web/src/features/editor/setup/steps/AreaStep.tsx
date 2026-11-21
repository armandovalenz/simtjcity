// Step 1, Area (scenario-setup-ux R13, 2d-editor Requirement 18). Body only: the Setup_Panel shell
// supplies the step heading. Order per R13.12: name, then "Draw area" and "Use the whole Zona Río
// area" as equal choices, then size and validity, then the collapsed "Type exact corners" section,
// then "Prepare area" with its disabled reason beside it.
//
// Permissions: every control here maps to `studyArea.prepare` (Control_Permission_Map). A role
// without it gets the read-only variant: no tool, no handles, no whole-area button, no crosshair.
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { ErrorMessage, announce, useT, type MessageKey, type Translated } from '../../../../shared';
import { useAvailability, useDispatch, useEditorState } from '../../session/store';
import { STATUS_KEY, INITIAL_SELECTOR, prepareBusy } from '../../study-area/study-area-state';
import { formatCorner, type BoxDraft, type Dir } from '../../study-area/box-draft';
import { ANNOUNCE_INTERVAL_MS, createThrottle } from '../announce-throttle';
import { deriveAreaView, boundaryText, type TextRef } from './area-view';
import { SUMMARY_STYLE } from '../styles';
const CORNERS = ['west', 'south', 'east', 'north'] as const;
const CORNER_KEY = {
  west: 'editor.studyArea.corner.west',
  south: 'editor.studyArea.corner.south',
  east: 'editor.studyArea.corner.east',
  north: 'editor.studyArea.corner.north',
} as const satisfies Record<(typeof CORNERS)[number], MessageKey>;
const ARROWS: Readonly<Record<string, Dir>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};
export const AREA_STEP_BOX_ID = 'ed-setup-area-box';
const STATUS_ID = 'ed-setup-area-status';
export function AreaStep(): ReactElement {
  const t = useT();
  const state = useEditorState();
  const availability = useAvailability();
  const dispatch = useDispatch();
  const selector = state.studyArea ?? INITIAL_SELECTOR;
  const canPrepare = availability['studyArea.prepare'];
  const view = useMemo(() => deriveAreaView(selector), [selector]);
  const ids = { name: useId(), reason: useId(), box: useId(), size: useId() };
  const text = (ref: TextRef): string => t(ref.key, ref.params);
  // Ask the server for the Zona Río rectangle once, when the user may use it.
  useEffect(() => {
    if (canPrepare && state.mode === 'picker') dispatch({ type: 'studyAreaOpened' });
  }, [canPrepare, dispatch, state.mode]);
  // One polite announcement of size and validity per change, at most every 500 ms (R13.17).
  const message =
    view.sizeKm2 === null || view.maxKm2 === null || view.validity === null
      ? ''
      : t('editor.setup.area.announce', {
          size: view.sizeKm2.toFixed(2),
          max: String(view.maxKm2),
          validity: text(view.validity),
        });
  const throttle = useRef<ReturnType<typeof createThrottle> | null>(null);
  const translate = useRef(t);
  translate.current = t;
  useEffect(() => {
    const th = createThrottle(
      ANNOUNCE_INTERVAL_MS,
      () => performance.now(),
      (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => {
          clearTimeout(id);
        };
      },
      (m) => {
        // `m` came from `t()`; the throttle only passes strings through.
        announce(m as Translated);
      },
    );
    throttle.current = th;
    return () => {
      th.dispose();
    };
  }, []);
  useEffect(() => {
    if (message !== '') throttle.current?.push(message);
  }, [message]);
  if (state.mode !== 'picker') {
    // An existing study area (Area_Mode): the box is read-only, no tool and no handles (R13.18).
    const area = state.area?.area;
    return (
      <div>
        <p>{area === undefined ? t('editor.setup.area.noAreaYet') : area.name}</p>
        <p role="status">{t(STATUS_KEY[area?.status ?? 'PENDING'])}</p>
      </div>
    );
  }
  if (!canPrepare) {
    return (
      <div>
        <p role="status">{t('editor.setup.area.noPermission')}</p>
        {state.area === null && state.studyArea?.prepare.kind !== 'tracking' ? (
          <p>{t('editor.setup.area.noAreaYet')}</p>
        ) : null}
      </div>
    );
  }
  // A FAILED area or a stopped poll ends the attempt: the box and the name unlock (prepareBusy).
  const busy = prepareBusy(selector.prepare);
  const box = selector.box.box;
  const onBoxKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      dispatch({ type: 'studyAreaPrepare' });
      return;
    }
    if (event.key === 'Escape') {
      if (selector.box.drag !== null) {
        event.preventDefault();
        dispatch({ type: 'studyAreaBox', event: { type: 'cancel' } });
      }
      return;
    }
    const dir = ARROWS[event.key];
    if (dir === undefined) return;
    event.preventDefault(); // the map never pans from this control
    const large = event.shiftKey || event.ctrlKey || event.metaKey;
    dispatch({
      type: 'studyAreaBox',
      event: event.altKey ? { type: 'resize', dir, large } : { type: 'nudge', dir, large },
    });
  };
  return (
    <div>
      <div>
        <label htmlFor={ids.name}>{t('editor.studyArea.name')}</label>{' '}
        <input
          id={ids.name}
          data-setup-field="name"
          type="text"
          value={selector.name}
          disabled={busy}
          onChange={(event) => {
            dispatch({ type: 'studyAreaName', name: event.target.value });
          }}
        />
      </div>
      <fieldset disabled={busy}>
        <legend>{t('editor.setup.area.chooseHow')}</legend>
        <button
          type="button"
          data-setup-field="box"
          aria-pressed={selector.tool === 'draw'}
          onClick={() => {
            dispatch({ type: 'studyAreaTool', tool: 'draw' });
          }}
        >
          {t('editor.setup.area.drawTool')}
        </button>{' '}
        <button
          type="button"
          onClick={() => {
            dispatch({ type: 'studyAreaBox', event: { type: 'useWholeArea' } });
          }}
          disabled={selector.bounds.kind !== 'ready'}
        >
          {t('editor.setup.area.wholeButton')}
        </button>{' '}
        <button
          type="button"
          aria-pressed={selector.tool === 'pan'}
          onClick={() => {
            dispatch({ type: 'studyAreaTool', tool: selector.tool === 'pan' ? 'draw' : 'pan' });
          }}
        >
          {t('editor.setup.area.panToggle')}
        </button>
      </fieldset>
      {!view.hasBox && selector.bounds.kind === 'ready' ? (
        <p>{t('editor.setup.area.drawInstruction')}</p>
      ) : null}
      {selector.bounds.kind === 'loading' ? (
        <p role="status">{t('editor.setup.area.boundsLoading')}</p>
      ) : null}
      {selector.bounds.kind === 'error' ? (
        <p role="alert">{t('editor.setup.area.boundsError')}</p>
      ) : null}
      <p>{t('editor.setup.area.moveNote')}</p>
      {box !== null ? (
        <div
          id={AREA_STEP_BOX_ID}
          role="group"
          tabIndex={0}
          aria-label={t('editor.setup.area.boxGroup')}
          aria-describedby={`${ids.box} ${ids.size}`}
          onKeyDown={onBoxKey}
          onFocus={() => {
            announce(t('editor.studyArea.keyboardHelp'));
          }}
        >
          <p id={ids.box}>
            {t('editor.setup.area.boxDescription', {
              west: formatCorner(box.west),
              south: formatCorner(box.south),
              east: formatCorner(box.east),
              north: formatCorner(box.north),
            })}
          </p>
          <p id={ids.size}>
            {t('editor.setup.area.sizeOfMax', {
              size: (view.sizeKm2 ?? 0).toFixed(2),
              max: String(view.maxKm2 ?? ''),
            })}
          </p>
          <meter
            min={0}
            max={1}
            value={view.sizeRatio}
            aria-label={t('editor.setup.area.sizeBar')}
          />
          <p>{view.validity === null ? null : text(view.validity)}</p>
        </div>
      ) : null}
      {view.note === null ? null : <p role="status">{text(view.note)}</p>}
      {selector.box.undo.length > 0 && !busy ? (
        <button
          type="button"
          onClick={() => {
            dispatch({ type: 'studyAreaBox', event: { type: 'undo' } });
          }}
        >
          {t('editor.setup.area.undo')}
        </button>
      ) : null}
      <ExactCorners box={box} disabled={busy} />
      <p>{t('editor.studyArea.comparability')}</p>
      <div>
        <button
          type="button"
          disabled={view.block !== null}
          aria-describedby={
            view.block === 'inFlight'
              ? STATUS_ID
              : view.blockReason === null
                ? undefined
                : ids.reason
          }
          onClick={() => {
            dispatch({ type: 'studyAreaPrepare' });
          }}
        >
          {t('editor.setup.area.prepare')}
        </button>{' '}
        <span id={ids.reason}>{view.blockReason === null ? null : text(view.blockReason)}</span>
      </div>
      <PrepareStatus />
    </div>
  );
}
function ExactCorners(props: { box: BoxDraft | null; disabled: boolean }): ReactElement {
  const t = useT();
  const dispatch = useDispatch();
  const [draft, setDraft] = useState<Record<(typeof CORNERS)[number], string>>({
    west: '',
    south: '',
    east: '',
    north: '',
  });
  const [editing, setEditing] = useState<string | null>(null);
  const shown = (c: (typeof CORNERS)[number]): string =>
    editing === c || props.box === null ? draft[c] : formatCorner(props.box[c]);
  const commit = (): void => {
    setEditing(null);
    const parsed = CORNERS.map((c) => Number(draft[c]));
    const [west, south, east, north] = parsed;
    if (
      parsed.some((n) => !Number.isFinite(n)) ||
      west === undefined ||
      south === undefined ||
      east === undefined ||
      north === undefined
    ) {
      return;
    }
    dispatch({
      type: 'studyAreaBox',
      event: { type: 'typed', corners: { west, south, east, north } },
    });
  };
  return (
    <details>
      <summary style={SUMMARY_STYLE}>{t('editor.setup.area.exactCorners')}</summary>
      {CORNERS.map((corner) => (
        <div key={corner}>
          <label>
            {t(CORNER_KEY[corner])}{' '}
            <input
              type="text"
              inputMode="decimal"
              disabled={props.disabled}
              value={shown(corner)}
              onFocus={() => {
                if (editing === null) {
                  setDraft(
                    props.box === null
                      ? { west: '', south: '', east: '', north: '' }
                      : {
                          west: formatCorner(props.box.west),
                          south: formatCorner(props.box.south),
                          east: formatCorner(props.box.east),
                          north: formatCorner(props.box.north),
                        },
                  );
                }
                setEditing(corner);
              }}
              onChange={(event) => {
                setDraft((d) => ({ ...d, [corner]: event.target.value }));
              }}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commit();
                }
              }}
            />
          </label>
        </div>
      ))}
    </details>
  );
}
function PrepareStatus(): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const selector = state.studyArea ?? INITIAL_SELECTOR;
  const p = selector.prepare;
  const maxKm2 = selector.bounds.kind === 'ready' ? selector.bounds.bounds.maxKm2 : null;
  if (p.kind === 'idle') return null;
  if (p.kind === 'inFlight') {
    return (
      <p id={STATUS_ID} role="status">
        {t(STATUS_KEY.PENDING)}
      </p>
    );
  }
  if (p.kind === 'failed') {
    const ref = p.boundaryCode === null ? null : boundaryText(p.boundaryCode, maxKm2);
    return (
      <div role="alert">
        <p>{ref === null ? t('errors.unknown') : t(ref.key, ref.params)}</p>
        <p>{t('errors.reference', { correlationId: p.error.envelope.correlationId })}</p>
        {p.error.envelope.retryable ? (
          <button
            type="button"
            onClick={() => {
              dispatch({ type: 'studyAreaRetry' });
            }}
          >
            {t('editor.setup.area.retry')}
          </button>
        ) : null}
      </div>
    );
  }
  const area = p.area;
  if (p.pollStopped && p.pollError !== null) {
    // The status could not be read and will not be read again: the last known status is not
    // shown as current. The Error_Presenter gives the reason and the correlation ID.
    return (
      <div id={STATUS_ID} role="alert">
        <p>{t('editor.setup.area.pollStopped')}</p>
        <ErrorMessage
          error={p.pollError}
          onRetry={() => {
            dispatch({ type: 'studyAreaPollRetry' });
          }}
        />
        <p>{t('editor.setup.area.tryAgainNote')}</p>
      </div>
    );
  }
  return (
    <div>
      <p id={STATUS_ID} role="status">
        {t(STATUS_KEY[area.status])}
      </p>
      {p.pollError === null ? null : (
        <p>
          {t('editor.setup.area.pollError')}{' '}
          {t('errors.reference', { correlationId: p.pollError.envelope.correlationId })}
        </p>
      )}
      {area.status === 'FAILED' ? (
        <div role="alert">
          {area.failure === undefined ? null : (
            <>
              <p>{t('editor.setup.area.failureCode', { code: area.failure.code })}</p>
              <p>{failureText(t, area.failure.code)}</p>
              <ul>
                {area.failure.reasons.map((r) => (
                  <li key={r.reason}>
                    {t('editor.setup.area.failureReason', {
                      code: r.reason,
                      count: String(r.count),
                    })}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p>{t('errors.reference', { correlationId: state.correlationId })}</p>
          <p>{t('editor.setup.area.tryAgainNote')}</p>
        </div>
      ) : null}
      {area.status === 'READY' ? (
        <button
          type="button"
          onClick={() => {
            dispatch({ type: 'studyAreaOpenRequested' });
          }}
        >
          {t('editor.setup.area.openArea')}
        </button>
      ) : null}
    </div>
  );
}
const FAILURE_KEYS: Readonly<Record<string, MessageKey>> = {
  PREPARATION_TIMEOUT: 'editor.studyArea.failure.PREPARATION_TIMEOUT',
  NETWORK_TOO_LARGE: 'editor.studyArea.failure.NETWORK_TOO_LARGE',
  SOURCE_UNAVAILABLE: 'editor.studyArea.failure.SOURCE_UNAVAILABLE',
  SOURCE_CHECKSUM_MISMATCH: 'editor.studyArea.failure.SOURCE_CHECKSUM_MISMATCH',
  TOPOLOGY_INVALID: 'editor.studyArea.failure.TOPOLOGY_INVALID',
};
function failureText(t: ReturnType<typeof useT>, code: string): string {
  const key = FAILURE_KEYS[code];
  return key === undefined ? t('errors.unknown') : t(key);
}
