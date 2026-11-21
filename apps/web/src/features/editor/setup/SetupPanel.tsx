// SetupPanel (scenario-setup-ux R1, R10, R11). One panel, six steps, one body open at a time. It
// shows the To do list first, then the steps as an ordered list of headers. The status of every
// step comes from `deriveSetupProgress`; nothing is stored here but which step the user opened.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { announce, useT, type MessageKey } from '../../../shared';
import { useEditorState } from '../session/store';
import { DEFAULT_BODIES } from './steps/default-bodies';
import { TechnicalDetails } from './TechnicalDetails';
import {
  deriveSetupProgress,
  type StepId,
  type StepStatus,
} from './progress/derive-setup-progress';
import { setupInputsFromState } from './progress/setup-inputs';
import { deriveTodoList, todoEmptyKey, todoTarget, type TodoItem } from './progress/todo-list';
import { SetupNavProvider } from './setup-nav';
import { SUMMARY_STYLE } from './styles';
export const SETUP_FIELD_ATTR = 'data-setup-field';
/**
 * Step transitions the session announces itself ("Places saved.", "Traffic is ready."). The panel
 * does not announce them again, so one event is spoken once (R10.5).
 */
export const SESSION_ANNOUNCED: ReadonlySet<string> = new Set(['places:done', 'build:done']);
const TITLE: Readonly<Record<StepId, MessageKey>> = {
  area: 'editor.setup.step.area.title',
  places: 'editor.setup.step.places.title',
  entrances: 'editor.setup.step.entrances.title',
  trips: 'editor.setup.step.trips.title',
  build: 'editor.setup.step.build.title',
  create: 'editor.setup.step.create.title',
};
const HELP: Readonly<Record<StepId, MessageKey>> = {
  area: 'editor.setup.help.area',
  places: 'editor.setup.help.places',
  entrances: 'editor.setup.help.entrances',
  trips: 'editor.setup.help.trips',
  build: 'editor.setup.help.build',
  create: 'editor.setup.help.create',
};
const STATUS: Readonly<Record<StepStatus, MessageKey>> = {
  todo: 'editor.setup.status.todo',
  ready: 'editor.setup.status.ready',
  done: 'editor.setup.status.done',
  blocked: 'editor.setup.status.blocked',
  stale: 'editor.setup.status.stale',
};
/** Bodies of the steps. Steps whose session slices do not exist yet render a labeled stub. */
export type StepBodies = Partial<Record<StepId, () => ReactNode>>;
export interface SetupPanelProps {
  readonly bodies?: StepBodies;
  readonly mode?: 'area' | 'edit';
}
/** The element a `data-setup-field` target names. The attribute may list several, space-separated. */
function fieldElement(field: string): HTMLElement | null {
  // Targets are fixed names or `name:zoneId`; a zone ID has no quote or backslash (contract ID).
  if (/["\\]/.test(field)) return null;
  return document.querySelector<HTMLElement>(`[${SETUP_FIELD_ATTR}~="${field}"]`);
}
export function SetupPanel(props: SetupPanelProps = {}): ReactElement {
  const t = useT();
  const state = useEditorState();
  const mode = props.mode ?? 'area';
  const bodies = { ...DEFAULT_BODIES, ...props.bodies };
  const inputs = useMemo(() => setupInputsFromState(state), [state]);
  const progress = useMemo(() => deriveSetupProgress(inputs), [inputs]);
  const todo = useMemo(() => deriveTodoList(progress, inputs), [progress, inputs]);
  // The user's own choice of step; until they choose, the panel follows the current step.
  const [chosen, setChosen] = useState<StepId | null>(null);
  // While the study area is still being chosen (no area opened yet), the Area step stays open even
  // after the network is READY, because "Open study area" lives there.
  const open = chosen ?? (state.mode === 'picker' ? 'area' : progress.current);
  const headings = useRef(new Map<StepId, HTMLElement | null>());
  const pendingFocus = useRef<{ step: StepId; field: string | null } | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const go = useCallback((step: StepId, field: string | null = null): void => {
    pendingFocus.current = { step, field };
    setChosen(step);
    setFocusTick((n) => n + 1);
  }, []);
  // Focus the heading of the step the user switched to, or the field a To do item names (R11.2).
  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === null || pending.step !== open) return;
    pendingFocus.current = null;
    if (pending.field !== null) {
      const el = fieldElement(pending.field);
      if (el !== null) {
        el.focus();
        return;
      }
    }
    headings.current.get(open)?.focus();
  }, [open, focusTick]);
  // A new load (another study area or scenario) starts over: the panel follows the current step.
  const loadToken = state.loadToken;
  useEffect(() => {
    setChosen(null);
  }, [loadToken]);
  // One polite announcement per status change or new To do item (R10.5). Not on first render.
  const previous = useRef<{ statuses: string; todo: readonly string[] } | null>(null);
  useEffect(() => {
    const statuses = progress.steps.map((s) => `${s.id}:${s.status}`).join(',');
    const ids = todo.map((i) => i.id);
    const before = previous.current;
    previous.current = { statuses, todo: ids };
    if (before === null) return;
    const changed = progress.steps.find(
      (s) => !before.statuses.split(',').includes(`${s.id}:${s.status}`),
    );
    if (changed !== undefined) {
      if (SESSION_ANNOUNCED.has(`${changed.id}:${changed.status}`)) return;
      announce(
        t('editor.setup.step.label', {
          number: String(progress.steps.indexOf(changed) + 1),
          title: t(TITLE[changed.id]),
          status: t(STATUS[changed.status]),
          summary: t(changed.summaryKey, stringParams(changed.summaryParams)),
        }),
      );
      return;
    }
    const added = todo.find((i) => !before.todo.includes(i.id));
    if (added !== undefined) announce(t(added.textKey, added.textParams));
  }, [progress, todo, t]);
  const headingId = 'ed-setup-heading';
  return (
    <SetupNavProvider value={go}>
      <section
        aria-labelledby={headingId}
        onFocusCapture={(event) => {
          // Once the user works inside a step, the panel stays on it. It never jumps away while a
          // control is in use (a second entrance road, say); "Continue" moves on when they choose.
          const body = event.target.closest('[id^="ed-setup-body-"]');
          if (body !== null) setChosen(body.id.replace('ed-setup-body-', '') as StepId);
        }}
      >
        <h3 id={headingId}>{t('editor.setup.region.setup')}</h3>
        <TodoList
          items={todo}
          mode={mode}
          onGo={(item) => {
            go(item.step, todoTarget(item));
          }}
        />
        <ol aria-label={t('editor.setup.region.steps')} style={{ listStyle: 'none', padding: 0 }}>
          {progress.steps.map((step, index) => {
            const isOpen = step.id === open;
            const bodyId = `ed-setup-body-${step.id}`;
            const status = t(STATUS[step.status]);
            return (
              <li key={step.id} data-status={step.status}>
                <h4
                  ref={(el) => {
                    headings.current.set(step.id, el);
                  }}
                  tabIndex={-1}
                  id={`ed-setup-step-${step.id}`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={bodyId}
                    aria-current={step.id === progress.current ? 'step' : undefined}
                    onClick={() => {
                      go(step.id, null);
                    }}
                  >
                    {t('editor.setup.step.header', {
                      number: String(index + 1),
                      title: t(TITLE[step.id]),
                    })}
                    <span>{t('editor.setup.step.statusNote', { status })}</span>
                  </button>
                  <br />
                  <small>{t(step.summaryKey, stringParams(step.summaryParams))}</small>
                </h4>
                {isOpen ? (
                  <div id={bodyId} role="region" aria-labelledby={`ed-setup-step-${step.id}`}>
                    {step.reasonKey === undefined ? null : (
                      <p role="status">
                        {t(step.reasonKey)}
                        {step.blockedBy === undefined ? null : (
                          <>
                            {' '}
                            <button
                              type="button"
                              onClick={() => {
                                if (step.blockedBy !== undefined) go(step.blockedBy, null);
                              }}
                            >
                              {t('editor.setup.todo.goTo', { step: t(TITLE[step.blockedBy]) })}
                            </button>
                          </>
                        )}
                      </p>
                    )}
                    {step.status === 'blocked' ? null : (bodies[step.id]?.() ?? <StubBody />)}
                    {step.status === 'done' && index < progress.steps.length - 1 ? (
                      <p>
                        <button
                          type="button"
                          onClick={() => {
                            const next = progress.steps[index + 1];
                            if (next !== undefined) go(next.id, null);
                          }}
                        >
                          {t('editor.setup.step.continue', {
                            step: t(TITLE[(progress.steps[index + 1] as { id: StepId }).id]),
                          })}
                        </button>
                      </p>
                    ) : null}
                    <details>
                      <summary style={SUMMARY_STYLE}>{t('editor.setup.help.summary')}</summary>
                      <p>{t(HELP[step.id])}</p>
                    </details>
                    <TechnicalDetails />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>
    </SetupNavProvider>
  );
}
function stringParams(p: Readonly<Record<string, string | number>>): Record<string, string> {
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]));
}
function StubBody(): ReactElement {
  const t = useT();
  return <p>{t('editor.setup.stub.notBuilt')}</p>;
}
function TodoList(props: {
  items: readonly TodoItem[];
  mode: 'area' | 'edit';
  onGo: (item: TodoItem) => void;
}): ReactElement {
  const t = useT();
  return (
    <div role="group" aria-label={t('editor.setup.region.todo')}>
      <h4>{t('editor.setup.region.todo')}</h4>
      {props.items.length === 0 ? (
        <p>{t(todoEmptyKey(props.mode))}</p>
      ) : (
        <ul>
          {props.items.map((item) => (
            <li key={item.id}>
              {t(item.textKey, item.textParams)}{' '}
              <button
                type="button"
                onClick={() => {
                  props.onGo(item);
                }}
              >
                {t('editor.setup.todo.go')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
