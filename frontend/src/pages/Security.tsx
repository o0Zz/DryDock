import { Ban, Server, ShieldBan, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../auth";
import IpBlocklist from "../components/IpBlocklist";
import PageHeader, { RefreshButton } from "../components/PageHeader";
import Tabs from "../components/Tabs";
import { useUrlTab } from "../hooks/useUrlTab";
import { useT } from "../i18n";
import Fail2banTab from "./security/Fail2banTab";
import HostUpdatesTab from "./security/HostUpdatesTab";

type Tab = "updates" | "fail2ban" | "blocklist";

/**
 * Secure: what keeps the host and the services it exposes safe. The host's OS updates,
 * fail2ban on the proxy's access log, and the IP blocklist (both admin only). They all run
 * on the host: DryDock reads their state and writes their config. CVEs stay on the images.
 */
export default function Security() {
  const t = useT();
  const { user } = useAuth();
  const admin = !!user?.is_admin;
  const [tab, setTab] = useUrlTab<Tab>(
    admin ? ["updates", "fail2ban", "blocklist"] : ["updates"],
    "updates",
  );
  // Each tab loads its own parts from the host: a new key remounts it, so Reload reads
  // them all again.
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div>
      <PageHeader
        title={t("Security")}
        icon={<ShieldCheck size={22} />}
        sub={t(
          "The host's OS updates, fail2ban on the proxy's access log, and known bad IPs. They run on the host: DryDock reads their state and writes their config.",
        )}
        actions={<RefreshButton onClick={() => setReloadKey((key) => key + 1)} />}
      />
      <Tabs
        items={[
          { id: "updates", label: t("OS updates"), icon: Server },
          { id: "fail2ban", label: "fail2ban", icon: ShieldBan, hidden: !admin },
          { id: "blocklist", label: t("Known bad IPs"), icon: Ban, hidden: !admin },
        ]}
        active={tab}
        onChange={setTab}
      />
      <div key={`${tab}-${reloadKey}`}>
        {tab === "updates" && <HostUpdatesTab />}
        {tab === "fail2ban" && <Fail2banTab />}
        {tab === "blocklist" && <IpBlocklist />}
      </div>
    </div>
  );
}
