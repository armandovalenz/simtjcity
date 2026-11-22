// "To do" list (scenario-setup-ux R10): up to three items from `deriveTodoList`, each a button that
// opens the step that owns the item and focuses its field (`data-setup-field`).
import { useMemo, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { BODY_TEXT, LIST, PANEL_SUBHEADING } from '../styles';
import { buttonClass } from '../../../shared';
import { fieldTarget } from './focus-field';
import { useSetupFocus } from './focus/setup-focus';
import { setupInputsFromState } from './progress/setup-inputs';
import { deriveTodoList, todoEmptyKey, todoTarget } from './progress/todo-list';
export function TodoList(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const { progress, reveal } = useSetupFocus();
  const items = useMemo(
    () => (progress === null ? [] : deriveTodoList(progress, setupInputsFromState(state))),
    [progress, state],
  );
  if (progress === null) return null;
  return (
    <section aria-labelledby="ed-setup-todo-h" className="flex min-w-0 flex-col gap-2">
      <h4 className={PANEL_SUBHEADING} id="ed-setup-todo-h">
        {t('editor.setup.todo.heading')}
      </h4>
      {items.length === 0 ? (
        <p className={BODY_TEXT}>{t(todoEmptyKey('area'))}</p>
      ) : (
        <ul className={LIST}>
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={buttonClass()}
                onClick={() => {
                  reveal({ step: item.step, focus: fieldTarget(todoTarget(item)) });
                }}
              >
                {t(item.textKey, item.textParams)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
