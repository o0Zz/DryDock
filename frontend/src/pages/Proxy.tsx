import { CheckCircle2, CircleAlert, Route, Settings2, ShieldBan } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../hooks/useLoad";
import { useAuth } from "../auth";
import ProxySecurity from "../components/ProxySecurity";
import Tabs from "../components/Tabs";
import { useUrlTab } from "../hooks/useUrlTab";
import { useT } from "../i18n";
import type { Project, ProxyContainer } from "../types";
import PageHeader, { RefreshButton } from "../components/PageHeader";
import Messages, { Loading } from "../components/Messages";
import { StateBadge } from "../components/Badges";
import RoutesTab from "./proxy/RoutesTab";
import ProxySettings from "./proxy/SettingsTab";

// Product names, the same in every language.
const PROXY_NAMES: Record<string, string> = { traefik: "Traefik" };

type Tab = "routes" | "security" | "settings";

/**
 * Expose: which host name leads to which stack and service, and whether the proxy runs.
 * The Security tab (admin) holds what protects it: fail2ban on its access log and the
 * IP blocklist. The Settings tab holds the domain and the network.
 */
const NO_PROJECTS: Project[] = [];

export default function Proxy() {
  const t = useT();
  const { user } = useAuth();
  // In the URL, so a reload or a link from another page opens the same tab.
  const [tab, setTab] = useUrlTab<Tab>(
    user?.is_admin ? ["routes", "security", "settings"] : ["routes", "settings"],
    "routes",
  );
  const { data: proxy, error, reload: loadProxy } = useLoad(api.getProxy, []);
  // Only for the app icons of the routes: best effort.
  const { data: projects = NO_PROJECTS, reload: loadProjects } = useLoad(api.listProjects, []);
  const [reloading, setReloading] = useState(false);
  // The Security tab loads its own parts (bans, jails, blocklist): a new key remounts it,
  // so Reload reads all of them from the host again.
  const [securityKey, setSecurityKey] = useState(0);

  const load = useCallback(async (): Promise<void> => {
    await Promise.all([loadProxy(), loadProjects()]);
  }, [loadProxy, loadProjects]);

  async function reload(): Promise<void> {
    setReloading(true);
    setSecurityKey((key) => key + 1);
    await load();
    setReloading(false);
  }

  if (error && !proxy)
    return <div className="error">{t("Failed to load: {error}", { error })}</div>;
  if (!proxy) return <Loading />;

  const proxyName = proxy.container?.kind
    ? (PROXY_NAMES[proxy.container.kind] ?? proxy.container.kind)
    : t("Proxy");

  return (
    <div>
      <PageHeader
        title={t("Proxy")}
        badges={
          proxy.docker_available ? (
            <>
              <ContainerBadge label={proxyName} container={proxy.container} />
              <ContainerBadge label={t("Proxy sync")} container={proxy.sync} />
              <StateBadge
                on={!!proxy.network_exists}
                title={
                  proxy.network_exists
                    ? t("Exposed services join this network")
                    : t("created by the proxy stack on up")
                }
              >
                {proxy.network_exists ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />}{" "}
                {t("network {name}", { name: proxy.network })}
              </StateBadge>
            </>
          ) : (
            <span className="badge exited">{t("Docker is unreachable")}</span>
          )
        }
        actions={<RefreshButton busy={reloading} onClick={reload} />}
      />
      <Messages error={error} />

      <Tabs
        items={[
          { id: "routes", label: t("Routes"), icon: Route },
          { id: "security", label: t("Security"), icon: ShieldBan, hidden: !user?.is_admin },
          { id: "settings", label: t("Settings"), icon: Settings2 },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "security" && <ProxySecurity key={securityKey} />}
      {tab === "settings" && (
        <ProxySettings proxy={proxy} editable={user?.is_admin ?? false} onSaved={load} />
      )}
      {tab === "routes" && <RoutesTab proxy={proxy} projects={projects} />}
    </div>
  );
}

/** The proxy's or the sync's container: green when it runs, a link to its page. */
function ContainerBadge({ label, container }: { label: string; container: ProxyContainer | null }) {
  const t = useT();
  if (!container) {
    return (
      <span className="badge exited" title={t("no container")}>
        <CircleAlert size={12} /> {label}
      </span>
    );
  }
  return (
    <Link
      className={`badge badge-link ${container.running ? "running" : "exited"}`}
      to={`/containers/${container.id}`}
      title={container.running ? container.name : t("{name} is stopped", { name: container.name })}
    >
      {container.running ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />} {label}
    </Link>
  );
}
