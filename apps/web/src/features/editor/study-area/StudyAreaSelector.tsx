// Study_Area_Selector panel (2d-editor 18.2 to 18.22; layout of scenario-setup-ux R13.11 to R13.17).
// Rendered only with `studyArea.prepare` (18.2): no hidden or disabled control exists for other
// roles. The box is drawn on the map (BoxLayer, BoxHandle). Here: the name, the Draw area / Pan map
// tool and "Use the whole Zona Río area", the size bar and validity text, and the four corner
// fields in a collapsed "Type exact corners" section, the keyboard and screen-reader twin of the
// drawing. The Box_Validator is the one `@simtj/geospatial` exports.
import { BODY_TEXT, FIELDSET, FIELD_ROW, LEGEND, MUTED_TEXT, PANEL_HEADING } from '../styles';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ErrorMessage, Icon, announce, buttonClass, CONTROL_CLASS } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { AreaProgressBlock } from './AreaProgressBlock';
import { areaProgress } from './area-progress';
import { boxMessages, prepareState } from './area-status';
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
  const create = selector.create;
  const progress = areaProgress(create, area?.status ?? null);
  const attemptKey =
    create.kind === 'inFlight' || create.kind === 'polling' ? create.attempt.key : null;
  const tool = 'min-h-8! px-2.5! py-1! text-xs!';

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-line bg-raised shadow-sm"
      aria-labelledby="ed-study-area-h"
      data-testid="study-area-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        <h3 className={PANEL_HEADING} id="ed-study-area-h">
          {t('editor.studyArea.heading')}
        </h3>
        <p className={MUTED_TEXT}>{t('editor.studyArea.instructions')}</p>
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
            <div className="flex items-center gap-2 text-sm text-on-surface">
              <label className="shrink-0 text-sm font-medium text-on-surface" htmlFor={nameId}>
                {t('editor.studyArea.name')}
              </label>
              <input
                className={`${CONTROL_CLASS} min-w-0 flex-1`}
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
            <div
              role="group"
              aria-label={t('editor.studyArea.tool.legend')}
              className="flex flex-col gap-1"
            >
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className={buttonClass(session?.tool === 'pan' ? 'secondary' : 'primary', tool)}
                  aria-pressed={session?.tool !== 'pan'}
                  disabled={busy}
                  onClick={() => {
                    session?.setTool('draw');
                  }}
                >
                  <Icon name="square-dashed" size={14} />
                  {t('editor.studyArea.tool.draw')}
                </button>
                <button
                  type="button"
                  className={buttonClass(session?.tool === 'pan' ? 'primary' : 'secondary', tool)}
                  aria-pressed={session?.tool === 'pan'}
                  disabled={busy}
                  onClick={() => {
                    session?.setTool('pan');
                  }}
                >
                  <Icon name="mouse-pointer" size={14} />
                  {t('editor.studyArea.tool.pan')}
                </button>
                <button
                  type="button"
                  className={buttonClass('secondary', tool)}
                  disabled={busy}
                  onClick={() => {
                    session?.send({ type: 'useWholeArea' });
                  }}
                >
                  <Icon name="maximize" size={14} />
                  {t('editor.studyArea.wholeArea')}
                </button>
                <button
                  type="button"
                  className={buttonClass('secondary', tool)}
                  disabled={busy || session === null || session.state.undo.length === 0}
                  onClick={() => {
                    session?.send({ type: 'undo' });
                  }}
                >
                  <Icon name="undo-2" size={14} />
                  {t('editor.studyArea.undo')}
                </button>
              </div>
              <details>
                <summary className="cursor-pointer text-xs text-muted">
                  {t('editor.studyArea.panHelp.summary')}
                </summary>
                <p className={MUTED_TEXT}>{t('editor.studyArea.panHelp')}</p>
              </details>
            </div>
            <p role="status" className={`${BODY_TEXT} empty:hidden`}>
              {noteText}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
                  className="h-2 min-w-16 flex-1"
                />
              )}
            </div>
            <div aria-live="polite" className="text-sm empty:hidden">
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
            <p className={MUTED_TEXT}>{t('editor.studyArea.comparability')}</p>
          </>
        ) : null}
      </div>
      {fixture.kind === 'ready' && draft !== null ? (
        <div
          className="flex max-h-[65%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-line bg-raised p-3"
          data-testid="study-area-actions"
        >
          {progress === null ? null : (
            <AreaProgressBlock
              progress={progress}
              attemptKey={attemptKey}
              area={area}
              onOpen={() => {
                dispatch({ type: 'studyAreaOpenArea' });
              }}
            />
          )}
          {create.kind === 'failed' ? (
            <ErrorMessage
              error={create.error}
              knownFieldPaths={new Set(['/boundary'])}
              onRetry={() => {
                dispatch({ type: 'studyAreaRetry' });
              }}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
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
              <span id={reasonId} className="text-xs text-on-surface">
                {t(control.reasonKey, { maxKm2 })}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
