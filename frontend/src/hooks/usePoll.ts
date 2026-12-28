import { useEffect, useRef, useState } from "react";

/** Calls `fetcher` while mounted, `intervalMs` after each answer, so slow calls never
 * overlap. Failures are skipped: the data is best-effort and the page works without it.
 * It pauses while the browser tab is hidden, so a forgotten tab costs the host nothing,
 * and polls again as soon as the tab shows. */
export function usePoll<T>(fetcher: () => Promise<T>, intervalMs: number): T | null {
  const [value, setValue] = useState<T | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    let inFlight = false;
    const poll = (): void => {
      window.clearTimeout(timer);
      if (document.hidden || inFlight) return;
      inFlight = true;
      fetcherRef
        .current()
        .then((next) => {
          if (!cancelled) setValue(next);
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
          if (!cancelled) timer = window.setTimeout(poll, intervalMs);
        });
    };
    const onVisibility = (): void => {
      if (!document.hidden) poll();
    };
    poll();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);
  return value;
}
