import {
  CheckCircle2,
  CircleAlert,
  Copy,
  ExternalLink,
  FileCode2,
  Layers,
  Plus,
  RefreshCw,
  Route,
  Save,
  Settings2,
  ShieldBan,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import ActionMenu from "../components/ActionMenu";
import AppIcon, { containerIcon, type IconSource } from "../components/AppIcon";
import { copyText } from "../clipboard";
import { VisibilityBadge } from "../components/ExposurePanel";
import ProxySecurity from "../components/ProxySecurity";
import RowTitle from "../components/RowTitle";
import SortHeader from "../components/SortHeader";
import { useSort } from "../hooks/useSort";
import { useT } from "../i18n";
import { PROXY_TEMPLATES } from "../stackTemplates";
import type { Project, ProxyContainer, ProxyOverview, ProxyRoute } from "../types";

// Product names, the same in every language.
const PROXY_NAMES: Record<string, string> = { traefik: "Traefik" };

type Tab = "routes" | "security" | "settings";

/**
 * Expose: which host name leads to which stack and service, and whether the proxy runs.
 * The Security tab (admin) holds what protects it: fail2ban on its access log and the
 * IP blocklist. The Settings tab holds the domain and the network.
 */
export default function Proxy() {
  const t = useT();
  const { user } = useAuth();
  // In the URL, so a reload or a link from another page opens the same tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const tab: Tab =
    requested === "settings" || (requested === "security" && user?.is_admin) ? requested : "routes";
  const [proxy, setProxy] = useState<ProxyOverview | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  // The Security tab loads its own parts (bans, jails, blocklist): a new key remounts it,
  // so Reload reads all of them from the host again.
  const [securityKey, setSecurityKey] = useState(0);

  const load = useCallback(async (): Promise<void> => {
    try {
      setProxy(await api.getProxy());
      setError(null);
    } catch (loadError) {
      setError((loadError as Error).message);
    }
    // Only for the app icons of the routes: best effort.
    api
      .listProjects()
      .then(setProjects)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function reload(): Promise<void> {
    setReloading(true);
    setSecurityKey((key) => key + 1);
    await load();
    setReloading(false);
  }

  const setTab = (next: Tab): void =>
    setSearchParams(next === "routes" ? {} : { tab: next }, { replace: true });

  if (error && !proxy)
    return <div className="error">{t("Failed to load: {error}", { error })}</div>;
  if (!proxy) return <div>{t("Loading…")}</div>;

  const proxyName = proxy.container?.kind
    ? (PROXY_NAMES[proxy.container.kind] ?? proxy.container.kind)
    : t("Proxy");

  return (
    <div>
      <div className="row-between page-header">
        <div className="page-title-line">
          <h1>{t("Proxy")}</h1>
          {proxy.docker_available ? (
            <>
              <ContainerBadge label={proxyName} container={proxy.container} />
              <ContainerBadge label={t("Proxy sync")} container={proxy.sync} />
              <span
                className={`badge ${proxy.network_exists ? "running" : "exited"}`}
                title={
                  proxy.network_exists
                    ? t("Exposed services join this network")
                    : t("created by the proxy stack on up")
                }
              >
                {proxy.network_exists ? <CheckCircle2 size={12} /> : <CircleAlert size={12} />}{" "}
                {t("network {name}", { name: proxy.network })}
              </span>
            </>
          ) : (
            <span className="badge exited">{t("Docker is unreachable")}</span>
          )}
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="secondary icon-only"
            title={t("Reload")}
            aria-label={t("Reload")}
            disabled={reloading}
            onClick={() => void reload()}
          >
            <RefreshCw size={15} className={reloading ? "spin" : undefined} />
          </button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "routes"}
          className={`tab ${tab === "routes" ? "active" : ""}`}
          onClick={() => setTab("routes")}
        >
          <Route size={15} /> {t("Routes")}
        </button>
        {user?.is_admin && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "security"}
            className={`tab ${tab === "security" ? "active" : ""}`}
            onClick={() => setTab("security")}
          >
            <ShieldBan size={15} /> {t("Security")}
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={tab === "settings"}
          className={`tab ${tab === "settings" ? "active" : ""}`}
          onClick={() => setTab("settings")}
        >
          <Settings2 size={15} /> {t("Settings")}
        </button>
      </div>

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

function RoutesTab({ proxy, projects }: { proxy: ProxyOverview; projects: Project[] }) {
  const t = useT();
  const navigate = useNavigate();
  const [copied, setCopied] = useState<string | null>(null);

  // The icon of the service's container, like on the Stacks page; else the site's favicon.
  const icons = useMemo(() => {
    const byRoute = new Map<string, IconSource>();
    for (const route of proxy.routes) {
      const container = projects
        .find((project) => project.id === route.project_id)
        ?.containers.find((candidate) => candidate.compose_service === route.service);
      byRoute.set(
        routeKey(route),
        container ? containerIcon(container) : { host: route.hosts[0] ?? null },
      );
    }
    return byRoute;
  }, [proxy.routes, projects]);

  const sorting = useSort(proxy.routes, {
    storageKey: "drydock.sort.routes",
    columns: {
      host: (route) => route.hosts[0] ?? "",
      visibility: (route) => (route.public ? 0 : 1),
      state: (route) => (route.running ? 1 : 0),
    },
    initial: { column: "host", descending: false },
    filter: {
      placeholder: t("Filter routes…"),
      text: (route) => [...route.hosts, route.project_name, route.service],
      open: (route) => navigate(`/projects/${route.project_id}`),
    },
  });

  async function copy(host: string): Promise<void> {
    if (await copyText(`https://${host}`)) {
      setCopied(host);
      window.setTimeout(() => setCopied(null), 1500);
    }
  }

  return (
    <>
      <p className="muted page-subtitle">
        {t(
          "Expose a service from its stack page (Services, beside the Compose editor). DryDock writes neutral expose.* labels; the proxy sync turns them into your proxy's config. The traffic never goes through DryDock.",
        )}
      </p>
      {proxy.docker_available && !proxy.container && (
        <div className="notice">
          <p>
            {t(
              "No proxy yet. Pick one: the expose.* labels work with each, so you can switch later without touching your stacks.",
            )}
          </p>
          <div className="button-row">
            {PROXY_TEMPLATES.map((template) => (
              <Link
                key={template.id}
                className="button"
                to={`/projects/new?template=${template.id}`}
              >
                <Plus size={15} /> {t(template.label)}
              </Link>
            ))}
          </div>
        </div>
      )}

      {proxy.routes.length === 0 ? (
        <div className="empty">{t("Nothing is exposed yet.")}</div>
      ) : (
        <div className="run-table-wrap">
          <table className="projects-table run-table">
            <thead>
              <tr>
                <SortHeader sorting={sorting} column="host">
                  {t("Host")}
                </SortHeader>
                <SortHeader sorting={sorting} column="visibility">
                  {t("Visibility")}
                </SortHeader>
                <SortHeader sorting={sorting} column="state">
                  {t("State")}
                </SortHeader>
                <th />
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((route) => {
                const [host, ...aliases] = route.hosts;
                return (
                  <tr key={routeKey(route)}>
                    <td>
                      <RowTitle
                        icon={
                          <AppIcon name={route.service} source={icons.get(routeKey(route)) ?? {}} />
                        }
                        name={host}
                        href={`https://${host}`}
                        title={t("Open {host}", { host })}
                        sub={[
                          aliases.length > 0 && aliases.join(", "),
                          <>
                            <Link to={`/projects/${route.project_id}`}>{route.project_name}</Link>
                            {" / "}
                            {route.service}
                            {route.port !== null && ` · ${t("port {port}", { port: route.port })}`}
                          </>,
                        ]}
                      />
                    </td>
                    <td>
                      <VisibilityBadge exposure={route} />
                    </td>
                    <td>
                      <span className={`badge ${route.running ? "running" : "exited"}`}>
                        {route.running ? t("running") : t("not running")}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <a
                          className="button secondary small"
                          href={`https://${host}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink size={14} /> {t("Open")}
                        </a>
                        <ActionMenu
                          small
                          label={t("More actions for {name}", { name: host })}
                          items={[
                            {
                              label: copied === host ? t("Copied") : t("Copy the address"),
                              icon: Copy,
                              onSelect: () => void copy(host),
                            },
                            {
                              label: t("Open the stack"),
                              icon: Layers,
                              separator: true,
                              onSelect: () => navigate(`/projects/${route.project_id}`),
                            },
                            {
                              label: t("Change in the Compose file"),
                              icon: FileCode2,
                              onSelect: () => navigate(`/projects/${route.project_id}?tab=compose`),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function routeKey(route: ProxyRoute): string {
  return `${route.project_id}/${route.service}`;
}

function ProxySettings({
  proxy,
  editable,
  onSaved,
}: {
  proxy: ProxyOverview;
  editable: boolean;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const [domain, setDomain] = useState(proxy.domain);
  const [network, setNetwork] = useState(proxy.network);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = domain !== proxy.domain || network !== proxy.network;

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.updateSettings({
        proxy_domain: domain.trim(),
        proxy_network: network.trim(),
      });
      await onSaved();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-panel">
      <form className="section" onSubmit={save}>
        <label className="field">
          {t("Domain")}
          <input
            type="text"
            placeholder="example.org"
            disabled={!editable}
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
          />
          <span className="muted">
            {t(
              "A bare name in the Services panel becomes <name>.<domain>. Use the domain of the proxy's wildcard certificate.",
            )}
          </span>
        </label>
        <label className="field">
          {t("Docker network")}
          <input
            type="text"
            disabled={!editable}
            value={network}
            onChange={(event) => setNetwork(event.target.value)}
          />
          <span className="muted">
            {t("Exposed services join it so the proxy can reach them. The proxy stack creates it.")}
          </span>
        </label>
        {error && <div className="error">{error}</div>}
        {editable && (
          <div className="button-row">
            <button type="submit" disabled={!dirty || saving}>
              <Save size={15} /> {saving ? t("Saving…") : t("Save")}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
