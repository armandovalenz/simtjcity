// The guided tour of the signed-in project screen: the steps in order, the `data-tour` anchor each
// one points at, and its catalog keys. Pure data plus the pure step resolution used by the
// overlay, so the order and the "skip a missing anchor" rule are tested without the DOM.
import type { MessageKey } from '../i18n/i18n';

/** Values of the `data-tour` attribute. Shell elements only: no anchor lives in a Feature_Module. */
export type TourAnchor =
  | 'project-selector'
  | 'nav-overview'
  | 'nav-plan'
  | 'nav-simulate'
  | 'nav-compare'
  | 'nav-members'
  | 'spin'
  | 'account';

export type TourStepId =
  | 'welcome'
  | 'project'
  | 'overview'
  | 'plan'
  | 'simulate'
  | 'compare'
  | 'members'
  | 'spin'
  | 'account';

export interface TourStep {
  readonly id: TourStepId;
  /** `null`: a centred card with no spotlight. */
  readonly anchor: TourAnchor | null;
  readonly titleKey: MessageKey;
  readonly bodyKey: MessageKey;
  /** An example prompt shown under the body ("Try asking: ..."). */
  readonly exampleKey?: MessageKey;
  /** The featured step: accent card and a stronger spotlight ring. */
  readonly featured?: boolean;
}

export const TOUR_STEPS: readonly TourStep[] = [
  { id: 'welcome', anchor: null, titleKey: 'tour.welcomeTitle', bodyKey: 'tour.welcomeBody' },
  {
    id: 'project',
    anchor: 'project-selector',
    titleKey: 'tour.projectTitle',
    bodyKey: 'tour.projectBody',
  },
  {
    id: 'overview',
    anchor: 'nav-overview',
    titleKey: 'tour.overviewTitle',
    bodyKey: 'tour.overviewBody',
  },
  { id: 'plan', anchor: 'nav-plan', titleKey: 'tour.planTitle', bodyKey: 'tour.planBody' },
  {
    id: 'simulate',
    anchor: 'nav-simulate',
    titleKey: 'tour.simulateTitle',
    bodyKey: 'tour.simulateBody',
  },
  {
    id: 'compare',
    anchor: 'nav-compare',
    titleKey: 'tour.compareTitle',
    bodyKey: 'tour.compareBody',
  },
  {
    id: 'members',
    anchor: 'nav-members',
    titleKey: 'tour.membersTitle',
    bodyKey: 'tour.membersBody',
  },
  {
    id: 'spin',
    anchor: 'spin',
    titleKey: 'tour.spinTitle',
    bodyKey: 'tour.spinBody',
    exampleKey: 'tour.spinExample',
    featured: true,
  },
  { id: 'account', anchor: 'account', titleKey: 'tour.accountTitle', bodyKey: 'tour.accountBody' },
];

/** The CSS selector for an anchor. The values are fixed literals, so no escaping is needed. */
export function anchorSelector(anchor: TourAnchor): string {
  return `[data-tour="${anchor}"]`;
}

/** The steps that can be shown now: unanchored ones, and anchored ones whose anchor is present. */
export function availableSteps(
  steps: readonly TourStep[],
  hasAnchor: (anchor: TourAnchor) => boolean,
): TourStep[] {
  return steps.filter((step) => step.anchor === null || hasAnchor(step.anchor));
}

/**
 * The step to show after moving `direction` from `currentId`, re-checking anchors at the time of
 * the move (an anchor can mount or unmount while the tour is open). Going forward past the last
 * available step returns `null` (the tour is finished). Going back from the first available step
 * returns the current step.
 */
export function stepAfter(
  steps: readonly TourStep[],
  hasAnchor: (anchor: TourAnchor) => boolean,
  currentId: TourStepId,
  direction: 1 | -1,
): TourStep | null {
  const order = steps.findIndex((s) => s.id === currentId);
  for (let i = order + direction; i >= 0 && i < steps.length; i += direction) {
    const step = steps[i];
    if (step !== undefined && (step.anchor === null || hasAnchor(step.anchor))) return step;
  }
  if (direction === -1) return steps.find((s) => s.id === currentId) ?? null;
  return null;
}
