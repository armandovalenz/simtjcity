// Latest run of the open scenario, next to Simulate in the editor top bar. It is the way back to
// the progress screen after the user left it, and to the replay once the run succeeded. Reads
// `GET /scenarios/{scenarioId}/runs`; polls every 10 s while the run is in progress and the tab is
// visible. Links need `run.viewLive` / `run.replay`; without them only the status text shows.
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon, Tooltip, useApiClient, useCan, type IconName } from '../../../shared';
import { runsList } from '../endpoints';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import {
  IN_PROGRESS_STATUSES,
  chipRun,
  liveRunPath,
  replayPath,
  runChipPhase,
  startedRunFor,
  type RunChipRun,
  type RunChipStatus,
} from './run-chip-rules';
export const RUN_CHIP_POLL_MS = 10_000;
const LIST_LIMIT = 25;
const STAGE_KEYS: Readonly<Record<RunChipStatus, EditorMessageKey>> = {
  CREATED: 'editor.runChip.stage.CREATED',
  VALIDATING: 'editor.runChip.stage.VALIDATING',
  QUEUED: 'editor.runChip.stage.QUEUED',
  PREPARING: 'editor.runChip.stage.PREPARING',
  RUNNING: 'editor.runChip.stage.RUNNING',
  FINALIZING: 'editor.runChip.stage.FINALIZING',
  SUCCEEDED: 'editor.runChip.stage.SUCCEEDED',
  FAILED: 'editor.runChip.stage.FAILED',
  CANCELLED: 'editor.runChip.stage.CANCELLED',
};
const LINK_CLASS =
  'inline-flex items-center gap-1 rounded px-1 text-xs font-medium text-brand underline underline-offset-2';
function RunLink(props: {
  readonly to: string;
  readonly icon: IconName;
  readonly label: string;
  readonly hint: string;
}): ReactElement {
  return (
    <Tooltip label={props.hint}>
      <Link to={props.to} className={LINK_CLASS}>
        <Icon name={props.icon} size={14} />
        {props.label}
      </Link>
    </Tooltip>
  );
}
export interface LatestRunChipProps {
  readonly projectId: string;
  readonly scenarioId: string;
  /** Run started from this editor right now; shown before the list read returns it. */
  readonly startedRunId?: string | null;
}
export function LatestRunChip(props: LatestRunChipProps): ReactElement | null {
  const { projectId, scenarioId } = props;
  const t = useEditorT();
  const api = useApiClient();
  const canLive = useCan('run.viewLive');
  const canReplay = useCan('run.replay');
  const [listed, setListed] = useState<readonly RunChipRun[]>([]);
  const alive = useRef(true);
  const refresh = useCallback(async (): Promise<void> => {
    const result = await api.send(runsList, {
      params: { scenarioId },
      query: { limit: LIST_LIMIT },
    });
    // A failed read keeps what is shown; the next poll tries again.
    if (alive.current && result.ok) setListed(result.data.items);
  }, [api, scenarioId]);
  useEffect(() => {
    alive.current = true;
    setListed([]);
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);
  const startedRunId = props.startedRunId ?? startedRunFor(scenarioId);
  const run = chipRun(listed, startedRunId);
  const inProgress = run !== null && IN_PROGRESS_STATUSES.includes(run.status);
  useEffect(() => {
    if (!inProgress) return;
    const tick = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onVisible = (): void => {
      tick();
    };
    const timer = setInterval(tick, RUN_CHIP_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [inProgress, refresh]);
  if (run === null) return null;
  const phase = runChipPhase(run.status);
  const live = liveRunPath(projectId, run.runId);
  // The live route also needs run.replay; every role with run.viewLive has it.
  const linkLive = canLive && canReplay;
  const text =
    phase === 'inProgress'
      ? t('editor.runChip.running', { status: t(STAGE_KEYS[run.status]) })
      : phase === 'succeeded'
        ? t('editor.runChip.succeeded')
        : t('editor.runChip.failed');
  return (
    <div
      className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full border border-line px-3 py-1 text-xs"
      role="group"
      aria-label={t('editor.runChip.label')}
      data-testid="latest-run-chip"
      data-run-id={run.runId}
      data-run-status={run.status}
    >
      <span role="status">{text}</span>
      {phase === 'inProgress' && linkLive ? (
        <RunLink
          to={live}
          icon="activity"
          label={t('editor.runChip.watch')}
          hint={t('editor.runChip.watchHint')}
        />
      ) : null}
      {phase === 'succeeded' && canReplay ? (
        <>
          <RunLink
            to={replayPath(projectId, run.runId, '3d')}
            icon="box"
            label={t('editor.runChip.replay3d')}
            hint={t('editor.runChip.replay3dHint')}
          />
          <RunLink
            to={replayPath(projectId, run.runId, '2d')}
            icon="map"
            label={t('editor.runChip.replay2d')}
            hint={t('editor.runChip.replay2dHint')}
          />
        </>
      ) : null}
      {phase === 'failed' && linkLive ? (
        <RunLink
          to={live}
          icon="info"
          label={t('editor.runChip.details')}
          hint={t('editor.runChip.detailsHint')}
        />
      ) : null}
    </div>
  );
}
