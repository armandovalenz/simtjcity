// One GET into component state. The request is dropped when the component unmounts or `key`
// changes, so a stale response never replaces a newer one.
import { useEffect, useState } from 'react';
import type { ApiResult, ClientError } from '../../../shared';

export type LoadState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ok'; readonly data: T }
  | { readonly status: 'error'; readonly error: ClientError };

export function useLoad<T>(
  key: string,
  load: () => Promise<ApiResult<T>>,
  enabled = true,
): LoadState<T> {
  const [state, setState] = useState<{ key: string; value: LoadState<T> } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void load().then((result) => {
      if (!live) return;
      setState({
        key,
        value: result.ok
          ? { status: 'ok', data: result.data }
          : { status: 'error', error: result.error },
      });
    });
    return () => {
      live = false;
    };
    // `load` is rebuilt on every render; `key` is the identity of the request.
  }, [key, enabled]);
  return state !== null && state.key === key ? state.value : { status: 'loading' };
}
