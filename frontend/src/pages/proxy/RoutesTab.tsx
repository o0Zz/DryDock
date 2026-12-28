import { Copy, ExternalLink, FileCode2, Layers, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ActionMenu from "../../components/ActionMenu";
import AppIcon, { containerIcon, type IconSource } from "../../components/AppIcon";
import { copyText } from "../../clipboard";
import { VisibilityBadge } from "../../components/ExposurePanel";
import RowTitle from "../../components/RowTitle";
import SortHeader from "../../components/SortHeader";
import { useSort } from "../../hooks/useSort";
import { useT } from "../../i18n";
import { PROXY_TEMPLATES } from "../../stackTemplates";
import type { Project, ProxyOverview, ProxyRoute } from "../../types";
import { StateBadge } from "../../components/Badges";

/** Which host name leads to which stack, service and port; the proxy templates when none runs. */
export default function RoutesTab({
  proxy,
  projects,
}: {
  proxy: ProxyOverview;
  projects: Project[];
}) {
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
                      <StateBadge on={route.running}>
                        {route.running ? t("running") : t("not running")}
                      </StateBadge>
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
