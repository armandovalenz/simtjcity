// Setup_Panel (scenario-setup-ux R1, R3, R10, R11): Area_Mode's six steps in one place. The existing
// "Area preparation" card (default demand and the one-click base scenario) stays on top and mounted,
// so the quick path is the first thing a user who only wants a base scenario sees. Below it, six
// steps with one body open at a time: the step the user opened, else the current one. Each header
// says its status in words; the current step carries `aria-current="step"`. The step bodies are thin
// views over the existing components, events and permissions (Control_Permission_Map).
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { DefaultDemandPanel } from '../demand/DefaultDemandPanel';
import { useEditorT, type EditorMessageKey } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { BODY_TEXT, MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';
import { focusTarget, stepHeadId } from './focus-field';
import { useSetupFocus } from './focus/setup-focus';
import { STEP_IDS, type StepId, type StepView } from './progress/derive-setup-progress';
import { AreaStep } from './steps/AreaStep';
import { BuildStep } from './steps/BuildStep';
import { CreateStep } from './steps/CreateStep';
import { EntrancesStep } from './steps/EntrancesStep';
import { PlacesStep } from './steps/PlacesStep';
import { TripsStep } from './steps/TripsStep';
import { TodoList } from './TodoList';
const BODIES: Readonly<Record<StepId, () => ReactElement>> = {
  area: AreaStep,
  places: PlacesStep,
  entrances: EntrancesStep,
  trips: TripsStep,
  build: BuildStep,
  create: CreateStep,
};
const STEP_TITLE = {
  area: 'editor.setup.step.area',
  places: 'editor.setup.step.places',
  entrances: 'editor.setup.step.entrances',
  trips: 'editor.setup.step.trips',
  build: 'editor.setup.step.build',
  create: 'editor.setup.step.create',
} as const satisfies Record<StepId, EditorMessageKey>;
const STATUS_KEY = {
  todo: 'editor.setup.status.todo',
  ready: 'editor.setup.status.ready',
  done: 'editor.setup.status.done',
  blocked: 'editor.setup.status.blocked',
  stale: 'editor.setup.status.stale',
} as const satisfies Record<StepView['status'], EditorMessageKey>;
function StepItem(props: {
  readonly view: StepView;
  readonly index: number;
  readonly open: boolean;
  readonly current: boolean;
  readonly next: StepId | null;
}): ReactElement {
  const t = useEditorT();
  const { setOpenStep, reveal, userOpenStep } = useSetupFocus();
  const { view } = props;
  const Body = BODIES[view.id];
  const bodyId = `ed-setup-body-${view.id}`;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border border-line bg-sunken p-3">
      <h4 className="m-0 text-base">
        <button
          type="button"
          id={stepHeadId(view.id)}
          className="flex w-full min-w-0 flex-col items-start gap-0.5 text-left"
          aria-expanded={props.open}
          aria-controls={bodyId}
          aria-current={props.current ? 'step' : undefined}
          onClick={() => {
            setOpenStep(props.open ? null : view.id);
          }}
        >
          <span className="font-headline font-semibold text-on-surface">
            {t('editor.setup.stepTitle', {
              n: String(props.index + 1),
              title: t(STEP_TITLE[view.id]),
            })}
          </span>
          <span className="text-sm font-normal text-on-surface">
            {t('editor.common.labelValue', {
              label: t(STATUS_KEY[view.status]),
              value: t(view.summaryKey, stringParams(view.summaryParams)),
            })}
          </span>
        </button>
      </h4>
      {props.open ? (
        <div
          id={bodyId}
          className="flex min-w-0 flex-col gap-3"
          // Working inside a body pins it, so finishing the step does not swap the body away from
          // under the keyboard focus. The next step opens from "Continue" or the To do list.
          onFocusCapture={() => {
            if (userOpenStep === null) setOpenStep(view.id);
          }}
        >
          {view.status === 'blocked' && view.reasonKey !== undefined ? (
            <div className="flex flex-col gap-2">
              <p role="note" className={BODY_TEXT}>
                {t(view.reasonKey)}
              </p>
              {view.blockedBy === undefined ? null : (
                <button
                  type="button"
                  className={buttonClass()}
                  onClick={() => {
                    if (view.blockedBy !== undefined) {
                      reveal({ step: view.blockedBy, focus: `id:${stepHeadId(view.blockedBy)}` });
                    }
                  }}
                >
                  {t('editor.setup.goTo', { step: t(STEP_TITLE[view.blockedBy]) })}
                </button>
              )}
            </div>
          ) : null}
          {view.status === 'stale' && view.reasonKey !== undefined ? (
            <p role="note" className={BODY_TEXT}>
              {t(view.reasonKey)}
            </p>
          ) : null}
          {view.status === 'blocked' ? null : <Body />}
          {view.status === 'done' && props.next !== null ? (
            <div>
              <button
                type="button"
                className={buttonClass('primary')}
                onClick={() => {
                  if (props.next !== null) {
                    reveal({ step: props.next, focus: `id:${stepHeadId(props.next)}` });
                  }
                }}
              >
                {t('editor.setup.continue', { step: t(STEP_TITLE[props.next]) })}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
function stringParams(p: Readonly<Record<string, string | number>>): Record<string, string> {
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]));
}
export function SetupPanel(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const focus = useSetupFocus();
  const { progress, openStep, pendingFocus, clearPendingFocus } = focus;
  const [announcement, setAnnouncement] = useState('');
  const previous = useRef<ReadonlyMap<StepId, StepView['status']> | null>(null);
  // Focus a field once the step that owns it has rendered; a target that is not there yet waits.
  useEffect(() => {
    if (pendingFocus !== null && focusTarget(pendingFocus)) clearPendingFocus();
  });
  // One live announcement per step that becomes done or needs a rebuild; never on first render.
  const settled =
    state.zones.kind !== 'loading' &&
    state.zones.kind !== 'notLoaded' &&
    state.demand.draft !== null;
  useEffect(() => {
    if (progress === null) return;
    // While the zones and the draft are still being read, steps change status by themselves: that is
    // loading, not the user's progress, so it is neither announced nor taken as the baseline.
    if (!settled) {
      previous.current = null;
      return;
    }
    const now = new Map(progress.steps.map((s) => [s.id, s.status] as const));
    const before = previous.current;
    previous.current = now;
    if (before === null) return;
    for (const s of progress.steps) {
      const was = before.get(s.id);
      if (was === s.status) continue;
      if (s.status === 'done') {
        setAnnouncement(t('editor.setup.announce.done', { step: t(STEP_TITLE[s.id]) }));
        return;
      }
      if (s.status === 'stale') {
        setAnnouncement(t('editor.setup.announce.stale', { step: t(STEP_TITLE[s.id]) }));
        return;
      }
    }
  }, [progress, settled, t]);
  if (state.mode !== 'area' || state.load.kind !== 'ready' || progress === null) return null;
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-setup-h">
      <h3 className={PANEL_HEADING} id="ed-setup-h">
        {t('editor.setup.heading')}
      </h3>
      <p className={BODY_TEXT}>{t('editor.setup.lead')}</p>
      <DefaultDemandPanel />
      <p className={MUTED_TEXT}>{t('editor.setup.quick')}</p>
      <TodoList />
      <ol
        className="m-0 flex list-none flex-col gap-2 p-0"
        aria-label={t('editor.setup.stepsLabel')}
      >
        {progress.steps.map((view, i) => (
          <StepItem
            key={view.id}
            view={view}
            index={i}
            open={openStep === view.id}
            current={progress.current === view.id}
            next={STEP_IDS[i + 1] ?? null}
          />
        ))}
      </ol>
      <p role="status" className="sr-only" data-testid="setup-live">
        {announcement}
      </p>
    </section>
  );
}
