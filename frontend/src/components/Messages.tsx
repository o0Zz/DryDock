import type { ReactNode } from "react";
import { useT } from "../i18n";

/**
 * A page's last error and success notice, in the same place and style everywhere.
 * `preformatted` keeps a command's output as it is (fail2ban's errors).
 */
export default function Messages({
  error,
  notice,
  preformatted = false,
}: {
  error?: ReactNode;
  notice?: ReactNode;
  preformatted?: boolean;
}) {
  return (
    <>
      {error &&
        (preformatted ? (
          <pre className="error">{error}</pre>
        ) : (
          <div className="error">{error}</div>
        ))}
      {notice && <div className="output ok padded">{notice}</div>}
    </>
  );
}

/** The placeholder while a page or a part of it loads. */
export function Loading() {
  const t = useT();
  return <div className="empty">{t("Loading…")}</div>;
}
