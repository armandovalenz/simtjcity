// Cursor-paged list state shared by the Project_Picker, Members_Page and Users_Page. Items are kept
// in server order; a failed request never changes the items already shown (18.21, 19.21).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult, ClientError } from '../shared/api/types';

export interface Page<Item> {
  readonly items: readonly Item[];
  readonly nextCursor: string | null;
}

export type PagedState<Item> =
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      readonly items: readonly Item[];
      readonly nextCursor: string | null;
      /** A "Load more" request is in flight. */
      readonly loadingMore: boolean;
      /** The last "Load more" or reload failed; the items above are unchanged. */
      readonly error: ClientError | null;
    }
  | { readonly status: 'error'; readonly error: ClientError };

export interface PagedList<Item> {
  readonly state: PagedState<Item>;
  loadMore: () => void;
  /** Starts again from the first page. */
  reload: () => void;
  /** Local edits (row replaced or removed) after a successful write. */
  update: (fn: (items: readonly Item[]) => readonly Item[]) => void;
}

/**
 * `load` fetches one page for a cursor (`null` for the first). Pass a stable function: a new
 * identity restarts the list from the first page.
 */
export function usePagedList<Item>(
  load: (cursor: string | null) => Promise<ApiResult<Page<Item>>>,
  onPage?: (items: readonly Item[]) => void,
): PagedList<Item> {
  const [state, setState] = useState<PagedState<Item>>({ status: 'loading' });
  const [generation, setGeneration] = useState(0);
  const latestGeneration = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  useEffect(() => {
    latestGeneration.current += 1;
    const mine = latestGeneration.current;
    setState((prev) =>
      prev.status === 'ready' ? { ...prev, error: null } : { status: 'loading' },
    );
    void load(null).then((result) => {
      if (mine !== latestGeneration.current) return;
      if (result.ok) {
        onPageRef.current?.(result.data.items);
        setState({
          status: 'ready',
          items: result.data.items,
          nextCursor: result.data.nextCursor,
          loadingMore: false,
          error: null,
        });
      } else {
        setState((prev) =>
          prev.status === 'ready'
            ? { ...prev, error: result.error }
            : { status: 'error', error: result.error },
        );
      }
    });
    return () => {
      latestGeneration.current += 1;
    };
  }, [load, generation]);

  const loadMore = useCallback((): void => {
    const current = stateRef.current;
    if (current.status !== 'ready' || current.nextCursor === null || current.loadingMore) return;
    const cursor = current.nextCursor;
    const mine = latestGeneration.current;
    setState({ ...current, loadingMore: true, error: null });
    void load(cursor).then((result) => {
      if (mine !== latestGeneration.current) return;
      setState((prev) => {
        if (prev.status !== 'ready') return prev;
        if (!result.ok) return { ...prev, loadingMore: false, error: result.error };
        return {
          ...prev,
          items: [...prev.items, ...result.data.items],
          nextCursor: result.data.nextCursor,
          loadingMore: false,
          error: null,
        };
      });
      if (result.ok) onPageRef.current?.(result.data.items);
    });
  }, [load]);

  const reload = useCallback((): void => {
    setGeneration((g) => g + 1);
  }, []);

  const update = useCallback((fn: (items: readonly Item[]) => readonly Item[]): void => {
    setState((prev) => (prev.status === 'ready' ? { ...prev, items: fn(prev.items) } : prev));
  }, []);

  return { state, loadMore, reload, update };
}
