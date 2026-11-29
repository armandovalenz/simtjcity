// The editor's Helper_Proposal_Port (Requirement 17.25 to 17.43, task 19.1). The only editor file
// that registers it. The shell's Proposal_Card calls `accept`, `reject`, `preview` and
// `clearPreview` here and never calls an API itself.
//
// - `preview` and `clearPreview` go through the reducer's preview (the panel's preview function).
// - `accept` asks for confirmation when there are unsaved changes, calls the existing
//   Approval_Endpoint with `{ expectedHeadVersionId }`, and hands the 201 to the reducer, which
//   adopts it like the panel's approval does.
// - `reject` calls the reject endpoint and changes nothing else.
// Neither call throws: every failure is an outcome.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  ConfirmDialog,
  newCorrelationId,
  useApiClient,
  useHelperProposalPort,
  useT,
  type HelperProposalAvailability,
  type HelperProposalOutcome,
  type HelperProposalPort,
  type HelperReviewAction,
} from '../../../shared';
import { proposalsApprove, proposalsReject } from '../endpoints';
import { hasUnsavedChanges } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import {
  editorVersionHref,
  helperAvailability,
  helperIdempotencyKey,
  outcomeForError,
  UNEXPECTED_FAILURE,
} from './proposal-port-logic';

const NOT_ALLOWED_OUTCOME: HelperProposalOutcome = {
  kind: 'FAILED',
  code: 'FORBIDDEN',
  retryable: false,
  messageKey: 'errors.FORBIDDEN',
};

/** Renders the unsaved-changes confirmation and registers the port. Mount once in the editor. */
export function EditorHelperProposalPort(): ReactElement | null {
  const t = useT();
  const api = useApiClient();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const canApprove = availability['proposal.approve'];
  const [asking, setAsking] = useState(false);
  const resolver = useRef<((confirmed: boolean) => void) | null>(null);

  // The port reads the latest render through refs, so its identity never changes.
  const latest = useRef({ state, canApprove, api, dispatch });
  latest.current = { state, canApprove, api, dispatch };
  const listeners = useRef(new Set<() => void>());

  const confirmDiscard = useCallback(
    (): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        // A second question replaces the first one, which counts as a decline.
        resolver.current?.(false);
        resolver.current = resolve;
        setAsking(true);
      }),
    [],
  );

  const port = useMemo<HelperProposalPort>(() => {
    const availabilityOf = (card: HelperReviewAction): HelperProposalAvailability =>
      helperAvailability(latest.current.state, latest.current.canApprove, card);

    const accept = async (card: HelperReviewAction): Promise<HelperProposalOutcome> => {
      const before = availabilityOf(card);
      if (before === 'NOT_ALLOWED') return NOT_ALLOWED_OUTCOME;
      if (before === 'STALE') return { kind: 'STALE' };
      if (hasUnsavedChanges(latest.current.state)) {
        const confirmed = await confirmDiscard();
        if (!confirmed) return { kind: 'CANCELLED' };
        // The head or the role may have moved while the dialog was open.
        const after = availabilityOf(card);
        if (after === 'NOT_ALLOWED') return NOT_ALLOWED_OUTCOME;
        if (after === 'STALE') return { kind: 'STALE' };
      }
      const { state: current, api: client } = latest.current;
      const expectedHeadVersionId = current.version?.headAtLoad ?? card.sourceScenarioVersionId;
      const result = await client.send(proposalsApprove, {
        params: {
          projectId: current.projectId,
          proposalId: card.proposalId,
          candidateId: card.candidateId,
        },
        body: { expectedHeadVersionId },
        idempotencyKey: helperIdempotencyKey('accept', card, expectedHeadVersionId),
        correlationId: newCorrelationId(),
      });
      if (!result.ok) {
        const outcome = outcomeForError(
          result.error.envelope.code,
          result.error.envelope.retryable,
        );
        // The head moved: load it without applying the candidate (17.40).
        if (outcome.kind === 'STALE')
          latest.current.dispatch({ type: 'helperHeadReloadRequested' });
        return outcome;
      }
      latest.current.dispatch({
        type: 'helperApproved',
        card,
        saved: result.data,
        correlationId: result.correlationId,
      });
      return {
        kind: 'ACCEPTED',
        scenarioVersionId: result.data.versionId,
        href: editorVersionHref(
          current.projectId,
          result.data.scenarioId,
          result.data.versionId,
          current.route.areaId,
        ),
      };
    };

    const reject = async (card: HelperReviewAction): Promise<HelperProposalOutcome> => {
      if (!latest.current.canApprove) return NOT_ALLOWED_OUTCOME;
      const { state: current, api: client } = latest.current;
      const result = await client.send(proposalsReject, {
        params: {
          projectId: current.projectId,
          proposalId: card.proposalId,
          candidateId: card.candidateId,
        },
        body: {},
        idempotencyKey: helperIdempotencyKey('reject', card),
        correlationId: newCorrelationId(),
      });
      if (!result.ok)
        return outcomeForError(result.error.envelope.code, result.error.envelope.retryable);
      latest.current.dispatch({ type: 'helperPreviewClosed', proposalId: card.proposalId });
      return { kind: 'REJECTED' };
    };

    // A thrown error or a rejected request is a retryable failure, never an exception.
    const guard =
      (run: (card: HelperReviewAction) => Promise<HelperProposalOutcome>) =>
      async (card: HelperReviewAction): Promise<HelperProposalOutcome> => {
        try {
          return await run(card);
        } catch {
          return UNEXPECTED_FAILURE;
        }
      };

    return {
      availability: availabilityOf,
      preview(card) {
        if (availabilityOf(card) === 'READY') {
          latest.current.dispatch({ type: 'helperPreviewOpened', card });
        }
      },
      clearPreview(proposalId) {
        latest.current.dispatch({ type: 'helperPreviewClosed', proposalId });
      },
      accept: guard(accept),
      reject: guard(reject),
      subscribe(listener) {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    };
  }, [confirmDiscard]);

  useHelperProposalPort(port);

  // Availability can change with the head, the scenario, the network revision or the role.
  const version = state.version;
  const availabilityKey = [
    state.mode,
    state.load.kind,
    version?.scenario.scenarioId ?? '',
    version?.headAtLoad ?? '',
    state.area?.context.networkRevisionId ?? '',
    canApprove ? '1' : '0',
  ].join('|');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    for (const listener of [...listeners.current]) listener();
  }, [availabilityKey]);

  // Unmounting while the question is open counts as a decline.
  useEffect(
    () => () => {
      resolver.current?.(false);
      resolver.current = null;
    },
    [],
  );
  const resolveAsk = (confirmed: boolean): void => {
    resolver.current?.(confirmed);
    resolver.current = null;
    setAsking(false);
  };

  return (
    <ConfirmDialog
      open={asking}
      title={t('editor.proposal.approveTitle')}
      body={t('editor.proposal.discardsUnsaved')}
      confirmLabel={t('editor.proposal.approveConfirm')}
      cancelLabel={t('editor.proposal.approveCancel')}
      onConfirm={() => {
        resolveAsk(true);
      }}
      onCancel={() => {
        resolveAsk(false);
      }}
    />
  );
}
