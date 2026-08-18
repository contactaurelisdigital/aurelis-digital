import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';

/** Generic GET-and-refetch hook used by every list/detail page. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<T>(path);
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  return { data, error, loading, reload, setData };
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * Fires `onEvent` whenever a live notification arrives over the SSE stream
 * (see Shell.tsx). Pages use this to refresh their own data in real time —
 * e.g. a new website lead appearing on the CEO dashboard without a reload.
 */
export function useLiveNotifications(onEvent: () => void) {
  useEffect(() => {
    const handler = () => onEvent();
    window.addEventListener('aurelis:notification', handler);
    return () => window.removeEventListener('aurelis:notification', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
