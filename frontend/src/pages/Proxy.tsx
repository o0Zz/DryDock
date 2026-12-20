import {
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  Plus,
  RefreshCw,
  Route,
  Save,
  ShieldBan,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { VisibilityBadge } from "../components/ExposurePanel";
import ProxySecurity from "../components/ProxySecurity";
import { useT } from "../i18n";
import { matchesQuery, useFilterQuery, usePageFilter } from "../pageFilter";
import { PROXY_TEMPLATES } from "../stackTemplates";
import type { ProxyContainer, ProxyOverview } from "../types";

// Product names, the same in every language.
const PROXY_NAMES: Record<string, string> = { traefik: "Traefik" };

/**
 * What the reverse proxy exposes, from the labels in the repo, and whether it runs.
 * The Security tab (admin) holds what protects it: fail2ban on its access log and the
 * IP blocklist.
 */
export default function Proxy() {
  const t = useT();
  const { user } = useAuth();
  // In the URL, so a reload or a link from another page opens the same tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = user?.is_admin && searchParams.get("tab") === "security" ? "security" : "routes";
  const [proxy, setProxy] = useState<ProxyOverview | null>(null);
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

  if (error && !proxy) return <div className="error">{t("Failed to load: {error}", { error })}</div>;
  if (!proxy) return <div>{t("Loading…")}</div>;

  return (
    <div>
      <div className="row-between">
        <h1>{t("Proxy")}</h1>
        <button
          type="button"
          className="secondary"
          disabled={reloading}
          onClick={() => void reload()}
        >
          <RefreshCw size={15} className={reloading ? "spin" : undefined} /> {t("Reload")}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {user?.is_admin && (
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "routes"}
            className={`tab ${tab === "routes" ? "active" : ""}`}
            onClick={() => setSearchParams({}, { replace: true })}
          >
            <Route size={15} /> {t("Routes")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "security"}
            className={`tab ${tab === "security" ? "active" : ""}`}
            onClick={() => setSearchParams({ tab: "security" }, { replace: true })}
          >
            <ShieldBan size={15} /> {t("Security")}
          </button>
        </div>
      )}

      {tab === "security" ? (
        <ProxySecurity key={securityKey} />
      ) : (
        <RoutesTab proxy={proxy} onSaved={load} />
      )}
    </div>
  );
}

function RoutesTab({ proxy, onSaved }: { proxy: ProxyOverview; onSaved: () => Promise<void> }) {
  const t = useT();
  const { user } = useAuth();
  const navigate = useNavigate();
  const query = useFilterQuery();
  const routes = proxy.routes.filter((route) =>
    matchesQuery(query, [...route.hosts, route.project_name, route.service]),
  );
  usePageFilter({
    placeholder: t("Filter routes…"),
    shown: routes.length,
    total: proxy.routes.length,
    onSubmit: routes[0] ? () => navigate(`/projects/${routes[0].project_id}`) : undefined,
  });
  return (
    <>
      <p className="muted">
        {t(
          "Expose a service from its stack page (Services, beside the Compose editor). DryDock writes neutral expose.* labels; the proxy sync turns them into your proxy's config. The traffic never goes through DryDock.",
        )}
      </p>

      <section className="section">
        <h2>{t("Status")}</h2>
        {!proxy.docker_available ? (
          <div className="notice">{t("Docker is unreachable: the proxy state is unknown.")}</div>
        ) : (
          <ul className="fact-list">
            <li>
              <span className="muted">
                {proxy.container?.kind
                  ? (PROXY_NAMES[proxy.container.kind] ?? proxy.container.kind)
                  : t("Proxy")}
              </span>
              <ContainerCheck container={proxy.container} />
            </li>
            <li>
              <span className="muted">{t("Proxy sync")}</span>
              <ContainerCheck container={proxy.sync} />
            </li>
            <li>
              <span className="muted">{t("Network")}</span>
              <Check ok={proxy.network_exists ?? false}>
                <code>{proxy.network}</code>
                {!proxy.network_exists && ` (${t("created by the proxy stack on up")})`}
              </Check>
            </li>
          </ul>
        )}
        {proxy.docker_available && !proxy.container && (
          <>
            <p className="muted">
              {t(
                "No proxy yet. Pick one: the expose.* labels work with each, so you can switch later without touching your stacks.",
              )}
            </p>
            <div className="button-row">
              {PROXY_TEMPLATES.map((template) => (
                <Link
                  key={template.id}
                  className="button secondary"
                  to={`/projects/new?template=${template.id}`}
                >
                  <Plus size={15} /> {t(template.label)}
                </Link>
              ))}
            </div>
          </>
        )}
      </section>

      <ProxySettings proxy={proxy} editable={user?.is_admin ?? false} onSaved={onSaved} />

      <section className="section">
        <h2>
          {t("Exposed services")} <span className="muted">{proxy.routes.length}</span>
        </h2>
        {proxy.routes.length === 0 ? (
          <div className="empty">{t("Nothing is exposed yet.")}</div>
        ) : (
          <table className="projects-table">
            <thead>
              <tr>
                <th>{t("Host")}</th>
                <th>{t("Visibility")}</th>
                <th>{t("Stack")}</th>
                <th>{t("Service")}</th>
                <th>{t("Port")}</th>
                <th>{t("State")}</th>
              </tr>
            </thead>
            <tbody>
              {routes.map((route) => (
                <tr key={`${route.project_id}/${route.service}`}>
                  <td>
                    {route.hosts.map((host) => (
                      <div key={host}>
                        <a href={`https://${host}`} target="_blank" rel="noreferrer">
                          {host} <ExternalLink size={12} />
                        </a>
                      </div>
                    ))}
                  </td>
                  <td>
                    <VisibilityBadge exposure={route} />
                  </td>
                  <td>
                    <Link to={`/projects/${route.project_id}`}>{route.project_name}</Link>
                  </td>
                  <td>{route.service}</td>
                  <td>{route.port ?? "—"}</td>
                  <td>
                    <span className={`badge ${route.running ? "running" : "exited"}`}>
                      {route.running ? t("running") : t("not running")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={ok ? "diff-added" : "diff-removed"}>
      {ok ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}{" "}
      <span style={{ color: "var(--text)" }}>{children}</span>
    </span>
  );
}

function ContainerCheck({ container }: { container: ProxyContainer | null }) {
  const t = useT();
  return (
    <Check ok={container?.running ?? false}>
      {container ? (
        <Link to={`/containers/${container.id}`}>
          {container.name}
          {container.running ? "" : ` (${t("stopped")})`}
        </Link>
      ) : (
        t("no container")
      )}
    </Check>
  );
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
      await api.updateSettings({ proxy_domain: domain.trim(), proxy_network: network.trim() });
      await onSaved();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="section">
      <h2>{t("Settings")}</h2>
      <form onSubmit={save}>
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
    </section>
  );
}
