// Report_Panel state (Requirement 17; design "State"). Pure: the same input gives the same state, and
// the comparison is read for its `comparisonId` only. The five rules run in the design's order.
import type {
  ComparisonResult,
  EvaluationReportSummary,
  EvaluationRequestView,
  PlanningGoal,
} from '@simtj/contracts';
import { PLANNING_GOALS } from '@simtj/contracts';
import type { ClientError } from '../../../shared';
import type { Locale } from '../../../shared/i18n/locale';
import { buildReportView, type ReportView } from './report-view';
import type { Translator } from '../model/format';

/** The envelope the Api_Client reports: a known ErrorEnvelope or the UNKNOWN one. */
export type PanelError = ClientError['envelope'];

type RequestId = EvaluationReportSummary['requestId'];

export const REPORT_POLL_INTERVAL_MS = 2000;

export type Loadable<T> = T | 'loading' | { readonly error: PanelError };

export interface PanelInput {
  /** `useCan('evaluation.request')`. */
  readonly canRequest: boolean;
  /** Only `comparisonId` is read. */
  readonly comparison: Readonly<Pick<ComparisonResult, 'comparisonId'>>;
  readonly summaries: Loadable<readonly EvaluationReportSummary[]>;
  /** `null` means the first summary. */
  readonly selectedRequestId: RequestId | null;
  readonly current: Loadable<EvaluationRequestView> | null;
  /** The error of the last `POST`. */
  readonly lastRequestError: PanelError | null;
}

export type PanelBody =
  | { readonly kind: 'loading' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'requestNotAllowed' }
  | { readonly kind: 'inProgress' }
  | { readonly kind: 'failed'; readonly message: string; readonly correlationId: string }
  | { readonly kind: 'insufficientData'; readonly message: string; readonly correlationId: string }
  | { readonly kind: 'report'; readonly view: ReportView }
  | { readonly kind: 'error'; readonly envelope: PanelError };

export interface ReportPanelState {
  readonly controls: {
    readonly request: boolean;
    readonly localeDefault: Locale | null;
    readonly goalOptions: readonly (PlanningGoal | null)[];
  };
  /** The summaries in the returned order (17.3); empty while loading or on error. */
  readonly list: readonly EvaluationReportSummary[];
  readonly displayedRequestId: RequestId | null;
  readonly body: PanelBody;
}

const isError = <T>(v: Loadable<T> | null): v is { readonly error: PanelError } =>
  typeof v === 'object' && v !== null && 'error' in v && !('status' in v);

export function deriveReportPanelState(
  i: PanelInput,
  uiLocale: Locale,
  t: Translator,
): ReportPanelState {
  // 1. Controls come from `canRequest` only (17.12, 17.14, 17.17).
  const controls: ReportPanelState['controls'] = i.canRequest
    ? { request: true, localeDefault: uiLocale, goalOptions: [null, ...PLANNING_GOALS] }
    : { request: false, localeDefault: null, goalOptions: [] };
  const list = Array.isArray(i.summaries)
    ? (i.summaries as readonly EvaluationReportSummary[])
    : [];
  const displayedRequestId = i.selectedRequestId ?? list[0]?.requestId ?? null;
  const done = (body: PanelBody): ReportPanelState => ({
    controls,
    list,
    displayedRequestId,
    body,
  });
  // 2. The last POST error (17.16).
  if (i.lastRequestError !== null) {
    return done(
      i.lastRequestError.code === 'FORBIDDEN'
        ? { kind: 'requestNotAllowed' }
        : { kind: 'error', envelope: i.lastRequestError },
    );
  }
  // 3. Summaries: loading, error, or an empty list (17.15).
  if (i.summaries === 'loading') return done({ kind: 'loading' });
  if (isError(i.summaries)) return done({ kind: 'error', envelope: i.summaries.error });
  if (displayedRequestId === null) {
    return done(i.canRequest ? { kind: 'empty' } : { kind: 'requestNotAllowed' });
  }
  // 4 and 5. The displayed request and its status (17.10, 17.11).
  const current = i.current;
  if (current === null || current === 'loading') return done({ kind: 'loading' });
  if (isError(current)) return done({ kind: 'error', envelope: current.error });
  if (current.requestId !== displayedRequestId) return done({ kind: 'loading' });
  switch (current.status) {
    case 'QUEUED':
    case 'RUNNING':
      return done({ kind: 'inProgress' });
    case 'FAILED':
      return done({
        kind: 'failed',
        message: current.failure?.message ?? '',
        correlationId: current.failure?.correlationId ?? current.correlationId,
      });
    case 'INSUFFICIENT_DATA':
      return done({
        kind: 'insufficientData',
        message: current.message ?? '',
        correlationId: current.correlationId,
      });
    case 'SUCCEEDED':
      return current.report === undefined
        ? done({ kind: 'loading' })
        : done({ kind: 'report', view: buildReportView(current.report, t, uiLocale) });
  }
}

/** True while the displayed request can still change, so the panel keeps polling it (17.10). */
export function shouldPoll(state: ReportPanelState): boolean {
  return state.body.kind === 'inProgress';
}

export interface PanelData {
  readonly summaries: PanelInput['summaries'];
  readonly selectedRequestId: RequestId | null;
  readonly current: PanelInput['current'];
  readonly lastRequestError: PanelError | null;
}

export type PanelAction =
  | { readonly type: 'summariesLoaded'; readonly list: readonly EvaluationReportSummary[] }
  | { readonly type: 'summariesFailed'; readonly error: PanelError }
  | { readonly type: 'select'; readonly requestId: RequestId }
  | { readonly type: 'currentLoaded'; readonly view: EvaluationRequestView }
  | { readonly type: 'currentFailed'; readonly error: PanelError }
  | { readonly type: 'posted'; readonly requestId: RequestId }
  | { readonly type: 'postFailed'; readonly error: PanelError };

export const INITIAL_PANEL_DATA: PanelData = Object.freeze({
  summaries: 'loading',
  selectedRequestId: null,
  current: null,
  lastRequestError: null,
});

export function panelReducer(data: PanelData, action: PanelAction): PanelData {
  switch (action.type) {
    case 'summariesLoaded':
      return { ...data, summaries: action.list };
    case 'summariesFailed':
      return { ...data, summaries: { error: action.error } };
    case 'select':
      // A new selection clears the old view so a stale report is never shown for it.
      return { ...data, selectedRequestId: action.requestId, current: 'loading' };
    case 'currentLoaded':
      return { ...data, current: action.view };
    case 'currentFailed':
      return { ...data, current: { error: action.error } };
    case 'posted':
      return {
        ...data,
        selectedRequestId: action.requestId,
        current: 'loading',
        lastRequestError: null,
      };
    case 'postFailed':
      return { ...data, lastRequestError: action.error };
  }
}
