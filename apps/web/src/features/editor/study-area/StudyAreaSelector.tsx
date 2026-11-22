// Study_Area_Selector panel (2d-editor 18.2 to 18.22; layout of scenario-setup-ux R13.11 to R13.17).
// Rendered only with `studyArea.prepare` (18.2): no hidden or disabled control exists for other
// roles. The box is drawn on the map (BoxLayer, BoxHandle). Here: the name, the Draw area / Pan map
// tool and "Use the whole Zona Río area", the size bar and validity text, and the four corner
// fields in a collapsed "Type exact corners" section, the keyboard and screen-reader twin of the
// drawing. The Box_Validator is the one `@simtj/geospatial` exports.
import {
  ALERT_BOX,
  BODY_TEXT,
  FIELDSET,
  FIELD_ROW,
  LEGEND,
  LIST,
  MUTED_TEXT,
  PANEL_HEADING,
  PANEL_SECTION,
} from '../styles';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ErrorMessage, announce, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { boxMessages, failureKey, prepareState, statusKey } from './area-status';
import { formatCorner, roundCoord, type BoxDraft } from './box-draft';
import { useBoxSession } from './box-session';
import { createSpeechThrottle, type SpeechThrottle } from './speech-throttle';

type Corner = keyof BoxDraft;
const CORNERS: readonly Corner[] = ['west', 'south', 'east', 'north'];

function CornerInput(props: {
  readonly corner: Corner;
  readonly draft: BoxDraft;
  readonly disabled: boolean;
  readonly onCommit: (draft: BoxDraft) => void;
}): ReactElement {
  const t = useEditorT();
  const id = useId();
  const shown = formatCorner(props.draft[props.corner]);
  const [text, setText] = useState(shown);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(shown);
  }, [shown]);
  const commit = (): void => {
    editing.current = false;
    const value = Number(text.trim());
    if (text.trim() === '' || !Number.isFinite(value)) {
      setText(shown);
      return;
    }
    props.onCommit({ ...props.draft, [props.corner]: roundCoord(value) });
  };
  return (
    <div className={FIELD_ROW}>
      <label className="text-sm font-medium text-on-surface" htmlFor={id}>
        {t(`editor.studyArea.corner.${props.corner}`)}
      </label>{' '}
      <input
        className={CONTROL_CLASS}
        id={id}
        type="text"
        inputMode="decimal"
        value={text}
        disabled={props.disabled}
        onChange={(e) => {
          editing.current = true;
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
    </div>
  );
}

/** Speaks the newest text through the Live_Region, at most once per interval (R13.17). */
function useThrottledSpeech(text: string | null, speak: (text: string) => void): void {
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const throttle = useRef<SpeechThrottle | null>(null);
  useEffect(() => {
    const made = createSpeechThrottle((value) => {
      speakRef.current(value);
    });
    throttle.current = made;
    return () => {
      made.dispose();
      throttle.current = null;
    };
  }, []);
  useEffect(() => {
    if (text !== null) throttle.current?.push(text);
  }, [text]);
}

export function StudyAreaSelector(): ReactElement | null {
  const t = useEditorT();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const selector = useEditorState().studyArea;
  const session = useBoxSession();
  const nameId = useId();
  const reasonId = useId();
  const sizeId = useId();
  const sizeText =
    selector?.validation?.areaKm2 == null || selector.fixture.kind !== 'ready'
      ? null
      : t('editor.studyArea.size', {
          areaKm2: selector.validation.areaKm2.toFixed(2),
          maxKm2: String(selector.fixture.maxKm2),
        });
  const speech =
    sizeText === null || selector === null
      ? null
      : t('editor.studyArea.announce', {
          size: sizeText,
          validity:
            selector.validation?.valid === true && selector.serverCodes.length === 0
              ? t('editor.studyArea.valid')
              : t(boxMessages(selector.validation?.codes ?? [])[0] ?? 'editor.studyArea.valid', {
                  maxKm2: selector.fixture.kind === 'ready' ? String(selector.fixture.maxKm2) : '',
                }),
        });
  useThrottledSpeech(speech, (text) => {
    announce(text as ReturnType<typeof t>);
  });
  if (!availability['studyArea.prepare'] || selector === null) return null;

  const fixture = selector.fixture;
  const busy = selector.create.kind === 'inFlight' || selector.create.kind === 'polling';
  const validation = selector.validation;
  const draft = selector.draft;
  const maxKm2 = fixture.kind === 'ready' ? String(fixture.maxKm2) : '';
  const commitCorners = (next: BoxDraft): void => {
    // An ordered box goes through the box session (Undo, clamp-free typed value); anything else
    // goes straight to the reducer, whose validator names the problem ("not a rectangle").
    if (session !== null && next.west < next.east && next.south < next.north) {
      session.send({ type: 'typed', corners: next });
    } else {
      dispatch({ type: 'studyAreaBox', draft: next });
    }
  };
  const note = session?.state.note ?? null;
  const noteText =
    note === 'wholeArea' && validation?.areaKm2 != null
      ? t('editor.studyArea.wholeArea.note', { areaKm2: validation.areaKm2.toFixed(2) })
      : note === 'wholeAreaTooLarge'
        ? t('editor.studyArea.wholeArea.tooLarge', { maxKm2 })
        : note === 'clampedToArea'
          ? t('editor.studyArea.note.clampedToArea')
          : note === 'cappedAtMax'
            ? t('editor.studyArea.note.cappedAtMax', { maxKm2 })
            : null;
  const control = prepareState({
    valid: validation?.valid ?? false,
    codes: validation?.codes ?? [],
    name: selector.name,
    busy,
  });
  const area = selector.area;
  const status = area === null ? null : statusKey(area.status);
  const create = selector.create;

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-study-area-h">
      <h3 className={PANEL_HEADING} id="ed-study-area-h">
        {t('editor.studyArea.heading')}
      </h3>
      <p className={BODY_TEXT}>{t('editor.studyArea.instructions')}</p>
      {fixture.kind === 'loading' ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.studyArea.loadingFixture')}
        </p>
      ) : null}
      {fixture.kind === 'failed' ? (
        <ErrorMessage
          error={fixture.error}
          onRetry={() => {
            dispatch({ type: 'studyAreaFixtureRetry' });
          }}
        />
      ) : null}
      {fixture.kind === 'ready' && draft !== null ? (
        <>
          <div className={FIELD_ROW}>
            <label className="text-sm font-medium text-on-surface" htmlFor={nameId}>
              {t('editor.studyArea.name')}
            </label>{' '}
            <input
              className={CONTROL_CLASS}
              id={nameId}
              type="text"
              value={selector.name}
              maxLength={120}
              disabled={busy}
              onChange={(e) => {
                dispatch({ type: 'studyAreaName', name: e.target.value });
              }}
            />
          </div>
          <div role="group" aria-label={t('editor.studyArea.tool.legend')} className={FIELD_ROW}>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass(session?.tool === 'pan' ? 'secondary' : 'primary')}
                aria-pressed={session?.tool !== 'pan'}
                disabled={busy}
                onClick={() => {
                  session?.setTool('draw');
                }}
              >
                {t('editor.studyArea.tool.draw')}
              </button>
              <button
                type="button"
                className={buttonClass(session?.tool === 'pan' ? 'primary' : 'secondary')}
                aria-pressed={session?.tool === 'pan'}
                disabled={busy}
                onClick={() => {
                  session?.setTool('pan');
                }}
              >
                {t('editor.studyArea.tool.pan')}
              </button>
              <button
                type="button"
                className={buttonClass()}
                disabled={busy}
                onClick={() => {
                  session?.send({ type: 'useWholeArea' });
                }}
              >
                {t('editor.studyArea.wholeArea')}
              </button>
              <button
                type="button"
                className={buttonClass()}
                disabled={busy || session === null || session.state.undo.length === 0}
                onClick={() => {
                  session?.send({ type: 'undo' });
                }}
              >
                {t('editor.studyArea.undo')}
              </button>
            </div>
            <p className={MUTED_TEXT}>{t('editor.studyArea.panHelp')}</p>
          </div>
          <p role="status" className={BODY_TEXT}>
            {noteText}
          </p>
          <div>
            <p className={BODY_TEXT} id={sizeId}>
              {sizeText}
            </p>
            {validation?.areaKm2 == null ? null : (
              <meter
                aria-label={t('editor.studyArea.sizeMeter')}
                aria-describedby={sizeId}
                min={0}
                max={fixture.maxKm2}
                value={Math.min(validation.areaKm2, fixture.maxKm2)}
                className="h-2 w-full"
              />
            )}
          </div>
          <div aria-live="polite">
            {validation?.valid === true && selector.serverCodes.length === 0 ? (
              <p className={BODY_TEXT}>{t('editor.studyArea.valid')}</p>
            ) : (
              boxMessages([...(validation?.codes ?? []), ...selector.serverCodes]).map((key) => (
                <p key={key}>{t(key, { maxKm2 })}</p>
              ))
            )}
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-on-surface">
              {t('editor.studyArea.exactCorners')}
            </summary>
            <fieldset className={FIELDSET}>
              <legend className={LEGEND}>{t('editor.studyArea.cornersLegend')}</legend>
              {CORNERS.map((corner) => (
                <CornerInput
                  key={corner}
                  corner={corner}
                  draft={draft}
                  disabled={busy}
                  onCommit={commitCorners}
                />
              ))}
            </fieldset>
          </details>
          <button
            type="button"
            className={buttonClass('primary')}
            disabled={control.kind === 'disabled'}
            aria-describedby={control.kind === 'disabled' ? reasonId : undefined}
            onClick={() => {
              dispatch({ type: 'studyAreaPrepare' });
            }}
          >
            {t('editor.studyArea.prepare')}
          </button>
          {control.kind === 'disabled' && control.reasonKey !== null ? (
            <span id={reasonId}> {t(control.reasonKey, { maxKm2 })}</span>
          ) : null}
          <p className={BODY_TEXT}>{t('editor.studyArea.comparability')}</p>
        </>
      ) : null}
      {status === null ? null : (
        <p role="status" className={BODY_TEXT}>
          {t(status)}
        </p>
      )}
      {area?.status === 'FAILED' ? (
        <p className={BODY_TEXT}>{t('editor.studyArea.retryNote')}</p>
      ) : null}
      {area?.status === 'FAILED' && area.failure !== undefined ? (
        <div role="alert" className={ALERT_BOX}>
          <p className={BODY_TEXT}>
            {t('editor.studyArea.failure.code', { code: area.failure.code })}
          </p>
          {failureKey(area.failure.code) === null ? null : (
            <p className={BODY_TEXT}>
              {t(failureKey(area.failure.code) as NonNullable<ReturnType<typeof failureKey>>)}
            </p>
          )}
          <ul className={LIST}>
            {area.failure.reasons.map((r, i) => (
              <li key={`${r.reason}:${String(i)}`}>
                {t('editor.studyArea.failure.reason', { reason: r.reason, count: String(r.count) })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {create.kind === 'failed' ? (
        <ErrorMessage
          error={create.error}
          knownFieldPaths={new Set(['/boundary'])}
          onRetry={() => {
            dispatch({ type: 'studyAreaRetry' });
          }}
        />
      ) : null}
      {area?.status === 'READY' ? (
        <button
          type="button"
          className={buttonClass('primary')}
          onClick={() => {
            dispatch({ type: 'studyAreaOpenArea' });
          }}
        >
          {t('editor.studyArea.open')}
        </button>
      ) : null}
    </section>
  );
}
