import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * The first cell of every list: an icon, the name in bold (a link when the row opens
 * somewhere), badges beside it, and muted detail lines under it.
 */
export default function RowTitle({
  icon,
  name,
  to,
  href,
  title,
  badges,
  sub,
}: {
  /** An `AppIcon`, or a lucide icon (wrapped in `.row-icon`). */
  icon?: ReactNode;
  name: ReactNode;
  /** In-app link. */
  to?: string;
  /** Outside link, opened in a new tab. */
  href?: string;
  title?: string;
  badges?: ReactNode;
  /** One line each; empty lines are skipped. */
  sub?: ReactNode[];
}) {
  const label = to ? (
    <Link className="row-name" to={to} title={title}>
      {name}
    </Link>
  ) : href ? (
    <a className="row-name" href={href} target="_blank" rel="noreferrer" title={title}>
      {name}
    </a>
  ) : (
    <span className="row-name" title={title}>
      {name}
    </span>
  );
  return (
    <div className="with-icon">
      {icon}
      <div>
        {label}
        {badges && <> {badges}</>}
        {sub
          ?.filter((line) => line !== null && line !== undefined && line !== false && line !== "")
          .map((line, index) => (
            <div key={index} className="row-sub muted">
              {line}
            </div>
          ))}
      </div>
    </div>
  );
}

/** A lucide icon sized and framed like an app icon. */
export function RowIcon({ children }: { children: ReactNode }) {
  return (
    <span className="row-icon" aria-hidden>
      {children}
    </span>
  );
}
