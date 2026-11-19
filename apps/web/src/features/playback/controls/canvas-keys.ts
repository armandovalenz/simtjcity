// Keyboard on the map canvas container (10.2, 18.7): the same mapped keys as the controls container,
// so Space, the arrows, `[`, `]` and `L` work while focus is on the map. Only mapped keys call
// `preventDefault`; a chord with Ctrl, Alt or Meta is left alone (`keyToAction` returns null).
import { runKeyAction, type ActionClock, type ActionText } from './actions';
import { keyToAction } from './keymap';

export function bindCanvasKeys(
  container: Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>,
  clock: ActionClock,
  text: ActionText,
): () => void {
  const onKeyDown = (e: KeyboardEvent): void => {
    const action = keyToAction(e);
    if (action === null) return;
    e.preventDefault();
    runKeyAction(clock, action, text);
  };
  container.addEventListener('keydown', onKeyDown);
  return () => {
    container.removeEventListener('keydown', onKeyDown);
  };
}
