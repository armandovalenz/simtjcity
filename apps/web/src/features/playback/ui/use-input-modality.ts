// Whether the last user input was the keyboard or a pointer. The selection card moves focus into
// itself only after a keyboard-triggered selection (27.11): a click on the map must not steal focus
// from where the pointer user is looking. The listeners live only while the hook's component does.
import { useEffect, useRef, type RefObject } from 'react';

export type InputModality = 'keyboard' | 'pointer';

export function useInputModality(): RefObject<InputModality> {
  const modality = useRef<InputModality>('pointer');
  useEffect(() => {
    const onKey = (): void => {
      modality.current = 'keyboard';
    };
    const onPointer = (): void => {
      modality.current = 'pointer';
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('mousedown', onPointer, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('mousedown', onPointer, true);
    };
  }, []);
  return modality;
}
