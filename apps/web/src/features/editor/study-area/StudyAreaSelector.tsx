// Study_Area_Selector panel (Requirements 18.2 to 18.22). Rendered only with `studyArea.prepare`
// (18.2): no hidden or disabled control exists for other roles. The box is drawn on the map
// (BoxLayer, BoxHandle) and edited here through four labeled corner inputs, which are the keyboard
// and screen-reader twin of the drawing. The Box_Validator is the one `@simtj/geospatial` exports.
import {
  ALERT_BOX,
  BODY_TEXT,
  FIELDSET,
  FIELD_ROW,
  LEGEND,
  LIST,
  PANEL_HEADING,
  PANEL_SECTION,
} from '../styles';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ErrorMessage, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { boxMessages, failureKey, prepareState, statusKey } from './area-status';
import { formatCorner, roundCoord, type BoxDraft } from './box-draft';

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

export function StudyAreaSelector(): ReactElement | null {
  const t = useEditorT();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const selector = useEditorState().studyArea;
  const nameId = useId();
  const reasonId = useId();
  if (!availability['studyArea.prepare'] || selector === null) return null;

  const fixture = selector.fixture;
  const busy = selector.create.kind === 'inFlight' || selector.create.kind === 'polling';
  const validation = selector.validation;
  const draft = selector.draft;
  const maxKm2 = fixture.kind === 'ready' ? String(fixture.maxKm2) : '';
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
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>{t('editor.studyArea.cornersLegend')}</legend>
            {CORNERS.map((corner) => (
              <CornerInput
                key={corner}
                corner={corner}
                draft={draft}
                disabled={busy}
                onCommit={(next) => {
                  dispatch({ type: 'studyAreaBox', draft: next });
                }}
              />
            ))}
          </fieldset>
          <p role="status" className={BODY_TEXT}>
            {validation?.areaKm2 === null || validation === null
              ? null
              : t('editor.studyArea.size', {
                  areaKm2: validation.areaKm2.toFixed(2),
                  maxKm2,
                })}
          </p>
          <div aria-live="polite">
            {validation?.valid === true && selector.serverCodes.length === 0 ? (
              <p className={BODY_TEXT}>{t('editor.studyArea.valid')}</p>
            ) : (
              boxMessages([...(validation?.codes ?? []), ...selector.serverCodes]).map((key) => (
                <p key={key}>{t(key, { maxKm2 })}</p>
              ))
            )}
          </div>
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
