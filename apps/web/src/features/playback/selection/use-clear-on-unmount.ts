// Leaving the replay (or switching its view away) clears the selection, the index and the focus, so
// nothing the user selected outlives the page and the Helper registration drops with it.
import { useEffect } from 'react';
import type { SelectionController } from './selection-controller';

export function useClearSelectionOnUnmount(selection: SelectionController): void {
  useEffect(
    () => () => {
      selection.clear();
      selection.setIndex(null);
      selection.setFocus(null);
    },
    [selection],
  );
}
