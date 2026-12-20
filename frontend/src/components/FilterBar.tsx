import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useT } from "../i18n";
import { matchesQuery, useFilterBar } from "../pageFilter";
import AppIcon, { containerIcon, projectIcon, type IconSource } from "./AppIcon";

// The "go to" list is fetched once and kept this long.
const TARGETS_TTL = 30_000;
const MAX_TARGETS = 8;

interface Target {
  key: string;
  name: string;
  kind: "stack" | "container";
  detail: string;
  to: string;
  icon: IconSource;
}

/** Where a key press must stay: a field, an editor, the console. */
function typingElsewhere(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(
      element.type,
    );
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

/**
 * One filter for every page, in the topbar. Typing anywhere outside a field
 * lands here, so a list filters as soon as the page opens. On a page with no
 * list it jumps to a stack or a container instead.
 */
export default function FilterBar() {
  const { query, setQuery, active, submit } = useFilterBar();
  const t = useT();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  // Phones: a search icon that opens the field.
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<{ at: number; list: Target[] } | null>(null);
  const [highlight, setHighlight] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const field = input.current;
      if (!field || event.defaultPrevented || event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
        field.focus();
        field.select();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.activeElement === field || typingElsewhere(document.activeElement)) return;
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "/") {
        event.preventDefault();
        setOpen(true);
        field.focus();
        return;
      }
      // A first space would only scroll the page.
      if (event.key.length !== 1 || event.key === " ") return;
      event.preventDefault();
      setOpen(true);
      setQuery(field.value + event.key);
      field.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setQuery]);

  const jumping = active === null && query.trim() !== "";

  useEffect(() => {
    if (!jumping || (targets && Date.now() - targets.at < TARGETS_TTL)) return;
    let cancelled = false;
    Promise.all([api.listProjects(), api.listContainers()])
      .then(([projects, containers]) => {
        if (cancelled) return;
        const list: Target[] = [
          ...projects.map((project) => ({
            key: `p:${project.id}`,
            name: project.name,
            kind: "stack" as const,
            detail: project.services.map((service) => service.name).join(", "),
            to: `/projects/${project.id}`,
            icon: projectIcon(project),
          })),
          ...containers.map((container) => ({
            key: `c:${container.id}`,
            name: container.name,
            kind: "container" as const,
            detail: container.image,
            to: `/containers/${container.id}`,
            icon: containerIcon(container),
          })),
        ];
        setTargets({ at: Date.now(), list });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [jumping, targets]);

  const matches = useMemo(
    () =>
      jumping && targets
        ? targets.list
            .filter((target) => matchesQuery(query, [target.name, target.detail]))
            .slice(0, MAX_TARGETS)
        : [],
    [jumping, targets, query],
  );

  useEffect(() => setHighlight(0), [query]);

  const go = (target: Target): void => {
    setQuery("");
    input.current?.blur();
    navigate(target.to);
  };

  const clear = (): void => {
    setQuery("");
    setOpen(false);
    input.current?.blur();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      clear();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (jumping) {
        const target = matches[highlight];
        if (target) go(target);
      } else if (query.trim() && submit()) {
        input.current?.blur();
      }
    } else if (jumping && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((current) => Math.max(0, Math.min(matches.length - 1, current + step)));
    }
  };

  const filtering = active !== null && query.trim() !== "";
  const placeholder = active?.placeholder ?? t("Go to a stack or container…");

  return (
    <div className={`filter-bar${open || query ? " open" : ""}`}>
      <button
        type="button"
        className="secondary small icon-only filter-bar-toggle"
        aria-label={t("Filter")}
        onClick={() => {
          setOpen(true);
          // The field only exists once the class change has rendered.
          window.setTimeout(() => input.current?.focus());
        }}
      >
        <Search size={16} />
      </button>
      <div className="filter-bar-field">
        <Search size={15} className="filter-bar-icon" />
        <input
          ref={input}
          type="text"
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          title={t("Type anywhere to filter. Enter opens the first one, Escape clears.")}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          // Later than the click on a result, which needs the list still there.
          onBlur={() =>
            window.setTimeout(() => {
              setFocused(false);
              // An empty field goes back to its icon on phones.
              if (!input.current?.value) setOpen(false);
            }, 150)
          }
        />
        {filtering && active.total !== undefined && (
          <span className={`filter-bar-count${active.shown === 0 ? " none" : ""}`}>
            {active.shown} / {active.total}
          </span>
        )}
        {query && (
          <button
            type="button"
            className="filter-bar-clear"
            aria-label={t("Clear the filter")}
            onClick={clear}
          >
            <X size={14} />
          </button>
        )}
        {jumping && focused && (
          <ul className="filter-bar-results" role="listbox">
            {!targets && <li className="muted">{t("Loading…")}</li>}
            {targets && matches.length === 0 && <li className="muted">{t("No match.")}</li>}
            {matches.map((target, index) => (
              <li
                key={target.key}
                role="option"
                aria-selected={index === highlight}
                className={index === highlight ? "highlight" : undefined}
                onMouseEnter={() => setHighlight(index)}
                onMouseDown={(event) => {
                  // Keep the focus, so the blur does not close the list first.
                  event.preventDefault();
                  go(target);
                }}
              >
                <AppIcon name={target.name} source={target.icon} />
                <span className="filter-bar-name">{target.name}</span>
                <span className="muted filter-bar-kind">
                  {target.kind === "stack" ? t("stack") : t("container")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
