import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";

/**
 * Loads data when the component mounts and whenever `deps` change. `data` is undefined
 * until the first answer. A failure sets `error` and keeps the last data; a success
 * clears the error. `setError` is the same error, for the page's own actions.
 */
export function useLoad<T>(fetcher: () => Promise<T>, deps: DependencyList) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(
    (): Promise<void> =>
      fetcherRef
        .current()
        .then((value) => {
          setData(value);
          setError(null);
        })
        .catch((loadError: Error) => setError(loadError.message))
        .finally(() => setLoading(false)),
    deps,
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, setData, error, setError, loading, reload };
}
