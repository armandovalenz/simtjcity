// The Proposal_Card of Spín (Requirement 17): an AI-suggested scenario change inside the chat.
// It shows what changes, why, the assumptions (demand is synthetic) and the fixed "not simulated"
// notice, then offers Show on map, Accept and Reject. It shows no metric: the action has none.
// It never calls an API; it asks the editor's port through `onDecide` (17.28). State comes from the
// pure `proposalCardState`. No port means `NO_EDITOR`; the card then links to the editor at the
// card's scenario version, where the editor registers its port.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { useInRouterContext, Link } from 'react-router';
import { useT, type MessageKey } from '../i18n/i18n';
import { Button } from '../ui/Button';
import { editorScenarioVersionHref } from './editor-href';
import type { HelperBridge, HelperReviewAction } from './helper-bridge';
import {
  EMPTY_PROPOSAL_RECORD,
  proposalCardState,
  proposalControls,
  readAvailability,
  retryIntent,
  type ProposalCardAvailability,
  type ProposalCardState,
  type ProposalIntent,
  type ProposalRecord,
} from './use-helper-chat';

type Operation = HelperReviewAction['operations'][number];
type Change = NonNullable<HelperReviewAction['computedChange']>[number];
type Translate = ReturnType<typeof useT>;

const DIRECTION_KEY = {
  ONE_WAY_FORWARD: 'helper.proposal.dirForward',
  ONE_WAY_REVERSE: 'helper.proposal.dirReverse',
  TWO_WAY: 'helper.proposal.dirTwoWay',
} as const satisfies Record<string, MessageKey>;

/** "before" is shown only when it comes from a Computed_Change (17.16). */
function beforeOf(changes: readonly Change[], opId: string, field: Change['field']): number | null {
  const found = changes.find((c) => c.opId === opId && c.field === field);
  return found?.before ?? null;
}

/**
 * One plain-language line per operation. UI copy says road segment and intersection, never edge
 * and junction (glossary.md). Every number is an operation parameter or a Computed_Change value.
 */
export function describeOperation(op: Operation, changes: readonly Change[], t: Translate): string {
  switch (op.type) {
    case 'REVERSE_DIRECTION':
      return t('helper.proposal.opReverse', { id: op.edgeId });
    case 'SET_EDGE_DIRECTION':
      return t('helper.proposal.opDirection', {
        id: op.edgeId,
        direction: t(DIRECTION_KEY[op.direction]),
      });
    case 'SET_SIGNAL_PHASE': {
      const before = beforeOf(changes, op.opId, 'phaseDurationSeconds');
      const params = { id: op.junctionId, phase: op.phaseId, seconds: String(op.durationSeconds) };
      return before === null
        ? t('helper.proposal.opPhase', params)
        : t('helper.proposal.opPhaseFrom', { ...params, before: String(before) });
    }
    case 'UPSERT_TRANSIT_ROUTE': {
      const before = beforeOf(changes, op.opId, 'headwayMinutes');
      const params = {
        id: op.routeId,
        stops: String(op.stopIds.length),
        minutes: String(op.headwayMinutes),
      };
      return before === null
        ? t('helper.proposal.opUpsertRoute', params)
        : t('helper.proposal.opUpsertRouteFrom', { ...params, before: String(before) });
    }
    case 'REMOVE_TRANSIT_ROUTE':
      return t('helper.proposal.opRemoveRoute', { id: op.routeId });
    case 'ADD_TRAFFIC_SIGNAL':
      return t('helper.proposal.opAddSignal', { id: op.junctionId });
    case 'REMOVE_TRAFFIC_SIGNAL':
      return t('helper.proposal.opRemoveSignal', { id: op.junctionId });
  }
}

/** The signal cycle totals the editor computed, as lines of their own. */
export function describeCycleChanges(changes: readonly Change[], t: Translate): string[] {
  return changes
    .filter((c) => c.field === 'cycleSeconds')
    .map((c) =>
      c.before === null
        ? t('helper.proposal.cycleChangeNew', { after: String(c.after) })
        : t('helper.proposal.cycleChange', { before: String(c.before), after: String(c.after) }),
    );
}

const STATE_KEY: Readonly<Record<ProposalCardState, MessageKey>> = {
  PROPOSED: 'helper.proposal.stateProposed',
  STALE: 'helper.proposal.stateStale',
  NOT_ALLOWED: 'helper.proposal.stateNotAllowed',
  NO_EDITOR: 'helper.proposal.stateNoEditor',
  ACCEPTING: 'helper.proposal.stateAccepting',
  ACCEPTED: 'helper.proposal.stateAccepted',
  REJECTING: 'helper.proposal.stateRejecting',
  REJECTED: 'helper.proposal.stateRejected',
  FAILED: 'helper.proposal.stateFailed',
};

export interface SpinProposalCardProps {
  readonly action: HelperReviewAction;
  readonly bridge: HelperBridge | null;
  readonly record?: ProposalRecord | undefined;
  readonly onDecide: (action: HelperReviewAction, intent: ProposalIntent) => void;
  readonly onPreview: (action: HelperReviewAction) => void;
  /** The project of the chat. With it, a `NO_EDITOR` card links to the editor. */
  readonly projectId?: string | undefined;
}

function useAvailability(
  bridge: HelperBridge | null,
  action: HelperReviewAction,
): ProposalCardAvailability {
  return useSyncExternalStore(
    (listener) => bridge?.subscribeProposalPort(listener) ?? (() => undefined),
    () => readAvailability(bridge, action),
    () => 'NO_EDITOR',
  );
}

/** An in-app link: a router `Link` inside a router, a plain anchor outside one. */
function CardLink({
  href,
  children,
  label,
}: {
  readonly href: string;
  readonly children: string;
  /** The accessible name when it says more than the visible text; it starts with that text. */
  readonly label?: string;
}): ReactElement {
  const inRouter = useInRouterContext();
  const cls = 'font-semibold text-on-surface underline underline-offset-2';
  const named = label === undefined ? {} : { 'aria-label': label };
  return inRouter && href.startsWith('/') ? (
    <Link to={href} className={cls} {...named}>
      {children}
    </Link>
  ) : (
    <a href={href} className={cls} {...named}>
      {children}
    </a>
  );
}

function VersionLink({
  href,
  version,
}: {
  readonly href: string;
  readonly version: string;
}): ReactElement {
  const t = useT();
  return <CardLink href={href}>{t('helper.proposal.openVersion', { version })}</CardLink>;
}

/**
 * The way to the editor when none is open (`NO_EDITOR`): it opens the card's scenario at the
 * version the card was drafted on, where the editor's port can mark it ready. The conversation
 * stays in memory while the user moves inside the project.
 */
function OpenInEditorLink({
  projectId,
  action,
}: {
  readonly projectId: string;
  readonly action: HelperReviewAction;
}): ReactElement {
  const t = useT();
  const version = action.sourceScenarioVersionId;
  return (
    <CardLink
      href={editorScenarioVersionHref(projectId, action.scenarioId, version)}
      label={t('helper.proposal.openInEditorLabel', { version })}
    >
      {t('helper.proposal.openInEditor')}
    </CardLink>
  );
}

export function SpinProposalCard({
  action,
  bridge,
  record = EMPTY_PROPOSAL_RECORD,
  onDecide,
  onPreview,
  projectId,
}: SpinProposalCardProps): ReactElement {
  const t = useT();
  const titleId = useId();
  const availability = useAvailability(bridge, action);
  const state = proposalCardState(action, availability, record.pending, record.history);
  const controls = proposalControls(state, record.history);
  const statusRef = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  const previous = useRef(state);
  const [previewed, setPreviewed] = useState(false);
  const changes = action.computedChange ?? [];
  const cycles = describeCycleChanges(changes, t);
  const accepted = record.history.find((a) => a.outcome.kind === 'ACCEPTED')?.outcome;
  const failed = [...record.history].reverse().find((a) => a.outcome.kind === 'FAILED')?.outcome;

  // Focus follows the user's own action to the outcome text (17.47). A state change the editor
  // causes by itself (a new head version) is announced by the live region and does not move focus.
  useEffect(() => {
    if (previous.current !== state && acted.current) statusRef.current?.focus();
    if (previous.current !== state && state !== 'ACCEPTING' && state !== 'REJECTING') {
      acted.current = false;
    }
    previous.current = state;
  }, [state]);

  // Closing the panel or leaving the chat removes the preview (17.26).
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const proposalId = action.proposalId;
  useEffect(
    () => () => {
      try {
        bridgeRef.current?.proposalPort()?.clearPreview(proposalId);
      } catch {
        /* the preview belongs to the editor */
      }
    },
    [proposalId],
  );

  const decide = (intent: ProposalIntent): void => {
    acted.current = true;
    onDecide(action, intent);
  };
  const retry = retryIntent(record.history);

  // One or two sentences, kept apart so each is a catalog string on its own.
  let statusParts: string[];
  if (state === 'FAILED' && failed?.kind === 'FAILED') {
    statusParts = [
      t(STATE_KEY.FAILED, { reason: t(failed.messageKey) }),
      t(controls.retry ? 'helper.proposal.failedRetry' : 'helper.proposal.failedFinal'),
    ];
  } else if (state === 'ACCEPTED' && accepted?.kind === 'ACCEPTED') {
    statusParts = [t(STATE_KEY.ACCEPTED, { version: accepted.scenarioVersionId })];
  } else if (state === 'PROPOSED' && previewed) {
    statusParts = [t(STATE_KEY.PROPOSED), t('helper.proposal.previewShown')];
  } else {
    statusParts = [t(STATE_KEY[state])];
  }
  const noticeKey: MessageKey =
    state === 'ACCEPTED' ? 'helper.proposal.notSimulatedAccepted' : 'helper.proposal.notSimulated';
  const buttons = 'min-h-9 px-3';

  return (
    <section
      role="group"
      aria-labelledby={titleId}
      data-proposal-state={state}
      className="mt-3 rounded-xl border border-line-strong bg-surface px-3.5 py-3 text-sm leading-relaxed"
    >
      <p className="m-0 mb-2 flex flex-wrap items-center gap-2">
        <span id={titleId} className="text-sm font-semibold">
          {t('helper.proposal.title')}
        </span>
        <span className="rounded-full border border-primary px-2 py-px text-xs font-semibold text-primary">
          {t('helper.proposal.aiLabel')}
        </span>
      </p>
      <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.proposal.changesTitle')}</h4>
      <ul className="m-0 mb-2 list-disc pl-5">
        {action.operations.map((op) => (
          <li key={op.opId}>{describeOperation(op, changes, t)}</li>
        ))}
        {cycles.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.proposal.rationaleTitle')}</h4>
      <p className="m-0 mb-2">{action.rationale}</p>
      <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.proposal.assumptionsTitle')}</h4>
      <ul className="m-0 mb-2 list-disc pl-5">
        {action.assumptions.map((a, i) => (
          <li key={`${String(i)}-${a}`}>{a}</li>
        ))}
        <li>{t('helper.proposal.syntheticDemand')}</li>
      </ul>
      {(action.risks ?? []).length > 0 ? (
        <>
          <h4 className="m-0 mb-1 text-xs font-semibold">{t('helper.proposal.risksTitle')}</h4>
          <ul className="m-0 mb-2 list-disc pl-5">
            {(action.risks ?? []).map((r, i) => (
              <li key={`${String(i)}-${r}`}>{r}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="m-0 mb-2 font-semibold">{t(noticeKey)}</p>
      <div
        ref={statusRef}
        role="status"
        aria-live="polite"
        tabIndex={-1}
        className="mb-2 rounded-md bg-sunken px-2.5 py-1.5"
      >
        {statusParts.map((part, i) => (
          <span key={part}>
            {i > 0 ? ' ' : ''}
            {part}
          </span>
        ))}
        {state === 'ACCEPTED' && accepted?.kind === 'ACCEPTED' ? (
          <>
            {' '}
            <VersionLink href={accepted.href} version={accepted.scenarioVersionId} />
          </>
        ) : null}
        {state === 'NO_EDITOR' && projectId !== undefined ? (
          <>
            {' '}
            <OpenInEditorLink projectId={projectId} action={action} />
          </>
        ) : null}
      </div>
      {controls.visible ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {controls.retry && retry !== null ? (
            <>
              <Button
                variant="primary"
                className={buttons}
                onClick={() => {
                  decide(retry);
                }}
              >
                {t('helper.proposal.retry')}
              </Button>
              <Button
                className={buttons}
                disabled={!controls.reject}
                onClick={() => {
                  decide('REJECT');
                }}
              >
                {t('helper.proposal.reject')}
              </Button>
            </>
          ) : (
            <>
              <Button
                className={buttons}
                disabled={!controls.preview}
                onClick={() => {
                  setPreviewed(true);
                  onPreview(action);
                }}
              >
                {t('helper.proposal.preview')}
              </Button>
              <Button
                variant="primary"
                className={buttons}
                disabled={!controls.accept}
                onClick={() => {
                  decide('ACCEPT');
                }}
              >
                {t('helper.proposal.accept')}
              </Button>
              <Button
                className={buttons}
                disabled={!controls.reject}
                onClick={() => {
                  decide('REJECT');
                }}
              >
                {t('helper.proposal.reject')}
              </Button>
            </>
          )}
        </div>
      ) : null}
      <p className="m-0 text-xs text-muted">{t('helper.proposal.notSaved')}</p>
    </section>
  );
}
