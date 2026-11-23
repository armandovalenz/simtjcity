// The progress block of the study area selector: where the user looks after "Prepare network".
// Stage line with a shimmer, the steps, the elapsed clock and, once the server says so, the result
// in the same place: "Open study area" on READY, the failure and the way to try again on FAILED.
// Every stage comes from the server status (`areaProgress`); nothing here invents a percentage.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import type { StudyArea } from '@simtj/contracts';
import { WorkingIndicator } from '../shared-ui/WorkingIndicator';
import { ALERT_BOX, BODY_TEXT, LIST, MUTED_TEXT } from '../styles';
import { AREA_STAGES, type AreaProgress } from './area-progress';
import { failureKey } from './area-status';

export interface AreaProgressBlockProps {
  readonly progress: AreaProgress;
  /** Changes with each new request, so the clock and the reached stage start over. */
  readonly attemptKey: string | null;
  readonly area: StudyArea | null;
  readonly now?: () => number;
  readonly onOpen: () => void;
}

export function AreaProgressBlock(props: AreaProgressBlockProps): ReactElement {
  const t = useEditorT();
  const { progress, area } = props;
  // The last stage seen while working: a failure is drawn at the stage it stopped in.
  const [reached, setReached] = useState(0);
  const [runKey, setRunKey] = useState<string | null>(props.attemptKey);
  if (props.attemptKey !== null && props.attemptKey !== runKey) {
    setRunKey(props.attemptKey);
    setReached(0);
  } else if (progress.tone === 'working' && progress.index > reached) {
    setReached(progress.index);
  }
  const openRef = useRef<HTMLButtonElement>(null);
  const succeeded = progress.tone === 'success';
  useEffect(() => {
    if (succeeded) openRef.current?.focus();
  }, [succeeded]);
  const steps = AREA_STAGES.map((s) => ({ id: s.id, label: t(s.stepKey) }));
  const index = progress.tone === 'failed' ? reached : progress.index;
  return (
    <WorkingIndicator
      key={runKey ?? 'none'}
      testId="study-area-progress"
      tone={progress.tone}
      label={t(progress.headlineKey)}
      steps={steps}
      currentIndex={index}
      showElapsed
      {...(props.now === undefined ? {} : { now: props.now })}
    >
      {progress.tone === 'success' ? (
        <>
          <p className={MUTED_TEXT}>{t('editor.studyArea.readyHelp')}</p>
          <button
            ref={openRef}
            type="button"
            className={buttonClass('primary')}
            onClick={props.onOpen}
          >
            {t('editor.studyArea.open')}
          </button>
        </>
      ) : null}
      {progress.tone === 'failed' ? (
        <>
          <p className={BODY_TEXT}>{t('editor.studyArea.retryNote')}</p>
          {area?.failure === undefined ? null : (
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
                    {t('editor.studyArea.failure.reason', {
                      reason: r.reason,
                      count: String(r.count),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : null}
    </WorkingIndicator>
  );
}
