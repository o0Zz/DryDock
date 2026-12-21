import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";

/** What the page under the filter bar filters, while it is mounted. */
export interface FilterRegistration {
  placeholder: string;
  /** Rows shown and rows in all, for the "3 / 27" hint. */
  shown?: number;
  total?: number;
}

interface FilterOptions extends FilterRegistration {
  /** Enter in the bar: open the first row. */
  onSubmit?: () => void;
}

interface PageFilterContext {
  query: string;
  setQuery: (query: string) => void;
  /** The page's registration, or null: the bar then jumps to a stack or container. */
  active: FilterRegistration | null;
  submit: () => boolean;
  register: (id: string, registration: FilterRegistration, submit: () => boolean) => void;
  unregister: (id: string) => void;
}

const Context = createContext<PageFilterContext | null>(null);

function usePageFilterContext(): PageFilterContext {
  const context = useContext(Context);
  if (!context) throw new Error("PageFilterProvider is missing");
  return context;
}

/** True when every word of the query is in one of the texts, ignoring case. */
export function matchesQuery(query: string, texts: (string | null | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = texts.filter(Boolean).join("\n").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function PageFilterProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  // A stack: a tab inside a page registers over the page, and the page's
  // registration comes back when the tab goes.
  const [entries, setEntries] = useState<{ id: string; registration: FilterRegistration }[]>([]);
  const submits = useRef(new Map<string, () => boolean>());
  const { pathname, search } = useLocation();

  // Each page, tab and folder starts with an empty filter, or the one a link
  // asked for with ?filter= (a failed job's "see logs").
  useEffect(() => setQuery(new URLSearchParams(search).get("filter") ?? ""), [pathname, search]);

  const register = useCallback(
    (id: string, registration: FilterRegistration, submit: () => boolean): void => {
      submits.current.set(id, submit);
      setEntries((current) => {
        const index = current.findIndex((entry) => entry.id === id);
        if (index === -1) return [...current, { id, registration }];
        const next = [...current];
        next[index] = { id, registration };
        return next;
      });
    },
    [],
  );

  const unregister = useCallback((id: string): void => {
    submits.current.delete(id);
    setEntries((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const top = entries.length > 0 ? entries[entries.length - 1] : null;

  const submit = useCallback((): boolean => {
    const handler = top ? submits.current.get(top.id) : undefined;
    return handler ? handler() : false;
  }, [top]);

  const value = useMemo(
    () => ({ query, setQuery, active: top?.registration ?? null, submit, register, unregister }),
    [query, top, submit, register, unregister],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The bar's text, for a page that filters with it. */
export function useFilterQuery(): string {
  return usePageFilterContext().query;
}

export function useFilterBar(): PageFilterContext {
  return usePageFilterContext();
}

/** Puts the page's list behind the filter bar while it is mounted. Null registers nothing. */
export function usePageFilter(options: FilterOptions | null): void {
  const { register, unregister } = usePageFilterContext();
  const id = useId();
  const onSubmit = useRef(options?.onSubmit);
  onSubmit.current = options?.onSubmit;
  const enabled = options !== null;
  const placeholder = options?.placeholder ?? "";
  const shown = options?.shown;
  const total = options?.total;

  useEffect(() => {
    if (!enabled) return;
    register(id, { placeholder, shown, total }, () => {
      if (!onSubmit.current) return false;
      onSubmit.current();
      return true;
    });
  }, [enabled, id, placeholder, shown, total, register]);

  useEffect(() => {
    if (!enabled) return;
    return () => unregister(id);
  }, [enabled, id, unregister]);
}
