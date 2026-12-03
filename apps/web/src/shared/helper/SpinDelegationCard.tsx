// The Delegation card of Spín (spin-agent-delegation, requirements 5, 7, 9, 15 and 23 to 26): shows
// the agent Spín handed a subtask to, the inputs, the status and the result inside the chat. It
// reads the request by polling (no Lambda is held open), shows the recommendations with the places
// they name as chips (name first, ID as secondary text) and never calls a feature: results that
// need a feature go through the bridge's delegation ports. Planning candidates reuse the
// Proposal_Card, so approval stays the editor's. There is no cancel route, so "Stop waiting" only
// stops this card from polling.
import { useId, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { useInRouterContext, Link } from 'react-router';
import type { HelperDelegationTarget, RecommendationTarget } from '@simtj/contracts';
import type { ApiClient } from '../api/api-client';
import { useT, type MessageKey } from '../i18n/i18n';
import { Button } from '../ui/Button';
import {
  canStopWaiting,
  candidateReviewAction,
  isPlanningView,
  placeChips,
  recommendationsFromStored,
  recommendationsOf,
  type DelegationCardState,
  type HelperDelegation,
  type PlaceChip,
  type PlanningRequestView,
  type RecommendationView,
} from './delegation-model';
import type { HelperBridge, HelperReviewAction } from './helper-bridge';
import { SpinProposalCard } from './SpinProposalCard';
import { useDelegationRequest } from './use-delegation-request';
import { useRecommendationCapture, type CaptureState } from './use-recommendation-capture';
import { proposalKey, type ProposalIntent, type ProposalRecord } from './use-helper-chat';

type Translate = ReturnType<typeof useT>;

const STATE_KEY: Readonly<Record<DelegationCardState, MessageKey>> = {
  LOADING: 'helper.delegation.stateLoading',
  QUEUED: 'helper.delegation.stateQueued',
  RUNNING: 'helper.delegation.stateRunning',
  SUCCEEDED: 'helper.delegation.stateSucceeded',
  FAILED: 'helper.delegation.stateFailed',
  INSUFFICIENT_DATA: 'helper.delegation.stateInsufficientData',
  STOPPED: 'helper.delegation.stateStopped',
  READ_FAILED: 'helper.delegation.stateReadFailed',
};

const KIND_KEY = {
  ROAD_SEGMENT: 'helper.delegation.kindRoadSegment',
  INTERSECTION: 'helper.delegation.kindIntersection',
  TRAFFIC_SIGNAL: 'helper.delegation.kindTrafficSignal',
} as const satisfies Record<RecommendationTarget['kind'], MessageKey>;

const UNNAMED_KEY = {
  ROAD_SEGMENT: 'helper.delegation.unnamedRoadSegment',
  INTERSECTION: 'helper.delegation.unnamedIntersection',
  TRAFFIC_SIGNAL: 'helper.delegation.unnamedTrafficSignal',
} as const satisfies Record<RecommendationTarget['kind'], MessageKey>;

/** The name a chip shows: the network's name, or the "unnamed" label. Never an invented name. */
export function placeLabel(chip: PlaceChip, t: Translate): string {
  return chip.name ?? t(UNNAMED_KEY[chip.kind]);
}

function useCanShowPlaces(bridge: HelperBridge | null): boolean {
  return useSyncExternalStore(
    (listener) => bridge?.subscribeDelegationPorts(listener) ?? (() => undefined),
    () => bridge?.canShowPlaces() ?? false,
    () => false,
  );
}

export function PlaceChips({
  targets,
  bridge,
}: {
  readonly targets: readonly RecommendationTarget[];
  readonly bridge: HelperBridge | null;
}): ReactElement | null {
  const t = useT();
  const canShow = useCanShowPlaces(bridge);
  const [notice, setNotice] = useState<string | null>(null);
  const chips = placeChips(targets);
  if (chips.length === 0) return null;
  const show = (chip: PlaceChip, target: RecommendationTarget | undefined): void => {
    const label = placeLabel(chip, t);
    const shown = target === undefined ? 0 : (bridge?.showPlaces([target]) ?? 0);
    setNotice(
      shown > 0
        ? t('helper.delegation.placeShown', { name: label })
        : t('helper.delegation.placeNotShown', { name: label }),
    );
  };
  return (
    <div className="mt-1">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {chips.map((chip) => {
          const label = placeLabel(chip, t);
          const body = (
            <>
              <span className="font-medium">{label}</span>
              {chip.crossStreets.length > 0 ? (
                <span className="text-muted">
                  {t('helper.delegation.crossStreets', { streets: chip.crossStreets.join(', ') })}
                </span>
              ) : null}
              <span className="text-xs text-muted">
                {t('helper.delegation.placeId', { id: chip.id })}
              </span>
              <span className="sr-only">{t(KIND_KEY[chip.kind])}</span>
            </>
          );
          const cls =
            'inline-flex flex-wrap items-baseline gap-x-1.5 rounded-lg border border-line-strong px-2 py-1 text-sm';
          const target = targets.find(
            (x) =>
              x.id === chip.id &&
              x.kind === chip.kind &&
              x.networkRevisionId === chip.networkRevisionId,
          );
          return (
            <li key={chip.key}>
              {canShow ? (
                <button
                  type="button"
                  data-place-chip=""
                  aria-label={t('helper.delegation.showPlaceLabel', {
                    name: label,
                    id: chip.id,
                    kind: t(KIND_KEY[chip.kind]),
                  })}
                  onClick={() => {
                    show(chip, target);
                  }}
                  className={`${cls} min-h-9 bg-surface text-left hover:bg-hover motion-safe:transition-colors`}
                >
                  {body}
                </button>
              ) : (
                <span data-place-chip="" className={`${cls} bg-sunken`}>
                  <span className="sr-only">{t(KIND_KEY[chip.kind])}</span>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {notice === null ? null : (
        <p role="status" className="m-0 mt-1 text-xs text-muted">
          {notice}
        </p>
      )}
      {canShow ? null : (
        <p className="m-0 mt-1 text-xs text-muted">{t('helper.delegation.noMap')}</p>
      )}
    </div>
  );
}

/** One recommendation: its text, the places it names, or a line saying it names none. */
function RecommendationItem({
  item,
  bridge,
  children,
}: {
  readonly item: RecommendationView;
  readonly bridge: HelperBridge | null;
  readonly children?: ReactNode;
}): ReactElement {
  const t = useT();
  return (
    <li data-recommendation="" className="mb-2 last:mb-0">
      <p className="m-0 break-words">{item.text}</p>
      {item.truncated === true ? (
        <p className="m-0 mt-1 text-xs text-muted">{t('helper.recommendations.truncated')}</p>
      ) : null}
      {item.targets.length > 0 ? (
        <PlaceChips targets={item.targets} bridge={bridge} />
      ) : (
        <p className="m-0 mt-1 text-xs text-muted">{t('helper.delegation.wholeScenario')}</p>
      )}
      {children}
    </li>
  );
}

/** Save state of the recommendations and the "Create scenario from this" action. */
function RecommendationActions({
  capture,
  recommendationId,
  busy,
  onCreateScenario,
  onRetry,
}: {
  readonly capture: CaptureState;
  readonly recommendationId: string | undefined;
  readonly busy: boolean;
  readonly onCreateScenario: ((recommendationId: string) => void) | undefined;
  readonly onRetry: () => void;
}): ReactElement {
  const t = useT();
  return (
    <div className="mb-2" data-recommendation-actions="">
      {capture === 'SAVING' ? (
        <p role="status" className="m-0 mb-1 text-xs text-muted">
          {t('helper.recommendations.saving')}
        </p>
      ) : null}
      {capture === 'FAILED' && recommendationId === undefined ? (
        <p role="status" className="m-0 mb-1 text-xs text-muted">
          {t('helper.recommendations.notSaved')}{' '}
          <button type="button" className="underline" onClick={onRetry}>
            {t('helper.recommendations.retrySave')}
          </button>
        </p>
      ) : null}
      {recommendationId !== undefined && onCreateScenario !== undefined ? (
        <Button
          className="min-h-9 px-3"
          disabled={busy}
          onClick={() => {
            onCreateScenario(recommendationId);
          }}
        >
          {t('helper.recommendations.create')}
        </Button>
      ) : null}
    </div>
  );
}

function Inputs({ delegation }: { readonly delegation: HelperDelegation }): ReactElement {
  const t = useT();
  const goal = delegation.goal;
  return (
    <ul className="m-0 mb-2 list-disc pl-5">
      {goal === undefined ? null : (
        <li>{t('helper.delegation.inputGoal', { goal: t(`evaluation.goals.${goal}`) })}</li>
      )}
      {delegation.target === 'planning' ? (
        <li>
          {t('helper.delegation.inputScenarioVersion', {
            scenario: delegation.scenarioId,
            version: delegation.scenarioVersionId,
          })}
        </li>
      ) : null}
      {delegation.target === 'planning' && delegation.note !== undefined ? (
        <li>{t('helper.delegation.inputNote', { note: delegation.note })}</li>
      ) : null}
      {delegation.target === 'evaluation' && delegation.comparisonId !== undefined ? (
        <li>{t('helper.delegation.inputComparison', { id: delegation.comparisonId })}</li>
      ) : null}
      {delegation.target === 'evaluation' && delegation.baselineRunId !== undefined ? (
        <li>
          {t('helper.delegation.inputRuns', {
            baseline: delegation.baselineRunId,
            runs: (delegation.comparisonRunIds ?? []).join(', '),
          })}
        </li>
      ) : null}
    </ul>
  );
}

function ResultLink({
  href,
  label,
}: {
  readonly href: string;
  readonly label: string;
}): ReactElement {
  const inRouter = useInRouterContext();
  const cls = 'font-semibold text-on-surface underline underline-offset-2';
  return inRouter && href.startsWith('/') ? (
    <Link to={href} className={cls}>
      {label}
    </Link>
  ) : (
    <a href={href} className={cls}>
      {label}
    </a>
  );
}

export interface SpinDelegationCardProps {
  readonly target: HelperDelegationTarget;
  readonly requestId: string;
  /** The inputs the Helper_API started the request with. Absent when the card is reopened by id. */
  readonly delegation?: HelperDelegation | undefined;
  readonly client: ApiClient;
  readonly projectId: string;
  readonly bridge: HelperBridge | null;
  readonly proposals?: ReadonlyMap<string, ProposalRecord> | undefined;
  readonly onDecide?: ((action: HelperReviewAction, intent: ProposalIntent) => void) | undefined;
  readonly onPreview?: ((action: HelperReviewAction) => void) | undefined;
  /** Sends "create a scenario from this" for a stored recommendation as a new chat message. */
  readonly onCreateScenario?: ((recommendationId: string) => void) | undefined;
  /** True while Spín is answering, so the action cannot start a second message. */
  readonly busy?: boolean | undefined;
  /** Test seam for the poll interval. */
  readonly intervalMs?: number | undefined;
}

const noop = (): void => undefined;

export function SpinDelegationCard({
  target,
  requestId,
  delegation,
  client,
  projectId,
  bridge,
  proposals,
  onDecide = noop,
  onPreview = noop,
  onCreateScenario,
  busy = false,
  intervalMs,
}: SpinDelegationCardProps): ReactElement {
  const t = useT();
  const titleId = useId();
  const request = useDelegationRequest({
    client,
    projectId,
    target,
    requestId,
    ...(intervalMs === undefined ? {} : { intervalMs }),
  });
  const { state, view } = request;
  const succeeded = state === 'SUCCEEDED' ? view : null;
  const viewItems = recommendationsOf(succeeded);
  // A result with recommendations is stored once (idempotent). A card that already carries the
  // record id (reopened from the chat reply) does not store it again.
  const capture = useRecommendationCapture({
    client,
    projectId,
    target,
    requestId,
    enabled: viewItems.length > 0 && delegation?.recommendationId === undefined,
  });
  const recommendationId = capture.record?.recommendationId ?? delegation?.recommendationId;
  const stored = recommendationsFromStored(
    capture.record?.recommendations ?? delegation?.recommendations,
  );
  // An evaluation shows the stored text when there is one; planning keeps the candidates, which
  // carry the operations the Proposal_Card needs.
  const items =
    succeeded !== null && !isPlanningView(succeeded) && stored.length > 0 ? stored : viewItems;
  const planning = succeeded !== null && isPlanningView(succeeded) ? succeeded : null;
  const evaluation = succeeded !== null && !isPlanningView(succeeded) ? succeeded : null;
  const comparisonId =
    evaluation?.comparisonId ??
    (delegation?.target === 'evaluation' ? delegation.comparisonId : undefined) ??
    undefined;
  const href =
    target === 'evaluation' && succeeded !== null
      ? (bridge?.delegationResultHref({ target, requestId, comparisonId }) ?? null)
      : null;
  const insufficient = view !== null && !isPlanningView(view) ? view : null;

  return (
    <section
      role="group"
      aria-labelledby={titleId}
      data-delegation-state={state}
      data-delegation-target={target}
      className="mt-3 rounded-xl border border-line-strong bg-surface px-3.5 py-3 text-sm leading-relaxed"
    >
      <p className="m-0 mb-2 flex flex-wrap items-center gap-2">
        <span id={titleId} className="text-sm font-semibold">
          {t(
            target === 'planning'
              ? 'helper.delegation.titlePlanning'
              : 'helper.delegation.titleEvaluation',
          )}
        </span>
        <span className="rounded-full border border-primary px-2 py-px text-xs font-semibold text-primary">
          {t('helper.proposal.aiLabel')}
        </span>
      </p>
      {delegation === undefined ? null : (
        <>
          <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.delegation.inputsTitle')}</h4>
          <Inputs delegation={delegation} />
        </>
      )}
      <p className="m-0 mb-2 text-xs text-muted">
        {t('helper.delegation.requestId', { id: requestId })}
      </p>
      <div role="status" aria-live="polite" className="mb-2 rounded-md bg-sunken px-2.5 py-1.5">
        {t(STATE_KEY[state])}
        {state === 'INSUFFICIENT_DATA' && insufficient?.message !== undefined
          ? ` ${insufficient.message}`
          : ''}
      </div>
      {canStopWaiting(state) || state === 'STOPPED' || state === 'READ_FAILED' ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {canStopWaiting(state) ? (
            <Button className="min-h-9 px-3" onClick={request.stop}>
              {t('helper.delegation.stop')}
            </Button>
          ) : (
            <Button className="min-h-9 px-3" onClick={request.resume}>
              {t('helper.delegation.checkAgain')}
            </Button>
          )}
        </div>
      ) : null}
      {evaluation !== null && items.length > 0 ? (
        <>
          <h4 className="m-0 mb-1 text-xs font-semibold">
            {t('helper.delegation.recommendationsTitle')}
          </h4>
          <ul className="m-0 mb-2 list-none p-0">
            {items.map((item) => (
              <RecommendationItem key={item.key} item={item} bridge={bridge} />
            ))}
          </ul>
        </>
      ) : null}
      {viewItems.length > 0 ? (
        <RecommendationActions
          capture={capture.state}
          recommendationId={recommendationId}
          busy={busy}
          onCreateScenario={onCreateScenario}
          onRetry={capture.retry}
        />
      ) : null}
      {evaluation?.report !== undefined && (evaluation.report.caveats ?? []).length > 0 ? (
        <>
          <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.delegation.caveatsTitle')}</h4>
          <ul className="m-0 mb-2 list-disc pl-5">
            {(evaluation.report.caveats ?? []).map((c, i) => (
              <li key={`${String(i)}-${c}`}>{c}</li>
            ))}
          </ul>
        </>
      ) : null}
      {evaluation?.report !== undefined ? (
        <>
          <h4 className="m-0 mb-1 text-xs font-semibold">
            {t('helper.delegation.limitationsTitle')}
          </h4>
          <ul className="m-0 mb-2 list-disc pl-5">
            {evaluation.report.limitations.map((l, i) => (
              <li key={`${String(i)}-${l}`}>{l}</li>
            ))}
          </ul>
        </>
      ) : null}
      {planning !== null ? (
        <PlanningCandidates
          view={planning}
          items={items}
          bridge={bridge}
          proposals={proposals}
          onDecide={onDecide}
          onPreview={onPreview}
          projectId={projectId}
        />
      ) : null}
      {href === null ? null : (
        <p className="m-0">
          <ResultLink href={href} label={t('helper.delegation.openReport')} />
        </p>
      )}
    </section>
  );
}

function PlanningCandidates({
  view,
  items,
  bridge,
  proposals,
  onDecide,
  onPreview,
  projectId,
}: {
  readonly view: PlanningRequestView;
  readonly items: readonly RecommendationView[];
  readonly bridge: HelperBridge | null;
  readonly proposals: ReadonlyMap<string, ProposalRecord> | undefined;
  readonly onDecide: (action: HelperReviewAction, intent: ProposalIntent) => void;
  readonly onPreview: (action: HelperReviewAction) => void;
  readonly projectId: string;
}): ReactElement | null {
  const t = useT();
  const candidates = view.proposal?.candidates ?? [];
  if (candidates.length === 0) return null;
  return (
    <>
      <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.delegation.candidatesTitle')}</h4>
      <ul className="m-0 mb-2 list-none p-0">
        {candidates.map((candidate) => {
          const action = candidateReviewAction(view, candidate);
          const item = items.find((x) => x.candidateId === candidate.candidateId);
          if (action !== null) {
            return (
              <li key={candidate.candidateId} data-candidate="" className="mb-2 last:mb-0">
                {(candidate.targets ?? []).length > 0 ? (
                  <PlaceChips targets={candidate.targets ?? []} bridge={bridge} />
                ) : (
                  <p className="m-0 text-xs text-muted">{t('helper.delegation.wholeScenario')}</p>
                )}
                <SpinProposalCard
                  action={action}
                  bridge={bridge}
                  record={proposals?.get(proposalKey(action))}
                  onDecide={onDecide}
                  onPreview={onPreview}
                  projectId={projectId}
                />
              </li>
            );
          }
          return item === undefined ? null : (
            <RecommendationItem key={candidate.candidateId} item={item} bridge={bridge}>
              <p className="m-0 mt-1 text-xs font-semibold">
                {t('helper.delegation.candidateNotChecked')}
              </p>
            </RecommendationItem>
          );
        })}
      </ul>
    </>
  );
}
