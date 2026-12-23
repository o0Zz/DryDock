import { useSearchParams } from "react-router-dom";

/**
 * The open tab, kept in `?tab=` so a reload or a link opens the same one. A value not in
 * `ids` (unknown, or a tab the user may not see) gives `fallback`. Selecting `fallback`
 * removes the parameter unless `alwaysInUrl`; `keepParams` keeps the page's other
 * parameters. The URL entry is replaced, so tabs do not fill the history.
 */
export function useUrlTab<T extends string>(
  ids: readonly T[],
  fallback: T,
  { keepParams = false, alwaysInUrl = false }: { keepParams?: boolean; alwaysInUrl?: boolean } = {},
): [T, (next: T) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const tab = ids.find((id) => id === requested) ?? fallback;
  const setTab = (next: T): void => {
    const params = new URLSearchParams(keepParams ? searchParams : undefined);
    if (next === fallback && !alwaysInUrl) params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };
  return [tab, setTab];
}
