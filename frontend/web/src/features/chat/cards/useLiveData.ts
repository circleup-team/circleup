import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Data that cards of a chat share: loaded once {@code enabled}, and again on {@code refresh}. Refreshes
 * that come in while one is loading become a single one after it, so the last answer is never older than
 * the last change. What was loaded stays when a refresh fails: a card must not break the chat.
 *
 * @param load keep it the same between renders (useCallback); a new one loads again
 */
export function useLiveData<T>(load: () => Promise<T>, enabled: boolean): { data: T | null; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const refreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let loading = false;
    let again = false;
    const run = async () => {
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      do {
        again = false;
        try {
          const loaded = await load();
          if (current) setData(loaded);
        } catch {
          // The cards keep what they show.
        }
      } while (again && current);
      loading = false;
    };
    refreshRef.current = () => void run();
    void run();
    return () => {
      current = false;
      refreshRef.current = () => undefined;
    };
  }, [load, enabled]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { data, refresh };
}
