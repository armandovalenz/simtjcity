// Report_Panel (Requirement 17): lists the AI evaluation reports of the displayed comparison,
// requests new ones and opens the displayed report in the modal Report_Viewer (17.1). The panel
// itself shows the summaries, the request controls and the status, in-progress, failed and error
// messages; the report body is only in the Report_Viewer, behind "Open report". It computes no
// number: every value is read from a report the Evaluation_API returned. Any failure stays inside
// the panel (local error boundary, 17.11, 17.16).
import type { ComparisonResult } from '@simtj/contracts';
import { Component, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import {
  Banner,
  Button,
  ErrorMessage,
  announce,
  newIdempotencyKey,
  useApiClient,
  useCan,
  useT,
} from '../../../shared';
import type { ClientError } from '../../../shared';
import { InProgressIcon } from '../../../shared/icons/InProgressIcon';
import type { Locale } from '../../../shared/i18n/locale';
import { evaluationCreate, evaluationGet, evaluationList } from './endpoints';
import {
  INITIAL_PANEL_DATA,
  REPORT_POLL_INTERVAL_MS,
  deriveReportPanelState,
  panelReducer,
} from './panel-state';
import { ReportDialog } from './ReportDialog';
import { RequestControls, type RequestChoice } from './RequestControls';
import { ReportView } from './ReportView';
import { buildEvaluationRequest, createActivation } from './request-body';
import { SummaryList } from './SummaryList';

export interface ReportPanelProps {
  readonly projectId: string;
  /** The stored result already shown; never mutated. */
  readonly comparison: Readonly<ComparisonResult>;
  /** True when the Comparison_Table is shown, false for the "Not compared" state. */
  readonly tableVisible: boolean;
  /** The active UI locale. */
  readonly locale: Locale;
}

class PanelBoundary extends Component<
  { readonly fallback: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const IN_PROGRESS = new Set(['QUEUED', 'RUNNING']);

const asClientError = (envelope: ClientError['envelope']): ClientError => ({
  envelope,
  status: null,
  source: 'server',
});

function Panel(props: ReportPanelProps): ReactElement {
  const { projectId, comparison, tableVisible, locale } = props;
  const t = useT();
  const api = useApiClient();
  const canRequest = useCan('evaluation.request');
  const comparisonId = comparison.comparisonId;
  const [data, dispatch] = useReducer(panelReducer, INITIAL_PANEL_DATA);
  const [busy, setBusy] = useState(false);
  const state = deriveReportPanelState({ canRequest, comparison, ...data }, locale, t);
  const displayed = state.displayedRequestId;

  const loadSummaries = (live: () => boolean): void => {
    void api.send(evaluationList, { params: { projectId }, query: { comparisonId } }).then((r) => {
      if (!live()) return;
      dispatch(
        r.ok
          ? { type: 'summariesLoaded', list: r.data.items }
          : { type: 'summariesFailed', error: r.error.envelope },
      );
    });
  };

  // 17.2: the summaries of this comparison on render.
  useEffect(() => {
    let live = true;
    loadSummaries(() => live);
    return () => {
      live = false;
    };
    // `loadSummaries` is rebuilt on every render; the comparison identifies the request.
  }, [projectId, comparisonId]);

  // 17.3, 17.4, 17.10: the displayed request, polled while it is QUEUED or RUNNING. The timer stops
  // on a terminal status, on unmount and when the selection changes (the effect re-runs).
  useEffect(() => {
    if (displayed === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polled = false;
    const fetchOnce = (): void => {
      void api.send(evaluationGet, { params: { projectId, requestId: displayed } }).then((r) => {
        if (!live) return;
        if (!r.ok) {
          dispatch({ type: 'currentFailed', error: r.error.envelope });
          return;
        }
        dispatch({ type: 'currentLoaded', view: r.data });
        if (IN_PROGRESS.has(r.data.status)) {
          polled = true;
          timer = setTimeout(fetchOnce, REPORT_POLL_INTERVAL_MS);
        } else if (r.data.status === 'SUCCEEDED' && polled) {
          // One refetch so the new report appears in the list.
          loadSummaries(() => live);
        }
      });
    };
    fetchOnce();
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [projectId, displayed]);

  // 17.10: one announcement per transition into inProgress; the body shows the same text as plain
  // text, not a second live region.
  const previousKind = useRef<string>('');
  useEffect(() => {
    if (state.body.kind === 'inProgress' && previousKind.current !== 'inProgress') {
      announce(t('evaluation.inProgress'));
    }
    previousKind.current = state.body.kind;
  }, [state.body.kind]);

  const request = (choice: RequestChoice): void => {
    if (busy) return;
    setBusy(true);
    // One Idempotency-Key per activation; every Api_Client retry of this POST reuses it (17.13).
    const activation = createActivation(newIdempotencyKey);
    void api
      .send(evaluationCreate, {
        params: { projectId },
        body: buildEvaluationRequest({ comparisonId, locale: choice.locale, goal: choice.goal }),
        idempotencyKey: activation.idempotencyKey,
      })
      .then((r) => {
        setBusy(false);
        dispatch(
          r.ok
            ? { type: 'posted', requestId: r.data.requestId }
            : { type: 'postFailed', error: r.error.envelope },
        );
      });
  };

  // The Report_Viewer. Closing it returns focus to "Open report", or, after an evidence link, to
  // the run's column header in the Comparison_Table (17.18). Focus moves once the dialog is gone,
  // so the modal state never swallows it.
  const [viewerOpen, setViewerOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusAfterClose = useRef<(() => void) | null>(null);
  const closeViewer = (then: () => void): void => {
    focusAfterClose.current = then;
    setViewerOpen(false);
  };
  const { body } = state;
  const viewerShown = viewerOpen && body.kind === 'report';
  useEffect(() => {
    if (viewerShown) return;
    const then = focusAfterClose.current;
    focusAfterClose.current = null;
    then?.();
  }, [viewerShown]);
  // Another displayed request closes a viewer that shows the previous one.
  useEffect(() => {
    setViewerOpen(false);
  }, [displayed]);
  const focusOpener = (): void => {
    opener.current?.focus();
  };
  const focusRun = (runId: string): void => {
    closeViewer(() => {
      document.getElementById(`run-${runId}`)?.focus();
    });
  };

  return (
    <section
      aria-labelledby="evaluation-panel-heading"
      className="space-y-3 rounded-lg border border-line bg-raised p-5 shadow-sm"
    >
      <h3 id="evaluation-panel-heading" className="m-0">
        {t('evaluation.listHeading')}
      </h3>
      {tableVisible ? null : (
        <Banner role={null}>
          <p role="note" className="m-0">
            {t('evaluation.notComparable')}
          </p>
        </Banner>
      )}
      <SummaryList
        summaries={state.list}
        displayedRequestId={displayed}
        onSelect={(requestId) => {
          dispatch({ type: 'select', requestId });
        }}
      />
      {state.controls.request && state.controls.localeDefault !== null ? (
        <RequestControls
          localeDefault={state.controls.localeDefault}
          busy={busy}
          onRequest={request}
        />
      ) : null}
      {body.kind === 'loading' ? <p className="m-0">{t('common.loading')}</p> : null}
      {body.kind === 'empty' ? <p className="m-0 text-muted">{t('evaluation.empty')}</p> : null}
      {body.kind === 'requestNotAllowed' ? (
        <p role="note" className="m-0 text-muted">
          {t('evaluation.requestNotAllowed')}
        </p>
      ) : null}
      {body.kind === 'inProgress' ? (
        <p className="m-0 inline-flex items-center gap-2">
          <InProgressIcon />
          {t('evaluation.inProgress')}
        </p>
      ) : null}
      {body.kind === 'failed' ? (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-l-4 border-danger-text bg-sunken p-3 text-sm"
        >
          <p className="m-0 font-semibold">{t('evaluation.failed')}</p>
          <p className="m-0">{body.message}</p>
          <p className="m-0 font-mono text-xs text-muted">
            {t('errors.reference', { correlationId: body.correlationId })}
          </p>
        </div>
      ) : null}
      {body.kind === 'insufficientData' ? (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-l-4 border-danger-text bg-sunken p-3 text-sm"
        >
          <p className="m-0 font-semibold">{t('evaluation.insufficientData')}</p>
          <p className="m-0">{body.message}</p>
          <p className="m-0 font-mono text-xs text-muted">
            {t('errors.reference', { correlationId: body.correlationId })}
          </p>
        </div>
      ) : null}
      {body.kind === 'error' ? <ErrorMessage error={asClientError(body.envelope)} /> : null}
      {body.kind === 'report' ? (
        <Button
          ref={opener}
          icon="external-link"
          variant="primary"
          aria-haspopup="dialog"
          onClick={() => {
            setViewerOpen(true);
          }}
        >
          {t('evaluation.openReport')}
        </Button>
      ) : null}
      {viewerShown ? (
        <ReportDialog
          title={t('evaluation.viewerTitle')}
          subtitle={
            <p className="m-0 font-mono text-xs text-muted">
              {t('comparison.detailHeading', { comparisonId })}
            </p>
          }
          onClose={() => {
            closeViewer(focusOpener);
          }}
        >
          <ReportView view={body.view} onEvidence={focusRun} />
        </ReportDialog>
      ) : null}
    </section>
  );
}

export default function ReportPanel(props: ReportPanelProps): ReactElement {
  const t = useT();
  // A render exception inside `Panel` shows this copy only; the comparison stays visible.
  const fallback = useMemo(() => <p role="alert">{t('errors.unknown')}</p>, [t]);
  return (
    <PanelBoundary fallback={fallback}>
      <Panel {...props} />
    </PanelBoundary>
  );
}
