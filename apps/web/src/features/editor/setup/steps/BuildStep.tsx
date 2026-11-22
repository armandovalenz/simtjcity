// Step 5, Build (scenario-setup-ux R7): the existing DemandBuildPanel (button, progress, result,
// failure with code and reference) plus a "Go to {step}" button for the failures that a step can fix.
// The quick path stays in Area preparation: a base scenario needs no custom build. A failed build
// reads as failed, and building again is the same button.
import type { ReactElement } from 'react';
import { buttonClass } from '../../../../shared';
import { DemandBuildPanel } from '../../demand/DemandBuildPanel';
import { useEditorT } from '../../i18n/editor-messages';
import { useDispatch, useEditorState } from '../../session/store';
import { BODY_TEXT, MUTED_TEXT } from '../../styles';
import { fixStepFor } from '../build-fix/error-step';
import { fieldTarget } from '../focus-field';
import { useSetupFocus } from '../focus/setup-focus';
import { TechnicalDetails } from '../TechnicalDetails';
export function BuildStep(): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const { reveal } = useSetupFocus();
  const build = state.demand.build;
  const code =
    build.kind === 'failed'
      ? (build.build.failure?.code ?? null)
      : build.kind === 'error'
        ? build.error.envelope.code
        : null;
  const fix = code === null ? null : fixStepFor(code);
  const issueFix = state.demand.issues.length > 0 ? 'trips' : null;
  const target = fix ?? issueFix;
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.build.lead')}</p>
      <DemandBuildPanel />
      {build.kind === 'ready' ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.setup.build.ready')}
        </p>
      ) : null}
      {build.kind === 'failed' || build.kind === 'error' ? (
        <p className={BODY_TEXT}>{t('editor.setup.build.failedHelp')}</p>
      ) : null}
      {target === null || target === 'area' ? null : (
        <button
          type="button"
          className={buttonClass()}
          onClick={() => {
            reveal(
              target === 'trips'
                ? { step: target, focus: fieldTarget('tripErrors') }
                : { step: target },
            );
          }}
        >
          {t('editor.setup.goTo', { step: t(`editor.setup.step.${target}`) })}
        </button>
      )}
      {build.kind === 'failed' ? (
        <button
          type="button"
          className={buttonClass()}
          onClick={() => {
            dispatch({ type: 'demandBuildDismissed' });
          }}
        >
          {t('editor.setup.build.dismiss')}
        </button>
      ) : null}
      <p className={MUTED_TEXT}>
        {t('editor.setup.build.quick')}{' '}
        <button
          type="button"
          className={buttonClass()}
          onClick={() => {
            document.getElementById('ed-prep-region')?.focus();
          }}
        >
          {t('editor.setup.build.quickGo')}
        </button>
      </p>
      <TechnicalDetails>
        <span>
          {build.kind === 'ready'
            ? t('editor.setup.technical.build', {
                id: build.build.demandBuildId,
                revision: build.build.demandRevisionId ?? '',
              })
            : t('editor.setup.technical.noBuild')}
        </span>
      </TechnicalDetails>
    </>
  );
}
