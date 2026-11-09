// useAction (Requirement 17.23): success UI renders only from `result.ok === true`.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult, ClientError } from './types';

export type ActionState<T> =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'success'; data: T; httpStatus: number }
  | { status: 'error'; error: ClientError };

export interface UseAction<Args extends unknown[], T> {
  state: ActionState<T>;
  run: (...args: Args) => Promise<ApiResult<T>>;
  reset: () => void;
}

export function useAction<Args extends unknown[], T>(
  action: (...args: Args) => Promise<ApiResult<T>>,
): UseAction<Args, T> {
  const [state, setState] = useState<ActionState<T>>({ status: 'idle' });
  const mounted = useRef(true);
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (...args: Args): Promise<ApiResult<T>> => {
    setState({ status: 'pending' });
    const result = await latest.current(...args);
    if (mounted.current) {
      setState(
        result.ok
          ? { status: 'success', data: result.data, httpStatus: result.status }
          : { status: 'error', error: result.error },
      );
    }
    return result;
  }, []);

  const reset = useCallback(() => {
    setState({ status: 'idle' });
  }, []);

  return { state, run, reset };
}
