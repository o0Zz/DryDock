import { RefreshCcw } from "lucide-react";
import { useT } from "../i18n";
import type { Container } from "../types";

/**
 * Shown on a container labelled `drydock.update=auto`; nothing otherwise.
 * `compact` keeps only the icon, for table rows: the tooltip still explains it.
 */
export default function AutoUpdateBadge({
  container,
  compact = false,
}: {
  container: Container;
  compact?: boolean;
}) {
  const t = useT();
  if (!container.auto_update) return null;
  const label = t("auto-update");
  return (
    <span
      className={compact ? "badge icon-badge" : "badge"}
      aria-label={compact ? label : undefined}
      title={t(
        "Labelled drydock.update=auto: the scheduled auto-update pulls and recreates it when its tag is rebuilt or its git ref moves.",
      )}
    >
      <RefreshCcw size={12} />
      {!compact && ` ${label}`}
    </span>
  );
}
