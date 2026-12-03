// The conversation of the Spín panel: user bubbles on the right (brand tint), assistant replies as
// full-width clean text with a small logo avatar, an "AI" pill and a one-line disclosure note on
// every reply. The log is the live region (`role="log"`); it follows new messages while the reader
// is at the bottom and otherwise shows a sticky "Jump to latest" button instead of moving the page.
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import type { ApiClient } from '../api/api-client';
import { useT } from '../i18n/i18n';
import { Icon } from '../icons/Icon';
import type { HelperBridge, HelperReviewAction } from './helper-bridge';
import { delegationRefOf } from './delegation-model';
import { citationDisplay } from './helper-citations';
import { Markdown } from './markdown';
import { SpinLogo } from './SpinLogo';
import { SpinDelegationCard } from './SpinDelegationCard';
import { SpinProposalCard } from './SpinProposalCard';
import {
  proposalKey,
  reviewActionOf,
  type HelperMessage,
  type ProposalIntent,
  type ProposalRecord,
} from './use-helper-chat';

/** Within this many pixels of the bottom counts as "at the bottom". */
const BOTTOM_SLACK_PX = 48;
const noop = (): void => undefined;

/** What the log needs to draw and drive Proposal_Cards. Without it, a card still renders, inert. */
export interface SpinProposalWiring {
  readonly bridge: HelperBridge | null;
  readonly proposals: ReadonlyMap<string, ProposalRecord>;
  readonly onDecide: (action: HelperReviewAction, intent: ProposalIntent) => void;
  readonly onPreview: (action: HelperReviewAction) => void;
  /** The project of the chat: a card with no editor open links to the editor in it. */
  readonly projectId?: string;
  /** Lets a Delegation card read its request. Without it the card is not drawn. */
  readonly delegation?: {
    readonly client: ApiClient;
    readonly projectId: string;
    /** Sends "create a scenario from this" for a stored recommendation as a chat message. */
    readonly onCreateScenario?: (recommendationId: string) => void;
    readonly busy?: boolean;
  };
}
function AssistantMessage({
  message,
  wiring,
  thinking,
}: {
  readonly message: HelperMessage;
  readonly wiring: SpinProposalWiring | undefined;
  /** This reply is still arriving. */
  readonly thinking: boolean;
}): ReactElement {
  const t = useT();
  const card = reviewActionOf(message.uiActions);
  const delegationRef = delegationRefOf({
    delegation: message.delegation,
    uiActions: message.uiActions,
  });
  const highlighted = (message.uiActions ?? []).reduce(
    (sum, action) =>
      action.type === 'highlightTransitRoutes' ? sum + action.routeIds.length : sum,
    0,
  );
  return (
    <li className="spin-msg-in flex gap-3" data-role="assistant">
      <SpinLogo
        size={24}
        framed={false}
        className="mt-0.5"
        state={thinking ? 'thinking' : 'idle'}
      />
      <div className="min-w-0 flex-1">
        <p className="m-0 mb-1 flex items-center gap-2 text-xs font-semibold">
          <span>{t('helper.assistantName')}</span>
          <span className="rounded-full border border-primary px-2 py-px text-xs font-semibold text-primary">
            {t('helper.aiLabel')}
          </span>
        </p>
        <div className="spin-prose">
          <Markdown text={message.text} />
        </div>
        {card === undefined ? null : (
          <SpinProposalCard
            action={card}
            bridge={wiring?.bridge ?? null}
            record={wiring?.proposals.get(proposalKey(card))}
            onDecide={wiring?.onDecide ?? noop}
            onPreview={wiring?.onPreview ?? noop}
            projectId={wiring?.projectId}
          />
        )}
        {delegationRef === undefined || wiring?.delegation === undefined ? null : (
          <SpinDelegationCard
            key={`${delegationRef.target}:${delegationRef.requestId}`}
            target={delegationRef.target}
            requestId={delegationRef.requestId}
            delegation={message.delegation}
            client={wiring.delegation.client}
            projectId={wiring.delegation.projectId}
            bridge={wiring.bridge}
            proposals={wiring.proposals}
            onDecide={wiring.onDecide}
            onPreview={wiring.onPreview}
            onCreateScenario={wiring.delegation.onCreateScenario}
            busy={wiring.delegation.busy}
          />
        )}
        {(message.citations ?? []).length > 0 ? (
          <div className="mt-2 text-xs">
            <p className="m-0 font-medium">{t('helper.citationsTitle')}</p>
            <ul className="m-0 list-disc pl-5">
              {(message.citations ?? []).map((c) => {
                const d = citationDisplay(c);
                return <li key={d.listKey}>{t(d.key, d.values)}</li>;
              })}
            </ul>
          </div>
        ) : null}
        {highlighted > 0 ? (
          <p className="m-0 mt-2 text-xs">
            {t('helper.highlightRequested', { count: String(highlighted) })}
          </p>
        ) : null}
        <p className="m-0 mt-2 text-xs text-muted">{t('helper.disclosureNote')}</p>
      </div>
    </li>
  );
}

function UserMessage({ message }: { readonly message: HelperMessage }): ReactElement {
  const t = useT();
  return (
    <li className="spin-msg-in flex justify-end pl-8" data-role="user">
      <div className="spin-prose max-w-[85%] rounded-2xl rounded-br-md bg-primary-container px-3.5 py-2 text-on-primary-container">
        <span className="sr-only">{t('helper.you')}</span>
        <p className="m-0 whitespace-pre-wrap break-words">{message.text}</p>
      </div>
    </li>
  );
}

export interface SpinLogHandle {
  /** Scrolls to the newest message and hides the jump button. */
  readonly scrollToLatest: () => void;
}

export interface SpinLogProps {
  readonly messages: readonly HelperMessage[];
  /** A reply is in flight; the log keeps following while the reader is at the bottom. */
  readonly pending: boolean;
  readonly proposals?: SpinProposalWiring;
}

export const SpinLog = forwardRef<SpinLogHandle, SpinLogProps>(function SpinLog(
  { messages, pending, proposals },
  ref,
): ReactElement {
  const t = useT();
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  const toBottom = useCallback((): void => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
    stick.current = true;
    setAway(false);
  }, []);
  useImperativeHandle(ref, () => ({ scrollToLatest: toBottom }), [toBottom]);

  const onScroll = (): void => {
    const log = logRef.current;
    if (log === null) return;
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight <= BOTTOM_SLACK_PX;
    stick.current = atBottom;
    setAway(!atBottom);
  };

  // New content: follow it when the reader is at the bottom or just sent a message; otherwise
  // leave the scroll position alone and surface the jump button.
  const last = messages.at(-1);
  useEffect(() => {
    const log = logRef.current;
    if (log === null) return;
    if (stick.current || last?.role === 'user') {
      toBottom();
    } else if (log.scrollHeight - log.scrollTop - log.clientHeight > BOTTOM_SLACK_PX) {
      setAway(true);
    }
  }, [messages, pending, last?.role, toBottom]);

  // Only a reply that is still arriving thinks; while the user waits on a new question the pending
  // row below the log carries the thinking state, not the previous, finished answer.
  const streamingId = pending && last?.role === 'assistant' ? last.id : undefined;
  return (
    <div className="relative flex min-h-32 flex-1 flex-col">
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={t('helper.conversation')}
        tabIndex={0}
        onScroll={onScroll}
        className="spin-log min-h-0 flex-1 overflow-auto px-4 py-4"
      >
        {messages.length === 0 ? (
          <p className="spin-prose m-0 text-muted">{t('helper.empty')}</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-5 p-0">
            {messages.map((m) =>
              m.role === 'assistant' ? (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  wiring={proposals}
                  thinking={m.id === streamingId}
                />
              ) : (
                <UserMessage key={m.id} message={m} />
              ),
            )}
          </ol>
        )}
      </div>
      {away ? (
        <button
          type="button"
          data-spin-jump=""
          onClick={() => {
            toBottom();
            logRef.current?.focus({ preventScroll: true });
          }}
          className="absolute bottom-3 left-1/2 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 text-sm font-medium text-on-surface shadow-overlay hover:bg-hover motion-safe:transition-colors"
        >
          <Icon name="arrow-down" size={16} />
          {t('helper.jumpToLatest')}
        </button>
      ) : null}
    </div>
  );
});
