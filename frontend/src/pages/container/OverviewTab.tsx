import type { ReactNode } from "react";
import { formatDate } from "../../format";
import { useT } from "../../i18n";
import type { ContainerDetail as ContainerDetailData, ContainerStats, WebPort } from "../../types";
import { Facts } from "../../components/Fact";
import Meter from "../../components/Meter";
import { formatBytes } from "../../format";
import { PortList } from "../../components/WebLinks";

/** Name and value rows, such as environment variables or labels. */
function KeyValueTable({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <table className="projects-table">
      <tbody>
        {rows.map(([key, value]) => (
          <tr key={key}>
            <td>
              <code>{key}</code>
            </td>
            <td className="break-all">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Container › Overview: state, config, networks, mounts, environment and labels. */
export default function OverviewTab({
  detail,
  isAdmin,
  web,
  stats,
}: {
  detail: ContainerDetailData;
  isAdmin: boolean;
  /** Its published ports that answer HTTP(S), linked in the ports line. */
  web?: WebPort[];
  /** Live usage while it runs. */
  stats?: ContainerStats;
}) {
  const t = useT();
  const labels = Object.entries(detail.labels).sort(([leftKey], [rightKey]) =>
    leftKey.localeCompare(rightKey),
  );

  return (
    <>
      <Facts
        rows={[
          [t("Status"), detail.status],
          [t("Created"), formatDate(detail.created_at)],
          [t("Started"), formatDate(detail.started_at)],
          [t("Finished"), formatDate(detail.finished_at)],
          [t("Exit code"), detail.exit_code],
          [t("Restart policy"), detail.restart_policy || "no"],
          [t("Restart count"), detail.restart_count],
          [t("Command"), detail.command ? <code>{detail.command.join(" ")}</code> : "—"],
          [t("Entrypoint"), detail.entrypoint ? <code>{detail.entrypoint.join(" ")}</code> : "—"],
          [t("Working dir"), detail.working_dir],
          [t("User"), detail.user],
          [t("Hostname"), detail.hostname],
          [t("Image ID"), detail.image_id ? <code>{detail.image_id.slice(0, 19)}</code> : "—"],
          [t("Container ID"), <code>{detail.id.slice(0, 12)}</code>],
          [t("Ports"), <PortList ports={detail.ports} web={web} withHost />],
        ]}
      />

      {stats && (
        <section className="section">
          <h2>{t("Resources")}</h2>
          <Facts
            rows={[
              [
                "CPU",
                <>
                  {stats.cpu_percent.toFixed(1)}% <Meter percent={stats.cpu_percent} />
                </>,
              ],
              [
                t("Memory"),
                <>
                  {formatBytes(stats.memory_usage)} / {formatBytes(stats.memory_limit)}{" "}
                  <Meter percent={stats.memory_percent} />
                </>,
              ],
              [
                t("Network rx / tx"),
                `${formatBytes(stats.network_rx)} / ${formatBytes(stats.network_tx)}`,
              ],
              [
                t("Disk read / write"),
                `${formatBytes(stats.block_read)} / ${formatBytes(stats.block_write)}`,
              ],
              ["PIDs", stats.pids],
            ]}
          />
        </section>
      )}

      <section className="section">
        <h2>{t("Networks")}</h2>
        {detail.networks.length === 0 ? (
          <div className="empty">{t("No networks.")}</div>
        ) : (
          <table className="projects-table">
            <thead>
              <tr>
                <th>{t("Network")}</th>
                <th>{t("IP address")}</th>
                <th>{t("Gateway")}</th>
                <th>MAC</th>
              </tr>
            </thead>
            <tbody>
              {detail.networks.map((network) => (
                <tr key={network.name}>
                  <td className="row-name">{network.name}</td>
                  <td>{network.ip_address ?? "—"}</td>
                  <td className="muted">{network.gateway ?? "—"}</td>
                  <td className="muted">{network.mac_address ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="section">
        <h2>{t("Mounts")}</h2>
        {detail.mounts.length === 0 ? (
          <div className="empty">{t("No mounts.")}</div>
        ) : (
          <table className="projects-table">
            <thead>
              <tr>
                <th>{t("Type")}</th>
                <th>{t("Source")}</th>
                <th>{t("Destination")}</th>
                <th>{t("Access")}</th>
              </tr>
            </thead>
            <tbody>
              {detail.mounts.map((mount) => (
                <tr key={mount.destination}>
                  <td>
                    <span className="badge">{mount.type}</span>
                  </td>
                  <td>
                    <code>{mount.source ?? "—"}</code>
                  </td>
                  <td>
                    <code>{mount.destination}</code>
                  </td>
                  <td className="muted">{mount.rw ? t("read-write") : t("read-only")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="section">
        <h2>
          {t("Environment")}{" "}
          {!detail.env_revealed && <span className="muted">{t("values hidden (admin only)")}</span>}
        </h2>
        {detail.env.length === 0 ? (
          <div className="empty">{t("No environment variables.")}</div>
        ) : (
          <KeyValueTable
            rows={detail.env.map((variable) => [variable.key, <code>{variable.value}</code>])}
          />
        )}
      </section>

      <section className="section">
        <details>
          <summary>
            <strong>{t("Labels")}</strong> <span className="muted">({labels.length})</span>
          </summary>
          <KeyValueTable rows={labels} />
        </details>
      </section>

      {isAdmin && detail.raw && (
        <section className="section">
          <details>
            <summary>
              <strong>{t("Raw inspect JSON")}</strong>
            </summary>
            <pre className="raw-json">{JSON.stringify(detail.raw, null, 2)}</pre>
          </details>
        </section>
      )}
    </>
  );
}
