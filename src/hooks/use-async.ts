import * as React from 'react';
import { toApiError, type ApiError } from '@/lib/apiError';

interface AsyncState<T> {
  data: T | undefined;
  loading: boolean;
  error: ApiError | undefined;
}

interface AsyncResult<T> extends AsyncState<T> {
  /** Re-runs the loader. Safe to call from event handlers. */
  reload: () => Promise<void>;
  /** Replaces the cached value without a request (e.g. after a local save). */
  setData: React.Dispatch<React.SetStateAction<T | undefined>>;
}

/**
 * Runs `loader` on mount and whenever `deps` change, with the usual
 * loading/error bookkeeping and a guard against a stale response overwriting a
 * newer one. Pass `enabled: false` to hold off until prerequisites are ready
 * (a chosen study, say) without having to branch at the call site.
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  deps: React.DependencyList,
  { enabled = true }: { enabled?: boolean } = {},
): AsyncResult<T> {
  const [state, setState] = React.useState<AsyncState<T>>({ data: undefined, loading: enabled, error: undefined });

  // Bumped on every run; a response whose token is stale is discarded.
  const runToken = React.useRef(0);
  const loaderRef = React.useRef(loader);
  loaderRef.current = loader;

  const run = React.useCallback(async () => {
    const token = ++runToken.current;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    try {
      const data = await loaderRef.current();
      if (token === runToken.current) setState({ data, loading: false, error: undefined });
    } catch (err) {
      if (token === runToken.current) setState({ data: undefined, loading: false, error: toApiError(err) });
    }
  }, []);

  React.useEffect(() => {
    if (!enabled) {
      runToken.current += 1; // cancel anything in flight
      setState({ data: undefined, loading: false, error: undefined });
      return;
    }
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, run, ...deps]);

  const setData = React.useCallback<React.Dispatch<React.SetStateAction<T | undefined>>>((value) => {
    setState((s) => ({ ...s, data: typeof value === 'function' ? (value as (p: T | undefined) => T | undefined)(s.data) : value }));
  }, []);

  return { ...state, reload: run, setData };
}

/**
 * Tracks one in-flight mutation so screens can disable actions and show a
 * blocker. `run` resolves to the result, or rejects with the original error so
 * callers can branch on a structured code.
 */
export function useMutation() {
  const [busy, setBusy] = React.useState(false);
  const [label, setLabel] = React.useState<string | undefined>();

  const run = React.useCallback(async <R,>(fn: () => Promise<R>, busyLabel?: string): Promise<R> => {
    setBusy(true);
    setLabel(busyLabel);
    try {
      return await fn();
    } finally {
      setBusy(false);
      setLabel(undefined);
    }
  }, []);

  return { busy, label, run };
}
