import { ShieldCheck, User as UserIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../i18n";

/** Green for yes, red for no (running, active, on). `neutralOff` greys the no instead. */
export function StateBadge({
  on,
  title,
  neutralOff = false,
  children,
}: {
  on: boolean;
  title?: string;
  neutralOff?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={`badge ${on ? "running" : neutralOff ? "" : "exited"}`} title={title}>
      {children}
    </span>
  );
}

/** A user's role: admin or user. */
export function RoleBadge({ isAdmin }: { isAdmin: boolean }) {
  const t = useT();
  return (
    <span className={`badge ${isAdmin ? "admin-badge" : ""}`}>
      {isAdmin ? <ShieldCheck size={12} /> : <UserIcon size={12} />}
      {isAdmin ? t("admin") : t("user")}
    </span>
  );
}
