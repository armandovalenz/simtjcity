// Delete_Project_Dialog (Requirements 21.3 to 21.11, 21.13; design WS-17, WS-18). Mount it while it
// is open: each opening gets its own state and its own Idempotency_Key. The typed name lives only
// in this component's state.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { projectsDelete, projectsDeletion } from '../../shared/api/shell-endpoints';
import { useApiClient } from '../../shared/api/use-api-client';
import { announce } from '../../shared/a11y/announce';
import { ConfirmDialog } from '../../shared/a11y/ConfirmDialog';
import { useRuntimeConfig } from '../../shared/config/runtime-config';
import { ErrorMessage } from '../../shared/errors/ErrorMessage';
import { useT } from '../../shared/i18n/i18n';
import { newIdempotencyKey } from '../../shared/ids';
import { Button } from '../../shared/ui/Button';
import { CONTROL_CLASS } from '../../shared/ui/Field';
import { useAppServices } from '../app-context';
import { HOME_PATH } from '../paths';
import {
  RECOVERY_WINDOW_DAYS,
  confirmEnabled,
  stepDeletion,
  type DeletionEffect,
  type DeletionInput,
  type DeletionPhase,
} from './delete-project';

export interface DeleteProjectDialogProps {
  readonly project: { readonly projectId: string; readonly name: string };
  /** Cancel or Escape while `confirming` or `failed`. */
  readonly onClose: () => void;
}

export function DeleteProjectDialog({ project, onClose }: DeleteProjectDialogProps): ReactElement {
  const t = useT();
  const client = useApiClient();
  const config = useRuntimeConfig();
  const { bus, session } = useAppServices();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState<DeletionPhase>({ kind: 'confirming' });
  const phaseRef = useRef<DeletionPhase>(phase);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  const { projectId } = project;

  function run(effect: DeletionEffect): void {
    switch (effect.kind) {
      case 'sendDelete':
        void client
          .send(projectsDelete, { params: { projectId }, idempotencyKey: effect.idempotencyKey })
          .then((result) => {
            if (mounted.current) dispatch({ kind: 'deleteResult', result });
          });
        return;
      case 'schedulePoll':
        timer.current = setTimeout(() => {
          timer.current = null;
          void client.send(projectsDeletion, { params: { projectId } }).then((result) => {
            if (mounted.current) dispatch({ kind: 'pollResult', result });
          });
        }, effect.ms);
        return;
      case 'finish':
        bus.setProjectActive(null);
        session.setActiveProject(null);
        // The writer can only clear the whole Visible_Project set; the picker reloads and re-adds.
        session.clearVisibleProjects();
        client.invalidate('/projects');
        void navigate(HOME_PATH);
        announce(t('projects.deleted'));
        return;
      case 'none':
        return;
    }
  }

  function dispatch(input: DeletionInput): void {
    const step = stepDeletion(phaseRef.current, input);
    phaseRef.current = step.phase;
    setPhase(step.phase);
    run(step.effect);
  }

  const deleting = phase.kind === 'deleting';
  const onCancel = (): void => {
    if (deleting) return; // Escape and Cancel are ignored while deleting (21.6)
    onClose();
  };
  const onConfirm = (): void => {
    if (phase.kind !== 'confirming' || !confirmEnabled(typed, project.name)) return;
    dispatch({ kind: 'confirm', idempotencyKey: newIdempotencyKey() });
  };

  return (
    <ConfirmDialog
      open
      title={t('projects.deleteAction')}
      body={t('projects.deleteBody', { name: project.name })}
      confirmLabel={t('projects.deleteAction')}
      confirmVariant="danger"
      confirmDisabled={phase.kind !== 'confirming' || !confirmEnabled(typed, project.name)}
      cancelDisabled={deleting}
      initialFocusRef={inputRef}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p className="text-muted">
        {t('projects.deleteRecoveryNote', { days: String(RECOVERY_WINDOW_DAYS[config.envName]) })}
      </p>
      <label className="mt-3 flex flex-col gap-1 font-medium">
        {t('projects.deleteConfirmLabel')}
        <input
          ref={inputRef}
          type="text"
          className={CONTROL_CLASS}
          value={typed}
          autoComplete="off"
          disabled={phase.kind !== 'confirming'}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </label>
      {deleting ? <p role="status">{t('projects.deleting')}</p> : null}
      {phase.kind === 'failed' ? (
        <>
          <ErrorMessage
            error={phase.error}
            onRetry={() => {
              dispatch({ kind: 'retry' });
            }}
          />
          {phase.error.envelope.retryable ? null : (
            <Button
              onClick={() => {
                dispatch({ kind: 'retry' });
              }}
            >
              {t('common.tryAgain')}
            </Button>
          )}
        </>
      ) : null}
    </ConfirmDialog>
  );
}
