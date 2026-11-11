// Run_Picker (Requirements 3.9, 9.1, 9.2, 9.8, 14.1, 14.2, 14.5, 16.22). Rendered only for a Role
// that holds `comparison.create`; any other Role sees the role notice and no control at all.
// Scenarios and runs come from a `RunSource` port (see api/run-source.ts: blocked on G-08).
import type { Run, Scenario } from '@simtj/contracts';
import { useEffect, useReducer, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import {
  ErrorMessage,
  formatDateTime,
  useApiClient,
  useCan,
  useLocale,
  useT,
} from '../../../shared';
import type { ClientError } from '../../../shared';
import { comparisonsCreate } from '../api/endpoints';
import type { RunSource } from '../api/run-source';
import { deriveComparisonControls } from '../model/controls';
import { EMPTY_SELECTION, canSubmit, selectionReducer } from '../model/selection';
import { useSimulatedLabel } from './use-simulated-label';

export interface RunPickerProps {
  readonly projectId: string;
  readonly source: RunSource | null;
}

type Kind = 'STREET_CHANGE' | 'DEMAND';

export function RunPicker({ projectId, source }: RunPickerProps): ReactElement {
  useSimulatedLabel();
  const t = useT();
  const [locale] = useLocale();
  const api = useApiClient();
  const navigate = useNavigate();
  const controls = deriveComparisonControls(useCan('comparison.create'));
  const [selection, dispatch] = useReducer(selectionReducer, EMPTY_SELECTION);
  const [scenarios, setScenarios] = useState<readonly Scenario[]>([]);
  const [scenarioCursor, setScenarioCursor] = useState<string | null>(null);
  const [runs, setRuns] = useState<readonly Run[]>([]);
  const [runCursor, setRunCursor] = useState<string | null>(null);
  const [error, setError] = useState<ClientError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!controls.runSelection || source === null) return;
    let live = true;
    void source.listScenarios(null).then((r) => {
      if (!live) return;
      if (r.ok) {
        setScenarios(r.data.items);
        setScenarioCursor(r.data.nextCursor);
      } else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [controls.runSelection, source]);

  const scenarioId = selection.scenarioId;
  useEffect(() => {
    if (source === null || scenarioId === null) return;
    let live = true;
    setRuns([]);
    setRunCursor(null);
    void source.listRuns(scenarioId, null).then((r) => {
      if (!live) return;
      if (r.ok) {
        setRuns(r.data.items);
        setRunCursor(r.data.nextCursor);
        dispatch({ type: 'runsLoaded', runs: r.data.items });
      } else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [source, scenarioId]);

  if (!controls.runSelection) {
    return <p role="note">{t('comparison.roleNotice')}</p>;
  }
  if (source === null) {
    return <p role="note">{t('comparison.picker.sourceUnavailable')}</p>;
  }

  const loadMoreRuns = async (): Promise<void> => {
    if (scenarioId === null || runCursor === null) return;
    const r = await source.listRuns(scenarioId, runCursor);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRuns((prev) => [...prev, ...r.data.items]);
    setRunCursor(r.data.nextCursor);
    dispatch({ type: 'runsLoaded', runs: r.data.items });
  };

  const submit = async (kind: Kind): Promise<void> => {
    if (selection.baselineRunId === null || busy) return;
    setBusy(true);
    const result = await api.send(comparisonsCreate, {
      body: {
        projectId,
        baselineRunId: selection.baselineRunId,
        comparisonRunIds: [...selection.candidateRunIds],
        comparisonKind: kind,
      },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    void navigate(
      `/projects/${encodeURIComponent(projectId)}/comparisons/${encodeURIComponent(result.data.comparisonId)}`,
      { state: { result: result.data } },
    );
  };

  const fieldErrors = error?.envelope.code === 'INCOMPARABLE_RUNS' ? incomparableLines(error) : [];
  const ready = canSubmit(selection) && !busy;
  return (
    <section aria-labelledby="run-picker-heading">
      <h2 id="run-picker-heading">{t('comparison.newHeading')}</h2>
      <label>
        {t('comparison.picker.scenario')}
        <select
          value={selection.scenarioId ?? ''}
          onChange={(e) => {
            if (e.target.value !== '') dispatch({ type: 'scenario', scenarioId: e.target.value });
          }}
        >
          <option value="">{t('comparison.picker.selectScenario')}</option>
          {scenarios.map((s) => (
            <option key={s.scenarioId} value={s.scenarioId}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {scenarioCursor === null ? null : (
        <button
          type="button"
          onClick={() => {
            void source.listScenarios(scenarioCursor).then((r) => {
              if (!r.ok) {
                setError(r.error);
                return;
              }
              setScenarios((prev) => [...prev, ...r.data.items]);
              setScenarioCursor(r.data.nextCursor);
            });
          }}
        >
          {t('common.loadMore')}
        </button>
      )}
      {scenarioId !== null && runs.length === 0 ? <p>{t('comparison.picker.noRuns')}</p> : null}
      {runs.length > 0 ? (
        <>
          <p>{t('comparison.picker.onlySucceeded')}</p>
          <table>
            <caption>{t('comparison.picker.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('comparison.picker.baseline')}</th>
                <th scope="col">{t('comparison.picker.candidate')}</th>
                <th scope="col">{t('comparison.picker.colRun')}</th>
                <th scope="col">{t('comparison.picker.colVersion')}</th>
                <th scope="col">{t('comparison.picker.colDemand')}</th>
                <th scope="col">{t('comparison.picker.colSeed')}</th>
                <th scope="col">{t('comparison.picker.colCreated')}</th>
                <th scope="col">{t('comparison.picker.colStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const selectable = run.status === 'SUCCEEDED';
                return (
                  <tr key={run.runId}>
                    <td>
                      <input
                        type="radio"
                        name="baseline-run"
                        aria-label={t('comparison.table.baseline', { runId: run.runId })}
                        disabled={!selectable}
                        checked={selection.baselineRunId === run.runId}
                        onChange={() => {
                          dispatch({ type: 'baseline', runId: run.runId });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={t('comparison.table.candidate', { runId: run.runId })}
                        disabled={!selectable || selection.baselineRunId === run.runId}
                        checked={selection.candidateRunIds.includes(run.runId)}
                        onChange={() => {
                          dispatch({ type: 'toggleCandidate', runId: run.runId });
                        }}
                      />
                    </td>
                    <th scope="row">{run.runId}</th>
                    <td>{run.scenarioVersionId}</td>
                    <td>{run.demandRevisionId}</td>
                    <td>{run.seed}</td>
                    <td>{formatDateTime(locale, run.createdAt)}</td>
                    <td>{t(`comparison.status.${run.status}`)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {runCursor === null ? null : (
        <button
          type="button"
          onClick={() => {
            void loadMoreRuns();
          }}
        >
          {t('common.loadMore')}
        </button>
      )}
      {controls.compare ? (
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            void submit('STREET_CHANGE');
          }}
        >
          {t('comparison.picker.compare')}
        </button>
      ) : null}
      {controls.compareDemand ? (
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            void submit('DEMAND');
          }}
        >
          {t('comparison.picker.compareDemand')}
        </button>
      ) : null}
      {error === null ? null : <ErrorMessage error={error} />}
      {fieldErrors.length > 0 ? (
        <ul>
          {fieldErrors.map((line) => (
            <li key={line.path}>{t('comparison.picker.incomparableLine', line.params)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );

  function incomparableLines(e: ClientError): { path: string; params: Record<string, string> }[] {
    // The wire carries the candidate's position only (`/comparisonRunIds/<n>`), so the line names
    // the candidate; the Error_Presenter owns the server-error text.
    const envelope = e.envelope as { fieldErrors?: readonly { path: string }[] };
    return (envelope.fieldErrors ?? []).flatMap((fe) => {
      const match = /^\/comparisonRunIds\/(\d+)$/.exec(fe.path);
      const runId = match === null ? undefined : selection.candidateRunIds[Number(match[1])];
      return runId === undefined ? [] : [{ path: fe.path, params: { runId } }];
    });
  }
}
