// Create_Scenario_Dialog (Requirements 25.9 to 25.17). A native modal <dialog>, so the page behind is
// inert; focus moves to "Scenario name" on open, Tab and Shift+Tab wrap inside, Escape acts as
// "Cancel", and focus returns to "Create scenario" on close (25.16). The disabled reason and every
// field error are linked by `aria-describedby` and announced (25.17).
import { BODY_TEXT, FIELD_ROW, LEGEND } from '../styles';
import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { ErrorMessage, announce, buttonClass, CONTROL_CLASS } from '../../../shared';
import { SyntheticDemandBanner } from '../demand/SyntheticDemandBanner';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { createControlState } from './create-scenario';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function wrapTab(event: KeyboardEvent<HTMLDialogElement>, dialog: HTMLDialogElement): void {
  if (event.key !== 'Tab') return;
  // A radio group is one tab stop: only the checked radio (or the first) counts.
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !(el instanceof HTMLInputElement && el.type === 'radio') ||
      el.checked ||
      dialog.querySelector(`input[type="radio"][name="${el.name}"]:checked`) === null,
  );
  const first = items.at(0);
  const last = items.at(-1);
  if (first === undefined || last === undefined) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialog)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/** Field errors by input: `/name` beside the name, `/demandRevisionId` beside the radio group. */
function fieldErrors(envelope: unknown, path: string): readonly string[] {
  const list =
    (envelope as { fieldErrors?: ReadonlyArray<{ path: string; code: string }> }).fieldErrors ?? [];
  return list.filter((f) => f.path === path).map((f) => f.code);
}

export function CreateScenarioDialog(props: {
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const nameId = useId();
  const nameErrId = useId();
  const groupErrId = useId();
  const reasonId = useId();
  const cs = state.createScenario;
  const open = cs?.open === true;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) {
      dialog.showModal();
      nameRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    const restore = (): void => {
      const target = props.returnFocusTo.current;
      if (target !== null && target.isConnected) target.focus();
    };
    dialog.addEventListener('close', restore);
    return () => {
      dialog.removeEventListener('close', restore);
    };
  }, [props.returnFocusTo]);

  const error = cs?.submit.kind === 'failed' ? cs.submit.error : null;
  const envelope = error?.envelope;
  const isValidation = envelope?.code === 'VALIDATION_ERROR';
  const nameErrors = isValidation ? fieldErrors(envelope, '/name') : [];
  const groupErrors = isValidation ? fieldErrors(envelope, '/demandRevisionId') : [];

  // Announce each new field error and Error_Presenter message (25.17).
  const lastError = useRef<unknown>(null);
  useEffect(() => {
    if (error === null || error === lastError.current) return;
    lastError.current = error;
    for (const code of [...nameErrors, ...groupErrors]) {
      announce(t('editor.createScenario.fieldError', { code }));
    }
  }, [error, nameErrors, groupErrors, t]);

  if (cs === null || !availability['createScenario.open']) return null;
  const revisions = cs.revisions.kind === 'ready' ? cs.revisions.items : [];
  const control = createControlState({
    name: cs.name,
    revisions,
    selectedId: cs.selectedId,
    hasReadyZoneSet: state.zones.kind !== 'none' && state.zones.activeId !== null,
    inFlight: cs.submit.kind === 'inFlight',
  });
  const close = (): void => {
    dispatch({ type: 'createScenarioClosed' });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
          return;
        }
        if (dialogRef.current !== null) wrapTab(event, dialogRef.current);
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2 id={titleId}>{t('editor.createScenario.open')}</h2>
      <SyntheticDemandBanner sticky={false} />
      <div className={FIELD_ROW}>
        <label className="text-sm font-medium text-on-surface" htmlFor={nameId}>
          {t('editor.createScenario.name')}
        </label>{' '}
        <input
          className={CONTROL_CLASS}
          ref={nameRef}
          id={nameId}
          type="text"
          value={cs.name}
          maxLength={120}
          aria-invalid={nameErrors.length > 0}
          aria-describedby={nameErrors.length > 0 ? nameErrId : undefined}
          onChange={(e) => {
            dispatch({ type: 'createScenarioName', name: e.target.value });
          }}
        />
        {nameErrors.length > 0 ? (
          <span id={nameErrId}>
            {nameErrors.map((code) => t('editor.createScenario.fieldError', { code })).join(' ')}
          </span>
        ) : null}
      </div>
      <fieldset aria-describedby={groupErrors.length > 0 ? groupErrId : undefined}>
        <legend className={LEGEND}>{t('editor.createScenario.demandRevision')}</legend>
        {cs.revisions.kind === 'loading' ? (
          <p role="status" className={BODY_TEXT}>
            {t('editor.load.loading')}
          </p>
        ) : null}
        {cs.revisions.kind === 'failed' ? <ErrorMessage error={cs.revisions.error} /> : null}
        {revisions.map((r) => (
          <div key={r.demandRevisionId}>
            <label>
              <input
                type="radio"
                name="ed-create-demand"
                value={r.demandRevisionId}
                checked={cs.selectedId === r.demandRevisionId}
                onChange={() => {
                  dispatch({ type: 'createScenarioSelect', demandRevisionId: r.demandRevisionId });
                }}
              />{' '}
              {t('editor.createScenario.demandOption', { demandRevisionId: r.demandRevisionId })}
            </label>
          </div>
        ))}
        {groupErrors.length > 0 ? (
          <p id={groupErrId} className={BODY_TEXT}>
            {groupErrors.map((code) => t('editor.createScenario.fieldError', { code })).join(' ')}
          </p>
        ) : null}
      </fieldset>
      {error !== null ? (
        <ErrorMessage
          error={error}
          knownFieldPaths={new Set(['/name', '/demandRevisionId'])}
          onRetry={() => {
            dispatch({ type: 'createScenarioRetry' });
          }}
        />
      ) : null}
      <div>
        <button
          type="button"
          className={buttonClass()}
          disabled={cs.submit.kind === 'inFlight'}
          onClick={close}
        >
          {t('editor.common.cancel')}
        </button>{' '}
        <button
          type="button"
          className={buttonClass('primary')}
          disabled={control.kind !== 'enabled'}
          aria-describedby={control.kind === 'disabled' ? reasonId : undefined}
          onClick={() => {
            dispatch({ type: 'createScenarioSubmit' });
          }}
        >
          {t('editor.createScenario.submit')}
        </button>
        {control.kind === 'disabled' ? <span id={reasonId}> {t(control.reasonKey)}</span> : null}
      </div>
    </dialog>
  );
}
