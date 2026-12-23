import type { LucideIcon } from "lucide-react";
import { useT } from "../i18n";

export interface TabItem<T extends string> {
  id: T;
  /** Already translated. */
  label: string;
  icon: LucideIcon;
  title?: string;
  /** Flags unsaved changes, so a tab change does not make them forgotten. */
  dot?: boolean;
  /** Left out, e.g. a tab for admins only. */
  hidden?: boolean;
}

/** A page's tab row. Pair it with `useUrlTab` to keep the open tab in the URL. */
export default function Tabs<T extends string>({
  items,
  active,
  onChange,
}: {
  items: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
}) {
  const t = useT();
  return (
    <div className="tabs" role="tablist">
      {items
        .filter((item) => !item.hidden)
        .map(({ id, label, icon: Icon, title, dot }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            className={`tab ${active === id ? "active" : ""}`}
            title={title}
            onClick={() => onChange(id)}
          >
            <Icon size={15} /> {label}
            {dot && <span className="tab-dot" title={t("Unsaved changes")} />}
          </button>
        ))}
    </div>
  );
}
