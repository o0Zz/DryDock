import { ChevronLeft, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useT } from "../i18n";

/**
 * Every page's title bar: an optional way back, then the icon, the title with its
 * badges and a muted line under it on the left, and the page's actions on the right.
 */
export default function PageHeader({
  title,
  back,
  crumb,
  icon,
  badges,
  sub,
  actions,
}: {
  title: ReactNode;
  /** A link back to the parent page. */
  back?: { to: string; label: string };
  /** A custom way back (several levels), instead of `back`. */
  crumb?: ReactNode;
  icon?: ReactNode;
  badges?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      {(back || crumb) && (
        <div className="crumb">
          {crumb ?? (
            <Link to={back!.to}>
              <ChevronLeft size={15} /> {back!.label}
            </Link>
          )}
        </div>
      )}
      <div className="row-between page-header">
        <div className="page-title">
          {icon}
          <div>
            <div className="page-title-line">
              <h1>{title}</h1>
              {badges}
            </div>
            {sub && <div className="muted page-sub">{sub}</div>}
          </div>
        </div>
        {actions && <div className="row-actions">{actions}</div>}
      </div>
    </>
  );
}

/** The icon-only button that reloads a page's data; it spins while `busy`. */
export function RefreshButton({ onClick, busy }: { onClick: () => unknown; busy?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      className="secondary icon-only"
      title={t("Refresh")}
      aria-label={t("Refresh")}
      disabled={busy}
      onClick={() => void onClick()}
    >
      <RefreshCw size={15} className={busy ? "spin" : undefined} />
    </button>
  );
}
